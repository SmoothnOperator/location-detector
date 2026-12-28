"""Persistent SQLite storage & OSIRIS-style backend data feeds (stdlib only).

Provides:
- SQLite DB (`data/geodetector.db`) for persistent scan history & layer snapshots
- `get_maritime()` — major global shipping chokepoints & corridors (plus `AISSTREAM_API_KEY` env hook)
- `get_cctv_feeds()` — curated public live webcam directory links
- `get_weather_grid()` — real live wind & rain sampled across 12 world cities via Open-Meteo
- `get_live_news()` — live global RSS headlines (BBC World & Al Jazeera) with geocoding & USGS fallback
- `sync_countries()` / `get_countries()` / `get_country_detail()` — all ~250 countries/territories (`mledoze/countries` + World Bank live indicators cached in SQLite)
- `refresh_all_snapshots()` — fetches live feeds and persists snapshot telemetry to SQLite
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import ipaddress
import json
import os
import re
import socket
import sqlite3
import ssl
import struct
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from datasets_store import (
    get_geo_dataset_stats,
    init_geo_tables,
    lookup_city_by_text,
    query_cctv_feeds,
    query_cities,
    query_news_sources,
)
from geo_utils import get_ssl_context
from layers import (
    get_cable_landing_points,
    get_capitals,
    get_cities,
    get_earthquakes,
    get_eonet_events,
    get_flights,
    get_gdelt_incidents,
    get_hubs,
    get_ixps,
    get_metar_reports,
    get_mil_flights,
    get_power_plants,
    get_satellites,
    get_space_weather,
    get_submarine_cables,
    record_layer_meta,
)

DB_PATH = Path(__file__).parent / "data" / "geodetector.db"
_DB_LOCK = threading.RLock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA temp_store=MEMORY;")
        conn.execute("PRAGMA busy_timeout=10000;")
    except sqlite3.Error:
        pass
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
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS countries (
                    iso2 TEXT PRIMARY KEY,
                    iso3 TEXT,
                    name TEXT NOT NULL,
                    official_name TEXT,
                    capital TEXT,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    population INTEGER,
                    area_km2 REAL,
                    region TEXT,
                    subregion TEXT,
                    un_member INTEGER,
                    currencies_json TEXT,
                    languages_json TEXT,
                    borders_json TEXT,
                    flag_emoji TEXT,
                    flag_url TEXT,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS country_indicators (
                    iso3 TEXT PRIMARY KEY,
                    gdp_usd REAL,
                    gdp_year TEXT,
                    internet_pct REAL,
                    internet_year TEXT,
                    pop_density REAL,
                    density_year TEXT,
                    fetched_at TEXT NOT NULL
                )
                """
            )
            init_geo_tables(conn)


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
            countries_count = conn.execute("SELECT COUNT(*) FROM countries").fetchone()[0]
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
        "countries_count": int(countries_count or 0),
        "avg_error_km": round(float(avg_err), 2) if avg_err is not None else None,
        "geo_datasets": get_geo_dataset_stats(),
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


def cloudflare_radar_configured() -> bool:
    """Return True when CLOUDFLARE_RADAR_TOKEN is configured for Cloudflare Radar outages."""
    return bool(os.getenv("CLOUDFLARE_RADAR_TOKEN", "").strip())


def reliefweb_configured() -> bool:
    """Return True when RELIEFWEB_APPNAME is configured for ReliefWeb API v2."""
    return bool(os.getenv("RELIEFWEB_APPNAME", "").strip())


_MARITIME_LIVE_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}


def _fetch_aisstream_vessels(api_key: str, limit: int = 40, duration_s: float = 2.5) -> List[Dict[str, Any]]:
    """Collect a short live vessel snapshot from aisstream.io via stdlib RFC 6455 TLS WebSocket."""
    vessels: Dict[str, Dict[str, Any]] = {}
    ctx = get_ssl_context() or ssl.create_default_context()
    raw_sock = socket.create_connection(("stream.aisstream.io", 443), timeout=5)
    sock = ctx.wrap_socket(raw_sock, server_hostname="stream.aisstream.io")
    try:
        ws_key = base64.b64encode(os.urandom(16)).decode("ascii")
        handshake = (
            "GET /v0/stream HTTP/1.1\r\n"
            "Host: stream.aisstream.io\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {ws_key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(handshake.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = sock.recv(4096)
            if not chunk:
                return []
            buf += chunk
        header_end = buf.index(b"\r\n\r\n") + 4
        headers_text = buf[:header_end].decode("latin-1", errors="ignore")
        if "101" not in headers_text.splitlines()[0]:
            return []
        extra = buf[header_end:]

        sub_msg = json.dumps(
            {
                "APIKey": api_key,
                "BoundingBoxes": [[[-90, -180], [90, 180]]],
                "FilterMessageTypes": ["PositionReport"],
            }
        ).encode("utf-8")
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(sub_msg))
        n = len(sub_msg)
        if n < 126:
            frame_hdr = struct.pack("!BB", 0x81, 0x80 | n)
        else:
            frame_hdr = struct.pack("!BBH", 0x81, 0x80 | 126, n)
        sock.sendall(frame_hdr + mask + masked)
        sock.settimeout(1.0)

        deadline = time.time() + duration_s
        stream_buf = bytearray(extra)
        while time.time() < deadline and len(vessels) < limit:
            while len(stream_buf) >= 2:
                b0, b1 = stream_buf[0], stream_buf[1]
                opcode = b0 & 0x0F
                plen = b1 & 0x7F
                idx = 2
                if plen == 126:
                    if len(stream_buf) < 4:
                        break
                    plen = struct.unpack("!H", stream_buf[2:4])[0]
                    idx = 4
                elif plen == 127:
                    if len(stream_buf) < 10:
                        break
                    plen = struct.unpack("!Q", stream_buf[2:10])[0]
                    idx = 10
                if len(stream_buf) < idx + plen:
                    break
                payload = bytes(stream_buf[idx : idx + plen])
                del stream_buf[: idx + plen]
                if opcode == 0x8:
                    return list(vessels.values())
                if opcode == 0x1:
                    try:
                        msg = json.loads(payload.decode("utf-8", errors="ignore"))
                        meta = msg.get("MetaData") or {}
                        pos = (msg.get("Message") or {}).get("PositionReport") or {}
                        mmsi = str(meta.get("MMSI") or pos.get("UserID") or "").strip()
                        lat = pos.get("Latitude") if pos.get("Latitude") is not None else meta.get("latitude")
                        lon = pos.get("Longitude") if pos.get("Longitude") is not None else meta.get("longitude")
                        if not mmsi or lat is None or lon is None:
                            continue
                        vessels[mmsi] = {
                            "id": f"ais-{mmsi}",
                            "mmsi": mmsi,
                            "name": (meta.get("ShipName") or f"Vessel {mmsi}").strip(),
                            "lat": round(float(lat), 5),
                            "lon": round(float(lon), 5),
                            "sog_kn": pos.get("Sog"),
                            "cog_deg": pos.get("Cog"),
                            "kind": "vessel",
                            "source": "aisstream.io",
                        }
                    except Exception:
                        continue
            try:
                chunk = sock.recv(4096)
                if not chunk:
                    break
                stream_buf.extend(chunk)
            except socket.timeout:
                continue
    except Exception:
        pass
    finally:
        try:
            sock.close()
        except Exception:
            pass
    return list(vessels.values())


def _fetch_digitraffic_ais(limit: int = 45) -> List[Dict[str, Any]]:
    """Fetch open live vessel AIS locations from Finnish Digitraffic (free, zero-key)."""
    url = "https://meri.digitraffic.fi/api/ais/v1/locations"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "LocationDetectorHUD/2.1",
            "Accept": "application/geo+json",
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=7, context=get_ssl_context()) as resp:
        raw_bytes = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            raw_bytes = gzip.decompress(raw_bytes)
        raw = json.loads(raw_bytes.decode("utf-8"))
    items: List[Dict[str, Any]] = []
    for feat in raw.get("features") or []:
        coords = (feat.get("geometry") or {}).get("coordinates") or []
        props = feat.get("properties") or {}
        if len(coords) < 2:
            continue
        sog = props.get("sog")
        if sog is not None and float(sog) < 0.5:
            continue
        mmsi = str(feat.get("mmsi") or props.get("mmsi") or len(items))
        items.append(
            {
                "id": f"ais-{mmsi}",
                "mmsi": mmsi,
                "name": f"MMSI {mmsi}",
                "lat": round(float(coords[1]), 5),
                "lon": round(float(coords[0]), 5),
                "sog_kn": sog,
                "cog_deg": props.get("cog"),
                "kind": "vessel",
                "source": "digitraffic-ais",
            }
        )
        if len(items) >= limit:
            break
    return items


def get_maritime() -> List[Dict[str, Any]]:
    """Return global maritime chokepoints, major UN/LOCODE ports, and live AIS vessel telemetry."""
    items = list(MARITIME_CHOKEPOINTS)
    try:
        with _DB_LOCK:
            with closing(_connect()) as conn:
                rows = conn.execute(
                    """
                    SELECT locode, country_code, name, lat, lon
                    FROM ports
                    ORDER BY CASE WHEN country_code IN ('CN','SG','US','NL','AE','IN','JP','KR','GB','DE','BR','EG','PA') THEN 0 ELSE 1 END,
                             locode ASC
                    LIMIT 140
                    """
                ).fetchall()
        for r in rows:
            items.append(
                {
                    "id": r["locode"],
                    "name": f"{r['name']} ({r['country_code']})",
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                    "kind": "port",
                    "source": "un-locode",
                }
            )
    except Exception:
        pass

    vessels: List[Dict[str, Any]] = []
    ais_src = "none"
    if time.time() < _MARITIME_LIVE_CACHE["expires"] and _MARITIME_LIVE_CACHE["items"]:
        vessels = _MARITIME_LIVE_CACHE["items"]
        ais_src = vessels[0].get("source", "ais")
    else:
        api_key = os.getenv("AISSTREAM_API_KEY", "").strip()
        if api_key:
            vessels = _fetch_aisstream_vessels(api_key)
            if vessels:
                ais_src = "aisstream.io"
        if not vessels and os.getenv("DISABLE_LIVE_AIS_FALLBACK") != "1":
            try:
                vessels = _fetch_digitraffic_ais(limit=45)
                if vessels:
                    ais_src = "digitraffic-ais"
            except Exception:
                vessels = []
        if vessels:
            _MARITIME_LIVE_CACHE["items"] = vessels
            _MARITIME_LIVE_CACHE["expires"] = time.time() + 180

    items.extend(vessels)
    notice = None
    if not ais_configured():
        notice = (
            "AISStream key unset (set AISSTREAM_API_KEY for global vessels); "
            + ("showing open Digitraffic AIS vessels + ports" if vessels else "showing maritime corridors & ports")
        )
    record_layer_meta(
        "maritime",
        source=f"un-locode+chokepoints+{ais_src}" if vessels else "un-locode+chokepoints",
        status="live",
        attribution="UN/LOCODE Ports, Maritime Chokepoints & Open AIS",
        cached=False,
        notice=notice,
    )
    return items


def get_cctv_feeds(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    radius_km: Optional[float] = None,
) -> List[Dict[str, Any]]:
    """Return SQLite-backed public live webcam directory with optional spatial filtering."""
    items = query_cctv_feeds(lat=lat, lon=lon, radius_km=radius_km, limit=150)
    record_layer_meta(
        "cctv",
        source="sqlite-public-directory",
        status="live",
        attribution="Public Webcam Directory",
        cached=False,
    )
    return items


_WEATHER_STATIONS = [
    {"city": "New Delhi", "lat": 28.61, "lon": 77.21},
    {"city": "Mumbai", "lat": 19.08, "lon": 72.88},
    {"city": "Bengaluru", "lat": 12.97, "lon": 77.59},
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
    {"city": "Dubai", "lat": 25.20, "lon": 55.27},
    {"city": "Toronto", "lat": 43.65, "lon": -79.38},
    {"city": "Nairobi", "lat": -1.29, "lon": 36.82},
]


def _get_weather_sample_stations(limit: int = 24) -> List[Dict[str, Any]]:
    """Select geographically spread stations from GeoNames SQLite (with curated fallback)."""
    try:
        cities = query_cities(limit=120, min_pop=1000000)
        if cities:
            selected: List[Dict[str, Any]] = []
            seen_cells = set()
            for c in cities:
                cell = (round(float(c["lat"]) / 10.0), round(float(c["lon"]) / 10.0))
                if cell in seen_cells:
                    continue
                seen_cells.add(cell)
                selected.append(
                    {
                        "city": c["name"],
                        "lat": round(float(c["lat"]), 2),
                        "lon": round(float(c["lon"]), 2),
                    }
                )
                if len(selected) >= limit:
                    break
            if len(selected) >= 8:
                return selected
    except Exception:
        pass
    return _WEATHER_STATIONS[:limit]


_WEATHER_GRID_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}


def get_weather_grid() -> List[Dict[str, Any]]:
    """Fetch live temperature, wind speed/direction & rain across global hubs (Open-Meteo batch, cached 300s)."""
    if time.time() < _WEATHER_GRID_CACHE["expires"] and _WEATHER_GRID_CACHE["items"]:
        record_layer_meta(
            "weather_grid",
            source="open-meteo",
            status="cached",
            attribution="Open-Meteo Live Weather",
            cached=True,
        )
        return _WEATHER_GRID_CACHE["items"]

    stations = _get_weather_sample_stations(limit=24)
    lats = ",".join(str(s["lat"]) for s in stations)
    lons = ",".join(str(s["lon"]) for s in stations)
    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode(
        {
            "latitude": lats,
            "longitude": lons,
            "current": "temperature_2m,wind_speed_10m,wind_direction_10m,precipitation",
        }
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/1.0"})
        with urllib.request.urlopen(req, timeout=8, context=get_ssl_context()) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        rows = raw if isinstance(raw, list) else [raw]
        items: List[Dict[str, Any]] = []
        for st, payload in zip(stations, rows):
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
        record_layer_meta(
            "weather_grid",
            source="open-meteo",
            status="live",
            attribution="Open-Meteo Live Weather",
            cached=False,
        )
        return items
    except Exception:
        record_layer_meta(
            "weather_grid",
            source="open-meteo",
            status="degraded",
            attribution="Open-Meteo Live Weather",
            cached=bool(_WEATHER_GRID_CACHE["items"]),
            notice="Open-Meteo wind grid temporarily unavailable",
        )
        return _WEATHER_GRID_CACHE["items"]


_AIR_QUALITY_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}
_OUTAGES_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}
_DISASTERS_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}
_CYCLONES_CACHE: Dict[str, Any] = {"expires": 0.0, "items": []}


def get_air_quality_grid() -> List[Dict[str, Any]]:
    """Fetch live PM2.5, PM10, and AQI across global weather stations via Open-Meteo (cached 600s)."""
    if time.time() < _AIR_QUALITY_CACHE["expires"] and _AIR_QUALITY_CACHE["items"]:
        record_layer_meta(
            "air_quality",
            source="open-meteo-aq",
            status="cached",
            attribution="Open-Meteo Air Quality",
            cached=True,
        )
        return _AIR_QUALITY_CACHE["items"]

    stations = _get_weather_sample_stations(limit=24)
    lats = ",".join(str(s["lat"]) for s in stations)
    lons = ",".join(str(s["lon"]) for s in stations)
    url = "https://air-quality-api.open-meteo.com/v1/air-quality?" + urllib.parse.urlencode(
        {
            "latitude": lats,
            "longitude": lons,
            "current": "pm2_5,pm10,european_aqi,us_aqi",
        }
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.1"})
        with urllib.request.urlopen(req, timeout=8, context=get_ssl_context()) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        rows = raw if isinstance(raw, list) else [raw]
        items: List[Dict[str, Any]] = []
        for st, payload in zip(stations, rows):
            cur = payload.get("current") or {}
            items.append(
                {
                    "city": st["city"],
                    "lat": st["lat"],
                    "lon": st["lon"],
                    "pm2_5": cur.get("pm2_5"),
                    "pm10": cur.get("pm10"),
                    "european_aqi": cur.get("european_aqi"),
                    "us_aqi": cur.get("us_aqi"),
                    "source": "open-meteo-aq",
                }
            )
        _AIR_QUALITY_CACHE["items"] = items
        _AIR_QUALITY_CACHE["expires"] = time.time() + 600
        record_layer_meta(
            "air_quality",
            source="open-meteo-aq",
            status="live",
            attribution="Open-Meteo Air Quality",
            cached=False,
        )
        return items
    except Exception:
        record_layer_meta(
            "air_quality",
            source="open-meteo-aq",
            status="degraded",
            attribution="Open-Meteo Air Quality",
            cached=bool(_AIR_QUALITY_CACHE["items"]),
            notice="Open-Meteo Air Quality feed temporarily unavailable",
        )
        return _AIR_QUALITY_CACHE["items"]


def get_internet_outages(limit: int = 80) -> List[Dict[str, Any]]:
    """Fetch country-level internet outages from Cloudflare Radar (optional token) + Georgia Tech IODA."""
    cf_tok_set = cloudflare_radar_configured()
    if time.time() < _OUTAGES_CACHE["expires"] and _OUTAGES_CACHE["items"]:
        record_layer_meta(
            "outages",
            source="cloudflare+ioda" if cf_tok_set else "ioda-v2",
            status="cached",
            attribution="Georgia Tech IODA v2" + (" + Cloudflare Radar" if cf_tok_set else ""),
            cached=True,
            notice=None
            if cf_tok_set
            else "Cloudflare Radar token unconfigured (set CLOUDFLARE_RADAR_TOKEN env var); showing Georgia Tech IODA alerts",
        )
        return _OUTAGES_CACHE["items"][:limit]

    items: List[Dict[str, Any]] = []
    seen_keys = set()
    countries_by_iso2: Dict[str, Dict[str, Any]] = {}
    try:
        countries_by_iso2 = {c["iso2"]: c for c in get_countries()}
    except Exception:
        pass

    cf_token = os.getenv("CLOUDFLARE_RADAR_TOKEN", "").strip()
    cf_used = False
    cf_notice: Optional[str] = None
    if cf_token:
        try:
            cf_url = "https://api.cloudflare.com/client/v4/radar/annotations/outages?dateRange=7d&limit=40"
            cf_req = urllib.request.Request(
                cf_url,
                headers={
                    "User-Agent": "LocationDetectorHUD/2.1",
                    "Authorization": f"Bearer {cf_token}",
                },
            )
            with urllib.request.urlopen(cf_req, timeout=8, context=get_ssl_context()) as resp:
                cf_raw = json.loads(resp.read().decode("utf-8"))
            annotations = (cf_raw.get("result") or {}).get("annotations") or []
            for ann in annotations:
                locs = ann.get("locations") or []
                for iso2 in locs:
                    code = str(iso2 or "").upper()
                    c = countries_by_iso2.get(code)
                    if not c or f"cf:{code}" in seen_keys:
                        continue
                    seen_keys.add(f"cf:{code}")
                    cf_used = True
                    items.append(
                        {
                            "id": f"cf-{ann.get('id', code)}",
                            "country": c["name"],
                            "iso2": code,
                            "lat": float(c["lat"]),
                            "lon": float(c["lon"]),
                            "level": "critical",
                            "datasource": (ann.get("outage") or {}).get("outageType") or "cloudflare-radar",
                            "description": ann.get("description") or ann.get("eventType") or "Outage",
                            "source": "cloudflare-radar",
                        }
                    )
        except Exception:
            cf_notice = "Cloudflare Radar token rejected or unreachable; showing IODA live outage alerts"
    else:
        cf_notice = "Cloudflare Radar token unconfigured (set CLOUDFLARE_RADAR_TOKEN env var); showing Georgia Tech IODA alerts"

    now = int(time.time())
    url = "https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?" + urllib.parse.urlencode(
        {
            "entityType": "country",
            "from": str(now - 86400),
            "until": str(now),
            "limit": "120",
        }
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.1"})
        with urllib.request.urlopen(req, timeout=10, context=get_ssl_context()) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        for alert in raw.get("data") or []:
            entity = alert.get("entity") or {}
            iso2 = str(entity.get("code") or "").upper()
            level = str(alert.get("level") or "normal").lower()
            if not iso2 or iso2 not in countries_by_iso2 or level == "normal":
                continue
            if f"ioda:{iso2}" in seen_keys or f"cf:{iso2}" in seen_keys:
                continue
            seen_keys.add(f"ioda:{iso2}")
            c = countries_by_iso2[iso2]
            items.append(
                {
                    "id": f"ioda-{iso2}-{alert.get('time', '')}",
                    "country": c["name"],
                    "iso2": iso2,
                    "lat": float(c["lat"]),
                    "lon": float(c["lon"]),
                    "level": level,
                    "datasource": alert.get("datasource") or "ioda",
                    "value": alert.get("value"),
                    "history_value": alert.get("historyValue"),
                    "source": "ioda-v2",
                }
            )
            if len(items) >= limit:
                break
        _OUTAGES_CACHE["items"] = items[:limit]
        _OUTAGES_CACHE["expires"] = time.time() + 300
        record_layer_meta(
            "outages",
            source="cloudflare+ioda" if cf_used else "ioda-v2",
            status="live",
            attribution="Georgia Tech IODA v2" + (" + Cloudflare Radar" if cf_used else ""),
            cached=False,
            notice=cf_notice,
        )
        return _OUTAGES_CACHE["items"]
    except Exception:
        record_layer_meta(
            "outages",
            source="cloudflare-radar" if cf_used else "ioda-v2",
            status="degraded",
            attribution="Georgia Tech IODA v2 + Cloudflare Radar",
            cached=bool(_OUTAGES_CACHE["items"]),
            notice=cf_notice or "Outage telemetry feed temporarily unreachable",
        )
        if items:
            return items[:limit]
        return _OUTAGES_CACHE["items"]


def get_disasters(limit: int = 35) -> List[Dict[str, Any]]:
    """Fetch active humanitarian & natural disasters from GDACS + ReliefWeb API v2 (appname env var)."""
    rw_app = os.getenv("RELIEFWEB_APPNAME", "").strip()
    if time.time() < _DISASTERS_CACHE["expires"] and _DISASTERS_CACHE["items"]:
        record_layer_meta(
            "disasters",
            source="gdacs+reliefweb-v2" if rw_app else "gdacs",
            status="cached",
            attribution="UN GDACS" + (" & ReliefWeb API v2" if rw_app else ""),
            cached=True,
            notice=None
            if rw_app
            else "ReliefWeb API v2 unconfigured (set RELIEFWEB_APPNAME env var); showing UN GDACS alerts",
        )
        return _DISASTERS_CACHE["items"][:limit]

    items: List[Dict[str, Any]] = []
    try:
        req = urllib.request.Request(
            "https://www.gdacs.org/xml/rss.xml",
            headers={"User-Agent": "LocationDetectorHUD/2.1"},
        )
        with urllib.request.urlopen(req, timeout=8, context=get_ssl_context()) as resp:
            root = ET.fromstring(resp.read())
        ns = {
            "georss": "http://www.georss.org/georss",
            "gdacs": "http://www.gdacs.org",
        }
        for node in root.findall(".//item")[:limit]:
            pt = (node.findtext("georss:point", default="", namespaces=ns) or "").strip().split()
            if len(pt) < 2:
                continue
            try:
                lat, lon = float(pt[0]), float(pt[1])
            except ValueError:
                continue
            items.append(
                {
                    "id": node.findtext("guid") or f"gdacs-{len(items)}",
                    "title": (node.findtext("title") or "GDACS Alert").strip(),
                    "event_type": (node.findtext("gdacs:eventtype", default="", namespaces=ns) or "").strip(),
                    "alert_level": (node.findtext("gdacs:alertlevel", default="", namespaces=ns) or "").strip(),
                    "country": (node.findtext("gdacs:country", default="", namespaces=ns) or "").strip(),
                    "link": (node.findtext("link") or "").strip(),
                    "lat": lat,
                    "lon": lon,
                    "source": "gdacs",
                }
            )
    except Exception:
        pass

    rw_used = False
    rw_notice: Optional[str] = None
    if rw_app:
        try:
            rw_url = "https://api.reliefweb.int/v2/disasters?" + urllib.parse.urlencode(
                {"appname": rw_app, "limit": "15", "preset": "latest"}
            )
            req = urllib.request.Request(rw_url, headers={"User-Agent": "LocationDetectorHUD/2.1"})
            with urllib.request.urlopen(req, timeout=8, context=get_ssl_context()) as resp:
                rw_raw = json.loads(resp.read().decode("utf-8"))
            countries_by_name = {c["name"].lower(): c for c in get_countries()}
            for d in rw_raw.get("data") or []:
                fields = d.get("fields") or {}
                cname = ""
                if isinstance(fields.get("country"), list) and fields["country"]:
                    cname = str(fields["country"][0].get("name") or "")
                cmeta = countries_by_name.get(cname.lower())
                if cmeta:
                    rw_used = True
                    items.append(
                        {
                            "id": f"rw-{d.get('id')}",
                            "title": fields.get("name") or "Disaster",
                            "event_type": (fields.get("type") or [{}])[0].get("name", ""),
                            "alert_level": fields.get("status") or "alert",
                            "country": cmeta["name"],
                            "link": fields.get("url") or "",
                            "lat": float(cmeta["lat"]),
                            "lon": float(cmeta["lon"]),
                            "source": "reliefweb-v2",
                        }
                    )
        except Exception:
            rw_notice = "ReliefWeb API v2 unavailable/rejected appname; showing UN GDACS alerts"
    else:
        rw_notice = "ReliefWeb API v2 unconfigured (set RELIEFWEB_APPNAME env var); showing UN GDACS alerts"

    if items:
        _DISASTERS_CACHE["items"] = items[:limit]
        _DISASTERS_CACHE["expires"] = time.time() + 300
        record_layer_meta(
            "disasters",
            source="gdacs+reliefweb-v2" if rw_used else "gdacs",
            status="live",
            attribution="UN GDACS" + (" & ReliefWeb API v2" if rw_used else ""),
            cached=False,
            notice=rw_notice,
        )
    else:
        record_layer_meta(
            "disasters",
            source="gdacs",
            status="degraded",
            attribution="UN GDACS & ReliefWeb API v2",
            cached=bool(_DISASTERS_CACHE["items"]),
            notice=rw_notice or "Disaster feeds temporarily unreachable.",
        )
    return _DISASTERS_CACHE["items"]


def get_cyclones(limit: int = 20) -> List[Dict[str, Any]]:
    """Fetch active tropical cyclones from NOAA NHC + UN GDACS tropical cyclone alerts (cached 300s)."""
    if time.time() < _CYCLONES_CACHE["expires"] and _CYCLONES_CACHE["items"]:
        record_layer_meta(
            "cyclones",
            source="nhc+gdacs",
            status="cached",
            attribution="NOAA National Hurricane Center + UN GDACS",
            cached=True,
        )
        return _CYCLONES_CACHE["items"][:limit]

    items: List[Dict[str, Any]] = []
    seen = set()
    try:
        req = urllib.request.Request(
            "https://www.nhc.noaa.gov/CurrentStorms.json",
            headers={"User-Agent": "LocationDetectorHUD/2.1"},
        )
        with urllib.request.urlopen(req, timeout=7, context=get_ssl_context()) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        for storm in raw.get("activeStorms") or []:
            lat = storm.get("latitudeNumeric")
            lon = storm.get("longitudeNumeric")
            if lat is None or lon is None:
                continue
            sid = str(storm.get("id") or storm.get("binNumber") or len(items))
            seen.add(sid)
            items.append(
                {
                    "id": f"nhc-{sid}",
                    "name": storm.get("name") or "Active Storm",
                    "classification": storm.get("classification") or "Tropical Cyclone",
                    "intensity_kt": storm.get("intensity"),
                    "pressure_mb": storm.get("pressure"),
                    "movement": storm.get("movementDir"),
                    "lat": float(lat),
                    "lon": float(lon),
                    "source": "noaa-nhc",
                }
            )
    except Exception:
        pass

    try:
        for d in get_disasters(limit=35):
            if str(d.get("event_type") or "").upper() == "TC" and d.get("id") not in seen:
                items.append(
                    {
                        "id": d["id"],
                        "name": d.get("title") or "Tropical Cyclone",
                        "classification": "TC",
                        "alert_level": d.get("alert_level"),
                        "country": d.get("country"),
                        "lat": float(d["lat"]),
                        "lon": float(d["lon"]),
                        "source": d.get("source") or "gdacs",
                    }
                )
    except Exception:
        pass

    _CYCLONES_CACHE["items"] = items[:limit]
    _CYCLONES_CACHE["expires"] = time.time() + 300
    record_layer_meta(
        "cyclones",
        source="nhc+gdacs",
        status="live",
        attribution="NOAA National Hurricane Center + UN GDACS",
        cached=False,
    )
    return _CYCLONES_CACHE["items"]


def refresh_all_snapshots() -> Dict[str, int]:
    """Fetch all backend OSINT feeds and persist latest snapshots to SQLite."""
    init_db()
    sync_countries(force=False)
    feeds = {
        "earthquakes": get_earthquakes,
        "satellites": get_satellites,
        "flights": get_flights,
        "mil_flights": get_mil_flights,
        "metar": get_metar_reports,
        "wildfires": get_eonet_events,
        "disasters": get_disasters,
        "cyclones": get_cyclones,
        "news": get_gdelt_incidents,
        "live_news": get_live_news,
        "cables": get_submarine_cables,
        "landing_points": get_cable_landing_points,
        "hubs": get_hubs,
        "capitals": get_capitals,
        "cities": get_cities,
        "maritime": get_maritime,
        "cctv": get_cctv_feeds,
        "weather_grid": get_weather_grid,
        "air_quality": get_air_quality_grid,
        "space_weather": get_space_weather,
        "ixps": get_ixps,
        "outages": get_internet_outages,
        "power_plants": get_power_plants,
        "countries": get_countries,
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
    "bengaluru": ("Bengaluru", 12.97, 77.59),
    "bangalore": ("Bengaluru", 12.97, 77.59),
    "chennai": ("Chennai", 13.08, 80.27),
    "kolkata": ("Kolkata", 22.57, 88.36),
    "hyderabad": ("Hyderabad", 17.39, 78.49),
    "pune": ("Pune", 18.52, 73.86),
    "ahmedabad": ("Ahmedabad", 23.02, 72.57),
    "kashmir": ("Jammu & Kashmir", 34.08, 74.80),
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


_CASE_SENSITIVE_ACRONYMS: List[Tuple[re.Pattern[str], str, float, float]] = [
    (re.compile(r"\bU\.?S\.?\b"), "United States", 38.90, -77.04),
    (re.compile(r"\bU\.?K\.?\b"), "United Kingdom", 51.51, -0.13),
    (re.compile(r"\bUAE\b"), "UAE", 25.20, 55.27),
    (re.compile(r"\bEU\b"), "Europe", 50.85, 4.35),
]


def _geocode_headline(text: str) -> Tuple[Optional[str], Optional[float], Optional[float]]:
    """Match a news headline/summary to an approximate country/city coordinate."""
    if not text:
        return None, None, None
    for key, pattern in _PLACE_PATTERNS:
        if pattern.search(text):
            label, lat, lon = _PLACE_LOOKUP[key]
            return label, lat, lon
    for pattern, label, lat, lon in _CASE_SENSITIVE_ACRONYMS:
        if pattern.search(text):
            return label, lat, lon
    city = lookup_city_by_text(text)
    if city is not None:
        return f"{city['name']}, {city['country_code']}", float(city["lat"]), float(city["lon"])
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


def get_live_news(limit: int = 30) -> List[Dict[str, Any]]:
    """Fetch live global news headlines via SQLite-configured RSS feeds (cached 180s).

    Falls back to USGS Significant Events if all RSS feeds are unreachable.
    """
    if time.time() < _LIVE_NEWS_CACHE["expires"] and _LIVE_NEWS_CACHE["items"]:
        return _LIVE_NEWS_CACHE["items"][:limit]

    try:
        db_feeds = [
            (s["name"], s["url"])
            for s in query_news_sources(enabled_only=True)
            if s.get("url")
        ]
    except Exception:
        db_feeds = []
    feed_list = db_feeds or _NEWS_RSS_FEEDS

    collected: List[Dict[str, Any]] = []
    for source_label, feed_url in feed_list:
        try:
            req = urllib.request.Request(feed_url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
            with urllib.request.urlopen(req, timeout=6, context=get_ssl_context()) as resp:
                collected.extend(_parse_rss_items(resp.read(), source_label, limit=8))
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


# ---------------------------------------------------------------------------
# All ~250 Countries & Territories (mledoze/countries + World Bank indicators)
# ---------------------------------------------------------------------------

_COUNTRIES_JSON_URL = "https://raw.githubusercontent.com/mledoze/countries/master/countries.json"
_WB_BULK_POP_URL = "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=350"
_COUNTRIES_TTL_S = 86400  # 24h
_INDICATORS_TTL_S = 7 * 86400  # 7 days


def _fetch_wb_bulk_indicator(indicator: str) -> Dict[str, Tuple[float, str]]:
    """Fetch latest value + year per ISO3 code for one World Bank indicator in a single request."""
    url = (
        f"https://api.worldbank.org/v2/country/all/indicator/{indicator}"
        "?format=json&mrnev=1&per_page=350"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.1"})
        with urllib.request.urlopen(req, timeout=12, context=get_ssl_context()) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        rows = payload[1] if isinstance(payload, list) and len(payload) > 1 else []
        out: Dict[str, Tuple[float, str]] = {}
        for row in rows or []:
            iso3 = str(row.get("countryiso3code") or "").upper()
            val = row.get("value")
            if iso3 and isinstance(val, (int, float)):
                out[iso3] = (float(val), str(row.get("date") or ""))
        return out
    except Exception:
        return {}


def sync_country_indicators_bulk(force: bool = False) -> int:
    """Bulk-populate World Bank GDP, internet %, and population density for all countries in 3 API calls."""
    init_db()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute("SELECT COUNT(*), MAX(fetched_at) FROM country_indicators").fetchone()
    count, last_fetched = int(row[0] or 0), row[1]
    if not force and count >= 150 and last_fetched:
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(last_fetched)).total_seconds()
            if age < _INDICATORS_TTL_S:
                return count
        except ValueError:
            pass

    gdp_map = _fetch_wb_bulk_indicator("NY.GDP.MKTP.CD")
    net_map = _fetch_wb_bulk_indicator("IT.NET.USER.ZS")
    den_map = _fetch_wb_bulk_indicator("EN.POP.DNST")
    all_iso3 = set(gdp_map) | set(net_map) | set(den_map)
    if not all_iso3:
        return count

    now_iso = datetime.now(timezone.utc).isoformat()
    rows = []
    for code in sorted(all_iso3):
        gdp_v, gdp_y = gdp_map.get(code, (None, None))
        net_v, net_y = net_map.get(code, (None, None))
        den_v, den_y = den_map.get(code, (None, None))
        rows.append((code, gdp_v, gdp_y, net_v, net_y, den_v, den_y, now_iso))

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO country_indicators (
                    iso3, gdp_usd, gdp_year, internet_pct, internet_year,
                    pop_density, density_year, fetched_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(iso3) DO UPDATE SET
                    gdp_usd=COALESCE(excluded.gdp_usd, country_indicators.gdp_usd),
                    gdp_year=COALESCE(excluded.gdp_year, country_indicators.gdp_year),
                    internet_pct=COALESCE(excluded.internet_pct, country_indicators.internet_pct),
                    internet_year=COALESCE(excluded.internet_year, country_indicators.internet_year),
                    pop_density=COALESCE(excluded.pop_density, country_indicators.pop_density),
                    density_year=COALESCE(excluded.density_year, country_indicators.density_year),
                    fetched_at=excluded.fetched_at
                """,
                rows,
            )
    return len(rows)


def _fetch_wb_bulk_population() -> Dict[str, int]:
    """Fetch latest population per ISO3 code in a single World Bank API request."""
    try:
        req = urllib.request.Request(_WB_BULK_POP_URL, headers={"User-Agent": "LocationDetectorHUD/2.0"})
        with urllib.request.urlopen(req, timeout=10, context=get_ssl_context()) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        rows = payload[1] if isinstance(payload, list) and len(payload) > 1 else []
        pops: Dict[str, int] = {}
        for row in rows or []:
            iso3 = str(row.get("countryiso3code") or "").upper()
            val = row.get("value")
            if iso3 and isinstance(val, (int, float)):
                pops[iso3] = int(val)
        return pops
    except Exception:
        return {}


def _fetch_wb_indicator(iso3: str, indicator: str) -> Tuple[Optional[float], Optional[str]]:
    """Fetch the most recent non-empty World Bank indicator value for one country."""
    if not iso3:
        return None, None
    url = f"https://api.worldbank.org/v2/country/{urllib.parse.quote(iso3)}/indicator/{indicator}?format=json&mrnev=1"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
        with urllib.request.urlopen(req, timeout=6, context=get_ssl_context()) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        rows = payload[1] if isinstance(payload, list) and len(payload) > 1 else []
        if rows and rows[0].get("value") is not None:
            return float(rows[0]["value"]), str(rows[0].get("date") or "")
    except Exception:
        pass
    return None, None


def sync_countries(force: bool = False) -> int:
    """Sync all ~250 countries/territories into SQLite (cached 24h unless force=True)."""
    init_db()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute("SELECT COUNT(*), MAX(updated_at) FROM countries").fetchone()
    count, last_updated = int(row[0] or 0), row[1]
    if not force and count >= 200 and last_updated:
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(last_updated)).total_seconds()
            if age < _COUNTRIES_TTL_S:
                return count
        except ValueError:
            pass

    try:
        req = urllib.request.Request(_COUNTRIES_JSON_URL, headers={"User-Agent": "LocationDetectorHUD/2.0"})
        with urllib.request.urlopen(req, timeout=12, context=get_ssl_context()) as resp:
            raw_list = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return count

    pops = _fetch_wb_bulk_population()
    now_iso = datetime.now(timezone.utc).isoformat()
    to_insert: List[Tuple[Any, ...]] = []
    for c in raw_list if isinstance(raw_list, list) else []:
        iso2 = str(c.get("cca2") or "").upper().strip()
        latlng = c.get("latlng") or []
        name_obj = c.get("name") or {}
        common = str(name_obj.get("common") or "").strip()
        if not iso2 or not common or len(latlng) < 2:
            continue
        iso3 = str(c.get("cca3") or "").upper().strip()
        caps = c.get("capital") or []
        capital = str(caps[0]) if caps else ""
        currencies = [
            f"{code} ({meta.get('name', code)}{' ' + meta.get('symbol') if meta.get('symbol') else ''})"
            for code, meta in (c.get("currencies") or {}).items()
            if isinstance(meta, dict)
        ]
        languages = [str(v) for v in (c.get("languages") or {}).values()]
        borders = [str(b) for b in (c.get("borders") or [])]
        area = float(c["area"]) if isinstance(c.get("area"), (int, float)) else None
        to_insert.append(
            (
                iso2,
                iso3,
                common,
                str(name_obj.get("official") or common),
                capital,
                float(latlng[0]),
                float(latlng[1]),
                pops.get(iso3),
                area,
                str(c.get("region") or ""),
                str(c.get("subregion") or ""),
                1 if c.get("unMember") else 0,
                json.dumps(currencies),
                json.dumps(languages),
                json.dumps(borders),
                str(c.get("flag") or ""),
                f"https://flagcdn.com/w80/{iso2.lower()}.png",
                now_iso,
            )
        )

    if not to_insert:
        return count

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO countries (
                    iso2, iso3, name, official_name, capital, lat, lon,
                    population, area_km2, region, subregion, un_member,
                    currencies_json, languages_json, borders_json,
                    flag_emoji, flag_url, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(iso2) DO UPDATE SET
                    iso3=excluded.iso3,
                    name=excluded.name,
                    official_name=excluded.official_name,
                    capital=excluded.capital,
                    lat=excluded.lat,
                    lon=excluded.lon,
                    population=COALESCE(excluded.population, countries.population),
                    area_km2=excluded.area_km2,
                    region=excluded.region,
                    subregion=excluded.subregion,
                    un_member=excluded.un_member,
                    currencies_json=excluded.currencies_json,
                    languages_json=excluded.languages_json,
                    borders_json=excluded.borders_json,
                    flag_emoji=excluded.flag_emoji,
                    flag_url=excluded.flag_url,
                    updated_at=excluded.updated_at
                """,
                to_insert,
            )
    sync_country_indicators_bulk(force=force)
    return len(to_insert)


def get_countries() -> List[Dict[str, Any]]:
    """Return slim list of all ~250 countries/territories for fast WebGL rendering."""
    sync_countries(force=False)
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(
                """
                SELECT iso2, iso3, name, capital, lat, lon, population, region, flag_emoji, flag_url
                FROM countries
                ORDER BY COALESCE(population, -1) DESC, name ASC
                """
            ).fetchall()
    return [
        {
            "iso2": r["iso2"],
            "iso3": r["iso3"],
            "name": r["name"],
            "capital": r["capital"],
            "lat": r["lat"],
            "lon": r["lon"],
            "population": r["population"],
            "region": r["region"],
            "flag_emoji": r["flag_emoji"],
            "flag_url": r["flag_url"],
            "source": "mledoze+worldbank",
        }
        for r in rows
    ]


def get_country_indicators(iso3: str) -> Dict[str, Any]:
    """Return World Bank GDP, internet users %, and population density (cached 7 days in SQLite)."""
    code = (iso3 or "").upper().strip()
    if not code:
        return {}
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute(
                "SELECT * FROM country_indicators WHERE iso3 = ?", (code,)
            ).fetchone()
    if row is not None:
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(row["fetched_at"])).total_seconds()
            if age < _INDICATORS_TTL_S:
                return {
                    "gdp_usd": row["gdp_usd"],
                    "gdp_year": row["gdp_year"],
                    "internet_pct": row["internet_pct"],
                    "internet_year": row["internet_year"],
                    "pop_density": row["pop_density"],
                    "density_year": row["density_year"],
                    "source": "worldbank-cached",
                }
        except ValueError:
            pass

    gdp_val, gdp_yr = _fetch_wb_indicator(code, "NY.GDP.MKTP.CD")
    net_val, net_yr = _fetch_wb_indicator(code, "IT.NET.USER.ZS")
    den_val, den_yr = _fetch_wb_indicator(code, "EN.POP.DNST")
    now_iso = datetime.now(timezone.utc).isoformat()
    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.execute(
                """
                INSERT INTO country_indicators (
                    iso3, gdp_usd, gdp_year, internet_pct, internet_year,
                    pop_density, density_year, fetched_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(iso3) DO UPDATE SET
                    gdp_usd=excluded.gdp_usd,
                    gdp_year=excluded.gdp_year,
                    internet_pct=excluded.internet_pct,
                    internet_year=excluded.internet_year,
                    pop_density=excluded.pop_density,
                    density_year=excluded.density_year,
                    fetched_at=excluded.fetched_at
                """,
                (code, gdp_val, gdp_yr, net_val, net_yr, den_val, den_yr, now_iso),
            )
    return {
        "gdp_usd": gdp_val,
        "gdp_year": gdp_yr,
        "internet_pct": round(net_val, 1) if net_val is not None else None,
        "internet_year": net_yr,
        "pop_density": round(den_val, 1) if den_val is not None else None,
        "density_year": den_yr,
        "source": "worldbank-live",
    }


def get_country_detail(code_or_name: str, include_indicators: bool = True) -> Optional[Dict[str, Any]]:
    """Lookup one country by ISO2, ISO3, or name and attach cached World Bank indicators."""
    query = (code_or_name or "").strip()
    if not query:
        return None
    sync_countries(force=False)
    upper = query.upper()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute(
                "SELECT * FROM countries WHERE iso2 = ? OR iso3 = ? OR LOWER(name) = LOWER(?) LIMIT 1",
                (upper, upper, query),
            ).fetchone()
            if row is None:
                row = conn.execute(
                    "SELECT * FROM countries WHERE LOWER(name) LIKE LOWER(?) LIMIT 1",
                    (f"%{query}%",),
                ).fetchone()
    if row is None:
        return None

    detail: Dict[str, Any] = {
        "iso2": row["iso2"],
        "iso3": row["iso3"],
        "name": row["name"],
        "official_name": row["official_name"],
        "capital": row["capital"],
        "lat": row["lat"],
        "lon": row["lon"],
        "population": row["population"],
        "area_km2": row["area_km2"],
        "region": row["region"],
        "subregion": row["subregion"],
        "un_member": bool(row["un_member"]),
        "currencies": json.loads(row["currencies_json"] or "[]"),
        "languages": json.loads(row["languages_json"] or "[]"),
        "borders": json.loads(row["borders_json"] or "[]"),
        "flag_emoji": row["flag_emoji"],
        "flag_url": row["flag_url"],
        "source": "mledoze+worldbank",
    }
    if include_indicators:
        detail["indicators"] = get_country_indicators(row["iso3"])
    return detail


_GEOIP_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}


def lookup_host_geoip(target: str) -> Dict[str, Any]:
    """Resolve a public IP address or hostname/URL to GeoIP & ASN metadata (SSRF-guarded)."""
    raw = (target or "").strip()
    if not raw:
        raise ValueError("target host or IP is required")
    if "://" in raw:
        host = urllib.parse.urlparse(raw).hostname or ""
    else:
        host = raw.split("/")[0].split(":")[0].strip()
    if not host or host.lower() in ("localhost", "0.0.0.0"):
        raise ValueError("Localhost targets are not allowed")

    try:
        addr_infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host: {host}") from exc

    resolved_ip = None
    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError("Private or loopback IP addresses are blocked")
        if resolved_ip is None:
            resolved_ip = ip_str

    if not resolved_ip:
        raise ValueError(f"No valid public IP resolved for {host}")

    now = time.time()
    cached = _GEOIP_CACHE.get(resolved_ip)
    if cached and now < cached[0]:
        return {**cached[1], "host": host, "cached": True}

    url = f"https://ipwho.is/{urllib.parse.quote(resolved_ip)}"
    req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.1"})
    with urllib.request.urlopen(req, timeout=6, context=get_ssl_context()) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not data.get("success", True):
        raise ValueError(data.get("message") or "GeoIP lookup failed")

    conn_info = data.get("connection") or {}
    res = {
        "host": host,
        "ip": resolved_ip,
        "country": data.get("country"),
        "country_code": data.get("country_code"),
        "region": data.get("region"),
        "city": data.get("city"),
        "lat": data.get("latitude"),
        "lon": data.get("longitude"),
        "asn": conn_info.get("asn"),
        "org": conn_info.get("org") or conn_info.get("isp"),
        "timezone": (data.get("timezone") or {}).get("id"),
        "source": "ipwho.is",
        "cached": False,
    }
    _GEOIP_CACHE[resolved_ip] = (now + 3600, res)
    if len(_GEOIP_CACHE) > 256:
        oldest_key = min(_GEOIP_CACHE.items(), key=lambda kv: kv[1][0])[0]
        _GEOIP_CACHE.pop(oldest_key, None)
    return res
