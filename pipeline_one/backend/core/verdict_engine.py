"""
core/verdict_engine.py
─────────────────────────────────────────────────────────────────────────────
Shared data structures for forensic analysis modules.
ForensicScore is a lightweight result container used by all forensic detectors.
"""
from dataclasses import dataclass


@dataclass
class ForensicScore:
    """
    Standardised result returned by every forensic analysis module.

    Attributes:
        name        — short identifier, e.g. "rppg", "frequency"
        label       — human-readable name shown in the UI
        score       — probability of being FAKE  (0.0 = real, 1.0 = fake)
        confidence  — how reliable this detector is (0.0–1.0)
        available   — False if the detector could not run (too few frames, etc.)
        details     — optional debug string (SNR values, peak counts, etc.)
    """
    name: str
    label: str
    score: float
    confidence: float
    available: bool
    details: str = ""
