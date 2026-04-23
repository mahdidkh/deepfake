"""
forensics/video/optical_flow.py
─────────────────────────────────────────────────────────────────────────────
Optical Flow Inconsistency Analysis.
Detects face-swap artifacts by identifying divergent motion between the 
face region and the background using dense optical flow.
"""

import os
import cv2
import numpy as np
from typing import List, Dict, Optional
from pydantic import BaseModel
from loguru import logger
from PIL import Image

from core.config import settings
from utils.preprocessing import get_mtcnn

class OpticalFlowStats(BaseModel):
    divergence_score: float       # Final aggregated inconsistency score
    mean_face_magnitude: float
    mean_bg_magnitude: float
    verdict: str                  # "REAL", "FAKE", "UNCERTAIN"
    divergence_timeline: List[float]

def analyze_optical_flow(video_bytes: bytes) -> OpticalFlowStats:
    """
    Analyzes pixel motion coherence between the face and background across frame pairs.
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
        
        if total_frames < 2:
            return OpticalFlowStats(
                divergence_score=0.0, mean_face_magnitude=0.0, mean_bg_magnitude=0.0,
                verdict="UNCERTAIN", divergence_timeline=[]
            )

        # Sample frame pairs
        num_pairs = settings.OPTICAL_FLOW_SAMPLE_PAIRS
        # We need pairs (i, i+1), so indices should stop before the end
        stride = max(1, (total_frames - 2) // num_pairs)
        indices = [i for i in range(0, total_frames - 1, stride)][:num_pairs]

        divergence_history = []
        face_magnitudes = []
        bg_magnitudes = []
        
        mtcnn = get_mtcnn()

        for idx in indices:
            # Get consecutive frames
            prev_frame = vr[idx].asnumpy()
            curr_frame = vr[idx+1].asnumpy()
            
            # Convert to grayscale for optical flow
            prev_gray = cv2.cvtColor(prev_frame, cv2.COLOR_RGB2GRAY)
            curr_gray = cv2.cvtColor(curr_frame, cv2.COLOR_RGB2GRAY)
            
            # Compute Dense Optical Flow (Farneback)
            # Parameters from recommendation
            flow = cv2.calcOpticalFlowFarneback(
                prev_gray, curr_gray, None, 
                pyr_scale=0.5, levels=3, winsize=15, 
                iterations=3, poly_n=5, poly_sigma=1.2, flags=0
            )
            
            # Compute magnitude and angle
            mag, ang = cv2.cartToPolar(flow[..., 0], flow[..., 1])
            
            # Detect face in the current frame to create mask
            pil_img = Image.fromarray(curr_frame)
            try:
                boxes, _ = mtcnn.detect(pil_img)
                
                if boxes is not None and len(boxes) > 0:
                    box = boxes[0].astype(int)
                    x1, y1, x2, y2 = box
                    # Clip to image boundaries
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(pil_img.width, x2), min(pil_img.height, y2)
                    
                    # Create face mask
                    h, w = prev_gray.shape
                    mask = np.zeros((h, w), dtype=np.uint8)
                    mask[y1:y2, x1:x2] = 1
                    
                    # Calculate stats inside vs outside
                    face_mag = np.mean(mag[mask == 1])
                    bg_mag = np.mean(mag[mask == 0])
                    
                    # Simple divergence: relative difference in magnitude
                    # In a coherent video, they should scale together (head move = zoom/pan usually)
                    # This is a simplified proxy for divergence
                    if bg_mag > 0.01: # Avoid division by zero in static videos
                        diff = abs(face_mag - bg_mag) / (bg_mag + 1e-6)
                        divergence_history.append(float(diff))
                        face_magnitudes.append(float(face_mag))
                        bg_magnitudes.append(float(bg_mag))
                    
            except Exception as e:
                logger.warning(f"Optical flow analysis failed for frame {idx}: {e}")
                continue

        # Release video file handle
        del vr
        gc.collect()

        if not divergence_history:
            return OpticalFlowStats(
                divergence_score=0.0, mean_face_magnitude=0.0, mean_bg_magnitude=0.0,
                verdict="UNCERTAIN", divergence_timeline=[]
            )

        mean_div = np.mean(divergence_history)
        avg_face = np.mean(face_magnitudes)
        avg_bg = np.mean(bg_magnitudes)
        
        # Threshold logic
        threshold = settings.OPTICAL_FLOW_DIVERGENCE_THRESHOLD
        
        verdict = "REAL"
        if mean_div > threshold:
            verdict = "FAKE"
        elif mean_div > threshold * 0.7:
            verdict = "UNCERTAIN"

        return OpticalFlowStats(
            divergence_score=round(float(mean_div), 4),
            mean_face_magnitude=round(float(avg_face), 4),
            mean_bg_magnitude=round(float(avg_bg), 4),
            verdict=verdict,
            divergence_timeline=divergence_history
        )

    finally:
        # File cleanup
        import time as _time
        for _ in range(3):
            try:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)
                break
            except OSError:
                _time.sleep(0.1)
