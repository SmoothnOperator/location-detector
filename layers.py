"""TTL-cached OSINT live layer fetchers (zero extra dependencies, free APIs)."""

from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Tuple

_CACHE: Dict[str, Tuple[float, Any]] = {}


def _get_cached(key: str, ttl_seconds: float):
    entry = _CACHE.get(key)
    if entry is None:
        return None
    expires_at, data = entry
    if time.time() < expires_at:
        return data
    return None


def _set_cached(key: str, ttl_seconds: float, data: Any) -> Any:
    _CACHE[key] = (time.time() + ttl_seconds, data)
    return data


def _fetch_json(url: str, timeout: int = 8) -> Any:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "LocationDetectorHUD/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_earthquakes() -> List[Dict[str, Any]]:
    """Fetch live USGS M4.5+ earthquakes from the past 24 hours (cached 120s)."""
    cached = _get_cached("earthquakes", 120)
    if cached is not None:
        return cached

    url = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
    try:
        raw = _fetch_json(url)
        items: List[Dict[str, Any]] = []
        for feat in (raw.get("features") or [])[:40]:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) >= 2:
                items.append(
                    {
                        "id": feat.get("id"),
                        "lat": float(coords[1]),
                        "lon": float(coords[0]),
                        "mag": props.get("mag"),
                        "place": props.get("place") or "Unknown region",
                    }
                )
        return _set_cached("earthquakes", 120, items)
    except Exception:
        return []


def get_iss_position() -> List[Dict[str, Any]]:
    """Fetch live ISS position (cached 15s)."""
    cached = _get_cached("satellites", 15)
    if cached is not None:
        return cached

    url = "https://api.wheretheiss.at/v1/satellites/25544"
    try:
        raw = _fetch_json(url, timeout=6)
        item = [
            {
                "id": "ISS-25544",
                "name": "ISS (ZARYA)",
                "lat": float(raw["latitude"]),
                "lon": float(raw["longitude"]),
                "altitude_km": round(float(raw.get("altitude", 0)), 1),
                "velocity_kmh": round(float(raw.get("velocity", 0)), 0),
            }
        ]
        return _set_cached("satellites", 15, item)
    except Exception:
        return []


def get_nearby_landmarks(lat: float, lon: float, radius_m: int = 10000) -> List[Dict[str, Any]]:
    """Find notable OpenStreetMap landmarks within radius_m of (lat, lon) (cached 300s)."""
    key = f"landmarks:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key, 300)
    if cached is not None:
        return cached

    query = (
        f"[out:json][timeout:6];"
        f"("
        f'node["tourism"~"attraction|monument|museum|viewpoint"](around:{radius_m},{lat:.5f},{lon:.5f});'
        f'node["historic"](around:{radius_m},{lat:.5f},{lon:.5f});'
        f");"
        f"out 8;"
    )
    url = "https://overpass-api.de/api/interpreter?" + urllib.parse.urlencode({"data": query})
    try:
        raw = _fetch_json(url, timeout=7)
        items: List[Dict[str, Any]] = []
        seen = set()
        for el in raw.get("elements") or []:
            tags = el.get("tags") or {}
            name = tags.get("name")
            if not name or name in seen:
                continue
            seen.add(name)
            items.append(
                {
                    "name": name,
                    "kind": tags.get("tourism") or tags.get("historic") or "landmark",
                    "lat": float(el["lat"]),
                    "lon": float(el["lon"]),
                }
            )
            if len(items) >= 6:
                break
        return _set_cached(key, 300, items)
    except Exception:
        return []
