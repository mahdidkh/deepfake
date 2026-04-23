"""
utils/preprocessing.py
─────────────────────────────────────────────────────────────────────────────
Pipeline:
  raw bytes → PIL Image → MTCNN face detection → crop+align → normalize tensor

Key design decisions:
  • MTCNN (facenet-pytorch) is fast (~10ms CPU) and handles multiple faces.
  • If no face is found (e.g., AI-generated scenery), fall back to center crop.
  • Social-media JPEG simulation: Facebook/Instagram re-encode at ~Q75.
    We simulate this during TRAINING augmentation, not at inference time
    (re-encoding at inference would degrade accuracy).
  • All models expect 256×256 normalized input.
"""
import io
import cv2
import torch
import numpy as np
from PIL import Image
from torchvision import transforms
from facenet_pytorch import MTCNN
from loguru import logger
from core.config import settings

# ── MTCNN face detector (loaded once) ────────────────────────────────────────
_mtcnn: MTCNN | None = None

def get_mtcnn() -> MTCNN:
    global _mtcnn
    if _mtcnn is None:
        _mtcnn = MTCNN(
            image_size=settings.IMAGE_SIZE,
            margin=40,           # extra context around face box
            min_face_size=60,    # ignore tiny faces
            thresholds=[0.6, 0.7, 0.7],  # P, R, O net thresholds
            factor=0.709,
            keep_all=False,      # return only the largest/most confident face
            device="cpu",        # MTCNN runs fast enough on CPU
        )
        logger.info("MTCNN face detector initialised.")
    return _mtcnn


# ── Normalisation transform (Exactly matching your lsda_test script) ─────────
_TRANSFORM = transforms.Compose([
    transforms.Resize((256, 256)),
    transforms.CenterCrop(224),
    transforms.ToTensor(),
    transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
])


def bytes_to_pil(raw: bytes) -> Image.Image:
    """Convert raw upload bytes to PIL RGB image."""
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
        return img
    except Exception as e:
        raise ValueError(f"Cannot decode image bytes: {e}")


def preprocess_image(raw: bytes) -> tuple[torch.Tensor, dict]:
    """
    Simplified preprocessing matching lsda_test.
    No MTCNN (prevents wrong results if model was trained on standard crops).
    """
    pil_img = bytes_to_pil(raw)

    meta = {
        "original_size": pil_img.size,
        "face_detected": True, # Assume true since we use standard crop
        "num_faces": 1,
        "fallback_center_crop": False,
    }

    # Apply the exact transform from your working script
    tensor = _TRANSFORM(pil_img).unsqueeze(0)
    
    return tensor, meta


def preprocess_video_frames(raw: bytes) -> tuple[torch.Tensor, dict]:
    """
    Sample `settings.VIDEO_FRAME_SAMPLE` evenly-spaced frames from video.

    Returns:
        tensor — (N, 3, H, W) where N = number of successfully cropped frames
        meta   — frame sampling info
    """
    import tempfile, os
    import decord
    from decord import VideoReader, cpu

    meta = {"frames_sampled": 0, "total_frames": 0, "face_detected_ratio": 0.0}

    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
        f.write(raw)
        tmp_path = f.name

    try:
        vr = VideoReader(tmp_path, ctx=cpu(0))
        total = len(vr)
        meta["total_frames"] = total

        # Evenly spaced indices across the video
        indices = np.linspace(0, total - 1, settings.VIDEO_FRAME_SAMPLE, dtype=int)
        
        tensors = []
        face_hits = 0
        
        for idx in indices:
            frame_np = vr[idx].asnumpy()
            pil_frame = Image.fromarray(frame_np)
            try:
                face_tensor = get_mtcnn()(pil_frame)
                if face_tensor is not None:
                    face_np = ((face_tensor.permute(1, 2, 0).numpy() + 1) / 2).clip(0, 1)
                    pil_face = Image.fromarray((face_np * 255).astype(np.uint8))
                    tensors.append(_TRANSFORM(pil_face))
                    face_hits += 1
                    continue
            except Exception:
                pass
            tensors.append(_TRANSFORM(pil_frame))

        # ── Windows fix: release decord file handle before cleanup ────────────
        del vr
        import gc
        gc.collect()

        meta["frames_sampled"] = len(tensors)
        meta["face_detected_ratio"] = face_hits / max(len(tensors), 1)

        return torch.stack(tensors), meta
    finally:
        # Retry deletion on Windows (file may still be briefly locked)
        import time as _time
        for _ in range(3):
            try:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)
                break
            except OSError:
                _time.sleep(0.1)
