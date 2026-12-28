"""Optional OCR clue extractor for street signs, shop boards & license plates.

Uses `easyocr` when installed (`pip install easyocr`). Degrades gracefully to []
when not installed so the core FastAPI + GeoCLIP server always starts cleanly.
"""

from __future__ import annotations

import concurrent.futures
import logging
import os
from pathlib import Path
from typing import List, Optional

logger = logging.getLogger(__name__)

MAX_OCR_IMAGE_SIDE = int(os.getenv("MAX_OCR_IMAGE_SIDE", "1280"))
MAX_OCR_IMAGE_PIXELS = int(os.getenv("MAX_IMAGE_PIXELS", "25000000"))
OCR_TIMEOUT_S = float(os.getenv("OCR_TIMEOUT_S", "15.0"))
MAX_OCR_ITEMS = 20

_READER = None
_READER_TRIED = False


def get_ocr_languages() -> List[str]:
    """Return configured OCR language codes from OCR_LANGUAGES env var (default: ['en'])."""
    raw = os.getenv("OCR_LANGUAGES", "en").strip()
    langs = [s.strip().lower() for s in raw.split(",") if s.strip()]
    return langs or ["en"]


def _use_gpu() -> bool:
    if os.getenv("OCR_GPU", "").strip() == "0":
        return False
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _get_reader():
    global _READER, _READER_TRIED
    if _READER_TRIED:
        return _READER
    _READER_TRIED = True
    try:
        import easyocr

        langs = get_ocr_languages()
        gpu_flag = _use_gpu()
        try:
            _READER = easyocr.Reader(langs, gpu=gpu_flag, verbose=False)
        except Exception:
            if langs != ["en"]:
                _READER = easyocr.Reader(["en"], gpu=gpu_flag, verbose=False)
            else:
                raise
    except Exception as exc:
        logger.debug("EasyOCR initialization skipped: %s", exc)
        _READER = None
    return _READER


def is_ocr_available() -> bool:
    """Return True if easyocr can be imported."""
    try:
        import easyocr  # noqa: F401

        return True
    except ImportError:
        return False


def _prepare_ocr_image(image_path: str | Path):
    """Validate pixel budget, EXIF-orient, and downscale an image to a numpy array for OCR."""
    import warnings
    import numpy as np
    from PIL import Image, ImageOps

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(image_path) as img:
                width, height = img.size
                if width <= 0 or height <= 0:
                    raise ValueError(f"Invalid image dimensions: {width}x{height}")
                if width * height > MAX_OCR_IMAGE_PIXELS:
                    raise ValueError(
                        f"Image exceeds OCR pixel limit ({width * height} > {MAX_OCR_IMAGE_PIXELS})"
                    )
                oriented = ImageOps.exif_transpose(img).convert("RGB")
                if max(oriented.size) > MAX_OCR_IMAGE_SIDE:
                    oriented.thumbnail(
                        (MAX_OCR_IMAGE_SIDE, MAX_OCR_IMAGE_SIDE),
                        Image.Resampling.LANCZOS,
                    )
                return np.asarray(oriented)
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError(f"Image rejected as decompression bomb: {exc}") from exc


def extract_ocr_clues_with_conf(
    image_path: str | Path,
    max_items: int = 8,
    min_conf: float = 0.4,
    timeout_s: Optional[float] = None,
) -> List[dict]:
    """Extract high-confidence OCR snippets with confidence scores under size/timeout bounds."""
    reader = _get_reader()
    if reader is None:
        return []

    try:
        capped_items = max(1, min(int(max_items), MAX_OCR_ITEMS))
    except (TypeError, ValueError):
        capped_items = 8

    effective_timeout = OCR_TIMEOUT_S if timeout_s is None else float(timeout_s)
    if effective_timeout <= 0:
        logger.warning("Invalid OCR timeout_s=%s; returning empty clues", timeout_s)
        return []

    try:
        prepared = _prepare_ocr_image(image_path)
    except Exception as exc:
        logger.warning("OCR image preprocessing rejected %s: %s", image_path, exc)
        return []

    executor = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr")
    future = executor.submit(reader.readtext, prepared, detail=1)
    try:
        results = future.result(timeout=effective_timeout)
    except concurrent.futures.TimeoutError:
        future.cancel()
        executor.shutdown(wait=False, cancel_futures=True)
        logger.warning("OCR timed out after %.2fs for %s", effective_timeout, image_path)
        return []
    except Exception as exc:
        executor.shutdown(wait=False, cancel_futures=True)
        logger.warning("OCR failed for %s: %s", image_path, exc)
        return []
    else:
        executor.shutdown(wait=False)

    try:
        clues: List[dict] = []
        seen = set()
        for _bbox, text, conf in sorted(results, key=lambda r: r[2], reverse=True):
            cleaned = str(text).strip()
            score = float(conf)
            if score < min_conf or len(cleaned) < 2:
                continue
            key = cleaned.lower()
            if key in seen:
                continue
            seen.add(key)
            clues.append({"text": cleaned, "confidence": round(score, 3)})
            if len(clues) >= capped_items:
                break
        return clues
    except Exception as exc:
        logger.warning("OCR post-processing failed for %s: %s", image_path, exc)
        return []


def extract_ocr_clues(
    image_path: str | Path,
    max_items: int = 8,
    min_conf: float = 0.4,
    timeout_s: Optional[float] = None,
) -> List[str]:
    """Extract high-confidence text snippets visible inside a photo."""
    return [
        item["text"]
        for item in extract_ocr_clues_with_conf(
            image_path,
            max_items=max_items,
            min_conf=min_conf,
            timeout_s=timeout_s,
        )
    ]
