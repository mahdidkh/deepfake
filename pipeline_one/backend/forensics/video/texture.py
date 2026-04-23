"""
forensics/video/texture.py
─────────────────────────────────────────────────────────────────────────────
Texture & Skin Frequency Analysis.
Detects over-smoothed skin in AI-generated faces by analyzing the variance 
of the Laplacian filter on face crops.
"""

import os
import cv2
import numpy as np
import torch
from typing import List, Dict, Optional
from pydantic import BaseModel
from loguru import logger
from PIL import Image

from core.config import settings
from utils.preprocessing import get_mtcnn

class TextureStats(BaseModel):
    mean_variance: float
    min_variance: float
    max_variance: float
    verdict: str                  # "REAL", "FAKE", "UNCERTAIN"
    variance_timeline: List[float]

def analyze_texture(video_bytes: bytes) -> TextureStats:
    """
    Analyzes high-frequency skin texture consistency across video frames.
    Low variance suggests over-smoothed (AI-generated) skin.
    """
    import tempfile
    import decord
    from decord import VideoReader, cpu
    import gc

    # Write bytes to temp file for decord
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
        f.write(video_bytes)
        tmp_path = f.name

    try:
        vr = VideoReader(tmp_path, ctx=cpu(0))
        total_frames = len(vr)
        
        # Sample frames (standard 16 for consistency with ensemble)
        sample_size = settings.VIDEO_FRAME_SAMPLE
        indices = np.linspace(0, total_frames - 1, sample_size, dtype=int)
        
        variance_history = []
        mtcnn = get_mtcnn()

        for idx in indices:
            frame_np = vr[idx].asnumpy()
            pil_img = Image.fromarray(frame_np)
            
            try:
                # MTCNN returns a tensor (3, H, W) normalized if it finds a face
                # We need the crop itself for texture analysis
                # But get_mtcnn()(img) returns the normalized tensor.
                # Let's use detect() to get boxes and then crop manually to get raw pixels.
                boxes, _ = mtcnn.detect(pil_img)
                
                if boxes is not None and len(boxes) > 0:
                    box = boxes[0].astype(int)
                    # Clip box to image boundaries
                    x1, y1, x2, y2 = box
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(pil_img.width, x2), min(pil_img.height, y2)
                    
                    face_crop = frame_np[y1:y2, x1:x2]
                    
                    if face_crop.size > 0:
                        # Convert to grayscale
                        face_gray = cv2.cvtColor(face_crop, cv2.COLOR_RGB2GRAY)
                        # Compute Laplacian variance
                        lap_var = cv2.Laplacian(face_gray, cv2.CV_64F).var()
                        variance_history.append(float(lap_var))
            except Exception as e:
                logger.warning(f"Texture analysis failed for frame {idx}: {e}")
                continue

        # Release decord reader
        del vr
        gc.collect()

        if not variance_history:
            return TextureStats(
                mean_variance=0.0, min_variance=0.0, max_variance=0.0,
                verdict="UNCERTAIN", variance_timeline=[]
            )

        mean_var = np.mean(variance_history)
        min_var = np.min(variance_history)
        max_var = np.max(variance_history)
        
        # Threshold logic from user suggestion (< 50 = suspiciously smooth)
        threshold = settings.TEXTURE_VARIANCE_THRESHOLD
        
        verdict = "REAL"
        if mean_var < threshold:
            verdict = "FAKE"
        elif mean_var < threshold * 1.5:  # Buffer zone for uncertainty
            verdict = "UNCERTAIN"

        return TextureStats(
            mean_variance=round(float(mean_var), 2),
            min_variance=round(float(min_var), 2),
            max_variance=round(float(max_var), 2),
            verdict=verdict,
            variance_timeline=variance_history
        )

    finally:
        # Cleanup temp file
        import time as _time
        for _ in range(3):
            try:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)
                break
            except OSError:
                _time.sleep(0.1)
