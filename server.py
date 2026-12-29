"""FastAPI backend serving photo GPS geolocation predictions & OSINT feeds.

Features:
- GeoCLIP inference with optional RTX CUDA FP16 & EXIF auto-orientation
- Security guards: SSRF URL blocking, 10 MB upload limit, image verification,
  tightened CORS, and per-IP sliding-window rate limiting on /api/predict
- Top-3 reverse geocoding, OSM + Wikipedia landmarks, Panoramax street imagery,
  Open-Meteo weather/air-quality, and OCR-to-PIN/RTO/GeoNames coordinate matching
- Persistent SQLite scan history, geospatial reference tables & layer snapshots
- Lightweight background OSINT refresh worker + health telemetry metrics
- Batch CSV evaluation endpoint (`POST /api/evaluate`) & dataset management APIs
"""

from __future__ import annotations

import asyncio
import csv
import io
import ipaddress
import json
import logging
import math
import os
import socket
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple


def _load_local_dotenv() -> None:
    """Load non-empty key=value pairs from repo `.env` without overriding real env vars."""
    if os.getenv("DISABLE_DOTENV", "") == "1" or os.getenv("DISABLE_BG_WORKER", "") == "1":
        return
    env_path = Path(__file__).resolve().parent / ".env"
    if not env_path.is_file():
        return
    try:
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if not key or not val:
                continue
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
                val = val[1:-1]
            os.environ.setdefault(key, val)
    except OSError:
        pass


_load_local_dotenv()

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from assistant_utils import run_map_assistant
from audit_logger import (
    get_bot_protection_status,
    log_security_event,
    verify_turnstile_token,
)
from image_security import (
    ImageDedupeCache,
    compute_ahash,
    sandboxed_temp_path,
    sanitize_and_reencode_image,
    scan_bytes_for_malware,
    should_scrub_exif,
)
from security_middleware import (
    AssistantRequest,
    BodySizeLimitMiddleware,
    ConcurrencyGuard,
    PointIntelParams,
    RateLimiter,
    ScansLimitParams,
    SecurityConfig,
    SweepQueryParams,
    VerifyImageryParams,
    fetch_image_bytes_safe,
    get_client_ip,
    install_error_handlers,
    load_security_config,
    require_role,
    sanitize_error_detail,
    validate_country_code,
    validate_domain_or_ip,
    validate_image_bytes,
    validate_layer_name,
    validate_optional_coords,
    validate_public_url,
    validate_region,
    validate_top_k,
)
from backend_data import (
    ais_configured,
    windy_configured,
    get_windy_webcams_cached,
    build_geojson_feature_collection,
    clear_scans,
    cloudflare_radar_configured,
    filter_items_by_bbox,
    get_air_quality_grid,
    get_cctv_feeds,
    get_countries,
    get_country_detail,
    get_cyclones,
    get_data_summary,
    get_db_encryption_status,
    get_disasters,
    get_internet_outages,
    get_latest_snapshot,
    get_live_news,
    get_maritime,
    get_nearest_cctv_camera,
    get_weather_grid,
    list_scans,
    lookup_host_geoip,
    purge_expired_records,
    query_scans,
    record_scan,
    refresh_all_snapshots,
    reliefweb_configured,
    save_layer_snapshot,
    sweep_layer_snapshots,
    sync_cctv_cameras,
)
from datasets_ml import fetch_dataset_by_id, list_datasets_status
from datasets_store import (
    get_geo_dataset_stats,
    match_ocr_to_locations,
    sync_all_geo_datasets,
)
from recon_utils import run_recon, sanitize_recon_target
from flights_utils import (
    get_aircraft_intel,
    get_all_flights,
    parse_flight_categories,
    parse_flight_countries,
    parse_flight_statuses,
    validate_callsign,
    validate_icao24,
)
from geo_utils import (
    INDIA_CENTER,
    compute_metrics,
    evaluate_solar_consistency,
    extract_exif_gps,
    format_dms,
    get_ssl_context,
    haversine_km,
)
from layers import (
    get_air_quality_at,
    get_cable_landing_points,
    get_capitals,
    get_cities,
    get_earthquakes,
    get_eonet_events,
    get_flights,
    get_gdelt_incidents,
    get_gibs_catalog,
    get_hubs,
    get_ixps,
    get_layer_meta,
    get_metar_reports,
    get_mil_flights,
    get_nearby_landmarks,
    get_nearest_capital,
    get_power_plants,
    get_rainviewer_frames,
    get_satellites,
    get_space_weather,
    get_street_imagery_near,
    get_submarine_cables,
    get_weather_at,
)
from ocr_utils import extract_ocr_clues, extract_ocr_clues_with_conf, get_ocr_languages, is_ocr_available
from predictor import LocationPredictor, get_cuda_diagnostics
import importlib.util
from vlm_utils import fuse_evidence, is_vlm_available, locate_with_vlm


def _is_geoclip_available() -> bool:
    """Return True if the `geoclip` package is importable."""
    try:
        return importlib.util.find_spec("geoclip") is not None
    except Exception:
        return False


def _resolve_geoloc_mode() -> str:
    """Return active geolocation mode: 'auto', 'hybrid', or 'vlm_only'."""
    raw = os.getenv("GEOLOC_MODE", "auto").strip().lower()
    if raw in ("vlm_only", "vlm", "vision"):
        return "vlm_only"
    if raw in ("hybrid", "geoclip"):
        return "hybrid"
    return "auto"


def _vlm_candidates_to_raw(reasoning: Optional[dict], top_k: int) -> List[Tuple[float, float, float]]:
    """Convert validated VLM reasoning payload into (lat, lon, prob) tuples."""
    if not isinstance(reasoning, dict):
        return []
    raw_cands = reasoning.get("top_candidates") or []
    out: List[Tuple[float, float, float]] = []
    for item in raw_cands:
        if not isinstance(item, dict):
            continue
        try:
            lat = float(item["lat"])
            lon = float(item["lon"])
            prob = float(item.get("probability", 0.5))
        except (KeyError, TypeError, ValueError):
            continue
        if not (math.isfinite(lat) and math.isfinite(lon) and math.isfinite(prob)):
            continue
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            continue
        out.append((lat, lon, max(0.0, min(1.0, prob))))
        if len(out) >= top_k:
            break
    if not out and reasoning.get("refined_lat") is not None and reasoning.get("refined_lon") is not None:
        try:
            lat = float(reasoning["refined_lat"])
            lon = float(reasoning["refined_lon"])
            if math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
                out.append((lat, lon, 0.6))
        except (TypeError, ValueError):
            pass
    return out

# ---------------------------------------------------------------------------
# Configuration & Telemetry
# ---------------------------------------------------------------------------

logger = logging.getLogger("geodetector.security")

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_EVAL_CSV_BYTES = 2 * 1024 * 1024  # 2 MB
RATE_LIMIT_MAX_REQUESTS = 15
RATE_LIMIT_WINDOW_S = 60.0

_START_TIME = time.time()
_PREDICTORS: Dict[str, LocationPredictor] = {}
_METRICS_LOCK = threading.Lock()
_INFERENCE_COUNT = 0
_INFERENCE_TOTAL_MS = 0.0
_RATE_BUCKETS: Dict[str, List[float]] = {}
_STOP_EVENT = threading.Event()
_SYNC_LOCK = threading.Lock()
_SYNC_STATE: Dict[str, Any] = {
    "running": False,
    "started_at": None,
    "finished_at": None,
    "last_counts": None,
    "last_error": None,
}

_INITIAL_SECURITY_CONFIG = load_security_config()
rate_limiter = RateLimiter(max_buckets=_INITIAL_SECURITY_CONFIG.rate_limit_max_buckets)
try:
    _DEDUPE_MAX_REPEATS = max(1, int(os.getenv("IMAGE_DEDUPE_MAX_REPEATS", "8")))
except ValueError:
    _DEDUPE_MAX_REPEATS = 8
image_dedupe_cache = ImageDedupeCache(
    ttl_s=60.0,
    max_repeats=_DEDUPE_MAX_REPEATS,
)
heavy_guard = ConcurrencyGuard(
    max_concurrent=_INITIAL_SECURITY_CONFIG.max_concurrent_heavy,
    execution_timeout_s=_INITIAL_SECURITY_CONFIG.heavy_timeout_s,
    queue_timeout_s=1.0,
)
request_guard = ConcurrencyGuard(
    max_concurrent=max(_INITIAL_SECURITY_CONFIG.max_concurrent_heavy * 4, 16),
    execution_timeout_s=_INITIAL_SECURITY_CONFIG.request_timeout_s,
    queue_timeout_s=1.0,
)

api_router = APIRouter()


def _predict_rate_limit_dep(endpoint: str):
    """Per-IP/per-endpoint rate limiter honoring dynamic `RATE_LIMIT_MAX_REQUESTS`."""

    def _dep(request: Request) -> None:
        client_ip = get_client_ip(request)
        rate_limiter.check(
            client_ip,
            endpoint=endpoint,
            limit=RATE_LIMIT_MAX_REQUESTS,
            window_s=RATE_LIMIT_WINDOW_S,
        )

    return _dep


def _validation_error_detail(exc: ValidationError) -> str:
    """Format Pydantic validation errors safely without exposing raw internals."""
    parts: List[str] = []
    for err in exc.errors()[:3]:
        loc = ".".join(str(p) for p in err.get("loc", ()))
        msg = str(err.get("msg", "invalid value"))
        parts.append(f"{loc}: {msg}" if loc else msg)
    return sanitize_error_detail("; ".join(parts), "Invalid request parameters")


_CCTV_SYNC_INTERVAL_S = 6 * 3600  # 6 hours


def _parse_bbox_param(raw_bbox: Optional[str]) -> Optional[Tuple[float, float, float, float]]:
    """Parse `?bbox=minLat,minLon,maxLat,maxLon` into a validated 4-float tuple."""
    if not raw_bbox or not raw_bbox.strip():
        return None
    parts = [p.strip() for p in raw_bbox.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=400,
            detail="bbox must have 4 comma-separated floats: minLat,minLon,maxLat,maxLon",
        )
    try:
        min_lat, min_lon, max_lat, max_lon = (float(p) for p in parts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="bbox coordinates must be numeric") from exc
    if not (-90.0 <= min_lat <= max_lat <= 90.0) or not (-180.0 <= min_lon <= max_lon <= 180.0):
        raise HTTPException(status_code=400, detail="bbox coordinates out of range or inverted")
    return (min_lat, min_lon, max_lat, max_lon)


def _bg_refresh_loop(interval_s: int) -> None:
    """Periodically refresh OSINT feeds into SQLite cache."""
    if _STOP_EVENT.wait(timeout=3):
        return
    if os.getenv("AUTO_SYNC_GEO_DATASETS") == "1":
        try:
            stats = get_geo_dataset_stats()["counts"]
            if stats.get("geonames_cities", 0) == 0:
                sync_all_geo_datasets(include_india_full=False)
        except Exception:
            pass
def _bg_refresh_loop(interval_s: int) -> None:
    """Periodically refresh OSINT feeds into SQLite cache."""
    if _STOP_EVENT.wait(timeout=3):
        return
    if os.getenv("AUTO_SYNC_GEO_DATASETS") == "1":
        try:
            stats = get_geo_dataset_stats()["counts"]
            if stats.get("geonames_cities", 0) == 0:
                sync_all_geo_datasets(include_india_full=False)
        except Exception:
            pass
    last_cctv_sync = 0.0
    while not _STOP_EVENT.is_set():
        try:
            refresh_all_snapshots()
        except Exception:
            pass
        try:
            purge_expired_records()
        except Exception:
            pass
        if time.time() - last_cctv_sync >= _CCTV_SYNC_INTERVAL_S:
            try:
                sync_cctv_cameras()
                last_cctv_sync = time.time()
            except Exception:
                pass
        _STOP_EVENT.wait(timeout=max(60, interval_s))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    worker: Optional[threading.Thread] = None
    if os.getenv("DISABLE_BG_WORKER") != "1":
        if os.getenv("WARMUP_MODEL") == "1":
            try:
                get_predictor("world")
            except Exception:
                pass
        interval = int(os.getenv("AUTO_REFRESH_SECONDS", "300"))
        worker = threading.Thread(
            target=_bg_refresh_loop, args=(interval,), daemon=True
        )
        worker.start()
    yield
    _STOP_EVENT.set()
    if worker is not None:
        worker.join(timeout=1.0)


# ---------------------------------------------------------------------------
# Security & Helper Functions
# ---------------------------------------------------------------------------


def _extract_client_ip(request: Request) -> str:
    """Resolve caller IP safely across direct connections and reverse proxies."""
    xff = request.headers.get("x-forwarded-for", "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first
    xri = request.headers.get("x-real-ip", "").strip()
    if xri:
        return xri
    return request.client.host if request.client else "unknown"


def check_rate_limit(client_ip: str) -> None:
    """In-memory per-IP sliding-window rate limit (legacy helper kept for compatibility)."""
    now = time.time()
    cutoff = now - RATE_LIMIT_WINDOW_S
    with _METRICS_LOCK:
        # Opportunistically prune expired buckets to avoid unbounded growth
        if len(_RATE_BUCKETS) > 1000:
            stale = [ip for ip, ts in _RATE_BUCKETS.items() if not ts or ts[-1] <= cutoff]
            for ip in stale:
                _RATE_BUCKETS.pop(ip, None)
        hits = [t for t in _RATE_BUCKETS.get(client_ip, []) if t > cutoff]
        if len(hits) >= RATE_LIMIT_MAX_REQUESTS:
            retry_after = max(1, math.ceil((hits[0] + RATE_LIMIT_WINDOW_S) - now))
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded ({RATE_LIMIT_MAX_REQUESTS} scans/{int(RATE_LIMIT_WINDOW_S)}s). Try again shortly.",
                headers={"Retry-After": str(retry_after)},
            )
        hits.append(now)
        _RATE_BUCKETS[client_ip] = hits
        if len(_RATE_BUCKETS) > 1000:
            stale_ips = [
                ip for ip, ts in _RATE_BUCKETS.items()
                if not ts or ts[-1] <= cutoff
            ]
            for ip in stale_ips:
                _RATE_BUCKETS.pop(ip, None)


_AUDIT_STATUS_EVENTS: Dict[int, str] = {
    401: "auth_failure",
    403: "access_denied",
    413: "payload_too_large",
    429: "rate_limit_hit",
}


def _get_request_id(request: Request) -> Optional[str]:
    return getattr(request.state, "request_id", None) or request.headers.get("x-request-id")


async def _enforce_turnstile(
    request: Request,
    form_token: Optional[str] = None,
) -> None:
    """Verify Cloudflare Turnstile token when `TURNSTILE_SECRET_KEY` is configured."""
    token = (
        request.headers.get("x-turnstile-token", "").strip()
        or (form_token or "").strip()
        or None
    )
    client_ip = get_client_ip(request)
    try:
        await verify_turnstile_token(token, client_ip=client_ip)
    except HTTPException as exc:
        log_security_event(
            "bot_check_failed",
            request_id=_get_request_id(request),
            client_ip=client_ip,
            endpoint=request.url.path,
            method=request.method,
            status_code=exc.status_code,
            outcome="blocked",
            reason=sanitize_error_detail(exc.detail, "Bot verification failed"),
        )
        raise


def validate_public_image_url(raw_url: str) -> str:
    """Block non-HTTP(S) schemes, credentials, internal hosts, and forbidden IPs (SSRF guard)."""
    try:
        cleaned, _ips = validate_public_url(raw_url)
        return cleaned
    except ValueError as exc:
        reason = sanitize_error_detail(exc, "Invalid or forbidden image URL")
        log_security_event(
            "ssrf_blocked",
            endpoint="validate_public_image_url",
            status_code=400,
            outcome="blocked",
            reason=reason,
        )
        raise HTTPException(
            status_code=400,
            detail=reason,
        ) from exc


def validate_image_file(image_path: Path) -> None:
    """Verify uploaded bytes represent a valid decodable image."""
    from PIL import Image

    try:
        with Image.open(image_path) as img:
            img.verify()
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail="Uploaded file is not a valid image"
        ) from exc


def get_predictor(region: str) -> LocationPredictor:
    try:
        region = validate_region(region)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if region not in _PREDICTORS:
        _PREDICTORS[region] = LocationPredictor(region=region)
    return _PREDICTORS[region]


def _accuracy_tier(error_km: float) -> str:
    if error_km <= 1.0:
        return "Street"
    if error_km <= 25.0:
        return "City"
    if error_km <= 100.0:
        return "District"
    if error_km <= 300.0:
        return "State"
    return "Region / Beyond"


def _reverse_geocode_full(lat: float, lon: float) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    """Resolve (lat, lon) to (place_name, country_name, iso2_code) via Nominatim."""
    try:
        query = urllib.parse.urlencode(
            {"lat": f"{lat:.6f}", "lon": f"{lon:.6f}", "format": "json", "zoom": 10}
        )
        url = f"https://nominatim.openstreetmap.org/reverse?{query}"
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "LocationDetectorHUD/2.0"},
        )
        with urllib.request.urlopen(req, timeout=4, context=get_ssl_context()) as resp:  # nosec B310 — hardcoded https:// Nominatim endpoint
            data = json.loads(resp.read().decode("utf-8"))
        addr = data.get("address", {})
        parts = [
            addr.get("city")
            or addr.get("town")
            or addr.get("village")
            or addr.get("county"),
            addr.get("state"),
            addr.get("country"),
        ]
        label = ", ".join(p for p in parts if p)
        country_name = str(addr.get("country") or "").strip() or None
        country_code = str(addr.get("country_code") or "").strip().upper() or None
        return (label or data.get("display_name")), country_name, country_code
    except Exception:
        return None, None, None


def _reverse_geocode(lat: float, lon: float) -> Optional[str]:
    """Resolve (lat, lon) to a human-readable place name via OpenStreetMap Nominatim."""
    label, _, _ = _reverse_geocode_full(lat, lon)
    return label


def _format_focal(raw_val: Any) -> Optional[str]:
    if raw_val is None:
        return None
    try:
        val = float(raw_val)
        return f"{val:.1f} mm" if val % 1 else f"{int(val)} mm"
    except Exception:
        try:
            num, den = raw_val
            val = float(num) / float(den)
            return f"{val:.1f} mm"
        except Exception:
            return str(raw_val)


def _format_exposure(raw_val: Any) -> Optional[str]:
    if raw_val is None:
        return None
    try:
        val = float(raw_val)
        if val <= 0:
            return None
        if val < 1:
            return f"1/{round(1 / val)}s"
        return f"{val:.2f}s"
    except Exception:
        return str(raw_val)


def _extract_exif_info(image_path: Path) -> Dict[str, Any]:
    """Extract camera, focal length, exposure, ISO, and GPS flag for the EXIF Inspector card."""
    info: Dict[str, Any] = {
        "resolution": None,
        "camera": None,
        "datetime": None,
        "focal_length": None,
        "exposure": None,
        "iso": None,
        "has_gps": False,
    }
    try:
        from PIL import Image, ExifTags

        with Image.open(image_path) as img:
            info["resolution"] = f"{img.width}x{img.height}"
            exif = img.getexif()
            if exif:
                decoded = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}
                make = str(decoded.get("Make", "")).strip()
                model = str(decoded.get("Model", "")).strip()
                if make or model:
                    if make and model.lower().startswith(make.lower()):
                        info["camera"] = model
                    else:
                        info["camera"] = f"{make} {model}".strip()
                dt = decoded.get("DateTimeOriginal") or decoded.get("DateTime")
                if dt:
                    info["datetime"] = str(dt)
                if decoded.get("FocalLength") is not None:
                    info["focal_length"] = _format_focal(decoded.get("FocalLength"))
                if hasattr(exif, "get_ifd"):
                    try:
                        exif_ifd = exif.get_ifd(0x8769) or {}
                        sub = {ExifTags.TAGS.get(k, k): v for k, v in exif_ifd.items()}
                        if not info["focal_length"] and sub.get("FocalLength") is not None:
                            info["focal_length"] = _format_focal(sub.get("FocalLength"))
                        if not info["datetime"] and (sub.get("DateTimeOriginal") or sub.get("DateTimeDigitized")):
                            info["datetime"] = str(sub.get("DateTimeOriginal") or sub.get("DateTimeDigitized"))
                        if sub.get("ExposureTime") is not None:
                            info["exposure"] = _format_exposure(sub.get("ExposureTime"))
                        iso_val = sub.get("ISOSpeedRatings") or sub.get("PhotographicSensitivity")
                        if iso_val is not None:
                            info["iso"] = str(iso_val[0] if isinstance(iso_val, (list, tuple)) else iso_val)
                    except Exception:
                        pass
                info["has_gps"] = bool(decoded.get("GPSInfo") or (hasattr(exif, "get_ifd") and exif.get_ifd(0x8825)))
    except Exception:
        pass
    return info


def _estimate_error_radius_km(prob: float, rank: int) -> float:
    """Estimate geographic uncertainty circle radius (km) from candidate confidence."""
    p = max(0.01, min(0.99, float(prob)))
    base = 18.0 / max(0.06, p ** 0.85)
    scaled = base * (1.0 + (rank - 1) * 0.22)
    return round(max(12.0, min(650.0, scaled)), 1)


def _apply_ocr_rerank(
    raw_preds: List[Tuple[float, float, float]],
    ocr_matches: List[Dict[str, Any]],
    top_k: int,
) -> Tuple[List[Tuple[float, float, float]], bool]:
    """Boost GeoCLIP predictions matching OCR PIN/RTO/city clues, or inject high-confidence match."""
    if not ocr_matches or not raw_preds:
        return raw_preds, False

    anchor = max(ocr_matches, key=lambda m: float(m.get("confidence", 0.0)))
    a_lat, a_lon = float(anchor["lat"]), float(anchor["lon"])
    conf = float(anchor.get("confidence", 0.7))

    top_p = max(p for _, _, p in raw_preds)
    boosted: List[Tuple[float, float, float]] = []
    near_hit = False
    for lat, lon, prob in raw_preds:
        dist = haversine_km(lat, lon, a_lat, a_lon)
        if dist <= 120.0:
            near_hit = True
            boosted.append((lat, lon, prob * (1.0 + conf) + 0.6 * conf * top_p))
        else:
            boosted.append((lat, lon, prob))

    if not near_hit and conf >= 0.84:
        boosted.append((a_lat, a_lon, max(top_p * 1.1, conf)))

    boosted.sort(key=lambda x: x[2], reverse=True)
    boosted = boosted[:top_k]
    total_p = sum(p for _, _, p in boosted) or 1.0
    normalized = [(lat, lon, p / total_p) for lat, lon, p in boosted]
    return normalized, True


# ---------------------------------------------------------------------------
# Health, Layers, Telemetry, Datasets & Scans Endpoints
# ---------------------------------------------------------------------------


@api_router.get(
    "/api/health",
    dependencies=[Depends(rate_limiter.limit_dependency("default"))],
)
def health():
    cuda_ok = False
    gpu_name = None
    vram_gb = None
    cuda_ver = None
    try:
        import torch

        cuda_ok = torch.cuda.is_available()
        gpu_name = torch.cuda.get_device_name(0) if cuda_ok else None
        vram_gb = (
            round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 1)
            if cuda_ok
            else None
        )
        cuda_ver = torch.version.cuda
    except Exception:
        pass

    with _METRICS_LOCK:
        total = _INFERENCE_COUNT
        avg_ms = round(_INFERENCE_TOTAL_MS / total, 1) if total else None

    return {
        "status": "ok",
        "version": "2.1.0",
        "env": load_security_config().env,
        "db_encryption": get_db_encryption_status(),
        "bot_protection": get_bot_protection_status(),
        "device": "cuda" if cuda_ok else "cpu",
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "cuda_version": cuda_ver,
        "cuda_diagnostic": get_cuda_diagnostics(),
        "ocr_available": is_ocr_available(),
        "ocr_languages": get_ocr_languages(),
        "vlm_available": is_vlm_available(),
        "geoclip_available": _is_geoclip_available(),
        "geoloc_mode": _resolve_geoloc_mode(),
        "ais_configured": ais_configured(),
        "windy_configured": windy_configured(),
        "firms_configured": bool(os.getenv("FIRMS_MAP_KEY", "").strip()),
        "reliefweb_configured": reliefweb_configured(),
        "cloudflare_radar_configured": cloudflare_radar_configured(),
        "opensky_configured": bool(
            os.getenv("OPENSKY_CLIENT_ID", "").strip()
            or os.getenv("OPENSKY_USERNAME", "").strip()
        ),
        "loaded_regions": list(_PREDICTORS.keys()),
        "uptime_s": round(time.time() - _START_TIME, 1),
        "total_inferences": total,
        "avg_inference_ms": avg_ms,
        "datasets_sync_running": bool(_SYNC_STATE["running"]),
        "india_center": INDIA_CENTER,
        "geo_datasets": get_geo_dataset_stats()["counts"],
    }


@api_router.get(
    "/api/radar/frames",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def radar_frames():
    """Return past-2h RainViewer radar frames (Universal Blue scheme 2, max zoom 7, no nowcast)."""
    return get_rainviewer_frames()


@api_router.get(
    "/api/gibs/layers",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def gibs_layers():
    """Return NASA GIBS WMTS daily satellite reflectance catalog & attribution."""
    return get_gibs_catalog()


@api_router.get(
    "/api/weather/metar",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def weather_metar(
    ids: Optional[str] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    limit: int = 24,
):
    """Server proxy for OurAirports + AviationWeather.gov METAR reports (100 req/min protected)."""
    id_list = [s.strip() for s in ids.split(",")] if ids else None
    items = get_metar_reports(ids=id_list, lat=lat, lon=lon, limit=limit)
    return {"layer": "metar", "count": len(items), "items": items, **get_layer_meta("metar")}


_CACHEABLE_REF_LAYERS = {
    "countries",
    "cables",
    "landing_points",
    "capitals",
    "hubs",
    "power_plants",
    "ixps",
    "cities",
}


@api_router.get(
    "/api/layers/{layer_name}",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def get_layer(
    layer_name: str,
    background_tasks: BackgroundTasks,
    response: Response,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    radius_km: Optional[float] = None,
    bbox: Optional[str] = None,
    lamin: Optional[float] = None,
    lomin: Optional[float] = None,
    lamax: Optional[float] = None,
    lomax: Optional[float] = None,
    theme: Optional[str] = None,
    query: Optional[str] = None,
    min_count: int = 1,
    limit: Optional[int] = None,
):
    try:
        name = validate_layer_name(layer_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc, "Unknown layer")) from exc

    parsed_bbox = _parse_bbox_param(bbox)
    if parsed_bbox is None and None not in (lamin, lomin, lamax, lomax):
        parsed_bbox = (float(lamin), float(lomin), float(lamax), float(lomax))

    if name in _CACHEABLE_REF_LAYERS:
        response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"

    if name == "flights":
        if limit is not None:
            flight_cap = max(1, min(30000, int(limit)))
            res = get_all_flights(bbox=parsed_bbox, limit=flight_cap)
            items = res["items"]
        elif parsed_bbox is not None:
            flight_cap = 1500
            res = get_all_flights(bbox=parsed_bbox)
            items = res["items"][:flight_cap]
        else:
            flight_cap = 800
            res = get_all_flights(bbox=None, limit=flight_cap)
            items = res["items"]
        if not items and parsed_bbox is not None:
            cached = get_latest_snapshot("flights")
            items = filter_items_by_bbox(cached, parsed_bbox, cap=min(1000, flight_cap))
        elif parsed_bbox is None and len(items) >= 400:
            background_tasks.add_task(save_layer_snapshot, "flights", items)
        payload = {
            "layer": name,
            "count": len(items),
            "items": items,
            "total_global": res["total_global"],
            "updated_at": res.get("updated_at"),
            "refresh_ttl_s": res.get("refresh_ttl_s", 30),
            "counts": res["counts"],
            "status_counts": res.get("status_counts", {}),
            "countries_active": res.get("countries_active", 0),
            "countries": res.get("countries", []),
            "sources": res["sources"],
        }
        if parsed_bbox is not None:
            payload["bbox"] = list(parsed_bbox)
        return payload

    if name == "news":
        items = get_gdelt_incidents(theme=theme or "all", query=query, min_count=min_count)
        meta = get_layer_meta(name)
        if not meta.get("cached"):
            background_tasks.add_task(save_layer_snapshot, name, items)
        if parsed_bbox is not None:
            items = filter_items_by_bbox(items, parsed_bbox, cap=250)
            return {"layer": name, "count": len(items), "items": items, "bbox": list(parsed_bbox), "cap": 250, **meta}
        return {"layer": name, "count": len(items), "items": items, **meta}

    if name == "metar":
        items = get_metar_reports(lat=lat, lon=lon)
        meta = get_layer_meta(name)
        if not meta.get("cached"):
            background_tasks.add_task(save_layer_snapshot, name, items)
        return {"layer": name, "count": len(items), "items": items, **meta}

    if name == "cctv":
        cctv_cap = (
            max(1, min(100000, int(limit)))
            if limit is not None
            else (1500 if parsed_bbox is not None else 500)
        )
        items = get_cctv_feeds(
            lat=lat,
            lon=lon,
            radius_km=radius_km,
            bbox=parsed_bbox,
            limit=cctv_cap,
        )
        meta = get_layer_meta(name)
        if lat is None and lon is None and parsed_bbox is None and not meta.get("cached"):
            background_tasks.add_task(save_layer_snapshot, name, items)
        if parsed_bbox is not None:
            return {"layer": name, "count": len(items), "items": items, "bbox": list(parsed_bbox), "cap": cctv_cap, "windy_configured": windy_configured(), **meta}
        return {"layer": name, "count": len(items), "items": items, "cap": cctv_cap, "windy_configured": windy_configured(), **meta}

    handlers = {
        "earthquakes": get_earthquakes,
        "satellites": get_satellites,
        "mil_flights": get_mil_flights,
        "wildfires": get_eonet_events,
        "disasters": get_disasters,
        "cyclones": get_cyclones,
        "cables": get_submarine_cables,
        "landing_points": get_cable_landing_points,
        "hubs": get_hubs,
        "capitals": get_capitals,
        "cities": get_cities,
        "maritime": get_maritime,
        "weather_grid": get_weather_grid,
        "air_quality": get_air_quality_grid,
        "space_weather": get_space_weather,
        "ixps": get_ixps,
        "outages": get_internet_outages,
        "power_plants": get_power_plants,
        "live_news": get_live_news,
        "countries": get_countries,
    }
    if name in handlers:
        raw_items = handlers[name]()
        meta = get_layer_meta(name)
        if not meta.get("cached"):
            background_tasks.add_task(save_layer_snapshot, name, raw_items)
        if parsed_bbox is not None and name not in ("cables",):
            items = filter_items_by_bbox(raw_items, parsed_bbox, cap=250)
        else:
            items = raw_items
        payload = {"layer": name, "count": len(items), "items": items, **meta}
        if parsed_bbox is not None:
            payload["bbox"] = list(parsed_bbox)
            payload["cap"] = 250
        if name == "maritime":
            payload["ais_configured"] = ais_configured()
        return payload

    if name == "landmarks":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for landmarks")
        try:
            coords = PointIntelParams(lat=lat, lon=lon)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc
        items = get_nearby_landmarks(coords.lat, coords.lon)
        return {"layer": name, "count": len(items), "items": items}
    if name == "street_imagery":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for street_imagery")
        try:
            coords = PointIntelParams(lat=lat, lon=lon)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc
        items = get_street_imagery_near(coords.lat, coords.lon)
        return {"layer": name, "count": len(items), "items": items}
    raise HTTPException(status_code=404, detail="Unknown layer")


@api_router.get(
    "/api/datasets/catalog",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def datasets_catalog():
    """Return available geospatial/ML datasets and current local cache counts."""
    return list_datasets_status()


def _run_geo_sync_job(include_india_full: bool) -> Dict[str, Any]:
    with _SYNC_LOCK:
        _SYNC_STATE["running"] = True
        _SYNC_STATE["started_at"] = time.time()
        _SYNC_STATE["last_error"] = None
    try:
        counts = sync_all_geo_datasets(include_india_full=include_india_full)
        with _SYNC_LOCK:
            _SYNC_STATE["last_counts"] = counts
            _SYNC_STATE["finished_at"] = time.time()
        return counts
    except Exception as exc:
        with _SYNC_LOCK:
            _SYNC_STATE["last_error"] = str(exc)
            _SYNC_STATE["finished_at"] = time.time()
        raise
    finally:
        with _SYNC_LOCK:
            _SYNC_STATE["running"] = False


@api_router.post(
    "/api/datasets/sync",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/data/refresh")),
        Depends(require_role("admin")),
    ],
)
def datasets_sync(include_india_full: bool = False, background: bool = False):
    """Download & index GeoNames, OurAirports, UN/LOCODE, Power Plants & India PIN/RTO/Rail into SQLite."""
    if background:
        with _SYNC_LOCK:
            if _SYNC_STATE["running"]:
                return {"status": "already_running", **_SYNC_STATE}
        t = threading.Thread(
            target=_run_geo_sync_job, args=(include_india_full,), daemon=True
        )
        t.start()
        return {"status": "started", "running": True}

    counts = _run_geo_sync_job(include_india_full=include_india_full)
    return {"status": "ok", "counts": counts, "geo_stats": get_geo_dataset_stats()}


@api_router.get(
    "/api/datasets/sync/status",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def datasets_sync_status():
    """Return status of background or recent geospatial dataset sync job."""
    with _SYNC_LOCK:
        state = dict(_SYNC_STATE)
    return {**state, "geo_stats": get_geo_dataset_stats()}


@api_router.post(
    "/api/datasets/fetch",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/data/refresh")),
        Depends(require_role("admin")),
    ],
)
def datasets_fetch(
    dataset_id: str = Form(...),
    limit: int = Form(25),
    region: str = Form("india"),
    download_images: bool = Form(False),
):
    """Fetch a specific geospatial dataset or ML benchmark subset (osv5m, mp16-pro, etc.)."""
    try:
        res = fetch_dataset_by_id(
            dataset_id,
            limit=max(1, min(2000, int(limit))),
            region=region,
            download_images=download_images,
        )
        return {"status": "ok", "result": res}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@api_router.get(
    "/api/flights",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def api_flights(
    bbox: Optional[str] = None,
    categories: Optional[str] = None,
    country: Optional[str] = None,
    status: Optional[str] = None,
    limit: Optional[int] = None,
):
    """Return ALL live global aircraft across OpenSky + ADS-B.lol + ADS-B.fi.

    Supports filtering by `?categories=`, `?country=` (ISO2 or country name),
    `?status=` (`emergency,takeoff,climbing,cruising,descending,approach,holding,taxi,ground`),
    `?bbox=minLat,minLon,maxLat,maxLon`, and optional `?limit=`.
    """
    parsed_bbox = _parse_bbox_param(bbox)
    try:
        parsed_cats = parse_flight_categories(categories)
        parsed_countries = parse_flight_countries(country)
        parsed_statuses = parse_flight_statuses(status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if limit is not None and (limit < 1 or limit > 30000):
        raise HTTPException(status_code=400, detail="limit must be between 1 and 30000")
    res = get_all_flights(
        bbox=parsed_bbox,
        categories=parsed_cats,
        countries=parsed_countries,
        statuses=parsed_statuses,
        limit=limit,
    )
    return {
        "layer": "flights",
        "count": res["count"],
        "total_global": res["total_global"],
        "updated_at": res.get("updated_at"),
        "refresh_ttl_s": res.get("refresh_ttl_s", 30),
        "counts": res["counts"],
        "status_counts": res.get("status_counts", {}),
        "countries_active": res.get("countries_active", 0),
        "countries": res.get("countries", []),
        "sources": res["sources"],
        "items": res["items"],
    }


@api_router.get(
    "/api/aircraft",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def api_aircraft_intel(icao24: str, callsign: Optional[str] = None):
    """Enrich a single aircraft by ICAO24 hex with airframe, operator, route & live ADS-B data."""
    try:
        safe_hex = validate_icao24(icao24)
        safe_cs = validate_callsign(callsign)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_aircraft_intel(safe_hex, callsign=safe_cs)


@api_router.get(
    "/api/layers/cctv/windy",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def layer_cctv_windy(countries: Optional[str] = None, limit: Optional[int] = None):
    """Return fresh cached Windy Webcams API v3 feeds (8-min TTL for tokenized URLs)."""
    if not windy_configured():
        return {
            "layer": "cctv-windy",
            "configured": False,
            "count": 0,
            "cache_ttl_s": 480,
            "items": [],
        }
    try:
        items = get_windy_webcams_cached(countries=countries, max_cameras=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "layer": "cctv-windy",
        "configured": True,
        "count": len(items),
        "cache_ttl_s": 480,
        "items": items,
    }


_ADSB_CACHE: Dict[str, Tuple[float, dict]] = {}
_ADSB_TTL_S = 20.0


@api_router.get(
    "/api/tactical/aircraft",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def tactical_aircraft(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    radius_nm: int = 250,
):
    """Server-side proxy for adsb.lol military/unfiltered aircraft (adds CORS for browser)."""
    import json
    import time
    import urllib.request

    if lat is not None and lon is not None:
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            raise HTTPException(status_code=400, detail="lat/lon out of range")
        r_nm = max(25, min(250, int(radius_nm)))
        cache_key = f"pt:{lat:.1f}:{lon:.1f}:{r_nm}"
        target_url = f"https://api.adsb.lol/v2/point/{lat:.3f}/{lon:.3f}/{r_nm}"
        mode = "point"
    else:
        cache_key = "mil"
        target_url = "https://api.adsb.lol/v2/mil"
        mode = "mil"

    now = time.time()
    cached = _ADSB_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _ADSB_TTL_S:
        return cached[1]

    if not target_url.startswith("https://api.adsb.lol/"):
        raise HTTPException(status_code=400, detail="Disallowed upstream URL")

    try:
        req = urllib.request.Request(
            target_url,
            headers={"User-Agent": "GeoDetector/2.0"},
        )
        with urllib.request.urlopen(req, timeout=8) as resp:  # nosec B310
            raw = json.loads(resp.read().decode("utf-8", "ignore"))
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=sanitize_error_detail(exc, "adsb.lol upstream unavailable"),
        ) from exc

    items = []
    for ac in (raw.get("ac") or [])[:300]:
        a_lat = ac.get("lat")
        a_lon = ac.get("lon")
        if a_lat is None or a_lon is None:
            continue
        db_flags = ac.get("dbFlags") or 0
        alt_raw = ac.get("alt_baro")
        alt_ft = int(alt_raw) if isinstance(alt_raw, (int, float)) else None
        gs_raw = ac.get("gs")
        gs_kt = round(float(gs_raw)) if isinstance(gs_raw, (int, float)) else None
        trk_raw = ac.get("track")
        trk_deg = round(float(trk_raw)) if isinstance(trk_raw, (int, float)) else None
        items.append(
            {
                "hex": str(ac.get("hex") or "").upper()[:12],
                "callsign": str(ac.get("flight") or "").strip()[:16],
                "reg": str(ac.get("r") or "").strip()[:16],
                "type": str(ac.get("t") or "").strip()[:12],
                "isMil": bool(mode == "mil" or (isinstance(db_flags, int) and (db_flags & 1))),
                "lat": float(a_lat),
                "lon": float(a_lon),
                "altFt": alt_ft,
                "gsKt": gs_kt,
                "trackDeg": trk_deg,
            }
        )

    payload = {
        "source": "adsb.lol",
        "mode": mode,
        "count": len(items),
        "cache_ttl_s": int(_ADSB_TTL_S),
        "items": items,
    }
    _ADSB_CACHE[cache_key] = (now, payload)
    return payload


@api_router.post(
    "/api/assistant",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/assistant")),
        Depends(require_role("viewer")),
    ],
)
async def map_assistant(request: Request, body: AssistantRequest):
    """Natural-language map command endpoint (OSIRIS OI Assist style)."""
    await _enforce_turnstile(request)
    result = await heavy_guard.run_bounded(
        run_map_assistant,
        body.query,
        timeout_s=_INITIAL_SECURITY_CONFIG.request_timeout_s,
    )
    matched_scans: List[dict] = []
    for act in result.get("actions") or []:
        if act.get("type") == "query_scans":
            matched_scans = query_scans(
                country=act.get("country"),
                max_error_km=act.get("max_error_km"),
            )
            break
    result["scans"] = matched_scans
    return result


@api_router.get(
    "/api/sweep",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/sweep")),
        Depends(require_role("viewer")),
    ],
)
def geofence_sweep(
    lat: float,
    lon: float,
    radius_km: float = 50.0,
    format: str = "json",
    layers: Optional[str] = None,
):
    """Sweep latest SQLite layer snapshots within `radius_km` of `(lat, lon)`.

    Pass `format=geojson` for an RFC 7946 FeatureCollection export.
    """
    try:
        params = SweepQueryParams(
            lat=lat,
            lon=lon,
            radius_km=radius_km,
            format=format,
            layers=layers,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc

    hits = sweep_layer_snapshots(
        params.lat,
        params.lon,
        radius_km=params.radius_km,
        layers=params.layer_list,
    )
    if params.format == "geojson":
        return build_geojson_feature_collection(hits, params.lat, params.lon, params.radius_km)

    counts_by_layer: Dict[str, int] = {}
    for h in hits:
        counts_by_layer[h["layer"]] = counts_by_layer.get(h["layer"], 0) + 1
    return {
        "center": {"lat": round(params.lat, 6), "lon": round(params.lon, 6)},
        "radius_km": params.radius_km,
        "count": len(hits),
        "counts_by_layer": counts_by_layer,
        "items": hits,
    }


@api_router.get(
    "/api/data/summary",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def data_summary():
    """Return SQLite database stats, total saved scans, and latest OSINT feed snapshots."""
    return get_data_summary()


@api_router.post(
    "/api/data/refresh",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/data/refresh")),
        Depends(require_role("admin")),
    ],
)
def data_refresh():
    """Refresh all live OSINT feeds and persist latest snapshot counts to SQLite."""
    counts = refresh_all_snapshots()
    return {"status": "ok", "counts": counts, "summary": get_data_summary()}


@api_router.get(
    "/api/scans",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def get_scans(limit: int = 50):
    """Return persistent geolocation scan history from SQLite."""
    try:
        params = ScansLimitParams(limit=limit)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc
    items = list_scans(limit=params.limit)
    return {"count": len(items), "items": items}


@api_router.delete(
    "/api/scans",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/scans:delete")),
        Depends(require_role("admin")),
    ],
)
def delete_scans():
    """Clear all saved scan history from SQLite."""
    deleted = clear_scans()
    return {"status": "ok", "deleted": deleted}


@api_router.get(
    "/api/osint/geoip",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def osint_geoip(target: str):
    """Resolve a public domain, URL, or IP address to GeoIP & ASN metadata (SSRF-guarded)."""
    try:
        return lookup_host_geoip(target)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"GeoIP lookup failed: {exc}") from exc


@api_router.get(
    "/api/osint/solar",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def osint_solar(lat: float, lon: float, datetime: Optional[str] = None):
    """Compute solar elevation, azimuth, shadow direction, and daylight phase at (lat, lon)."""
    return {
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        **evaluate_solar_consistency(lat, lon, exif_datetime=datetime),
    }


@api_router.post(
    "/api/admin/purge",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/data/refresh")),
        Depends(require_role("admin")),
    ],
)
def admin_purge():
    """Purge expired scans, layer snapshots, and stale non-curated CCTV entries."""
    counts = purge_expired_records()
    return {"status": "ok", "purged": counts}


@api_router.get(
    "/api/point-intel",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/point-intel")),
        Depends(require_role("viewer")),
    ],
)
def point_intel(lat: float, lon: float):
    """Return weather, AQI, solar geometry, nearest capital, landmarks, street imagery & closest CCTV."""
    try:
        params = PointIntelParams(lat=lat, lon=lon)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc

    with ThreadPoolExecutor(max_workers=7) as pool:
        f_weather = pool.submit(get_weather_at, params.lat, params.lon)
        f_aq = pool.submit(get_air_quality_at, params.lat, params.lon)
        f_place_full = pool.submit(_reverse_geocode_full, params.lat, params.lon)
        f_landmarks = pool.submit(get_nearby_landmarks, params.lat, params.lon)
        f_street = pool.submit(get_street_imagery_near, params.lat, params.lon)
        f_solar = pool.submit(evaluate_solar_consistency, params.lat, params.lon, None)
        f_cctv = pool.submit(get_nearest_cctv_camera, params.lat, params.lon, 100.0)

        weather = f_weather.result()
        place_name, country_name, country_code = f_place_full.result()
        utc_off = weather.get("utc_offset_seconds") if isinstance(weather, dict) else None
        capital = get_nearest_capital(
            params.lat,
            params.lon,
            country_name=country_name,
            utc_offset_seconds=utc_off,
        )
        if country_code:
            try:
                cd = get_country_detail(country_code, include_indicators=False)
                if cd and cd.get("capital"):
                    if str(capital.get("nearest_capital") or "").lower() != str(cd["capital"]).lower():
                        capital["nearest_capital"] = cd["capital"]
                        capital["country"] = cd.get("name") or capital["country"]
                        capital["distance_km"] = round(
                            haversine_km(params.lat, params.lon, float(cd["lat"]), float(cd["lon"])),
                            1,
                        )
            except Exception:
                pass
        return {
            "lat": round(params.lat, 5),
            "lon": round(params.lon, 5),
            "dms": format_dms(params.lat, params.lon),
            "capital": capital,
            "weather": weather,
            "air_quality": f_aq.result(),
            "solar": f_solar.result(),
            "nearby_landmarks": (f_landmarks.result() or [])[:6],
            "street_imagery": (f_street.result() or [])[:3],
            "place_name": place_name,
            "nearest_cctv": f_cctv.result(),
        }


@api_router.get(
    "/api/recon",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/recon")),
        Depends(require_role("viewer")),
    ],
)
async def cyber_recon(request: Request, target: str):
    """Cyber-OSINT reconnaissance endpoint (DNS, WHOIS, IP/ASN geolocation, URLhaus).

    Strictly rejects private, loopback, link-local, and reserved IP addresses (SSRF guard).
    """
    await _enforce_turnstile(request)
    try:
        cleaned_target = validate_domain_or_ip(target)
        sanitize_recon_target(cleaned_target)
    except ValueError as exc:
        reason = sanitize_error_detail(exc, "Invalid recon target")
        log_security_event(
            "ssrf_blocked",
            request_id=_get_request_id(request),
            client_ip=get_client_ip(request),
            endpoint=request.url.path,
            method=request.method,
            status_code=400,
            outcome="blocked",
            reason=reason,
        )
        raise HTTPException(status_code=400, detail=reason) from exc
    log_security_event(
        "recon_request",
        request_id=_get_request_id(request),
        client_ip=get_client_ip(request),
        endpoint=request.url.path,
        method=request.method,
        status_code=200,
        outcome="allowed",
        details={"target": cleaned_target},
    )
    return await heavy_guard.run_bounded(
        run_recon,
        cleaned_target,
        timeout_s=_INITIAL_SECURITY_CONFIG.request_timeout_s,
    )


@api_router.get(
    "/api/country/{code}",
    dependencies=[
        Depends(rate_limiter.limit_dependency("default")),
        Depends(require_role("viewer")),
    ],
)
def country_intel(code: str):
    """Return full profile, World Bank indicators, live weather, and cross-filtered live activity for one country."""
    try:
        safe_code = validate_country_code(code)
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail=sanitize_error_detail(exc, "Invalid country code")
        ) from exc
    detail = get_country_detail(safe_code, include_indicators=True)
    if detail is None:
        raise HTTPException(status_code=404, detail="Country not found")

    clat, clon = float(detail["lat"]), float(detail["lon"])
    cname = detail["name"].lower()
    ccap = (detail.get("capital") or "").lower()

    def _within(items, km_limit):
        out = []
        for it in items:
            try:
                d = haversine_km(clat, clon, float(it["lat"]), float(it["lon"]))
                if d <= km_limit:
                    out.append({**it, "distance_km": round(d, 1)})
            except Exception:
                continue
        out.sort(key=lambda x: x["distance_km"])
        return out

    with ThreadPoolExecutor(max_workers=8) as pool:
        f_weather = pool.submit(get_weather_at, clat, clon)
        f_aq = pool.submit(get_air_quality_at, clat, clon)
        f_news = pool.submit(get_live_news, 24)
        f_hubs = pool.submit(get_hubs)
        f_cctv = pool.submit(get_cctv_feeds)
        f_quakes = pool.submit(get_earthquakes)
        f_fires = pool.submit(get_eonet_events)
        f_flights = pool.submit(get_flights)

        news_hits = []
        try:
            for n in f_news.result():
                loc = (n.get("location") or "").lower()
                title = (n.get("title") or "").lower()
                if (cname and (cname in loc or cname in title)) or (ccap and (ccap in loc or ccap in title)):
                    news_hits.append(n)
        except Exception:
            pass

        hubs_near = _within(f_hubs.result(), 1500)
        cctv_near = _within(f_cctv.result(), 2200)
        quakes_near = _within(f_quakes.result(), 1800)
        fires_near = _within(f_fires.result(), 1800)
        flights_near = _within(f_flights.result(), 1200)

        return {
            **detail,
            "weather": f_weather.result(),
            "air_quality": f_aq.result(),
            "activity": {
                "news": news_hits[:5],
                "news_count": len(news_hits),
                "earthquakes": quakes_near[:5],
                "earthquakes_count": len(quakes_near),
                "wildfires": fires_near[:5],
                "wildfires_count": len(fires_near),
                "flights_count": len(flights_near),
                "hubs": hubs_near[:5],
                "hubs_count": len(hubs_near),
                "cctv": cctv_near[:3],
                "cctv_count": len(cctv_near),
            },
        }


# ---------------------------------------------------------------------------
# Visual Verification (Mapillary Street-Level + Esri Zoom-17 Satellite Crop)
# ---------------------------------------------------------------------------


def _latlon_to_tile(lat: float, lon: float, zoom: int = 17) -> Tuple[int, int]:
    """Convert WGS84 (lat, lon) to Web Mercator XYZ tile indices (x, y)."""
    lat_clamped = max(-85.05112878, min(85.05112878, float(lat)))
    lon_clamped = max(-180.0, min(180.0, float(lon)))
    n = 1 << int(zoom)
    x = int((lon_clamped + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat_clamped)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    x = max(0, min(n - 1, x))
    y = max(0, min(n - 1, y))
    return x, y


def _build_bbox_around(lat: float, lon: float, radius_m: float = 250.0) -> Tuple[float, float, float, float]:
    """Return (min_lon, min_lat, max_lon, max_lat) bbox covering `radius_m` meters around (lat, lon)."""
    dlat = radius_m / 111_320.0
    cos_lat = max(0.1, math.cos(math.radians(lat)))
    dlon = radius_m / (111_320.0 * cos_lat)
    return (
        round(max(-180.0, lon - dlon), 6),
        round(max(-90.0, lat - dlat), 6),
        round(min(180.0, lon + dlon), 6),
        round(min(90.0, lat + dlat), 6),
    )


@api_router.get(
    "/api/verify-imagery",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/verify-imagery")),
        Depends(require_role("viewer")),
    ],
)
async def verify_imagery(lat: float, lon: float, radius_m: float = 250.0):
    """Return Esri zoom-17 satellite tile crop and nearby Mapillary street-level imagery."""
    try:
        params = VerifyImageryParams(lat=lat, lon=lon, radius_m=radius_m)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=_validation_error_detail(exc)) from exc
    lat = params.lat
    lon = params.lon
    safe_radius = params.radius_m
    zoom = 17
    tx, ty = _latlon_to_tile(lat, lon, zoom=zoom)
    esri_url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{zoom}/{ty}/{tx}"

    min_lon, min_lat, max_lon, max_lat = _build_bbox_around(lat, lon, radius_m=safe_radius)
    bbox_str = f"{min_lon},{min_lat},{max_lon},{max_lat}"
    token = os.getenv("MAPILLARY_TOKEN", "").strip()
    mapillary_images: List[dict] = []
    mapillary_error: Optional[str] = None

    if token:
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                resp = await client.get(
                    "https://graph.mapillary.com/images",
                    params={
                        "access_token": token,
                        "fields": "id,thumb_1024_url,captured_at,compass_angle,geometry",
                        "bbox": bbox_str,
                        "limit": 6,
                    },
                )
                resp.raise_for_status()
                payload = resp.json()
            for item in payload.get("data") or []:
                if not item.get("thumb_1024_url"):
                    continue
                coords = (item.get("geometry") or {}).get("coordinates") or []
                mapillary_images.append(
                    {
                        "id": str(item.get("id")),
                        "thumb_1024_url": item.get("thumb_1024_url"),
                        "captured_at": item.get("captured_at"),
                        "compass_angle": item.get("compass_angle"),
                        "lon": coords[0] if len(coords) >= 2 else None,
                        "lat": coords[1] if len(coords) >= 2 else None,
                    }
                )
        except Exception as exc:
            logger.warning("Mapillary lookup failed: %s", type(exc).__name__)
            mapillary_error = sanitize_error_detail(exc, "Street-level imagery lookup failed")

    return {
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "radius_m": safe_radius,
        "bbox": bbox_str,
        "esri_tile": {
            "z": zoom,
            "x": tx,
            "y": ty,
            "url": esri_url,
        },
        "mapillary_configured": bool(token),
        "mapillary_images": mapillary_images,
        "mapillary_error": mapillary_error,
    }


# ---------------------------------------------------------------------------
# Prediction & Batch Evaluation Endpoints
# ---------------------------------------------------------------------------


def _sse_frame(event_name: str, payload: dict) -> str:
    """Format a Server-Sent Events (SSE) frame."""
    return f"event: {event_name}\ndata: {json.dumps(payload)}\n\n"


def _enrich_prediction_context(
    raw_preds: List[Tuple[float, float, float]],
    exif_datetime: Optional[str],
) -> Tuple[List[Optional[str]], List[Dict[str, Any]], List[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Run reverse-geocoding, landmarks, Panoramax street imagery, and solar geometry in parallel."""
    top_lat, top_lon = raw_preds[0][0], raw_preds[0][1]
    with ThreadPoolExecutor(max_workers=6) as pool:
        geo_futures = [
            pool.submit(_reverse_geocode, lat, lon) if rank <= 3 else None
            for rank, (lat, lon, _prob) in enumerate(raw_preds, start=1)
        ]
        f_landmarks = pool.submit(get_nearby_landmarks, top_lat, top_lon)
        f_street = pool.submit(get_street_imagery_near, top_lat, top_lon)
        f_solar = pool.submit(evaluate_solar_consistency, top_lat, top_lon, exif_datetime)

        place_names = [f.result() if f is not None else None for f in geo_futures]
        return place_names, f_landmarks.result(), f_street.result(), f_solar.result()


async def _prepare_uploaded_image(
    file: Optional[UploadFile],
    image_url: Optional[str],
    *,
    strip_exif: Optional[bool] = None,
    client_ip: Optional[str] = None,
    request_id: Optional[str] = None,
    endpoint: Optional[str] = None,
    method: Optional[str] = None,
) -> Tuple[Path, str, dict]:
    """Read/download, scan, sanitize/re-encode, dedupe-check, and sandbox an image."""
    def _audit_reject(status_code: int, reason: str) -> None:
        log_security_event(
            "upload_rejected",
            request_id=request_id,
            client_ip=client_ip,
            endpoint=endpoint,
            method=method,
            status_code=status_code,
            outcome="blocked",
            reason=reason,
        )

    if file is None and not image_url:
        raise HTTPException(status_code=400, detail="Provide an image file or image_url")

    if file is not None:
        content = await file.read(MAX_UPLOAD_BYTES + 1)
        if not content:
            _audit_reject(400, "Uploaded file is empty")
            raise HTTPException(status_code=400, detail="Uploaded file is empty")
        if len(content) > MAX_UPLOAD_BYTES:
            _audit_reject(413, "Image exceeds 10 MB upload limit")
            raise HTTPException(
                status_code=413, detail="Image exceeds 10 MB upload limit"
            )
        raw_ct = (file.content_type or "").split(";", 1)[0].strip().lower()
        ct_to_check = None if (not raw_ct or raw_ct == "application/octet-stream") else raw_ct
        try:
            validate_image_bytes(content, content_type=ct_to_check)
        except ValueError as exc:
            reason = sanitize_error_detail(
                exc, "Uploaded file must be a valid JPEG, PNG, or WEBP image"
            )
            _audit_reject(400, reason)
            raise HTTPException(
                status_code=400,
                detail=reason,
            ) from exc
        source_name = file.filename or "upload"
    else:
        if not image_url:
            raise HTTPException(status_code=400, detail="Provide an image file or image_url")
        content, _detected_fmt, _final_url = await request_guard.run_bounded(
            fetch_image_bytes_safe,
            image_url,
            max_bytes=MAX_UPLOAD_BYTES,
            max_redirects=5,
            timeout_s=10.0,
        )
        source_name = image_url

    try:
        await request_guard.run_bounded(scan_bytes_for_malware, content)
    except ValueError as exc:
        reason = sanitize_error_detail(exc, "Image rejected by security scan")
        _audit_reject(400, reason)
        raise HTTPException(status_code=400, detail=reason) from exc

    scrub_exif = should_scrub_exif(strip_exif)
    try:
        sanitized = await request_guard.run_bounded(
            sanitize_and_reencode_image,
            content,
            scrub_exif=scrub_exif,
        )
    except ValueError as exc:
        reason = sanitize_error_detail(exc, "Uploaded image failed safety validation")
        _audit_reject(400, reason)
        raise HTTPException(status_code=400, detail=reason) from exc

    if client_ip:
        ahash = await request_guard.run_bounded(compute_ahash, sanitized["bytes"])
        image_dedupe_cache.check_and_record(
            client_ip,
            sanitized["sha256"],
            ahash=ahash,
        )

    tmp_path = sandboxed_temp_path(suffix=sanitized["suffix"])
    tmp_path.write_bytes(sanitized["bytes"])

    try:
        validate_image_file(tmp_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        _audit_reject(400, "Uploaded file is not a valid image")
        raise

    return tmp_path, source_name, sanitized


def _finalize_prediction_payload(
    *,
    source_name: str,
    region: str,
    device_name: str,
    elapsed_ms: float,
    predictions: List[dict],
    top_place: Optional[str],
    landmarks: List[dict],
    street_imagery: Optional[List[dict]] = None,
    solar_context: Optional[dict] = None,
    exif_gps: Optional[Tuple[float, float]],
    exif_info: Dict[str, Any],
    ocr_text: List[str],
    ocr_matches: Optional[List[dict]] = None,
    reranked_by_ocr: bool = False,
    reasoning: Optional[dict],
    true_lat: Optional[float],
    true_lon: Optional[float],
    exif_scrubbed: bool = False,
    privacy_warning: Optional[str] = None,
    image_sha256: Optional[str] = None,
) -> dict:
    """Compute distance error, persist scan to SQLite, and build unified API response."""
    effective_exif_gps = None if exif_scrubbed else exif_gps
    actual: Optional[dict] = None
    if true_lat is not None and true_lon is not None:
        actual = {"lat": true_lat, "lon": true_lon, "source": "manual"}
    elif effective_exif_gps is not None:
        actual = {"lat": effective_exif_gps[0], "lon": effective_exif_gps[1], "source": "exif"}

    error_km: Optional[float] = None
    tier: Optional[str] = None
    if actual is not None and predictions:
        error_km = round(
            haversine_km(
                predictions[0]["lat"],
                predictions[0]["lon"],
                actual["lat"],
                actual["lon"],
            ),
            2,
        )
        tier = _accuracy_tier(error_km)

    stored_exif_info = (
        {"resolution": exif_info.get("resolution"), "camera": None, "datetime": None}
        if exif_scrubbed
        else exif_info
    )
    scan_id = record_scan(
        source_name=source_name,
        region=region.lower(),
        device=device_name,
        place_name=top_place,
        predictions=predictions,
        error_km=error_km,
        accuracy_tier=tier,
        exif_info=stored_exif_info,
        reasoning=reasoning,
    )

    return {
        "scan_id": scan_id,
        "region": region.lower(),
        "device": device_name,
        "inference_ms": round(elapsed_ms, 1),
        "place_name": top_place,
        "nearby_landmarks": landmarks,
        "street_imagery": street_imagery or [],
        "solar_context": solar_context,
        "predictions": predictions,
        "exif_gps": (
            {"lat": round(effective_exif_gps[0], 6), "lon": round(effective_exif_gps[1], 6)}
            if effective_exif_gps
            else None
        ),
        "exif_info": stored_exif_info,
        "exif_scrubbed": exif_scrubbed,
        "privacy_warning": privacy_warning,
        "image_sha256": image_sha256,
        "ocr_text": ocr_text,
        "ocr_matches": ocr_matches or [],
        "reranked_by_ocr": reranked_by_ocr,
        "reasoning": reasoning,
        "vlm_available": is_vlm_available(),
        "actual": actual,
        "error_km": error_km,
        "accuracy_tier": tier,
    }


@api_router.post(
    "/api/predict",
    dependencies=[
        Depends(_predict_rate_limit_dep("/api/predict")),
        Depends(require_role("viewer")),
    ],
)
async def predict_location(
    request: Request,
    file: Optional[UploadFile] = File(None),
    image_url: Optional[str] = Form(None),
    region: str = Form("world"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
    strip_exif: Optional[bool] = Form(None),
    cf_turnstile_token: Optional[str] = Form(None),
):
    global _INFERENCE_COUNT, _INFERENCE_TOTAL_MS

    await _enforce_turnstile(request, cf_turnstile_token)

    try:
        region = validate_region(region)
        top_k = validate_top_k(top_k)
        true_lat, true_lon = validate_optional_coords(true_lat, true_lon)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc, "Invalid parameters")) from exc

    tmp_path: Optional[Path] = None

    try:
        tmp_path, source_name, image_meta = await _prepare_uploaded_image(
            file,
            image_url,
            strip_exif=strip_exif,
            client_ip=get_client_ip(request),
            request_id=_get_request_id(request),
            endpoint=request.url.path,
            method=request.method,
        )

        def _run_inference() -> Tuple[LocationPredictor, list]:
            pred = get_predictor(region)
            return pred, pred.predict(tmp_path, top_k=top_k)

        exif_gps = image_meta.get("gps_coords")
        exif_info = image_meta.get("exif_info") or {
            "resolution": None,
            "camera": None,
            "datetime": None,
        }
        geoloc_mode = _resolve_geoloc_mode()
        use_vlm_only = geoloc_mode == "vlm_only"
        predictor: Optional[LocationPredictor] = None
        raw_preds: list = []
        elapsed_ms = 0.0
        device_name = "cpu"
        reasoning: Optional[dict] = None

        if not use_vlm_only:
            try:
                t0 = time.perf_counter()
                predictor, raw_preds = await heavy_guard.run_bounded(_run_inference)
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                device_name = predictor.device
                with _METRICS_LOCK:
                    _INFERENCE_COUNT += 1
                    _INFERENCE_TOTAL_MS += elapsed_ms
            except (ImportError, ModuleNotFoundError, RuntimeError) as exc:
                if geoloc_mode == "auto" and is_vlm_available():
                    logger.warning(
                        "GeoCLIP unavailable (%s); falling back to Vision API geolocation",
                        type(exc).__name__,
                    )
                    use_vlm_only = True
                else:
                    raise

        ocr_items = await heavy_guard.run_bounded(
            extract_ocr_clues_with_conf, tmp_path, min_conf=0.4
        )
        ocr_text = [item["text"] for item in ocr_items]
        ocr_matches = await asyncio.to_thread(match_ocr_to_locations, ocr_text)

        if use_vlm_only:
            if not is_vlm_available():
                raise HTTPException(
                    status_code=503,
                    detail="GeoCLIP is unavailable and VLM_API_KEY is not configured.",
                )
            t0 = time.perf_counter()
            reasoning = await heavy_guard.run_bounded(
                locate_with_vlm,
                tmp_path,
                ocr_text,
                exif_info=exif_info,
                region=region,
                top_k=min(top_k, 5),
            )
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            with _METRICS_LOCK:
                _INFERENCE_COUNT += 1
                _INFERENCE_TOTAL_MS += elapsed_ms
            raw_preds = _vlm_candidates_to_raw(reasoning, top_k=top_k)
            if not raw_preds:
                raise HTTPException(
                    status_code=502,
                    detail="Vision API did not return usable location coordinates.",
                )
            provider = str((reasoning or {}).get("provider") or "vlm")
            device_name = f"vlm:{provider}"

        raw_preds, reranked_by_ocr = _apply_ocr_rerank(raw_preds, ocr_matches, top_k)

        if raw_preds:
            place_names, landmarks, street_imagery, solar_context = await asyncio.to_thread(
                _enrich_prediction_context, raw_preds, exif_info.get("datetime")
            )
        else:
            place_names, landmarks, street_imagery, solar_context = [], [], [], None
        top_place = place_names[0] if place_names else None
        if use_vlm_only and not top_place and isinstance(reasoning, dict):
            top_place = ", ".join(
                p for p in (reasoning.get("region_guess"), reasoning.get("country_guess")) if p
            ) or None

        predictions: List[dict] = [
            {
                "rank": rank,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "dms": format_dms(lat, lon),
                "probability": round(prob, 6),
                "error_radius_km": _estimate_error_radius_km(prob, rank),
                "place_name": place_names[rank - 1],
                "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
            }
            for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
        ]

        if not use_vlm_only:
            reasoning = await heavy_guard.run_bounded(
                fuse_evidence,
                tmp_path,
                predictions[:5],
                ocr_text,
                exif_info=exif_info,
            )

        return _finalize_prediction_payload(
            source_name=source_name,
            region=region,
            device_name=device_name,
            elapsed_ms=elapsed_ms,
            predictions=predictions,
            top_place=top_place,
            landmarks=landmarks,
            street_imagery=street_imagery,
            solar_context=solar_context,
            exif_gps=exif_gps,
            exif_info=exif_info,
            ocr_text=ocr_text,
            ocr_matches=ocr_matches,
            reranked_by_ocr=reranked_by_ocr,
            reasoning=reasoning,
            true_lat=true_lat,
            true_lon=true_lon,
            exif_scrubbed=bool(image_meta.get("exif_scrubbed")),
            privacy_warning=image_meta.get("privacy_warning"),
            image_sha256=image_meta.get("sha256"),
        )
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


@api_router.post(
    "/api/predict/stream",
    dependencies=[
        Depends(_predict_rate_limit_dep("/api/predict/stream")),
        Depends(require_role("viewer")),
    ],
)
async def predict_location_stream(
    request: Request,
    file: Optional[UploadFile] = File(None),
    image_url: Optional[str] = Form(None),
    region: str = Form("world"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
    strip_exif: Optional[bool] = Form(None),
    cf_turnstile_token: Optional[str] = Form(None),
):
    """Streaming prediction pipeline using Server-Sent Events (SSE)."""
    await _enforce_turnstile(request, cf_turnstile_token)

    try:
        region = validate_region(region)
        top_k = validate_top_k(top_k)
        true_lat, true_lon = validate_optional_coords(true_lat, true_lon)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc, "Invalid parameters")) from exc

    tmp_path, source_name, image_meta = await _prepare_uploaded_image(
        file,
        image_url,
        strip_exif=strip_exif,
        client_ip=get_client_ip(request),
        request_id=_get_request_id(request),
        endpoint=request.url.path,
        method=request.method,
    )

    async def event_generator() -> AsyncIterator[str]:
        global _INFERENCE_COUNT, _INFERENCE_TOTAL_MS
        try:
            t_exif = time.perf_counter()
            exif_gps = image_meta.get("gps_coords")
            exif_info = image_meta.get("exif_info") or {
                "resolution": None,
                "camera": None,
                "datetime": None,
            }
            yield _sse_frame(
                "stage",
                {
                    "step": "exif",
                    "status": "done",
                    "ms": round((time.perf_counter() - t_exif) * 1000.0, 1),
                    "scrubbed": bool(image_meta.get("exif_scrubbed")),
                },
            )

            def _run_inference() -> Tuple[LocationPredictor, list]:
                pred = get_predictor(region)
                return pred, pred.predict(tmp_path, top_k=top_k)

            geoloc_mode = _resolve_geoloc_mode()
            use_vlm_only = geoloc_mode == "vlm_only"
            predictor: Optional[LocationPredictor] = None
            raw_preds: list = []
            elapsed_ms = 0.0
            device_name = "cpu"

            if use_vlm_only:
                yield _sse_frame(
                    "stage",
                    {
                        "step": "geoclip",
                        "status": "skipped",
                        "ms": 0.0,
                    },
                )
            else:
                t_geo = time.perf_counter()
                try:
                    predictor, raw_preds = await heavy_guard.run_bounded(_run_inference)
                    elapsed_ms = (time.perf_counter() - t_geo) * 1000.0
                    device_name = predictor.device
                    with _METRICS_LOCK:
                        _INFERENCE_COUNT += 1
                        _INFERENCE_TOTAL_MS += elapsed_ms
                    yield _sse_frame(
                        "stage",
                        {
                            "step": "geoclip",
                            "status": "done",
                            "ms": round(elapsed_ms, 1),
                        },
                    )
                except (ImportError, ModuleNotFoundError, RuntimeError) as exc:
                    if geoloc_mode == "auto" and is_vlm_available():
                        logger.warning(
                            "GeoCLIP unavailable in stream (%s); falling back to Vision API",
                            type(exc).__name__,
                        )
                        use_vlm_only = True
                        yield _sse_frame(
                            "stage",
                            {
                                "step": "geoclip",
                                "status": "skipped",
                                "ms": round((time.perf_counter() - t_geo) * 1000.0, 1),
                            },
                        )
                    else:
                        raise

            t_ocr = time.perf_counter()
            ocr_items = await heavy_guard.run_bounded(
                extract_ocr_clues_with_conf, tmp_path, 8, 0.4
            )
            ocr_text = [item["text"] for item in ocr_items]
            ocr_matches = await asyncio.to_thread(match_ocr_to_locations, ocr_text)
            yield _sse_frame(
                "stage",
                {
                    "step": "ocr",
                    "status": "done" if is_ocr_available() else "skipped",
                    "ms": round((time.perf_counter() - t_ocr) * 1000.0, 1),
                    "count": len(ocr_text),
                },
            )

            reasoning: Optional[dict] = None
            if use_vlm_only:
                if not is_vlm_available():
                    yield _sse_frame(
                        "error",
                        {"detail": "GeoCLIP is unavailable and VLM_API_KEY is not configured."},
                    )
                    return
                t_vlm = time.perf_counter()
                reasoning = await heavy_guard.run_bounded(
                    locate_with_vlm,
                    tmp_path,
                    ocr_text,
                    exif_info=exif_info,
                    region=region,
                    top_k=min(top_k, 5),
                )
                vlm_ms = (time.perf_counter() - t_vlm) * 1000.0
                elapsed_ms = vlm_ms
                with _METRICS_LOCK:
                    _INFERENCE_COUNT += 1
                    _INFERENCE_TOTAL_MS += vlm_ms
                raw_preds = _vlm_candidates_to_raw(reasoning, top_k=top_k)
                yield _sse_frame(
                    "stage",
                    {
                        "step": "vlm",
                        "status": "done" if raw_preds else "skipped",
                        "ms": round(vlm_ms, 1),
                    },
                )
                if not raw_preds:
                    yield _sse_frame(
                        "error",
                        {"detail": "Vision API did not return usable location coordinates."},
                    )
                    return
                provider = str((reasoning or {}).get("provider") or "vlm")
                device_name = f"vlm:{provider}"

            raw_preds, reranked_by_ocr = _apply_ocr_rerank(raw_preds, ocr_matches, top_k)

            t_rc = time.perf_counter()
            place_names: List[Optional[str]] = []
            for rank, (lat, lon, _prob) in enumerate(raw_preds, start=1):
                if rank <= 3:
                    place_names.append(
                        await request_guard.run_bounded(_reverse_geocode, lat, lon)
                    )
                else:
                    place_names.append(None)
            top_place = place_names[0] if place_names else None
            if use_vlm_only and not top_place and isinstance(reasoning, dict):
                top_place = ", ".join(
                    p for p in (reasoning.get("region_guess"), reasoning.get("country_guess")) if p
                ) or None
            yield _sse_frame(
                "stage",
                {
                    "step": "geocode",
                    "status": "done",
                    "ms": round((time.perf_counter() - t_rc) * 1000.0, 1),
                },
            )

            predictions: List[dict] = [
                {
                    "rank": rank,
                    "lat": round(lat, 6),
                    "lon": round(lon, 6),
                    "dms": format_dms(lat, lon),
                    "probability": round(prob, 6),
                    "error_radius_km": _estimate_error_radius_km(prob, rank),
                    "place_name": place_names[rank - 1],
                    "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
                }
                for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
            ]

            t_lm = time.perf_counter()
            landmarks = (
                await request_guard.run_bounded(
                    get_nearby_landmarks, raw_preds[0][0], raw_preds[0][1]
                )
                if raw_preds
                else []
            )
            street_imagery = (
                await request_guard.run_bounded(
                    get_street_imagery_near, raw_preds[0][0], raw_preds[0][1]
                )
                if raw_preds
                else []
            )
            solar_context = (
                evaluate_solar_consistency(
                    raw_preds[0][0], raw_preds[0][1], exif_info.get("datetime")
                )
                if raw_preds
                else None
            )
            yield _sse_frame(
                "stage",
                {
                    "step": "landmarks",
                    "status": "done",
                    "ms": round((time.perf_counter() - t_lm) * 1000.0, 1),
                    "count": len(landmarks),
                },
            )

            if not use_vlm_only:
                t_vlm = time.perf_counter()
                reasoning = await heavy_guard.run_bounded(
                    fuse_evidence,
                    tmp_path,
                    predictions[:5],
                    ocr_text,
                    exif_info=exif_info,
                )
                yield _sse_frame(
                    "stage",
                    {
                        "step": "vlm",
                        "status": "done" if reasoning is not None else "skipped",
                        "ms": round((time.perf_counter() - t_vlm) * 1000.0, 1),
                    },
                )

            payload = _finalize_prediction_payload(
                source_name=source_name,
                region=region,
                device_name=device_name,
                elapsed_ms=elapsed_ms,
                predictions=predictions,
                top_place=top_place,
                landmarks=landmarks,
                street_imagery=street_imagery,
                solar_context=solar_context,
                exif_gps=exif_gps,
                exif_info=exif_info,
                ocr_text=ocr_text,
                ocr_matches=ocr_matches,
                reranked_by_ocr=reranked_by_ocr,
                reasoning=reasoning,
                true_lat=true_lat,
                true_lon=true_lon,
                exif_scrubbed=bool(image_meta.get("exif_scrubbed")),
                privacy_warning=image_meta.get("privacy_warning"),
                image_sha256=image_meta.get("sha256"),
            )
            yield _sse_frame("result", payload)
        except HTTPException as exc:
            yield _sse_frame(
                "error",
                {"detail": sanitize_error_detail(exc.detail, "Request could not be completed")},
            )
        except Exception as exc:
            logger.exception("Unhandled error during /api/predict/stream", exc_info=exc)
            yield _sse_frame("error", {"detail": sanitize_error_detail(exc)})
        finally:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@api_router.post(
    "/api/evaluate",
    dependencies=[
        Depends(rate_limiter.limit_dependency("/api/evaluate")),
        Depends(require_role("admin")),
    ],
)
async def evaluate_dataset(
    file: UploadFile = File(...),
    region: str = Form("world"),
):
    """Evaluate a CSV (columns: image_path,lat,lon) against local images and report km-error metrics."""
    try:
        region = validate_region(region)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc, "Invalid region")) from exc

    raw = await file.read(MAX_EVAL_CSV_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="CSV file is empty")
    if len(raw) > MAX_EVAL_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file exceeds 2 MB limit")
    try:
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded") from exc

    required = {"image_path", "lat", "lon"}
    if not reader.fieldnames or not required.issubset(set(reader.fieldnames)):
        raise HTTPException(
            status_code=400, detail="CSV must contain columns: image_path,lat,lon"
        )

    def _resolve_eval_image_path(raw_value: str) -> Optional[Path]:
        if not isinstance(raw_value, str):
            return None
        cleaned = raw_value.strip()
        if not cleaned or "\x00" in cleaned or any(ord(ch) < 32 for ch in cleaned):
            return None
        candidate = Path(cleaned)
        if ".." in candidate.parts:
            return None
        allowed_roots = (Path(__file__).parent.resolve(), Path.cwd().resolve())
        try:
            resolved = candidate.resolve(strict=False)
        except (OSError, RuntimeError):
            return None
        if not any(resolved.is_relative_to(root) for root in allowed_roots):
            return None
        return resolved

    def _run_eval() -> dict:
        predictor = get_predictor(region)
        errors_km: List[float] = []
        rows_out: List[dict] = []

        for row in reader:
            raw_path = str(row["image_path"]).strip()
            img_path = _resolve_eval_image_path(raw_path)
            if img_path is None:
                rows_out.append({"image_path": sanitize_error_detail(raw_path, "invalid"), "error": "invalid or disallowed path"})
                continue
            if not img_path.exists():
                rows_out.append({"image_path": sanitize_error_detail(raw_path, "missing"), "error": "file not found"})
                continue
            try:
                true_lat, true_lon = validate_optional_coords(
                    float(row["lat"]), float(row["lon"])
                )
                if true_lat is None or true_lon is None:
                    raise ValueError("missing coordinates")
            except (TypeError, ValueError):
                rows_out.append({"image_path": str(img_path), "error": "invalid coordinates"})
                continue
            top_lat, top_lon, prob = predictor.predict(img_path, top_k=1)[0]
            err = round(haversine_km(top_lat, top_lon, true_lat, true_lon), 2)
            errors_km.append(err)
            rows_out.append(
                {
                    "image_path": str(img_path),
                    "pred_lat": round(top_lat, 5),
                    "pred_lon": round(top_lon, 5),
                    "prob": round(prob, 4),
                    "error_km": err,
                }
            )

        return {
            "region": region.lower(),
            "metrics": compute_metrics(errors_km, region=region),
            "results": rows_out,
        }

    return await heavy_guard.run_bounded(_run_eval)


# Serve the built Next.js static export (`frontend/out`) or Vite build (`frontend/dist`)
_FRONTEND_OUT = Path(__file__).parent / "frontend" / "out"
_FRONTEND_DIST = Path(__file__).parent / "frontend" / "dist"
_DIST_DIR = _FRONTEND_OUT if _FRONTEND_OUT.exists() else _FRONTEND_DIST


def create_app(security_config: Optional[SecurityConfig] = None) -> FastAPI:
    """Create and configure the hardened FastAPI application instance."""
    cfg = security_config or load_security_config()
    application = FastAPI(
        title="GeoDetector API (OSIRIS Tactical Globe + GeoCLIP)",
        version="2.1.0",
        lifespan=lifespan,
        docs_url=cfg.docs_url,
        redoc_url=cfg.redoc_url,
        openapi_url=cfg.openapi_url,
    )

    application.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origins,
        allow_credentials=False,
        allow_methods=cfg.allowed_cors_methods,
        allow_headers=cfg.allowed_cors_headers,
    )
    application.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=cfg.allowed_hosts,
    )
    application.add_middleware(BodySizeLimitMiddleware)
    install_error_handlers(application)

    async def _http_exception_audit_handler(
        request: Request, exc: HTTPException
    ) -> JSONResponse:
        event_type = _AUDIT_STATUS_EVENTS.get(exc.status_code)
        if event_type is not None:
            log_security_event(
                event_type,
                request_id=_get_request_id(request),
                client_ip=get_client_ip(request),
                endpoint=request.url.path,
                method=request.method,
                status_code=exc.status_code,
                outcome="blocked",
                reason=sanitize_error_detail(exc.detail, event_type),
            )
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=exc.headers,
        )

    application.add_exception_handler(HTTPException, _http_exception_audit_handler)

    application.include_router(api_router)
    try:
        from tokyo_live import router as tokyo_live_router

        application.include_router(tokyo_live_router)
    except Exception as _tokyo_err:  # pragma: no cover
        logger.warning("Could not mount /api/tokyo router: %s", _tokyo_err)
    if _DIST_DIR.exists():
        class _FreshHtmlStaticFiles(StaticFiles):
            def file_response(self, full_path, stat_result, scope, status_code=200):
                resp = super().file_response(full_path, stat_result, scope, status_code)
                path_norm = str(full_path).replace("\\", "/").lower()
                if path_norm.endswith(".html"):
                    resp.headers["Cache-Control"] = "no-cache, must-revalidate"
                elif "/assets/" in path_norm:
                    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                elif "/samples/" in path_norm or "/data/" in path_norm:
                    resp.headers["Cache-Control"] = "public, max-age=86400"
                return resp

        application.mount("/", _FreshHtmlStaticFiles(directory=str(_DIST_DIR), html=True), name="frontend")
    return application


app = create_app(_INITIAL_SECURITY_CONFIG)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "server:app",
        host="127.0.0.1",
        port=int(os.getenv("PORT", "8000")),
        reload=False,
    )
