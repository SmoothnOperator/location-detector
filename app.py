"""Interactive Gradio web app for India-first photo GPS geolocation."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

import folium
import gradio as gr

from geo_utils import INDIA_CENTER, extract_exif_gps, haversine_km
from predictor import LocationPredictor

_PREDICTORS: Dict[str, LocationPredictor] = {}


def get_predictor(region: str) -> LocationPredictor:
    region = region.lower()
    if region not in _PREDICTORS:
        _PREDICTORS[region] = LocationPredictor(region=region)
    return _PREDICTORS[region]


def build_map_html(
    preds: List[Tuple[float, float, float]],
    region: str,
    true_gps: Optional[Tuple[float, float]] = None,
) -> str:
    if preds:
        center = (preds[0][0], preds[0][1])
        zoom = 6 if region == "india" else 4
    else:
        center = INDIA_CENTER if region == "india" else (20.0, 0.0)
        zoom = 5 if region == "india" else 2

    m = folium.Map(location=center, zoom_start=zoom, tiles="OpenStreetMap")

    for rank, (lat, lon, prob) in enumerate(preds, start=1):
        color = "red" if rank == 1 else "blue"
        folium.Marker(
            location=(lat, lon),
            popup=f"#{rank}: ({lat:.4f}, {lon:.4f}) | prob={prob:.3f}",
            tooltip=f"#{rank} ({prob * 100:.1f}%)",
            icon=folium.Icon(color=color, icon="info-sign"),
        ).add_to(m)

    if true_gps is not None and preds:
        folium.Marker(
            location=true_gps,
            popup=f"Ground Truth: ({true_gps[0]:.4f}, {true_gps[1]:.4f})",
            tooltip="Actual Location",
            icon=folium.Icon(color="green", icon="ok-sign"),
        ).add_to(m)
        folium.PolyLine(
            locations=[(preds[0][0], preds[0][1]), true_gps],
            color="green",
            weight=3,
            dash_array="6",
        ).add_to(m)

    return m._repr_html_()


def run_prediction(
    image_path: Optional[str],
    region: str,
    top_k: int,
    true_lat_str: str,
    true_lon_str: str,
) -> Tuple[str, str]:
    if not image_path:
        return "Please upload a photo.", build_map_html([], region)

    predictor = get_predictor(region)
    preds = predictor.predict(image_path, top_k=int(top_k))

    lines = [
        f"### Top-{len(preds)} Predictions ({region.upper()})",
        "| Rank | Latitude | Longitude | Probability |",
        "|------|----------|-----------|-------------|",
    ]
    for rank, (lat, lon, prob) in enumerate(preds, start=1):
        lines.append(f"| #{rank} | `{lat:.5f}` | `{lon:.5f}` | `{prob * 100:.2f}%` |")

    true_gps: Optional[Tuple[float, float]] = None
    if true_lat_str.strip() and true_lon_str.strip():
        try:
            true_gps = (float(true_lat_str.strip()), float(true_lon_str.strip()))
        except ValueError:
            lines.append("\n> ⚠️ Invalid manual ground-truth coordinates ignored.")
    else:
        true_gps = extract_exif_gps(image_path)

    if true_gps is not None and preds:
        err_km = haversine_km(preds[0][0], preds[0][1], true_gps[0], true_gps[1])
        lines.append(
            f"\n**Ground Truth:** `({true_gps[0]:.5f}, {true_gps[1]:.5f})`  \n"
            f"**Top-1 Error:** **{err_km:.2f} km**"
        )

    return "\n".join(lines), build_map_html(preds, region, true_gps)


def create_app() -> gr.Blocks:
    with gr.Blocks(title="Location Detector (India-First)") as demo:
        gr.Markdown(
            "# 📍 Location Detector — India-First Photo Geolocation\n"
            "Upload a photo to predict its GPS coordinates using pretrained GeoCLIP. "
            "Optionally enter ground-truth coordinates (or upload a geotagged JPEG) to measure error in **km**."
        )
        with gr.Row():
            with gr.Column(scale=1):
                image_input = gr.Image(type="filepath", label="Upload Photo")
                region_input = gr.Radio(
                    choices=["india", "world"],
                    value="india",
                    label="Search Region",
                )
                topk_input = gr.Slider(
                    minimum=1, maximum=10, value=5, step=1, label="Top-K Predictions"
                )
                with gr.Row():
                    lat_input = gr.Textbox(label="Actual Lat (optional)", placeholder="28.6139")
                    lon_input = gr.Textbox(label="Actual Lon (optional)", placeholder="77.2090")
                predict_btn = gr.Button("Predict Location", variant="primary")

            with gr.Column(scale=2):
                output_md = gr.Markdown("Upload a photo and click **Predict Location**.")
                output_map = gr.HTML(label="Interactive Map")

        predict_btn.click(
            fn=run_prediction,
            inputs=[image_input, region_input, topk_input, lat_input, lon_input],
            outputs=[output_md, output_map],
        )

    return demo


if __name__ == "__main__":
    app = create_app()
    app.launch()
