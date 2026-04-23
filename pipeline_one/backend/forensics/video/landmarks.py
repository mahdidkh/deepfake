"""
forensics/video/landmarks.py
─────────────────────────────────────────────────────────────────────────────
Facial Landmark Consistency Analysis (Jitter and Spike Detection).
Tracks key landmarks across frames to detect micro-jitters and sudden jumps
typical of deepfake face-swaps.
"""

import os
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from typing import List, Dict
from pydantic import BaseModel
from loguru import logger
from core.config import settings

# Reuse the model path from config/blink if needed, but here we assume it's set
MODEL_PATH = os.path.join(settings.WEIGHTS_DIR, "face_landmarker.task")

class LandmarkConsistencyStats(BaseModel):
    jitter_score: float           # Standard deviation of normalized velocity
    max_spike: float              # Maximum single-frame displacement
    stability_score: float        # Combined score (0.0 to 1.0, higher is better)
    verdict: str                  # "REAL", "FAKE", "UNCERTAIN"
    velocity_timeline: List[float] # Euclidean distance moved per frame
    distance_timeline: List[float] # Distance between eye corners over time

def analyze_consistency(video_bytes: bytes) -> LandmarkConsistencyStats:
    """
    Analyzes physical consistency of facial landmarks across video frames.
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
        
        # Sample frames (similar to blink analysis for speed/consistency)
        max_frames = min(total_frames, getattr(settings, 'BLINK_MAX_FRAMES', 450))
        # Refactored to process frame-by-frame to save memory
        
        # Initialize Face Landmarker
        base_options = python.BaseOptions(model_asset_path=MODEL_PATH)
        options = vision.FaceLandmarkerOptions(
            base_options=base_options,
            output_face_blendshapes=False,
            num_faces=1,
            running_mode=vision.RunningMode.IMAGE
        )

        velocity_history = []
        eye_distance_history = []
        prev_nose_pos = None

        # Landmarks of interest (Mediapipe indices)
        NOSE_TIP = 1
        LEFT_EYE_CORNER = 133
        RIGHT_EYE_CORNER = 362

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
                    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame)
                    results = landmarker.detect(mp_image)

                    if not results.face_landmarks:
                        # If face is lost, we can't compute velocity reliably for this frame
                        continue

                    landmarks = results.face_landmarks[0]
                    
                    # Normalized coordinates (0.0 to 1.0)
                    curr_nose = np.array([landmarks[NOSE_TIP].x, landmarks[NOSE_TIP].y])
                    l_eye = np.array([landmarks[LEFT_EYE_CORNER].x, landmarks[LEFT_EYE_CORNER].y])
                    r_eye = np.array([landmarks[RIGHT_EYE_CORNER].x, landmarks[RIGHT_EYE_CORNER].y])

                    # 1. Track Velocity (Reference point: Nose Tip)
                    if prev_nose_pos is not None:
                        dist = np.linalg.norm(curr_nose - prev_nose_pos)
                        velocity_history.append(float(dist))
                    
                    prev_nose_pos = curr_nose

                    # 2. Track Eye Corner Distance (Stability)
                    eye_dist = np.linalg.norm(l_eye - r_eye)
                    eye_distance_history.append(float(eye_dist))

        # Release decord reader to unlock file on Windows
        del vr
        import gc
        gc.collect()

        if len(velocity_history) < 10:
            return LandmarkConsistencyStats(
                jitter_score=0.0, max_spike=0.0, stability_score=0.5,
                verdict="UNCERTAIN", velocity_timeline=[], distance_timeline=[]
            )

        # ── Statistics ───────────────────────────────────────────────────────
        jitter = np.std(velocity_history)
        max_spike = np.max(velocity_history)
        
        # Stability Calculation
        # Higher jitter or higher spikes = lower stability
        jitter_penalty = min(1.0, jitter / settings.LANDMARK_JITTER_THRESHOLD)
        spike_penalty = min(1.0, max_spike / settings.LANDMARK_SPIKE_THRESHOLD)
        
        stability = 1.0 - (
            settings.LANDMARK_STABILITY_WEIGHT * jitter_penalty + 
            (1.0 - settings.LANDMARK_STABILITY_WEIGHT) * spike_penalty
        )
        stability = max(0.0, stability)

        # Verdict logic
        verdict = "REAL"
        if jitter > settings.LANDMARK_JITTER_THRESHOLD or max_spike > settings.LANDMARK_SPIKE_THRESHOLD:
            verdict = "FAKE"
        elif stability < 0.6:
            verdict = "UNCERTAIN"

        return LandmarkConsistencyStats(
            jitter_score=round(float(jitter), 5),
            max_spike=round(float(max_spike), 5),
            stability_score=round(float(stability), 3),
            verdict=verdict,
            velocity_timeline=velocity_history,
            distance_timeline=eye_distance_history
        )

    finally:
        # Cleanup temp file (Windows safe)
        import time as _time
        for _ in range(3):
            try:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)
                break
            except OSError:
                _time.sleep(0.1)
