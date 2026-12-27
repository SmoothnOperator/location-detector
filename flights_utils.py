"""Global multi-source live aviation aggregator & aircraft classifier.

Combines free, zero-auth open ADS-B networks (all server-side, scheme-validated,
cached cleanly to respect upstream rate limits) so every aircraft category is covered:
  - OpenSky Network (`opensky-network.org/api/states/all`) — ~12,000+ global aircraft
  - ADS-B.lol Military (`api.adsb.lol/v2/mil`) — ODbL 1.0 military traffic
  - ADS-B.fi Military (`opendata.adsb.fi/api/v2/mil`) — ODbL 1.0 military + richer `desc`
  - ADS-B.lol LADD (`api.adsb.lol/v2/ladd`) — restricted private / business jets
  - ADS-B.lol PIA (`api.adsb.lol/v2/pia`) — Privacy ICAO Address aircraft
  - ADS-B.lol Emergency (`api.adsb.lol/v2/sqk/{7500,7600,7700}`) — all 3 emergency squawks
  - ADS-B.lol Regional (`api.adsb.lol/v2/point/{lat}/{lon}/{dist}`) — zoomed-in bbox enrichment
  - adsbdb (`api.adsbdb.com`) + adsb.lol/hex + adsb.fi/icao — on-click airframe & route enrichment

Every aircraft is enriched with:
  - Country name + ISO2 code (OpenSky `origin_country` normalized + ICAO Annex 10 hex backfill)
  - Live running status (`emergency`, `takeoff`, `climbing`, `cruising`, `descending`, `approach`,
    `holding`, `taxi`, `ground`) and `signal_age_s` / `last_seen_ts`

Classifies every aircraft into one of 6 mutually exclusive groups:
  - commercial   (Cyan   #38bdf8) — passenger airlines & airliners
  - private      (Yellow #facc15) — GA props, light aircraft, gliders, balloons, tail-reg callsigns
  - jets         (Orange #fb923c) — business jets, executive charter, LADD/PIA jets
  - military     (Red    #ef4444) — military/defense airframes, dbFlags &1, military callsigns/types
  - cargo        (Violet #a78bfa) — dedicated cargo airlines & freighters
  - helicopters  (Emerald #34d399) — rotorcraft (ADS-B A7 & heli ICAO type codes)
"""

from __future__ import annotations

import concurrent.futures
import gzip
import json
import math
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from icao_country import iso2_to_flag, lookup_icao_country, normalize_country_name

FLIGHT_CATEGORIES: Tuple[str, ...] = (
    "commercial",
    "private",
    "jets",
    "military",
    "cargo",
    "helicopters",
)

FLIGHT_STATUSES: Tuple[str, ...] = (
    "emergency",
    "takeoff",
    "climbing",
    "cruising",
    "descending",
    "approach",
    "holding",
    "taxi",
    "ground",
)

STATUS_LABELS: Dict[str, str] = {
    "emergency": "EMERGENCY",
    "takeoff": "TAKEOFF",
    "climbing": "CLIMBING",
    "cruising": "CRUISING",
    "descending": "DESCENDING",
    "approach": "APPROACH",
    "holding": "HOVERING",
    "taxi": "TAXIING",
    "ground": "ON GROUND",
}

EMERGENCY_SQUAWKS = {"7500", "7600", "7700"}
GLOBAL_FLIGHT_CACHE_TTL_S = 30.0

_HEX_RE = re.compile(r"^[0-9a-f]{6}$")
_CALLSIGN_RE = re.compile(r"^[A-Z0-9\-]{1,12}$")

# ---------------------------------------------------------------------------
# Classification Tables (ICAO type codes, callsign prefixes, tail patterns)
# ---------------------------------------------------------------------------

_MILITARY_TYPES: Set[str] = {
    "A400", "A332M", "AH64", "AV8B", "B1", "B2", "B52", "C130", "C135", "C17",
    "C2", "C27J", "C295", "C30J", "C40", "C5", "C5M", "C12", "C21", "C37A",
    "CH47", "CH53", "CN35", "E2", "E3CF", "E3TF", "E4", "E6", "E737", "E8",
    "EA18", "EC65", "EUFI", "F111", "F14", "F15", "F16", "F18", "F18H", "F18S",
    "F22", "F35", "F5", "F4", "FA18", "GRIP", "H47", "H60", "HAWK", "IL78",
    "J10", "J16", "J20", "KC10", "KC135", "KC30", "KC46", "K35R", "K35E", "K35T",
    "L100", "L39", "LYNX", "M346", "MC21", "MG29", "MI24", "MI26", "MI28", "MI35",
    "MQ1", "MQ9", "MRTT", "MV22", "NH90", "OSPR", "P3", "P8", "PC21", "Q4",
    "R135", "R4", "RC135", "RFAL", "RQ4", "S3", "SH60", "SU25", "SU27", "SU30",
    "SU34", "SU35", "SU57", "T38", "T45", "T6", "TEX2", "TIGR", "TOR", "TORN",
    "TU95", "TU160", "U2", "UH1", "UH60", "V22", "VC25", "WC135", "Y20",
}

_MILITARY_CALLSIGN_PREFIXES: Tuple[str, ...] = (
    "RCH", "REACH", "CNV", "DUKE", "PAT", "NATO", "RRR", "ASCOT", "GAF", "FAF",
    "CTM", "IAM", "MMF", "IFC", "IAF", "IRF", "KAF", "BAF", "CEF", "SHF", "SUI",
    "SVF", "PLF", "HAF", "TUAF", "THK", "PAF", "RSAF", "ASY", "CFC", "CANFORCE",
    "SAM", "AF1", "AF2", "EXEC", "NAVY", "ARMY", "USAF", "USMC", "COAST", "CG",
    "SPAR", "EVAL", "LAGR", "QID", "HOBO", "JAKE", "IRON", "VIPER", "FORTE",
    "SENTRY", "TOPCAT", "KING", "JOLLY", "PEDRO", "PACK", "MOOSE", "SHELL",
    "BLADE", "SNAKE", "COBRA", "GHOST", "REAPER", "DRAGON", "ATLAS", "TITAN",
    "NCHO", "HOMER", "BLUE", "GOLD", "CLEAN", "DEUCE", "TROUT", "SWORD",
)

_HELI_TYPES: Set[str] = {
    "R22", "R44", "R66", "B06", "B06T", "B206", "B212", "B222", "B230", "B407",
    "B412", "B427", "B429", "B430", "B505", "B525", "EC20", "EC25", "EC30", "EC35",
    "EC45", "EC55", "EC65", "EC75", "AS32", "AS35", "AS50", "AS55", "AS65", "A109",
    "A119", "A139", "A169", "A189", "AW09", "AW39", "AW69", "AW89", "S61", "S64",
    "S70", "S76", "S92", "MD50", "MD52", "MD60", "MD90", "H500", "H125", "H130",
    "H135", "H145", "H155", "H160", "H175", "H215", "H225", "H46", "H47", "H53",
    "H60", "UH1", "UH60", "AH64", "CH47", "MH60", "SH60", "MI2", "MI8", "MI17",
    "MI24", "MI26", "MI28", "MI35", "KA27", "KA32", "KA52", "NH90", "EH10", "TIGR",
    "ALH", "DHRV", "BO05", "BK17", "EXPL", "G2CA", "HUSK", "KMAX", "LAMA", "PUMA",
    "SA34", "SC7", "SK76", "W3", "WASP",
}

_HELI_CALLSIGN_PREFIXES: Tuple[str, ...] = (
    "LIFE", "MEDEVAC", "HELI", "RESCUE", "AERO", "AIRMED", "MERCY", "CHOPPER",
    "POLICE", "POL", "HLO", "STAT", "CAREFL", "PHI", "CHC", "BHL", "BRST",
)

_CARGO_TYPES: Set[str] = {
    "A306", "A30B", "A310", "A32P", "A33F", "A35F", "AN12", "AN24", "AN26",
    "AN32", "AN72", "A124", "A225", "B72F", "B73F", "B74F", "B742", "B743",
    "B744F", "B748", "B748F", "B75F", "B76F", "B763F", "B77F", "B77L", "BLCF",
    "C46", "DC8", "DC86", "DC87", "DC10", "IL76", "IL96", "L188", "MD11", "MD1F",
    "SH36", "SW4",
}

_CARGO_CALLSIGN_PREFIXES: Tuple[str, ...] = (
    "FDX", "UPS", "GTI", "DHL", "BCS", "BOX", "DHK", "CLX", "CKS", "ABX", "ATN",
    "AZG", "GEC", "SQC", "MNB", "NPT", "SWT", "ICV", "MPH", "PAC", "SOO", "NCR",
    "WGN", "ABD", "ADB", "VDA", "CKK", "CSS", "KZU", "QDA", "TAY", "RUK", "SRR",
    "ABR", "FXI", "BCS", "SWN", "CAO", "HYT", "FPO", "AWQ", "MGL", "KAC", "TGG",
    "CJT", "CMB", "EGF", "AMX", "CWC", "SLX", "BHA", "YTO", "KALC",
)

_BIZJET_TYPES: Set[str] = {
    "ASTR", "BE40", "B400", "C25A", "C25B", "C25C", "C25M", "C500", "C501", "C510",
    "C525", "C526", "C550", "C551", "C55B", "C560", "C56X", "C650", "C680", "C68A",
    "C700", "C750", "CL30", "CL35", "CL60", "CL64", "CL65", "CRJ2E", "E35L", "E50P",
    "E545", "E550", "E55P", "EA50", "F2TH", "F900", "FA10", "FA20", "FA50", "FA6X",
    "FA7X", "FA8X", "G150", "G200", "G250", "G280", "G350", "G450", "G500", "G550",
    "G650", "G700", "G800", "GA5C", "GA6C", "GA7C", "GA8C", "GALX", "GL5T", "GL7T",
    "GLEX", "GLF2", "GLF3", "GLF4", "GLF5", "GLF6", "H25A", "H25B", "H25C", "HA4T",
    "HDJT", "J328", "L410", "LJ23", "LJ24", "LJ25", "LJ31", "LJ35", "LJ36", "LJ40",
    "LJ45", "LJ55", "LJ60", "LJ70", "LJ75", "MU30", "PC24", "PRM1", "SBR1", "SBR2",
    "SF50", "WW24", "ACJ", "BBJ", "T154",
}

_BIZJET_CALLSIGN_PREFIXES: Tuple[str, ...] = (
    "EJA", "NJE", "VJT", "LXJ", "XOF", "TWY", "GJM", "KOW", "WUP", "EJM", "DCM",
    "TVS", "JTL", "XOJ", "GAJ", "AHO", "DCN", "VMP", "JAF", "FLX", "KNE", "JET",
    "XSR", "RJC", "PXT", "ASP", "EGO", "BJT", "AVJ", "GJE", "FJB", "MJA", "TMC",
    "NVR", "JNY", "GLJ", "MXY", "PJC", "VXP", "KAI", "SLR", "GXA", "CJS", "JDI",
    "PRV", "EPE", "JTW", "VSA", "XTR", "JSV", "BJS", "EJG", "LJM", "LJN", "KLS",
    "SVJ", "JTL", "JME", "RYS", "AALX", "MGT", "FVA", "AOJ", "AUAX",
)

_LIGHT_GA_TYPES: Set[str] = {
    "C150", "C152", "C162", "C170", "C172", "C175", "C177", "C180", "C182", "C185",
    "C206", "C207", "C208", "C210", "C310", "C337", "C340", "C402", "C404", "C414",
    "C421", "C425", "C441", "PA18", "PA22", "PA23", "PA24", "PA28", "PA30", "PA31",
    "PA32", "PA34", "PA38", "PA44", "PA46", "BE19", "BE23", "BE24", "BE33", "BE35",
    "BE36", "BE55", "BE58", "BE60", "BE76", "BE95", "BE9L", "BE20", "BE30", "BE350",
    "SR20", "SR22", "DA20", "DA40", "DA42", "DA50", "DA62", "M20P", "M20T", "M20J",
    "M20R", "PC12", "TBM7", "TBM8", "TBM9", "RV4", "RV6", "RV7", "RV8", "RV9",
    "RV10", "RV12", "RV14", "GLID", "ASK21", "LS8", "DG80", "DR40", "J3", "CH7A",
    "P200", "P208", "EV97", "FDCT", "SLG2", "ULAC", "PARA", "BALL", "BLMP", "ZEPL",
    "AT8T", "BN2P", "DHC2", "DHC3", "KODI", "L19", "M7", "P28A", "P28B", "P28R",
    "P28T", "P32R", "P32T", "P46T", "S22T", "TB20", "TB21", "TOBA", "TRIN",
}

_AIRLINE_PREFIX_RE = re.compile(r"^[A-Z]{3}\d")
# Typical civil tail registrations used as callsigns when flying GA / private
_TAIL_REG_RE = re.compile(
    r"^(?:"
    r"N[1-9][0-9]{0,4}[A-Z]{0,2}"          # US (N12345, N123AB)
    r"|G[A-Z]{4}"                          # UK (GABCD)
    r"|D[A-Z]{4}"                          # Germany (DEABC)
    r"|F[A-Z]{4}"                          # France (FGABC)
    r"|C[FGI][A-Z]{3}"                     # Canada (CFABC)
    r"|VH[A-Z]{3}"                         # Australia (VHABC)
    r"|VT[A-Z]{3}"                         # India (VTABC)
    r"|ZK[A-Z]{3}"                         # New Zealand
    r"|OE[A-Z]{3}"                         # Austria
    r"|HB[A-Z]{3}"                         # Switzerland
    r"|SE[A-Z]{3}"                         # Sweden
    r"|LN[A-Z]{3}"                         # Norway
    r"|OH[A-Z]{3}"                         # Finland
    r"|OY[A-Z]{3}"                         # Denmark
    r"|PH[A-Z]{3}"                         # Netherlands
    r"|OO[A-Z]{3}"                         # Belgium
    r"|EI[A-Z]{3}"                         # Ireland
    r"|EC[A-Z]{3}"                         # Spain
    r"|CS[A-Z]{3}"                         # Portugal
    r"|SP[A-Z]{3}"                         # Poland
    r"|OK[A-Z]{3}"                         # Czechia
    r"|I[A-Z]{4}"                          # Italy
    r"|PR[A-Z]{3}|PP[A-Z]{3}|PT[A-Z]{3}|PS[A-Z]{3}"  # Brazil
    r"|LV[A-Z]{3}"                         # Argentina
    r"|XA[A-Z]{3}|XB[A-Z]{3}|XC[A-Z]{3}"   # Mexico
    r"|JA[0-9]{3,4}[A-Z]{0,2}"             # Japan
    r"|HL[0-9]{4}"                         # South Korea
    r"|ZS[A-Z]{3}|ZT[A-Z]{3}|ZU[A-Z]{3}"   # South Africa
    r"|A6[A-Z]{3}|A7[A-Z]{3}|HZ[A-Z]{3}"   # Gulf states
    r"|9V[A-Z]{3}|9M[A-Z]{3}|HS[A-Z]{3}"   # SE Asia
    r"|PK[A-Z]{3}|RP[C0-9]{4}"             # ID / PH
    r"|TC[A-Z]{3}|4X[A-Z]{3}|SU[A-Z]{3}"   # TR / IL / EG
    r")$"
)

# Military-only ICAO24 prefix ranges (US DoD, UK RAF, NATO, etc. well-known blocks)
_US_MIL_HEX_START = int("AE0000", 16)
_US_MIL_HEX_END = int("AFFFFF", 16)

_KNOWN_AIRLINE_PREFIXES: Set[str] = {
    "AAL", "DAL", "UAL", "SWA", "JBU", "ASA", "FFT", "NKS", "SKW", "RPA", "ENY",
    "BAW", "EZY", "RYR", "WZZ", "AFR", "KLM", "DLH", "EWG", "SWR", "AUA", "BEL",
    "IBE", "VLG", "AZA", "ITY", "TAP", "SAS", "FIN", "NAX", "EIN", "LOT", "THY",
    "PGT", "QTR", "UAE", "ETD", "SVA", "GFA", "OMA", "MEA", "MSR", "RAM", "ETH",
    "SAA", "KQ", "AIC", "IGO", "VTI", "SEJ", "AXB", "AKJ", "SIA", "MAS", "THA",
    "GIA", "CPA", "HDA", "CAL", "EVA", "ANA", "JAL", "KAL", "AAR", "CCA", "CES",
    "CSN", "CHH", "CXA", "PAL", "VJC", "HVN", "QFA", "JST", "VOZ", "ANZ", "LAN",
    "LAT", "GLO", "AZU", "AVA", "AMX", "CMP", "ACA", "WJA", "TSC", "TVF", "VTI",
    "BMA", "BEE", "EXS", "TOM", "TCX", "VIR", "TRA", "BTI", "ELL", "AFL", "SBI",
    "SVR", "SDM", "KZR", "UZB", "HYA", "MEA", "KQA", "RJA", "GCR", "CSC", "DKH",
    "CSH", "CDG", "CRK", "UIA", "RO", "ROT", "TAR", "JZR", "FDB", "ABY", "ALK",
    "PIA", "BBC", "VNL", "BTK", "LNI", "CEB", "TGG", "SCO", "JSA", "SLM", "WJA",
    "FLI", "ICE", "AWI", "ASH", "GJS", "JIA", "PDT", "CPZ", "QXE", "EDV", "MXY",
}


# ---------------------------------------------------------------------------
# Thread-safe TTL cache
# ---------------------------------------------------------------------------

_CACHE_LOCK = threading.Lock()
_CACHE: Dict[str, Tuple[float, Any]] = {}
_LAST_GOOD_OPENSKY: List[Dict[str, Any]] = []
_LAST_UPDATED_AT: str = ""
_OPENSKY_BACKOFF_UNTIL: float = 0.0
_OPENSKY_LAST_FETCH_TS: float = 0.0
# OpenSky anonymous allows ~400 credits/day (global /states/all = 4 credits => ~100/day).
# Polling OpenSky every 15 min keeps anonymous IP healthy 24/7 while adsb.lol + adsb.fi
# refresh live every 30-120s and fill in seamlessly whenever OpenSky rate-limits (429).
_OPENSKY_TTL_S: float = 900.0
_OPENSKY_CACHE_PATH = Path(__file__).resolve().parent / "data" / "opensky_cache.json"

_ADSB_FI_HUBS: Tuple[Tuple[str, float, float], ...] = (
    # Fast 4-hub core (fetched first on cold fallback: ~4s -> 1,500+ live aircraft)
    ("JFK", 40.64, -73.78),
    ("LHR", 51.47, -0.45),
    ("DXB", 25.25, 55.36),
    ("DEL", 28.56, 77.10),
    # Global expansion (all continents, 1.05s polite spacing in background thread)
    ("ORD", 41.97, -87.91),
    ("ATL", 33.64, -84.43),
    ("DFW", 32.90, -97.04),
    ("LAX", 33.94, -118.41),
    ("MIA", 25.79, -80.29),
    ("FRA", 50.04, 8.56),
    ("MAD", 40.47, -3.57),
    ("IST", 41.28, 28.75),
    ("BOM", 19.09, 72.87),
    ("SIN", 1.36, 103.99),
    ("HND", 35.55, 139.78),
    ("SYD", -33.94, 151.18),
    ("GRU", -23.43, -46.47),
    ("JNB", -26.14, 28.24),
)
_ADSB_FI_HUBS_TTL_S: float = 120.0
_ADSB_FI_HUBS_ITEMS: List[Dict[str, Any]] = []
_ADSB_FI_HUBS_TS: float = 0.0
_ADSB_FI_BG_RUNNING: bool = False


def _load_opensky_disk_cache() -> List[Dict[str, Any]]:
    if os.environ.get("DISABLE_BG_WORKER") == "1":
        return []
    try:
        if not _OPENSKY_CACHE_PATH.is_file():
            return []
        payload = json.loads(_OPENSKY_CACHE_PATH.read_text(encoding="utf-8"))
        items = payload.get("items")
        ts = float(payload.get("ts") or 0.0)
        # Accept snapshots up to 24h old strictly as emergency fallback when OpenSky is 429
        if isinstance(items, list) and items and (time.time() - ts) < 86400.0:
            return items
    except Exception:
        return []
    return []


def _save_opensky_disk_cache(items: List[Dict[str, Any]]) -> None:
    if os.environ.get("DISABLE_BG_WORKER") == "1" or len(items) < 500:
        return
    try:
        _OPENSKY_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = _OPENSKY_CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"ts": time.time(), "items": items}, separators=(",", ":")),
            encoding="utf-8",
        )
        tmp.replace(_OPENSKY_CACHE_PATH)
    except Exception:
        return None


def _cache_get(key: str) -> Any:
    now = time.time()
    with _CACHE_LOCK:
        entry = _CACHE.get(key)
        if entry and entry[0] > now:
            return entry[1]
    return None


def _cache_set(key: str, ttl_s: float, value: Any) -> Any:
    with _CACHE_LOCK:
        _CACHE[key] = (time.time() + ttl_s, value)
    return value


def _clear_cache() -> None:
    global _LAST_GOOD_OPENSKY, _LAST_UPDATED_AT, _OPENSKY_BACKOFF_UNTIL, _OPENSKY_LAST_FETCH_TS
    global _ADSB_FI_HUBS_ITEMS, _ADSB_FI_HUBS_TS, _ADSB_FI_BG_RUNNING
    with _CACHE_LOCK:
        _CACHE.clear()
        _LAST_GOOD_OPENSKY = []
        _LAST_UPDATED_AT = ""
        _OPENSKY_BACKOFF_UNTIL = 0.0
        _OPENSKY_LAST_FETCH_TS = 0.0
        _ADSB_FI_HUBS_ITEMS = []
        _ADSB_FI_HUBS_TS = 0.0
        _ADSB_FI_BG_RUNNING = False


# ---------------------------------------------------------------------------
# Safe HTTP helper (scheme allowlist + gzip handling)
# ---------------------------------------------------------------------------


def _safe_get_json(url: str, timeout: float = 10.0) -> Any:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Disallowed URL scheme: {parsed.scheme!r}")
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "LocationDetectorHUD/2.0 (OSINT aviation tracker)",
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # nosec B310 — scheme validated above
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8", errors="replace"))


# ---------------------------------------------------------------------------
# Validation helpers (exported for FastAPI endpoints)
# ---------------------------------------------------------------------------


def validate_icao24(raw: str) -> str:
    val = (raw or "").strip().lower()
    if not _HEX_RE.match(val):
        raise ValueError("icao24 must be a 6-character hex string")
    return val


def validate_callsign(raw: Optional[str]) -> Optional[str]:
    if raw is None:
        return None
    val = re.sub(r"\s+", "", raw.strip().upper())
    if not val:
        return None
    if not _CALLSIGN_RE.match(val):
        raise ValueError("callsign must contain only A-Z, 0-9, or '-' (max 12 chars)")
    return val


def parse_flight_categories(raw: Optional[str]) -> Optional[Set[str]]:
    if not raw or not raw.strip():
        return None
    out: Set[str] = set()
    for part in raw.split(","):
        cat = part.strip().lower()
        if not cat:
            continue
        if cat == "all":
            return set(FLIGHT_CATEGORIES)
        if cat not in FLIGHT_CATEGORIES:
            raise ValueError(f"Unknown flight category: {cat!r}")
        out.add(cat)
    return out or None


def parse_flight_statuses(raw: Optional[str]) -> Optional[Set[str]]:
    if not raw or not raw.strip():
        return None
    out: Set[str] = set()
    for part in raw.split(","):
        st = part.strip().lower()
        if not st:
            continue
        if st == "all":
            return set(FLIGHT_STATUSES)
        if st not in FLIGHT_STATUSES:
            raise ValueError(f"Unknown flight status: {st!r}")
        out.add(st)
    return out or None


def parse_flight_countries(raw: Optional[str]) -> Optional[Set[str]]:
    if not raw or not raw.strip():
        return None
    out: Set[str] = set()
    for part in raw.split(","):
        token = part.strip()
        if not token:
            continue
        if len(token) > 80:
            raise ValueError("country filter token too long")
        out.add(token.lower())
    return out or None


def compute_flight_status(
    *,
    on_ground: bool = False,
    altitude_m: float = 0.0,
    velocity_ms: float = 0.0,
    vertical_rate_ms: Optional[float] = None,
    emergency: bool = False,
    squawk: Optional[str] = None,
    category: str = "commercial",
) -> Tuple[str, str]:
    """Derive live running flight phase/status from telemetry."""
    if emergency or (squawk in EMERGENCY_SQUAWKS):
        if squawk == "7500":
            return ("emergency", "HIJACK 7500")
        if squawk == "7600":
            return ("emergency", "RADIO FAIL 7600")
        if squawk == "7700":
            return ("emergency", "EMERGENCY 7700")
        return ("emergency", "EMERGENCY")
    if on_ground:
        if velocity_ms >= 2.0:
            return ("taxi", "TAXIING")
        return ("ground", "ON GROUND")
    if category == "helicopters" and velocity_ms < 22.0:
        return ("holding", "HOVERING")
    if vertical_rate_ms is not None and math.isfinite(vertical_rate_ms):
        if altitude_m < 900.0 and vertical_rate_ms >= 1.5:
            return ("takeoff", "TAKEOFF")
        if altitude_m < 1400.0 and vertical_rate_ms <= -1.2:
            return ("approach", "APPROACH")
        if vertical_rate_ms >= 1.5:
            return ("climbing", "CLIMBING")
        if vertical_rate_ms <= -1.5:
            return ("descending", "DESCENDING")
    return ("cruising", "CRUISING")


# ---------------------------------------------------------------------------
# Classifier
# ---------------------------------------------------------------------------


def classify_aircraft(
    *,
    icao24: str = "",
    callsign: str = "",
    aircraft_type: str = "",
    adsb_category: str = "",
    db_flags: int = 0,
    is_military_feed: bool = False,
    privacy: Optional[str] = None,
    altitude_m: float = 0.0,
    velocity_ms: float = 0.0,
) -> str:
    """Classify an aircraft into one of 6 exhaustive categories."""
    cs_clean = re.sub(r"\s+", "", (callsign or "").upper())
    cs_nodash = cs_clean.replace("-", "")
    t_code = (aircraft_type or "").strip().upper()
    cat_code = (adsb_category or "").strip().upper()
    hex_low = (icao24 or "").strip().lower()

    # 1. Military (highest priority — feeds, dbFlags bit 0, US DoD hex range, types, callsigns)
    if is_military_feed or (db_flags & 1):
        return "military"
    if _HEX_RE.match(hex_low):
        hex_int = int(hex_low, 16)
        if _US_MIL_HEX_START <= hex_int <= _US_MIL_HEX_END:
            return "military"
    if t_code in _MILITARY_TYPES:
        return "military"
    if cs_nodash and any(
        cs_nodash.startswith(p) and (len(cs_nodash) == len(p) or cs_nodash[len(p)].isdigit())
        for p in _MILITARY_CALLSIGN_PREFIXES
    ):
        return "military"

    # 2. Helicopters / Rotorcraft
    if cat_code == "A7" or t_code in _HELI_TYPES:
        return "helicopters"
    if cs_nodash and any(
        cs_nodash.startswith(p) and (len(cs_nodash) == len(p) or cs_nodash[len(p)].isdigit())
        for p in _HELI_CALLSIGN_PREFIXES
    ):
        return "helicopters"

    # 3. Dedicated Cargo / Freighters
    if t_code in _CARGO_TYPES:
        return "cargo"
    if len(cs_nodash) >= 4 and cs_nodash[:3] in _CARGO_CALLSIGN_PREFIXES and cs_nodash[3].isdigit():
        return "cargo"

    # 4. Business / Private Jets (LADD/PIA privacy jets, bizjet type codes, fractional prefixes)
    if t_code in _BIZJET_TYPES:
        return "jets"
    if len(cs_nodash) >= 4 and cs_nodash[:3] in _BIZJET_CALLSIGN_PREFIXES and cs_nodash[3].isdigit():
        return "jets"
    if privacy in ("ladd", "pia"):
        # Fast / high-altitude LADD/PIA aircraft are almost always business jets
        if altitude_m >= 6000 or velocity_ms >= 150:
            return "jets"
        return "private"

    # 5. Private / General Aviation (light types, gliders, balloons, tail-number callsigns)
    if t_code in _LIGHT_GA_TYPES:
        return "private"
    if cat_code in ("A1", "B1", "B2", "B3", "B4", "B6", "B7"):
        return "private"
    if cs_nodash and _TAIL_REG_RE.match(cs_nodash):
        return "private"
    if not cs_nodash:
        # Anonymous / no-callsign aircraft flying low & slow are GA/private; high/fast default commercial
        if altitude_m < 6500 and velocity_ms < 140:
            return "private"

    # 6. Commercial Airlines (ICAO airline prefix + digits, A3/A4/A5 heavy/large airliners, fallback)
    if cat_code in ("A3", "A4", "A5"):
        return "commercial"
    if _AIRLINE_PREFIX_RE.match(cs_nodash):
        if cs_nodash[:3] in _KNOWN_AIRLINE_PREFIXES:
            return "commercial"
        return "commercial"
    # Low-altitude slow aircraft without airline prefix are general aviation
    if altitude_m < 5500 and velocity_ms < 115:
        return "private"
    return "commercial"


# ---------------------------------------------------------------------------
# Normalizers for each upstream feed
# ---------------------------------------------------------------------------


def _ft_to_m(alt: Any) -> int:
    if isinstance(alt, (int, float)):
        return max(0, round(float(alt) * 0.3048))
    if isinstance(alt, str) and alt.strip().lower() == "ground":
        return 0
    return 0


def _kt_to_ms(gs: Any) -> float:
    if isinstance(gs, (int, float)) and math.isfinite(gs):
        return round(float(gs) * 0.514444, 1)
    return 0.0


def _fpm_to_ms(rate: Any) -> Optional[float]:
    if isinstance(rate, (int, float)) and math.isfinite(rate):
        return round(float(rate) * 0.00508, 2)
    return None


def _normalize_adsb_record(
    ac: Dict[str, Any],
    *,
    source: str,
    is_military_feed: bool = False,
    privacy: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    hex_raw = str(ac.get("hex") or "").strip().lower()
    if hex_raw.startswith("~"):
        # Non-ICAO TIS-B/anonymized target: keep deterministic clean id
        hex_id = hex_raw
    else:
        hex_id = hex_raw
    lat = ac.get("lat")
    lon = ac.get("lon")
    if lat is None or lon is None or not hex_id:
        return None
    try:
        flat, flon = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(flat) and math.isfinite(flon) and -90.0 <= flat <= 90.0 and -180.0 <= flon <= 180.0):
        return None

    alt_baro = ac.get("alt_baro")
    on_ground = isinstance(alt_baro, str) and alt_baro.strip().lower() == "ground"
    alt_m = 0 if on_ground else _ft_to_m(alt_baro if alt_baro is not None else ac.get("alt_geom"))
    vel_ms = _kt_to_ms(ac.get("gs"))
    track = ac.get("track")
    track_deg = round(float(track) % 360.0, 1) if isinstance(track, (int, float)) and math.isfinite(track) else 0.0
    vrate_ms = _fpm_to_ms(ac.get("baro_rate") if ac.get("baro_rate") is not None else ac.get("geom_rate"))

    cs = str(ac.get("flight") or "").strip()
    reg = str(ac.get("r") or "").strip() or None
    t_code = str(ac.get("t") or "").strip().upper() or None
    desc = str(ac.get("desc") or "").strip() or None
    squawk = str(ac.get("squawk") or "").strip() or None
    raw_emerg = str(ac.get("emergency") or "none").strip().lower()
    emergency = (squawk in EMERGENCY_SQUAWKS) or (raw_emerg not in ("", "none"))
    adsb_cat = str(ac.get("category") or "").strip().upper() or None
    db_flags = int(ac.get("dbFlags") or 0) if isinstance(ac.get("dbFlags"), (int, float)) else 0

    category = classify_aircraft(
        icao24=hex_id,
        callsign=cs,
        aircraft_type=t_code or "",
        adsb_category=adsb_cat or "",
        db_flags=db_flags,
        is_military_feed=is_military_feed,
        privacy=privacy,
        altitude_m=alt_m,
        velocity_ms=vel_ms,
    )
    country_name, country_iso = lookup_icao_country(hex_id)
    now_ts = time.time()
    seen_pos = ac.get("seen_pos")
    if not isinstance(seen_pos, (int, float)) or not math.isfinite(seen_pos):
        seen_pos = ac.get("seen")
    age_s = max(0, round(float(seen_pos))) if isinstance(seen_pos, (int, float)) and math.isfinite(seen_pos) else 0
    last_seen_ts = round(now_ts - age_s, 1)
    status_code, status_label = compute_flight_status(
        on_ground=on_ground,
        altitude_m=alt_m,
        velocity_ms=vel_ms,
        vertical_rate_ms=vrate_ms,
        emergency=emergency,
        squawk=squawk,
        category=category,
    )

    return {
        "id": hex_id,
        "callsign": cs or reg or hex_id.upper(),
        "country": country_name,
        "country_iso": country_iso,
        "lat": round(flat, 4),
        "lon": round(flon, 4),
        "altitude_m": alt_m,
        "velocity_ms": vel_ms,
        "track": track_deg,
        "vertical_rate_ms": vrate_ms,
        "squawk": squawk,
        "registration": reg,
        "aircraft_type": t_code,
        "aircraft_desc": desc,
        "adsb_category": adsb_cat,
        "category": category,
        "status": status_code,
        "status_label": status_label,
        "signal_age_s": age_s,
        "last_seen_ts": last_seen_ts,
        "privacy": privacy,
        "emergency": emergency,
        "on_ground": on_ground,
        "source": source,
    }


def _normalize_opensky_state(s: List[Any]) -> Optional[Dict[str, Any]]:
    if not isinstance(s, list) or len(s) < 8 or s[5] is None or s[6] is None:
        return None
    hex_id = str(s[0] or "").strip().lower()
    if not hex_id:
        return None
    try:
        flon, flat = float(s[5]), float(s[6])
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(flat) and math.isfinite(flon) and -90.0 <= flat <= 90.0 and -180.0 <= flon <= 180.0):
        return None

    cs = str(s[1] or "").strip()
    country = str(s[2] or "").strip()
    on_ground = bool(s[8]) if len(s) > 8 else False
    alt_raw = s[7] if s[7] is not None else (s[13] if len(s) > 13 else 0)
    alt_m = 0 if on_ground else max(0, round(float(alt_raw or 0)))
    vel_ms = round(float(s[9] or 0), 1) if len(s) > 9 and s[9] is not None else 0.0
    track_deg = round(float(s[10] or 0) % 360.0, 1) if len(s) > 10 and s[10] is not None else 0.0
    vrate_ms = round(float(s[11]), 2) if len(s) > 11 and s[11] is not None else None
    squawk = str(s[14]).strip() if len(s) > 14 and s[14] is not None else None
    emergency = bool(squawk in EMERGENCY_SQUAWKS)

    category = classify_aircraft(
        icao24=hex_id,
        callsign=cs,
        altitude_m=alt_m,
        velocity_ms=vel_ms,
    )
    country_norm, country_iso = normalize_country_name(country, hex_id)
    now_ts = time.time()
    raw_seen = s[4] if len(s) > 4 and s[4] is not None else (s[3] if len(s) > 3 else None)
    if isinstance(raw_seen, (int, float)) and math.isfinite(raw_seen):
        last_seen_ts = round(float(raw_seen), 1)
        age_s = max(0, round(now_ts - last_seen_ts))
    else:
        last_seen_ts = round(now_ts, 1)
        age_s = 0
    status_code, status_label = compute_flight_status(
        on_ground=on_ground,
        altitude_m=alt_m,
        velocity_ms=vel_ms,
        vertical_rate_ms=vrate_ms,
        emergency=emergency,
        squawk=squawk,
        category=category,
    )

    return {
        "id": hex_id,
        "callsign": cs or hex_id.upper(),
        "country": country_norm,
        "country_iso": country_iso,
        "lat": round(flat, 4),
        "lon": round(flon, 4),
        "altitude_m": alt_m,
        "velocity_ms": vel_ms,
        "track": track_deg,
        "vertical_rate_ms": vrate_ms,
        "squawk": squawk,
        "registration": None,
        "aircraft_type": None,
        "aircraft_desc": None,
        "adsb_category": None,
        "category": category,
        "status": status_code,
        "status_label": status_label,
        "signal_age_s": age_s,
        "last_seen_ts": last_seen_ts,
        "privacy": None,
        "emergency": emergency,
        "on_ground": on_ground,
        "source": "opensky",
    }


# ---------------------------------------------------------------------------
# Upstream fetchers (parallel, rate-limit-friendly caching)
# ---------------------------------------------------------------------------


def _fetch_opensky(bbox: Optional[Tuple[float, float, float, float]] = None) -> List[Dict[str, Any]]:
    global _OPENSKY_BACKOFF_UNTIL, _OPENSKY_LAST_FETCH_TS
    now = time.time()
    if bbox is None:
        with _CACHE_LOCK:
            if now < _OPENSKY_BACKOFF_UNTIL:
                return []
            if _LAST_GOOD_OPENSKY and (now - _OPENSKY_LAST_FETCH_TS) < _OPENSKY_TTL_S:
                return list(_LAST_GOOD_OPENSKY)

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
        raw = _safe_get_json(url, timeout=12.0)
        states = raw.get("states") or []
        out: List[Dict[str, Any]] = []
        for s in states:
            item = _normalize_opensky_state(s)
            if item is not None:
                out.append(item)
        if bbox is None and out:
            with _CACHE_LOCK:
                _OPENSKY_LAST_FETCH_TS = time.time()
        return out
    except urllib.error.HTTPError as exc:
        if exc.code == 429 and bbox is None:
            retry_raw = exc.headers.get("X-Rate-Limit-Retry-After-Seconds") if exc.headers else None
            try:
                retry_s = float(retry_raw) if retry_raw else 900.0
            except (TypeError, ValueError):
                retry_s = 900.0
            with _CACHE_LOCK:
                _OPENSKY_BACKOFF_UNTIL = time.time() + max(60.0, min(retry_s, 86400.0))
        return []
    except Exception:
        return []


def _fetch_adsb_fi_point(lat: float, lon: float, dist_nm: int = 250) -> List[Dict[str, Any]]:
    url = f"https://opendata.adsb.fi/api/v2/lat/{lat:.2f}/lon/{lon:.2f}/dist/{int(dist_nm)}"
    try:
        raw = _safe_get_json(url, timeout=8.0)
        # adsb.fi returns `aircraft` on /lat/../lon/../dist/.. and `ac` on /mil
        ac_list = raw.get("aircraft") or raw.get("ac") or []
        out: List[Dict[str, Any]] = []
        for ac in ac_list:
            if not isinstance(ac, dict):
                continue
            item = _normalize_adsb_record(
                ac,
                source="adsb.fi",
                is_military_feed=bool(int(ac.get("dbFlags") or 0) & 1),
            )
            if item is not None:
                out.append(item)
        return out
    except Exception:
        return []


def _run_adsb_fi_hub_sweep(hubs: Tuple[Tuple[str, float, float], ...], *, merge_into_existing: bool = False) -> List[Dict[str, Any]]:
    global _ADSB_FI_HUBS_ITEMS, _ADSB_FI_HUBS_TS, _ADSB_FI_BG_RUNNING
    by_hex: Dict[str, Dict[str, Any]] = {}
    if merge_into_existing:
        with _CACHE_LOCK:
            for it in _ADSB_FI_HUBS_ITEMS:
                by_hex[it["id"]] = it
    try:
        for idx, (_code, lat, lon) in enumerate(hubs):
            if idx > 0:
                time.sleep(1.05)  # Respect adsb.fi 1 req/s rate limit politely
            for it in _fetch_adsb_fi_point(lat, lon, 250):
                by_hex[it["id"]] = it
        result = list(by_hex.values())
        if result:
            with _CACHE_LOCK:
                _ADSB_FI_HUBS_ITEMS = result
                _ADSB_FI_HUBS_TS = time.time()
                # Clear global cache so next poll immediately reflects expanded fleet
                _CACHE.pop("aviation:global", None)
        return result
    finally:
        if merge_into_existing:
            with _CACHE_LOCK:
                _ADSB_FI_BG_RUNNING = False


def _fetch_adsb_fi_global_hubs() -> List[Dict[str, Any]]:
    """Fallback global live commercial/GA/cargo coverage via opendata.adsb.fi hubs."""
    global _ADSB_FI_BG_RUNNING
    if os.environ.get("DISABLE_BG_WORKER") == "1":
        return []
    now = time.time()
    with _CACHE_LOCK:
        cached = list(_ADSB_FI_HUBS_ITEMS)
        age = now - _ADSB_FI_HUBS_TS
        bg_busy = _ADSB_FI_BG_RUNNING

    # Fresh cache: return immediately (~0ms)
    if cached and age < _ADSB_FI_HUBS_TTL_S:
        return cached

    # Stale cache: return immediately while refreshing all 18 hubs in background
    if cached and not bg_busy:
        with _CACHE_LOCK:
            _ADSB_FI_BG_RUNNING = True
        threading.Thread(
            target=_run_adsb_fi_hub_sweep,
            args=(_ADSB_FI_HUBS,),
            kwargs={"merge_into_existing": True},
            daemon=True,
        ).start()
        return cached

    # Cold start: fetch 4-hub core immediately (~4s -> 1,500+ live aircraft across US/EU/ME/IN),
    # then expand to all 18 global hubs in background without blocking the request.
    if not cached and not bg_busy:
        core_items = _run_adsb_fi_hub_sweep(_ADSB_FI_HUBS[:4], merge_into_existing=False)
        with _CACHE_LOCK:
            _ADSB_FI_BG_RUNNING = True
        threading.Thread(
            target=_run_adsb_fi_hub_sweep,
            args=(_ADSB_FI_HUBS[4:],),
            kwargs={"merge_into_existing": True},
            daemon=True,
        ).start()
        return core_items

    return cached


def _fetch_adsb_lol(
    path: str,
    *,
    source: str,
    is_military_feed: bool = False,
    privacy: Optional[str] = None,
) -> List[Dict[str, Any]]:
    url = f"https://api.adsb.lol/v2/{path}"
    try:
        raw = _safe_get_json(url, timeout=10.0)
        ac_list = raw.get("ac") or []
        out: List[Dict[str, Any]] = []
        for ac in ac_list:
            if not isinstance(ac, dict):
                continue
            item = _normalize_adsb_record(
                ac,
                source=source,
                is_military_feed=is_military_feed,
                privacy=privacy,
            )
            if item is not None:
                out.append(item)
        return out
    except Exception:
        return []


def _fetch_adsb_fi_mil() -> List[Dict[str, Any]]:
    url = "https://opendata.adsb.fi/api/v2/mil"
    try:
        raw = _safe_get_json(url, timeout=9.0)
        ac_list = raw.get("ac") or []
        out: List[Dict[str, Any]] = []
        for ac in ac_list:
            if not isinstance(ac, dict):
                continue
            item = _normalize_adsb_record(
                ac,
                source="adsb.fi-mil",
                is_military_feed=True,
            )
            if item is not None:
                out.append(item)
        return out
    except Exception:
        return []


def _merge_flights(
    opensky_items: Iterable[Dict[str, Any]],
    adsb_mil: Iterable[Dict[str, Any]],
    adsb_ladd: Iterable[Dict[str, Any]],
    adsb_pia: Iterable[Dict[str, Any]],
    adsb_emerg: Iterable[Dict[str, Any]],
    adsb_regional: Iterable[Dict[str, Any]] = (),
    adsb_fi_mil: Iterable[Dict[str, Any]] = (),
) -> List[Dict[str, Any]]:
    """Deduplicate by ICAO24 hex, enriching OpenSky rows with richer ADS-B metadata."""
    by_hex: Dict[str, Dict[str, Any]] = {}

    # Seed base with global OpenSky (~12,300+ aircraft worldwide)
    for item in opensky_items:
        by_hex[item["id"]] = item

    def _upsert(item: Dict[str, Any], force_cat: Optional[str] = None) -> None:
        cid = item["id"]
        prev = by_hex.get(cid)
        if prev is None:
            if force_cat:
                item["category"] = force_cat
            by_hex[cid] = item
            return
        country = prev.get("country") or item.get("country") or ""
        country_iso = prev.get("country_iso") or item.get("country_iso") or ""
        if not country:
            country, fallback_iso = lookup_icao_country(cid)
            country_iso = country_iso or fallback_iso
        prev_ts = float(prev.get("last_seen_ts") or 0)
        new_ts = float(item.get("last_seen_ts") or 0)
        merged = {
            **prev,
            **{k: v for k, v in item.items() if v not in (None, "", 0, False)},
        }
        merged["country"] = country
        merged["country_iso"] = country_iso
        merged["emergency"] = bool(prev.get("emergency") or item.get("emergency"))
        merged["privacy"] = item.get("privacy") or prev.get("privacy")
        merged["on_ground"] = bool(item.get("on_ground") if item.get("source") != "opensky" else prev.get("on_ground"))
        merged["last_seen_ts"] = max(prev_ts, new_ts)
        merged["signal_age_s"] = item.get("signal_age_s", 0) if new_ts >= prev_ts else prev.get("signal_age_s", 0)
        prev_src = str(prev.get("source") or "opensky")
        item_src = str(item.get("source") or "adsb")
        merged["source"] = prev_src if item_src in prev_src.split("+") else f"{prev_src}+{item_src}"
        if force_cat:
            merged["category"] = force_cat
        else:
            merged["category"] = classify_aircraft(
                icao24=cid,
                callsign=merged.get("callsign") or "",
                aircraft_type=merged.get("aircraft_type") or "",
                adsb_category=merged.get("adsb_category") or "",
                is_military_feed=(prev.get("category") == "military" or item.get("category") == "military"),
                privacy=merged.get("privacy"),
                altitude_m=float(merged.get("altitude_m") or 0),
                velocity_ms=float(merged.get("velocity_ms") or 0),
            )
        st_code, st_label = compute_flight_status(
            on_ground=bool(merged.get("on_ground")),
            altitude_m=float(merged.get("altitude_m") or 0),
            velocity_ms=float(merged.get("velocity_ms") or 0),
            vertical_rate_ms=merged.get("vertical_rate_ms"),
            emergency=bool(merged.get("emergency")),
            squawk=merged.get("squawk"),
            category=str(merged.get("category") or "commercial"),
        )
        merged["status"] = st_code
        merged["status_label"] = st_label
        by_hex[cid] = merged

    for it in adsb_regional:
        _upsert(it)
    for it in adsb_ladd:
        _upsert(it)
    for it in adsb_pia:
        _upsert(it)
    for it in adsb_emerg:
        it["emergency"] = True
        _upsert(it)
    # Military feeds win priority so zero military airframes are misclassified
    for it in adsb_mil:
        _upsert(it, force_cat="military")
    for it in adsb_fi_mil:
        _upsert(it, force_cat="military")

    return list(by_hex.values())


def get_flight_counts(items: Iterable[Dict[str, Any]]) -> Dict[str, int]:
    counts: Dict[str, int] = {cat: 0 for cat in FLIGHT_CATEGORIES}
    counts["emergency"] = 0
    total = 0
    for it in items:
        total += 1
        cat = str(it.get("category") or "commercial")
        if cat in counts:
            counts[cat] += 1
        if it.get("emergency"):
            counts["emergency"] += 1
    counts["total"] = total
    return counts


def get_flight_status_counts(items: Iterable[Dict[str, Any]]) -> Dict[str, int]:
    counts: Dict[str, int] = {st: 0 for st in FLIGHT_STATUSES}
    for it in items:
        st = str(it.get("status") or "cruising")
        if st in counts:
            counts[st] += 1
        else:
            counts["cruising"] += 1
    return counts


def get_flight_country_stats(items: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    counts: Counter[Tuple[str, str]] = Counter()
    for it in items:
        name = str(it.get("country") or "").strip()
        iso = str(it.get("country_iso") or "").strip().upper()
        if not name:
            name, fallback_iso = lookup_icao_country(str(it.get("id") or ""))
            iso = iso or fallback_iso
        if not name:
            name = "Unknown"
        counts[(name, iso)] += 1
    return [
        {"country": name, "iso2": iso, "flag": iso2_to_flag(iso), "count": cnt}
        for (name, iso), cnt in counts.most_common()
    ]


def get_all_flights(
    *,
    bbox: Optional[Tuple[float, float, float, float]] = None,
    categories: Optional[Set[str]] = None,
    countries: Optional[Set[str]] = None,
    statuses: Optional[Set[str]] = None,
    limit: Optional[int] = None,
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """Return ALL live global flights merged from OpenSky + ADS-B.lol + ADS-B.fi (cached 30s).

    Covers commercial, private/GA, business jets, military, cargo, helicopters,
    on-ground movements, LADD/PIA restricted airframes, all 3 emergency squawks
    (7500/7600/7700), live running phase/status, and country attribution.
    """
    global _LAST_GOOD_OPENSKY, _LAST_UPDATED_AT
    global_key = "aviation:global"
    all_items: Optional[List[Dict[str, Any]]] = None if force_refresh else _cache_get(global_key)

    if all_items is None:
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            f_osk = ex.submit(_fetch_opensky, None)
            f_mil = ex.submit(_fetch_adsb_lol, "mil", source="adsb.lol-mil", is_military_feed=True)
            f_fimil = ex.submit(_fetch_adsb_fi_mil)
            f_ladd = ex.submit(_fetch_adsb_lol, "ladd", source="adsb.lol-ladd", privacy="ladd")
            f_pia = ex.submit(_fetch_adsb_lol, "pia", source="adsb.lol-pia", privacy="pia")
            f_7700 = ex.submit(_fetch_adsb_lol, "sqk/7700", source="adsb.lol-sqk")
            f_7600 = ex.submit(_fetch_adsb_lol, "sqk/7600", source="adsb.lol-sqk")
            f_7500 = ex.submit(_fetch_adsb_lol, "sqk/7500", source="adsb.lol-sqk")

            osk_rows = f_osk.result()
            with _CACHE_LOCK:
                if osk_rows:
                    _LAST_GOOD_OPENSKY = osk_rows
                else:
                    osk_rows = list(_LAST_GOOD_OPENSKY)

            if not osk_rows:
                disk_osk = _load_opensky_disk_cache()
                if disk_osk:
                    with _CACHE_LOCK:
                        _LAST_GOOD_OPENSKY = disk_osk
                    osk_rows = disk_osk
            else:
                _save_opensky_disk_cache(osk_rows)

            # Live global commercial/GA/cargo fallback via opendata.adsb.fi whenever OpenSky
            # is rate-limited (429) or unreachable so commercial airliners never drop to 0.
            adsb_fi_hub_rows: List[Dict[str, Any]] = []
            if not osk_rows:
                adsb_fi_hub_rows = _fetch_adsb_fi_global_hubs()

            emg_rows = f_7700.result() + f_7600.result() + f_7500.result()
            all_items = _merge_flights(
                osk_rows,
                f_mil.result(),
                f_ladd.result(),
                f_pia.result(),
                emg_rows,
                adsb_regional=adsb_fi_hub_rows,
                adsb_fi_mil=f_fimil.result(),
            )
        if all_items:
            _LAST_UPDATED_AT = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            _cache_set(global_key, GLOBAL_FLIGHT_CACHE_TTL_S, all_items)

    # Optional regional ADS-B.lol enrichment when user zooms into a <= 500 NM box
    items = all_items
    if bbox is not None:
        min_lat, min_lon, max_lat, max_lon = bbox
        span_deg = max(abs(max_lat - min_lat), abs(max_lon - min_lon))
        if span_deg <= 18.0:
            clat = (min_lat + max_lat) / 2.0
            clon = (min_lon + max_lon) / 2.0
            reg_key = f"aviation:reg:{clat:.1f}:{clon:.1f}"
            reg_items = _cache_get(reg_key)
            if reg_items is None:
                reg_items = _fetch_adsb_lol(f"point/{clat:.2f}/{clon:.2f}/250", source="adsb.lol-point")
                _cache_set(reg_key, 30.0, reg_items)
            if reg_items:
                items = _merge_flights(all_items, (), (), (), (), reg_items)
        items = [
            it
            for it in items
            if min_lat <= float(it["lat"]) <= max_lat and min_lon <= float(it["lon"]) <= max_lon
        ]

    # Global stats computed before country/status/category filtering
    country_stats = get_flight_country_stats(items)
    status_counts = get_flight_status_counts(items)
    counts = get_flight_counts(items)

    if countries is not None:
        items = [
            it
            for it in items
            if str(it.get("country") or "").lower() in countries
            or str(it.get("country_iso") or "").lower() in countries
        ]
    if statuses is not None:
        items = [it for it in items if str(it.get("status") or "cruising") in statuses]
    if categories is not None:
        items = [it for it in items if it.get("category") in categories]
    if limit is not None and limit > 0 and len(items) > limit:
        priority = [it for it in items if it.get("emergency") or it.get("category") != "commercial"]
        comm = [it for it in items if not it.get("emergency") and it.get("category") == "commercial"]
        rem = max(0, limit - len(priority))
        if rem > 0 and comm:
            step = max(1, len(comm) // rem)
            items = priority[:limit] + comm[::step][:rem]
        else:
            items = priority[:limit]

    sources_seen: Set[str] = set()
    for it in all_items:
        for s in str(it.get("source") or "").split("+"):
            if s:
                sources_seen.add(s)

    return {
        "count": len(items),
        "total_global": len(all_items),
        "updated_at": _LAST_UPDATED_AT or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "refresh_ttl_s": int(GLOBAL_FLIGHT_CACHE_TTL_S),
        "counts": counts,
        "status_counts": status_counts,
        "countries_active": sum(1 for c in country_stats if c["country"] != "Unknown"),
        "countries": country_stats,
        "sources": sorted(sources_seen),
        "items": items,
    }


# ---------------------------------------------------------------------------
# On-click Aircraft & Flight-Route Enrichment (adsbdb + adsb.lol + adsb.fi)
# ---------------------------------------------------------------------------


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def get_aircraft_intel(icao24: str, callsign: Optional[str] = None) -> Dict[str, Any]:
    """Enrich a single aircraft by ICAO24 hex (and optional callsign) with airframe,
    operator, live ADS-B telemetry, and origin->destination route. Cached 10 min.
    """
    hex_id = validate_icao24(icao24)
    cs_clean = validate_callsign(callsign)
    cache_key = f"airintel:{hex_id}:{cs_clean or ''}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    qs = f"?callsign={urllib.parse.quote(cs_clean)}" if cs_clean else ""

    def _fetch_adsbdb() -> Dict[str, Any]:
        try:
            return _safe_get_json(f"https://api.adsbdb.com/v0/aircraft/{hex_id}{qs}", timeout=8.0)
        except Exception:
            return {}

    def _fetch_adsbdb_route() -> Dict[str, Any]:
        if not cs_clean:
            return {}
        try:
            return _safe_get_json(f"https://api.adsbdb.com/v0/callsign/{urllib.parse.quote(cs_clean)}", timeout=8.0)
        except Exception:
            return {}

    def _fetch_live_hex() -> Dict[str, Any]:
        # Prefer adsb.lol (higher quota), fallback to adsb.fi (includes richer `desc` field)
        for url, src in (
            (f"https://api.adsb.lol/v2/hex/{hex_id}", "adsb.lol"),
            (f"https://opendata.adsb.fi/api/v2/icao/{hex_id}", "adsb.fi"),
        ):
            try:
                data = _safe_get_json(url, timeout=7.0)
                ac_list = data.get("ac") or []
                if ac_list and isinstance(ac_list[0], dict):
                    return {"src": src, "ac": ac_list[0]}
            except Exception:
                continue
        return {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        f_db = ex.submit(_fetch_adsbdb)
        f_rt = ex.submit(_fetch_adsbdb_route)
        f_lv = ex.submit(_fetch_live_hex)
        db_raw = f_db.result()
        rt_raw = f_rt.result()
        lv_raw = f_lv.result()

    db_resp = db_raw.get("response") if isinstance(db_raw, dict) else {}
    ac_info = (db_resp.get("aircraft") if isinstance(db_resp, dict) else None) or {}
    route_obj = (db_resp.get("flightroute") if isinstance(db_resp, dict) else None) or (
        (rt_raw.get("response") or {}).get("flightroute") if isinstance(rt_raw, dict) else None
    ) or {}
    lv_ac = lv_raw.get("ac") if isinstance(lv_raw, dict) else {}
    lv_src = lv_raw.get("src") if isinstance(lv_raw, dict) else None

    route: Optional[Dict[str, Any]] = None
    if isinstance(route_obj, dict) and route_obj.get("origin") and route_obj.get("destination"):
        orig = route_obj["origin"]
        dest = route_obj["destination"]
        airline = route_obj.get("airline") or {}
        dist_km = None
        try:
            dist_km = round(
                _haversine_km(
                    float(orig["latitude"]),
                    float(orig["longitude"]),
                    float(dest["latitude"]),
                    float(dest["longitude"]),
                ),
                0,
            )
        except Exception:
            dist_km = None
        route = {
            "callsign_iata": route_obj.get("callsign_iata"),
            "airline": airline.get("name"),
            "origin": {
                "icao": orig.get("icao_code"),
                "iata": orig.get("iata_code"),
                "name": orig.get("name"),
                "municipality": orig.get("municipality"),
                "country": orig.get("country_name"),
                "lat": orig.get("latitude"),
                "lon": orig.get("longitude"),
            },
            "destination": {
                "icao": dest.get("icao_code"),
                "iata": dest.get("iata_code"),
                "name": dest.get("name"),
                "municipality": dest.get("municipality"),
                "country": dest.get("country_name"),
                "lat": dest.get("latitude"),
                "lon": dest.get("longitude"),
            },
            "distance_km": dist_km,
        }

    live_norm = None
    if isinstance(lv_ac, dict) and lv_ac:
        live_norm = _normalize_adsb_record(
            lv_ac,
            source=lv_src or "adsb",
            is_military_feed=bool(int(lv_ac.get("dbFlags") or 0) & 1),
        )

    reg = ac_info.get("registration") or (live_norm.get("registration") if live_norm else None)
    photo_url = ac_info.get("url_photo_thumbnail") or ac_info.get("url_photo") or None
    if photo_url and not (photo_url.startswith("https://") or photo_url.startswith("http://")):
        photo_url = None

    result = {
        "icao24": hex_id,
        "callsign": cs_clean or (live_norm.get("callsign") if live_norm else None),
        "aircraft": {
            "type": ac_info.get("type") or (live_norm.get("aircraft_desc") if live_norm else None),
            "icao_type": ac_info.get("icao_type") or (live_norm.get("aircraft_type") if live_norm else None),
            "manufacturer": ac_info.get("manufacturer"),
            "registration": reg,
            "owner": ac_info.get("registered_owner"),
            "country": ac_info.get("registered_owner_country_name"),
            "country_iso": ac_info.get("registered_owner_country_iso_name"),
            "operator_code": ac_info.get("registered_owner_operator_flag_code"),
            "photo_url": photo_url,
        },
        "live": live_norm,
        "route": route,
        "links": {
            "flightaware": f"https://www.flightaware.com/live/flight/{urllib.parse.quote(cs_clean)}" if cs_clean else None,
            "adsbexchange": f"https://globe.adsbexchange.com/?icao={hex_id}",
            "radarbox": f"https://www.airnavradar.com/data/flights/{urllib.parse.quote(cs_clean)}" if cs_clean else None,
        },
        "sources": [s for s in ("adsbdb" if ac_info or route else None, lv_src) if s],
    }
    return _cache_set(cache_key, 300.0, result)
