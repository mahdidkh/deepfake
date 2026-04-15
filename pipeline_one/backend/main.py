"""
main.py — FastAPI application entrypoint
─────────────────────────────────────────────────────────────────────────────
Run locally:
    uvicorn main:app --host 0.0.0.0 --port 7860 --workers 1

On HuggingFace Spaces:
    The Dockerfile at the root calls this automatically.
    HF Spaces always expose port 7860.
"""
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from loguru import logger
import torch

from core.config import settings
from models.loader import get_ensemble
from routers import image as image_router
from routers import video as video_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Startup: pre-load all models into GPU memory so the first request
    doesn't time out due to model loading latency.
    HuggingFace Spaces T4 GPU wakes up cold — this ensures a warm cache.
    """
    logger.info("=" * 60)
    logger.info(f"🚀 {settings.APP_NAME} v{settings.APP_VERSION} starting…")
    logger.info(f"   CUDA available: {torch.cuda.is_available()}")
    if torch.cuda.is_available():
        logger.info(f"   GPU: {torch.cuda.get_device_name(0)}")
        logger.info(f"   VRAM: {torch.cuda.get_device_properties(0).total_memory / 1e9:.1f} GB")
    logger.info("   Loading ensemble models…")
    get_ensemble()   # Pre-warm: blocks until all 3 models are loaded
    logger.info("   ✅ All models loaded. API ready.")
    logger.info("=" * 60)
    yield
    logger.info("Shutting down — releasing GPU memory.")


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="""
## DeepFake Detection API

Ensemble of 3 SOTA models (Currently using LSDA only):
- **LSDA** (EfficientNet-B4, CVPR 2024) - [ACTIVE]
- **Effort** (ViT-Base, ICML 2025 Spotlight) - [DISABLED]
- **GenConViT** (ConvNeXt + ViT VAE, NeurIPS 2023) - [DISABLED]

### Tiered Detection
- `fast_mode=true` → Tier-1 (LSDA only, ~100ms)
- Default          → Tier-2 (full ensemble, ~2-3s)
    """,
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

# ── CORS: allow browser extension origins ─────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],     # In production, restrict to your extension IDs
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

# ── Routers ───────────────────────────────────────────────────────────────────
app.include_router(image_router.router)
app.include_router(video_router.router)


# ── Health check ──────────────────────────────────────────────────────────────
@app.get("/health", tags=["System"])
async def health():
    ensemble = get_ensemble()
    return {
        "status": "ok",
        "device": str(ensemble.device),
        "cuda": torch.cuda.is_available(),
        "models_loaded": True,
        "version": settings.APP_VERSION,
    }


@app.get("/", tags=["System"])
async def root():
    return {
        "message": f"Welcome to {settings.APP_NAME}",
        "docs": "/docs",
        "health": "/health",
    }
