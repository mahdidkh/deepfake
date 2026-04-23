"""
FFT Frequency Domain Deepfake Detector
GAN models leave periodic upsampling artifacts detectable via Fast Fourier Transform.
"""
import cv2
import numpy as np
from scipy.signal import find_peaks
from core.verdict_engine import ForensicScore


def _radial_average(magnitude: np.ndarray) -> np.ndarray:
    h, w = magnitude.shape
    cy, cx = h // 2, w // 2
    Y, X = np.ogrid[:h, :w]
    dist = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2).astype(int)
    max_r = min(cy, cx)
    radial = np.array([
        magnitude[dist == r].mean() if (dist == r).sum() > 0 else 0.0
        for r in range(1, max_r)
    ])
    return radial


def run(face_bgr: np.ndarray) -> ForensicScore:
    try:
        gray = cv2.cvtColor(face_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)

        # 2-D FFT → magnitude spectrum
        f = np.fft.fft2(gray)
        fshift = np.fft.fftshift(f)
        magnitude = np.log1p(np.abs(fshift))

        # Blank DC component
        h, w = magnitude.shape
        cy, cx = h // 2, w // 2
        magnitude[cy - 4:cy + 4, cx - 4:cx + 4] = 0

        # Radial average
        radial = _radial_average(magnitude)
        if len(radial) < 20:
            return ForensicScore("frequency", "Frequency (FFT)", 0.5, 0.3, True, "Too small for FFT")

        # Smooth & detect anomalous peaks (GAN grid artifacts)
        smooth = np.convolve(radial, np.ones(7) / 7, mode="same")
        residual = radial - smooth
        peaks, props = find_peaks(residual, height=0.3, distance=8)

        # Score: more peaks = more GAN-like
        raw_score = min(len(peaks) / 8.0, 1.0)

        # Also check for checkerboard pattern (transposed convolution artefact)
        # High energy at Nyquist frequencies
        corner_energy = (
            magnitude[:8, :8].mean()
            + magnitude[-8:, :8].mean()
            + magnitude[:8, -8:].mean()
            + magnitude[-8:, -8:].mean()
        ) / 4
        center_energy = magnitude[cy - 20:cy + 20, cx - 20:cx + 20].mean()
        checkerboard = min(corner_energy / (center_energy + 1e-6), 1.0)

        score = 0.6 * raw_score + 0.4 * checkerboard
        score = float(np.clip(score, 0.0, 1.0))

        return ForensicScore(
            name="frequency",
            label="Frequency Analysis (FFT)",
            score=score,
            confidence=0.75,
            available=True,
            details=f"Peaks: {len(peaks)}, Checkerboard: {checkerboard:.2f}",
        )
    except Exception as e:
        return ForensicScore("frequency", "Frequency Analysis (FFT)", 0.5, 0.0, False, str(e))
