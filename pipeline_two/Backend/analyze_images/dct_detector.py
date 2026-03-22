import numpy as np
import io
from PIL import Image

def dct_block_analysis(gray):
    """
    Measures JPEG DCT 8x8 block boundary compression artifacts.
    """
    h, w = gray.shape
    
    if h < 16 or w < 16:
        # Image too small for 8x8 block analysis
        return 0, 0, 1.0
        
    # 1. Collect pixel differences AT 8x8 block boundaries
    boundary_diffs = []
    # Horizontal boundaries (every 8 rows)
    for r in range(8, h-8, 8):
        diff = np.abs(gray[r, :] - gray[r-1, :]).mean()
        boundary_diffs.append(diff)
        
    # Vertical boundaries (every 8 columns)
    for c in range(8, w-8, 8):
        diff = np.abs(gray[:, c] - gray[:, c-1]).mean()
        boundary_diffs.append(diff)
        
    # 2. Collect pixel differences INSIDE blocks (non-boundary rows)
    interior_diffs = []
    for r in range(1, h-1):
        if r % 8 != 0: # not a boundary row
            diff = np.abs(gray[r, :] - gray[r-1, :]).mean()
            interior_diffs.append(diff)
            
    # 3. Calculate ratio -- high ratio = strong JPEG blocking
    if not boundary_diffs or not interior_diffs:
        return 0, 0, 1.0
        
    boundary_mean = np.mean(boundary_diffs)
    interior_mean = np.mean(interior_diffs)
    ratio = boundary_mean / max(interior_mean, 0.001)
    
    return boundary_mean, interior_mean, ratio

def dct_analyze(image_bytes):
    """
    Analyzes an image using DCT Block Boundary Analysis (Social Media Fingerprint).
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        # Load image and convert to grayscale NumPy array
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        bnd, intr, ratio = dct_block_analysis(gray)
        
        flags = []
        score = 0.0
        
        # Interpret based on the Claude Developer Guide parameters
        # IMPORTANT: Context-dependent. Does not confirm Fake by itself usually.
        if ratio < 1.2:
            score = 0.30 # Weak AI indicator (could be raw PNG)
            flags.append(f"Incertain (DCT Ratio = {ratio:.2f} < 1.2) : Aucune trace de compression JPEG. Image brute (Possible IA sortie directe ou PNG pur).")
        elif ratio > 1.8:
            score = 0.05
            flags.append(f"JPEG Fort (DCT Ratio = {ratio:.2f} > 1.8) : Forts artefacts de compression (Vrai appareil photo compressé OU image IA re-téléchargée sur Réseau Social).")
        else:
            score = 0.10
            flags.append(f"JPEG Faible (DCT Ratio = {ratio:.2f}) : Artefacts mineurs de compression.")
            
        return score, flags
    except Exception as e:
        return 0.0, [f"Erreur d'analyse DCT: {str(e)}"]

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = dct_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
