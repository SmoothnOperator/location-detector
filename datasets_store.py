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
import json
import os
import re
import sqlite3
import threading
import urllib.parse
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
INDIA_RAILWAYS_URL = "https://raw.githubusercontent.com/datameet/railways/master/stations.json"

_PIN_RE = re.compile(r"\b([1-8]\d{5})\b")
_RTO_RE = re.compile(r"\b([A-Z]{2})[\s\-]?(\d{1,2})\b")
_STD_RE = re.compile(r"(?:\+91[\s\-]?|(?<![\d.])0)([1-8]\d{1,3})[\s\-]+(\d{5,8})\b")
_RAIL_CTX_RE = re.compile(
    r"\b(?:JN|JUNCTION|RLY|RAILWAY|STATION|TERMINUS|CANTT|EXPRESS|STN)\b",
    re.IGNORECASE,
)
_RAIL_CODE_RE = re.compile(r"\b([A-Z]{2,5})\b")
_HIGHWAY_RE = re.compile(r"\b(NH|SH)[\s\-]?(\d{1,3}[A-Z]?)\b", re.IGNORECASE)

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
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA temp_store=MEMORY;")
        conn.execute("PRAGMA busy_timeout=10000;")
    except sqlite3.Error:
        pass
    return conn


_CURATED_RAIL_STATIONS: List[Tuple[str, str, str, str, float, float]] = [
    ("NDLS", "New Delhi", "Delhi", "NR", 28.6429, 77.2191),
    ("DLI", "Old Delhi Junction", "Delhi", "NR", 28.6619, 77.2280),
    ("NZM", "Hazrat Nizamuddin", "Delhi", "NR", 28.5877, 77.2508),
    ("CSMT", "Chhatrapati Shivaji Maharaj Terminus", "Maharashtra", "CR", 18.9398, 72.8355),
    ("BCT", "Mumbai Central", "Maharashtra", "WR", 18.9696, 72.8193),
    ("LTT", "Lokmanya Tilak Terminus", "Maharashtra", "CR", 19.0694, 72.8919),
    ("PUNE", "Pune Junction", "Maharashtra", "CR", 18.5289, 73.8744),
    ("NGP", "Nagpur Junction", "Maharashtra", "CR", 21.1520, 79.0887),
    ("HWH", "Howrah Junction", "West Bengal", "ER", 22.5839, 88.3426),
    ("SDAH", "Sealdah", "West Bengal", "ER", 22.5667, 88.3709),
    ("MAS", "Puratchi Thalaivar Dr. MGR Central", "Tamil Nadu", "SR", 13.0827, 80.2757),
    ("SBC", "KSR Bengaluru City Junction", "Karnataka", "SWR", 12.9781, 77.5697),
    ("YPR", "Yesvantpur Junction", "Karnataka", "SWR", 13.0238, 77.5504),
    ("SC", "Secunderabad Junction", "Telangana", "SCR", 17.4344, 78.5013),
    ("HYB", "Hyderabad Deccan", "Telangana", "SCR", 17.3924, 78.4682),
    ("ADI", "Ahmedabad Junction", "Gujarat", "WR", 23.0265, 72.6008),
    ("ST", "Surat", "Gujarat", "WR", 21.2052, 72.8407),
    ("BRC", "Vadodara Junction", "Gujarat", "WR", 22.3106, 73.1812),
    ("JP", "Jaipur Junction", "Rajasthan", "NWR", 26.9196, 75.7880),
    ("JU", "Jodhpur Junction", "Rajasthan", "NWR", 26.2845, 73.0221),
    ("LKO", "Lucknow Charbagh", "Uttar Pradesh", "NR", 26.8317, 80.9219),
    ("CNB", "Kanpur Central", "Uttar Pradesh", "NCR", 26.4539, 80.3512),
    ("PRYJ", "Prayagraj Junction", "Uttar Pradesh", "NCR", 25.4461, 81.8342),
    ("BSB", "Varanasi Junction", "Uttar Pradesh", "NR", 25.3274, 82.9866),
    ("AGC", "Agra Cantt", "Uttar Pradesh", "NCR", 27.1575, 77.9896),
    ("PNBE", "Patna Junction", "Bihar", "ECR", 25.6033, 85.1371),
    ("BPL", "Bhopal Junction", "Madhya Pradesh", "WCR", 23.2683, 77.4126),
    ("INDB", "Indore Junction", "Madhya Pradesh", "WR", 22.7170, 75.8685),
    ("ASR", "Amritsar Junction", "Punjab", "NR", 31.6331, 74.8673),
    ("CDG", "Chandigarh Junction", "Chandigarh", "NR", 30.7016, 76.8214),
    ("GHY", "Guwahati", "Assam", "NFR", 26.1818, 91.7506),
    ("BBS", "Bhubaneswar", "Odisha", "ECoR", 20.2669, 85.8436),
    ("VSKP", "Visakhapatnam Junction", "Andhra Pradesh", "ECoR", 17.7219, 83.2895),
    ("ERS", "Ernakulam Junction", "Kerala", "SR", 9.9693, 76.2907),
    ("TVC", "Thiruvananthapuram Central", "Kerala", "SR", 8.4875, 76.9525),
]

_CURATED_STD_CODES: List[Tuple[str, str, str, float, float]] = [
    ("11", "New Delhi", "Delhi", 28.6139, 77.2090),
    ("22", "Mumbai", "Maharashtra", 19.0760, 72.8777),
    ("33", "Kolkata", "West Bengal", 22.5726, 88.3639),
    ("44", "Chennai", "Tamil Nadu", 13.0827, 80.2707),
    ("80", "Bengaluru", "Karnataka", 12.9716, 77.5946),
    ("40", "Hyderabad", "Telangana", 17.3850, 78.4867),
    ("20", "Pune", "Maharashtra", 18.5204, 73.8567),
    ("79", "Ahmedabad", "Gujarat", 23.0225, 72.5714),
    ("141", "Jaipur", "Rajasthan", 26.9124, 75.7873),
    ("522", "Lucknow", "Uttar Pradesh", 26.8467, 80.9462),
    ("512", "Kanpur", "Uttar Pradesh", 26.4499, 80.3319),
    ("172", "Chandigarh", "Chandigarh", 30.7333, 76.7794),
    ("484", "Kochi", "Kerala", 9.9312, 76.2673),
    ("471", "Thiruvananthapuram", "Kerala", 8.5241, 76.9366),
    ("712", "Nagpur", "Maharashtra", 21.1458, 79.0882),
    ("755", "Bhopal", "Madhya Pradesh", 23.2599, 77.4126),
    ("731", "Indore", "Madhya Pradesh", 22.7196, 75.8577),
    ("612", "Patna", "Bihar", 25.5941, 85.1376),
    ("674", "Bhubaneswar", "Odisha", 20.2961, 85.8245),
    ("361", "Guwahati", "Assam", 26.1445, 91.7362),
    ("891", "Visakhapatnam", "Andhra Pradesh", 17.6868, 83.2185),
    ("422", "Coimbatore", "Tamil Nadu", 11.0168, 76.9558),
    ("261", "Surat", "Gujarat", 21.1702, 72.8311),
    ("265", "Vadodara", "Gujarat", 22.3072, 73.1812),
    ("161", "Ludhiana", "Punjab", 30.9010, 75.8573),
    ("183", "Amritsar", "Punjab", 31.6340, 74.8723),
    ("542", "Varanasi", "Uttar Pradesh", 25.3176, 82.9739),
    ("562", "Agra", "Uttar Pradesh", 27.1767, 78.0081),
    ("135", "Dehradun", "Uttarakhand", 30.3165, 78.0322),
    ("194", "Srinagar", "Jammu and Kashmir", 34.0837, 74.7973),
    ("651", "Ranchi", "Jharkhand", 23.3441, 85.3096),
    ("771", "Raipur", "Chhattisgarh", 21.2514, 81.6296),
    ("832", "Panaji", "Goa", 15.4909, 73.8278),
]

_CURATED_CCTV_FEEDS: List[Tuple[str, str, str, str, str, float, float, str, str]] = [
    ("nyc-times-sq", "Times Square Live (NYC)", "New York", "US", "city-cam", 40.758, -73.9855, "https://www.earthcam.com/usa/newyork/timessquare/", "public-directory"),
    ("london-abbey", "Abbey Road Crossing (London)", "London", "GB", "traffic-cam", 51.532, -0.1773, "https://www.earthcam.com/world/england/london/abbeyroad/", "public-directory"),
    ("tokyo-shibuya", "Shibuya Crossing (Tokyo)", "Tokyo", "JP", "city-cam", 35.6595, 139.7005, "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shibuya-crossing.html", "public-directory"),
    ("paris-eiffel", "Eiffel Tower Cam (Paris)", "Paris", "FR", "landmark-cam", 48.8584, 2.2945, "https://www.earthcam.com/world/france/paris/", "public-directory"),
    ("dubai-marina", "Dubai Marina Live", "Dubai", "AE", "harbor-cam", 25.0805, 55.1403, "https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai-marina.html", "public-directory"),
    ("venice-canal", "Grand Canal (Venice)", "Venice", "IT", "harbor-cam", 45.438, 12.3359, "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/canal-grande.html", "public-directory"),
    ("singapore-bay", "Marina Bay (Singapore)", "Singapore", "SG", "harbor-cam", 1.2834, 103.8607, "https://www.earthcam.com/world/singapore/", "public-directory"),
    ("sydney-harbour", "Sydney Harbour Live", "Sydney", "AU", "harbor-cam", -33.8568, 151.2153, "https://www.earthcam.com/world/australia/sydney/", "public-directory"),
    ("delhi-india-gate", "New Delhi Skyline / Weather Cam", "New Delhi", "IN", "weather-cam", 28.6129, 77.2295, "https://www.windy.com/-Webcams/India/Delhi/New-Delhi/webcams", "public-directory"),
    ("mumbai-marine", "Mumbai Marine Drive / Coast Cam", "Mumbai", "IN", "harbor-cam", 18.9438, 72.8232, "https://www.windy.com/-Webcams/India/Maharashtra/Mumbai/webcams", "public-directory"),
    ("bengaluru-sky", "Bengaluru City Weather Cam", "Bengaluru", "IN", "weather-cam", 12.9716, 77.5946, "https://www.windy.com/-Webcams/India/Karnataka/Bengaluru/webcams", "public-directory"),
    ("chennai-coast", "Chennai Marina Coast Cam", "Chennai", "IN", "harbor-cam", 13.0500, 80.2824, "https://www.windy.com/-Webcams/India/Tamil-Nadu/Chennai/webcams", "public-directory"),
    ("amsterdam-dam", "Dam Square Live (Amsterdam)", "Amsterdam", "NL", "city-cam", 52.3731, 4.8926, "https://www.skylinewebcams.com/en/webcam/netherlands/north-holland/amsterdam/dam-square.html", "public-directory"),
    ("zurich-alps", "Zurich Airport & Alps Cam", "Zurich", "CH", "airport-cam", 47.4582, 8.5555, "https://www.windy.com/-Webcams/Switzerland/Zurich/webcams", "public-directory"),
    ("istanbul-bosphorus", "Bosphorus Strait Cam (Istanbul)", "Istanbul", "TR", "harbor-cam", 41.0422, 29.0077, "https://www.skylinewebcams.com/en/webcam/turkey/marmara/istanbul.html", "public-directory"),
    ("cairo-pyramids", "Giza Plateau Cam (Cairo)", "Cairo", "EG", "landmark-cam", 29.9792, 31.1342, "https://www.skylinewebcams.com/en/webcam/egypt/giza/cairo/pyramids-of-giza.html", "public-directory"),
    ("rio-copacabana", "Copacabana Beach Cam (Rio)", "Rio de Janeiro", "BR", "harbor-cam", -22.9711, -43.1825, "https://www.skylinewebcams.com/en/webcam/brazil/rio-de-janeiro/rio-de-janeiro/copacabana.html", "public-directory"),
    ("miami-port", "PortMiami Live Cam", "Miami", "US", "harbor-cam", 25.7781, -80.1794, "https://www.portmiamiwebcam.com/", "public-directory"),
]

_CURATED_NEWS_SOURCES: List[Tuple[str, str, str, str, int]] = [
    ("bbc-world", "BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml", "world", 1),
    ("aljazeera", "Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", "world", 1),
    ("the-hindu-national", "The Hindu (India)", "https://www.thehindu.com/news/national/feeder/default.rss", "india", 1),
    ("the-hindu-intl", "The Hindu (World)", "https://www.thehindu.com/news/international/feeder/default.rss", "world", 1),
    ("un-news", "UN News", "https://news.un.org/feed/subscribe/en/news/all/rss.xml", "world", 1),
]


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
            "CREATE INDEX IF NOT EXISTS idx_geonames_lat_lon ON geonames_cities(lat, lon)"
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
            "CREATE INDEX IF NOT EXISTS idx_airports_lat_lon ON airports(lat, lon)"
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
            "CREATE INDEX IF NOT EXISTS idx_ports_lat_lon ON ports(lat, lon)"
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
            "CREATE INDEX IF NOT EXISTS idx_power_lat_lon ON power_plants(lat, lon)"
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
            CREATE TABLE IF NOT EXISTS india_rail_stations (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                state TEXT,
                zone TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL
            )
            """
        )
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_rail_name ON india_rail_stations(LOWER(name))"
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS india_std_codes (
                std_code TEXT PRIMARY KEY,
                city TEXT NOT NULL,
                state TEXT NOT NULL,
                lat REAL,
                lon REAL
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS cctv_feeds (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                city TEXT,
                country TEXT,
                kind TEXT,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                url TEXT NOT NULL,
                source TEXT NOT NULL
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS news_sources (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                url TEXT NOT NULL,
                region TEXT,
                enabled INTEGER NOT NULL DEFAULT 1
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
        c.executemany(
            """
            INSERT OR IGNORE INTO india_rail_stations (code, name, state, zone, lat, lon)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            _CURATED_RAIL_STATIONS,
        )
        c.executemany(
            """
            INSERT OR IGNORE INTO india_std_codes (std_code, city, state, lat, lon)
            VALUES (?, ?, ?, ?, ?)
            """,
            _CURATED_STD_CODES,
        )
        c.executemany(
            """
            INSERT OR IGNORE INTO cctv_feeds (id, name, city, country, kind, lat, lon, url, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            _CURATED_CCTV_FEEDS,
        )
        c.executemany(
            """
            INSERT OR IGNORE INTO news_sources (id, name, url, region, enabled)
            VALUES (?, ?, ?, ?, ?)
            """,
            _CURATED_NEWS_SOURCES,
        )

    if conn is not None:
        _apply(conn)
        return

    with _DB_LOCK:
        with closing(_connect()) as c, c:
            _apply(c)


def _download_bytes(url: str, timeout: int = 30) -> bytes:
    if urllib.parse.urlparse(url).scheme not in ("http", "https"):
        raise ValueError("Disallowed outbound URL scheme")
    req = urllib.request.Request(
        url, headers={"User-Agent": "LocationDetectorHUD/2.0"}
    )
    with urllib.request.urlopen(req, timeout=timeout, context=get_ssl_context()) as resp:  # nosec B310 — scheme validated above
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


_TABLE_COUNT_QUERIES: Dict[str, str] = {
    "geonames_cities": "SELECT COUNT(*) FROM geonames_cities",
    "airports": "SELECT COUNT(*) FROM airports",
    "ports": "SELECT COUNT(*) FROM ports",
    "power_plants": "SELECT COUNT(*) FROM power_plants",
    "india_pincodes": "SELECT COUNT(*) FROM india_pincodes",
    "india_rto": "SELECT COUNT(*) FROM india_rto",
    "india_rail_stations": "SELECT COUNT(*) FROM india_rail_stations",
    "india_std_codes": "SELECT COUNT(*) FROM india_std_codes",
    "cctv_feeds": "SELECT COUNT(*) FROM cctv_feeds",
    "news_sources": "SELECT COUNT(*) FROM news_sources",
}


def _table_count(table: str) -> int:
    sql = _TABLE_COUNT_QUERIES.get(table)
    if not sql:
        raise ValueError(f"Unknown dataset table: {table}")
    init_geo_tables()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            row = conn.execute(sql).fetchone()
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


def _validate_csv_columns(
    reader: csv.DictReader, required: Iterable[str], dataset_name: str
) -> None:
    fields = set(reader.fieldnames or [])
    missing = [col for col in required if col not in fields]
    if missing:
        raise ValueError(
            f"{dataset_name} CSV schema mismatch: missing columns {missing}"
        )


def sync_airports() -> int:
    """Download OurAirports airports.csv and import major/medium airports into SQLite."""
    init_geo_tables()
    raw_text = _download_bytes(OURAIRPORTS_URL, timeout=45).decode("utf-8", errors="ignore")
    reader = csv.DictReader(io.StringIO(raw_text))
    _validate_csv_columns(reader, ("ident", "name", "type", "latitude_deg", "longitude_deg"), "OurAirports")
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
    _validate_csv_columns(reader, ("Country", "Location", "Function", "Coordinates"), "UN/LOCODE")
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
    _validate_csv_columns(reader, ("gppd_idnr", "name", "latitude", "longitude"), "WRI Power Plants")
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
    pin_reader = csv.DictReader(io.StringIO(pin_text))
    _validate_csv_columns(pin_reader, ("Pincode", "Latitude", "Longitude"), "India PIN codes")
    pin_acc: Dict[str, Dict[str, Any]] = {}
    district_acc: Dict[str, List[Tuple[float, float]]] = {}
    for r in pin_reader:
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
    rto_reader = csv.DictReader(io.StringIO(rto_text))
    _validate_csv_columns(rto_reader, ("RegNo", "Place", "State"), "India RTO")
    rto_rows: List[Tuple[Any, ...]] = []
    for r in rto_reader:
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


def sync_india_railways() -> int:
    """Download DataMeet Indian Railways GeoJSON stations and upsert into SQLite (falls back to curated seed)."""
    init_geo_tables()
    rows: List[Tuple[Any, ...]] = []
    try:
        raw = json.loads(_download_bytes(INDIA_RAILWAYS_URL, timeout=30).decode("utf-8", errors="ignore"))
        for feat in raw.get("features") or []:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            props = feat.get("properties") or {}
            code = str(props.get("code") or "").strip().upper()
            name = str(props.get("name") or "").strip()
            if not code or not name or len(coords) < 2:
                continue
            try:
                lon, lat = float(coords[0]), float(coords[1])
            except (TypeError, ValueError):
                continue
            if not (INDIA_BOUNDS["lat_min"] - 1 <= lat <= INDIA_BOUNDS["lat_max"] + 2 and INDIA_BOUNDS["lon_min"] - 1 <= lon <= INDIA_BOUNDS["lon_max"] + 1):
                continue
            rows.append(
                (
                    code,
                    name,
                    str(props.get("state") or "").strip(),
                    str(props.get("zone") or "").strip(),
                    round(lat, 5),
                    round(lon, 5),
                )
            )
    except Exception:
        rows = []

    if rows:
        with _DB_LOCK:
            with closing(_connect()) as conn, conn:
                conn.executemany(
                    """
                    INSERT INTO india_rail_stations (code, name, state, zone, lat, lon)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(code) DO UPDATE SET
                        name=excluded.name,
                        state=excluded.state,
                        zone=excluded.zone,
                        lat=excluded.lat,
                        lon=excluded.lon
                    """,
                    rows,
                )
                _record_sync(conn, "india_rail_stations", len(rows), INDIA_RAILWAYS_URL)
        return len(rows)

    return _table_count("india_rail_stations")


def sync_all_geo_datasets(include_india_full: bool = False) -> Dict[str, Any]:
    """Sync all geospatial reference tables into SQLite and return counts."""
    counts: Dict[str, Any] = {}
    counts["geonames_cities"] = sync_geonames(include_india_full=include_india_full)
    counts["airports"] = sync_airports()
    counts["ports"] = sync_ports()
    counts["power_plants"] = sync_power_plants()
    counts.update(sync_india_codes())
    counts["india_rail_stations"] = sync_india_railways()
    counts["india_std_codes"] = _table_count("india_std_codes")
    counts["cctv_feeds"] = _table_count("cctv_feeds")
    counts["news_sources"] = _table_count("news_sources")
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


def query_cctv_feeds(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    radius_km: Optional[float] = None,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    """Return SQLite-backed public webcam/traffic-cam directory with optional spatial filtering."""
    init_geo_tables()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(
                "SELECT id, name, city, country, kind, lat, lon, url, source FROM cctv_feeds ORDER BY id ASC"
            ).fetchall()
    items = [
        {
            "id": r["id"],
            "name": r["name"],
            "city": r["city"],
            "country": r["country"],
            "kind": r["kind"],
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
            "url": r["url"],
            "source": r["source"],
        }
        for r in rows
    ]
    if lat is not None and lon is not None:
        qlat, qlon = float(lat), float(lon)
        filtered = []
        for it in items:
            d = haversine_km(qlat, qlon, it["lat"], it["lon"])
            if radius_km is None or d <= float(radius_km):
                filtered.append({**it, "distance_km": round(d, 1)})
        filtered.sort(key=lambda x: x["distance_km"])
        items = filtered
    return items[: max(1, min(500, int(limit)))]


def query_news_sources(enabled_only: bool = True) -> List[Dict[str, Any]]:
    """Return configured RSS news feed sources from SQLite."""
    init_geo_tables()
    sql = "SELECT id, name, url, region, enabled FROM news_sources"
    if enabled_only:
        sql += " WHERE enabled = 1"
    sql += " ORDER BY id ASC"
    with _DB_LOCK:
        with closing(_connect()) as conn:
            rows = conn.execute(sql).fetchall()
    return [dict(r) for r in rows]


def match_ocr_to_locations(clues: Iterable[str]) -> List[Dict[str, Any]]:
    """Resolve OCR clues against India PINs, RTOs, Railway stations, STD codes, and GeoNames cities."""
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

                # 3. Indian Railways station code (when railway/station context present)
                if _RAIL_CTX_RE.search(text):
                    for code in _RAIL_CODE_RE.findall(text.upper()):
                        if code in ("JN", "RLY", "STN", "CANTT", "INDIA"):
                            continue
                        key = f"rail:{code}"
                        if key in seen_keys:
                            continue
                        row = conn.execute(
                            "SELECT code, name, state, lat, lon FROM india_rail_stations WHERE code = ?",
                            (code,),
                        ).fetchone()
                        if row is not None:
                            seen_keys.add(key)
                            matches.append(
                                {
                                    "clue": code,
                                    "kind": "india_railway_station",
                                    "label": f"Railway {row['code']} — {row['name']}, {row['state']}",
                                    "lat": float(row["lat"]),
                                    "lon": float(row["lon"]),
                                    "confidence": 0.86,
                                }
                            )

                # 4. India STD telephone area codes (e.g. 022-22651234 or +91 80 22211111)
                for std_code, _subscriber in _STD_RE.findall(text):
                    key = f"std:{std_code}"
                    if key in seen_keys:
                        continue
                    row = conn.execute(
                        "SELECT std_code, city, state, lat, lon FROM india_std_codes WHERE std_code = ?",
                        (std_code,),
                    ).fetchone()
                    if row is not None and row["lat"] is not None and row["lon"] is not None:
                        seen_keys.add(key)
                        matches.append(
                            {
                                "clue": f"0{row['std_code']}",
                                "kind": "india_std_code",
                                "label": f"STD 0{row['std_code']} — {row['city']}, {row['state']}",
                                "lat": float(row["lat"]),
                                "lon": float(row["lon"]),
                                "confidence": 0.80,
                            }
                        )

                # 5. Direct city name match (if geonames synced)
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
    counts: Dict[str, int] = {}
    meta: Dict[str, Any] = {}
    with _DB_LOCK:
        with closing(_connect()) as conn:
            for tbl, sql in _TABLE_COUNT_QUERIES.items():
                counts[tbl] = int(conn.execute(sql).fetchone()[0] or 0)
            for row in conn.execute("SELECT * FROM dataset_sync_meta").fetchall():
                meta[row["dataset_name"]] = {
                    "row_count": int(row["row_count"]),
                    "source_url": row["source_url"],
                    "synced_at": row["synced_at"],
                }
    return {"counts": counts, "sync_meta": meta}
