import numpy as np
import cv2
import tempfile
import os
import io
from PIL import Image
from loguru import logger

def ela_analyze(image_bytes):
    """
    Performs Error Level Analysis (ELA) to detect regional compression inconsistencies.
    
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (indicators)
        metadata: dict with raw metrics
    """
    try:
        img_pil = Image.open(io.BytesIO(image_bytes)).convert('RGB')
        original = np.array(img_pil, dtype=np.float32)

        # 1. Re-save at multiple qualities to get a baseline
        scores = []
        for quality in [75, 85, 95]:
            with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as tmp:
                img_pil.save(tmp.name, 'JPEG', quality=quality)
                recompressed = np.array(Image.open(tmp.name), dtype=np.float32)
            os.unlink(tmp.name)

            ela = np.abs(original - recompressed)
            scores.append(ela.std())

        ela_std = np.mean(scores)

        # 2. Regional Analysis (IA is often too uniform in its artifacts)
        # Resize for consistent regional analysis
        img_512 = img_pil.resize((512, 512))
        img_array = np.array(img_512, dtype=np.float32)
        
        with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as tmp:
            img_512.save(tmp.name, 'JPEG', quality=75)
            recompressed_region = np.array(Image.open(tmp.name), dtype=np.float32)
        os.unlink(tmp.name)

        ela_map = np.abs(img_array - recompressed_region)

        # Calculate variance between 16 regions (4x4 grid)
        h, w = ela_map.shape[:2]
        regions = []
        step_h, step_w = h // 4, w // 4
        for i in range(0, h, step_h):
            for j in range(0, w, step_w):
                region = ela_map[i:i+step_h, j:j+step_w]
                if region.size > 0:
                    regions.append(region.std())

        region_variance = np.std(regions) if regions else 0.0

        # 3. Decision Logic
        # - High ELA std = High difference (suspicious if extremely high or low)
        # - Low region variance = Artificial uniformity (characteristic of many GANs/Diffusers)
        
        score_std = min(ela_std / 35.0, 1.0)
        # Flip variance: lower variance -> higher fake score
        score_variance = 1.0 - min(region_variance / 10.0, 1.0) 

        # Combined score (weighted more towards variance as it's a stronger IA signal)
        final_score = (score_std * 0.4) + (score_variance * 0.6)
        
        flags = []
        if final_score >= 0.75:
            flags.append(f"IA DÉTECTÉE (ELA = {final_score:.3f}) : Uniformité anormale des artefacts de compression.")
        elif final_score >= 0.55:
            flags.append(f"SUSPECT (ELA = {final_score:.3f}) : Artefacts de compression suspects ou trop réguliers.")
        elif final_score >= 0.35:
            flags.append(f"INCERTAIN (ELA = {final_score:.3f}) : Légère anomalie de texture détectée.")
        else:
            flags.append(f"Original (ELA = {final_score:.3f}) : Distribution naturelle du bruit numérique (Variance = {region_variance:.2f}).")

        return round(final_score, 4), flags, {
            "ela_std": round(ela_std, 4),
            "region_variance": round(region_variance, 4),
            "score_std": round(score_std, 4),
            "score_variance": round(score_variance, 4)
        }

    except Exception as e:
        logger.error(f"ELA analysis failed: {e}")
        return 0.0, [f"Erreur ELA: {str(e)}"], {}

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags, meta = ela_analyze(f.read())
            print(f"Score: {score}")
            print(f"Flags: {flags}")
            print(f"Meta: {meta}")
