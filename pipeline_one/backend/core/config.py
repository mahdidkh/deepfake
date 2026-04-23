"""
core/config.py — Central configuration using pydantic-settings.
All values can be overridden via environment variables or a .env file.
"""
from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).parent.parent / ".env", 
        env_file_encoding="utf-8"
    )

    # ── API ────────────────────────────────────────────────────────────────
    APP_NAME: str = "DeepFake Detection API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    CORS_ORIGINS: list[str] = [
        "chrome-extension://*",
        "moz-extension://*",
        "http://localhost:*",
    ]

    # ── Model Weights ──────────────────────────────────────────────────────
    # On HuggingFace Spaces, these are downloaded at startup via HF Hub.
    WEIGHTS_DIR: Path = Path("./weights")
    LSDA_WEIGHTS: str = "lsda_best.pth"          # EfficientNet-B4 + LSDA
    EFFORT_WEIGHTS: str = "effort_best.pth"       # ICML'25 Spotlight
    GENCONVIT_ED_WEIGHTS: str = "genconvit_ed.pth"
    GENCONVIT_VAE_WEIGHTS: str = "genconvit_vae_inference.pth"

    # HuggingFace Hub repo where you upload your weights
    HF_WEIGHTS_REPO: str = "your-username/deepfake-detector-weights"

    # ── Ensemble ──────────────────────────────────────────────────────────
    # Learned weights from calibration; must sum to 1.0
    LSDA_WEIGHT: float = 1.00
    EFFORT_WEIGHT: float = 0.00
    GENCONVIT_WEIGHT: float = 0.00

    # ── Inference ─────────────────────────────────────────────────────────
    DEVICE: str = "cuda"          # "cuda" or "cpu" — auto-detected at startup
    IMAGE_SIZE: int = 224   # Must be 224 — required by ViT-Base/16 and ViT-Small/16
    MAX_IMAGE_BYTES: int = 10 * 1024 * 1024   # 10 MB
    MAX_VIDEO_BYTES: int = 100 * 1024 * 1024  # 100 MB
    VIDEO_FRAME_SAMPLE: int = 16   # frames to sample per video
    VIDEO_FRAME_STRIDE: int = 4    # sample every N frames (temporal spread)

    # ── Eye Blink Analysis ────────────────────────────────────────────────
    BLINK_EAR_THRESHOLD: float = 0.20
    BLINK_MAX_FRAMES: int = 450    # 15 seconds at 30fps

    # ── Landmark Consistency Analysis ─────────────────────────────────────
    LANDMARK_JITTER_THRESHOLD: float = 0.015  # Max allowed std of velocity (normalized)
    LANDMARK_SPIKE_THRESHOLD: float = 0.08   # Max allowed single-frame jump (normalized)
    LANDMARK_STABILITY_WEIGHT: float = 0.7   # Weight for jitter vs spikes
    
    # ── Texture & Skin Frequency Analysis ──────────────────────────────────
    TEXTURE_VARIANCE_THRESHOLD: float = 50.0  # Laplacian variance < 50 = too smooth

    # ── Optical Flow Analysis ──────────────────────────────────────────────
    OPTICAL_FLOW_DIVERGENCE_THRESHOLD: float = 0.25  # High = suspicious divergence
    OPTICAL_FLOW_SAMPLE_PAIRS: int = 12             # Pairs of frames to analyze


    # ── Tiered Detection ─────────────────────────────────────────────────
    # Tier-1: fast single-model response  (< 150 ms on GPU)
    # Tier-2: full ensemble response      (< 3 s on GPU)
    FAST_MODE_THRESHOLD: float = 0.30   # if Tier-1 confidence > this, skip Tier-2
    HEATMAP_ENABLED: bool = True         # GradCAM heatmap on ensemble endpoint

    # ── Rate Limiting ─────────────────────────────────────────────────────
    RATE_LIMIT_PER_MINUTE: int = 60

    # ── External AI ───────────────────────────────────────────────────────
    GENAI_API_KEY: str = ""  # For SynthID detection via Gemini

settings = Settings()
