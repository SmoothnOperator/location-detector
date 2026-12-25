"""Optional OCR clue extractor for street signs, shop boards & license plates.

Uses `easyocr` when installed (`pip install easyocr`). Degrades gracefully to []
when not installed so the core FastAPI + GeoCLIP server always starts cleanly.
"""

from __future__ import annotations

from pathlib import Path
from typing import List, Optional

_READER = None
_READER_TRIED = False


def _get_reader():
    global _READER, _READER_TRIED
    if _READER_TRIED:
        return _READER
    _READER_TRIED = True
    try:
        import easyocr

        _READER = easyocr.Reader(["en"], gpu=False, verbose=False)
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


def extract_ocr_clues_with_conf(
    image_path: str | Path, max_items: int = 8, min_conf: float = 0.4
) -> List[dict]:
    """Extract high-confidence OCR snippets with confidence scores."""
    reader = _get_reader()
    if reader is None:
        return []

    try:
        results = reader.readtext(str(image_path), detail=1)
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
            if len(clues) >= max_items:
                break
        return clues
    except Exception:
        return []


def extract_ocr_clues(image_path: str | Path, max_items: int = 8, min_conf: float = 0.4) -> List[str]:
    """Extract high-confidence text snippets visible inside a photo."""
    return [
        item["text"]
        for item in extract_ocr_clues_with_conf(
            image_path, max_items=max_items, min_conf=min_conf
        )
    ]
