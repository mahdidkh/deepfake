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


# ── Normalisation transform (ImageNet stats used by all 3 backbones) ─────────
_NORMALIZE = transforms.Normalize(
    mean=[0.485, 0.456, 0.406],
    std=[0.229, 0.224, 0.225],
)

_TRANSFORM = transforms.Compose([
    transforms.Resize((settings.IMAGE_SIZE, settings.IMAGE_SIZE)),
    transforms.ToTensor(),
    _NORMALIZE,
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
    Full preprocessing pipeline for a single image.

    Returns:
        tensor  — (1, 3, H, W) ready for model inference
        meta    — dict with face detection info
    """
    pil_img = bytes_to_pil(raw)
    mtcnn = get_mtcnn()

    meta = {
        "original_size": pil_img.size,
        "face_detected": False,
        "num_faces": 0,
        "fallback_center_crop": False,
    }

    # ── Attempt face detection ────────────────────────────────────────────
    try:
        face_tensor = mtcnn(pil_img)   # returns (3, H, W) float32 or None
        if face_tensor is not None:
            # MTCNN already normalises to [-1, 1]; re-apply ImageNet stats
            # by converting back to [0,1] first
            face_np = ((face_tensor.permute(1, 2, 0).numpy() + 1) / 2).clip(0, 1)
            face_pil = Image.fromarray((face_np * 255).astype(np.uint8))
            tensor = _TRANSFORM(face_pil).unsqueeze(0)
            meta["face_detected"] = True
            meta["num_faces"] = 1
            return tensor, meta
    except Exception as e:
        logger.warning(f"MTCNN failed: {e} — falling back to center crop.")

    # ── Fallback: center crop (works for full-image AI art, no-face deepfakes) ─
    tensor = _TRANSFORM(pil_img).unsqueeze(0)
    meta["fallback_center_crop"] = True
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
        frames_rgb = vr.get_batch(indices).asnumpy()  # (N, H, W, 3)

        tensors = []
        face_hits = 0
        for frame_np in frames_rgb:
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

        meta["frames_sampled"] = len(tensors)
        meta["face_detected_ratio"] = face_hits / max(len(tensors), 1)

        return torch.stack(tensors), meta
    finally:
        os.unlink(tmp_path)
