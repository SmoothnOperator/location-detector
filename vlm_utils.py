"""GeoCLIP + EasyOCR -> Vision LLM (VLM) reasoning fusion.

Supports Google Gemini 2.5 Flash and Groq Llama-Vision via async `httpx`
with strict Pydantic v2 JSON schema validation. Gracefully returns None when
`VLM_API_KEY` is unset or when the remote API is unreachable.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from pydantic import BaseModel, Field


DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
DEFAULT_GROQ_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"
MAX_VLM_IMAGE_SIDE = 1024


class EvidenceFusionResult(BaseModel):
    """Structured reasoning output returned by the VLM fusion step."""

    selected_rank: int = Field(..., ge=1, description="1-based index from GeoCLIP Top-K")
    refined_lat: float = Field(..., ge=-90.0, le=90.0)
    refined_lon: float = Field(..., ge=-180.0, le=180.0)
    confidence_tier: str = Field(default="Medium", description="Low, Medium, High, or Very High")
    evidence_clues: List[str] = Field(
        default_factory=list,
        description="3-5 concrete visual or textual reasons supporting the location",
    )
    ocr_match_summary: str = Field(
        default="",
        description="How OCR text confirmed or contradicted GeoCLIP candidates",
    )


def get_vlm_provider(api_key: Optional[str] = None, provider: Optional[str] = None) -> Optional[str]:
    """Detect active VLM provider ('gemini' or 'groq') from env/arguments."""
    key = (api_key if api_key is not None else os.getenv("VLM_API_KEY", "")).strip()
    if not key:
        return None
    explicit = (provider if provider is not None else os.getenv("VLM_PROVIDER", "")).strip().lower()
    if explicit in ("gemini", "google"):
        return "gemini"
    if explicit == "groq":
        return "groq"
    if key.startswith("gsk_"):
        return "groq"
    return "gemini"


def is_vlm_available() -> bool:
    """Return True when VLM_API_KEY is configured."""
    return bool(os.getenv("VLM_API_KEY", "").strip())


def encode_resized_image_b64(image_path: str | Path, max_side: int = MAX_VLM_IMAGE_SIDE) -> str:
    """Resize a copy of the image so the longest side is at most `max_side` px and encode as JPEG base64."""
    from PIL import Image, ImageOps

    with Image.open(image_path) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB")
        rgb.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=82)
        return base64.b64encode(buf.getvalue()).decode("ascii")


def build_fusion_prompt(
    candidates: List[Dict[str, Any]],
    ocr_strings: List[str],
    exif_info: Optional[Dict[str, Optional[str]]] = None,
) -> str:
    """Build the structured prompt fusing GeoCLIP Top-K candidates, OCR clues, and EXIF."""
    cand_lines = []
    for idx, c in enumerate(candidates[:5], start=1):
        rank = c.get("rank", idx)
        lat = c.get("lat")
        lon = c.get("lon")
        prob = float(c.get("probability", 0.0)) * 100.0
        place = c.get("place_name") or "Unknown"
        cand_lines.append(f"  {rank}. ({lat}, {lon}) — {prob:.1f}% — {place}")

    ocr_block = ", ".join(f'"{s}"' for s in ocr_strings) if ocr_strings else "None detected"
    exif_parts = []
    if exif_info:
        if exif_info.get("camera"):
            exif_parts.append(f"camera={exif_info['camera']}")
        if exif_info.get("datetime"):
            exif_parts.append(f"datetime={exif_info['datetime']}")
        if exif_info.get("resolution"):
            exif_parts.append(f"resolution={exif_info['resolution']}")
    exif_block = "; ".join(exif_parts) if exif_parts else "None"

    return (
        "You are an expert OSINT geolocation analyst. Examine the attached photo together with:\n"
        "1) GeoCLIP Top-5 coordinate candidates:\n"
        + "\n".join(cand_lines)
        + f"\n2) EasyOCR extracted text (confidence > 0.4): {ocr_block}\n"
        + f"3) EXIF metadata: {exif_block}\n\n"
        "Return STRICT JSON only (no markdown, no commentary) matching this exact schema:\n"
        "{\n"
        '  "selected_rank": <int 1..5 choosing best GeoCLIP candidate>,\n'
        '  "refined_lat": <float latitude>,\n'
        '  "refined_lon": <float longitude>,\n'
        '  "confidence_tier": <"Low" | "Medium" | "High" | "Very High">,\n'
        '  "evidence_clues": [<3 to 5 concise visual or textual clues>],\n'
        '  "ocr_match_summary": <one sentence explaining how OCR confirmed or contradicted GeoCLIP>\n'
        "}"
    )


def parse_fusion_json(raw_text: str, num_candidates: int = 5) -> EvidenceFusionResult:
    """Parse and Pydantic-validate strict JSON returned by a VLM (stripping optional code fences)."""
    cleaned = (raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    else:
        brace = re.search(r"\{[\s\S]*\}", cleaned)
        if brace:
            cleaned = brace.group(0)
    parsed = json.loads(cleaned)
    result = EvidenceFusionResult.model_validate(parsed)
    if num_candidates > 0 and result.selected_rank > num_candidates:
        result.selected_rank = 1
    result.evidence_clues = [str(c).strip() for c in result.evidence_clues if str(c).strip()][:5]
    return result


async def _call_gemini_vlm(
    prompt: str,
    image_b64: str,
    api_key: str,
    model: str,
    timeout_s: float = 20.0,
) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": "image/jpeg", "data": image_b64}},
                ]
            }
        ],
        "generationConfig": {
            "responseMimeType": "application/json",
            "temperature": 0.1,
        },
    }
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        resp = await client.post(url, params={"key": api_key}, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"]


async def _call_groq_vlm(
    prompt: str,
    image_b64: str,
    api_key: str,
    model: str,
    timeout_s: float = 20.0,
) -> str:
    url = "https://api.groq.com/openai/v1/chat/completions"
    payload = {
        "model": model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{image_b64}"},
                    },
                ],
            }
        ],
    }
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        resp = await client.post(
            url,
            headers={"Authorization": f"Bearer {api_key}"},
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()
    return data["choices"][0]["message"]["content"]


async def fuse_evidence(
    image_path: str | Path,
    candidates: List[Dict[str, Any]],
    ocr_strings: List[str],
    exif_info: Optional[Dict[str, Optional[str]]] = None,
    *,
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
    model: Optional[str] = None,
    timeout_s: float = 20.0,
) -> Optional[Dict[str, Any]]:
    """Fuse GeoCLIP Top-5 candidates, OCR clues, and image via VLM.

    Returns validated `EvidenceFusionResult` dict, or `None` if `VLM_API_KEY` is unset
    or the VLM call fails/returns invalid JSON.
    """
    key = (api_key if api_key is not None else os.getenv("VLM_API_KEY", "")).strip()
    active_provider = get_vlm_provider(api_key=key, provider=provider)
    if not active_provider or not candidates:
        return None

    try:
        image_b64 = encode_resized_image_b64(image_path, max_side=MAX_VLM_IMAGE_SIDE)
        prompt = build_fusion_prompt(candidates, ocr_strings, exif_info)
        selected_model = (model or os.getenv("VLM_MODEL", "")).strip()
        if active_provider == "groq":
            raw_text = await _call_groq_vlm(
                prompt,
                image_b64,
                key,
                selected_model or DEFAULT_GROQ_MODEL,
                timeout_s=timeout_s,
            )
            used_model = selected_model or DEFAULT_GROQ_MODEL
        else:
            raw_text = await _call_gemini_vlm(
                prompt,
                image_b64,
                key,
                selected_model or DEFAULT_GEMINI_MODEL,
                timeout_s=timeout_s,
            )
            used_model = selected_model or DEFAULT_GEMINI_MODEL

        validated = parse_fusion_json(raw_text, num_candidates=len(candidates[:5]))
        payload = validated.model_dump()
        payload["provider"] = active_provider
        payload["model"] = used_model
        return payload
    except Exception:
        return None
