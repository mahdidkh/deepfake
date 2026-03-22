import numpy as np
import io
from PIL import Image
from scipy.ndimage import gaussian_filter

def skin_texture_analysis(gray):
    h, w = gray.shape
    # Sample center region (likely face/skin area)
    # Caution: Make sure image is at least properly sized to avoid empty slice
    if h < 10 or w < 10:
         return 0, ["Image trop petite pour Skin Texture HF"], 0.0

    skin = gray[int(h*0.25):int(h*0.65), 
                int(w*0.25):int(w*0.75)]
    
    smooth = gaussian_filter(skin, sigma=2)
    hf_texture = (skin - smooth).std()
    
    score = 0
    flags = []
    if hf_texture < 2.5:
        score = 2
        flags.append(f"Peau trop lisse, sans pores (IA) (Skin HF={hf_texture:.2f} < 2.5)")
    elif hf_texture < 4.0:
        score = 1
        flags.append(f"Peau suspecte/lissée (Skin HF={hf_texture:.2f} < 4.0)")
    elif hf_texture > 5.0:
        flags.append(f"Texture de peau naturelle (Skin HF={hf_texture:.2f} > 5.0)")
    else:
        flags.append(f"Peau normale (Skin HF={hf_texture:.2f})")
        
    return score, flags, hf_texture

def skin_analyze(image_bytes):
    try:
        img = Image.open(io.BytesIO(image_bytes)).convert('L')
        gray = np.array(img, dtype=np.float64)
        
        pts, flags, hf = skin_texture_analysis(gray)
        return pts, flags, {"skin_hf": hf}
    except Exception as e:
        return 0, [f"Erreur Skin Texture: {e}"], {}
