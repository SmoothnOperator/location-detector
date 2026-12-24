# Location Detector (OSIRIS Tactical Globe + GeoCLIP)

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-38bdf8?style=for-the-badge)](https://smoothnoperator.github.io/location-detector/)

Predict GPS coordinates (`lat`, `lon`) from a single photo using **GeoCLIP** (accelerated with **NVIDIA RTX CUDA FP16**) inside an animated 3D **OSIRIS Tactical** globe workspace.

> **Live UI Demo:** **https://smoothnoperator.github.io/location-detector/**  
> *(Note: GitHub Pages hosts the interactive 3D globe UI, intro logo, animations, and client-side overlays. For AI photo-to-GPS inference, live OSINT API feeds, and SQLite scan history, run the Python FastAPI backend locally below.)*

## Features
- **GeoCLIP Photo Geolocation** — Predicts Top-K `(lat, lon)` coordinates with confidence scores, EXIF GPS extraction, and Haversine **km error** scoring.
- **RTX CUDA Acceleration** — Auto-uses CUDA with `torch.inference_mode()` + FP16 autocast on NVIDIA GPUs.
- **Animated 3D Globe (`globe.gl`)** — 57 global labels, 14 animated orbital arcs, live pulsing radar rings, Day/Night skins, and animated deep-space backdrop (`SpaceBackdrop`).
- **OSIRIS-Style Split Right-Side Cards** — Collapsible `<AnimatedList />` boxes for:
  - Live Flights (**OpenSky**), Wildfires & Events (**NASA EONET**), Earthquakes (**USGS**), Global Incidents (**GDELT / USGS**)
  - Satellites (**ISS Live** + 6 orbital tracks), Submarine Fiber Cables (**TeleGeography**), Airports & Sea Ports, World Capitals & TZ
  - Solar Day/Night Shadow, Scan History Heatmap, Multi-Point Confidence Arcs
- **Persistent SQLite Backend (`backend_data.py`)** — Stores scan history & layer snapshots in `data/geodetector.db`, plus live **Open-Meteo** weather grid & point intelligence.
- **React Bits Animations** — `LightTunnel`, `ParticleRays`, `Particles`, `AnimatedList`, `DecryptedText`, `ShinyText`, `SpotlightCard`, `CountUp`, `ClickSpark`, `StarBorder`, and custom `AsciiStream` intro.

## Run Locally (Full AI Backend + 3D UI)

```powershell
cd "d:\Projects\Location Detector"
python -m pip install -r requirements.txt
python server.py
```

Open **`http://127.0.0.1:8000`** in your browser.

### Backend Endpoints
- `POST /api/predict` — Photo/URL GPS prediction + reverse geocoding + nearby OSM landmarks
- `GET /api/layers/{name}` — `earthquakes`, `satellites`, `flights`, `wildfires`, `news`, `cables`, `hubs`, `capitals`, `maritime`, `cctv`, `weather_grid`
- `GET /api/point-intel?lat=...&lon=...` — Live weather, nearest capital & local time
- `GET /api/scans` / `DELETE /api/scans` — Persistent SQLite scan history
- `GET /api/data/summary` / `POST /api/data/refresh` — DB telemetry & feed refresh

### CLI Usage
```powershell
python cli.py predict path/to/photo.jpg --region world --top-k 5
python cli.py evaluate path/to/dataset.csv --region india
```
