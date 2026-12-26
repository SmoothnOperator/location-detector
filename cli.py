"""CLI for photo GPS prediction, batch Haversine evaluation, and dataset management."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
from typing import List

from geo_utils import compute_metrics, extract_exif_gps, format_dms, haversine_km


def cmd_predict(args: argparse.Namespace) -> None:
    from predictor import LocationPredictor

    image_path = Path(args.image)
    if not image_path.exists():
        raise FileNotFoundError(f"Image not found: {image_path}")

    predictor = LocationPredictor(region=args.region)
    preds = predictor.predict(image_path, top_k=args.top_k)

    print(f"\nRegion: {args.region.upper()} | Image: {image_path}")
    print("-" * 64)
    for rank, (lat, lon, prob) in enumerate(preds, start=1):
        print(
            f"#{rank}: ({lat:.5f}, {lon:.5f}) [{format_dms(lat, lon)}]  prob={prob:.4f}"
        )

    exif_gps = extract_exif_gps(image_path)
    if exif_gps is not None:
        true_lat, true_lon = exif_gps
        top_lat, top_lon, _ = preds[0]
        err = haversine_km(top_lat, top_lon, true_lat, true_lon)
        print("-" * 64)
        print(f"EXIF ground truth: ({true_lat:.5f}, {true_lon:.5f})")
        print(f"Top-1 error:       {err:.2f} km")


def cmd_evaluate(args: argparse.Namespace) -> None:
    from predictor import LocationPredictor

    csv_path = Path(args.csv)
    if not csv_path.exists():
        raise FileNotFoundError(f"Dataset CSV not found: {csv_path}")

    predictor = LocationPredictor(region=args.region)
    errors_km: List[float] = []

    with csv_path.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            img_path = Path(row["image_path"])
            true_lat = float(row["lat"])
            true_lon = float(row["lon"])
            top_lat, top_lon, _ = predictor.predict(img_path, top_k=1)[0]
            err = haversine_km(top_lat, top_lon, true_lat, true_lon)
            errors_km.append(err)
            print(f"{img_path.name}: error = {err:.2f} km")

    metrics = compute_metrics(errors_km, region=args.region)
    print("\nEvaluation Summary")
    print("-" * 40)
    for k, v in metrics.items():
        print(f"{k}: {v}")


def cmd_datasets_list(_args: argparse.Namespace) -> None:
    from datasets_ml import list_datasets_status

    info = list_datasets_status()
    print(json.dumps(info, indent=2))


def cmd_datasets_sync_geo(args: argparse.Namespace) -> None:
    from datasets_ml import export_india_gallery_from_sqlite
    from datasets_store import sync_all_geo_datasets

    counts = sync_all_geo_datasets(include_india_full=args.india_full)
    if args.export_india_gallery:
        counts["india_gallery_export"] = export_india_gallery_from_sqlite()
    print(json.dumps(counts, indent=2))


def cmd_datasets_fetch(args: argparse.Namespace) -> None:
    from datasets_ml import fetch_dataset_by_id

    res = fetch_dataset_by_id(
        args.dataset_id,
        limit=args.limit,
        region=args.region,
        download_images=args.download_images,
        include_india_full=args.india_full,
    )
    print(json.dumps(res, indent=2))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Location Detector CLI (India-first)")
    subparsers = parser.add_subparsers(dest="command", required=True)

    p_pred = subparsers.add_parser("predict", help="Predict GPS coordinates for one photo")
    p_pred.add_argument("image", help="Path to input image")
    p_pred.add_argument("--region", default="india", choices=["india", "world"])
    p_pred.add_argument("--top-k", type=int, default=5)
    p_pred.set_defaults(func=cmd_predict)

    p_eval = subparsers.add_parser("evaluate", help="Evaluate on a CSV (image_path,lat,lon)")
    p_eval.add_argument("csv", help="Path to evaluation CSV file")
    p_eval.add_argument("--region", default="india", choices=["india", "world"])
    p_eval.set_defaults(func=cmd_evaluate)

    p_ds = subparsers.add_parser("datasets", help="Manage geospatial & ML benchmark datasets")
    ds_sub = p_ds.add_subparsers(dest="ds_command", required=True)

    p_ds_list = ds_sub.add_parser("list", help="List available datasets and SQLite cache counts")
    p_ds_list.set_defaults(func=cmd_datasets_list)

    p_ds_sync = ds_sub.add_parser(
        "sync-geo",
        help="Sync GeoNames, OurAirports, UN/LOCODE, WRI Power Plants & India PIN/RTO into SQLite",
    )
    p_ds_sync.add_argument("--india-full", action="store_true", help="Also import full GeoNames IN.zip")
    p_ds_sync.add_argument(
        "--export-india-gallery",
        action="store_true",
        help="Export data/india_gallery_extra.csv for GeoCLIP India mode",
    )
    p_ds_sync.set_defaults(func=cmd_datasets_sync_geo)

    p_ds_fetch = ds_sub.add_parser("fetch", help="Fetch a dataset or ML benchmark subset")
    p_ds_fetch.add_argument(
        "dataset_id",
        help="all-geo | geonames | ourairports | un-locode | wri-power-plants | india-codes | osv5m | mp16-pro",
    )
    p_ds_fetch.add_argument("--limit", type=int, default=25)
    p_ds_fetch.add_argument("--region", default="india", choices=["india", "world"])
    p_ds_fetch.add_argument("--download-images", action="store_true")
    p_ds_fetch.add_argument("--india-full", action="store_true")
    p_ds_fetch.set_defaults(func=cmd_datasets_fetch)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
