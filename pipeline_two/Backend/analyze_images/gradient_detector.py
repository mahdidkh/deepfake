import numpy as np
import io
from PIL import Image

try:
    from scipy import ndimage
except ImportError:
    ndimage = None

def gradient_analysis(gray):
    """
    Measures the smoothness of the image using Sobel gradients.
    """
    if ndimage is None:
        raise ImportError("scipy is missing")

    # 1. Apply Sobel filter in horizontal direction
    gx = ndimage.sobel(gray, axis=1)
    
    # 2. Apply Sobel filter in vertical direction
    gy = ndimage.sobel(gray, axis=0)
    
    # 3. Combine into gradient magnitude
    grad_magnitude = np.sqrt(gx**2 + gy**2)
    
    # 4. Measure overall gradient
    grad_mean = grad_magnitude.mean()
    grad_std = grad_magnitude.std()
    
    # 5. Smooth ratio: fraction of pixels that are near-zero gradient
    # threshold=5 means 'essentially flat'
    smooth_ratio = (grad_magnitude < 5).mean()
    
    return grad_mean, grad_std, smooth_ratio

def gradient_analyze(image_bytes):
    """
    Analyzes an image using Gradient/Smooth Region Ratio.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        if ndimage is None:
            return 0.0, ["⚠️ Scipy introuvable. Installez-le avec `pip install scipy`."]
            
        # Load image and convert to grayscale NumPy array
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        grad_mean, grad_std, smooth_ratio = gradient_analysis(gray)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Claude Developer Guide parameters
        if smooth_ratio > 0.60:
            score = 0.70
            flags.append(f"Indicateur Fort (Gradient = {smooth_ratio:.2f}) : Plus de 60% de l'image est anormalement lisse. Très synthétique.")
        elif smooth_ratio > 0.50:
            score = 0.50
            flags.append(f"Suspect (Gradient = {smooth_ratio:.2f}) : Ratio de surfaces lisses trop élevé (>50%). Caractéristique d'image IA.")
        else:
            score = 0.10
            flags.append(f"Original (Gradient = {smooth_ratio:.2f}) : Complexité normale des textures (< 50% lisse).")
            
        return score, flags
    except Exception as e:
        return 0.0, [f"Erreur d'analyse de Gradient: {str(e)}"]

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = gradient_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
