import numpy as np
import io
from PIL import Image

def channel_correlation(arr):
    """
    Computes Pearson correlation coefficient between RGB color channels.
    """
    # Flatten channels to 1D arrays for correlation calculation
    R = arr[:, :, 0].flatten()
    G = arr[:, :, 1].flatten()
    B = arr[:, :, 2].flatten()
    
    # Calculate cross-correlation using np.corrcoef
    rg = np.corrcoef(R, G)[0, 1]
    rb = np.corrcoef(R, B)[0, 1]
    gb = np.corrcoef(G, B)[0, 1]
    
    return rg, rb, gb

def correlation_analyze(image_bytes):
    """
    Analyzes an image using Color Channel Correlation to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        # Load image and convert to RGB NumPy array
        img = Image.open(io.BytesIO(image_bytes)).convert('RGB')
        arr = np.array(img, dtype=np.float64)
        
        rg, rb, gb = channel_correlation(arr)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Developer Guide parameters
        # G-B is the most diagnostic metric according to the guide
        if gb > 0.99:
            score = 0.90
            flags.append(f"Indicateur Fort (Corr G-B={gb:.3f}) : Corrélation quasi-parfaite des couleurs. Origine par réseau neuronal (IA) très claire.")
        elif gb > 0.97:
            score = 0.70
            flags.append(f"Suspect (Corr G-B={gb:.3f}) : Canaux de couleur artificiellement synchronisés (le filtre de Bayer physique est absent).")
        else:
            score = 0.10
            flags.append(f"Original (Corr G-B={gb:.3f}) : Indépendance naturelle observée entre les couleurs (typique d'un capteur RGB réel).")
            
        return score, flags, {"gb_corr": gb}
    except Exception as e:
        return 0.0, [f"Erreur d'analyse des couleurs: {str(e)}"], {}

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = correlation_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
