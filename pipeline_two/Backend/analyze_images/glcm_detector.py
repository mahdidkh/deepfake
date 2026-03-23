import numpy as np
import io
from PIL import Image
from skimage.feature import graycomatrix, graycoprops

def glcm_analysis(gray):
    glcm = graycomatrix(
        gray.astype(np.uint8), 
        distances=[1], 
        angles=[0], 
        symmetric=True, 
        normed=True
    )
    homogeneity = graycoprops(glcm, 'homogeneity')[0,0]
    contrast    = graycoprops(glcm, 'contrast')[0,0]
    energy      = graycoprops(glcm, 'energy')[0,0]
    
    score = 0
    flags = []
    
    if homogeneity > 0.85 and contrast < 50:
        score = 2  # AI: trop homogène, pas assez de contraste
        flags.append(f"Texture trop uniforme (IA) (GLCM Homogeneity={homogeneity:.2f} > 0.85, Contrast={contrast:.1f} < 50)")
    elif homogeneity > 0.75:
        score = 1
        flags.append(f"Texture suspecte (GLCM Homogeneity={homogeneity:.2f} > 0.75)")
    else:
        flags.append(f"Texture naturelle détectée (GLCM Homogeneity={homogeneity:.2f} < 0.75, Contraste={contrast:.1f})")
        
    return score, flags, homogeneity, contrast, energy

def glcm_analyze(image_bytes):
    try:
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.uint8)
        
        pts, flags, h, c, e = glcm_analysis(gray)
        return pts, flags, {"homogeneity": h, "contrast": c, "energy": e}
    except Exception as e:
        return 0, [f"Erreur GLCM: {e}"], {}
