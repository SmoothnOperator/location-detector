"""TTL-cached OSINT live layer fetchers (stdlib only, free zero-key APIs)."""

from __future__ import annotations

import json
import math
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from geo_utils import haversine_km

_CACHE: Dict[str, Tuple[float, Any]] = {}


def _get_cached(key: str):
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
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Disallowed URL scheme: {parsed.scheme!r}")
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "LocationDetectorHUD/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # nosec B310 — scheme validated above
        return json.loads(resp.read().decode("utf-8"))


# ---------------------------------------------------------------------------
# Existing layers (Earthquakes, Nearby Landmarks)
# ---------------------------------------------------------------------------


def get_earthquakes() -> List[Dict[str, Any]]:
    """Fetch live USGS M4.5+ earthquakes from the past 24 hours (cached 120s)."""
    cached = _get_cached("earthquakes")
    if cached is not None:
        return cached

    url = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
    try:
        raw = _fetch_json(url)
        items: List[Dict[str, Any]] = []
        for feat in (raw.get("features") or [])[:50]:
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


def get_nearby_landmarks(lat: float, lon: float, radius_m: int = 10000) -> List[Dict[str, Any]]:
    """Find notable OpenStreetMap landmarks within radius_m of (lat, lon) (cached 300s)."""
    key = f"landmarks:{lat:.2f}:{lon:.2f}"
    cached = _get_cached(key)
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


# ---------------------------------------------------------------------------
# 1. Live Flights (OpenSky Network)
# ---------------------------------------------------------------------------


def get_flights(
    limit: int = 120,
    bbox: Optional[Tuple[float, float, float, float]] = None,
) -> List[Dict[str, Any]]:
    """Fetch live aircraft positions from OpenSky Network (cached 45s).

    When `bbox=(min_lat, min_lon, max_lat, max_lon)` is supplied, queries OpenSky
    with the regional bounding box and allows up to 250 local aircraft.
    """
    cache_key = (
        f"flights:{bbox[0]:.1f},{bbox[1]:.1f},{bbox[2]:.1f},{bbox[3]:.1f}:{limit}"
        if bbox is not None
        else f"flights:global:{limit}"
    )
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached

    if bbox is not None:
        min_lat, min_lon, max_lat, max_lon = bbox
        query = urllib.parse.urlencode(
            {
                "lamin": f"{min_lat:.4f}",
                "lomin": f"{min_lon:.4f}",
                "lamax": f"{max_lat:.4f}",
                "lomax": f"{max_lon:.4f}",
            }
        )
        url = f"https://opensky-network.org/api/states/all?{query}"
    else:
        url = "https://opensky-network.org/api/states/all"
    try:
        raw = _fetch_json(url, timeout=10)
        states = raw.get("states") or []
        items: List[Dict[str, Any]] = []
        valid = [s for s in states if len(s) >= 8 and s[5] is not None and s[6] is not None]
        if bbox is not None:
            min_lat, min_lon, max_lat, max_lon = bbox
            valid = [
                s
                for s in valid
                if min_lat <= float(s[6]) <= max_lat and min_lon <= float(s[5]) <= max_lon
            ]
        # Evenly sample across returned states for global coverage without GPU overload
        step = max(1, len(valid) // max(1, limit))
        for s in valid[::step][:limit]:
            items.append(
                {
                    "id": s[0],
                    "callsign": (s[1] or s[0] or "FLIGHT").strip(),
                    "country": s[2] or "",
                    "lon": float(s[5]),
                    "lat": float(s[6]),
                    "altitude_m": round(float(s[7] or 0)),
                    "velocity_ms": round(float(s[9] or 0), 1) if len(s) > 9 and s[9] is not None else 0.0,
                }
            )
        return _set_cached(cache_key, 45, items)
    except Exception:
        return []


# ---------------------------------------------------------------------------
# 2. Global Wildfires, Volcanoes, Storms & Floods (NASA EONET)
# ---------------------------------------------------------------------------


def get_eonet_events(limit: int = 60) -> List[Dict[str, Any]]:
    """Fetch active natural events (wildfires, storms, volcanoes) from NASA EONET (cached 300s)."""
    cached = _get_cached("wildfires")
    if cached is not None:
        return cached

    url = f"https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit={limit}"
    try:
        raw = _fetch_json(url, timeout=10)
        items: List[Dict[str, Any]] = []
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
                }
            )
        return _set_cached("wildfires", 300, items)
    except Exception:
        return []


# ---------------------------------------------------------------------------
# 4. Live Global News / Incidents (GDELT Geo API)
# ---------------------------------------------------------------------------


def get_gdelt_incidents(limit: int = 50) -> List[Dict[str, Any]]:
    """Fetch georeferenced global incidents from GDELT Geo 2.0 with USGS significant-events fallback (cached 180s)."""
    cached = _get_cached("news")
    if cached is not None:
        return cached

    # Primary: GDELT Geo 2.0 (fast timeout so UI never hangs)
    url = (
        "https://api.gdeltproject.org/api/v2/geo/geo?"
        + urllib.parse.urlencode(
            {
                "query": "earthquake OR flood OR storm OR wildfire OR protest OR aviation",
                "mode": "PointData",
                "format": "GeoJSON",
                "timespan": "24h",
            }
        )
    )
    try:
        raw = _fetch_json(url, timeout=5)
        items: List[Dict[str, Any]] = []
        for feat in (raw.get("features") or [])[:limit]:
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue
            items.append(
                {
                    "name": props.get("name") or "Global incident",
                    "count": props.get("count") or 1,
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "source": "gdelt",
                }
            )
        if items:
            return _set_cached("news", 180, items)
    except Exception:
        pass

    # Reliable fallback: USGS Significant Global Events (past 30 days)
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
                    "count": props.get("felt") or 1,
                    "lat": float(coords[1]),
                    "lon": float(coords[0]),
                    "source": "usgs-significant",
                }
            )
        return _set_cached("news", 180, items)
    except Exception:
        return []


# ---------------------------------------------------------------------------
# 5. Satellites (Live ISS + additional orbital stations)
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
    """Lightweight circular-orbit propagation for secondary satellites."""
    omega = 2.0 * math.pi / (sat["period_min"] * 60.0)
    theta = omega * now_ts + sat["phase"]
    inc = math.radians(sat["inclination"])
    lat = math.degrees(math.asin(max(-1.0, min(1.0, math.sin(inc) * math.sin(theta)))))
    # Account for Earth rotation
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


def get_satellites() -> List[Dict[str, Any]]:
    """Fetch live ISS position plus propagated positions for major satellites (cached 15s)."""
    cached = _get_cached("satellites")
    if cached is not None:
        return cached

    items: List[Dict[str, Any]] = []
    try:
        raw = _fetch_json("https://api.wheretheiss.at/v1/satellites/25544", timeout=6)
        items.append(
            {
                "id": "ISS-25544",
                "name": "ISS (ZARYA)",
                "lat": float(raw["latitude"]),
                "lon": float(raw["longitude"]),
                "altitude_km": round(float(raw.get("altitude", 408)), 1),
                "velocity_kmh": round(float(raw.get("velocity", 27600)), 0),
                "source": "live",
            }
        )
    except Exception:
        # Keep graceful fallback when API is unreachable
        pass

    now_ts = time.time()
    for sat in _ORBITAL_CATALOG:
        items.append(_approx_orbit(sat, now_ts))

    return _set_cached("satellites", 15, items)


# Backwards-compatible alias
def get_iss_position() -> List[Dict[str, Any]]:
    return get_satellites()


# ---------------------------------------------------------------------------
# 6. Submarine Fiber Cables (TeleGeography GeoJSON, simplified for 60 FPS)
# ---------------------------------------------------------------------------


def get_submarine_cables(max_cables: int = 45) -> List[Dict[str, Any]]:
    """Fetch major submarine fiber cable routes from TeleGeography (cached 3600s)."""
    cached = _get_cached("cables")
    if cached is not None:
        return cached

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
            # Pick longest segment and downsample points for smooth WebGL rendering
            longest = max(lines, key=len)
            if len(longest) < 4:
                continue
            step = max(1, len(longest) // 24)
            coords = [[float(pt[1]), float(pt[0])] for pt in longest[::step]]
            # Ensure endpoint included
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
        return _set_cached("cables", 3600, items)
    except Exception:
        return []


# ---------------------------------------------------------------------------
# 7. Major Airports & Sea Ports (instant local curated dataset)
# ---------------------------------------------------------------------------

MAJOR_HUBS: List[Dict[str, Any]] = [
    # Major Airports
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
    # Major Sea Ports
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
    """Return curated major global airports and sea ports."""
    return MAJOR_HUBS


# ---------------------------------------------------------------------------
# 8. Live Weather / Wind at Pin (Open-Meteo, free zero-key)
# ---------------------------------------------------------------------------


def get_weather_at(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    """Fetch live weather & wind data at (lat, lon) via Open-Meteo (cached 300s)."""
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
            "timezone": raw.get("timezone"),
            "utc_offset_seconds": raw.get("utc_offset_seconds"),
        }
        return _set_cached(key, 300, info)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# 9. World Capitals & Local Timezone Lookup
# ---------------------------------------------------------------------------

WORLD_CAPITALS: List[Dict[str, Any]] = [
    {"city": "New Delhi", "country": "India", "lat": 28.6139, "lon": 77.2090, "tz_offset": 5.5},
    {"city": "Beijing", "country": "China", "lat": 39.9042, "lon": 116.4074, "tz_offset": 8},
    {"city": "Tokyo", "country": "Japan", "lat": 35.6762, "lon": 139.6503, "tz_offset": 9},
    {"city": "Seoul", "country": "South Korea", "lat": 37.5665, "lon": 126.9780, "tz_offset": 9},
    {"city": "Singapore", "country": "Singapore", "lat": 1.3521, "lon": 103.8198, "tz_offset": 8},
    {"city": "Bangkok", "country": "Thailand", "lat": 13.7563, "lon": 100.5018, "tz_offset": 7},
    {"city": "Jakarta", "country": "Indonesia", "lat": -6.2088, "lon": 106.8456, "tz_offset": 7},
    {"city": "Dubai", "country": "UAE", "lat": 25.2048, "lon": 55.2708, "tz_offset": 4},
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
    """Return curated world capitals list."""
    return WORLD_CAPITALS


def get_nearest_capital(
    lat: float,
    lon: float,
    *,
    country_name: Optional[str] = None,
    utc_offset_seconds: Optional[int] = None,
) -> Dict[str, Any]:
    """Find matching/nearest world capital and compute accurate local time."""
    pool = WORLD_CAPITALS
    if country_name:
        cn_low = country_name.strip().lower()
        same_country = [c for c in WORLD_CAPITALS if c["country"].lower() == cn_low]
        if same_country:
            pool = same_country
    best = min(
        pool,
        key=lambda c: haversine_km(lat, lon, c["lat"], c["lon"]),
    )
    dist_km = round(haversine_km(lat, lon, best["lat"], best["lon"]), 1)
    if isinstance(utc_offset_seconds, (int, float)):
        off_s = int(utc_offset_seconds)
    else:
        off_s = int(round(lon / 15.0) * 3600)
    local_dt = datetime.now(timezone.utc) + timedelta(seconds=off_s)
    abs_off = abs(off_s)
    off_h, rem = divmod(abs_off, 3600)
    off_m = rem // 60
    sign = "+" if off_s >= 0 else "-"
    tz_label = f"UTC{sign}{off_h}:{off_m:02d}" if off_m > 0 else f"UTC{sign}{off_h}"
    return {
        "nearest_capital": best["city"],
        "country": country_name if country_name else best["country"],
        "distance_km": dist_km,
        "approx_utc_offset": tz_label,
        "approx_local_time": local_dt.strftime("%H:%M"),
    }
