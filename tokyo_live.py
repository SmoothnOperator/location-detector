"""Read-only proxy endpoints for Tokyo real-time transit (ODPT) and road traffic (JARTIC).

Kept in a standalone module so existing backend data/ML/VLM modules remain untouched.
Both endpoints degrade gracefully without API keys or when upstream feeds time out:
- GET /api/tokyo/trains  -> Uses ODPT_API_KEY from server environment (never exposed to browser).
- GET /api/tokyo/traffic -> Queries free no-key JARTIC Open Traffic 5-min GeoServer sensor counts.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter

router = APIRouter(prefix="/api/tokyo", tags=["tokyo-live"])

_CACHE_LOCK = threading.Lock()
_TRAINS_CACHE: Dict[str, Any] = {"ts": 0.0, "payload": None}
_TRAFFIC_CACHE: Dict[str, Any] = {"ts": 0.0, "payload": None}

_TRAINS_TTL_SEC = 15.0
_TRAFFIC_TTL_SEC = 300.0
_MAX_UPSTREAM_BYTES = 2 * 1024 * 1024  # 2 MB safety cap

_ALLOWED_OPERATORS = (
    "odpt.Operator:TokyoMetro",
    "odpt.Operator:JREast",
)


def _fetch_json_bounded(url: str, timeout: float = 5.0) -> Optional[Any]:
    """Fetch HTTPS JSON with strict timeout and byte cap (never raises)."""
    if not url.startswith("https://"):
        return None
    req = urllib.request.Request(url, headers={"User-Agent": "LocationDetector-TokyoLive/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # nosec B310
            if getattr(resp, "status", 200) != 200:
                return None
            raw = resp.read(_MAX_UPSTREAM_BYTES + 1)
            if len(raw) > _MAX_UPSTREAM_BYTES:
                return None
            return json.loads(raw.decode("utf-8", errors="replace"))
    except Exception:
        return None


def _short_id(val: Any) -> str:
    if not isinstance(val, str):
        return ""
    return val.split(":")[-1][:64]


def _normalize_odpt_trains(items: List[Any], max_items: int = 120) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        delay = raw.get("odpt:delay", 0)
        try:
            delay_sec = max(0, min(7200, int(delay)))
        except (TypeError, ValueError):
            delay_sec = 0
        out.append(
            {
                "lineId": _short_id(raw.get("odpt:railway") or raw.get("odpt:railline")),
                "trainNumber": str(raw.get("odpt:trainNumber", ""))[:24],
                "fromStation": _short_id(raw.get("odpt:fromStation")),
                "toStation": _short_id(raw.get("odpt:toStation")),
                "delaySec": delay_sec,
                "updatedAt": str(raw.get("dc:date", ""))[:32],
            }
        )
        if len(out) >= max_items:
            break
    return out


def get_tokyo_trains_payload() -> Dict[str, Any]:
    now = time.monotonic()
    with _CACHE_LOCK:
        if _TRAINS_CACHE["payload"] is not None and (now - _TRAINS_CACHE["ts"]) < _TRAINS_TTL_SEC:
            return _TRAINS_CACHE["payload"]

    api_key = os.getenv("ODPT_API_KEY", "").strip()
    updated_at = datetime.now(timezone.utc).isoformat()
    if len(api_key) < 8:
        payload: Dict[str, Any] = {
            "mode": "unconfigured",
            "trains": [],
            "updatedAt": updated_at,
        }
        with _CACHE_LOCK:
            _TRAINS_CACHE["ts"] = now
            _TRAINS_CACHE["payload"] = payload
        return payload

    trains: List[Dict[str, Any]] = []
    for op in _ALLOWED_OPERATORS:
        qs = urllib.parse.urlencode({"odpt:operator": op, "acl:consumerKey": api_key})
        url = f"https://api.odpt.org/api/v4/odpt:Train?{qs}"
        data = _fetch_json_bounded(url, timeout=5.0)
        if isinstance(data, list):
            trains.extend(_normalize_odpt_trains(data, max_items=60))

    payload = {
        "mode": "live-odpt" if trains else "unconfigured",
        "trains": trains[:120],
        "updatedAt": updated_at,
    }
    with _CACHE_LOCK:
        _TRAINS_CACHE["ts"] = now
        _TRAINS_CACHE["payload"] = payload
    return payload


def _compute_jartic_density(features: List[Any]) -> float:
    """Convert raw 5-min traffic counts into a smooth 0.5..1.6 simulation multiplier."""
    totals: List[float] = []
    for f in features:
        if not isinstance(f, dict):
            continue
        props = f.get("properties")
        if not isinstance(props, dict):
            continue
        for key in ("交通量合計", "traffic_volume", "total", "small_car_volume"):
            val = props.get(key)
            if isinstance(val, (int, float)) and val >= 0:
                totals.append(float(val))
                break
    if not totals:
        return 1.0
    avg = sum(totals) / len(totals)
    # Typical 5-min urban arterial sensor count ~80..220 vehicles
    return round(max(0.5, min(1.6, 0.55 + (avg / 180.0))), 2)


def get_tokyo_traffic_payload() -> Dict[str, Any]:
    now = time.monotonic()
    with _CACHE_LOCK:
        if _TRAFFIC_CACHE["payload"] is not None and (now - _TRAFFIC_CACHE["ts"]) < _TRAFFIC_TTL_SEC:
            return _TRAFFIC_CACHE["payload"]

    updated_at = datetime.now(timezone.utc).isoformat()
    # Public MLIT/JARTIC GeoServer WFS endpoint (free, no API key required)
    wfs_url = (
        "https://api.jartic-open-traffic.org/geoserver?"
        + urllib.parse.urlencode(
            {
                "service": "WFS",
                "version": "2.0.0",
                "request": "GetFeature",
                "typeNames": "t_travospublic_measure_5m",
                "outputFormat": "application/json",
                "count": "40",
                "bbox": "139.62,35.60,139.84,35.75,EPSG:4326",
            }
        )
    )
    data = _fetch_json_bounded(wfs_url, timeout=5.0)
    features = data.get("features") if isinstance(data, dict) else None
    if isinstance(features, list) and len(features) > 0:
        payload: Dict[str, Any] = {
            "mode": "live-jartic",
            "density_multiplier": _compute_jartic_density(features),
            "sample_count": len(features),
            "updatedAt": updated_at,
        }
    else:
        payload = {
            "mode": "fallback",
            "density_multiplier": 1.0,
            "sample_count": 0,
            "updatedAt": updated_at,
        }

    with _CACHE_LOCK:
        _TRAFFIC_CACHE["ts"] = now
        _TRAFFIC_CACHE["payload"] = payload
    return payload


@router.get("/trains")
def api_tokyo_trains() -> Dict[str, Any]:
    return get_tokyo_trains_payload()


@router.get("/traffic")
def api_tokyo_traffic() -> Dict[str, Any]:
    return get_tokyo_traffic_payload()
