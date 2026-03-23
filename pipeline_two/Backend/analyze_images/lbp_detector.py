import numpy as np
import io
from PIL import Image
from skimage.feature import local_binary_pattern

def lbp_analysis(gray):
    lbp = local_binary_pattern(
        gray, P=8, R=1, method='uniform'
    )
    hist, _ = np.histogram(
        lbp.ravel(), bins=10, range=(0,10), density=True
    )
    uniformity = 1 - hist.std()
    entropy = -np.sum(hist * np.log2(hist + 1e-10))
    
    score = 0
    flags = []
    if uniformity > 0.95:
        score = 2
        flags.append(f"Pattern répétitif (IA) (LBP Uniformity={uniformity:.3f} > 0.95)")
    elif uniformity > 0.90:
        score = 1
        flags.append(f"Pattern suspect (LBP Uniformity={uniformity:.3f} > 0.90)")
    elif uniformity < 0.88:
        flags.append(f"Pattern naturel (LBP Uniformity={uniformity:.3f} < 0.88)")
    else:
        flags.append(f"Pattern limite (LBP Uniformity={uniformity:.3f})")
        
    return score, flags, uniformity, entropy

def lbp_analyze(image_bytes):
    try:
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img)
        
        pts, flags, u, e = lbp_analysis(gray)
        return pts, flags, {"uniformity": u, "entropy": e}
    except Exception as e:
        return 0, [f"Erreur LBP: {e}"], {}
