"""
forensics/video/blink.py
─────────────────────────────────────────────────────────────────────────────
Eye Blink Analysis using Mediapipe Tasks API and Eye Aspect Ratio (EAR).

This version uses the modern Mediapipe Tasks API (0.10.x+) to avoid 
attribute errors found in legacy 'solutions' builds.
"""

import os
import urllib.request
import numpy as np
import cv2
import mediapipe as mp
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
import time
from typing import Optional, List, Dict
from pydantic import BaseModel
from loguru import logger
from core.config import settings

# ── Model Download Helper ───────────────────────────────────────────────────
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
MODEL_PATH = os.path.join(settings.WEIGHTS_DIR, "face_landmarker.task")

def ensure_model():
    """Download the face landmarker task file if it doesn't exist."""
    if not os.path.exists(MODEL_PATH):
        logger.info(f"Downloading Mediapipe model: {MODEL_URL}")
        os.makedirs(settings.WEIGHTS_DIR, exist_ok=True)
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
        logger.success(f"Model saved to {MODEL_PATH}")

# ── Landmark Mappings ───────────────────────────────────────────────────────
# These indices correspond to the 468/478 Face Mesh landmarks
LEFT_EYE_LANDMARKS = [33, 160, 158, 133, 153, 144]
RIGHT_EYE_LANDMARKS = [362, 385, 387, 263, 373, 380]

class BlinkStats(BaseModel):
    blinks_detected: int
    blinks_per_minute: float
    avg_duration_ms: float
    symmetry_score: float
    regularity_score: float
    verdict: str                  # "REAL", "FAKE", "UNCERTAIN"
    ear_timeline: List[float]

def calculate_ear(landmarks: list) -> float:
    """Calculate Eye Aspect Ratio (EAR) from geometry."""
    d_v1 = np.linalg.norm(np.array(landmarks[1]) - np.array(landmarks[5]))
    d_v2 = np.linalg.norm(np.array(landmarks[2]) - np.array(landmarks[4]))
    d_h = np.linalg.norm(np.array(landmarks[0]) - np.array(landmarks[3]))
    return (d_v1 + d_v2) / (2.0 * d_h)

def analyze_blinks(video_bytes: bytes) -> BlinkStats:
    """
    Analyzes Eye Aspect Ratio (EAR) across video frames using the Tasks API.
    """
    import tempfile, os
    import decord
    from decord import VideoReader, cpu

    ensure_model()

    # Write bytes to temp file
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
        f.write(video_bytes)
        tmp_path = f.name

    try:
        vr = VideoReader(tmp_path, ctx=cpu(0))
        fps = vr.get_avg_fps()
        total_frames = len(vr)
        
        max_frames = min(total_frames, getattr(settings, 'BLINK_MAX_FRAMES', 450))
        # indices = range(max_frames)
        # ── Refactored to process frame-by-frame to save memory ───────────────
        
        # Initialize Face Landmarker (New Tasks API)
        base_options = python.BaseOptions(model_asset_path=MODEL_PATH)
        options = vision.FaceLandmarkerOptions(
            base_options=base_options,
            output_face_blendshapes=False,
            num_faces=1,
            running_mode=vision.RunningMode.IMAGE
        )
        
        ear_history = []
        blink_counts = 0
        blink_durations = []
        is_blinking = False
        blink_start_frame = 0

        with vision.FaceLandmarker.create_from_options(options) as landmarker:
            batch_size = 32
            for start_idx in range(0, max_frames, batch_size):
                end_idx = min(start_idx + batch_size, max_frames)
                batch_indices = range(start_idx, end_idx)
                
                try:
                    frames_batch = vr.get_batch(batch_indices).asnumpy()
                except Exception as e:
                    logger.warning(f"Decord batch fetch failed at {start_idx}: {e}")
                    continue

                for j, frame in enumerate(frames_batch):
                    i = start_idx + j
                    # Convert frame to Mediapipe Image object
                    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame)
                
                    results = landmarker.detect(mp_image)
                    
                    if not results.face_landmarks:
                        ear_history.append(0.0)
                        continue
                    
                    # Use the first face
                    landmarks = results.face_landmarks[0]
                    h, w, _ = frame.shape
                    
                    def get_pts(indices):
                        return [[landmarks[idx].x * w, landmarks[idx].y * h] for idx in indices]

                    left_pts = get_pts(LEFT_EYE_LANDMARKS)
                    right_pts = get_pts(RIGHT_EYE_LANDMARKS)
                    
                    avg_ear = (calculate_ear(left_pts) + calculate_ear(right_pts)) / 2.0
                    ear_history.append(float(avg_ear))
                    
                    threshold = getattr(settings, 'BLINK_EAR_THRESHOLD', 0.20)
                    if avg_ear < threshold:
                        if not is_blinking:
                            is_blinking = True
                            blink_start_frame = i
                    else:
                        if is_blinking:
                            is_blinking = False
                            duration = i - blink_start_frame
                            if duration >= 2:
                                blink_counts += 1
                                blink_durations.append(duration * (1000/fps))

        # Release decord reader to unlock file on Windows
        del vr
        import gc
        gc.collect()

        # Statistics computation
        duration_s = max_frames / fps
        bpm = (blink_counts / duration_s) * 60
        avg_dur = np.mean(blink_durations) if blink_durations else 0.0
        
        freq_fake = bpm < 10 or bpm > 35
        dur_fake = (avg_dur < 100 or avg_dur > 500) if blink_counts > 0 else False
        missing_blinks = blink_counts == 0 and duration_s > 10
        
        verdict = "REAL"
        if missing_blinks or (freq_fake and dur_fake):
            verdict = "FAKE"
        elif freq_fake or dur_fake:
            verdict = "UNCERTAIN"

        return BlinkStats(
            blinks_detected=blink_counts,
            blinks_per_minute=round(bpm, 2),
            avg_duration_ms=round(avg_dur, 1),
            symmetry_score=1.0,
            regularity_score=0.8,
            verdict=verdict,
            ear_timeline=ear_history
        )

    finally:
        # On Windows, try multiple times to delete the temp file
        import time as _time
        for _ in range(3):
            try:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)
                break
            except OSError:
                _time.sleep(0.1)
