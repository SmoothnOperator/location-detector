"""SQLite geospatial reference datasets (GeoNames, OurAirports, UN/LOCODE, WRI Power Plants, India PIN/RTO).

Populates lightweight, indexed tables inside ``data/geodetector.db`` so the
backend can perform:
- Global city & capital lookups (GeoNames cities15000 + countryInfo + optional IN.zip)
- Global commercial airport & maritime port hubs (OurAirports + UN/LOCODE)
- Global power plant energy infrastructure layer (WRI Global Power Plant Database)
- India 6-digit PIN code & RTO vehicle registration lookups for OCR clue matching
"""

from __future__ import annotations

import csv
import io
import os
import re
import sqlite3
import threading
import urllib.request
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from geo_utils import (
    INDIA_BOUNDS,
    get_ssl_context,
    haversine_km,
    parse_unlocode_coords,
)

DB_PATH = Path(__file__).parent / "data" / "geodetector.db"
_DB_LOCK = threading.RLock()

GEONAMES_CITIES_URL = "https://download.geonames.org/export/dump/cities15000.zip"
GEONAMES_INDIA_URL = "https://download.geonames.org/export/dump/IN.zip"
GEONAMES_COUNTRIES_URL = "https://download.geonames.org/export/dump/countryInfo.txt"
OURAIRPORTS_URL = "https://ourairports.com/data/airports.csv"
UNLOCODE_URL = "https://raw.githubusercontent.com/datasets/un-locode/master/data/code-list.csv"
WRI_POWER_PLANTS_URL = "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv"
INDIA_PINCODES_URL = "https://raw.githubusercontent.com/dropdevrahul/pincodes-india/master/pincode.csv"
INDIA_RTO_URL = "https://raw.githubusercontent.com/kishorek/India-Codes/master/csv/RTO.csv"

_PIN_RE = re.compile(r"\b([1-8]\d{5})\b")
_RTO_RE = re.compile(r"\b([A-Z]{2})[\s\-]?(\d{1,2})\b")

# Fallback India state capitals / metro centers if RTO place lookup needs coarse anchor
_INDIA_STATE_ANCHORS: Dict[str, Tuple[float, float]] = {
    "andaman": (11.6234, 92.7265),
    "andhra pradesh": (16.5062, 80.6480),
    "arunachal pradesh": (27.0844, 93.6053),
    "assam": (26.1445, 91.7362),
    "bihar": (25.5941, 85.1376),
    "chandigarh": (30.7333, 76.7794),
    "chhattisgarh": (21.2514, 81.6296),
    "dadra": (20.2666, 73.0169),
    "daman": (20.3974, 72.8328),
    "delhi": (28.6139, 77.2090),
    "goa": (15.4909, 73.8278),
    "gujarat": (23.0225, 72.5714),
    "haryana": (30.7333, 76.7794),
    "himachal pradesh": (31.1048, 77.1734),
    "jammu": (32.7266, 74.8570),
    "jharkhand": (23.3441, 85.3096),
    "karnataka": (12.9716, 77.5946),
    "kerala": (8.5241, 76.9366),
    "ladakh": (34.1526, 77.5771),
    "lakshadweep": (10.5667, 72.6417),
    "madhya pradesh": (23.2599, 77.4126),
    "maharashtra": (19.0760, 72.8777),
    "manipur": (24.8170, 93.9368),
    "meghalaya": (25.5788, 91.8933),
    "mizoram": (23.7271, 92.7176),
    "nagaland": (25.6751, 94.1086),
    "odisha": (20.2961, 85.8245),
    "orissa": (20.2961, 85.8245),
    "puducherry": (11.9416, 79.8083),
    "punjab": (30.7333, 76.7794),
    "rajasthan": (26.9124, 75.7873),
    "sikkim": (27.3314, 88.6138),
    "tamil nadu": (13.0827, 80.2707),
    "telangana": (17.3850, 78.4867),
    "tripura": (23.8315, 91.2868),
    "uttar pradesh": (26.8467, 80.9462),
    "uttarakhand": (30.3165, 78.0322),
    "west bengal": (22.5726, 88.3639),
}


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_geo_tables(conn: Optional[sqlite3.Connection] = None) -> None:
    """Create geospatial reference tables if missing."""

    def _apply(c: sqlite3.Connection) -> None:
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS geonames_cities (
                geonameid INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                asciiname TEXT NOT NULL,
                country_code TEXT NOT NULL,
                feature_code TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                population INTEGER NOT NULL DEFAULT 0,
                dem_m INTEGER,
                timezone TEXT
            )
            """
        )
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_geonames_name ON geonames_cities(LOWER(asciiname), population DESC)"
        )
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_geonames_country ON geonames_cities(country_code, population DESC)"
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS airports (
                ident TEXT PRIMARY KEY,
                iata_code TEXT,
                icao_code TEXT,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                iso_country TEXT,
                municipality TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                elevation_ft INTEGER
            )
            """
        )
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_airports_kind ON airports(kind, iso_country)"
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS ports (
                locode TEXT PRIMARY KEY,
                country_code TEXT NOT NULL,
                name TEXT NOT NULL,
                subdivision TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS power_plants (
                gppd_idnr TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                country TEXT,
                country_long TEXT,
                primary_fuel TEXT,
                capacity_mw REAL NOT NULL DEFAULT 0,
                lat REAL NOT NULL,
                lon REAL NOT NULL
            )
            """
        )
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_power_cap ON power_plants(capacity_mw DESC)"
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS india_pincodes (
                pincode TEXT PRIMARY KEY,
                office_name TEXT,
                district TEXT,
                state_name TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS india_rto (
                reg_no TEXT PRIMARY KEY,
                place TEXT NOT NULL,
                state TEXT NOT NULL,
                lat REAL,
                lon REAL
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS dataset_sync_meta (
                dataset_name TEXT PRIMARY KEY,
                row_count INTEGER NOT NULL,
                source_url TEXT,
                synced_at TEXT NOT NULL
            )
            """
        )

    if conn is not None:
        _apply(conn)
        return

    with _DB_LOCK:
        with closing(_connect()) as c, c:
            _apply(c)


def _download_bytes(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(
        url, headers={"User-Agent": "LocationDetectorHUD/2.0"}
    )
    with urllib.request.urlopen(req, timeout=timeout, context=get_ssl_context()) as resp:
        return resp.read()


def _record_sync(conn: sqlite3.Connection, name: str, count: int, url: str) -> None:
    conn.execute(
        """
        INSERT INTO dataset_sync_meta (dataset_name, row_count, source_url, synced_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(dataset_name) DO UPDATE SET
            row_count=excluded.row_count,
            source_url=excluded.source_url,
            synced_at=excluded.synced_at
        """,
        (name, count, url, datetime.now(timezone.utc).isoformat()),
    )


def _table_count(table: str) -> int:
    init_geo_tables()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()
            return int(row[0] or 0)


# ---------------------------------------------------------------------------
# Sync Functions (GeoNames, OurAirports, UN/LOCODE, Power Plants, India PIN/RTO)
# ---------------------------------------------------------------------------


def sync_geonames(include_india_full: bool = False) -> int:
    """Download and import GeoNames cities15000 (and optionally full IN.zip) into SQLite."""
    init_geo_tables()
    rows: List[Tuple[Any, ...]] = []

    def _parse_geonames_tsv(raw_text: str, min_pop: int = 0) -> None:
        for line in raw_text.splitlines():
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) < 18:
                continue
            fclass = parts[6]
            fcode = parts[7]
            if fclass not in ("P", "S", "L", "T"):
                continue
            try:
                gid = int(parts[0])
                lat = float(parts[4])
                lon = float(parts[5])
                pop = int(parts[14] or 0)
            except ValueError:
                continue
            if pop < min_pop and fcode not in ("PPLC", "PPLA"):
                continue
            try:
                dem = int(parts[16]) if parts[16] else None
            except ValueError:
                dem = None
            rows.append(
                (
                    gid,
                    parts[1],
                    parts[2] or parts[1],
                    parts[8].upper(),
                    fcode,
                    lat,
                    lon,
                    pop,
                    dem,
                    parts[17] or None,
                )
            )

    data = _download_bytes(GEONAMES_CITIES_URL, timeout=45)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        txt_name = next((n for n in zf.namelist() if n.endswith(".txt")), None)
        if txt_name:
            _parse_geonames_tsv(zf.read(txt_name).decode("utf-8", errors="ignore"))

    if include_india_full:
        in_data = _download_bytes(GEONAMES_INDIA_URL, timeout=60)
        with zipfile.ZipFile(io.BytesIO(in_data)) as zf:
            txt_name = next((n for n in zf.namelist() if n.endswith("IN.txt")), None)
            if txt_name:
                _parse_geonames_tsv(
                    zf.read(txt_name).decode("utf-8", errors="ignore"),
                    min_pop=1000,
                )

    if not rows:
        return 0

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO geonames_cities (
                    geonameid, name, asciiname, country_code, feature_code,
                    lat, lon, population, dem_m, timezone
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(geonameid) DO UPDATE SET
                    name=excluded.name,
                    asciiname=excluded.asciiname,
                    country_code=excluded.country_code,
                    feature_code=excluded.feature_code,
                    lat=excluded.lat,
                    lon=excluded.lon,
                    population=excluded.population,
                    dem_m=excluded.dem_m,
                    timezone=excluded.timezone
                """,
                rows,
            )
            _record_sync(conn, "geonames_cities", len(rows), GEONAMES_CITIES_URL)
    return len(rows)


def sync_airports() -> int:
    """Download OurAirports airports.csv and import major/medium airports into SQLite."""
    init_geo_tables()
    raw_text = _download_bytes(OURAIRPORTS_URL, timeout=45).decode("utf-8", errors="ignore")
    reader = csv.DictReader(io.StringIO(raw_text))
    rows: List[Tuple[Any, ...]] = []
    for r in reader:
        kind = (r.get("type") or "").strip()
        if kind not in ("large_airport", "medium_airport"):
            continue
        ident = (r.get("ident") or "").strip()
        name = (r.get("name") or "").strip()
        if not ident or not name:
            continue
        try:
            lat = float(r["latitude_deg"])
            lon = float(r["longitude_deg"])
        except (KeyError, TypeError, ValueError):
            continue
        elev = None
        try:
            if r.get("elevation_ft"):
                elev = int(float(r["elevation_ft"]))
        except ValueError:
            pass
        rows.append(
            (
                ident,
                (r.get("iata_code") or "").strip() or None,
                (r.get("icao_code") or "").strip() or ident,
                name,
                kind,
                (r.get("iso_country") or "").strip().upper(),
                (r.get("municipality") or "").strip(),
                lat,
                lon,
                elev,
            )
        )

    if not rows:
        return 0

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO airports (
                    ident, iata_code, icao_code, name, kind,
                    iso_country, municipality, lat, lon, elevation_ft
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(ident) DO UPDATE SET
                    iata_code=excluded.iata_code,
                    icao_code=excluded.icao_code,
                    name=excluded.name,
                    kind=excluded.kind,
                    iso_country=excluded.iso_country,
                    municipality=excluded.municipality,
                    lat=excluded.lat,
                    lon=excluded.lon,
                    elevation_ft=excluded.elevation_ft
                """,
                rows,
            )
            _record_sync(conn, "airports", len(rows), OURAIRPORTS_URL)
    return len(rows)


def sync_ports() -> int:
    """Download UN/LOCODE code-list.csv and import geocoded maritime ports into SQLite."""
    init_geo_tables()
    raw_text = _download_bytes(UNLOCODE_URL, timeout=45).decode("utf-8", errors="ignore")
    reader = csv.DictReader(io.StringIO(raw_text))
    rows: List[Tuple[Any, ...]] = []
    for r in reader:
        func = (r.get("Function") or "").strip()
        if not func or func[0] != "1":
            continue
        coords = parse_unlocode_coords(r.get("Coordinates") or "")
        if coords is None:
            continue
        country = (r.get("Country") or "").strip().upper()
        loc = (r.get("Location") or "").strip().upper()
        name = (r.get("NameWoDiacritics") or r.get("Name") or "").strip()
        if not country or not loc or not name:
            continue
        rows.append(
            (
                f"{country}{loc}",
                country,
                name,
                (r.get("Subdivision") or "").strip(),
                coords[0],
                coords[1],
            )
        )

    if not rows:
        return 0

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO ports (locode, country_code, name, subdivision, lat, lon)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(locode) DO UPDATE SET
                    country_code=excluded.country_code,
                    name=excluded.name,
                    subdivision=excluded.subdivision,
                    lat=excluded.lat,
                    lon=excluded.lon
                """,
                rows,
            )
            _record_sync(conn, "ports", len(rows), UNLOCODE_URL)
    return len(rows)


def sync_power_plants() -> int:
    """Download WRI Global Power Plant Database CSV and import into SQLite."""
    init_geo_tables()
    raw_text = _download_bytes(WRI_POWER_PLANTS_URL, timeout=60).decode(
        "utf-8", errors="ignore"
    )
    reader = csv.DictReader(io.StringIO(raw_text))
    rows: List[Tuple[Any, ...]] = []
    for r in reader:
        gid = (r.get("gppd_idnr") or "").strip()
        name = (r.get("name") or "").strip()
        if not gid or not name:
            continue
        try:
            lat = float(r["latitude"])
            lon = float(r["longitude"])
            cap = float(r.get("capacity_mw") or 0.0)
        except (KeyError, TypeError, ValueError):
            continue
        rows.append(
            (
                gid,
                name,
                (r.get("country") or "").strip().upper(),
                (r.get("country_long") or "").strip(),
                (r.get("primary_fuel") or "Other").strip(),
                round(cap, 2),
                lat,
                lon,
            )
        )

    if not rows:
        return 0

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            conn.executemany(
                """
                INSERT INTO power_plants (
                    gppd_idnr, name, country, country_long,
                    primary_fuel, capacity_mw, lat, lon
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(gppd_idnr) DO UPDATE SET
                    name=excluded.name,
                    country=excluded.country,
                    country_long=excluded.country_long,
                    primary_fuel=excluded.primary_fuel,
                    capacity_mw=excluded.capacity_mw,
                    lat=excluded.lat,
                    lon=excluded.lon
                """,
                rows,
            )
            _record_sync(conn, "power_plants", len(rows), WRI_POWER_PLANTS_URL)
    return len(rows)


def _anchor_rto_coords(
    place: str,
    state: str,
    city_map: Dict[str, Tuple[float, float]],
    district_map: Dict[str, Tuple[float, float]],
) -> Tuple[Optional[float], Optional[float]]:
    place_clean = re.sub(r"\(.*?\)", "", place or "").lower()
    for token in re.split(r"[,/&]+", place_clean):
        key = token.strip()
        if not key or key in ("district", "rto", "city", "east", "west", "north", "south"):
            continue
        if key in city_map:
            return city_map[key]
        if key in district_map:
            return district_map[key]

    st_low = (state or "").lower()
    for k, coords in _INDIA_STATE_ANCHORS.items():
        if k in st_low:
            return coords
    return None, None


def sync_india_codes() -> Dict[str, int]:
    """Download India PIN codes (lat/lon) & RTO codes and import into SQLite."""
    init_geo_tables()

    # 1. India PIN codes (aggregate unique 6-digit PINs to clean coordinates)
    pin_text = _download_bytes(INDIA_PINCODES_URL, timeout=60).decode(
        "utf-8", errors="ignore"
    )
    pin_acc: Dict[str, Dict[str, Any]] = {}
    district_acc: Dict[str, List[Tuple[float, float]]] = {}
    for r in csv.DictReader(io.StringIO(pin_text)):
        pin = (r.get("Pincode") or "").strip()
        if not _PIN_RE.fullmatch(pin):
            continue
        try:
            lat = float(r.get("Latitude") or "")
            lon = float(r.get("Longitude") or "")
        except ValueError:
            continue
        if not (
            INDIA_BOUNDS["lat_min"] - 1 <= lat <= INDIA_BOUNDS["lat_max"] + 2
            and INDIA_BOUNDS["lon_min"] - 1 <= lon <= INDIA_BOUNDS["lon_max"] + 1
        ):
            continue
        dist = (r.get("District") or "").strip()
        state = (r.get("StateName") or "").strip()
        office = (r.get("OfficeName") or "").strip()
        entry = pin_acc.get(pin)
        if entry is None:
            pin_acc[pin] = {
                "office": office,
                "district": dist,
                "state": state,
                "lats": [lat],
                "lons": [lon],
            }
        else:
            entry["lats"].append(lat)
            entry["lons"].append(lon)
        if dist:
            district_acc.setdefault(dist.lower(), []).append((lat, lon))

    pin_rows = [
        (
            pin,
            val["office"],
            val["district"],
            val["state"],
            round(sum(val["lats"]) / len(val["lats"]), 5),
            round(sum(val["lons"]) / len(val["lons"]), 5),
        )
        for pin, val in pin_acc.items()
    ]
    district_map = {
        k: (
            round(sum(p[0] for p in pts) / len(pts), 5),
            round(sum(p[1] for p in pts) / len(pts), 5),
        )
        for k, pts in district_acc.items()
    }

    # Build quick India city lookup from geonames_cities if available
    city_map: Dict[str, Tuple[float, float]] = {}
    with _DB_LOCK:
        with closing(_connect()) as conn:
            for row in conn.execute(
                "SELECT LOWER(asciiname) AS nm, lat, lon FROM geonames_cities WHERE country_code = 'IN' ORDER BY population DESC"
            ).fetchall():
                city_map.setdefault(row["nm"], (float(row["lat"]), float(row["lon"])))

    # 2. India RTO registration codes
    rto_text = _download_bytes(INDIA_RTO_URL, timeout=30).decode("utf-8", errors="ignore")
    rto_rows: List[Tuple[Any, ...]] = []
    for r in csv.DictReader(io.StringIO(rto_text)):
        reg = re.sub(r"[^A-Z0-9]", "", (r.get("RegNo") or "").upper())
        place = (r.get("Place") or "").strip()
        state = (r.get("State") or "").strip()
        if not reg or not place:
            continue
        lat, lon = _anchor_rto_coords(place, state, city_map, district_map)
        rto_rows.append((reg, place, state, lat, lon))

    with _DB_LOCK:
        with closing(_connect()) as conn, conn:
            if pin_rows:
                conn.executemany(
                    """
                    INSERT INTO india_pincodes (
                        pincode, office_name, district, state_name, lat, lon
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(pincode) DO UPDATE SET
                        office_name=excluded.office_name,
                        district=excluded.district,
                        state_name=excluded.state_name,
                        lat=excluded.lat,
                        lon=excluded.lon
                    """,
                    pin_rows,
                )
                _record_sync(conn, "india_pincodes", len(pin_rows), INDIA_PINCODES_URL)
            if rto_rows:
                conn.executemany(
                    """
                    INSERT INTO india_rto (reg_no, place, state, lat, lon)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(reg_no) DO UPDATE SET
                        place=excluded.place,
                        state=excluded.state,
                        lat=COALESCE(excluded.lat, india_rto.lat),
                        lon=COALESCE(excluded.lon, india_rto.lon)
                    """,
                    rto_rows,
                )
                _record_sync(conn, "india_rto", len(rto_rows), INDIA_RTO_URL)

    return {"india_pincodes": len(pin_rows), "india_rto": len(rto_rows)}


def sync_all_geo_datasets(include_india_full: bool = False) -> Dict[str, Any]:
    """Sync all geospatial reference tables into SQLite and return counts."""
    counts: Dict[str, Any] = {}
    counts["geonames_cities"] = sync_geonames(include_india_full=include_india_full)
    counts["airports"] = sync_airports()
    counts["ports"] = sync_ports()
    counts["power_plants"] = sync_power_plants()
    counts.update(sync_india_codes())
    return counts


# ---------------------------------------------------------------------------
# Fast SQLite Query Helpers (Safe Empty Fallbacks Before Initial Sync)
# ---------------------------------------------------------------------------


def query_cities(
    limit: int = 350,
    min_pop: int = 100000,
    country_code: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Return populated cities from GeoNames sorted by population."""
    init_geo_tables()
    clauses = ["population >= ?"]
    params: List[Any] = [int(min_pop)]
    if country_code:
        clauses.append("country_code = ?")
        params.append(country_code.upper().strip())
    sql = (
        "SELECT geonameid, name, asciiname, country_code, feature_code, "
        "lat, lon, population, dem_m, timezone "
        f"FROM geonames_cities WHERE {' AND '.join(clauses)} "
        "ORDER BY population DESC LIMIT ?"
    )
    params.append(max(1, min(2000, int(limit))))
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


def query_world_capitals(limit: int = 260) -> List[Dict[str, Any]]:
    """Return political capitals (PPLC) stored in geonames_cities."""
    init_geo_tables()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(
                """
                SELECT name AS city, country_code AS country, lat, lon, population, timezone
                FROM geonames_cities
                WHERE feature_code = 'PPLC'
                ORDER BY population DESC
                LIMIT ?
                """,
                (max(1, min(300, int(limit))),),
            ).fetchall()
    return [dict(r) for r in rows]


def query_airports_and_ports(
    airport_limit: int = 280, port_limit: int = 140
) -> List[Dict[str, Any]]:
    """Return major commercial airports (large first) and maritime ports."""
    init_geo_tables()
    items: List[Dict[str, Any]] = []
    with _DB_LOCK:
        with closing(_connect()) as conn:
            air_rows = conn.execute(
                """
                SELECT ident, iata_code, name, kind, iso_country, municipality, lat, lon, elevation_ft
                FROM airports
                ORDER BY CASE WHEN kind = 'large_airport' THEN 0 ELSE 1 END,
                         CASE WHEN iata_code IS NOT NULL THEN 0 ELSE 1 END,
                         name ASC
                LIMIT ?
                """,
                (max(1, int(airport_limit)),),
            ).fetchall()
            port_rows = conn.execute(
                """
                SELECT locode, country_code, name, lat, lon
                FROM ports
                ORDER BY country_code ASC, name ASC
                LIMIT ?
                """,
                (max(1, int(port_limit)),),
            ).fetchall()

    for r in air_rows:
        code = r["iata_code"] or r["ident"]
        items.append(
            {
                "id": r["ident"],
                "name": f"{code} — {r['name']}",
                "kind": "airport",
                "airport_type": r["kind"],
                "country": r["iso_country"],
                "lat": float(r["lat"]),
                "lon": float(r["lon"]),
                "elevation_ft": r["elevation_ft"],
                "source": "ourairports",
            }
        )
    for r in port_rows:
        items.append(
            {
                "id": r["locode"],
                "name": f"{r['name']} ({r['locode']})",
                "kind": "port",
                "country": r["country_code"],
                "lat": float(r["lat"]),
                "lon": float(r["lon"]),
                "source": "un-locode",
            }
        )
    return items


def query_metar_airport_icaos(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    limit: int = 32,
) -> List[Dict[str, Any]]:
    """Return valid 4-character ICAO major airports for METAR weather lookup."""
    init_geo_tables()
    safe_limit = max(1, min(60, int(limit)))
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(
                """
                SELECT ident, iata_code, icao_code, name, kind, iso_country, municipality, lat, lon
                FROM airports
                WHERE LENGTH(COALESCE(icao_code, '')) = 4
                  AND icao_code GLOB '[A-Z][A-Z0-9][A-Z0-9][A-Z0-9]'
                  AND kind IN ('large_airport', 'medium_airport')
                ORDER BY CASE WHEN kind = 'large_airport' THEN 0 ELSE 1 END,
                         CASE WHEN iata_code IS NOT NULL THEN 0 ELSE 1 END,
                         name ASC
                LIMIT 350
                """
            ).fetchall()
    out = [
        {
            "icao": r["icao_code"],
            "iata": r["iata_code"],
            "name": r["name"],
            "kind": r["kind"],
            "country": r["iso_country"],
            "municipality": r["municipality"],
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        }
        for r in rows
    ]
    if lat is not None and lon is not None and out:
        out.sort(key=lambda a: haversine_km(float(lat), float(lon), a["lat"], a["lon"]))
    return out[:safe_limit]


def query_power_plants(
    limit: int = 350, min_mw: float = 250.0, primary_fuel: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Return top global power plants by capacity (MW)."""
    init_geo_tables()
    clauses = ["capacity_mw >= ?"]
    params: List[Any] = [float(min_mw)]
    if primary_fuel:
        clauses.append("LOWER(primary_fuel) = LOWER(?)")
        params.append(primary_fuel.strip())
    sql = (
        "SELECT gppd_idnr AS id, name, country, country_long, primary_fuel, "
        "capacity_mw, lat, lon "
        f"FROM power_plants WHERE {' AND '.join(clauses)} "
        "ORDER BY capacity_mw DESC LIMIT ?"
    )
    params.append(max(1, min(1500, int(limit))))
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(sql, params).fetchall()
    return [{**dict(r), "source": "wri-gppd"} for r in rows]


def _lookup_city_with_conn(
    conn: sqlite3.Connection, text: str
) -> Optional[Dict[str, Any]]:
    """Find the most populous GeoNames city matching whole words in text using an open connection."""
    if not text:
        return None
    has_rows = conn.execute("SELECT 1 FROM geonames_cities LIMIT 1").fetchone()
    if has_rows is None:
        return None
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z\.\-\s]{2,28}", text)]
    candidates = set()
    for chunk in words:
        tokens = chunk.strip().split()
        for n in (3, 2, 1):
            for i in range(max(0, len(tokens) - n + 1)):
                phrase = " ".join(tokens[i : i + n]).strip(".,- ")
                if len(phrase) >= 4:
                    candidates.add(phrase.lower())
    if not candidates:
        return None

    best: Optional[Dict[str, Any]] = None
    for cand in sorted(candidates, key=len, reverse=True)[:24]:
        row = conn.execute(
            """
            SELECT name, asciiname, country_code, lat, lon, population, timezone
            FROM geonames_cities
            WHERE LOWER(asciiname) = ? OR LOWER(name) = ?
            ORDER BY population DESC
            LIMIT 1
            """,
            (cand, cand),
        ).fetchone()
        if row is not None:
            d = dict(row)
            if best is None or d["population"] > best["population"]:
                best = d
    return best


def lookup_city_by_text(text: str) -> Optional[Dict[str, Any]]:
    """Find the most populous GeoNames city matching whole words in text."""
    if not text:
        return None
    init_geo_tables()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            return _lookup_city_with_conn(conn, text)


def match_ocr_to_locations(clues: Iterable[str]) -> List[Dict[str, Any]]:
    """Resolve OCR text clues against India PIN codes, RTO vehicle codes, and GeoNames cities."""
    init_geo_tables()
    matches: List[Dict[str, Any]] = []
    seen_keys = set()

    with _DB_LOCK:
        with closing(_connect()) as conn:
            for raw in clues:
                text = str(raw or "").strip()
                if not text:
                    continue

                # 1. 6-digit India PIN code
                for pin in _PIN_RE.findall(text):
                    key = f"pin:{pin}"
                    if key in seen_keys:
                        continue
                    row = conn.execute(
                        "SELECT pincode, office_name, district, state_name, lat, lon FROM india_pincodes WHERE pincode = ?",
                        (pin,),
                    ).fetchone()
                    if row is not None:
                        seen_keys.add(key)
                        matches.append(
                            {
                                "clue": pin,
                                "kind": "india_pincode",
                                "label": f"PIN {row['pincode']} — {row['district']}, {row['state_name']}",
                                "lat": float(row["lat"]),
                                "lon": float(row["lon"]),
                                "confidence": 0.92,
                            }
                        )

                # 2. India RTO plate prefix (e.g. MH12, DL01, KA-05)
                for st_code, num in _RTO_RE.findall(text.upper()):
                    reg = f"{st_code}{num.zfill(2)}"
                    key = f"rto:{reg}"
                    if key in seen_keys:
                        continue
                    row = conn.execute(
                        "SELECT reg_no, place, state, lat, lon FROM india_rto WHERE reg_no = ?",
                        (reg,),
                    ).fetchone()
                    if row is not None and row["lat"] is not None and row["lon"] is not None:
                        seen_keys.add(key)
                        matches.append(
                            {
                                "clue": reg,
                                "kind": "india_rto",
                                "label": f"RTO {row['reg_no']} — {row['place']}, {row['state']}",
                                "lat": float(row["lat"]),
                                "lon": float(row["lon"]),
                                "confidence": 0.85,
                            }
                        )

                # 3. Direct city name match (if geonames synced)
                cleaned = re.sub(r"[^A-Za-z\s\-]", " ", text).strip()
                if len(cleaned) >= 4:
                    city = _lookup_city_with_conn(conn, cleaned)
                    if city is not None:
                        key = f"city:{city['asciiname'].lower()}:{city['country_code']}"
                        if key not in seen_keys:
                            seen_keys.add(key)
                            matches.append(
                                {
                                    "clue": city["name"],
                                    "kind": "geonames_city",
                                    "label": f"{city['name']}, {city['country_code']}",
                                    "lat": float(city["lat"]),
                                    "lon": float(city["lon"]),
                                    "confidence": 0.72,
                                }
                            )
    return matches


def get_geo_dataset_stats() -> Dict[str, Any]:
    """Return row counts and sync timestamps for all SQLite geo reference tables."""
    init_geo_tables()
    tables = [
        "geonames_cities",
        "airports",
        "ports",
        "power_plants",
        "india_pincodes",
        "india_rto",
    ]
    counts: Dict[str, int] = {}
    meta: Dict[str, Any] = {}
    with _DB_LOCK:
        with closing(_connect()) as conn:
            for tbl in tables:
                counts[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0] or 0)
            for row in conn.execute("SELECT * FROM dataset_sync_meta").fetchall():
                meta[row["dataset_name"]] = {
                    "row_count": int(row["row_count"]),
                    "source_url": row["source_url"],
                    "synced_at": row["synced_at"],
                }
    return {"counts": counts, "sync_meta": meta}
