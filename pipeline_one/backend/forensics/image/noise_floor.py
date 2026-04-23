"""
Noise Floor Deepfake Detector
Real camera sensors produce characteristic noise patterns.
Deepfakes are often over-smooth or have inconsistent noise across regions.
"""
import cv2
import numpy as np
import pywt
from core.verdict_engine import ForensicScore


def _estimate_sigma(channel: np.ndarray) -> float:
    """Robust noise estimate via MAD on HH wavelet subband."""
    _, (_, _, hh) = pywt.dwt2(channel.astype(np.float32), "haar")
    return float(np.median(np.abs(hh)) / 0.6745)


def run(face_bgr: np.ndarray) -> ForensicScore:
    try:
        gray = cv2.cvtColor(face_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        h, w = gray.shape

        # Global noise level
        global_sigma = _estimate_sigma(gray)

        # Local noise across 8×8 blocks
        block = max(h // 8, 16)
        local_sigmas = []
        for i in range(0, h - block, block):
            for j in range(0, w - block, block):
                patch = gray[i:i + block, j:j + block]
                local_sigmas.append(_estimate_sigma(patch))

        local_sigmas = np.array(local_sigmas)
        local_var = float(np.std(local_sigmas))
        local_mean = float(np.mean(local_sigmas))

        # Heuristics
        # 1. Over-smooth → low global noise (typical of synthesized faces)
        smooth_score = float(np.clip(1.0 - global_sigma / 6.0, 0.0, 1.0))
        # 2. Noise inconsistency → splicing / blending artefacts
        inconsistency = float(np.clip(local_var / (local_mean + 1e-6), 0.0, 1.0))

        score = 0.55 * smooth_score + 0.45 * inconsistency
        score = float(np.clip(score, 0.0, 1.0))

        return ForensicScore(
            name="noise_floor",
            label="Noise Floor Analysis",
            score=score,
            confidence=0.72,
            available=True,
            details=f"σ_global={global_sigma:.2f}, σ_local_std={local_var:.2f}",
        )
    except Exception as e:
        return ForensicScore("noise_floor", "Noise Floor Analysis", 0.5, 0.0, False, str(e))
