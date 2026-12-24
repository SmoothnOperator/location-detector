"""CLI for single-photo GPS prediction and batch Haversine evaluation."""

from __future__ import annotations

import argparse
import csv
from pathlib import Path
from typing import List

from geo_utils import compute_metrics, extract_exif_gps, haversine_km


def cmd_predict(args: argparse.Namespace) -> None:
    from predictor import LocationPredictor

    image_path = Path(args.image)
    if not image_path.exists():
        raise FileNotFoundError(f"Image not found: {image_path}")

    predictor = LocationPredictor(region=args.region)
    preds = predictor.predict(image_path, top_k=args.top_k)

    print(f"\nRegion: {args.region.upper()} | Image: {image_path}")
    print("-" * 52)
    for rank, (lat, lon, prob) in enumerate(preds, start=1):
        print(f"#{rank}: ({lat:.5f}, {lon:.5f})  prob={prob:.4f}")

    exif_gps = extract_exif_gps(image_path)
    if exif_gps is not None:
        true_lat, true_lon = exif_gps
        top_lat, top_lon, _ = preds[0]
        err = haversine_km(top_lat, top_lon, true_lat, true_lon)
        print("-" * 52)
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

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
