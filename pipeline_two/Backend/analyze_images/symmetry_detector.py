import numpy as np
import io
from PIL import Image

def facial_symmetry(gray):
    """
    Measures the left/right symmetry of an image.
    Highly symmetric faces are often AI-generated, but this is unreliable for non-frontal images.
    """
    h, w = gray.shape
    
    # 1. Split the image vertically down the center
    left_half = gray[:, :w//2]
    
    # 2. Mirror the right half horizontally
    right_half = np.fliplr(gray[:, w//2:])
    
    # 3. Make sure both halves have the same width (necessary if odd width)
    min_w = min(left_half.shape[1], right_half.shape[1])
    left_half = left_half[:, :min_w]
    right_half = right_half[:, :min_w]
    
    # 4. Compute pixel-by-pixel absolute difference
    diff = np.abs(left_half - right_half)
    
    # 5. Mean difference
    sym_score = diff.mean()
    
    return sym_score

def symmetry_analyze(image_bytes):
    """
    Analyzes an image using Facial Symmetry Measurement to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        # Load image and convert to grayscale NumPy array
        # Ensure it's in float64 for absolute difference calculation without 8-bit overflow
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        sym_score = facial_symmetry(gray)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Claude Developer Guide parameters
        # CAUTION: Not a primary indicator
        if sym_score < 25:
            score = 0.40  # Adds 1 point (weak indicator)
            flags.append(f"Faible Indic. (Symétrie = {sym_score:.1f} < 25) : Visage trop symétrique. (Attention : Non fiable sur de profil).")
        elif sym_score <= 35:
            score = 0.20
            flags.append(f"Original (Symétrie = {sym_score:.1f}) : Asymétrie modérée, typique ou maquillage.")
        else:
            score = 0.10
            flags.append(f"Original (Symétrie = {sym_score:.1f}) : Asymétrie naturelle de visage humain ou pose de profil.")
            
        return score, flags
    except Exception as e:
        return 0.0, [f"Erreur d'analyse de Symétrie: {str(e)}"]

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = symmetry_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
