"""Persistent SQLite storage & OSIRIS-style backend data feeds (stdlib only).

Provides:
- SQLite DB (`data/geodetector.db`) for persistent scan history & layer snapshots
- `get_maritime()` — major global shipping chokepoints & corridors (plus `AISSTREAM_API_KEY` env hook)
- `get_cctv_feeds()` — curated public live webcam directory links
- `get_weather_grid()` — real live wind & rain sampled across 12 world cities via Open-Meteo
- `get_live_news()` — live global RSS headlines (BBC World & Al Jazeera) with geocoding & USGS fallback
- `refresh_all_snapshots()` — fetches live feeds and persists snapshot telemetry to SQLite
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from layers import (
    get_capitals,
    get_earthquakes,
    get_eonet_events,
    get_flights,
    get_gdelt_incidents,
    get_hubs,
    get_satellites,
    get_submarine_cables,
)

DB_PATH = Path(__file__).parent / "data" / "geodetector.db"
_DB_LOCK = threading.Lock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create tables if they do not exist yet."""
    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS scans (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    source_name TEXT,
                    region TEXT NOT NULL,
                    device TEXT,
                    place_name TEXT,
                    top_lat REAL NOT NULL,
                    top_lon REAL NOT NULL,
                    top_prob REAL NOT NULL,
                    error_km REAL,
                    accuracy_tier TEXT,
                    predictions_json TEXT NOT NULL,
                    exif_json TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS layer_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    layer_name TEXT NOT NULL,
                    fetched_at TEXT NOT NULL,
                    item_count INTEGER NOT NULL,
                    payload_json TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_snapshots_layer ON layer_snapshots(layer_name, id DESC)"
            )


def record_scan(
    *,
    source_name: str,
    region: str,
    device: str,
    place_name: Optional[str],
    predictions: List[Dict[str, Any]],
    error_km: Optional[float],
    accuracy_tier: Optional[str],
    exif_info: Optional[Dict[str, Any]],
) -> Optional[int]:
    """Persist a completed geolocation scan into SQLite and return its row id."""
    if not predictions:
        return None
    top = predictions[0]
    created_at = datetime.now(timezone.utc).isoformat()
    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            cur = conn.execute(
                """
                INSERT INTO scans (
                    created_at, source_name, region, device, place_name,
                    top_lat, top_lon, top_prob, error_km, accuracy_tier,
                    predictions_json, exif_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    created_at,
                    source_name,
                    region,
                    device,
                    place_name,
                    float(top["lat"]),
                    float(top["lon"]),
                    float(top["probability"]),
                    error_km,
                    accuracy_tier,
                    json.dumps(predictions),
                    json.dumps(exif_info) if exif_info else None,
                ),
            )
            return int(cur.lastrowid)


def list_scans(limit: int = 50) -> List[Dict[str, Any]]:
    """Return recent saved geolocation scans from SQLite."""
    safe_limit = max(1, min(200, int(limit)))
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(
                "SELECT * FROM scans ORDER BY id DESC LIMIT ?", (safe_limit,)
            ).fetchall()
    results: List[Dict[str, Any]] = []
    for row in rows:
        results.append(
            {
                "id": row["id"],
                "created_at": row["created_at"],
                "source_name": row["source_name"],
                "region": row["region"],
                "device": row["device"],
                "place_name": row["place_name"],
                "top_lat": row["top_lat"],
                "top_lon": row["top_lon"],
                "top_prob": row["top_prob"],
                "error_km": row["error_km"],
                "accuracy_tier": row["accuracy_tier"],
                "predictions": json.loads(row["predictions_json"]),
                "exif_info": json.loads(row["exif_json"]) if row["exif_json"] else None,
            }
        )
    return results


def clear_scans() -> int:
    """Delete all saved scan rows and return the deleted row count."""
    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            cur = conn.execute("DELETE FROM scans")
            return cur.rowcount


def save_layer_snapshot(layer_name: str, items: List[Dict[str, Any]]) -> None:
    """Store a timestamped snapshot of a layer's latest items."""
    fetched_at = datetime.now(timezone.utc).isoformat()
    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.execute(
                """
                INSERT INTO layer_snapshots (layer_name, fetched_at, item_count, payload_json)
                VALUES (?, ?, ?, ?)
                """,
                (layer_name, fetched_at, len(items), json.dumps(items)),
            )
            # Keep only the 5 most recent snapshots per layer to keep the DB tiny
            conn.execute(
                """
                DELETE FROM layer_snapshots
                WHERE layer_name = ? AND id NOT IN (
                    SELECT id FROM layer_snapshots WHERE layer_name = ? ORDER BY id DESC LIMIT 5
                )
                """,
                (layer_name, layer_name),
            )


def get_data_summary() -> Dict[str, Any]:
    """Return DB stats, average scan error, and latest snapshot counts per layer."""
    with _DB_LOCK:
        with closing(_connect()) as conn:
            scan_count, avg_err = conn.execute(
                "SELECT COUNT(*), AVG(error_km) FROM scans"
            ).fetchone()
            snap_rows = conn.execute(
                """
                SELECT s.layer_name, s.fetched_at, s.item_count
                FROM layer_snapshots s
                INNER JOIN (
                    SELECT layer_name, MAX(id) AS max_id
                    FROM layer_snapshots
                    GROUP BY layer_name
                ) latest ON s.id = latest.max_id
                ORDER BY s.layer_name ASC
                """
            ).fetchall()

    return {
        "db_path": str(DB_PATH),
        "db_exists": DB_PATH.exists(),
        "total_scans": int(scan_count or 0),
        "avg_error_km": round(float(avg_err), 2) if avg_err is not None else None,
        "snapshots": [
            {
                "layer": r["layer_name"],
                "fetched_at": r["fetched_at"],
                "count": int(r["item_count"]),
            }
            for r in snap_rows
        ],
    }


# ---------------------------------------------------------------------------
# OSIRIS-style backend feeds: Maritime, CCTV directory, Global Weather Grid
# ---------------------------------------------------------------------------

MARITIME_CHOKEPOINTS: List[Dict[str, Any]] = [
    {"id": "malacca", "name": "Strait of Malacca", "lat": 2.5, "lon": 101.2, "kind": "strait", "source": "curated-chokepoints"},
    {"id": "suez", "name": "Suez Canal", "lat": 30.5852, "lon": 32.2654, "kind": "canal", "source": "curated-chokepoints"},
    {"id": "hormuz", "name": "Strait of Hormuz", "lat": 26.5667, "lon": 56.25, "kind": "strait", "source": "curated-chokepoints"},
    {"id": "bab-el-mandeb", "name": "Bab el-Mandeb", "lat": 12.58, "lon": 43.33, "kind": "strait", "source": "curated-chokepoints"},
    {"id": "panama", "name": "Panama Canal", "lat": 9.1012, "lon": -79.6967, "kind": "canal", "source": "curated-chokepoints"},
    {"id": "english-channel", "name": "English Channel", "lat": 50.85, "lon": 1.35, "kind": "lane", "source": "curated-chokepoints"},
    {"id": "gibraltar", "name": "Strait of Gibraltar", "lat": 35.98, "lon": -5.45, "kind": "strait", "source": "curated-chokepoints"},
    {"id": "bosphorus", "name": "Bosphorus Strait", "lat": 41.12, "lon": 29.08, "kind": "strait", "source": "curated-chokepoints"},
    {"id": "south-china-sea", "name": "South China Sea Lane", "lat": 14.5, "lon": 114.5, "kind": "lane", "source": "curated-chokepoints"},
    {"id": "cape-good-hope", "name": "Cape of Good Hope", "lat": -34.35, "lon": 18.47, "kind": "cape", "source": "curated-chokepoints"},
]


def ais_configured() -> bool:
    """Return True when AISSTREAM_API_KEY is configured for live AIS ship streaming."""
    return bool(os.getenv("AISSTREAM_API_KEY", "").strip())


def get_maritime() -> List[Dict[str, Any]]:
    """Return major global maritime chokepoints & shipping corridors.

    When `AISSTREAM_API_KEY` is configured, `/api/health` and `/api/layers/maritime`
    advertise `ais_configured: true`; curated chokepoints remain as graceful 24/7 fallback.
    """
    return MARITIME_CHOKEPOINTS


PUBLIC_CCTV_FEEDS: List[Dict[str, Any]] = [
    {"id": "nyc-times-sq", "name": "Times Square Live (NYC)", "city": "New York", "lat": 40.758, "lon": -73.9855, "url": "https://www.earthcam.com/usa/newyork/timessquare/", "source": "public-directory"},
    {"id": "london-abbey", "name": "Abbey Road Crossing (London)", "city": "London", "lat": 51.532, "lon": -0.1773, "url": "https://www.earthcam.com/world/england/london/abbeyroad/", "source": "public-directory"},
    {"id": "tokyo-shibuya", "name": "Shibuya Crossing (Tokyo)", "city": "Tokyo", "lat": 35.6595, "lon": 139.7005, "url": "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shibuya-crossing.html", "source": "public-directory"},
    {"id": "paris-eiffel", "name": "Eiffel Tower Cam (Paris)", "city": "Paris", "lat": 48.8584, "lon": 2.2945, "url": "https://www.earthcam.com/world/france/paris/", "source": "public-directory"},
    {"id": "dubai-marina", "name": "Dubai Marina Live", "city": "Dubai", "lat": 25.0805, "lon": 55.1403, "url": "https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai-marina.html", "source": "public-directory"},
    {"id": "venice-canal", "name": "Grand Canal (Venice)", "city": "Venice", "lat": 45.438, "lon": 12.3359, "url": "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/canal-grande.html", "source": "public-directory"},
    {"id": "singapore-bay", "name": "Marina Bay (Singapore)", "city": "Singapore", "lat": 1.2834, "lon": 103.8607, "url": "https://www.earthcam.com/world/singapore/", "source": "public-directory"},
    {"id": "sydney-harbour", "name": "Sydney Harbour Live", "city": "Sydney", "lat": -33.8568, "lon": 151.2153, "url": "https://www.earthcam.com/world/australia/sydney/", "source": "public-directory"},
]


def get_cctv_feeds() -> List[Dict[str, Any]]:
    """Return curated public live webcam directory links with GPS coordinates."""
    return PUBLIC_CCTV_FEEDS


_WEATHER_STATIONS = [
    {"city": "New Delhi", "lat": 28.61, "lon": 77.21},
    {"city": "Mumbai", "lat": 19.08, "lon": 72.88},
    {"city": "London", "lat": 51.51, "lon": -0.13},
    {"city": "Paris", "lat": 48.86, "lon": 2.35},
    {"city": "New York", "lat": 40.71, "lon": -74.01},
    {"city": "Los Angeles", "lat": 34.05, "lon": -118.24},
    {"city": "Tokyo", "lat": 35.68, "lon": 139.65},
    {"city": "Singapore", "lat": 1.35, "lon": 103.82},
    {"city": "Sydney", "lat": -33.87, "lon": 151.21},
    {"city": "Cairo", "lat": 30.04, "lon": 31.24},
    {"city": "Johannesburg", "lat": -26.20, "lon": 28.04},
    {"city": "São Paulo", "lat": -23.55, "lon": -46.63},
]

_WEATHER_GRID_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}


def get_weather_grid() -> List[Dict[str, Any]]:
    """Fetch live temperature, wind speed/direction & rain across 12 global hubs (Open-Meteo batch, cached 300s)."""
    if time.time() < _WEATHER_GRID_CACHE["expires"] and _WEATHER_GRID_CACHE["items"]:
        return _WEATHER_GRID_CACHE["items"]

    lats = ",".join(str(s["lat"]) for s in _WEATHER_STATIONS)
    lons = ",".join(str(s["lon"]) for s in _WEATHER_STATIONS)
    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode(
        {
            "latitude": lats,
            "longitude": lons,
            "current": "temperature_2m,wind_speed_10m,wind_direction_10m,precipitation",
        }
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        rows = raw if isinstance(raw, list) else [raw]
        items: List[Dict[str, Any]] = []
        for st, payload in zip(_WEATHER_STATIONS, rows):
            cur = payload.get("current") or {}
            items.append(
                {
                    "city": st["city"],
                    "lat": st["lat"],
                    "lon": st["lon"],
                    "temp_c": cur.get("temperature_2m"),
                    "wind_kmh": cur.get("wind_speed_10m"),
                    "wind_dir_deg": cur.get("wind_direction_10m"),
                    "precip_mm": cur.get("precipitation"),
                    "source": "open-meteo-live",
                }
            )
        _WEATHER_GRID_CACHE["items"] = items
        _WEATHER_GRID_CACHE["expires"] = time.time() + 300
        return items
    except Exception:
        return _WEATHER_GRID_CACHE["items"]


def refresh_all_snapshots() -> Dict[str, int]:
    """Fetch all backend OSINT feeds and persist latest snapshots to SQLite."""
    init_db()
    feeds = {
        "earthquakes": get_earthquakes,
        "satellites": get_satellites,
        "flights": get_flights,
        "wildfires": get_eonet_events,
        "news": get_gdelt_incidents,
        "live_news": get_live_news,
        "cables": get_submarine_cables,
        "hubs": get_hubs,
        "capitals": get_capitals,
        "maritime": get_maritime,
        "cctv": get_cctv_feeds,
        "weather_grid": get_weather_grid,
    }
    counts: Dict[str, int] = {}
    for name, fn in feeds.items():
        items = fn()
        save_layer_snapshot(name, items)
        counts[name] = len(items)
    return counts


# ---------------------------------------------------------------------------
# Live Global News RSS (BBC World & Al Jazeera, stdlib XML + lightweight geocoding)
# ---------------------------------------------------------------------------

_NEWS_RSS_FEEDS: List[Tuple[str, str]] = [
    ("BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml"),
    ("Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml"),
]

_PLACE_LOOKUP: Dict[str, Tuple[str, float, float]] = {
    "united states": ("United States", 38.90, -77.04),
    "washington": ("Washington, D.C.", 38.91, -77.04),
    "new york": ("New York", 40.71, -74.01),
    "los angeles": ("Los Angeles", 34.05, -118.24),
    "california": ("California", 36.78, -119.42),
    "texas": ("Texas", 31.97, -99.90),
    "canada": ("Canada", 45.42, -75.70),
    "mexico": ("Mexico", 19.43, -99.13),
    "brazil": ("Brazil", -15.80, -47.89),
    "argentina": ("Argentina", -34.60, -58.38),
    "venezuela": ("Venezuela", 10.48, -66.90),
    "colombia": ("Colombia", 4.71, -74.07),
    "united kingdom": ("United Kingdom", 51.51, -0.13),
    "britain": ("United Kingdom", 51.51, -0.13),
    "london": ("London", 51.51, -0.13),
    "france": ("France", 48.86, 2.35),
    "paris": ("Paris", 48.86, 2.35),
    "germany": ("Germany", 52.52, 13.41),
    "berlin": ("Berlin", 52.52, 13.41),
    "italy": ("Italy", 41.90, 12.50),
    "spain": ("Spain", 40.42, -3.70),
    "ukraine": ("Ukraine", 50.45, 30.52),
    "kyiv": ("Kyiv", 50.45, 30.52),
    "russia": ("Russia", 55.76, 37.62),
    "moscow": ("Moscow", 55.76, 37.62),
    "poland": ("Poland", 52.23, 21.01),
    "turkey": ("Turkey", 39.93, 32.86),
    "greece": ("Greece", 37.98, 23.73),
    "israel": ("Israel", 31.77, 35.21),
    "jerusalem": ("Jerusalem", 31.77, 35.21),
    "gaza": ("Gaza", 31.50, 34.47),
    "palestinian": ("Palestine", 31.95, 35.23),
    "palestine": ("Palestine", 31.95, 35.23),
    "lebanon": ("Lebanon", 33.89, 35.50),
    "syria": ("Syria", 33.51, 36.28),
    "iran": ("Iran", 35.69, 51.39),
    "iraq": ("Iraq", 33.31, 44.36),
    "saudi arabia": ("Saudi Arabia", 24.71, 46.68),
    "yemen": ("Yemen", 15.37, 44.19),
    "uae": ("UAE", 25.20, 55.27),
    "dubai": ("Dubai", 25.20, 55.27),
    "egypt": ("Egypt", 30.04, 31.24),
    "sudan": ("Sudan", 15.50, 32.56),
    "libya": ("Libya", 32.89, 13.19),
    "nigeria": ("Nigeria", 9.08, 7.40),
    "kenya": ("Kenya", -1.29, 36.82),
    "ethiopia": ("Ethiopia", 9.03, 38.74),
    "south africa": ("South Africa", -25.75, 28.23),
    "congo": ("DR Congo", -4.32, 15.32),
    "india": ("India", 28.61, 77.21),
    "new delhi": ("New Delhi", 28.61, 77.21),
    "mumbai": ("Mumbai", 19.08, 72.88),
    "pakistan": ("Pakistan", 33.68, 73.05),
    "afghanistan": ("Afghanistan", 34.56, 69.21),
    "bangladesh": ("Bangladesh", 23.81, 90.41),
    "sri lanka": ("Sri Lanka", 6.93, 79.86),
    "nepal": ("Nepal", 27.72, 85.32),
    "china": ("China", 39.90, 116.41),
    "beijing": ("Beijing", 39.90, 116.41),
    "hong kong": ("Hong Kong", 22.32, 114.17),
    "taiwan": ("Taiwan", 25.03, 121.57),
    "japan": ("Japan", 35.68, 139.65),
    "tokyo": ("Tokyo", 35.68, 139.65),
    "south korea": ("South Korea", 37.57, 126.98),
    "north korea": ("North Korea", 39.04, 125.76),
    "seoul": ("Seoul", 37.57, 126.98),
    "philippines": ("Philippines", 14.60, 120.98),
    "indonesia": ("Indonesia", -6.21, 106.85),
    "singapore": ("Singapore", 1.35, 103.82),
    "thailand": ("Thailand", 13.76, 100.50),
    "vietnam": ("Vietnam", 21.03, 105.83),
    "myanmar": ("Myanmar", 19.76, 96.07),
    "australia": ("Australia", -33.87, 151.21),
    "sydney": ("Sydney", -33.87, 151.21),
    "new zealand": ("New Zealand", -41.29, 174.78),
    "zelensky": ("Ukraine", 50.45, 30.52),
    "putin": ("Russia", 55.76, 37.62),
    "trump": ("United States", 38.90, -77.04),
    "u.s.": ("United States", 38.90, -77.04),
    "europe": ("Europe", 50.85, 4.35),
    "africa": ("Africa", 6.52, 18.00),
    "middle east": ("Middle East", 29.00, 42.00),
}

_SORTED_PLACE_KEYS = sorted(_PLACE_LOOKUP.keys(), key=len, reverse=True)
_PLACE_PATTERNS = [
    (key, re.compile(r"\b" + re.escape(key) + r"\b", re.IGNORECASE))
    for key in _SORTED_PLACE_KEYS
]

_LIVE_NEWS_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}


def _geocode_headline(text: str) -> Tuple[Optional[str], Optional[float], Optional[float]]:
    """Match a news headline/summary to an approximate country/city coordinate."""
    if not text:
        return None, None, None
    for key, pattern in _PLACE_PATTERNS:
        if pattern.search(text):
            label, lat, lon = _PLACE_LOOKUP[key]
            return label, lat, lon
    return None, None, None


def _strip_html(raw: str) -> str:
    return re.sub(r"<[^>]+>", "", raw or "").strip()


def _parse_rss_items(xml_bytes: bytes, source_label: str, limit: int = 12) -> List[Dict[str, Any]]:
    """Parse RSS 2.0 XML into normalized geocoded headline dicts."""
    root = ET.fromstring(xml_bytes)
    items: List[Dict[str, Any]] = []
    for node in root.findall(".//item")[:limit]:
        title = _strip_html(node.findtext("title") or "")
        if not title:
            continue
        desc = _strip_html(node.findtext("description") or "")[:220]
        link = (node.findtext("link") or "").strip()
        pub = (node.findtext("pubDate") or "").strip()
        loc_name, lat, lon = _geocode_headline(title)
        if lat is None:
            loc_name, lat, lon = _geocode_headline(desc)
        items.append(
            {
                "id": f"{source_label.lower().replace(' ', '-')}-{abs(hash(link or title)) % 10**8}",
                "title": title,
                "summary": desc,
                "link": link,
                "published": pub,
                "source": source_label,
                "location": loc_name,
                "lat": lat,
                "lon": lon,
                "geocoded": lat is not None and lon is not None,
            }
        )
    return items


def get_live_news(limit: int = 24) -> List[Dict[str, Any]]:
    """Fetch live global news headlines via free BBC World & Al Jazeera RSS feeds (cached 180s).

    Falls back to USGS Significant Events if both RSS feeds are unreachable.
    """
    if time.time() < _LIVE_NEWS_CACHE["expires"] and _LIVE_NEWS_CACHE["items"]:
        return _LIVE_NEWS_CACHE["items"][:limit]

    collected: List[Dict[str, Any]] = []
    for source_label, feed_url in _NEWS_RSS_FEEDS:
        try:
            req = urllib.request.Request(feed_url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                collected.extend(_parse_rss_items(resp.read(), source_label, limit=12))
        except Exception:
            continue

    if not collected:
        for ev in get_gdelt_incidents(limit=15):
            collected.append(
                {
                    "id": f"sig-{abs(hash(ev.get('name', ''))) % 10**8}",
                    "title": ev.get("name") or "Global event",
                    "summary": f"Reported event ({ev.get('source', 'usgs-significant')})",
                    "link": "",
                    "published": "",
                    "source": ev.get("source") or "usgs-significant",
                    "location": ev.get("name"),
                    "lat": ev.get("lat"),
                    "lon": ev.get("lon"),
                    "geocoded": ev.get("lat") is not None and ev.get("lon") is not None,
                }
            )

    _LIVE_NEWS_CACHE["items"] = collected[:limit]
    _LIVE_NEWS_CACHE["expires"] = time.time() + 180
    return _LIVE_NEWS_CACHE["items"]


# Ensure database schema exists immediately on module import
init_db()
