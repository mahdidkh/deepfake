import io
from PIL import Image

def dimension_analysis(img):
    """
    Analyzes image dimensions, aspect ratio, and format for AI characteristics.
    """
    w, h = img.size
    aspect = w / h if h != 0 else 1
    
    # Check 1: Is it square or near-square? (Cameras rarely shoot 1:1)
    is_square = abs(1 - aspect) < 0.05
    
    # Check 2: Is it a known native AI generator resolution?
    ai_resolutions = [
        (512, 512),   # SD 1.x standard
        (768, 768),   # SD 1.x high
        (1024, 1024), # SDXL / Midjourney v5-6 / DALL-E 2
        (512, 768),   # SD portrait
        (768, 512),   # SD landscape
        (832, 1216),  # SDXL portrait
        (1216, 832),  # SDXL landscape
        (1024, 1792), # DALL-E 3 portrait
        (1792, 1024)  # DALL-E 3 landscape
    ]
    is_ai_resolution = (w, h) in ai_resolutions
    
    # Check 3: File format
    format_ = img.format # 'JPEG', 'WEBP', 'PNG', etc.
    
    # Check 4: Pixel count - AI images often at exact power-of-2 sizes (though w and h aren't total pixels)
    # The total pixels being a power of two is rare in cameras.
    total_pixels = w * h
    is_power_of_2 = (total_pixels != 0) and ((total_pixels & (total_pixels - 1)) == 0)
    
    return {
        'width': w,
        'height': h,
        'aspect': aspect,
        'is_square': is_square,
        'is_ai_resolution': is_ai_resolution,
        'format': format_,
        'is_power_of_2': is_power_of_2
    }

def dimension_analyze(image_bytes):
    """
    Analyzes an image using Dimension and Format Analysis to detect AI generation.
    Returns:
        score: float from 0.0 (real) to 1.0 (fake)
        flags: list of strings (reasons/indicators)
    """
    try:
        img = Image.open(io.BytesIO(image_bytes))
        dims = dimension_analysis(img)
        
        flags = []
        score = 0.0
        
        # 1. Known AI resolution
        if dims['is_ai_resolution']:
            score = max(score, 0.70)
            flags.append(f"Indicateur Fort (Dimensions={dims['width']}x{dims['height']}) : Taille de génération native d'une IA (ex: Stable Diffusion, Midjourney, DALL-E).")
            
        # 2. Square format
        elif dims['is_square']:
            score = max(score, 0.40)
            flags.append(f"Suspect (Ratio={dims['aspect']:.2f}) : Format carré ou quasi-carré (très commun en IA, rare en photographie native).")
            
        # 3. Format WebP
        if str(dims['format']).upper() == 'WEBP':
            score = max(score, 0.35)
            flags.append(f"Format WEBP ou PNG suspect : Très utilisé par les plateformes de génération IA web, les caméras capturent en JPEG ou RAW.")
            
        # Only say original if we didn't flag it as square or AI res
        if not dims['is_square'] and not dims['is_ai_resolution']:
            flags.append(f"Original (Dimensions={dims['width']}x{dims['height']}) : Format non stéréotypé.")

        return score, flags
    except Exception as e:
        return 0.0, [f"Erreur d'analyse des dimensions: {str(e)}"]

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            score, flags = dimension_analyze(f.read())
            print(f"Score: {score}")
            for flag in flags:
                print(f"- {flag}")
