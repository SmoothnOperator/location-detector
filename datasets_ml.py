"""On-demand dataset catalog, streaming subset fetchers, and GeoCLIP gallery helpers.

Avoids downloading multi-terabyte image archives automatically; instead streams
lightweight CSV/metadata splits (e.g. OSV-5M test.csv, MP16-Pro metadata,
Google Landmarks v2 index) and creates ready-to-evaluate ``image_path,lat,lon``
CSVs and optional regional coordinate galleries inside ``datasets/`` & ``data/``.
"""

from __future__ import annotations

import csv
import io
import json
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

from datasets_store import get_geo_dataset_stats, sync_all_geo_datasets
from geo_utils import get_ssl_context, is_in_india


def _safe_urlopen(req: urllib.request.Request, timeout: float = 30.0):
    """Open an outbound HTTP/HTTPS request after validating URL scheme."""
    if urllib.parse.urlparse(req.full_url).scheme not in ("http", "https"):
        raise ValueError("Disallowed outbound URL scheme")
    return urllib.request.urlopen(req, timeout=timeout, context=get_ssl_context())  # nosec B310 — scheme validated above

BASE_DIR = Path(__file__).parent
DATASETS_DIR = BASE_DIR / "datasets"
DATA_DIR = BASE_DIR / "data"

OSV5M_TEST_CSV_URL = "https://huggingface.co/datasets/osv5m/osv5m/resolve/main/test.csv"
MP16_META_CSV_URL = (
    "https://huggingface.co/datasets/Jia-py/MP16-Pro/resolve/main/metadata/MP16_Pro_filtered.csv"
)
GLDV2_INFO_URL = (
    "https://raw.githubusercontent.com/cvdfoundation/google-landmark/master/README.md"
)

DATASET_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "geonames",
        "name": "GeoNames World Cities & Capitals",
        "kind": "sqlite_geo",
        "size_hint": "~3 MB zip (cities15000) / ~14 MB (IN.zip)",
        "license": "CC BY 4.0",
        "source": "https://download.geonames.org/export/dump/",
        "description": "Global cities, capitals, elevations, and IANA timezones for news geocoding, OCR city matching, and globe labels.",
    },
    {
        "id": "ourairports",
        "name": "OurAirports Global Airports",
        "kind": "sqlite_geo",
        "size_hint": "~10 MB CSV",
        "license": "Public Domain",
        "source": "https://ourairports.com/data/airports.csv",
        "description": "Global commercial and regional airports with IATA/ICAO codes, coordinates, and elevation.",
    },
    {
        "id": "un-locode",
        "name": "UN/LOCODE Maritime Ports",
        "kind": "sqlite_geo",
        "size_hint": "~11 MB CSV",
        "license": "Open Data",
        "source": "https://github.com/datasets/un-locode",
        "description": "Global seaports and maritime transport nodes parsed to decimal coordinates.",
    },
    {
        "id": "wri-power-plants",
        "name": "WRI Global Power Plant Database",
        "kind": "sqlite_geo",
        "size_hint": "~11 MB CSV (~35,000 plants)",
        "license": "CC BY 4.0",
        "source": "https://github.com/wri/global-power-plant-database",
        "description": "Geolocated power generation facilities worldwide with MW capacity and primary fuel.",
    },
    {
        "id": "india-codes",
        "name": "India Postal PINs & RTO Vehicle Codes",
        "kind": "sqlite_geo",
        "size_hint": "~15 MB CSV (~19,000 PINs + ~1,000 RTOs)",
        "license": "OGDL India / Community",
        "source": "https://github.com/dropdevrahul/pincodes-india + https://github.com/kishorek/India-Codes",
        "description": "Maps 6-digit Indian PIN codes and vehicle plate prefixes (e.g. MH12, DL01) to GPS coordinates for OCR matching.",
    },
    {
        "id": "india-railways",
        "name": "India Railway Stations & STD Codes",
        "kind": "sqlite_geo",
        "size_hint": "~1.5 MB GeoJSON (~8,000+ stations + STD codes)",
        "license": "ODbL / Community",
        "source": "https://github.com/datameet/railways",
        "description": "Maps Indian Railways station codes (e.g. NDLS, CSMT, SBC) and STD telephone area codes to GPS coordinates for OCR matching.",
    },
    {
        "id": "osv5m",
        "name": "OpenStreetView-5M (osv5m/osv5m)",
        "kind": "ml_benchmark",
        "size_hint": "Metadata stream (~5 MB sample) / Full archive ~multi-TB",
        "license": "CC BY-SA 4.0 / Mapillary",
        "source": "https://huggingface.co/datasets/osv5m/osv5m",
        "description": "5.1M geo-referenced street-view benchmark across 225 countries. Streams evaluation subsets and coordinates on demand.",
    },
    {
        "id": "mp16-pro",
        "name": "MP16-Pro (Jia-py/MP16-Pro)",
        "kind": "ml_benchmark",
        "size_hint": "Metadata stream / Full archive ~hundreds of GB",
        "license": "YFCC100M / Research",
        "source": "https://huggingface.co/datasets/Jia-py/MP16-Pro",
        "description": "Cleaned MediaEval Placing Task 16 metadata used for GeoCLIP-style training and coordinate gallery construction.",
    },
    {
        "id": "gldv2",
        "name": "Google Landmarks Dataset v2 (GLDv2)",
        "kind": "ml_benchmark",
        "size_hint": "Index metadata / Full archive ~500 GB",
        "license": "CC BY / Wikimedia Commons",
        "source": "https://github.com/cvdfoundation/google-landmark",
        "description": "5M images across 200k+ landmark classes for monument retrieval and landmark verification.",
    },
    {
        "id": "im2gps3k",
        "name": "Im2GPS3k / YFCC4k Benchmark",
        "kind": "ml_benchmark",
        "size_hint": "~3,000-4,000 test images",
        "license": "Research",
        "source": "https://github.com/Applied-Machine-Learning-Lab/G3",
        "description": "Standard academic photo geolocation evaluation benchmark compatible with `cli.py evaluate`.",
    },
]


def list_datasets_status() -> Dict[str, Any]:
    """Return full dataset catalog merged with live SQLite counts and local eval files."""
    geo_stats = get_geo_dataset_stats()
    counts = geo_stats["counts"]
    eval_files: List[Dict[str, Any]] = []
    if DATASETS_DIR.exists():
        for p in sorted(DATASETS_DIR.glob("*.csv")):
            eval_files.append(
                {"file": str(p.relative_to(BASE_DIR)), "bytes": p.stat().st_size}
            )

    items = []
    for ds in DATASET_CATALOG:
        entry = dict(ds)
        ds_id = ds["id"]
        if ds_id == "geonames":
            entry["cached_rows"] = counts.get("geonames_cities", 0)
        elif ds_id == "ourairports":
            entry["cached_rows"] = counts.get("airports", 0)
        elif ds_id == "un-locode":
            entry["cached_rows"] = counts.get("ports", 0)
        elif ds_id == "wri-power-plants":
            entry["cached_rows"] = counts.get("power_plants", 0)
        elif ds_id == "india-codes":
            entry["cached_rows"] = counts.get("india_pincodes", 0) + counts.get(
                "india_rto", 0
            )
        elif ds_id == "india-railways":
            entry["cached_rows"] = counts.get("india_rail_stations", 0) + counts.get(
                "india_std_codes", 0
            )
        else:
            entry["cached_rows"] = None
        items.append(entry)

    return {
        "datasets": items,
        "geo_stats": geo_stats,
        "local_eval_csvs": eval_files,
    }


def fetch_osv5m_subset(
    limit: int = 25,
    region: str = "world",
    download_images: bool = True,
    max_scan_rows: int = 25000,
) -> Dict[str, Any]:
    """Stream OSV-5M ``test.csv`` and build a local evaluation CSV + optional sample images."""
    reg = region.lower().strip()
    DATASETS_DIR.mkdir(parents=True, exist_ok=True)
    img_dir = DATASETS_DIR / "osv5m" / reg
    if download_images:
        img_dir.mkdir(parents=True, exist_ok=True)

    req = urllib.request.Request(
        OSV5M_TEST_CSV_URL,
        headers={"User-Agent": "LocationDetectorHUD/2.0"},
    )
    rows_collected: List[Dict[str, Any]] = []
    coords_for_gallery: List[Dict[str, Any]] = []
    scanned = 0

    with _safe_urlopen(req, timeout=30) as resp:
        text_stream = io.TextIOWrapper(resp, encoding="utf-8", errors="ignore")
        reader = csv.DictReader(text_stream)
        for row in reader:
            scanned += 1
            try:
                lat = float(row["latitude"])
                lon = float(row["longitude"])
            except (KeyError, TypeError, ValueError):
                continue

            country = (row.get("country") or "").strip().upper()
            if reg == "india" and country != "IN" and not is_in_india(lat, lon):
                if scanned >= max_scan_rows:
                    break
                continue

            img_id = str(row.get("id") or scanned).strip()
            thumb_url = (row.get("thumb_original_url") or "").strip()
            local_img_path = ""

            if download_images and thumb_url.startswith("http"):
                dest = img_dir / f"{img_id}.jpg"
                if not dest.exists():
                    try:
                        ireq = urllib.request.Request(
                            thumb_url,
                            headers={"User-Agent": "LocationDetectorHUD/2.0"},
                        )
                        with _safe_urlopen(ireq, timeout=10) as ir:
                            data = ir.read(5 * 1024 * 1024)
                        if len(data) > 512:
                            dest.write_bytes(data)
                            local_img_path = str(dest)
                    except Exception:
                        local_img_path = ""
                else:
                    local_img_path = str(dest)

            if download_images and not local_img_path:
                if scanned >= max_scan_rows:
                    break
                continue

            rec = {
                "image_path": local_img_path or thumb_url,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "country": country,
                "city": (row.get("city") or "").strip(),
                "id": img_id,
            }
            rows_collected.append(rec)
            coords_for_gallery.append({"lat": rec["lat"], "lon": rec["lon"]})
            if len(rows_collected) >= limit or scanned >= max_scan_rows:
                break

    csv_path = DATASETS_DIR / f"osv5m_{reg}_eval.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(
            f, fieldnames=["image_path", "lat", "lon", "country", "city", "id"]
        )
        writer.writeheader()
        writer.writerows(rows_collected)

    if reg == "india" and coords_for_gallery:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        gal_path = DATA_DIR / "india_gallery_extra.csv"
        with gal_path.open("w", encoding="utf-8", newline="") as gf:
            gw = csv.DictWriter(gf, fieldnames=["lat", "lon"])
            gw.writeheader()
            gw.writerows(coords_for_gallery)

    return {
        "dataset": "osv5m",
        "region": reg,
        "scanned_rows": scanned,
        "collected": len(rows_collected),
        "csv_path": str(csv_path),
    }


def fetch_mp16_subset(
    limit: int = 200,
    region: str = "india",
    max_scan_rows: int = 40000,
) -> Dict[str, Any]:
    """Stream MP16-Pro filtered metadata CSV and save coordinates/metadata CSV."""
    reg = region.lower().strip()
    DATASETS_DIR.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(
        MP16_META_CSV_URL,
        headers={"User-Agent": "LocationDetectorHUD/2.0"},
    )
    rows_out: List[Dict[str, Any]] = []
    scanned = 0

    with _safe_urlopen(req, timeout=30) as resp:
        text_stream = io.TextIOWrapper(resp, encoding="utf-8", errors="ignore")
        reader = csv.DictReader(text_stream)
        for row in reader:
            scanned += 1
            lat_raw = row.get("LAT") or row.get("latitude") or row.get("lat")
            lon_raw = row.get("LON") or row.get("longitude") or row.get("lon")
            try:
                lat = float(lat_raw)  # type: ignore[arg-type]
                lon = float(lon_raw)  # type: ignore[arg-type]
            except (TypeError, ValueError):
                continue

            if reg == "india" and not is_in_india(lat, lon):
                if scanned >= max_scan_rows:
                    break
                continue

            rows_out.append(
                {
                    "image_path": row.get("IMG_ID") or row.get("id") or "",
                    "lat": round(lat, 6),
                    "lon": round(lon, 6),
                    "country": row.get("country") or "",
                    "city": row.get("city") or "",
                }
            )
            if len(rows_out) >= limit or scanned >= max_scan_rows:
                break

    csv_path = DATASETS_DIR / f"mp16_{reg}_coords.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(
            f, fieldnames=["image_path", "lat", "lon", "country", "city"]
        )
        writer.writeheader()
        writer.writerows(rows_out)

    return {
        "dataset": "mp16-pro",
        "region": reg,
        "scanned_rows": scanned,
        "collected": len(rows_out),
        "csv_path": str(csv_path),
    }


def export_india_gallery_from_sqlite(limit: int = 15000) -> Dict[str, Any]:
    """Export dense India coordinates from GeoNames + PIN codes to ``data/india_gallery_extra.csv``."""
    from datasets_store import _connect, _DB_LOCK, init_geo_tables
    from contextlib import closing

    init_geo_tables()
    coords: List[Dict[str, float]] = []
    seen = set()
    with _DB_LOCK:
        with closing(_connect()) as conn:
            for q in (
                "SELECT lat, lon FROM geonames_cities WHERE country_code = 'IN' ORDER BY population DESC LIMIT ?",
                "SELECT lat, lon FROM india_pincodes LIMIT ?",
            ):
                for r in conn.execute(q, (limit,)).fetchall():
                    pt = (round(float(r["lat"]), 4), round(float(r["lon"]), 4))
                    if pt not in seen and is_in_india(pt[0], pt[1]):
                        seen.add(pt)
                        coords.append({"lat": pt[0], "lon": pt[1]})
                    if len(coords) >= limit:
                        break
                if len(coords) >= limit:
                    break

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    out = DATA_DIR / "india_gallery_extra.csv"
    with out.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["lat", "lon"])
        w.writeheader()
        w.writerows(coords)
    return {"path": str(out), "count": len(coords)}


def fetch_dataset_by_id(
    dataset_id: str,
    limit: int = 25,
    region: str = "world",
    download_images: bool = False,
    include_india_full: bool = False,
) -> Dict[str, Any]:
    """Unified dispatcher for CLI & API dataset sync/download commands."""
    ds = dataset_id.lower().strip()
    if ds == "all-geo":
        return sync_all_geo_datasets(include_india_full=include_india_full)
    if ds == "geonames":
        from datasets_store import sync_geonames

        return {"geonames_cities": sync_geonames(include_india_full=include_india_full)}
    if ds == "ourairports":
        from datasets_store import sync_airports

        return {"airports": sync_airports()}
    if ds == "un-locode":
        from datasets_store import sync_ports

        return {"ports": sync_ports()}
    if ds == "wri-power-plants":
        from datasets_store import sync_power_plants

        return {"power_plants": sync_power_plants()}
    if ds == "india-codes":
        from datasets_store import sync_india_codes

        return sync_india_codes()
    if ds == "india-railways":
        from datasets_store import sync_india_railways

        return {"india_rail_stations": sync_india_railways()}
    if ds == "osv5m":
        return fetch_osv5m_subset(
            limit=limit, region=region, download_images=download_images
        )
    if ds == "mp16-pro":
        return fetch_mp16_subset(limit=limit, region=region)
    raise ValueError(f"Unknown or manual-download dataset id: '{dataset_id}'")
