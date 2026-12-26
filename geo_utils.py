"""Geolocation math, India bounding box, EXIF GPS reader, and evaluation metrics."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

# Approximate bounding box covering mainland India + islands
INDIA_BOUNDS = {
    "lat_min": 6.5,
    "lat_max": 35.5,
    "lon_min": 68.0,
    "lon_max": 97.5,
}
INDIA_CENTER = (22.5, 79.0)

# Distance accuracy buckets (in km) tailored for India-first evaluation
INDIA_THRESHOLDS_KM = [
    ("street_1km", 1.0),
    ("city_25km", 25.0),
    ("district_100km", 100.0),
    ("state_300km", 300.0),
]

WORLD_THRESHOLDS_KM = [
    ("street_1km", 1.0),
    ("city_25km", 25.0),
    ("region_200km", 200.0),
    ("country_750km", 750.0),
    ("continent_2500km", 2500.0),
]


def is_in_india(lat: float, lon: float) -> bool:
    """Return True if (lat, lon) lies within the India bounding box."""
    return (
        INDIA_BOUNDS["lat_min"] <= lat <= INDIA_BOUNDS["lat_max"]
        and INDIA_BOUNDS["lon_min"] <= lon <= INDIA_BOUNDS["lon_max"]
    )


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance between two GPS coordinates in kilometers."""
    earth_radius_km = 6371.0088
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)

    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return earth_radius_km * c


def _dms_to_decimal(dms, ref: str) -> float:
    """Convert EXIF degrees/minutes/seconds tuple to decimal degrees."""
    degrees = float(dms[0])
    minutes = float(dms[1])
    seconds = float(dms[2])
    decimal = degrees + (minutes / 60.0) + (seconds / 3600.0)
    if ref in ("S", "W"):
        decimal = -decimal
    return decimal


def extract_exif_gps(image_path: str | Path) -> Optional[Tuple[float, float]]:
    """Extract (lat, lon) from image EXIF metadata if present; otherwise return None."""
    try:
        from PIL import Image, ExifTags
    except ImportError:
        return None

    try:
        with Image.open(image_path) as img:
            exif = img.getexif()
            if not exif:
                return None

            gps_info = None
            for tag_id, value in exif.items():
                if ExifTags.TAGS.get(tag_id) == "GPSInfo":
                    gps_info = value
                    break

            if not gps_info and hasattr(exif, "get_ifd"):
                # Tag 0x8825 is GPSInfo IFD
                gps_info = exif.get_ifd(0x8825)

            if not gps_info:
                return None

            gps_data = {
                ExifTags.GPSTAGS.get(k, k): v for k, v in gps_info.items()
            }
            if (
                "GPSLatitude" in gps_data
                and "GPSLatitudeRef" in gps_data
                and "GPSLongitude" in gps_data
                and "GPSLongitudeRef" in gps_data
            ):
                lat = _dms_to_decimal(
                    gps_data["GPSLatitude"], str(gps_data["GPSLatitudeRef"])
                )
                lon = _dms_to_decimal(
                    gps_data["GPSLongitude"], str(gps_data["GPSLongitudeRef"])
                )
                return (lat, lon)
    except Exception:
        return None

    return None


def compute_metrics(
    errors_km: Iterable[float], region: str = "india"
) -> Dict[str, float]:
    """Compute median/mean km error and bucket accuracies."""
    values: List[float] = sorted(float(x) for x in errors_km)
    if not values:
        return {"count": 0, "median_km": 0.0, "mean_km": 0.0}

    n = len(values)
    mid = n // 2
    median = values[mid] if n % 2 == 1 else (values[mid - 1] + values[mid]) / 2.0
    mean = sum(values) / n

    thresholds = INDIA_THRESHOLDS_KM if region.lower() == "india" else WORLD_THRESHOLDS_KM
    metrics: Dict[str, float] = {
        "count": n,
        "median_km": round(median, 2),
        "mean_km": round(mean, 2),
    }
    for name, limit_km in thresholds:
        hit_rate = sum(1 for err in values if err <= limit_km) / n
        metrics[f"acc_{name}_pct"] = round(hit_rate * 100.0, 2)

    return metrics
