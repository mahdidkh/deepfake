"""
rPPG (Remote PhotoPlethysmoGraphy) Biological Signal Detector
Real faces show subtle periodic color changes due to blood flow (heartbeat).
Deepfakes synthesize skin uniformly — no physiological pulse signal.
"""
import cv2
import numpy as np
from scipy.signal import butter, filtfilt, welch
from core.verdict_engine import ForensicScore


def _bandpass(signal: np.ndarray, fs: float, low=0.7, high=3.5) -> np.ndarray:
    """Bandpass filter for heart rate frequencies (42–210 BPM)."""
    nyq = fs / 2.0
    b, a = butter(3, [low / nyq, high / nyq], btype="band")
    return filtfilt(b, a, signal)


def _extract_green_channel(frame: np.ndarray, roi_fraction=0.4) -> float:
    """Extract mean green channel from forehead ROI."""
    h, w = frame.shape[:2]
    y1 = int(h * 0.05)
    y2 = int(h * 0.05 + h * roi_fraction * 0.5)
    x1 = int(w * 0.25)
    x2 = int(w * 0.75)
    roi = frame[y1:y2, x1:x2]
    if roi.size == 0:
        return 0.0
    return float(roi[:, :, 1].mean())   # Green channel (BGR)


def run(frames: list, fps: float = 25.0) -> ForensicScore:
    """
    frames: list of BGR numpy arrays (face crops from video).
    fps: video frame rate.
    """
    if len(frames) < int(fps * 3):   # need at least 3 seconds
        return ForensicScore("rppg", "rPPG Biological Signal", 0.5, 0.2, True, "Too few frames for rPPG")

    raw_signal = np.array([_extract_green_channel(f) for f in frames])

    # Detrend
    raw_signal = raw_signal - np.mean(raw_signal)

    # Bandpass filter (heart rate range)
    try:
        filtered = _bandpass(raw_signal, fps)
    except Exception:
        return ForensicScore("rppg", "rPPG Biological Signal", 0.5, 0.2, True, "Filter failed")

    # Compute SNR using Welch PSD
    freqs, psd = welch(filtered, fs=fps, nperseg=min(256, len(filtered)))
    hr_mask = (freqs >= 0.7) & (freqs <= 3.5)
    noise_mask = ~hr_mask

    signal_power = psd[hr_mask].max() if hr_mask.any() else 0.0
    noise_power = psd[noise_mask].mean() if noise_mask.any() else 1e-6
    snr = signal_power / (noise_power + 1e-6)

    # High SNR → clear heartbeat signal → real face
    # Low SNR  → no pulse → synthesized / deepfake
    if snr > 8.0:
        score = 0.1    # definitely real-like
    elif snr > 3.0:
        score = 0.35
    elif snr > 1.5:
        score = 0.60
    else:
        score = 0.80   # no pulse detected → suspicious

    signal_std = float(np.std(filtered))
    score = float(np.clip(score, 0.0, 1.0))

    return ForensicScore(
        name="rppg",
        label="rPPG Biological Signal",
        score=score,
        confidence=0.68,
        available=True,
        details=f"SNR={snr:.2f}, Signal_std={signal_std:.4f}",
    )
