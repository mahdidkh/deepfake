import numpy as np
import io
import warnings
from PIL import Image

try:
    from scipy.signal import wiener
except ImportError:
    wiener = None

def camera_noise_analysis(gray):
    """
    Applies a Wiener filter to estimate noise and SNR.
    """
    if wiener is None:
        raise ImportError("scipy is missing")
        
    # Suppress scipy division warnings in flat regions
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        # Apply Wiener filter on 5x5 neighborhoods
        denoised = wiener(gray, mysize=5)
        
    # The noise is the residual
    noise = gray - denoised
    noise = np.nan_to_num(noise, nan=0.0)
    
    noise_std = np.std(noise)
    snr = gray.mean() / max(noise_std, 0.001)
    
    return noise_std, snr

def noise_analyze(image_bytes):
    """
    Analyzes an image using Sensor Noise / SNR to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        if wiener is None:
            return 0.0, ["⚠️ Scipy introuvable. Installez-le avec `pip install scipy`."]
            
        # Load image and convert to grayscale NumPy array as float64
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        noise_std, snr = camera_noise_analysis(gray)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Claude Developer Guide
        if noise_std < 2.5 and snr > 80:
            score = 0.90
            flags.append(f"Indicateur Fort (Noise STD={noise_std:.2f}, SNR={snr:.1f} > 80) : Impossible pour un vrai capteur d'être aussi net.")
        elif noise_std < 2.5 or snr > 60:
            score = 0.70
            flags.append(f"Suspect (Noise STD={noise_std:.2f}, SNR={snr:.1f}) : Absence de bruit thermique, très probablement généré par IA.")
        else:
            score = 0.10
            flags.append(f"Original (Noise STD={noise_std:.2f}, SNR={snr:.1f}) : Bruit de capteur photo réaliste détecté.")
            
        return score, flags, {"snr": snr, "noise_std": noise_std}
    except Exception as e:
        return 0.0, [f"Erreur d'analyse du Bruit: {str(e)}"], {}

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = noise_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
