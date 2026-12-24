"""FastAPI backend serving photo GPS geolocation predictions for the React frontend."""

from __future__ import annotations

import json
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from geo_utils import INDIA_CENTER, extract_exif_gps, haversine_km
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
from backend_data import (
    clear_scans,
    get_cctv_feeds,
    get_data_summary,
    get_maritime,
    get_weather_grid,
    list_scans,
    record_scan,
    refresh_all_snapshots,
    save_layer_snapshot,
)
from ocr_utils import extract_ocr_clues, is_ocr_available
from predictor import LocationPredictor

app = FastAPI(title="Location Detector API (India-First)", version="1.0.0")

# Allow local Vite dev server (and any localhost origin during development)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_PREDICTORS: Dict[str, LocationPredictor] = {}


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


@app.get("/api/health")
def health():
    import torch

    cuda_ok = torch.cuda.is_available()
    gpu_name = torch.cuda.get_device_name(0) if cuda_ok else None
    vram_gb = (
        round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 1)
        if cuda_ok
        else None
    )

    return {
        "status": "ok",
        "device": "cuda" if cuda_ok else "cpu",
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "cuda_version": torch.version.cuda,
        "ocr_available": is_ocr_available(),
        "loaded_regions": list(_PREDICTORS.keys()),
        "india_center": INDIA_CENTER,
    }


def _reverse_geocode(lat: float, lon: float) -> Optional[str]:
    """Resolve (lat, lon) to a human-readable place name via OpenStreetMap Nominatim."""
    try:
        query = urllib.parse.urlencode(
            {"lat": f"{lat:.6f}", "lon": f"{lon:.6f}", "format": "json", "zoom": 10}
        )
        req = urllib.request.Request(
            f"https://nominatim.openstreetmap.org/reverse?{query}",
            headers={"User-Agent": "LocationDetectorHUD/1.0"},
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


@app.get("/api/layers/{layer_name}")
def get_layer(layer_name: str, lat: Optional[float] = None, lon: Optional[float] = None):
    name = layer_name.lower().strip()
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
    }
    if name in handlers:
        items = handlers[name]()
        save_layer_snapshot(name, items)
        return {"layer": name, "count": len(items), "items": items}
    if name == "landmarks":
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="lat and lon required for landmarks")
        items = get_nearby_landmarks(lat, lon)
        return {"layer": "landmarks", "count": len(items), "items": items}
    raise HTTPException(status_code=404, detail=f"Unknown layer '{layer_name}'")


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
    """Return live weather, nearest capital, approximate local time, and place name at (lat, lon)."""
    return {
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        "capital": get_nearest_capital(lat, lon),
        "weather": get_weather_at(lat, lon),
        "place_name": _reverse_geocode(lat, lon),
    }


@app.post("/api/predict")
async def predict_location(
    file: Optional[UploadFile] = File(None),
    image_url: Optional[str] = Form(None),
    region: str = Form("india"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
):
    if top_k < 1 or top_k > 10:
        raise HTTPException(status_code=400, detail="top_k must be between 1 and 10")
    if file is None and not image_url:
        raise HTTPException(status_code=400, detail="Provide an image file or image_url")

    tmp_path: Optional[Path] = None

    try:
        if file is not None:
            suffix = Path(file.filename or "upload.jpg").suffix or ".jpg"
            content = await file.read()
            if not content:
                raise HTTPException(status_code=400, detail="Uploaded file is empty")
        else:
            suffix = ".jpg"
            req = urllib.request.Request(
                image_url.strip(),
                headers={"User-Agent": "LocationDetectorHUD/1.0"},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                content = resp.read()
            if not content:
                raise HTTPException(status_code=400, detail="Downloaded image is empty")

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(content)
            tmp_path = Path(tmp.name)

        predictor = get_predictor(region)
        raw_preds = predictor.predict(tmp_path, top_k=top_k)

        top_place = (
            _reverse_geocode(raw_preds[0][0], raw_preds[0][1]) if raw_preds else None
        )
        landmarks = (
            get_nearby_landmarks(raw_preds[0][0], raw_preds[0][1]) if raw_preds else []
        )

        predictions: List[dict] = [
            {
                "rank": rank,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "probability": round(prob, 6),
                "place_name": top_place if rank == 1 else None,
                "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
            }
            for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
        ]

        exif_gps = extract_exif_gps(tmp_path)
        exif_info = _extract_exif_info(tmp_path)
        ocr_text = extract_ocr_clues(tmp_path)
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
            "actual": actual,
            "error_km": error_km,
            "accuracy_tier": tier,
        }
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


# Serve the built React frontend directly at "/" when available
_DIST_DIR = Path(__file__).parent / "frontend" / "dist"
if _DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("server:app", host="127.0.0.1", port=8000, reload=False)
