"""
routers/video.py
─────────────────────────────────────────────────────────────────────────────
POST /detect/video
  • Samples VIDEO_FRAME_SAMPLE frames (default: 16) across the full video
  • Runs full ensemble on each frame independently
  • Combines via temporal aggregation: mean + worst-frame signal
  • Returns per-frame timeline + aggregate verdict
"""
import time
import torch
from fastapi import APIRouter, File, UploadFile, HTTPException, Depends
from pydantic import BaseModel
from typing import Optional
from loguru import logger

from core.config import settings
from models.loader import get_ensemble, EnsembleDetector
from utils.preprocessing import preprocess_video_frames

router = APIRouter(prefix="/detect", tags=["Detection"])


class FrameResult(BaseModel):
    frame_index: int
    timestamp_s: Optional[float]
    prob_fake: float
    verdict: str


class VideoDetectionResult(BaseModel):
    is_fake: bool
    confidence_pct: float
    verdict: str
    frame_results: list[FrameResult]
    worst_frame_index: int
    temporal_consistency_score: float   # low = inconsistent detections (uncertain)
    face_detected_ratio: float
    frames_analyzed: int
    processing_ms: float


@router.post("/video", response_model=VideoDetectionResult)
async def detect_video(
    file: UploadFile = File(...),
    ensemble: EnsembleDetector = Depends(get_ensemble),
):
    """
    Deepfake detection for video files.

    Strategy:
      1. Decode video → sample 16 evenly-spaced frames (configurable)
      2. Run full ensemble on each frame
      3. Temporal aggregation:
           - Mean probability across all frames  (global signal)
           - 90th percentile probability         (catches partial fakes)
           - Temporal consistency score          (variance → uncertainty)
    """
    t0 = time.perf_counter()

    if file.size and file.size > settings.MAX_VIDEO_BYTES:
        raise HTTPException(413, f"Video too large (max {settings.MAX_VIDEO_BYTES // 1024 // 1024}MB)")

    raw = await file.read()

    try:
        frames_tensor, meta = preprocess_video_frames(raw)
    except Exception as e:
        raise HTTPException(422, f"Video preprocessing failed: {e}")

    if frames_tensor.shape[0] == 0:
        raise HTTPException(422, "Could not extract frames from video.")

    # ── Per-frame inference ───────────────────────────────────────────────
    frame_results = []
    probs = []

    for i, frame in enumerate(frames_tensor):
        frame_batch = frame.unsqueeze(0)   # (1, 3, H, W)
        result = ensemble.predict(frame_batch)
        p = result["prob_fake"]
        probs.append(p)

        verdict = "FAKE" if p >= 0.60 else ("REAL" if p <= 0.40 else "UNCERTAIN")
        frame_results.append(FrameResult(
            frame_index=i,
            timestamp_s=None,   # Could derive from frame index + fps if needed
            prob_fake=round(p, 4),
            verdict=verdict,
        ))

    # ── Temporal Aggregation ─────────────────────────────────────────────
    probs_t = torch.tensor(probs)

    mean_prob = probs_t.mean().item()
    p90_prob = probs_t.quantile(0.90).item()

    # Final score: blend mean + 90th percentile to catch sparse fakes
    final_prob = 0.6 * mean_prob + 0.4 * p90_prob

    # Temporal consistency: 1.0 = perfectly consistent, 0.0 = all over the place
    variance = probs_t.var().item()
    consistency = max(0.0, 1.0 - (variance * 10))

    worst_idx = int(probs_t.argmax().item())
    is_fake = final_prob >= 0.55
    verdict = "FAKE" if final_prob >= 0.60 else ("REAL" if final_prob <= 0.40 else "UNCERTAIN")

    ms = (time.perf_counter() - t0) * 1000

    return VideoDetectionResult(
        is_fake=is_fake,
        confidence_pct=round(final_prob * 100, 2),
        verdict=verdict,
        frame_results=frame_results,
        worst_frame_index=worst_idx,
        temporal_consistency_score=round(consistency, 3),
        face_detected_ratio=round(meta.get("face_detected_ratio", 0.0), 3),
        frames_analyzed=len(probs),
        processing_ms=round(ms, 1),
    )
