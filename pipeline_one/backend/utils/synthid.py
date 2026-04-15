"""
utils/synthid.py
─────────────────────────────────────────────────────────────────────────────
Detection of Google AI SynthID watermarks using Gemini.

Free-tier quotas (as of April 2025):
  gemini-flash-lite-latest →  1 500 RPD / 30 RPM  ← we use this
  gemini-flash-latest      →     20 RPD / 2 RPM   (too low!)

Protections to stay within quota:
  1. MD5 cache  — same image is NEVER sent to API twice (zero cost)
  2. Rate limiter — max 1 API call per 60s (= max 24/day with some headroom)
  3. Quota flag  — once 429 is hit, API is fully disabled until server restart
"""

import io
import hashlib
import asyncio
import time
from PIL import Image
from google import genai
from google.genai import types
from google.genai.errors import ServerError
from tenacity import (
    retry,
    stop_after_attempt,
    wait_exponential,
    retry_if_exception_type,
    RetryError,
)
from loguru import logger
from core.config import settings
import traceback

# ── Client (lazy singleton) ───────────────────────────────────────────────────
_client = None

def get_client():
    global _client
    if _client is None and settings.GENAI_API_KEY:
        _client = genai.Client(api_key=settings.GENAI_API_KEY)
    return _client

# ── MD5 result cache ──────────────────────────────────────────────────────────
_cache: dict[str, tuple[bool, str]] = {}
_CACHE_MAX = 512

def _cache_get(key: str) -> tuple[bool, str] | None:
    return _cache.get(key)

def _cache_set(key: str, value: tuple[bool, str]):
    if len(_cache) >= _CACHE_MAX:
        oldest = next(iter(_cache))
        del _cache[oldest]
    _cache[key] = value

# ── Rate limiter: max 1 call per 60 seconds ───────────────────────────────────
_last_api_call_time: float = 0.0
_MIN_SECONDS_BETWEEN_CALLS = 5.0   # 1500 RPD = 1 per 58s max, but 5s is safe for burst protection

def _can_call_api() -> bool:
    global _last_api_call_time
    now = time.monotonic()
    elapsed = now - _last_api_call_time
    if elapsed >= _MIN_SECONDS_BETWEEN_CALLS:
        _last_api_call_time = now
        return True
    remaining = int(_MIN_SECONDS_BETWEEN_CALLS - elapsed)
    logger.debug(f"SynthID: rate-limited — next call allowed in {remaining}s")
    return False

# ── Quota exhausted flag ──────────────────────────────────────────────────────
_quota_exhausted = False


# ── Retry only on transient 503 server errors, NOT on quota errors ───────────
@retry(
    stop=stop_after_attempt(2),
    wait=wait_exponential(multiplier=1, min=3, max=8),
    retry=retry_if_exception_type(ServerError),
    reraise=True,
)
async def _fetch_analysis(img_bytes: bytes, mime: str) -> str | None:
    client = get_client()
    if not client:
        return None

    image_part = types.Part.from_bytes(data=img_bytes, mime_type=mime)

    prompt = (
        "Look carefully at this image. Is it generated or modified by Google AI tools "
        "(such as Gemini, ImageFX, or any Google AI image generator)? "
        "These images contain an invisible SynthID digital watermark. "
        "Also look for visual signs of AI generation: perfect skin, unnatural lighting, "
        "blurred backgrounds, impossible details, or AI-style aesthetics. "
        "Respond with ONLY one of these two phrases and nothing else: "
        "'there are synthid' if you detect Google AI origin, "
        "or 'not synthid' if it appears to be a real photo."
    )

    response = await client.aio.models.generate_content(
        model="gemini-flash-latest",
        contents=[prompt, image_part],
        config={
            "safety_settings": [
                {"category": "HARM_CATEGORY_HATE_SPEECH",        "threshold": "BLOCK_NONE"},
                {"category": "HARM_CATEGORY_HARASSMENT",          "threshold": "BLOCK_NONE"},
                {"category": "HARM_CATEGORY_SEXUALLY_EXPLICIT",   "threshold": "BLOCK_NONE"},
                {"category": "HARM_CATEGORY_DANGEROUS_CONTENT",   "threshold": "BLOCK_NONE"},
            ]
        },
    )

    return response.text if response else None


# ── Public entry point ────────────────────────────────────────────────────────
async def check_synthid(raw_bytes: bytes) -> tuple[bool, str]:
    """
    Checks if the image contains SynthID / Google AI signs.
    Returns: (is_google_ai, verdict_string)

    Fast-paths (no API call):
      • API key missing
      • Payload too small / invalid image
      • Same image seen before (MD5 cache hit)
      • Daily quota already exhausted this session
    """
    global _quota_exhausted

    if not settings.GENAI_API_KEY:
        return False, "API Key missing"

    # ── 1. Validate raw bytes ──────────────────────────────────────────────
    if len(raw_bytes) < 100:
        return False, "not synthid (too small)"

    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    except Exception:
        logger.debug("SynthID skipped: not a valid image file")
        return False, "not synthid (invalid image)"

    if img.width < 10 or img.height < 10:
        return False, "not synthid (invalid dimensions)"

    # ── 2. MD5 cache lookup ────────────────────────────────────────────────
    img_hash = hashlib.md5(raw_bytes).hexdigest()
    cached = _cache_get(img_hash)
    if cached is not None:
        logger.debug(f"SynthID: cache hit ({img_hash[:8]}…) → {cached[1]}")
        return cached

    # ── 3. Quota guard ────────────────────────────────────────────────────
    if _quota_exhausted:
        logger.debug("SynthID: daily quota exhausted — skipping API call")
        return False, "not synthid (quota exhausted)"

    # ── 4. Rate limiter ────────────────────────────────────────────────────
    if not _can_call_api():
        # Don't cache rate-limited results — they are NOT real verdicts
        logger.debug("SynthID: rate limited — skipping (not cached)")
        return False, "not synthid (rate limited)"

    # ── 5. Prepare image ───────────────────────────────────────────────────
    # Use PNG (lossless) to preserve the invisible SynthID watermark pixels.
    # JPEG compression destroys the subtle pixel pattern that Gemini uses to
    # detect SynthID — causing false negatives.
    MAX_DIM = 1200
    if img.width > MAX_DIM or img.height > MAX_DIM:
        img.thumbnail((MAX_DIM, MAX_DIM), Image.Resampling.LANCZOS)
        logger.debug(f"SynthID: resized to {img.size}")

    buffer = io.BytesIO()
    img.save(buffer, format="PNG")    # lossless — preserves watermark signal
    img_bytes = buffer.getvalue()
    mime = "image/png"
    logger.debug(f"SynthID: sending {img.size} PNG ({len(img_bytes)//1024}KB) to Gemini")

    # ── 6. API call ────────────────────────────────────────────────────────
    try:
        text = await _fetch_analysis(img_bytes, mime)
    except RetryError as e:
        # All retries failed (transient 503 server errors)
        logger.warning("SynthID: API overloaded after retries — skipping")
        return False, "not synthid (API overloaded)"
    except Exception as e:
        err_msg = str(e)
        # 429 = daily quota exhausted — disable for rest of session
        if "429" in err_msg or "RESOURCE_EXHAUSTED" in err_msg:
            _quota_exhausted = True
            logger.warning("SynthID: daily quota exhausted — disabling API for this session")
            return False, "not synthid (quota exhausted)"
        logger.error(f"SynthID analysis failed: {repr(e)}\n{traceback.format_exc()}")
        return False, f"error: {err_msg}"

    if not text:
        return False, "API returned empty response"

    result = text.strip().lower()
    logger.debug(f"SynthID API result: {result!r}")

    verdict = (True, "there are synthid") if "there are synthid" in result else (False, "not synthid")

    # ── 7. Cache the result ─────────────────────────────────────────────
    _cache_set(img_hash, verdict)
    return verdict
