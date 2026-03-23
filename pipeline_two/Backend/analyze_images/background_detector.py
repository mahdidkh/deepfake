import numpy as np
import io
from PIL import Image

try:
    from scipy.ndimage import gaussian_filter
except ImportError:
    gaussian_filter = None

def background_analysis(gray):
    """
    Analyzes the corners of the image to spot unnaturally smooth AI-generated backgrounds.
    """
    h, w = gray.shape
    # Dynamic sample size in case the image is very small (e.g. 256x256)
    sample_size = min(100, h // 4, w // 4)
    
    if sample_size < 10:
        # Fallback for unusually small images
        return 50.0, 50.0, 10.0 
        
    # 1. Sample all four corners
    top_left     = gray[:sample_size, :sample_size]
    top_right    = gray[:sample_size, -sample_size:]
    bottom_left  = gray[-sample_size:, :sample_size]
    bottom_right = gray[-sample_size:, -sample_size:]
    
    # 2. Measure standard deviation in each corner
    stds = [
        top_left.std(),
        top_right.std(),
        bottom_left.std(),
        bottom_right.std()
    ]
    
    # 3. Use the MINIMUM std as the most background-like region
    min_bg_std = min(stds)
    avg_bg_std = np.mean(stds)
    
    # 4. Check high-frequency texture of the background (sampled from top_left as example)
    if gaussian_filter is not None:
        smooth = gaussian_filter(top_left, sigma=3)
        hf_texture = (top_left - smooth).std()
    else:
        hf_texture = 10.0
        
    return min_bg_std, avg_bg_std, hf_texture

def bg_analyze(image_bytes):
    """
    Analyzes an image using Background Uniformity Analysis to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        if gaussian_filter is None:
            return 0.0, ["⚠️ Scipy introuvable. Installez-le avec `pip install scipy`."]
            
        # Load image and convert to grayscale NumPy array
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        min_bg_std, avg_bg_std, hf_texture = background_analysis(gray)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Developer Guide parameters
        if min_bg_std < 5.0 or hf_texture < 1.0:
            score = 0.90
            flags.append(f"Indicateur Fort (Fond STD={min_bg_std:.1f}, Texture HF={hf_texture:.1f}) : Arrière-plan physiquement impossible (trop lisse/gradient parfait).")
        elif min_bg_std < 8.0 or hf_texture < 1.5:
            score = 0.65
            flags.append(f"Suspect (Fond STD={min_bg_std:.1f}, Texture HF={hf_texture:.1f}) : L'arrière-plan manque de micro-textures réelles (poussière, grain).")
        else:
            score = 0.10
            flags.append(f"Original (Fond STD={min_bg_std:.1f}, Texture HF={hf_texture:.1f}) : Textures de surface et irrégularités lumineuses naturelles.")
            
        return score, flags, {"bg_std": min_bg_std}
    except Exception as e:
        return 0.0, [f"Erreur d'analyse du fond: {str(e)}"], {}

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = bg_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
