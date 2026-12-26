# GeoDetector — AI Photo Geolocation & Live OSINT 3D Globe

[![CI](https://github.com/git-harshcode/location-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/git-harshcode/location-detector/actions/workflows/ci.yml)
[![Deploy Pages](https://github.com/git-harshcode/location-detector/actions/workflows/pages.yml/badge.svg)](https://github.com/git-harshcode/location-detector/actions/workflows/pages.yml)

**GeoDetector** is a full-stack visual geolocation and live OSINT spatial intelligence workbench built with **GeoCLIP**, **FastAPI**, **React 18**, **Three.js / globe.gl**, and **Leaflet Canvas**. Upload or paste any photograph to predict ranked `(lat, lon)` coordinates with error-band visualization, EXIF/OCR clue extraction, nearby event correlation, and 25+ toggleable real-time Earth & infrastructure telemetry layers.

---

## Key Capabilities

### AI Photo Geolocation & Evidence Analysis
- **GeoCLIP Spatial Inference** ([`predictor.py`](predictor.py)) — Predicts Top-K `(lat, lon)` candidates (`World` or `India` regional gallery) with confidence scores, error-radius rings, EXIF auto-orientation, and optional CUDA FP16 acceleration.
- **Instant EXIF + OCR Clues** — Extracts camera make/model, focal length, exposure/ISO, capture timestamp, and GPS tags both client-side and server-side; optional `easyocr` matches street signs, Indian 6-digit PIN codes, and RTO registration codes against SQLite reference tables.
- **Reverse Intelligence & Export** — Fetches reverse-geocoded place names (OSM Nominatim), nearby Wikipedia/OSM landmarks, Panoramax street imagery, live Open-Meteo weather & AQI, exact IANA timezones, nearby OSINT event correlation (`450 km` Web Worker radius), and 1-click JSON/CSV report export.
- **Built-in Sample Photos** — One-click benchmark landmarks (`frontend/public/samples/`) for immediate testing of image upload, EXIF inspection, and prediction error measurement.

### Photorealistic 60 FPS 3D Globe & 2D Canvas Map
- **Custom WebGL Globe Shader** ([`MapView.jsx`](frontend/src/components/MapView.jsx)) — Compressed 2K Earth albedo, normal/relief map, ocean specular mask, real-time UTC solar terminator with warm city lights, animated cloud sphere (`Auto`/`High`), soft Rayleigh atmospheric scattering rim, and single-draw-call procedural starfield.
- **Zero-Lag 4 GB RAM Architecture** — `Auto / Performance / High` quality modes, DPR capping (`<= 1.5`), idle animation pausing when inactive/hidden, single `THREE.InstancedMesh` GPU markers, Web Worker offloading ([`geoWorker.js`](frontend/src/workers/geoWorker.js)) for SGP4 propagation, GeoJSON border simplification, grid clustering, and spatial correlation, plus IndexedDB stale-while-revalidate layer caching ([`cacheStore.js`](frontend/src/utils/cacheStore.js)).
- **2D Flat Map Mode** ([`Map2DView.jsx`](frontend/src/components/Map2DView.jsx)) — Synchronized Leaflet Canvas view (`2D / 3D` switcher) that cleanly disposes WebGL resources when switching to 2D.

### Live OSINT & Earth Observation Layers (2026 Compliant)
- **Aviation & Space**: Credit-guarded server-proxied **OpenSky Network** flights (`400/day` anon, `4,000/day` registered) with **adsb.lol** military/open ADS-B fallback, live ISS + **CelesTrak OMM SGP4** orbits, **NOAA SWPC** Aurora Oval, and **OurAirports + AviationWeather.gov METAR** proxy (`100 req/min` protected).
- **Hazards, Radar & Satellite**: **USGS** M4.5+ earthquakes, **NASA EONET** + **GDACS** + optional **ReliefWeb API v2** disasters, **RainViewer** past-2h radar (Universal Blue scheme `2`, max zoom `7`), and **NASA GIBS** daily WMTS true-color imagery (`MODIS Terra` / `VIIRS SNPP` / `VIIRS NOAA-20`) with date switcher.
- **Global Infrastructure & Events**: **TeleGeography** submarine cables & landing points (`CC BY-NC-SA 3.0`), **PeeringDB** IXPs, **WRI Global Power Plant Database**, Georgia Tech **IODA v2** + optional **Cloudflare Radar** internet outages, **GDELT 2.0 GEO** filtered/deduplicated event spikes, **UN/LOCODE** ports, **GeoNames** cities, and 250 country profiles with World Bank indicators.

---

## Quick Start (Local Backend + Built Frontend)

### Prerequisites
- Python `3.10+`
- Node.js `20+` and `npm`

### 1. Backend & Python Virtual Environment
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 2. Sync SQLite Geospatial Datasets (Recommended)
Downloads GeoNames cities, OurAirports, UN/LOCODE ports, WRI power plants, and India PIN/RTO reference tables into `data/geodetector.db`:
```powershell
.\.venv\Scripts\python.exe cli.py datasets sync-geo --export-india-gallery
```

### 3. Build Frontend & Run Server
```powershell
npm --prefix frontend install
npm --prefix frontend run build
.\.venv\Scripts\python.exe server.py
```
Open **`http://127.0.0.1:8000`** in your browser.

For frontend hot-reload development alongside the FastAPI backend:
```powershell
.\.venv\Scripts\python.exe server.py
# In a second terminal:
npm --prefix frontend run dev
```

---

## CLI & Testing

```powershell
# Single image GPS prediction
.\.venv\Scripts\python.exe cli.py predict path/to/photo.jpg --region world --top-k 5

# Batch CSV evaluation (columns: image_path,lat,lon)
.\.venv\Scripts\python.exe cli.py evaluate path/to/dataset.csv --region india

# Manage streaming ML benchmark subsets (OSV-5M, MP16-Pro)
.\.venv\Scripts\python.exe cli.py datasets list

# Run automated backend unit & API contract tests
.\.venv\Scripts\python.exe -m unittest tests/test_backend.py -v
```

---

## Optional Environment Variables

Copy [`.env.example`](.env.example) to `.env` (never commit secrets):

| Variable | Purpose |
| --- | --- |
| `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` | Raises OpenSky daily credit budget (`400` -> `4,000` credits/day) |
| `RELIEFWEB_APPNAME` | Enables ReliefWeb API v2 humanitarian alerts alongside GDACS |
| `CLOUDFLARE_RADAR_TOKEN` | Adds Cloudflare Radar outage annotations alongside Georgia Tech IODA |
| `FIRMS_MAP_KEY` | Adds NASA FIRMS VIIRS thermal fire hotspots |
| `AISSTREAM_API_KEY` | Enables AIS readiness flag for maritime stream integrations |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist for FastAPI |

---

## Backend API Endpoints

- `GET /api/health` — Hardware telemetry (`CPU` / `CUDA`), dataset counts, integration status flags
- `POST /api/predict` — Photo/URL GeoCLIP prediction, EXIF/OCR extraction, landmarks & Panoramax imagery
- `GET /api/layers/{layer_name}` — Unified OSINT feed proxy with status metadata, cache flags, and attributions
- `GET /api/radar/frames` — Past-2h RainViewer metadata (`color_scheme=2`, `max_zoom=7`)
- `GET /api/gibs/layers` — NASA GIBS WMTS daily true-color catalog
- `GET /api/weather/metar` — OurAirports + AviationWeather.gov METAR proxy
- `GET /api/point-intel?lat=...&lon=...` — Weather, AQI, IANA timezone, landmarks, and street imagery at coordinates
- `GET /api/country/{code}` — Country demographics, World Bank indicators, and nearby OSINT activity
- `GET /api/scans` / `DELETE /api/scans` — Persistent SQLite scan history
- `GET /api/datasets/catalog` / `POST /api/datasets/sync` — Geospatial & benchmark dataset management

---

## Project Layout

```text
├── server.py               # FastAPI server & static dist hosting
├── predictor.py            # GeoCLIP wrapper & India coordinate filtering
├── layers.py               # Cached OSINT feeds & 2026 API proxies (METAR, GIBS, RainViewer, OpenSky, GDELT)
├── backend_data.py         # SQLite persistence, GDACS/ReliefWeb v2, IODA/Cloudflare outages, countries
├── datasets_store.py       # SQLite schema & sync for GeoNames, OurAirports, UN/LOCODE, WRI, PIN/RTO
├── datasets_ml.py          # Streaming OSV-5M & MP16-Pro benchmark utilities
├── geo_utils.py            # Haversine, DMS formatting, timezonefinder, EXIF GPS, SSL context
├── ocr_utils.py            # Optional EasyOCR text extraction
├── cli.py                  # Command-line interface for predict / evaluate / datasets
├── tests/test_backend.py   # Automated backend unit & API contract tests
├── frontend/src/
│   ├── App.jsx             # Slate-glass workbench shell, top bar, drawers & state orchestration
│   ├── components/         # MapView (3D), Map2DView (2D), LocatePanel, RightLayersDeck, CanvasControlsHud
│   ├── utils/              # liveFeeds, cacheStore (IndexedDB SWR), exifReader, workerClient
│   └── workers/geoWorker.js# Off-thread SGP4 propagation, border simplification, clustering, correlation
├── Dockerfile / Dockerfile.hf / render.yaml
└── .github/workflows/      # CI tests/build & GitHub Pages deployment
```

---

## Data & Service Attributions
Esri World Imagery / Street Map · OpenStreetMap Nominatim · NASA EOSDIS GIBS & EONET · RainViewer Weather Maps API (Personal / Educational) · TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0) · OpenSky Network & adsb.lol · OurAirports & AviationWeather.gov · USGS Earthquake Hazards · NOAA SWPC · GeoNames (CC BY 4.0) · WRI Global Power Plant Database (CC BY 4.0) · PeeringDB · Georgia Tech IODA & Cloudflare Radar · GDELT Project 2.0 · Panoramax · World Bank Open Data.
