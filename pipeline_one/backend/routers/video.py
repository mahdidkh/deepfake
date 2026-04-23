"""
routers/video.py
─────────────────────────────────────────────────────────────────────────────
POST /detect/video
  • Samples VIDEO_FRAME_SAMPLE frames (default: 16) across the full video
  • Runs full ensemble on each frame independently
  • Combines via temporal aggregation: mean + worst-frame signal
  • Returns per-frame timeline + aggregate verdict
  • Includes comprehensive forensic analysis:
    - Blink pattern analysis
    - Facial landmark consistency
    - Skin texture analysis
    - Optical flow analysis
    - rPPG (heart rate detection)
    - SynthID (Google AI watermark)
    - Frequency analysis (FFT)
    - Noise floor analysis
"""
import time
import torch
import cv2
import numpy as np
from fastapi import APIRouter, File, UploadFile, Form, HTTPException, Depends
from pydantic import BaseModel
from typing import Optional
from loguru import logger
import httpx

from core.config import settings
from models.loader import get_ensemble, EnsembleDetector
from utils.preprocessing import preprocess_video_frames
from forensics.video.blink import analyze_blinks, BlinkStats
from forensics.video.landmarks import analyze_consistency, LandmarkConsistencyStats
from forensics.video.texture import analyze_texture, TextureStats
from forensics.video.optical_flow import analyze_optical_flow, OpticalFlowStats
from forensics.video.rppg import run as analyze_rppg
from forensics.image.synthid import check_synthid
from forensics.image.frequency import run as analyze_frequency
from forensics.image.noise_floor import run as analyze_noise_floor
from forensics.metadata.exif_analyzer import run as analyze_exif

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
    temporal_consistency_score: float
    face_detected_ratio: float
    frames_analyzed: int
    lsda_score: Optional[float] = None       # LSDA per-frame temporal score
    blink_analysis: Optional[BlinkStats] = None
    landmark_analysis: Optional[LandmarkConsistencyStats] = None
    texture_analysis: Optional[TextureStats] = None
    optical_flow_analysis: Optional[OpticalFlowStats] = None
    rppg_analysis: Optional[dict] = None
    synthid_detected: Optional[bool] = None
    frequency_analysis: Optional[dict] = None
    noise_floor_analysis: Optional[dict] = None
    exif_analysis: Optional[dict] = None   # EXIF / metadata forensics
    processing_ms: float


@router.post("/video", response_model=VideoDetectionResult)
async def detect_video(
    file: Optional[UploadFile] = File(default=None),
    url: Optional[str] = Form(default=None),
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
    # ── Acquire raw bytes ─────────────────────────────────────────────────
    if file is not None:
        if file.size and file.size > settings.MAX_VIDEO_BYTES:
            raise HTTPException(413, f"Video too large (max {settings.MAX_VIDEO_BYTES // 1024 // 1024}MB)")
        raw = await file.read()
    elif url is not None:
        raw = await _fetch_url(url)
    else:
        raise HTTPException(400, "Provide either `file` or `url`.")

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

    # LSDA temporal score: blend mean + 90th percentile to catch sparse fakes
    lsda_temporal_score = 0.6 * mean_prob + 0.4 * p90_prob

    # Temporal consistency: 1.0 = perfectly consistent, 0.0 = all over the place
    variance = probs_t.var().item()
    consistency = max(0.0, 1.0 - (variance * 10))

    worst_idx = int(probs_t.argmax().item())

    # ── Physiological Analysis (Eye Blink) ──────────────────────────────────
    blink_result = None
    try:
        # Run blink analysis (uses up to 15s of video)
        blink_result = analyze_blinks(raw)
        
        # If blink analysis is strongly FAKE, we can add a warning or boost
        if blink_result.verdict == "FAKE":
            # We don't overwrite the ensemble verdict here, but the frontend 
            # will show the blink report which is highly convincing.
            pass
    except Exception as e:
        logger.error(f"Blink analysis failed: {e}")

    # ── Landmark Consistency Analysis ──────────────────────────────────────
    landmark_result = None
    try:
        landmark_result = analyze_consistency(raw)
    except Exception as e:
        logger.error(f"Landmark consistency analysis failed: {e}")
    # ── Texture & Skin Frequency Analysis ──────────────────────────────────
    texture_result = None
    try:
        texture_result = analyze_texture(raw)
    except Exception as e:
        logger.error(f"Texture analysis failed: {e}")

    # ── Optical Flow Inconsistency Analysis ───────────────────────────────
    optical_flow_result = None
    try:
        optical_flow_result = analyze_optical_flow(raw)
    except Exception as e:
        logger.error(f"Optical flow analysis failed: {e}")

    # ── rPPG (Heart Rate / Biological Signal) Analysis ────────────────────
    rppg_result = None
    try:
        # Extract face frames for rPPG analysis
        # We'll use the preprocessed frames tensor and convert back to BGR
        import tempfile
        import os
        from utils.preprocessing import bytes_to_pil
        
        # Get raw frames from video for rPPG
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(raw)
            tmp_path = f.name
        
        try:
            import decord
            from decord import VideoReader, cpu
            vr = VideoReader(tmp_path, ctx=cpu(0))
            total = len(vr)
            # Sample frames for rPPG (need at least 3 seconds at 25fps = 75 frames)
            indices = np.linspace(0, total - 1, min(100, total), dtype=int)
            rppg_frames = [vr[idx].asnumpy() for idx in indices]
            
            # Run rPPG analysis
            rppg_score = analyze_rppg(rppg_frames, fps=25.0)
            rppg_result = {
                "score": rppg_score.score,
                "confidence": rppg_score.confidence,
                "verdict": "FAKE" if rppg_score.score >= 0.6 else "REAL",
                "details": rppg_score.details,
                "available": rppg_score.available
            }
            
            del vr
            import gc
            gc.collect()
        finally:
            for _ in range(3):
                try:
                    if os.path.exists(tmp_path):
                        os.unlink(tmp_path)
                    break
                except OSError:
                    import time as _time
                    _time.sleep(0.1)
    except Exception as e:
        logger.error(f"rPPG analysis failed: {e}")

    # ── SynthID Detection (Google AI Watermark) ───────────────────────────
    synthid_detected = None
    try:
        # Check first frame for SynthID watermark
        if len(raw) > 0:
            is_synthid, msg = await check_synthid(raw)
            synthid_detected = is_synthid
            if is_synthid:
                logger.info(f"SynthID detected in video: {msg}")
    except Exception as e:
        logger.error(f"SynthID check failed: {e}")

    # ── Frequency Analysis (FFT) on Representative Frame ──────────────────
    frequency_result = None
    try:
        # Analyze middle frame for frequency artifacts
        if frames_tensor.shape[0] > 0:
            mid_idx = frames_tensor.shape[0] // 2
            mid_frame_tensor = frames_tensor[mid_idx]
            # Convert tensor back to BGR numpy array
            mid_frame_np = mid_frame_tensor.permute(1, 2, 0).cpu().numpy()
            # Denormalize
            mean = np.array([0.485, 0.456, 0.406])
            std = np.array([0.229, 0.224, 0.225])
            mid_frame_np = (mid_frame_np * std + mean) * 255.0
            mid_frame_np = mid_frame_np.astype(np.uint8)
            # Convert RGB to BGR for OpenCV
            mid_frame_bgr = cv2.cvtColor(mid_frame_np, cv2.COLOR_RGB2BGR)
            
            freq_score = analyze_frequency(mid_frame_bgr)
            frequency_result = {
                "score": freq_score.score,
                "confidence": freq_score.confidence,
                "verdict": "FAKE" if freq_score.score >= 0.6 else "REAL",
                "details": freq_score.details,
                "available": freq_score.available
            }
    except Exception as e:
        logger.error(f"Frequency analysis failed: {e}")

    # ── Noise Floor Analysis on Representative Frame ──────────────────────
    noise_floor_result = None
    try:
        # Analyze middle frame for noise patterns
        if frames_tensor.shape[0] > 0:
            mid_idx = frames_tensor.shape[0] // 2
            mid_frame_tensor = frames_tensor[mid_idx]
            # Convert tensor back to BGR numpy array
            mid_frame_np = mid_frame_tensor.permute(1, 2, 0).cpu().numpy()
            # Denormalize
            mean = np.array([0.485, 0.456, 0.406])
            std = np.array([0.229, 0.224, 0.225])
            mid_frame_np = (mid_frame_np * std + mean) * 255.0
            mid_frame_np = mid_frame_np.astype(np.uint8)
            # Convert RGB to BGR for OpenCV
            mid_frame_bgr = cv2.cvtColor(mid_frame_np, cv2.COLOR_RGB2BGR)
            
            noise_score = analyze_noise_floor(mid_frame_bgr)
            noise_floor_result = {
                "score": noise_score.score,
                "confidence": noise_score.confidence,
                "verdict": "FAKE" if noise_score.score >= 0.6 else "REAL",
                "details": noise_score.details,
                "available": noise_score.available
            }
    except Exception as e:
        logger.error(f"Noise floor analysis failed: {e}")

    ms = (time.perf_counter() - t0) * 1000

    # ── EXIF / Metadata Analysis ──────────────────────────────────────────
    exif_result = None
    try:
        exif_score = analyze_exif(raw)
        if exif_score.available:
            flag_str, meta_json = exif_score.details.split("|||", 1) if "|||" in exif_score.details else (exif_score.details, "{}")
            import json as _json
            exif_result = {
                "score": exif_score.score,
                "confidence": exif_score.confidence,
                "verdict": "FAKE" if exif_score.score >= 0.6 else "REAL",
                "flags": flag_str,
                "metadata": _json.loads(meta_json),
                "available": True,
            }
    except Exception as e:
        logger.warning(f"EXIF analysis failed: {e}")

    # ── Final Fusion: LSDA + All Forensic Signals ─────────────────────────
    # Weighted fusion of all available signals
    # LSDA (deep learning) carries the most weight; forensics are supporting evidence
    fusion_scores = []
    fusion_weights = []

    # 1. LSDA temporal score — primary signal (weight: 0.45)
    fusion_scores.append(lsda_temporal_score)
    fusion_weights.append(0.45)

    # 2. Blink pattern (weight: 0.10)
    if blink_result is not None:
        blink_score = 0.9 if blink_result.verdict == "FAKE" else 0.1
        fusion_scores.append(blink_score)
        fusion_weights.append(0.10)

    # 3. Landmark consistency (weight: 0.10)
    if landmark_result is not None:
        landmark_score = 1.0 - landmark_result.stability_score
        fusion_scores.append(landmark_score)
        fusion_weights.append(0.10)

    # 4. Texture analysis (weight: 0.08)
    if texture_result is not None:
        texture_score = 0.85 if texture_result.verdict == "FAKE" else 0.2
        fusion_scores.append(texture_score)
        fusion_weights.append(0.08)

    # 5. Optical flow (weight: 0.08)
    if optical_flow_result is not None:
        flow_score = 0.95 if optical_flow_result.verdict == "FAKE" else 0.1
        fusion_scores.append(flow_score)
        fusion_weights.append(0.08)

    # 6. rPPG biological signal (weight: 0.07)
    if rppg_result is not None and rppg_result.get("available"):
        fusion_scores.append(rppg_result["score"])
        fusion_weights.append(0.07)

    # 7. Frequency artifacts (weight: 0.06)
    if frequency_result is not None and frequency_result.get("available"):
        fusion_scores.append(frequency_result["score"])
        fusion_weights.append(0.06)

    # 8. Noise floor (weight: 0.06)
    if noise_floor_result is not None and noise_floor_result.get("available"):
        fusion_scores.append(noise_floor_result["score"])
        fusion_weights.append(0.06)

    # Normalize weights to sum to 1.0
    total_weight = sum(fusion_weights)
    final_prob = sum(s * w for s, w in zip(fusion_scores, fusion_weights)) / total_weight

    # SynthID override: if Google AI watermark detected, it's definitely fake
    if synthid_detected is True:
        final_prob = max(final_prob, 0.97)
        logger.info("SynthID detected — boosting final score to 0.97+")

    is_fake = final_prob >= 0.55
    verdict = "FAKE" if final_prob >= 0.60 else ("REAL" if final_prob <= 0.40 else "UNCERTAIN")

    logger.info(
        f"Video verdict: {verdict} ({final_prob:.3f}) | "
        f"LSDA={lsda_temporal_score:.3f} | "
        f"signals={len(fusion_scores)} | "
        f"time={ms:.0f}ms"
    )

    return VideoDetectionResult(
        is_fake=is_fake,
        confidence_pct=round(final_prob * 100, 2),
        verdict=verdict,
        frame_results=frame_results,
        worst_frame_index=worst_idx,
        temporal_consistency_score=round(consistency, 3),
        face_detected_ratio=round(meta.get("face_detected_ratio", 0.0), 3),
        frames_analyzed=len(probs),
        lsda_score=round(lsda_temporal_score, 4),
        blink_analysis=blink_result,
        landmark_analysis=landmark_result,
        texture_analysis=texture_result,
        optical_flow_analysis=optical_flow_result,
        rppg_analysis=rppg_result,
        synthid_detected=synthid_detected,
        frequency_analysis=frequency_result,
        noise_floor_analysis=noise_floor_result,
        exif_analysis=exif_result,
        processing_ms=round(ms, 1),
    )


async def _fetch_url(url: str) -> bytes:
    """Fetch video bytes from a public URL or download from streaming platforms."""
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "URL must start with http:// or https://")

    # Check if it's a streaming platform URL
    streaming_domains = ("youtube.com", "youtu.be", "vimeo.com", "fb.watch", "tiktok.com", "instagram.com", "twitter.com", "x.com")
    is_streaming = any(domain in url for domain in streaming_domains)
    
    if is_streaming:
        # Try to download using yt-dlp
        try:
            return await _download_with_ytdlp(url)
        except Exception as e:
            logger.error(f"yt-dlp download failed: {e}")
            raise HTTPException(400, f"Failed to download video from streaming platform: {str(e)}")
    
    # Direct URL download for non-streaming platforms
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            resp = await client.get(url, headers={
                "User-Agent": "DeepFakeDetector/1.0"
            })
            resp.raise_for_status()
            if len(resp.content) > settings.MAX_VIDEO_BYTES:
                raise HTTPException(413, "Remote video too large.")
            return resp.content
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Failed to fetch video URL: {e}")


async def _download_with_ytdlp(url: str) -> bytes:
    """Download video from streaming platforms using yt-dlp."""
    import tempfile
    import os
    import subprocess
    
    with tempfile.TemporaryDirectory() as tmpdir:
        output_template = os.path.join(tmpdir, "video.%(ext)s")
        
        # yt-dlp command with options
        cmd = [
            "yt-dlp",
            "--no-playlist",  # Don't download playlists
            "--format", "best[ext=mp4]/best",  # Prefer MP4
            "--output", output_template,
            "--quiet",  # Suppress output
            "--no-warnings",
            url
        ]
        
        try:
            # Run yt-dlp
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=60,  # 60 second timeout
                check=True
            )
            
            # Find the downloaded file
            files = os.listdir(tmpdir)
            if not files:
                raise Exception("No video file downloaded")
            
            video_path = os.path.join(tmpdir, files[0])
            
            # Read the video bytes
            with open(video_path, "rb") as f:
                video_bytes = f.read()
            
            # Check size
            if len(video_bytes) > settings.MAX_VIDEO_BYTES:
                raise HTTPException(413, f"Downloaded video too large (max {settings.MAX_VIDEO_BYTES // 1024 // 1024}MB)")
            
            logger.info(f"Successfully downloaded video from {url} ({len(video_bytes)} bytes)")
            return video_bytes
            
        except subprocess.TimeoutExpired:
            raise Exception("Video download timed out (60s limit)")
        except subprocess.CalledProcessError as e:
            raise Exception(f"yt-dlp failed: {e.stderr}")
        except Exception as e:
            raise Exception(f"Download error: {str(e)}")
