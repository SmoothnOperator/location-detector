"""TTL-cached OSINT live layer fetchers & 2026 rate-limit-safe proxies.

Includes structured layer status telemetry (live / cached / degraded / unconfigured,
attributions, timestamps, and graceful inline notices) for:
- OpenSky Network (credit-guarded anonymous 400/day vs 4,000/day registered + bbox)
- adsb.lol open & military aircraft feed (reg, aircraft type, squawk)
- CelesTrak OMM + SGP4 orbital propagation
- USGS M4.5+ Earthquakes + OSM/Wikipedia landmarks + Panoramax street imagery
- NASA EONET + optional NASA FIRMS VIIRS hotspots + UN GDACS
- GDELT 2.0 GEO API with theme filters, deduplication & USGS Significant fallback
- TeleGeography Submarine Cables & Landing Points with local JSON snapshot cache
- RainViewer Weather Maps API (strictly past 2h frames, Universal Blue scheme 2, max zoom 7)
- NASA GIBS WMTS daily satellite reflectance configuration
- AviationWeather.gov METAR proxy backed by OurAirports SQLite ICAO table (100 req/min guard)
- Open-Meteo Live Weather & Air Quality, NOAA SWPC OVATION Aurora, PeeringDB IXPs, WRI Power Plants
"""

from __future__ import annotations

import base64
import csv
import io
import json
import math
import os
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from datasets_store import (
    query_airports_and_ports,
    query_cities,
    query_metar_airport_icaos,
    query_power_plants,
    query_world_capitals,
    sync_power_plants,
)
from geo_utils import (
    format_dms,
    get_ssl_context,
    get_timezone_info,
    haversine_km,
)

_DATA_DIR = Path(__file__).parent / "data"
_CACHE_LOCK = threading.RLock()
_CACHE: Dict[str, Dict[str, Any]] = {}
_LAYER_META: Dict[str, Dict[str, Any]] = {}


def _safe_parse_xml(raw_xml: bytes) -> ET.Element:
    """Parse XML safely via defusedxml when available, rejecting DTD/entities otherwise."""
    try:
        import defusedxml.ElementTree as defused_et  # type: ignore

        return defused_et.fromstring(raw_xml)
    except ImportError:
        head = raw_xml[:4096].upper()
        if b"<!DOCTYPE" in head or b"<!ENTITY" in head:
            raise ValueError("XML DTD/entity declarations are forbidden")
        return ET.fromstring(raw_xml)  # nosec B314 — DTD/entities rejected above

# Credit / rate-limit state for OpenSky & AviationWeather.gov
_OPENSKY_STATE: Dict[str, Any] = {
    "day": "",
    "used": 0,
    "blocked_until": 0.0,
    "token": None,
    "token_expires": 0.0,
}
_AW_HITS: List[float] = []


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _utc_day() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _get_cached_entry(key: str, *, allow_stale: bool = False) -> Optional[Dict[str, Any]]:
    now = time.time()
    with _CACHE_LOCK:
        entry = _CACHE.get(key)
        if not entry:
            return None
        if now < entry["expires_at"]:
            return {**entry, "is_stale": False}
        if allow_stale and now < entry.get("stale_until", 0.0):
            return {**entry, "is_stale": True}
        return None


def _get_cached(key: str):
    entry = _get_cached_entry(key, allow_stale=False)
    return entry["data"] if entry else None


_MAX_CACHE_ENTRIES = 512


def _set_cached(
    key: str,
    ttl_seconds: float,
    data: Any,
    *,
    stale_grace_s: float = 900.0,
) -> Any:
    now = time.time()
    with _CACHE_LOCK:
        _CACHE[key] = {
            "data": data,
            "fetched_at": _utc_now_iso(),
            "expires_at": now + ttl_seconds,
            "stale_until": now + ttl_seconds + stale_grace_s,
        }
        if len(_CACHE) > _MAX_CACHE_ENTRIES:
            expired = [
                k for k, v in _CACHE.items()
                if now >= max(v.get("expires_at", 0.0), v.get("stale_until", 0.0))
            ]
            for k in expired:
                _CACHE.pop(k, None)
            if len(_CACHE) > _MAX_CACHE_ENTRIES:
                overflow = len(_CACHE) - _MAX_CACHE_ENTRIES
                oldest = sorted(_CACHE.items(), key=lambda kv: kv[1].get("expires_at", 0.0))
                for k, _ in oldest[:overflow]:
                    _CACHE.pop(k, None)
    return data


def _fetch_bytes(
    url: str,
    timeout: int = 8,
    headers: Optional[Dict[str, str]] = None,
    data: Optional[bytes] = None,
) -> bytes:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Disallowed URL scheme: {parsed.scheme!r}")
    req_headers = {"User-Agent": "LocationDetectorHUD/2.1"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, data=data)
    with urllib.request.urlopen(req, timeout=timeout, context=get_ssl_context()) as resp:  # nosec B310
        return resp.read()


def _fetch_json(
    url: str,
    timeout: int = 8,
    headers: Optional[Dict[str, str]] = None,
    data: Optional[bytes] = None,
) -> Any:
    return json.loads(
        _fetch_bytes(url, timeout=timeout, headers=headers, data=data).decode("utf-8")
    )


def _read_disk_cache(filename: str, max_age_s: float) -> Optional[Any]:
    path = _DATA_DIR / filename
    try:
        if not path.exists():
            return None
        age = time.time() - path.stat().st_mtime
        if age > max_age_s:
            return None
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _write_disk_cache(filename: str, data: Any) -> None:
    try:
        _DATA_DIR.mkdir(parents=True, exist_ok=True)
        (_DATA_DIR / filename).write_text(json.dumps(data), encoding="utf-8")
    except Exception:
        pass


# ---------------------------------------------------------------------------
# 1. Earthquakes & Nearby Landmarks (USGS + OSM + Wikipedia + Panoramax)
# ---------------------------------------------------------------------------


def get_earthquakes() -> List[Dict[str, Any]]:
    """Fetch live USGS M4.5+ earthquakes from the past 24 hours (cached 120s)."""
    entry = _get_cached_entry("earthquakes", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "earthquakes",
            source="usgs",
            status="cached",
            attribution="USGS Earthquake Hazards Program",
            cached=True,
        )
        return entry["data"]

    url = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
    try:
        raw = _fetch_json(url, timeout=8)
        items: List[Dict[str, Any]] = []
        for feat in (raw.get("features") or [])[:80]:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) >= 2:
                items.append(
                    {
                        "id": feat.get("id"),
                        "lat": float(coords[1]),
                        "lon": float(coords[0]),
                        "depth_km": round(float(coords[2]), 1) if len(coords) >= 3 else None,
                        "mag": props.get("mag"),
                        "place": props.get("place") or "Unknown region",
                        "time_ms": props.get("time"),
                        "url": props.get("url") or "",
                    }
                )
        record_layer_meta(
            "earthquakes",
            source="usgs",
            status="live",
            attribution="USGS Earthquake Hazards Program",
            cached=False,
        )
        return _set_cached("earthquakes", 120, items)
    except Exception as exc:
        stale = _get_cached_entry("earthquakes", allow_stale=True)
        record_layer_meta(
            "earthquakes",
            source="usgs",
            status="degraded",
            attribution="USGS Earthquake Hazards Program",
            cached=bool(stale),
            notice=f"USGS feed delayed ({type(exc).__name__}); showing cached events"
            if stale
            else "USGS earthquake feed temporarily unreachable.",
        )
        return stale["data"] if stale else []


def get_nearby_landmarks(
    lat: float, lon: float, radius_m: int = 10000
) -> List[Dict[str, Any]]:
    """Find notable OpenStreetMap + Wikipedia geotagged landmarks within radius_m (cached 300s)."""
    key = f"landmarks:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key)
    if cached is not None:
        return cached

    items: List[Dict[str, Any]] = []
    seen = set()

    query = (
        f"[out:json][timeout:6];"
        f"("
        f'node["tourism"~"attraction|monument|museum|viewpoint"](around:{radius_m},{lat:.5f},{lon:.5f});'
        f'node["historic"](around:{radius_m},{lat:.5f},{lon:.5f});'
        f");"
        f"out 8;"
    )
    osm_url = "https://overpass-api.de/api/interpreter?" + urllib.parse.urlencode(
        {"data": query}
    )
    try:
        raw = _fetch_json(osm_url, timeout=6)
        for el in raw.get("elements") or []:
            tags = el.get("tags") or {}
            name = tags.get("name")
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            items.append(
                {
                    "name": name,
                    "kind": tags.get("tourism") or tags.get("historic") or "landmark",
                    "lat": float(el["lat"]),
                    "lon": float(el["lon"]),
                    "source": "osm",
                }
            )
            if len(items) >= 5:
                break
    except Exception:
        pass

    wiki_url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode(
        {
            "action": "query",
            "list": "geosearch",
            "gscoord": f"{lat:.5f}|{lon:.5f}",
            "gsradius": str(min(10000, max(500, radius_m))),
            "gslimit": "6",
            "format": "json",
        }
    )
    try:
        wraw = _fetch_json(wiki_url, timeout=5)
        for entry in (wraw.get("query") or {}).get("geosearch") or []:
            title = str(entry.get("title") or "").strip()
            if not title or title.lower() in seen:
                continue
            seen.add(title.lower())
            items.append(
                {
                    "name": title,
                    "kind": "wikipedia",
                    "lat": float(entry["lat"]),
                    "lon": float(entry["lon"]),
                    "dist_m": round(float(entry.get("dist") or 0)),
                    "url": f"https://en.wikipedia.org/?curid={entry.get('pageid')}",
                    "source": "wikipedia",
                }
            )
            if len(items) >= 8:
                break
    except Exception:
        pass

    return _set_cached(key, 300, items)


def get_street_imagery_near(
    lat: float, lon: float, radius_deg: float = 0.025
) -> List[Dict[str, Any]]:
    """Fetch nearby open street-level imagery from Panoramax STAC API (cached 300s)."""
    key = f"panoramax:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key)
    if cached is not None:
        return cached

    bbox = (
        f"{lon - radius_deg:.5f},{lat - radius_deg:.5f},"
        f"{lon + radius_deg:.5f},{lat + radius_deg:.5f}"
    )
    url = "https://api.panoramax.xyz/api/search?" + urllib.parse.urlencode(
        {"limit": "4", "bbox": bbox}
    )
    try:
        raw = _fetch_json(url, timeout=6)
        items: List[Dict[str, Any]] = []
        for feat in raw.get("features") or []:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            assets = feat.get("assets") or {}
            thumb = (assets.get("thumb") or {}).get("href") or (
                assets.get("sd") or {}
            ).get("href")
            if len(coords) < 2 or not thumb:
                continue
            items.append(
                {
                    "id": feat.get("id"),
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "thumb_url": thumb,
                    "hd_url": (assets.get("hd") or {}).get("href") or thumb,
                    "datetime": (feat.get("properties") or {}).get("datetime"),
                    "source": "panoramax",
                }
            )
        return _set_cached(key, 300, items)
    except Exception:
        return []


# ---------------------------------------------------------------------------
# 2. Live Flights (Credit-Guarded OpenSky Proxy + adsb.lol Feed)
# ---------------------------------------------------------------------------


def record_layer_meta(
    layer_name: str,
    *,
    source: str,
    status: str = "live",
    attribution: str = "",
    cached: bool = False,
    rate_limited: bool = False,
    notice: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    payload: Dict[str, Any] = {
        "source": source,
        "status": status,
        "attribution": attribution,
        "cached": cached,
        "rate_limited": rate_limited,
        "fetched_at": _utc_now_iso(),
        "notice": notice,
    }
    if extra:
        payload.update(extra)
    with _CACHE_LOCK:
        _LAYER_META[layer_name] = payload


def get_layer_meta(layer_name: str) -> Dict[str, Any]:
    with _CACHE_LOCK:
        meta = _LAYER_META.get(layer_name)
        return dict(meta) if meta else {
            "source": "live",
            "status": "live",
            "attribution": "",
            "cached": False,
            "rate_limited": False,
            "fetched_at": _utc_now_iso(),
            "notice": None,
        }


def _opensky_headers() -> Tuple[Dict[str, str], bool]:
    """Build optional OpenSky auth headers and return (headers, is_registered)."""
    client_id = os.getenv("OPENSKY_CLIENT_ID", "").strip()
    client_secret = os.getenv("OPENSKY_CLIENT_SECRET", "").strip()
    if client_id and client_secret:
        with _CACHE_LOCK:
            tok = _OPENSKY_STATE.get("token")
            exp = float(_OPENSKY_STATE.get("token_expires") or 0.0)
        if tok and time.time() < exp - 30:
            return {"Authorization": f"Bearer {tok}"}, True
        try:
            body = urllib.parse.urlencode(
                {
                    "grant_type": "client_credentials",
                    "client_id": client_id,
                    "client_secret": client_secret,
                }
            ).encode("utf-8")
            raw = _fetch_json(
                "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token",
                timeout=8,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                data=body,
            )
            access_token = raw.get("access_token")
            expires_in = float(raw.get("expires_in") or 1200)
            if access_token:
                with _CACHE_LOCK:
                    _OPENSKY_STATE["token"] = access_token
                    _OPENSKY_STATE["token_expires"] = time.time() + expires_in
                return {"Authorization": f"Bearer {access_token}"}, True
        except Exception:
            pass

    user = os.getenv("OPENSKY_USERNAME", "").strip()
    pwd = os.getenv("OPENSKY_PASSWORD", "").strip()
    if user and pwd:
        b64 = base64.b64encode(f"{user}:{pwd}".encode("utf-8")).decode("ascii")
        return {"Authorization": f"Basic {b64}"}, True

    return {}, False


def get_mil_flights(
    limit: int = 120,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    dist_nm: int = 250,
) -> List[Dict[str, Any]]:
    """Fetch open ADS-B aircraft from adsb.lol (/v2/mil or radial /v2/lat/lon/dist, cached 60s)."""
    is_radial = lat is not None and lon is not None
    cache_key = (
        f"mil_flights:{lat:.1f}:{lon:.1f}:{dist_nm}"
        if is_radial
        else "mil_flights"
    )
    entry = _get_cached_entry(cache_key, allow_stale=False)
    if entry is not None:
        if not is_radial:
            record_layer_meta(
                "mil_flights",
                source="adsb.lol",
                status="cached",
                attribution="adsb.lol Open ADS-B (/v2/mil)",
                cached=True,
            )
        return entry["data"]

    if is_radial:
        url = f"https://api.adsb.lol/v2/lat/{lat:.4f}/lon/{lon:.4f}/dist/{max(25, min(250, int(dist_nm)))}"
    else:
        url = "https://api.adsb.lol/v2/mil"

    try:
        raw = _fetch_json(url, timeout=8)
        items: List[Dict[str, Any]] = []
        for ac in raw.get("ac") or []:
            if "lat" not in ac or "lon" not in ac:
                continue
            alt_ft = ac.get("alt_baro")
            if isinstance(alt_ft, str):
                alt_ft = 0
            alt_m = round(float(alt_ft or 0) * 0.3048)
            items.append(
                {
                    "id": ac.get("hex"),
                    "callsign": str(
                        ac.get("flight") or ac.get("r") or ac.get("hex") or "ADS-B"
                    ).strip(),
                    "reg": str(ac.get("r") or "").strip(),
                    "aircraft_type": str(ac.get("t") or "").strip(),
                    "desc": str(ac.get("desc") or "").strip(),
                    "lat": float(ac["lat"]),
                    "lon": float(ac["lon"]),
                    "altitude_m": alt_m,
                    "velocity_ms": round(float(ac.get("gs") or 0) * 0.514444, 1),
                    "heading_deg": round(float(ac.get("track") or 0), 1),
                    "squawk": str(ac.get("squawk") or "").strip(),
                    "source": "adsb.lol",
                }
            )
            if len(items) >= limit:
                break
        if not is_radial:
            record_layer_meta(
                "mil_flights",
                source="adsb.lol",
                status="live",
                attribution="adsb.lol Open ADS-B (/v2/mil)",
                cached=False,
            )
        return _set_cached(cache_key, 60, items)
    except Exception as exc:
        stale = _get_cached_entry(cache_key, allow_stale=True)
        if not is_radial:
            record_layer_meta(
                "mil_flights",
                source="adsb.lol",
                status="degraded",
                attribution="adsb.lol Open ADS-B",
                cached=bool(stale),
                notice=f"adsb.lol rate/network issue ({type(exc).__name__}); using cached feed"
                if stale
                else "adsb.lol feed temporarily unavailable.",
            )
        return stale["data"] if stale else []


def get_flights(
    limit: int = 160,
    bbox: Optional[Tuple[float, float, float, float]] = None,
) -> List[Dict[str, Any]]:
    """Server-proxied OpenSky flight states respecting credit limits (400/day anon, 4000/day reg).

    Automatically filters by bounding box when provided and degrades gracefully
    to stale cache or adsb.lol open aircraft data if credits run low or HTTP 429 occurs.
    """
    bbox_key = (
        f"flights:{bbox[0]:.1f}:{bbox[1]:.1f}:{bbox[2]:.1f}:{bbox[3]:.1f}"
        if bbox
        else "flights"
    )
    entry = _get_cached_entry(bbox_key, allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "flights",
            source="opensky-proxy",
            status="cached",
            attribution="OpenSky Network (server-proxied) + adsb.lol",
            cached=True,
        )
        return entry["data"]

    headers, is_registered = _opensky_headers()
    daily_cap = 3600 if is_registered else 360  # Conservative buffer below 4000 / 400
    cache_ttl = 90 if is_registered else 420  # Conserves anonymous daily budget
    # Unbounded global OpenSky fetches cost 4 credits per call if large bbox/world;
    # bounding-box smaller queries cost 1 credit.
    cost_credits = 1 if bbox else 4

    now = time.time()
    today = _utc_day()
    with _CACHE_LOCK:
        if _OPENSKY_STATE["day"] != today:
            _OPENSKY_STATE["day"] = today
            _OPENSKY_STATE["used"] = 0
            _OPENSKY_STATE["blocked_until"] = 0.0
        blocked = now < float(_OPENSKY_STATE["blocked_until"])
        budget_ok = (_OPENSKY_STATE["used"] + cost_credits) <= daily_cap

    if not blocked and budget_ok:
        params: Dict[str, str] = {}
        if bbox:
            lamin, lomin, lamax, lomax = bbox
            params = {
                "lamin": f"{max(-85.0, lamin):.3f}",
                "lomin": f"{max(-180.0, lomin):.3f}",
                "lamax": f"{min(85.0, lamax):.3f}",
                "lomax": f"{min(180.0, lomax):.3f}",
            }
        url = "https://opensky-network.org/api/states/all" + (
            f"?{urllib.parse.urlencode(params)}" if params else ""
        )
        try:
            with _CACHE_LOCK:
                _OPENSKY_STATE["used"] += cost_credits
            raw = _fetch_json(url, timeout=10, headers=headers)
            states = raw.get("states") or []
            valid = [
                s for s in states if len(s) >= 8 and s[5] is not None and s[6] is not None
            ]
            step = max(1, len(valid) // max(1, limit))
            items: List[Dict[str, Any]] = []
            for s in valid[::step][:limit]:
                items.append(
                    {
                        "id": s[0],
                        "callsign": (s[1] or s[0] or "FLIGHT").strip(),
                        "country": s[2] or "",
                        "lon": float(s[5]),
                        "lat": float(s[6]),
                        "altitude_m": round(float(s[7] or 0)),
                        "velocity_ms": round(float(s[9] or 0), 1)
                        if len(s) > 9 and s[9] is not None
                        else 0.0,
                        "heading_deg": round(float(s[10] or 0), 1)
                        if len(s) > 10 and s[10] is not None
                        else 0.0,
                        "source": "opensky",
                    }
                )
            if items:
                record_layer_meta(
                    "flights",
                    source="opensky-proxy",
                    status="live",
                    attribution="OpenSky Network (server-proxied)",
                    cached=False,
                    extra={
                        "opensky_registered": is_registered,
                        "credits_used_today": _OPENSKY_STATE["used"],
                        "daily_cap": daily_cap,
                    },
                )
                return _set_cached(bbox_key, cache_ttl, items, stale_grace_s=1800)
        except Exception as exc:
            err_msg = str(exc)
            if "429" in err_msg:
                with _CACHE_LOCK:
                    _OPENSKY_STATE["blocked_until"] = now + 900
            stale = _get_cached_entry(bbox_key, allow_stale=True)
            if stale:
                record_layer_meta(
                    "flights",
                    source="opensky-cache",
                    status="degraded",
                    attribution="OpenSky Network (cached fallback)",
                    cached=True,
                    rate_limited="429" in err_msg,
                    notice="OpenSky rate-limited or busy; serving cached traffic",
                )
                return stale["data"]

    # Budget exhausted, blocked, or offline -> fall back gracefully to open adsb.lol
    if bbox:
        clat = (bbox[0] + bbox[2]) / 2.0
        clon = (bbox[1] + bbox[3]) / 2.0
        fallback = get_mil_flights(limit=limit, lat=clat, lon=clon, dist_nm=250)
    else:
        fallback = get_mil_flights(limit=limit)

    reason = (
        "OpenSky daily anonymous credit budget reached (set OPENSKY_CLIENT_ID/SECRET for 4,000/day)"
        if not budget_ok or blocked
        else "OpenSky temporarily unavailable"
    )
    record_layer_meta(
        "flights",
        source="adsb.lol-fallback",
        status="degraded",
        attribution="adsb.lol Open ADS-B (OpenSky fallback)",
        cached=False,
        rate_limited=blocked or not budget_ok,
        notice=f"{reason}; showing adsb.lol open aircraft",
    )
    return _set_cached(bbox_key, 120, fallback, stale_grace_s=600) if fallback else []


# ---------------------------------------------------------------------------
# 3. Wildfires, Storms & Natural Hazards (NASA EONET + FIRMS + UN GDACS)
# ---------------------------------------------------------------------------


def _fetch_gdacs_alerts(limit: int = 20) -> List[Dict[str, Any]]:
    """Parse UN/EC GDACS RSS alerts with GeoRSS coordinates."""
    try:
        xml_bytes = _fetch_bytes("https://www.gdacs.org/xml/rss.xml", timeout=8)
        root = _safe_parse_xml(xml_bytes)
        ns = {
            "georss": "http://www.georss.org/georss",
            "gdacs": "http://www.gdacs.org",
        }
        items: List[Dict[str, Any]] = []
        for node in root.findall(".//item")[:limit]:
            pt = (node.findtext("georss:point", default="", namespaces=ns) or "").strip()
            parts = pt.split()
            if len(parts) < 2:
                continue
            try:
                lat, lon = float(parts[0]), float(parts[1])
            except ValueError:
                continue
            ev_type = (node.findtext("gdacs:eventtype", default="", namespaces=ns) or "").strip()
            alert = (node.findtext("gdacs:alertlevel", default="", namespaces=ns) or "").strip()
            items.append(
                {
                    "id": node.findtext("guid") or f"gdacs-{len(items)}",
                    "title": (node.findtext("title") or "GDACS Alert").strip(),
                    "category": f"GDACS {ev_type} ({alert})" if ev_type else "GDACS Alert",
                    "lat": lat,
                    "lon": lon,
                    "date": (node.findtext("pubDate") or "").strip(),
                    "source": "gdacs",
                }
            )
        return items
    except Exception:
        return []


def _fetch_firms_hotspots(limit: int = 40) -> List[Dict[str, Any]]:
    """Fetch NASA FIRMS VIIRS active fire hotspots when FIRMS_MAP_KEY env var is set."""
    key = os.getenv("FIRMS_MAP_KEY", "").strip()
    if not key:
        return []
    url = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{urllib.parse.quote(key)}/VIIRS_SNPP_NRT/world/1"
    try:
        raw_text = _fetch_bytes(url, timeout=12).decode("utf-8", errors="ignore")
        items: List[Dict[str, Any]] = []
        for row in csv.DictReader(io.StringIO(raw_text)):
            try:
                lat = float(row["latitude"])
                lon = float(row["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            conf = (row.get("confidence") or "").strip().lower()
            if conf == "l":
                continue
            items.append(
                {
                    "id": f"firms-{lat:.3f}-{lon:.3f}",
                    "title": f"VIIRS Thermal Hotspot (FRP {row.get('frp', '?')} MW)",
                    "category": "Wildfires (FIRMS)",
                    "lat": lat,
                    "lon": lon,
                    "date": f"{row.get('acq_date', '')} {row.get('acq_time', '')}".strip(),
                    "source": "nasa-firms",
                }
            )
            if len(items) >= limit:
                break
        return items
    except Exception:
        return []


def get_eonet_events(limit: int = 85) -> List[Dict[str, Any]]:
    """Fetch active natural events from NASA EONET + GDACS (+ optional NASA FIRMS) (cached 300s)."""
    entry = _get_cached_entry("wildfires", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "wildfires",
            source="nasa-eonet",
            status="cached",
            attribution="NASA EONET + UN GDACS",
            cached=True,
        )
        return entry["data"]

    items: List[Dict[str, Any]] = []
    url = f"https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit={limit}"
    try:
        raw = _fetch_json(url, timeout=10)
        for ev in raw.get("events") or []:
            geoms = ev.get("geometry") or []
            if not geoms:
                continue
            latest = geoms[-1]
            coords = latest.get("coordinates") or []
            if latest.get("type") != "Point" or len(coords) < 2:
                continue
            cats = ev.get("categories") or []
            cat = cats[0].get("title") if cats else "Event"
            items.append(
                {
                    "id": ev.get("id"),
                    "title": ev.get("title") or "Natural event",
                    "category": cat,
                    "lon": float(coords[0]),
                    "lat": float(coords[1]),
                    "date": latest.get("date") or "",
                    "source": "nasa-eonet",
                }
            )
    except Exception:
        pass

    items.extend(_fetch_firms_hotspots(limit=30))
    if len(items) < limit:
        items.extend(_fetch_gdacs_alerts(limit=max(10, limit - len(items))))

    if items:
        record_layer_meta(
            "wildfires",
            source="nasa-eonet",
            status="live",
            attribution="NASA EONET + UN GDACS",
            cached=False,
        )
        return _set_cached("wildfires", 300, items[:limit])

    stale = _get_cached_entry("wildfires", allow_stale=True)
    record_layer_meta(
        "wildfires",
        source="nasa-eonet",
        status="degraded",
        attribution="NASA EONET + UN GDACS",
        cached=bool(stale),
        notice="NASA EONET temporarily unreachable" if not stale else "Showing cached hazard events",
    )
    return stale["data"] if stale else []


# ---------------------------------------------------------------------------
# 4. Live Global News/Event Spikes (GDELT 2.0 GEO API + Filtering & Dedupe)
# ---------------------------------------------------------------------------

_GDELT_THEMES: Dict[str, str] = {
    "all": "earthquake OR flood OR storm OR wildfire OR protest OR aviation OR outage",
    "protest": "protest OR demonstration OR strike OR unrest",
    "conflict": "conflict OR airstrike OR shelling OR ceasefire OR military",
    "disaster": "earthquake OR flood OR hurricane OR cyclone OR wildfire OR tsunami",
    "aviation": "airport OR airspace OR flight diversion OR aviation OR runway",
}


def _dedupe_gdelt_items(items: List[Dict[str, Any]], cell_deg: float = 0.45) -> List[Dict[str, Any]]:
    """Collapse nearby/duplicate GDELT clusters (~45km grid + normalized name) keeping highest mention count."""
    buckets: Dict[Tuple[int, int, str], Dict[str, Any]] = {}
    for it in sorted(items, key=lambda x: int(x.get("count") or 1), reverse=True):
        norm = re.sub(r"[^a-z0-9]+", " ", str(it.get("name") or "").lower()).strip()[:32]
        gx = round(float(it["lat"]) / cell_deg)
        gy = round(float(it["lon"]) / cell_deg)
        key = (gx, gy, norm)
        if key not in buckets:
            buckets[key] = it
    return list(buckets.values())


def get_gdelt_incidents(
    limit: int = 60,
    theme: str = "all",
    query: Optional[str] = None,
    min_count: int = 1,
) -> List[Dict[str, Any]]:
    """Fetch & deduplicate georeferenced event spikes from GDELT Geo 2.0 with USGS fallback (cached 180s)."""
    clean_theme = (theme or "all").lower().strip()
    q_expr = (query or "").strip() or _GDELT_THEMES.get(clean_theme, _GDELT_THEMES["all"])
    safe_min = max(1, int(min_count or 1))
    cache_key = f"news:{clean_theme}:{q_expr[:36]}:{safe_min}"

    entry = _get_cached_entry(cache_key, allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "news",
            source="gdelt-2.0",
            status="cached",
            attribution="GDELT Project 2.0 GEO API",
            cached=True,
        )
        return entry["data"][:limit]

    url = "https://api.gdeltproject.org/api/v2/geo/geo?" + urllib.parse.urlencode(
        {
            "query": q_expr,
            "mode": "PointData",
            "format": "GeoJSON",
            "timespan": "24h",
        }
    )
    try:
        raw = _fetch_json(url, timeout=6)
        raw_items: List[Dict[str, Any]] = []
        for feat in raw.get("features") or []:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue
            cnt = int(props.get("count") or 1)
            if cnt < safe_min:
                continue
            raw_items.append(
                {
                    "name": props.get("name") or "Global incident",
                    "count": cnt,
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "theme": clean_theme,
                    "html": props.get("html") or "",
                    "source": "gdelt-2.0",
                }
            )
        deduped = _dedupe_gdelt_items(raw_items)[:limit]
        if deduped:
            record_layer_meta(
                "news",
                source="gdelt-2.0",
                status="live",
                attribution="GDELT Project 2.0 GEO API",
                cached=False,
            )
            return _set_cached(cache_key, 180, deduped)
    except Exception:
        pass

    try:
        raw = _fetch_json(
            "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson",
            timeout=6,
        )
        items = []
        for feat in (raw.get("features") or [])[:limit]:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue
            items.append(
                {
                    "name": props.get("title") or props.get("place") or "Significant event",
                    "count": int(props.get("felt") or 1),
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "theme": "disaster",
                    "source": "usgs-significant",
                }
            )
        record_layer_meta(
            "news",
            source="usgs-significant",
            status="degraded",
            attribution="USGS Significant Events (GDELT 2.0 fallback)",
            cached=False,
            notice="GDELT 2.0 GEO API timed out/unreachable; showing USGS Significant Events",
        )
        return _set_cached(cache_key, 180, items)
    except Exception:
        record_layer_meta(
            "news",
            source="gdelt-2.0",
            status="degraded",
            attribution="GDELT Project 2.0 GEO API",
            notice="GDELT 2.0 GEO feed temporarily unreachable.",
        )
        return []


# ---------------------------------------------------------------------------
# 5. Satellites (Live ISS + CelesTrak OMM JSON + SGP4 Propagation)
# ---------------------------------------------------------------------------

_ORBITAL_CATALOG = [
    {"id": "CSS-48274", "name": "TIANGONG", "period_min": 91.5, "inclination": 41.5, "phase": 1.1, "alt_km": 390},
    {"id": "HST-20580", "name": "HUBBLE", "period_min": 95.4, "inclination": 28.5, "phase": 2.4, "alt_km": 535},
    {"id": "NOAA20-43013", "name": "NOAA-20", "period_min": 101.4, "inclination": 98.7, "phase": 0.6, "alt_km": 824},
    {"id": "GPS-39741", "name": "GPS-IIF-6", "period_min": 718.0, "inclination": 55.0, "phase": 3.8, "alt_km": 20200},
    {"id": "STARLINK-1", "name": "STARLINK-A", "period_min": 95.2, "inclination": 53.2, "phase": 4.7, "alt_km": 550},
    {"id": "STARLINK-2", "name": "STARLINK-B", "period_min": 95.2, "inclination": 53.2, "phase": 1.9, "alt_km": 550},
]


def _approx_orbit(sat: Dict[str, Any], now_ts: float) -> Dict[str, Any]:
    omega = 2.0 * math.pi / (sat["period_min"] * 60.0)
    theta = omega * now_ts + sat["phase"]
    inc = math.radians(sat["inclination"])
    lat = math.degrees(math.asin(max(-1.0, min(1.0, math.sin(inc) * math.sin(theta)))))
    earth_rot = (now_ts / 86400.0) * 360.0
    lon_raw = math.degrees(math.atan2(math.cos(inc) * math.sin(theta), math.cos(theta))) - earth_rot
    lon = ((lon_raw + 180.0) % 360.0) - 180.0
    return {
        "id": sat["id"],
        "name": sat["name"],
        "lat": round(lat, 3),
        "lon": round(lon, 3),
        "altitude_km": sat["alt_km"],
        "source": "propagated",
    }


def _teme_to_geodetic(r_km: Tuple[float, float, float], jd: float, fr: float) -> Tuple[float, float, float]:
    """Convert TEME ECI position (km) at UTC Julian Date to WGS84 (lat, lon, alt_km)."""
    x, y, z = r_km
    d = (jd + fr) - 2451545.0
    gmst = math.radians((280.46061837 + 360.98564736629 * d) % 360.0)
    cos_g, sin_g = math.cos(gmst), math.sin(gmst)
    x_ecef = x * cos_g + y * sin_g
    y_ecef = -x * sin_g + y * cos_g
    z_ecef = z

    a = 6378.137
    e2 = 0.00669437999014
    r_xy = math.hypot(x_ecef, y_ecef)
    lon = math.degrees(math.atan2(y_ecef, x_ecef))
    lat = math.atan2(z_ecef, r_xy)
    for _ in range(4):
        sin_lat = math.sin(lat)
        nu = a / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
        lat = math.atan2(z_ecef + e2 * nu * sin_lat, r_xy)
    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    nu = a / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
    alt = (r_xy / cos_lat - nu) if abs(cos_lat) > 1e-6 else (abs(z_ecef) - a * math.sqrt(1.0 - e2))
    return round(math.degrees(lat), 4), round(lon, 4), round(alt, 1)


def _fetch_celestrak_omm() -> List[Dict[str, Any]]:
    cached = _get_cached("celestrak_omm")
    if cached is not None:
        return cached

    records: List[Dict[str, Any]] = []
    specs = [("stations", 12), ("weather", 10), ("gps-ops", 10), ("starlink", 12)]
    for grp, take in specs:
        url = f"https://celestrak.org/NORAD/elements/gp.php?GROUP={grp}&FORMAT=json"
        try:
            data = _fetch_json(url, timeout=8)
            if isinstance(data, list):
                for rec in data[:take]:
                    rec["_group"] = grp
                    records.append(rec)
        except Exception:
            continue
    if records:
        return _set_cached("celestrak_omm", 3600, records)
    return []


def _propagate_omm_records(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    from sgp4.api import Satrec, WGS72, jday

    now = datetime.now(timezone.utc)
    jd_now, fr_now = jday(
        now.year,
        now.month,
        now.day,
        now.hour,
        now.minute,
        now.second + now.microsecond / 1e6,
    )
    items: List[Dict[str, Any]] = []
    seen = set()
    for rec in records:
        try:
            norad = int(rec["NORAD_CAT_ID"])
            if norad in seen:
                continue
            epoch_dt = datetime.fromisoformat(str(rec["EPOCH"]).replace("Z", "+00:00"))
            jd_ep, fr_ep = jday(
                epoch_dt.year,
                epoch_dt.month,
                epoch_dt.day,
                epoch_dt.hour,
                epoch_dt.minute,
                epoch_dt.second + epoch_dt.microsecond / 1e6,
            )
            sat = Satrec()
            sat.sgp4init(
                WGS72,
                "i",
                norad,
                (jd_ep + fr_ep) - 2433281.5,
                float(rec["BSTAR"]),
                float(rec["MEAN_MOTION_DOT"]),
                float(rec.get("MEAN_MOTION_DDOT", 0.0)),
                float(rec["ECCENTRICITY"]),
                math.radians(float(rec["ARG_OF_PERICENTER"])),
                math.radians(float(rec["INCLINATION"])),
                math.radians(float(rec["MEAN_ANOMALY"])),
                float(rec["MEAN_MOTION"]) * 2.0 * math.pi / 1440.0,
                math.radians(float(rec["RA_OF_ASC_NODE"])),
            )
            err, pos, vel = sat.sgp4(jd_now, fr_now)
            if err != 0:
                continue
            lat, lon, alt_km = _teme_to_geodetic(pos, jd_now, fr_now)
            speed_kmh = round(math.sqrt(vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2) * 3600.0)
            seen.add(norad)
            items.append(
                {
                    "id": f"NORAD-{norad}",
                    "name": str(rec.get("OBJECT_NAME") or f"SAT-{norad}").strip(),
                    "group": rec.get("_group") or "active",
                    "lat": lat,
                    "lon": lon,
                    "altitude_km": alt_km,
                    "velocity_kmh": speed_kmh,
                    "inclination_deg": round(float(rec["INCLINATION"]), 2),
                    "mean_motion": round(float(rec["MEAN_MOTION"]), 4),
                    "source": "celestrak-sgp4",
                }
            )
        except Exception:
            continue
    return items


def get_satellites() -> List[Dict[str, Any]]:
    """Fetch live ISS + CelesTrak SGP4 propagated constellation (cached 15s)."""
    entry = _get_cached_entry("satellites", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "satellites",
            source="celestrak-sgp4",
            status="cached",
            attribution="WhereTheISS + CelesTrak GP OMM (SGP4)",
            cached=True,
        )
        return entry["data"]

    items: List[Dict[str, Any]] = []
    has_iss = False
    try:
        raw = _fetch_json("https://api.wheretheiss.at/v1/satellites/25544", timeout=5)
        items.append(
            {
                "id": "ISS-25544",
                "name": "ISS (ZARYA)",
                "group": "stations",
                "lat": round(float(raw["latitude"]), 4),
                "lon": round(float(raw["longitude"]), 4),
                "altitude_km": round(float(raw.get("altitude", 408)), 1),
                "velocity_kmh": round(float(raw.get("velocity", 27600)), 0),
                "source": "live-iss",
            }
        )
        has_iss = True
    except Exception:
        pass

    try:
        records = _fetch_celestrak_omm()
        if records:
            propagated = _propagate_omm_records(records)
            for sat in propagated:
                if has_iss and sat["id"] == "NORAD-25544":
                    continue
                items.append(sat)
    except Exception:
        pass

    used_fallback = len(items) <= (1 if has_iss else 0)
    if used_fallback:
        now_ts = time.time()
        for sat in _ORBITAL_CATALOG:
            items.append(_approx_orbit(sat, now_ts))

    record_layer_meta(
        "satellites",
        source="celestrak-sgp4" if not used_fallback else "orbital-catalog",
        status="live" if not used_fallback else "degraded",
        attribution="WhereTheISS + CelesTrak GP OMM (SGP4)",
        cached=False,
        notice="CelesTrak unreachable; propagating built-in orbital catalog" if used_fallback else None,
    )
    return _set_cached("satellites", 15, items)


def get_iss_position() -> List[Dict[str, Any]]:
    return get_satellites()


# ---------------------------------------------------------------------------
# 6. Submarine Fiber Cables & Landing Points (TeleGeography + Local Cache)
# ---------------------------------------------------------------------------


def get_submarine_cables(max_cables: int = 85) -> List[Dict[str, Any]]:
    """Fetch major submarine fiber cable routes from TeleGeography (cached 3600s + disk)."""
    entry = _get_cached_entry("cables", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "cables",
            source="telegeography",
            status="cached",
            attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
            cached=True,
        )
        return entry["data"]

    url = "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json"
    try:
        raw = _fetch_json(url, timeout=12)
        items: List[Dict[str, Any]] = []
        for feat in raw.get("features") or []:
            geom = feat.get("geometry") or {}
            props = feat.get("properties") or {}
            if geom.get("type") != "MultiLineString":
                continue
            lines = geom.get("coordinates") or []
            if not lines:
                continue
            longest = max(lines, key=len)
            if len(longest) < 4:
                continue
            step = max(1, len(longest) // 24)
            coords = [[float(pt[1]), float(pt[0])] for pt in longest[::step]]
            last = longest[-1]
            if coords[-1] != [float(last[1]), float(last[0])]:
                coords.append([float(last[1]), float(last[0])])
            items.append(
                {
                    "id": props.get("id") or props.get("name"),
                    "name": props.get("name") or "Submarine Cable",
                    "color": props.get("color") or "#38bdf8",
                    "coords": coords,
                }
            )
            if len(items) >= max_cables:
                break
        if items:
            _write_disk_cache("cache_cables.json", items)
            record_layer_meta(
                "cables",
                source="telegeography",
                status="live",
                attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
                cached=False,
            )
            return _set_cached("cables", 3600, items)
    except Exception:
        pass

    disk = _read_disk_cache("cache_cables.json", 30 * 86400)
    if disk:
        record_layer_meta(
            "cables",
            source="telegeography-disk",
            status="cached",
            attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
            cached=True,
            notice="Serving locally cached TeleGeography submarine cables",
        )
        return _set_cached("cables", 1800, disk)

    record_layer_meta(
        "cables",
        source="telegeography",
        status="degraded",
        attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
        notice="TeleGeography cable GeoJSON temporarily unreachable.",
    )
    return []


def get_cable_landing_points(limit: int = 500) -> List[Dict[str, Any]]:
    """Fetch submarine cable landing stations from TeleGeography (cached 3600s + disk)."""
    entry = _get_cached_entry("landing_points", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "landing_points",
            source="telegeography",
            status="cached",
            attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
            cached=True,
        )
        return entry["data"]

    url = "https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json"
    try:
        raw = _fetch_json(url, timeout=12)
        items: List[Dict[str, Any]] = []
        for feat in raw.get("features") or []:
            geom = feat.get("geometry") or {}
            props = feat.get("properties") or {}
            coords = geom.get("coordinates") or []
            if geom.get("type") != "Point" or len(coords) < 2 or props.get("is_tbd"):
                continue
            items.append(
                {
                    "id": props.get("id"),
                    "name": props.get("name") or "Landing Point",
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "source": "telegeography",
                }
            )
            if len(items) >= limit:
                break
        if items:
            _write_disk_cache("cache_landing_points.json", items)
            record_layer_meta(
                "landing_points",
                source="telegeography",
                status="live",
                attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
                cached=False,
            )
            return _set_cached("landing_points", 3600, items)
    except Exception:
        pass

    disk = _read_disk_cache("cache_landing_points.json", 30 * 86400)
    if disk:
        record_layer_meta(
            "landing_points",
            source="telegeography-disk",
            status="cached",
            attribution="TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
            cached=True,
        )
        return _set_cached("landing_points", 1800, disk)

    return []


# ---------------------------------------------------------------------------
# 7. RainViewer Weather Maps (Past 2h, Scheme 2, Max Zoom 7) & NASA GIBS WMTS
# ---------------------------------------------------------------------------


def get_rainviewer_frames() -> Dict[str, Any]:
    """Server-proxied RainViewer API strictly returning past ~2h 10-min frames (no nowcast/IR).

    Enforces Universal Blue color scheme (2), max zoom 7, and 120s cache well below
    the 100 req/min RainViewer API ceiling.
    """
    cached = _get_cached_entry("rainviewer_frames", allow_stale=False)
    if cached is not None:
        return {**cached["data"], "cached": True}

    url = "https://api.rainviewer.com/public/weather-maps.json"
    try:
        raw = _fetch_json(url, timeout=8)
        host = str(raw.get("host") or "https://tilecache.rainviewer.com").rstrip("/")
        past = (raw.get("radar") or {}).get("past") or []
        frames = [
            {
                "time": int(f["time"]),
                "path": str(f["path"]),
                "host": host,
                "kind": "past",
            }
            for f in past[-12:]
            if isinstance(f, dict) and f.get("path") and f.get("time")
        ]
        payload = {
            "host": host,
            "frames": frames,
            "color_scheme": 2,  # Universal Blue
            "smooth": 1,
            "snow": 1,
            "max_zoom": 7,
            "attribution": "RainViewer Weather Maps API (Personal / Educational)",
            "fetched_at": _utc_now_iso(),
            "cached": False,
        }
        return _set_cached("rainviewer_frames", 120, payload, stale_grace_s=600)
    except Exception:
        stale = _get_cached_entry("rainviewer_frames", allow_stale=True)
        if stale:
            return {
                **stale["data"],
                "cached": True,
                "notice": "RainViewer API busy; serving cached radar timestamps",
            }
        return {
            "host": "https://tilecache.rainviewer.com",
            "frames": [],
            "color_scheme": 2,
            "max_zoom": 7,
            "attribution": "RainViewer Weather Maps API (Personal / Educational)",
            "fetched_at": _utc_now_iso(),
            "cached": False,
            "notice": "RainViewer radar frames temporarily unreachable.",
        }


def get_gibs_catalog() -> Dict[str, Any]:
    """Return NASA GIBS WMTS EPSG:3857 daily satellite reflectance layer descriptors."""
    return {
        "attribution": "NASA EOSDIS GIBS / Worldview",
        "max_zoom": 9,
        "layers": [
            {
                "id": "MODIS_Terra_CorrectedReflectance_TrueColor",
                "name": "MODIS Terra True Color (Daily)",
                "format": "jpg",
                "tile_matrix_set": "GoogleMapsCompatible_Level9",
                "template_latest": "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg",
                "template_dated": "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg",
            },
            {
                "id": "VIIRS_SNPP_CorrectedReflectance_TrueColor",
                "name": "VIIRS Suomi-NPP True Color (Daily)",
                "format": "jpg",
                "tile_matrix_set": "GoogleMapsCompatible_Level9",
                "template_latest": "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg",
                "template_dated": "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg",
            },
        ],
    }


# ---------------------------------------------------------------------------
# 8. Airports & Server-Proxied METAR Weather (OurAirports + AviationWeather.gov)
# ---------------------------------------------------------------------------

_CURATED_METAR_ICAOS = [
    "VIDP", "VABB", "VOBL", "OMDB", "WSSS", "EGLL", "LFPG", "EDDF",
    "EHAM", "LTFM", "RJTT", "RKSI", "VHHH", "ZBAA", "VTBS", "KJFK",
    "KATL", "KORD", "KLAX", "SBGR", "FAOR", "HECA", "YSSY", "CYYZ",
]


def _compute_flt_cat(visib: Any, clouds: Any) -> str:
    try:
        vis = float(str(visib).replace("+", ""))
    except Exception:
        vis = 10.0
    ceil = 99999
    if isinstance(clouds, list):
        for c in clouds:
            cov = str((c or {}).get("cover") or "").upper()
            base = (c or {}).get("base")
            if cov in ("BKN", "OVC", "VV") and isinstance(base, (int, float)):
                ceil = min(ceil, int(base))
    if ceil < 500 or vis < 1.0:
        return "LIFR"
    if ceil < 1000 or vis < 3.0:
        return "IFR"
    if ceil <= 3000 or vis <= 5.0:
        return "MVFR"
    return "VFR"


def get_metar_reports(
    ids: Optional[List[str]] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    limit: int = 24,
) -> List[Dict[str, Any]]:
    """Fetch live airport METAR weather via AviationWeather.gov proxy (100 req/min guard, 180s cache)."""
    clean_ids: List[str] = []
    if ids:
        clean_ids = [
            re.sub(r"[^A-Z0-9]", "", str(x).upper())
            for x in ids
            if re.match(r"^[A-Z0-9]{4}$", str(x).upper().strip())
        ][:40]

    airport_lookup: Dict[str, Dict[str, Any]] = {}
    if not clean_ids:
        try:
            db_airports = query_metar_airport_icaos(lat=lat, lon=lon, limit=max(12, min(32, limit)))
            for a in db_airports:
                airport_lookup[a["icao"]] = a
                clean_ids.append(a["icao"])
        except Exception:
            pass
    if not clean_ids:
        clean_ids = _CURATED_METAR_ICAOS[: max(12, min(24, limit))]

    cache_key = "metar:" + ",".join(clean_ids[:16])
    entry = _get_cached_entry(cache_key, allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "metar",
            source="aviationweather.gov",
            status="cached",
            attribution="OurAirports (Public Domain) + AviationWeather.gov METAR",
            cached=True,
        )
        return entry["data"]

    now = time.time()
    with _CACHE_LOCK:
        _AW_HITS[:] = [t for t in _AW_HITS if now - t < 60.0]
        under_cap = len(_AW_HITS) < 55  # Strictly well below 100 req/min cap
        if under_cap:
            _AW_HITS.append(now)

    if not under_cap:
        stale = _get_cached_entry(cache_key, allow_stale=True)
        record_layer_meta(
            "metar",
            source="aviationweather.gov",
            status="degraded",
            attribution="OurAirports + AviationWeather.gov METAR",
            cached=bool(stale),
            rate_limited=True,
            notice="AviationWeather.gov 100 req/min protection active; serving cached METARs",
        )
        return stale["data"] if stale else []

    url = "https://aviationweather.gov/api/data/metar?" + urllib.parse.urlencode(
        {"ids": ",".join(clean_ids), "format": "json"}
    )
    try:
        raw = _fetch_json(url, timeout=8)
        items: List[Dict[str, Any]] = []
        if isinstance(raw, list):
            for m in raw:
                icao = str(m.get("icaoId") or "").upper()
                mlat = m.get("lat")
                mlon = m.get("lon")
                meta = airport_lookup.get(icao) or {}
                if mlat is None:
                    mlat = meta.get("lat")
                if mlon is None:
                    mlon = meta.get("lon")
                if mlat is None or mlon is None:
                    continue
                flt_cat = m.get("fltCat") or _compute_flt_cat(m.get("visib"), m.get("clouds"))
                items.append(
                    {
                        "id": icao,
                        "icao": icao,
                        "iata": meta.get("iata") or "",
                        "name": m.get("name") or meta.get("name") or icao,
                        "lat": float(mlat),
                        "lon": float(mlon),
                        "temp_c": m.get("temp"),
                        "dewpoint_c": m.get("dewp"),
                        "wind_dir_deg": m.get("wdir"),
                        "wind_kt": m.get("wspd"),
                        "gust_kt": m.get("wgst"),
                        "visibility": m.get("visib"),
                        "altim_hpa": m.get("altim"),
                        "flt_cat": flt_cat,
                        "raw": m.get("rawOb") or "",
                        "report_time": m.get("reportTime") or "",
                        "source": "aviationweather.gov",
                    }
                )
        record_layer_meta(
            "metar",
            source="aviationweather.gov",
            status="live",
            attribution="OurAirports (Public Domain) + AviationWeather.gov METAR",
            cached=False,
        )
        return _set_cached(cache_key, 180, items, stale_grace_s=900)
    except Exception as exc:
        stale = _get_cached_entry(cache_key, allow_stale=True)
        record_layer_meta(
            "metar",
            source="aviationweather.gov",
            status="degraded",
            attribution="OurAirports + AviationWeather.gov METAR",
            cached=bool(stale),
            notice=f"AviationWeather.gov unavailable ({type(exc).__name__}); using cached METAR"
            if stale
            else "AviationWeather.gov METAR service temporarily unreachable.",
        )
        return stale["data"] if stale else []


# ---------------------------------------------------------------------------
# 9. Airports, Ports & Cities (SQLite Datasets + Curated Instant Fallback)
# ---------------------------------------------------------------------------

MAJOR_HUBS: List[Dict[str, Any]] = [
    {"name": "DEL — Indira Gandhi Intl", "kind": "airport", "lat": 28.5562, "lon": 77.1000},
    {"name": "BOM — Chhatrapati Shivaji Intl", "kind": "airport", "lat": 19.0896, "lon": 72.8656},
    {"name": "BLR — Kempegowda Intl", "kind": "airport", "lat": 13.1986, "lon": 77.7066},
    {"name": "DXB — Dubai Intl", "kind": "airport", "lat": 25.2532, "lon": 55.3657},
    {"name": "SIN — Singapore Changi", "kind": "airport", "lat": 1.3644, "lon": 103.9915},
    {"name": "LHR — London Heathrow", "kind": "airport", "lat": 51.4700, "lon": -0.4543},
    {"name": "CDG — Paris Charles de Gaulle", "kind": "airport", "lat": 49.0097, "lon": 2.5479},
    {"name": "FRA — Frankfurt", "kind": "airport", "lat": 50.0379, "lon": 8.5622},
    {"name": "AMS — Amsterdam Schiphol", "kind": "airport", "lat": 52.3105, "lon": 4.7683},
    {"name": "IST — Istanbul Airport", "kind": "airport", "lat": 41.2753, "lon": 28.7519},
    {"name": "HND — Tokyo Haneda", "kind": "airport", "lat": 35.5494, "lon": 139.7798},
    {"name": "ICN — Seoul Incheon", "kind": "airport", "lat": 37.4602, "lon": 126.4407},
    {"name": "HKG — Hong Kong Intl", "kind": "airport", "lat": 22.3080, "lon": 113.9185},
    {"name": "PEK — Beijing Capital", "kind": "airport", "lat": 40.0799, "lon": 116.6031},
    {"name": "BKK — Bangkok Suvarnabhumi", "kind": "airport", "lat": 13.6900, "lon": 100.7501},
    {"name": "JFK — New York JFK", "kind": "airport", "lat": 40.6413, "lon": -73.7781},
    {"name": "ATL — Atlanta Hartsfield", "kind": "airport", "lat": 33.6407, "lon": -84.4277},
    {"name": "ORD — Chicago O'Hare", "kind": "airport", "lat": 41.9742, "lon": -87.9073},
    {"name": "LAX — Los Angeles Intl", "kind": "airport", "lat": 33.9416, "lon": -118.4085},
    {"name": "GRU — São Paulo Guarulhos", "kind": "airport", "lat": -23.4356, "lon": -46.4731},
    {"name": "JNB — Johannesburg O.R. Tambo", "kind": "airport", "lat": -26.1367, "lon": 28.2411},
    {"name": "CAI — Cairo Intl", "kind": "airport", "lat": 30.1219, "lon": 31.4056},
    {"name": "SYD — Sydney Kingsford Smith", "kind": "airport", "lat": -33.9399, "lon": 151.1753},
    {"name": "Port of Singapore", "kind": "port", "lat": 1.2644, "lon": 103.8220},
    {"name": "Port of Shanghai", "kind": "port", "lat": 31.2304, "lon": 121.4737},
    {"name": "Port of Rotterdam", "kind": "port", "lat": 51.9244, "lon": 4.4777},
    {"name": "Port of Antwerp", "kind": "port", "lat": 51.2602, "lon": 4.4025},
    {"name": "Port of Busan", "kind": "port", "lat": 35.1028, "lon": 129.0403},
    {"name": "Jebel Ali Port (Dubai)", "kind": "port", "lat": 24.9857, "lon": 55.0273},
    {"name": "Nhava Sheva / JNPT (Mumbai)", "kind": "port", "lat": 18.9499, "lon": 72.9502},
    {"name": "Port of Chennai", "kind": "port", "lat": 13.0844, "lon": 80.2921},
    {"name": "Port of Los Angeles", "kind": "port", "lat": 33.7406, "lon": -118.2720},
    {"name": "Port of New York & NJ", "kind": "port", "lat": 40.6697, "lon": -74.1422},
    {"name": "Port of Suez", "kind": "port", "lat": 29.9668, "lon": 32.5498},
    {"name": "Port of Santos (Brazil)", "kind": "port", "lat": -23.9608, "lon": -46.3336},
    {"name": "Port of Durban", "kind": "port", "lat": -29.8723, "lon": 31.0292},
]


def get_hubs() -> List[Dict[str, Any]]:
    try:
        db_hubs = query_airports_and_ports(airport_limit=260, port_limit=140)
        if db_hubs:
            record_layer_meta(
                "hubs",
                source="sqlite-ourairports-locode",
                status="live",
                attribution="OurAirports (Public Domain) + UN/LOCODE",
                cached=False,
            )
            return db_hubs
    except Exception:
        pass
    record_layer_meta(
        "hubs",
        source="builtin-hubs",
        status="live",
        attribution="Curated Major Airports & Ports",
        cached=True,
    )
    return MAJOR_HUBS


def get_cities(limit: int = 350, min_pop: int = 250000) -> List[Dict[str, Any]]:
    try:
        rows = query_cities(limit=limit, min_pop=min_pop)
        if rows:
            record_layer_meta(
                "cities",
                source="sqlite-geonames",
                status="live",
                attribution="GeoNames Cities (CC BY 4.0)",
            )
            return rows
    except Exception:
        pass
    record_layer_meta(
        "cities",
        source="builtin-capitals",
        status="cached",
        attribution="Built-in World Capitals",
    )
    return WORLD_CAPITALS


# ---------------------------------------------------------------------------
# 10. Live Weather, Elevation & Air Quality at Pin (Open-Meteo, free zero-key)
# ---------------------------------------------------------------------------


def get_air_quality_at(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    key = f"aq:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key)
    if cached is not None:
        return cached

    url = "https://air-quality-api.open-meteo.com/v1/air-quality?" + urllib.parse.urlencode(
        {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "current": "pm2_5,pm10,european_aqi,us_aqi,nitrogen_dioxide,ozone",
        }
    )
    try:
        raw = _fetch_json(url, timeout=6)
        cur = raw.get("current") or {}
        if not cur:
            return None
        info = {
            "pm2_5": cur.get("pm2_5"),
            "pm10": cur.get("pm10"),
            "european_aqi": cur.get("european_aqi"),
            "us_aqi": cur.get("us_aqi"),
            "no2": cur.get("nitrogen_dioxide"),
            "ozone": cur.get("ozone"),
            "source": "open-meteo-aq",
        }
        return _set_cached(key, 600, info)
    except Exception:
        return None


def get_weather_at(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    key = f"weather:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key)
    if cached is not None:
        return cached

    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode(
        {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "current": "temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code",
            "timezone": "auto",
        }
    )
    try:
        raw = _fetch_json(url, timeout=6)
        cur = raw.get("current") or {}
        if not cur:
            return None
        info = {
            "temp_c": cur.get("temperature_2m"),
            "wind_kmh": cur.get("wind_speed_10m"),
            "wind_dir_deg": cur.get("wind_direction_10m"),
            "precip_mm": cur.get("precipitation"),
            "weather_code": cur.get("weather_code"),
            "elevation_m": raw.get("elevation"),
            "timezone": raw.get("timezone"),
            "utc_offset_seconds": raw.get("utc_offset_seconds"),
        }
        return _set_cached(key, 300, info)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# 11. Space Weather / Aurora, PeeringDB IXPs & WRI Power Plants
# ---------------------------------------------------------------------------


def get_space_weather(min_prob: int = 12, max_points: int = 450) -> List[Dict[str, Any]]:
    entry = _get_cached_entry("space_weather", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "space_weather",
            source="noaa-swpc",
            status="cached",
            attribution="NOAA SWPC OVATION",
            cached=True,
        )
        return entry["data"]

    kp_val = None
    scales_summary: Optional[Dict[str, Any]] = None
    try:
        kp_rows = _fetch_json(
            "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json",
            timeout=6,
        )
        if isinstance(kp_rows, list) and kp_rows:
            kp_val = kp_rows[-1].get("estimated_kp") or kp_rows[-1].get("kp_index")
    except Exception:
        pass
    try:
        scales_raw = _fetch_json(
            "https://services.swpc.noaa.gov/products/noaa-scales.json",
            timeout=5,
        )
        cur_scales = scales_raw.get("0") if isinstance(scales_raw, dict) else None
        if isinstance(cur_scales, dict):
            scales_summary = {
                "R": (cur_scales.get("R") or {}).get("Scale"),
                "S": (cur_scales.get("S") or {}).get("Scale"),
                "G": (cur_scales.get("G") or {}).get("Scale"),
            }
    except Exception:
        pass

    try:
        raw = _fetch_json(
            "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json",
            timeout=10,
        )
        coords = raw.get("coordinates") or []
        hot = [c for c in coords if len(c) >= 3 and int(c[2]) >= min_prob]
        hot.sort(key=lambda c: int(c[2]), reverse=True)
        step = max(1, len(hot) // max_points) if len(hot) > max_points else 1
        items: List[Dict[str, Any]] = []
        for lon_raw, lat_raw, prob in hot[::step][:max_points]:
            lon = float(lon_raw)
            if lon > 180.0:
                lon -= 360.0
            items.append(
                {
                    "lat": float(lat_raw),
                    "lon": round(lon, 2),
                    "aurora_prob": int(prob),
                    "kp_index": kp_val,
                    "obs_time": raw.get("Observation Time"),
                    "source": "noaa-swpc",
                }
            )
        record_layer_meta(
            "space_weather",
            source="noaa-swpc",
            status="live",
            attribution="NOAA SWPC OVATION & Storm Scales",
            cached=False,
            extra={"noaa_scales": scales_summary} if scales_summary else None,
        )
        return _set_cached("space_weather", 300, items)
    except Exception:
        stale = _get_cached_entry("space_weather", allow_stale=True)
        record_layer_meta(
            "space_weather",
            source="noaa-swpc",
            status="degraded",
            attribution="NOAA SWPC OVATION",
            cached=bool(stale),
            notice="NOAA SWPC unreachable" if not stale else "Showing cached aurora oval",
        )
        return stale["data"] if stale else []


def get_ixps(limit: int = 240) -> List[Dict[str, Any]]:
    entry = _get_cached_entry("ixps", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "ixps",
            source="peeringdb",
            status="cached",
            attribution="PeeringDB Global Facilities",
            cached=True,
        )
        return entry["data"]

    url = "https://www.peeringdb.com/api/fac?" + urllib.parse.urlencode(
        {"limit": str(limit), "status": "ok"}
    )
    try:
        raw = _fetch_json(url, timeout=10)
        items: List[Dict[str, Any]] = []
        for fac in raw.get("data") or []:
            lat = fac.get("latitude")
            lon = fac.get("longitude")
            if lat is None or lon is None:
                continue
            items.append(
                {
                    "id": fac.get("id"),
                    "name": fac.get("name") or "IXP Facility",
                    "city": fac.get("city") or "",
                    "country": fac.get("country") or "",
                    "net_count": int(fac.get("net_count") or 0),
                    "lat": float(lat),
                    "lon": float(lon),
                    "source": "peeringdb",
                }
            )
        record_layer_meta(
            "ixps",
            source="peeringdb",
            status="live",
            attribution="PeeringDB Global Facilities",
            cached=False,
        )
        return _set_cached("ixps", 3600, items)
    except Exception:
        stale = _get_cached_entry("ixps", allow_stale=True)
        record_layer_meta(
            "ixps",
            source="peeringdb",
            status="degraded",
            attribution="PeeringDB Global Facilities",
            cached=bool(stale),
            notice="PeeringDB rate-limited/unavailable",
        )
        return stale["data"] if stale else []


def get_power_plants(limit: int = 350) -> List[Dict[str, Any]]:
    entry = _get_cached_entry("power_plants", allow_stale=False)
    if entry is not None:
        record_layer_meta(
            "power_plants",
            source="sqlite-wri-gppd",
            status="cached",
            attribution="WRI Global Power Plant Database (CC BY 4.0)",
            cached=True,
        )
        return entry["data"]

    try:
        rows = query_power_plants(limit=limit, min_mw=250.0)
        if not rows and os.getenv("DISABLE_LAZY_SYNC") != "1":
            sync_power_plants()
            rows = query_power_plants(limit=limit, min_mw=250.0)
        if rows:
            record_layer_meta(
                "power_plants",
                source="sqlite-wri-gppd",
                status="live",
                attribution="WRI Global Power Plant Database (CC BY 4.0)",
                cached=False,
            )
            return _set_cached("power_plants", 1800, rows)
    except Exception:
        pass
    return []


# ---------------------------------------------------------------------------
# 12. World Capitals & Exact Political Timezone Lookup
# ---------------------------------------------------------------------------

WORLD_CAPITALS: List[Dict[str, Any]] = [
    {"city": "New Delhi", "country": "India", "lat": 28.6139, "lon": 77.2090, "tz_offset": 5.5},
    {"city": "Beijing", "country": "China", "lat": 39.9042, "lon": 116.4074, "tz_offset": 8},
    {"city": "Tokyo", "country": "Japan", "lat": 35.6762, "lon": 139.6503, "tz_offset": 9},
    {"city": "Seoul", "country": "South Korea", "lat": 37.5665, "lon": 126.9780, "tz_offset": 9},
    {"city": "Singapore", "country": "Singapore", "lat": 1.3521, "lon": 103.8198, "tz_offset": 8},
    {"city": "Bangkok", "country": "Thailand", "lat": 13.7563, "lon": 100.5018, "tz_offset": 7},
    {"city": "Jakarta", "country": "Indonesia", "lat": -6.2088, "lon": 106.8456, "tz_offset": 7},
    {"city": "Abu Dhabi", "country": "UAE", "lat": 24.4539, "lon": 54.3773, "tz_offset": 4},
    {"city": "Riyadh", "country": "Saudi Arabia", "lat": 24.7136, "lon": 46.6753, "tz_offset": 3},
    {"city": "Ankara", "country": "Turkey", "lat": 39.9334, "lon": 32.8597, "tz_offset": 3},
    {"city": "Moscow", "country": "Russia", "lat": 55.7558, "lon": 37.6173, "tz_offset": 3},
    {"city": "London", "country": "United Kingdom", "lat": 51.5074, "lon": -0.1278, "tz_offset": 0},
    {"city": "Paris", "country": "France", "lat": 48.8566, "lon": 2.3522, "tz_offset": 1},
    {"city": "Berlin", "country": "Germany", "lat": 52.5200, "lon": 13.4050, "tz_offset": 1},
    {"city": "Rome", "country": "Italy", "lat": 41.9028, "lon": 12.4964, "tz_offset": 1},
    {"city": "Madrid", "country": "Spain", "lat": 40.4168, "lon": -3.7038, "tz_offset": 1},
    {"city": "Cairo", "country": "Egypt", "lat": 30.0444, "lon": 31.2357, "tz_offset": 2},
    {"city": "Nairobi", "country": "Kenya", "lat": -1.2921, "lon": 36.8219, "tz_offset": 3},
    {"city": "Pretoria", "country": "South Africa", "lat": -25.7479, "lon": 28.2293, "tz_offset": 2},
    {"city": "Abuja", "country": "Nigeria", "lat": 9.0765, "lon": 7.3986, "tz_offset": 1},
    {"city": "Washington, D.C.", "country": "United States", "lat": 38.9072, "lon": -77.0369, "tz_offset": -5},
    {"city": "Ottawa", "country": "Canada", "lat": 45.4215, "lon": -75.6972, "tz_offset": -5},
    {"city": "Mexico City", "country": "Mexico", "lat": 19.4326, "lon": -99.1332, "tz_offset": -6},
    {"city": "Brasília", "country": "Brazil", "lat": -15.7975, "lon": -47.8919, "tz_offset": -3},
    {"city": "Buenos Aires", "country": "Argentina", "lat": -34.6037, "lon": -58.3816, "tz_offset": -3},
    {"city": "Canberra", "country": "Australia", "lat": -35.2809, "lon": 149.1300, "tz_offset": 10},
    {"city": "Wellington", "country": "New Zealand", "lat": -41.2865, "lon": 174.7762, "tz_offset": 12},
    {"city": "Islamabad", "country": "Pakistan", "lat": 33.6844, "lon": 73.0479, "tz_offset": 5},
    {"city": "Dhaka", "country": "Bangladesh", "lat": 23.8103, "lon": 90.4125, "tz_offset": 6},
    {"city": "Colombo", "country": "Sri Lanka", "lat": 6.9271, "lon": 79.8612, "tz_offset": 5.5},
    {"city": "Kathmandu", "country": "Nepal", "lat": 27.7172, "lon": 85.3240, "tz_offset": 5.75},
]


def get_capitals() -> List[Dict[str, Any]]:
    try:
        db_caps = query_world_capitals()
        if db_caps:
            record_layer_meta(
                "capitals",
                source="sqlite-geonames",
                status="live",
                attribution="GeoNames + ZoneInfo",
            )
            return db_caps
    except Exception:
        pass
    record_layer_meta(
        "capitals",
        source="builtin-capitals",
        status="live",
        attribution="GeoDetector Built-in Capitals",
    )
    return WORLD_CAPITALS


def get_nearest_capital(
    lat: float,
    lon: float,
    *,
    country_name: Optional[str] = None,
    utc_offset_seconds: Optional[int] = None,
) -> Dict[str, Any]:
    """Find matching/nearest world capital and compute accurate local time."""
    caps = get_capitals()
    pool = caps
    if country_name:
        cn_low = country_name.strip().lower()
        same_country = [c for c in caps if str(c.get("country", "")).lower() == cn_low]
        if same_country:
            pool = same_country
    best = min(pool, key=lambda c: haversine_km(lat, lon, c["lat"], c["lon"]))
    dist_km = round(haversine_km(lat, lon, best["lat"], best["lon"]), 1)
    tz_info = get_timezone_info(lat, lon)
    if not tz_info.get("exact") and isinstance(utc_offset_seconds, (int, float)):
        off_s = int(utc_offset_seconds)
        local_dt = datetime.now(timezone.utc) + timedelta(seconds=off_s)
        abs_off = abs(off_s)
        off_h, rem = divmod(abs_off, 3600)
        off_m = rem // 60
        sign = "+" if off_s >= 0 else "-"
        tz_label = f"UTC{sign}{off_h:02d}:{off_m:02d}"
        local_time = local_dt.strftime("%H:%M")
    else:
        tz_label = tz_info["utc_offset"]
        local_time = tz_info["local_time"]
    return {
        "nearest_capital": best["city"],
        "country": country_name if country_name else best["country"],
        "distance_km": dist_km,
        "timezone": tz_info.get("timezone"),
        "approx_utc_offset": tz_label,
        "approx_local_time": local_time,
        "exact_tz": tz_info["exact"],
        "dms": format_dms(lat, lon),
    }
