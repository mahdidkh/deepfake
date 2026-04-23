"""
EXIF & Metadata Forensic Analyzer
Inspects image/video metadata for signs of AI generation or tampering.
Returns both a ForensicScore and a structured metadata dict in `details`.
"""
import io
import json
import numpy as np
from PIL import Image
from PIL.ExifTags import TAGS
from core.verdict_engine import ForensicScore

_AI_SOFTWARE_SIGNATURES = [
    "stable diffusion", "midjourney", "dall-e", "dalle",
    "adobe firefly", "runway", "pika", "sora", "kling",
    "deepfake", "faceswap", "simswap", "roop", "inswapper",
    "generated", "synthesized", "ai-generated",
]


def _get_exif(pil_img: Image.Image) -> dict:
    try:
        raw = pil_img._getexif()
        if not raw:
            return {}
        return {TAGS.get(k, k): v for k, v in raw.items()}
    except Exception:
        return {}


def _safe_str(val) -> str:
    """Convert EXIF value to a clean string."""
    if isinstance(val, bytes):
        try:
            return val.decode("utf-8", errors="replace").strip()
        except Exception:
            return repr(val)
    return str(val).strip()


def run(file_bytes: bytes, filename: str = "") -> ForensicScore:
    try:
        pil_img = Image.open(io.BytesIO(file_bytes))
        exif = _get_exif(pil_img)
        w, h = pil_img.size
        fmt = pil_img.format or "Unknown"

        flags = []
        score_parts = []

        # ── Build structured metadata dict ────────────────────────────────────
        meta = {}

        # Basic image info (always available)
        meta["Format"] = fmt
        meta["Dimensions"] = f"{w} × {h} px"
        meta["Mode"] = pil_img.mode

        # EXIF fields — only include if present
        _WANTED = {
            "Make":              "Camera Make",
            "Model":             "Camera Model",
            "Software":          "Software",
            "DateTime":          "Date/Time",
            "DateTimeOriginal":  "Date Taken",
            "DateTimeDigitized": "Date Digitized",
            "Artist":            "Artist",
            "Copyright":         "Copyright",
            "GPSInfo":           "GPS",
            "ExposureTime":      "Exposure Time",
            "FNumber":           "F-Number",
            "ISOSpeedRatings":   "ISO",
            "FocalLength":       "Focal Length",
            "Flash":             "Flash",
            "WhiteBalance":      "White Balance",
            "ExifImageWidth":    "EXIF Width",
            "ExifImageHeight":   "EXIF Height",
            "ColorSpace":        "Color Space",
            "UserComment":       "User Comment",
            "ImageDescription":  "Description",
            "XResolution":       "X Resolution",
            "YResolution":       "Y Resolution",
        }

        for exif_key, label in _WANTED.items():
            val = exif.get(exif_key)
            if val is not None:
                if exif_key == "GPSInfo":
                    meta[label] = "Present"
                elif exif_key in ("ExposureTime",):
                    try:
                        meta[label] = f"1/{int(1/float(val))}s" if float(val) < 1 else f"{float(val):.2f}s"
                    except Exception:
                        meta[label] = _safe_str(val)
                elif exif_key == "FNumber":
                    try:
                        meta[label] = f"f/{float(val):.1f}"
                    except Exception:
                        meta[label] = _safe_str(val)
                elif exif_key == "FocalLength":
                    try:
                        meta[label] = f"{float(val):.0f}mm"
                    except Exception:
                        meta[label] = _safe_str(val)
                else:
                    meta[label] = _safe_str(val)

        # PNG tEXt chunks (Stable Diffusion embeds params here)
        if fmt == "PNG":
            png_info = pil_img.info
            for key, val in png_info.items():
                val_str = str(val)
                if len(val_str) > 200:
                    val_str = val_str[:200] + "…"
                meta[f"PNG:{key}"] = val_str

        # ── Scoring logic ─────────────────────────────────────────────────────
        if not exif:
            flags.append("No EXIF data")
            score_parts.append(0.65)
        else:
            score_parts.append(0.1)

        if "DateTimeOriginal" not in exif and "DateTime" not in exif:
            flags.append("No capture timestamp")
            score_parts.append(0.55)

        if "Make" not in exif and "Model" not in exif:
            flags.append("No camera make/model")
            score_parts.append(0.50)

        software = _safe_str(exif.get("Software", "")).lower()
        artist   = _safe_str(exif.get("Artist", "")).lower()
        comment  = _safe_str(exif.get("UserComment", "")).lower()
        combined = software + " " + artist + " " + comment

        for sig in _AI_SOFTWARE_SIGNATURES:
            if sig in combined:
                flags.append(f"AI software: '{sig}'")
                score_parts.append(0.95)
                break

        if fmt == "PNG":
            for key, val in pil_img.info.items():
                val_lower = str(val).lower()
                if any(sig in val_lower for sig in _AI_SOFTWARE_SIGNATURES) or \
                   ("steps" in val_lower and "cfg" in val_lower):
                    flags.append("AI generation params in PNG metadata")
                    score_parts.append(0.97)
                    break

        ai_sizes = {512, 768, 1024, 1280, 1536, 2048}
        if w == h and w in ai_sizes and not exif:
            flags.append(f"AI-typical square resolution: {w}×{h}")
            score_parts.append(0.60)

        final_score = float(np.clip(np.mean(score_parts) if score_parts else 0.3, 0.0, 1.0))

        # Encode structured metadata as JSON in details field
        # Format: "FLAGS|||JSON_METADATA"
        flag_str = "; ".join(flags) if flags else "Metadata appears normal"
        details = flag_str + "|||" + json.dumps(meta, ensure_ascii=False)

        return ForensicScore(
            name="metadata",
            label="Metadata / EXIF",
            score=final_score,
            confidence=0.65,
            available=True,
            details=details,
        )
    except Exception as e:
        return ForensicScore("metadata", "Metadata / EXIF", 0.4, 0.0, False, str(e))
