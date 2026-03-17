"""
routers/image.py
─────────────────────────────────────────────────────────────────────────────
POST /detect/image
  • Accepts: multipart/form-data OR JSON {url: "https://..."}
  • Returns: DetectionResult with ensemble breakdown + optional GradCAM heatmap

Tiered detection strategy:
  Tier-1 (always runs):   LSDA EfficientNet-B4 → fast answer
  Tier-2 (if needed):     Full ensemble (LSDA + Effort + GenConViT)

If Tier-1 confidence is VERY high (> 0.85 fake or < 0.15 fake),
we skip Tier-2 and return immediately — saves ~2s per request for
obvious cases (clear real selfie or obvious GAN output).
"""
import time
import httpx
from fastapi import APIRouter, File, UploadFile, Form, HTTPException, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, HttpUrl
from typing import Optional
from loguru import logger

from core.config import settings
from models.loader import get_ensemble, EnsembleDetector
from utils.preprocessing import preprocess_image, bytes_to_pil
from utils.heatmap import GradCAMHeatmap

router = APIRouter(prefix="/detect", tags=["Detection"])


# ── Response Schema ───────────────────────────────────────────────────────────
class ModelBreakdown(BaseModel):
    lsda_efficientnet_b4: float
    effort_vit_base: float
    genconvit_vae: float


class DetectionResult(BaseModel):
    is_fake: bool
    confidence_pct: float          # 0–100%
    verdict: str                   # "REAL" | "FAKE" | "UNCERTAIN"
    model_breakdown: Optional[ModelBreakdown] = None
    heatmap_base64: Optional[str] = None   # PNG overlay, only when requested
    face_detected: bool
    processing_ms: float
    tier_used: int                  # 1 = fast, 2 = full ensemble
    warning: Optional[str] = None  # e.g. "No face found, used full image"


def _prob_to_verdict(prob: float) -> tuple[bool, str]:
    if prob >= 0.60:
        return True, "FAKE"
    elif prob <= 0.40:
        return False, "REAL"
    else:
        return prob >= 0.5, "UNCERTAIN"


# ── Endpoint: Upload file ─────────────────────────────────────────────────────
@router.post("/image", response_model=DetectionResult)
async def detect_image(
    file: Optional[UploadFile] = File(default=None),
    url: Optional[str] = Form(default=None),
    include_heatmap: bool = Form(default=False),
    fast_mode: bool = Form(default=False),
    ensemble: EnsembleDetector = Depends(get_ensemble),
):
    """
    Detect deepfake in a single image.

    Parameters:
        file            — Upload the image directly (max 10MB)
        url             — OR pass a public image URL (extension sends this)
        include_heatmap — Return GradCAM heatmap overlay (slower, ~+500ms)
        fast_mode       — Force Tier-1 only (use for scroll-triggered quick scan)
    """
    t0 = time.perf_counter()

    # ── Acquire raw bytes ─────────────────────────────────────────────────
    if file is not None:
        if file.size and file.size > settings.MAX_IMAGE_BYTES:
            raise HTTPException(413, f"Image too large (max {settings.MAX_IMAGE_BYTES // 1024 // 1024}MB)")
        raw = await file.read()
    elif url is not None:
        raw = await _fetch_url(url)
    else:
        raise HTTPException(400, "Provide either `file` or `url`.")

    # ── Preprocess ────────────────────────────────────────────────────────
    try:
        tensor, meta = preprocess_image(raw)
    except ValueError as e:
        raise HTTPException(422, f"Image preprocessing failed: {e}")

    warning = "No face detected — used full image crop." if meta.get("fallback_center_crop") else None

    # ── Tier-1: Fast detection ────────────────────────────────────────────
    fast_result = ensemble.predict_fast(tensor)
    tier1_prob = fast_result["prob_fake"]

    # Decide whether to skip Tier-2
    use_tier2 = (
        not fast_mode
        and settings.FAST_MODE_THRESHOLD < tier1_prob < (1 - settings.FAST_MODE_THRESHOLD)
    )

    tier = 1
    breakdown = None
    heatmap_b64 = None
    final_prob = tier1_prob

    # ── Tier-2: Full ensemble ─────────────────────────────────────────────
    if use_tier2:
        tier = 2
        full_result = ensemble.predict(tensor)
        final_prob = full_result["prob_fake"]
        breakdown = ModelBreakdown(**full_result["model_breakdown"])

    # ── GradCAM heatmap (optional) ────────────────────────────────────────
    if include_heatmap:
        try:
            pil_img = bytes_to_pil(raw)
            gcam = GradCAMHeatmap(ensemble.lsda)
            heatmap_b64 = gcam.generate(tensor.requires_grad_(True), pil_img)
        except Exception as e:
            logger.warning(f"Heatmap generation failed: {e}")

    is_fake, verdict = _prob_to_verdict(final_prob)
    ms = (time.perf_counter() - t0) * 1000

    return DetectionResult(
        is_fake=is_fake,
        confidence_pct=round(final_prob * 100, 2),
        verdict=verdict,
        model_breakdown=breakdown,
        heatmap_base64=heatmap_b64,
        face_detected=meta.get("face_detected", False),
        processing_ms=round(ms, 1),
        tier_used=tier,
        warning=warning,
    )


async def _fetch_url(url: str) -> bytes:
    """Fetch image bytes from a public URL (used by browser extension)."""
    # Whitelist only http/https to prevent SSRF
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "URL must start with http:// or https://")

    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            resp = await client.get(url, headers={
                "User-Agent": "DeepFakeDetector/1.0"
            })
            resp.raise_for_status()
            if len(resp.content) > settings.MAX_IMAGE_BYTES:
                raise HTTPException(413, "Remote image too large.")
            return resp.content
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Failed to fetch image URL: {e}")
