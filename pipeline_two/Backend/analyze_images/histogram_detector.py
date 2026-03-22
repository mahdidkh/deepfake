import numpy as np
import io
from PIL import Image

def histogram_analysis(arr):
    """
    Analyzes the histogram of each color channel for gaps and comb patterns.
    """
    results = {}
    for i, channel in enumerate(['R', 'G', 'B']):
        ch = arr[:, :, i].flatten().astype(int)
        
        # 1. Count pixels at each of the 256 possible values
        hist, _ = np.histogram(ch, bins=256, range=(0, 255))
        
        # 2. Count 'empty' bins - values with zero pixels
        zero_bins = (hist == 0).sum()
        
        # 3. Measure 'comb' pattern - alternating high-low values
        alternating = sum(
            1 for j in range(1, len(hist)-1)
            if (hist[j] < hist[j-1] and hist[j] < hist[j+1])
            or (hist[j] > hist[j-1] and hist[j] > hist[j+1])
        )
        
        results[channel] = {'zero_bins': zero_bins, 'alternating': alternating}
    return results

def histogram_analyze(image_bytes):
    """
    Analyzes an image using Histogram Distribution Analysis to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        # Load image and convert to RGB
        img = Image.open(io.BytesIO(image_bytes)).convert('RGB')
        arr = np.array(img)
        
        hist_results = histogram_analysis(arr)
        
        flags = []
        score = 0.0
        
        # Find the maximum zero_bins and alternating across all channels
        max_zero = max(res['zero_bins'] for res in hist_results.values())
        max_alt = max(res['alternating'] for res in hist_results.values())
        
        # Interpret based on the Claude Developer Guide parameters
        if max_zero > 25:
            score = 0.70
            flags.append(f"Indicateur Fort (Histogramme = {max_zero} trous) : Des tons de luminosité completement manquants, marque de post-traitement logiciel.")
        elif max_zero > 15:
            score = 0.40
            flags.append(f"Suspect (Histogramme = {max_zero} trous > 15) : Discontinuité anormale des niveaux de couleur.")
        else:
            score = 0.10
            flags.append(f"Original (Histogramme continu) : Variations de lumière denses et continues, typique d'un vrai capteur.")
            
        if max_alt > 130:
             flags.append(f"⚠️ Motif 'Peigne' détecté (Alternance = {max_alt} > 130). Histogramme déchiqueté très synthétique.")
             score = max(score, 0.40)
            
        return score, flags
    except Exception as e:
        return 0.0, [f"Erreur d'analyse d'Histogramme: {str(e)}"]

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = histogram_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
