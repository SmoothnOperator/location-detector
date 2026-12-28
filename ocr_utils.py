"""Optional OCR clue extractor for street signs, shop boards & license plates.

Uses `easyocr` when installed (`pip install easyocr`). Degrades gracefully to []
when not installed so the core FastAPI + GeoCLIP server always starts cleanly.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path
from typing import List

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
    except Exception:
        _READER = None
    return _READER


def is_ocr_available() -> bool:
    """Return True if easyocr can be imported."""
    try:
        import easyocr  # noqa: F401

        return True
    except ImportError:
        return False


def extract_ocr_clues(image_path: str | Path, max_items: int = 8) -> List[str]:
    """Extract high-confidence text snippets visible inside a photo (with EXIF auto-orient)."""
    reader = _get_reader()
    if reader is None:
        return []

    temp_path: Path | None = None
    target_path = str(image_path)
    try:
        try:
            from PIL import Image, ImageOps

            with Image.open(image_path) as img:
                oriented = ImageOps.exif_transpose(img).convert("RGB")
                with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
                    temp_path = Path(tmp.name)
                oriented.save(temp_path, format="JPEG", quality=92)
                target_path = str(temp_path)
        except Exception:
            target_path = str(image_path)

        results = reader.readtext(target_path, detail=1)
        clues: List[str] = []
        seen = set()
        for _bbox, text, conf in sorted(results, key=lambda r: r[2], reverse=True):
            cleaned = str(text).strip()
            if conf < 0.35 or len(cleaned) < 2:
                continue
            key = cleaned.lower()
            if key in seen:
                continue
            seen.add(key)
            clues.append(cleaned)
            if len(clues) >= max_items:
                break
        return clues
    except Exception:
        return []
    finally:
        if temp_path is not None and temp_path.exists():
            temp_path.unlink(missing_ok=True)
