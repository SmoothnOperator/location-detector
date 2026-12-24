"""FastAPI backend serving photo GPS geolocation predictions for the React frontend."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from geo_utils import INDIA_CENTER, extract_exif_gps, haversine_km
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

    return {
        "status": "ok",
        "device": "cuda" if torch.cuda.is_available() else "cpu",
        "loaded_regions": list(_PREDICTORS.keys()),
        "india_center": INDIA_CENTER,
    }


@app.post("/api/predict")
async def predict_location(
    file: UploadFile = File(...),
    region: str = Form("india"),
    top_k: int = Form(5),
    true_lat: Optional[float] = Form(None),
    true_lon: Optional[float] = Form(None),
):
    if top_k < 1 or top_k > 10:
        raise HTTPException(status_code=400, detail="top_k must be between 1 and 10")

    suffix = Path(file.filename or "upload.jpg").suffix or ".jpg"
    tmp_path: Optional[Path] = None

    try:
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(content)
            tmp_path = Path(tmp.name)

        predictor = get_predictor(region)
        raw_preds = predictor.predict(tmp_path, top_k=top_k)

        predictions: List[dict] = [
            {
                "rank": rank,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "probability": round(prob, 6),
                "google_maps_url": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}",
            }
            for rank, (lat, lon, prob) in enumerate(raw_preds, start=1)
        ]

        exif_gps = extract_exif_gps(tmp_path)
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

        return {
            "region": region.lower(),
            "device": predictor.device,
            "predictions": predictions,
            "exif_gps": (
                {"lat": round(exif_gps[0], 6), "lon": round(exif_gps[1], 6)}
                if exif_gps
                else None
            ),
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
