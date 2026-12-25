"""Natural-language map command assistant (OSIRIS-style OI Assist).

Supports structured JSON tool-calling actions via Google Gemini Flash or Groq,
with a deterministic allowlisted heuristic fallback when `VLM_API_KEY` is unset.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Literal, Optional, Tuple

import httpx
from pydantic import BaseModel, Field

from vlm_utils import DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, get_vlm_provider


ALLOWED_LAYER_KEYS = frozenset(
    {
        "flights",
        "wildfires",
        "earthquakes",
        "news",
        "cctv",
        "countries",
        "satellites",
        "maritime",
        "cables",
        "hubs",
        "capitals",
        "weather_grid",
        "rainRadar",
        "solarTerminator",
        "heatmap",
        "confidenceArcs",
    }
)

_LAYER_SYNONYMS: Dict[str, str] = {
    "flight": "flights",
    "flights": "flights",
    "aircraft": "flights",
    "planes": "flights",
    "airspace": "flights",
    "wildfire": "wildfires",
    "wildfires": "wildfires",
    "fire": "wildfires",
    "fires": "wildfires",
    "eonet": "wildfires",
    "earthquake": "earthquakes",
    "earthquakes": "earthquakes",
    "quake": "earthquakes",
    "quakes": "earthquakes",
    "seismic": "earthquakes",
    "news": "news",
    "incidents": "news",
    "gdelt": "news",
    "cctv": "cctv",
    "cam": "cctv",
    "cams": "cctv",
    "webcam": "cctv",
    "webcams": "cctv",
    "camera": "cctv",
    "cameras": "cctv",
    "countries": "countries",
    "country": "countries",
    "satellite": "satellites",
    "satellites": "satellites",
    "iss": "satellites",
    "orbit": "satellites",
    "maritime": "maritime",
    "ship": "maritime",
    "ships": "maritime",
    "shipping": "maritime",
    "ais": "maritime",
    "cable": "cables",
    "cables": "cables",
    "fiber": "cables",
    "hub": "hubs",
    "hubs": "hubs",
    "airport": "hubs",
    "airports": "hubs",
    "port": "hubs",
    "ports": "hubs",
    "capital": "capitals",
    "capitals": "capitals",
    "wind": "weather_grid",
    "weather": "weather_grid",
    "rain": "rainRadar",
    "radar": "rainRadar",
    "terminator": "solarTerminator",
    "shadow": "solarTerminator",
    "night": "solarTerminator",
    "heatmap": "heatmap",
    "arcs": "confidenceArcs",
}

_COUNTRY_ISO_HINTS: Dict[str, Tuple[str, float, float]] = {
    "india": ("IN", 20.5937, 78.9629),
    "usa": ("US", 38.9072, -77.0369),
    "united states": ("US", 38.9072, -77.0369),
    "japan": ("JP", 36.2048, 138.2529),
    "uk": ("GB", 55.3781, -3.436),
    "united kingdom": ("GB", 55.3781, -3.436),
    "france": ("FR", 46.2276, 2.2137),
    "germany": ("DE", 51.1657, 10.4515),
    "china": ("CN", 35.8617, 104.1954),
    "ukraine": ("UA", 48.3794, 31.1656),
    "brazil": ("BR", -14.235, -51.9253),
    "australia": ("AU", -25.2744, 133.7751),
    "russia": ("RU", 61.524, 105.3188),
    "iran": ("IR", 32.4279, 53.688),
    "israel": ("IL", 31.0461, 34.8516),
    "singapore": ("SG", 1.3521, 103.8198),
    "uae": ("AE", 23.4241, 53.8478),
    "egypt": ("EG", 26.8206, 30.8025),
    "italy": ("IT", 41.8719, 12.5674),
    "spain": ("ES", 40.4637, -3.7492),
    "canada": ("CA", 56.1304, -106.3468),
    "mexico": ("MX", 23.6345, -102.5528),
    "south korea": ("KR", 35.9078, 127.7669),
    "indonesia": ("ID", -0.7893, 113.9213),
    "turkey": ("TR", 38.9637, 35.2433),
}


class MapAction(BaseModel):
    """Allowlisted UI action emitted by `/api/assistant`."""

    type: Literal["fly_to", "set_layers", "query_scans", "open_country_intel"]
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    altitude: Optional[float] = Field(default=0.75, ge=0.05, le=3.5)
    enable: List[str] = Field(default_factory=list)
    disable: List[str] = Field(default_factory=list)
    country: Optional[str] = None
    max_error_km: Optional[float] = Field(default=None, ge=0.0)
    iso2: Optional[str] = None


class AssistantPayload(BaseModel):
    """Structured response from the LLM or heuristic fallback."""

    summary: str
    actions: List[MapAction] = Field(default_factory=list)


def sanitize_actions(actions: List[MapAction]) -> List[MapAction]:
    """Filter actions and layer keys strictly against the server allowlist."""
    clean: List[MapAction] = []
    for act in actions[:8]:
        if act.type == "fly_to":
            if act.lat is None or act.lon is None:
                continue
            clean.append(
                MapAction(
                    type="fly_to",
                    lat=round(float(act.lat), 5),
                    lon=round(float(act.lon), 5),
                    altitude=round(max(0.05, min(3.5, float(act.altitude or 0.75))), 3),
                )
            )
        elif act.type == "set_layers":
            en = [k for k in act.enable if k in ALLOWED_LAYER_KEYS]
            dis = [k for k in act.disable if k in ALLOWED_LAYER_KEYS]
            if en or dis:
                clean.append(MapAction(type="set_layers", enable=sorted(set(en)), disable=sorted(set(dis))))
        elif act.type == "query_scans":
            clean.append(
                MapAction(
                    type="query_scans",
                    country=act.country.strip() if act.country else None,
                    max_error_km=float(act.max_error_km) if act.max_error_km is not None else None,
                )
            )
        elif act.type == "open_country_intel":
            if act.iso2 and re.fullmatch(r"[A-Za-z]{2}", act.iso2.strip()):
                clean.append(
                    MapAction(type="open_country_intel", iso2=act.iso2.strip().upper())
                )
    return clean


def _build_assistant_prompt(query: str) -> str:
    layers_csv = ", ".join(sorted(ALLOWED_LAYER_KEYS))
    return (
        "You are OI Assist, an OSIRIS-style geospatial analyst controlling a 3D globe UI.\n"
        f"Valid layer keys: {layers_csv}\n"
        "Valid action objects:\n"
        '  - {"type": "fly_to", "lat": float, "lon": float, "altitude": float}\n'
        '  - {"type": "set_layers", "enable": [layer_keys], "disable": [layer_keys]}\n'
        '  - {"type": "query_scans", "country": str|null, "max_error_km": float|null}\n'
        '  - {"type": "open_country_intel", "iso2": "XX"}\n\n'
        f'User command: "{query}"\n\n'
        "Return STRICT JSON only:\n"
        '{"summary": "<max 2 concise sentences>", "actions": [ ... ]}'
    )


def heuristic_parse_command(query: str) -> AssistantPayload:
    """Offline fallback parser supporting common natural-language map commands."""
    raw = re.sub(r"^/ai\s+", "", (query or "").strip(), flags=re.IGNORECASE)
    lower = raw.lower()
    actions: List[MapAction] = []
    notes: List[str] = []

    # 1. Detect raw coordinate target
    coord = re.search(r"(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)", raw)
    if coord:
        lat, lon = float(coord.group(1)), float(coord.group(2))
        if -90 <= lat <= 90 and -180 <= lon <= 180:
            actions.append(MapAction(type="fly_to", lat=lat, lon=lon, altitude=0.55))
            notes.append(f"Flying globe camera to ({lat:.3f}, {lon:.3f}).")

    # 2. Detect enable/disable layer intents
    is_disable = bool(re.search(r"\b(hide|disable|off|remove|clear|close)\b", lower))
    mentioned_layers: List[str] = []
    for token, key in _LAYER_SYNONYMS.items():
        if re.search(rf"\b{re.escape(token)}\b", lower) and key not in mentioned_layers:
            mentioned_layers.append(key)
    if mentioned_layers:
        if is_disable:
            actions.append(MapAction(type="set_layers", enable=[], disable=mentioned_layers))
            notes.append(f"Disabling layer(s): {', '.join(mentioned_layers)}.")
        else:
            actions.append(MapAction(type="set_layers", enable=mentioned_layers, disable=[]))
            notes.append(f"Enabling layer(s): {', '.join(mentioned_layers)}.")

    # 3. Detect scan query intent
    if re.search(r"\b(scan|scans|history|error)\b", lower):
        err_match = re.search(r"(\d+(?:\.\d+)?)\s*km", lower)
        max_err = float(err_match.group(1)) if err_match else None
        country_hint = None
        for cname in _COUNTRY_ISO_HINTS:
            if re.search(rf"\b{re.escape(cname)}\b", lower):
                country_hint = cname.title()
                break
        actions.append(MapAction(type="query_scans", country=country_hint, max_error_km=max_err))
        notes.append("Filtering saved SQLite scan history.")

    # 4. Detect country fly_to / open_country_intel intent
    for cname, (iso2, clat, clon) in _COUNTRY_ISO_HINTS.items():
        if re.search(rf"\b{re.escape(cname)}\b", lower):
            if not coord:
                actions.append(MapAction(type="fly_to", lat=clat, lon=clon, altitude=0.95))
            if re.search(r"\b(intel|profile|info|inspect|stats|gdp|population|open|about)\b", lower):
                actions.append(MapAction(type="open_country_intel", iso2=iso2))
                notes.append(f"Opening {cname.title()} ({iso2}) intelligence profile.")
            else:
                notes.append(f"Centering globe on {cname.title()}.")
            break

    clean_actions = sanitize_actions(actions)
    if not clean_actions:
        return AssistantPayload(
            summary="No actionable map command matched offline. Try phrases like 'show earthquakes and flights in Japan' or 'inspect India intel'.",
            actions=[],
        )
    return AssistantPayload(
        summary=" ".join(notes[:2]),
        actions=clean_actions,
    )


async def run_map_assistant(
    query: str,
    *,
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
    timeout_s: float = 15.0,
) -> Dict[str, Any]:
    """Translate a natural-language query into validated map actions + summary."""
    cleaned_query = re.sub(r"^/ai\s+", "", (query or "").strip(), flags=re.IGNORECASE).strip()
    if not cleaned_query:
        return {"summary": "Enter a command for OI Assist.", "actions": [], "provider": "heuristic"}

    key = (api_key if api_key is not None else os.getenv("VLM_API_KEY", "")).strip()
    active_provider = get_vlm_provider(api_key=key, provider=provider)
    if not active_provider:
        fallback = heuristic_parse_command(cleaned_query)
        return {**fallback.model_dump(), "provider": "heuristic"}

    prompt = _build_assistant_prompt(cleaned_query)
    selected_model = os.getenv("VLM_MODEL", "").strip()
    try:
        async with httpx.AsyncClient(timeout=timeout_s) as client:
            if active_provider == "groq":
                resp = await client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={
                        "model": selected_model or DEFAULT_GROQ_MODEL,
                        "temperature": 0.1,
                        "response_format": {"type": "json_object"},
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
                resp.raise_for_status()
                raw_text = resp.json()["choices"][0]["message"]["content"]
            else:
                model_name = selected_model or DEFAULT_GEMINI_MODEL
                resp = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent",
                    params={"key": key},
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {
                            "responseMimeType": "application/json",
                            "temperature": 0.1,
                        },
                    },
                )
                resp.raise_for_status()
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]

        fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw_text, re.IGNORECASE)
        body = fence.group(1).strip() if fence else raw_text.strip()
        if not body.startswith("{"):
            m = re.search(r"\{[\s\S]*\}", body)
            if m:
                body = m.group(0)
        parsed = AssistantPayload.model_validate(json.loads(body))
        parsed.actions = sanitize_actions(parsed.actions)
        return {**parsed.model_dump(), "provider": active_provider}
    except Exception:
        fallback = heuristic_parse_command(cleaned_query)
        return {**fallback.model_dump(), "provider": "heuristic"}
