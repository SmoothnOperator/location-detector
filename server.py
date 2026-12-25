"""FastAPI backend serving photo GPS geolocation predictions & OSINT feeds.

Features:
- GeoCLIP inference with optional RTX CUDA FP16 & EXIF auto-orientation
- Security guards: SSRF URL blocking, 10 MB upload limit, image verification,
  tightened CORS, and per-IP sliding-window rate limiting on /api/predict
- Top-3 reverse geocoding, nearby OSM landmarks, and optional OCR clues
- Persistent SQLite scan history & layer snapshots
- Lightweight background OSINT refresh worker + health telemetry metrics
- Batch CSV evaluation endpoint (`POST /api/evaluate`)
"""

from __future__ import annotations

import asyncio
import csv
import io
import ipaddress
import json
import math
import os
import socket
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator, Dict, List, Optional, Tuple

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from pydantic import BaseModel

from assistant_utils import run_map_assistant
from backend_data import (
    ais_configured,
    build_geojson_feature_collection,
    clear_scans,
    filter_items_by_bbox,
    get_cctv_feeds,
    get_countries,
    get_country_detail,
    get_data_summary,
    get_latest_snapshot,
    get_live_news,
    get_maritime,
    get_nearest_cctv_camera,
    get_weather_grid,
    list_scans,
    query_scans,
    record_scan,
    refresh_all_snapshots,
    save_layer_snapshot,
    sweep_layer_snapshots,
    sync_cctv_cameras,
)
from recon_utils import run_recon, sanitize_recon_target
from geo_utils import INDIA_CENTER, compute_metrics, extract_exif_gps, haversine_km
from layers import (
    get_capitals,
    get_earthquakes,
    get_eonet_events,
    get_flights,
    get_gdelt_incidents,
    get_hubs,
    get_nearby_landmarks,
    get_nearest_capital,
    get_satellites,
    get_submarine_cables,
    get_weather_at,
)
from ocr_utils import extract_ocr_clues, extract_ocr_clues_with_conf, is_ocr_available
from predictor import LocationPredictor, get_cuda_diagnostics
from vlm_utils import fuse_evidence, is_vlm_available

# ---------------------------------------------------------------------------
# Configuration & Telemetry
# ---------------------------------------------------------------------------

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
RATE_LIMIT_MAX_REQUESTS = 15
RATE_LIMIT_WINDOW_S = 60.0

_START_TIME = time.time()
_PREDICTORS: Dict[str, LocationPredictor] = {}
_METRICS_LOCK = threading.Lock()
_INFERENCE_COUNT = 0
_INFERENCE_TOTAL_MS = 0.0
_RATE_BUCKETS: Dict[str, List[float]] = {}
_STOP_EVENT = threading.Event()


_CCTV_SYNC_INTERVAL_S = 6 * 3600  # 6 hours


def _bg_refresh_loop(interval_s: int) -> None:
    """Periodically refresh OSINT feeds and sync public CCTV camera networks (every 6h)."""
    # Small delay so server finishes binding immediately
    if _STOP_EVENT.wait(timeout=3):
        return
    last_cctv_sync = 0.0
    while not _STOP_EVENT.is_set():
        try:
            refresh_all_snapshots()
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


app = FastAPI(
    title="GeoDetector API (OSIRIS Tactical Globe + GeoCLIP)",
    version="2.0.0",
    lifespan=lifespan,
)

# Tightened CORS (override via comma-separated ALLOWED_ORIGINS env var)
_DEFAULT_ORIGINS = [
    "https://smoothnoperator.github.io",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
]
_env_origins = os.getenv("ALLOWED_ORIGINS", "").strip()
_allowed_origins = (
    [o.strip() for o in _env_origins.split(",") if o.strip()]
    if _env_origins
    else _DEFAULT_ORIGINS
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Security & Helper Functions
# ---------------------------------------------------------------------------


def check_rate_limit(client_ip: str) -> None:
    """In-memory per-IP sliding-window rate limit."""
    now = time.time()
    cutoff = now - RATE_LIMIT_WINDOW_S
    with _METRICS_LOCK:
        hits = [t for t in _RATE_BUCKETS.get(client_ip, []) if t > cutoff]
        if len(hits) >= RATE_LIMIT_MAX_REQUESTS:
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded ({RATE_LIMIT_MAX_REQUESTS} scans/{int(RATE_LIMIT_WINDOW_S)}s). Try again shortly.",
            )
        hits.append(now)
        _RATE_BUCKETS[client_ip] = hits


def validate_public_image_url(raw_url: str) -> str:
    """Block non-HTTP(S) schemes and private/loopback/link-local hosts (SSRF guard)."""
    cleaned = raw_url.strip()
    parsed = urllib.parse.urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http:// or https:// URLs are allowed")
    host = parsed.hostname
    if not host:
        raise HTTPException(status_code=400, detail="Invalid image URL host")
    if host.lower() in ("localhost", "0.0.0.0"):
        raise HTTPException(status_code=400, detail="Localhost URLs are not allowed")

    try:
        addr_infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail=f"Could not resolve host: {host}") from exc

    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise HTTPException(
                status_code=400,
                detail="URLs pointing to private or local IP addresses are blocked",
            )
    return cleaned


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
    region = region.lower().strip()
    if region not in ("india", "world"):
        raise HTTPException(status_code=400, detail="region must be 'india' or 'world'")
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


def _reverse_geocode(lat: float, lon: float) -> Optional[str]:
    """Resolve (lat, lon) to a human-readable place name via OpenStreetMap Nominatim."""
    try:
        query = urllib.parse.urlencode(
            {"lat": f"{lat:.6f}", "lon": f"{lon:.6f}", "format": "json", "zoom": 10}
        )
        req = urllib.request.Request(
            f"https://nominatim.openstreetmap.org/reverse?{query}",
            headers={"User-Agent": "LocationDetectorHUD/2.0"},
        )
        with urllib.request.urlopen(req, timeout=4) as resp:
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
        return label or data.get("display_name")
    except Exception:
        return None


def _extract_exif_info(image_path: Path) -> Dict[str, Optional[str]]:
    """Extract basic camera/image metadata for the EXIF Inspector card."""
    info: Dict[str, Optional[str]] = {
        "resolution": None,
        "camera": None,
        "datetime": None,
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
                    info["camera"] = f"{make} {model}".strip()
                dt = decoded.get("DateTimeOriginal") or decoded.get("DateTime")
                if dt:
                    info["datetime"] = str(dt)
    except Exception:
        pass
    return info


# ---------------------------------------------------------------------------
# Health, Layers, Telemetry & Scans Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health():
    cuda_diag = get_cuda_diagnostics()
    cuda_ok = bool(cuda_diag["cuda_available"])
    gpu_name = cuda_diag["gpu_name"]
    vram_gb = cuda_diag["vram_gb"]
    cuda_version = cuda_diag["cuda_version"]
    with _METRICS_LOCK:
        total = _INFERENCE_COUNT
        avg_ms = round(_INFERENCE_TOTAL_MS / total, 1) if total else None

    return {
        "status": "ok",
        "version": "2.0.0",
        "device": "cuda" if cuda_ok else "cpu",
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "cuda_version": cuda_version,
        "cuda_diagnostic": cuda_diag,
        "onnx_available": cuda_diag["onnx_available"],
        "onnx_model_exists": cuda_diag["onnx_model_exists"],
        "recommended_backend": cuda_diag["recommended_backend"],
        "ocr_available": is_ocr_available(),
        "vlm_available": is_vlm_available(),
        "ais_configured": ais_configured(),
        "loaded_regions": list(_PREDICTORS.keys()),
        "uptime_s": round(time.time() - _START_TIME, 1),
        "total_inferences": total,
        "avg_inference_ms": avg_ms,
        "india_center": INDIA_CENTER,
    }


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


@app.get("/api/layers/{layer_name}")
def get_layer(
    layer_name: str,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    bbox: Optional[str] = None,
):
    name = layer_name.lower().strip()
    parsed_bbox = _parse_bbox_param(bbox)
    handlers = {
        "earthquakes": get_earthquakes,
        "satellites": get_satellites,
        "flights": get_flights,
        "wildfires": get_eonet_events,
        "news": get_gdelt_incidents,
        "cables": get_submarine_cables,
        "hubs": get_hubs,
        "capitals": get_capitals,
        "maritime": get_maritime,
        "cctv": get_cctv_feeds,
        "weather_grid": get_weather_grid,
        "live_news": get_live_news,
        "countries": get_countries,
    }
    if name in handlers:
        if parsed_bbox is not None and name == "flights":
            items = get_flights(limit=250, bbox=parsed_bbox)
            if not items:
                cached = get_latest_snapshot("flights")
                items = filter_items_by_bbox(cached, parsed_bbox, cap=250)
        else:
            raw_items = handlers[name]()
            save_layer_snapshot(name, raw_items)
            if parsed_bbox is not None and name not in ("cables",):
                items = filter_items_by_bbox(raw_items, parsed_bbox, cap=250)
            else:
                items = raw_items
        payload = {"layer": name, "count": len(items), "items": items}
        if parsed_bbox is not None:
            payload["bbox"] = list(parsed_bbox)
            payload["cap"] = 250
        if name == "maritime":
            payload["ais_configured"] = ais_configured()
        return payload
    if name == "landmarks":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for landmarks")
        items = get_nearby_landmarks(lat, lon)
        return {"layer": "landmarks", "count": len(items), "items": items}
    raise HTTPException(status_code=404, detail=f"Unknown layer '{layer_name}'")


class AssistantRequest(BaseModel):
    query: str


@app.post("/api/assistant")
async def map_assistant(body: AssistantRequest):
    """Natural-language map command endpoint (OSIRIS OI Assist style)."""
    result = await run_map_assistant(body.query)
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


@app.get("/api/sweep")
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
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        raise HTTPException(status_code=400, detail="lat/lon out of bounds")
    safe_radius = max(1.0, min(2500.0, float(radius_km)))
    layer_list = (
        [s.strip().lower() for s in layers.split(",") if s.strip()]
        if layers
        else None
    )
    hits = sweep_layer_snapshots(lat, lon, radius_km=safe_radius, layers=layer_list)
    if format.lower().strip() == "geojson":
        return build_geojson_feature_collection(hits, lat, lon, safe_radius)

    counts_by_layer: Dict[str, int] = {}
    for h in hits:
        counts_by_layer[h["layer"]] = counts_by_layer.get(h["layer"], 0) + 1
    return {
        "center": {"lat": round(lat, 6), "lon": round(lon, 6)},
        "radius_km": safe_radius,
        "count": len(hits),
        "counts_by_layer": counts_by_layer,
        "items": hits,
    }


@app.get("/api/data/summary")
def data_summary():
    """Return SQLite database stats, total saved scans, and latest OSINT feed snapshots."""
    return get_data_summary()


@app.post("/api/data/refresh")
def data_refresh():
    """Refresh all live OSINT feeds and persist latest snapshot counts to SQLite."""
    counts = refresh_all_snapshots()
    return {"status": "ok", "counts": counts, "summary": get_data_summary()}


@app.get("/api/scans")
def get_scans(limit: int = 50):
    """Return persistent geolocation scan history from SQLite."""
    items = list_scans(limit=limit)
    return {"count": len(items), "items": items}


@app.delete("/api/scans")
def delete_scans():
    """Clear all saved scan history from SQLite."""
    deleted = clear_scans()
    return {"status": "ok", "deleted": deleted}


@app.get("/api/point-intel")
def point_intel(lat: float, lon: float):
    """Return live weather, nearest capital, approximate local time, place name, and closest CCTV (<=100 km)."""
    return {
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        "capital": get_nearest_capital(lat, lon),
        "weather": get_weather_at(lat, lon),
        "place_name": _reverse_geocode(lat, lon),
        "nearest_cctv": get_nearest_cctv_camera(lat, lon, max_km=100.0),
    }


@app.get("/api/recon")
def cyber_recon(target: str):
    """Cyber-OSINT reconnaissance endpoint (DNS, WHOIS, IP/ASN geolocation, URLhaus).

    Strictly rejects private, loopback, link-local, and reserved IP addresses (SSRF guard).
    """
    try:
        sanitize_recon_target(target)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return run_recon(target)


@app.get("/api/country/{code}")
def country_intel(code: str):
    """Return full profile, World Bank indicators, live weather, and cross-filtered live activity for one country."""
    detail = get_country_detail(code, include_indicators=True)
    if detail is None:
        raise HTTPException(status_code=404, detail=f"Country '{code}' not found")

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

    # Cross-filter live activity around this country using cached layer feeds
    news_hits = []
    try:
        for n in get_live_news(limit=24):
            loc = (n.get("location") or "").lower()
            title = (n.get("title") or "").lower()
            if (cname and (cname in loc or cname in title)) or (ccap and (ccap in loc or ccap in title)):
                news_hits.append(n)
    except Exception:
        pass

    hubs_near = _within(get_hubs(), 1500)
    cctv_near = _within(get_cctv_feeds(), 2200)
    quakes_near = _within(get_earthquakes(), 1800)
    fires_near = _within(get_eonet_events(), 1800)
    flights_near = _within(get_flights(), 1200)

    return {
        **detail,
        "weather": get_weather_at(clat, clon),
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


@app.get("/api/verify-imagery")
async def verify_imagery(lat: float, lon: float, radius_m: float = 250.0):
    """Return Esri zoom-17 satellite tile crop and nearby Mapillary street-level imagery."""
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        raise HTTPException(status_code=400, detail="lat/lon out of bounds")
    safe_radius = max(50.0, min(2000.0, float(radius_m)))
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
            mapillary_error = str(exc)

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


async def _prepare_uploaded_image(
    file: Optional[UploadFile],
    image_url: Optional[str],
) -> Tuple[Path, str]:
    """Read/download and verify an uploaded image file or public image URL."""
    if file is None and not image_url:
        raise HTTPException(status_code=400, detail="Provide an image file or image_url")

    if file is not None:
        suffix = Path(file.filename or "upload.jpg").suffix or ".jpg"
        content = await file.read(MAX_UPLOAD_BYTES + 1)
        if not content:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413, detail="Image exceeds 10 MB upload limit"
            )
        source_name = file.filename or "upload"
    else:
        if not image_url:
            raise HTTPException(status_code=400, detail="Provide an image file or image_url")
        safe_url = validate_public_image_url(image_url)
        suffix = ".jpg"
        req = urllib.request.Request(
            safe_url,
            headers={"User-Agent": "LocationDetectorHUD/2.0"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            content = resp.read(MAX_UPLOAD_BYTES + 1)
        if not content:
            raise HTTPException(status_code=400, detail="Downloaded image is empty")
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413, detail="Remote image exceeds 10 MB limit"
            )
        source_name = image_url

    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(content)
        tmp_path = Path(tmp.name)

    try:
        validate_image_file(tmp_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return tmp_path, source_name


def _finalize_prediction_payload(
    *,
    source_name: str,
    region: str,
    device_name: str,
    elapsed_ms: float,
    predictions: List[dict],
    top_place: Optional[str],
    landmarks: List[dict],
    exif_gps: Optional[Tuple[float, float]],
    exif_info: Dict[str, Optional[str]],
    ocr_text: List[str],
    reasoning: Optional[dict],
    true_lat: Optional[float],
    true_lon: Optional[float],
) -> dict:
    """Compute distance error, persist scan to SQLite, and build unified API response."""
    actual: Optional[dict] = None
    if true_lat is not None and true_lon is not None:
        actual = {"lat": true_lat, "lon": true_lon, "source": "manual"}
    elif exif_gps is not None:
        actual = {"lat": exif_gps[0], "lon": exif_gps[1], "source": "exif"}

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

    scan_id = record_scan(
        source_name=source_name,
        region=region.lower(),
        device=device_name,
        place_name=top_place,
        predictions=predictions,
        error_km=error_km,
        accuracy_tier=tier,
        exif_info=exif_info,
        reasoning=reasoning,
    )

    return {
        "scan_id": scan_id,
        "region": region.lower(),
        "device": device_name,
        "inference_ms": round(elapsed_ms, 1),
        "place_name": top_place,
        "nearby_landmarks": landmarks,
        "predictions": predictions,
        "exif_gps": (
            {"lat": round(exif_gps[0], 6), "lon": round(exif_gps[1], 6)}
            if exif_gps
            else None
        ),
        "exif_info": exif_info,
        "ocr_text": ocr_text,
        "reasoning": reasoning,
        "vlm_available": is_vlm_available(),
        "actual": actual,
        "error_km": error_km,
        "accuracy_tier": tier,
    }


@app.post("/api/predict")
async def predict_location(
    request: Request,
    file: Optional[UploadFile] = File(None),
    image_url: Optional[str] = Form(None),
    region: str = Form("world"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
):
    global _INFERENCE_COUNT, _INFERENCE_TOTAL_MS

    client_ip = request.client.host if request.client else "unknown"
    check_rate_limit(client_ip)

    if top_k < 1 or top_k > 10:
        raise HTTPException(status_code=400, detail="top_k must be between 1 and 10")

    tmp_path: Optional[Path] = None

    try:
        tmp_path, source_name = await _prepare_uploaded_image(file, image_url)

        t0 = time.perf_counter()
        predictor = get_predictor(region)
        raw_preds = predictor.predict(tmp_path, top_k=top_k)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        with _METRICS_LOCK:
            _INFERENCE_COUNT += 1
            _INFERENCE_TOTAL_MS += elapsed_ms

        # Reverse-geocode top 3 predictions (not just #1)
        place_names: List[Optional[str]] = [
            _reverse_geocode(lat, lon) if rank <= 3 else None
            for rank, (lat, lon, _prob) in enumerate(raw_preds, start=1)
        ]
        top_place = place_names[0] if place_names else None
        landmarks = (
            get_nearby_landmarks(raw_preds[0][0], raw_preds[0][1]) if raw_preds else []
        )

        predictions: List[dict] = [
            {
                "rank": rank,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "probability": round(prob, 6),
                "place_name": place_names[rank - 1],
                "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
            }
            for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
        ]

        exif_gps = extract_exif_gps(tmp_path)
        exif_info = _extract_exif_info(tmp_path)
        ocr_items = extract_ocr_clues_with_conf(tmp_path, min_conf=0.4)
        ocr_text = [item["text"] for item in ocr_items]
        reasoning = await fuse_evidence(
            tmp_path,
            predictions[:5],
            ocr_text,
            exif_info=exif_info,
        )

        return _finalize_prediction_payload(
            source_name=source_name,
            region=region,
            device_name=predictor.device,
            elapsed_ms=elapsed_ms,
            predictions=predictions,
            top_place=top_place,
            landmarks=landmarks,
            exif_gps=exif_gps,
            exif_info=exif_info,
            ocr_text=ocr_text,
            reasoning=reasoning,
            true_lat=true_lat,
            true_lon=true_lon,
        )
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


@app.post("/api/predict/stream")
async def predict_location_stream(
    request: Request,
    file: Optional[UploadFile] = File(None),
    image_url: Optional[str] = Form(None),
    region: str = Form("world"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
):
    """Streaming prediction pipeline using Server-Sent Events (SSE)."""
    client_ip = request.client.host if request.client else "unknown"
    check_rate_limit(client_ip)

    if top_k < 1 or top_k > 10:
        raise HTTPException(status_code=400, detail="top_k must be between 1 and 10")

    tmp_path, source_name = await _prepare_uploaded_image(file, image_url)

    async def event_generator() -> AsyncIterator[str]:
        global _INFERENCE_COUNT, _INFERENCE_TOTAL_MS
        try:
            # Stage 1: EXIF metadata extraction
            t_exif = time.perf_counter()
            exif_gps = await asyncio.to_thread(extract_exif_gps, tmp_path)
            exif_info = await asyncio.to_thread(_extract_exif_info, tmp_path)
            yield _sse_frame(
                "stage",
                {
                    "step": "exif",
                    "status": "done",
                    "ms": round((time.perf_counter() - t_exif) * 1000.0, 1),
                },
            )

            # Stage 2: GeoCLIP visual inference
            t_geo = time.perf_counter()
            predictor = await asyncio.to_thread(get_predictor, region)
            raw_preds = await asyncio.to_thread(predictor.predict, tmp_path, top_k=top_k)
            elapsed_ms = (time.perf_counter() - t_geo) * 1000.0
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

            # Stage 3: EasyOCR sign/text clues
            t_ocr = time.perf_counter()
            ocr_items = await asyncio.to_thread(
                extract_ocr_clues_with_conf, tmp_path, 8, 0.4
            )
            ocr_text = [item["text"] for item in ocr_items]
            yield _sse_frame(
                "stage",
                {
                    "step": "ocr",
                    "status": "done" if is_ocr_available() else "skipped",
                    "ms": round((time.perf_counter() - t_ocr) * 1000.0, 1),
                    "count": len(ocr_text),
                },
            )

            # Stage 4: Reverse geocoding (Top 3)
            t_rc = time.perf_counter()
            place_names: List[Optional[str]] = []
            for rank, (lat, lon, _prob) in enumerate(raw_preds, start=1):
                if rank <= 3:
                    place_names.append(await asyncio.to_thread(_reverse_geocode, lat, lon))
                else:
                    place_names.append(None)
            top_place = place_names[0] if place_names else None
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
                    "probability": round(prob, 6),
                    "place_name": place_names[rank - 1],
                    "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
                }
                for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
            ]

            # Stage 5: Nearby OSM landmarks
            t_lm = time.perf_counter()
            landmarks = (
                await asyncio.to_thread(
                    get_nearby_landmarks, raw_preds[0][0], raw_preds[0][1]
                )
                if raw_preds
                else []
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

            # Stage 6: VLM Evidence Fusion
            t_vlm = time.perf_counter()
            reasoning = await fuse_evidence(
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
                device_name=predictor.device,
                elapsed_ms=elapsed_ms,
                predictions=predictions,
                top_place=top_place,
                landmarks=landmarks,
                exif_gps=exif_gps,
                exif_info=exif_info,
                ocr_text=ocr_text,
                reasoning=reasoning,
                true_lat=true_lat,
                true_lon=true_lon,
            )
            yield _sse_frame("result", payload)
        except Exception as exc:
            yield _sse_frame("error", {"detail": str(exc)})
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


@app.post("/api/evaluate")
async def evaluate_dataset(
    file: UploadFile = File(...),
    region: str = Form("world"),
):
    """Evaluate a CSV (columns: image_path,lat,lon) against local images and report km-error metrics."""
    raw = await file.read(2 * 1024 * 1024)
    if not raw:
        raise HTTPException(status_code=400, detail="CSV file is empty")
    try:
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded") from exc

    required = {"image_path", "lat", "lon"}
    if not reader.fieldnames or not required.issubset(set(reader.fieldnames)):
        raise HTTPException(
            status_code=400, detail="CSV must contain columns: image_path,lat,lon"
        )

    predictor = get_predictor(region)
    errors_km: List[float] = []
    rows_out: List[dict] = []

    for row in reader:
        img_path = Path(str(row["image_path"]).strip())
        if not img_path.exists():
            rows_out.append({"image_path": str(img_path), "error": "file not found"})
            continue
        true_lat = float(row["lat"])
        true_lon = float(row["lon"])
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


# Serve the built Next.js static export (`frontend/out`) or legacy Vite build (`frontend/dist`)
_FRONTEND_OUT = Path(__file__).parent / "frontend" / "out"
_FRONTEND_DIST = Path(__file__).parent / "frontend" / "dist"
_DIST_DIR = _FRONTEND_OUT if _FRONTEND_OUT.exists() else _FRONTEND_DIST
if _DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "server:app",
        host="127.0.0.1",
        port=int(os.getenv("PORT", "8000")),
        reload=False,
    )
