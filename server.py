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

import csv
import io
import ipaddress
import json
import os
import socket
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend_data import (
    ais_configured,
    clear_scans,
    cloudflare_radar_configured,
    get_air_quality_grid,
    get_cctv_feeds,
    get_countries,
    get_country_detail,
    get_data_summary,
    get_disasters,
    get_internet_outages,
    get_live_news,
    get_maritime,
    get_weather_grid,
    list_scans,
    record_scan,
    refresh_all_snapshots,
    reliefweb_configured,
    save_layer_snapshot,
)
from datasets_ml import fetch_dataset_by_id, list_datasets_status
from datasets_store import (
    get_geo_dataset_stats,
    match_ocr_to_locations,
    sync_all_geo_datasets,
)
from geo_utils import (
    INDIA_CENTER,
    compute_metrics,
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
from ocr_utils import extract_ocr_clues, is_ocr_available
from predictor import LocationPredictor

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
    while not _STOP_EVENT.is_set():
        try:
            refresh_all_snapshots()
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
    "https://git-harshcode.github.io",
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
        with urllib.request.urlopen(req, timeout=4, context=get_ssl_context()) as resp:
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


@app.get("/api/health")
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
        "device": "cuda" if cuda_ok else "cpu",
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "cuda_version": cuda_ver,
        "ocr_available": is_ocr_available(),
        "ais_configured": ais_configured(),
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
        "india_center": INDIA_CENTER,
        "geo_datasets": get_geo_dataset_stats()["counts"],
    }


@app.get("/api/radar/frames")
def radar_frames():
    """Return past-2h RainViewer radar frames (Universal Blue scheme 2, max zoom 7, no nowcast)."""
    return get_rainviewer_frames()


@app.get("/api/gibs/layers")
def gibs_layers():
    """Return NASA GIBS WMTS daily satellite reflectance catalog & attribution."""
    return get_gibs_catalog()


@app.get("/api/weather/metar")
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


@app.get("/api/layers/{layer_name}")
def get_layer(
    layer_name: str,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    lamin: Optional[float] = None,
    lomin: Optional[float] = None,
    lamax: Optional[float] = None,
    lomax: Optional[float] = None,
    theme: Optional[str] = None,
    query: Optional[str] = None,
    min_count: int = 1,
):
    name = layer_name.lower().strip()
    if name == "flights":
        bbox = (
            (lamin, lomin, lamax, lomax)
            if None not in (lamin, lomin, lamax, lomax)
            else None
        )
        items = get_flights(bbox=bbox)
        save_layer_snapshot(name, items)
        return {"layer": name, "count": len(items), "items": items, **get_layer_meta(name)}

    if name == "news":
        items = get_gdelt_incidents(theme=theme or "all", query=query, min_count=min_count)
        save_layer_snapshot(name, items)
        return {"layer": name, "count": len(items), "items": items, **get_layer_meta(name)}

    if name == "metar":
        items = get_metar_reports(lat=lat, lon=lon)
        save_layer_snapshot(name, items)
        return {"layer": name, "count": len(items), "items": items, **get_layer_meta(name)}

    handlers = {
        "earthquakes": get_earthquakes,
        "satellites": get_satellites,
        "mil_flights": get_mil_flights,
        "wildfires": get_eonet_events,
        "disasters": get_disasters,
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
        "live_news": get_live_news,
        "countries": get_countries,
    }
    if name in handlers:
        items = handlers[name]()
        save_layer_snapshot(name, items)
        payload = {"layer": name, "count": len(items), "items": items, **get_layer_meta(name)}
        if name == "maritime":
            payload["ais_configured"] = ais_configured()
        return payload
    if name == "landmarks":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for landmarks")
        items = get_nearby_landmarks(lat, lon)
        return {"layer": name, "count": len(items), "items": items}
    if name == "street_imagery":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for street_imagery")
        items = get_street_imagery_near(lat, lon)
        return {"layer": name, "count": len(items), "items": items}
    raise HTTPException(status_code=404, detail=f"Unknown layer '{layer_name}'")


@app.get("/api/datasets/catalog")
def datasets_catalog():
    """Return available geospatial/ML datasets and current local cache counts."""
    return list_datasets_status()


@app.post("/api/datasets/sync")
def datasets_sync(include_india_full: bool = False):
    """Download & index GeoNames, OurAirports, UN/LOCODE, Power Plants & India PIN/RTO into SQLite."""
    counts = sync_all_geo_datasets(include_india_full=include_india_full)
    return {"status": "ok", "counts": counts, "geo_stats": get_geo_dataset_stats()}


@app.post("/api/datasets/fetch")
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
    """Return exact timezone, weather, air quality, landmarks, Panoramax street imagery & place name."""
    return {
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        "dms": format_dms(lat, lon),
        "capital": get_nearest_capital(lat, lon),
        "weather": get_weather_at(lat, lon),
        "air_quality": get_air_quality_at(lat, lon),
        "nearby_landmarks": get_nearby_landmarks(lat, lon)[:6],
        "street_imagery": get_street_imagery_near(lat, lon)[:3],
        "place_name": _reverse_geocode(lat, lon),
    }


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
        "air_quality": get_air_quality_at(clat, clon),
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
# Prediction & Batch Evaluation Endpoints
# ---------------------------------------------------------------------------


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
    if file is None and not image_url:
        raise HTTPException(status_code=400, detail="Provide an image file or image_url")

    tmp_path: Optional[Path] = None

    try:
        if file is not None:
            suffix = Path(file.filename or "upload.jpg").suffix or ".jpg"
            content = await file.read(MAX_UPLOAD_BYTES + 1)
            if not content:
                raise HTTPException(status_code=400, detail="Uploaded file is empty")
            if len(content) > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413, detail="Image exceeds 10 MB upload limit"
                )
        else:
            if not image_url:
                raise HTTPException(status_code=400, detail="Provide an image file or image_url")
            safe_url = validate_public_image_url(image_url)
            suffix = ".jpg"
            req = urllib.request.Request(
                safe_url,
                headers={"User-Agent": "LocationDetectorHUD/2.0"},
            )
            with urllib.request.urlopen(req, timeout=10, context=get_ssl_context()) as resp:
                content = resp.read(MAX_UPLOAD_BYTES + 1)
            if not content:
                raise HTTPException(status_code=400, detail="Downloaded image is empty")
            if len(content) > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413, detail="Remote image exceeds 10 MB limit"
                )

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(content)
            tmp_path = Path(tmp.name)

        validate_image_file(tmp_path)

        t0 = time.perf_counter()
        predictor = get_predictor(region)
        raw_preds = predictor.predict(tmp_path, top_k=top_k)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        with _METRICS_LOCK:
            _INFERENCE_COUNT += 1
            _INFERENCE_TOTAL_MS += elapsed_ms

        ocr_text = extract_ocr_clues(tmp_path)
        ocr_matches = match_ocr_to_locations(ocr_text)
        raw_preds, reranked_by_ocr = _apply_ocr_rerank(raw_preds, ocr_matches, top_k)

        place_names: List[Optional[str]] = [
            _reverse_geocode(lat, lon) if rank <= 3 else None
            for rank, (lat, lon, _prob) in enumerate(raw_preds, start=1)
        ]
        top_place = place_names[0] if place_names else None
        landmarks = (
            get_nearby_landmarks(raw_preds[0][0], raw_preds[0][1]) if raw_preds else []
        )
        street_imagery = (
            get_street_imagery_near(raw_preds[0][0], raw_preds[0][1]) if raw_preds else []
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

        exif_gps = extract_exif_gps(tmp_path)
        exif_info = _extract_exif_info(tmp_path)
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
            source_name=(file.filename if file is not None else image_url) or "upload",
            region=region.lower(),
            device=predictor.device,
            place_name=top_place,
            predictions=predictions,
            error_km=error_km,
            accuracy_tier=tier,
            exif_info=exif_info,
        )

        return {
            "scan_id": scan_id,
            "region": region.lower(),
            "device": predictor.device,
            "inference_ms": round(elapsed_ms, 1),
            "place_name": top_place,
            "nearby_landmarks": landmarks,
            "street_imagery": street_imagery,
            "predictions": predictions,
            "exif_gps": (
                {"lat": round(exif_gps[0], 6), "lon": round(exif_gps[1], 6)}
                if exif_gps
                else None
            ),
            "exif_info": exif_info,
            "ocr_text": ocr_text,
            "ocr_matches": ocr_matches,
            "reranked_by_ocr": reranked_by_ocr,
            "actual": actual,
            "error_km": error_km,
            "accuracy_tier": tier,
        }
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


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


# Serve the built React frontend directly at "/" when available
_DIST_DIR = Path(__file__).parent / "frontend" / "dist"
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
