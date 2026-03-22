import numpy as np
import io
from PIL import Image

def spectral_flatness(gray_img):
    """
    Computes the spectral flatness of a 2D grayscale image using FFT.
    """
    # 1. Apply 2D FFT to the grayscale image
    f = np.fft.fft2(gray_img)
    
    # 2. Get the magnitude (absolute value) of each frequency component
    magnitude = np.abs(f).flatten()
    
    # 3. Remove zeros to avoid log(0) error
    magnitude = magnitude[magnitude > 0]
    
    if len(magnitude) == 0:
        return 0.0
        
    # 4. Calculate geometric mean using log trick
    geo_mean = np.exp(np.mean(np.log(magnitude)))
    
    # 5. Calculate arithmetic mean (regular average)
    arith_mean = np.mean(magnitude)
    
    # 6. Spectral flatness = ratio of the two
    if arith_mean == 0:
        return 0.0
    return geo_mean / arith_mean

def fft_analyze(image_bytes):
    """
    Analyzes an image using Spectral Flatness to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        # Load image and convert to grayscale NumPy array
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img)
        
        flatness = spectral_flatness(gray)
        
        flags = []
        score = 0.0
        
        # Interpret the result based on the Claude Developer Guide parameters
        if flatness > 0.15:
            score = 0.85 # Strong AI indicator
            flags.append(f"Indicateur Fort (FFT = {flatness:.3f}) : Le spectre est exceptionnellement plat, typique des générateurs IA.")
        elif flatness > 0.08:
            score = 0.65 # Suspicious
            flags.append(f"Suspect (FFT = {flatness:.3f}) : Le spectre est uniformisé, indicateur possible d'IA.")
        elif flatness > 0.05:
            score = 0.45 # Borderline
            flags.append(f"Incertain (FFT = {flatness:.3f}) : Légère régularité des fréquences, possible retouche lourde ou IA.")
        else:
            score = 0.10 # Typical for real photos
            flags.append(f"Original (FFT = {flatness:.3f}) : Le spectre chute naturellement, typique des vraies photographies.")
            
        return score, flags, {"flatness": flatness}
    except Exception as e:
        return 0.0, [f"Erreur lors de l'analyse FFT: {str(e)}"], {}

# To test independently
if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = fft_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
