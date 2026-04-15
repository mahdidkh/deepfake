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
from utils.synthid import check_synthid

import sys
import os
# Add pipeline_two/backend/analyze_images to Python path dynamically
pipeline_two_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../pipeline_two/backend/analyze_images"))
if pipeline_two_path not in sys.path:
    sys.path.append(pipeline_two_path)

try:
    import fft_detector
except ImportError:
    fft_detector = None

try:
    import noise_detector
except ImportError:
    noise_detector = None

try:
    import background_detector
except ImportError:
    background_detector = None

try:
    import correlation_detector
except ImportError:
    correlation_detector = None

try:
    import gradient_detector
except ImportError:
    gradient_detector = None

try:
    import symmetry_detector
except ImportError:
    symmetry_detector = None

try:
    import histogram_detector
except ImportError:
    histogram_detector = None

try:
    import dct_detector
except ImportError:
    dct_detector = None

try:
    import dimension_detector
except ImportError:
    dimension_detector = None

try:
    import glcm_detector
except ImportError:
    glcm_detector = None

try:
    import lbp_detector
except ImportError:
    lbp_detector = None

try:
    import skin_detector
except ImportError:
    skin_detector = None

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
    analysis_mode: str = Form(default="ai"),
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

    synthid_warning_msg = None
    # ── Google SynthID Check (New) ──────────────────────────────────────────
    if analysis_mode == "ai":
        is_google, msg = await check_synthid(raw)
        if is_google:
            ms = (time.perf_counter() - t0) * 1000
            return DetectionResult(
                is_fake=True,
                confidence_pct=99.9,
                verdict="FAKE",
                model_breakdown=None,
                heatmap_base64=None,
                face_detected=False,
                processing_ms=round(ms, 1),
                tier_used=0, # Tier 0 = digital watermarks / metadata
                warning="Detected Google AI SynthID digital watermark.",
            )
        elif msg and ("quota exhausted" in msg or "rate limited" in msg):
            synthid_warning_msg = "QUOTA_EXHAUSTED"

    # ── Scientific Analysis (Pipeline Two) ────────────────────────────────────────
    if analysis_mode == "scientific":
        import numpy as np
        try:
            pil_img = bytes_to_pil(raw).convert("L")
            gray = np.array(pil_img)
            mean_brightness = gray.mean()
            dark_pixel_ratio = (gray < 50).mean()
            is_night_photo = (mean_brightness < 65) or (dark_pixel_ratio > 0.40)
        except Exception:
            is_night_photo = False
            
        total_points = 0
        max_possible = 26  # Added 6 new points
        flags = []
        raw_metrics = {}
        
        # 1. FFT
        if fft_detector is not None:
            if is_night_photo:
                flags.append("🟢 FFT ignorée (Image de nuit, risque de faux positif).")
            else:
                fft_score, fft_flags, metrics = fft_detector.fft_analyze(raw)
                flatness = metrics.get('flatness', 0.0)
                raw_metrics['fft'] = flatness
                if flatness > 0.35: total_points += 4
                elif fft_score >= 0.8: total_points += 3 # flatness > 0.15
                elif fft_score >= 0.6: total_points += 2
                elif fft_score >= 0.4: total_points += 1
                flags.extend(fft_flags)
            
        # 2. Camera Noise / SNR
        if noise_detector is not None:
            noise_score, noise_flags, metrics = noise_detector.noise_analyze(raw)
            snr = metrics.get('snr', 0.0)
            raw_metrics['snr'] = snr
            if snr > 50: total_points += 3
            elif noise_score >= 0.8: total_points += 3
            elif noise_score >= 0.6: total_points += 2
            flags.extend(noise_flags)
            
        # 3. Background Uniformity
        if background_detector is not None:
            bg_score, bg_flags, metrics = background_detector.bg_analyze(raw)
            bg_std = metrics.get('bg_std', 100.0)
            raw_metrics['bg_std'] = bg_std
            pts = 0
            if bg_score >= 0.8: pts = 2
            elif bg_score >= 0.6: pts = 1
            
            if is_night_photo:
                pts *= 0.5  # Reduce weight of background analysis
            
            total_points += pts
            flags.extend(bg_flags)
            
        # 4. Color Channel Correlation
        if correlation_detector is not None:
            corr_score, corr_flags, metrics = correlation_detector.correlation_analyze(raw)
            gb_corr = metrics.get('gb_corr', 0.0)
            raw_metrics['gb_corr'] = gb_corr
            if gb_corr > 0.97: total_points += 4
            elif corr_score >= 0.8: total_points += 2
            elif corr_score >= 0.6: total_points += 1
            flags.extend(corr_flags)
            
        # 5. Gradient / Smooth Ratio
        if gradient_detector is not None:
            grad_score, grad_flags = gradient_detector.gradient_analyze(raw)
            if grad_score >= 0.6: total_points += 2
            elif grad_score >= 0.4: total_points += 1
            flags.extend(grad_flags)
            
        # 6. Facial Symmetry
        if symmetry_detector is not None:
            sym_score, sym_flags = symmetry_detector.symmetry_analyze(raw)
            if sym_score >= 0.3: total_points += 1
            flags.extend(sym_flags)
            
        # 7. Histogram
        if histogram_detector is not None:
            hist_score, hist_flags = histogram_detector.histogram_analyze(raw)
            if hist_score >= 0.6: total_points += 2
            elif hist_score >= 0.3: total_points += 1
            flags.extend(hist_flags)
            
        # 8. DCT
        if dct_detector is not None:
            _, dct_flags = dct_detector.dct_analyze(raw)
            flags.extend(dct_flags)
            
        # 9. Dimension
        if dimension_detector is not None:
            dim_score, dim_flags = dimension_detector.dimension_analyze(raw)
            if dim_score >= 0.6: total_points += 2
            elif dim_score >= 0.3: total_points += 1
            flags.extend(dim_flags)
            
        # 10. GLCM Texture Analysis
        if glcm_detector is not None:
            g_pts, g_flags, g_met = glcm_detector.glcm_analyze(raw)
            total_points += g_pts
            flags.extend(g_flags)
            
        # 11. LBP Texture Pattern
        if lbp_detector is not None:
            l_pts, l_flags, l_met = lbp_detector.lbp_analyze(raw)
            total_points += l_pts
            flags.extend(l_flags)

        # 12. Skin HF Check
        if skin_detector is not None:
            s_pts, s_flags, s_met = skin_detector.skin_analyze(raw)
            total_points += s_pts
            flags.extend(s_flags)
            
        # Combine Scoring
        confidence = (total_points / max_possible) * 100.0
        
        # Check Combo Rules
        f_fft = raw_metrics.get('fft', 0.0)
        f_gb = raw_metrics.get('gb_corr', 0.0)
        f_snr = raw_metrics.get('snr', 0.0)
        f_bg = raw_metrics.get('bg_std', 100.0)
        
        combos = []
        if f_fft > 0.35 and f_gb > 0.97:
            combos.append(("Combo: FFT + G-B Correlation", 93.0))
        if f_snr > 55 and f_bg < 5.0:
            combos.append(("Combo: SNR + Background", 90.0))
        if f_fft > 0.30 and f_snr > 50 and f_bg < 8.0:
            combos.append(("Combo: FFT + SNR + Background", 95.0))
        if f_gb > 0.97 and f_bg < 5.0:
            combos.append(("Combo: G-B + Background", 91.0))
            
        if combos:
            best = max(combos, key=lambda x: x[1])
            verdict = "FAKE"
            is_fake = True
            confidence = best[1]
            flags.insert(0, f"🔥 {best[0]} !")
        else:
            # Scaling matching the developer guide requirements (26 base max)
            if total_points >= 18:
                confidence = max(confidence, 95.0)
                verdict = "FAKE"
                is_fake = True
            elif total_points >= 13:
                confidence = 80.0
                verdict = "FAKE"
                is_fake = True
            elif total_points >= 8:
                confidence = 55.0
                verdict = "UNCERTAIN"
                is_fake = False
            elif total_points >= 4:
                confidence = 25.0
                verdict = "REAL"  # PROBABLY REAL
                is_fake = False
            else:
                confidence = min(confidence, 10.0)
                verdict = "REAL"
                is_fake = False
            
        # Format flags visually
        formatted_flags = []
        for f in flags:
            if "Original" in f: formatted_flags.append(f"🟢 {f}")
            elif "⚠️" in f or "🟠" in f or "Incertain" in f or "Suspect" in f or "JPEG Faible" in f or "Faible Indic" in f: 
                formatted_flags.append(f"🟠 {f}")
            else: formatted_flags.append(f"🔴 {f}")
            
        warning_msg = f"Points IA : {total_points}/{max_possible}\n" + "\n".join(f"• {f}" for f in formatted_flags)
        
        ms = (time.perf_counter() - t0) * 1000
        
        return DetectionResult(
            is_fake=is_fake,
            confidence_pct=round(confidence, 2),
            verdict=verdict,
            model_breakdown=None,
            heatmap_base64=None,
            face_detected=False,
            processing_ms=round(ms, 1),
            tier_used=3,         # 3 = Scientific Mode
            warning=warning_msg,
        )

    # ── AI Analysis (Pipeline One) ───────────────────────────────────────────────
    # ── Preprocess ────────────────────────────────────────────────────────
    try:
        tensor, meta = preprocess_image(raw)
    except ValueError as e:
        raise HTTPException(422, f"Image preprocessing failed: {e}")

    warning = "No face detected — used full image crop." if meta.get("fallback_center_crop") else None
    if synthid_warning_msg:
        warning = synthid_warning_msg if not warning else f"{synthid_warning_msg}\n{warning}"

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
