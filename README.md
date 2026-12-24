# Location Detector (India-First Photo Geolocation)

Predict GPS coordinates (`lat`, `lon`) from a single photo and score predictions by **Haversine distance error (in km)**.

Built **India-first** by constraining the pretrained **GeoCLIP** candidate gallery to India (`lat: 6.5°N – 35.5°N`, `lon: 68.0°E – 97.5°E`), with a one-flag switch to expand to the whole world (`--region world`).

---

## Setup

> Note: If you are on Python 3.14 and encounter missing wheels for `torch` / `geoclip`, create a Python 3.11 or 3.12 virtual environment.

```bash
python -m venv .venv
.venv\Scripts\activate      # Windows
pip install -r requirements.txt
```

## Usage

### Interactive Web UI (Gradio + Folium Map)
```bash
python app.py
```
Upload a photo to view top-5 predicted pins on an India-centered map. If the photo includes EXIF GPS tags (or you enter actual coordinates), it computes the exact **km error** and draws a line between the predicted and actual locations.

### CLI Prediction
```bash
python cli.py predict path/to/photo.jpg --region india --top-k 5
```

### Batch Evaluation (CSV)
Prepare a CSV with columns `image_path,lat,lon`, then run:
```bash
python cli.py evaluate path/to/india_dataset.csv --region india
```

Metrics reported:
- `median_km` and `mean_km`
- Street (`≤ 1 km`), City (`≤ 25 km`), District (`≤ 100 km`), State (`≤ 300 km`)

## Switching to Global Mode
Pass `--region world` in the CLI or select **world** in the web UI.
