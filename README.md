# GeoDetector — AI Photo Geolocation & Live OSINT 3D Globe

[![CI](https://github.com/git-harshcode/location-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/git-harshcode/location-detector/actions/workflows/ci.yml)
[![Deploy Pages](https://github.com/git-harshcode/location-detector/actions/workflows/pages.yml/badge.svg)](https://github.com/git-harshcode/location-detector/actions/workflows/pages.yml)
[![Security CI](https://github.com/SmoothnOperator/location-detector/actions/workflows/security-ci.yml/badge.svg)](https://github.com/SmoothnOperator/location-detector/actions/workflows/security-ci.yml)

**GeoDetector** is a full-stack visual geolocation and live OSINT spatial intelligence workbench built with **GeoCLIP** (PyTorch / CUDA FP16 / ONNX INT8), **FastAPI**, **React 18**, **Three.js / globe.gl**, and **Leaflet Canvas**, integrated with 50-layer security hardening, SQLite geospatial datasets, VLM fusion, and Cyber-OSINT Recon.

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
=======
# GeoDetector — Global OSINT 3D Globe & GeoCLIP Platform

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-38bdf8?style=for-the-badge)](https://smoothnoperator.github.io/location-detector/)
[![Commits](https://img.shields.io/badge/Commits_on_main-100-10b981?style=for-the-badge)](./CONTRIBUTORS.md)
[![Contributors](https://img.shields.io/badge/Contributors-3_(5_Git_identities)-f59e0b?style=for-the-badge)](#contributors)
[![Live Cameras](https://img.shields.io/badge/CCTV_Bundle-18%2C657_cams_(23_networks)-06b6d4?style=for-the-badge)](#global-cctv-coverage)
[![Tests](https://img.shields.io/badge/Unit_Tests-129%2F129_passing-22c55e?style=for-the-badge)](#testing--cicd)
[![Security](https://img.shields.io/badge/Security_Layers-50%2F50_hardened-ef4444?style=for-the-badge)](#50-point-security-hardening-sections-af)

Predict GPS coordinates (`lat`, `lon`) from a single photograph using **GeoCLIP** (PyTorch / optional CUDA FP16 or ONNX Runtime INT8) inside a **Next.js 16 + MapLibre GL JS 5** 3D/2D OSINT globe workspace featuring **29,000+ live global CCTV cameras** (with GPU clustering), **live OSINT feeds**, **Cyber-OSINT Recon**, **OI Assist**, and **50-layer security hardening**.

> **Live UI:** **https://smoothnoperator.github.io/location-detector/**  
> GitHub Pages serves the interactive globe, wireframe homepage, 18,657-camera open-gov bundle, and direct browser-side live feeds. For GeoCLIP AI inference, SQLite persistence, Recon, and secret-gated APIs (`WINDY_API_KEY`, `AISSTREAM_API_KEY`, `VLM_API_KEY`), run the FastAPI backend locally or deploy via `Dockerfile` / `Dockerfile.hf`.

---

## Table of Contents

1. [System Architecture](#system-architecture)
2. [Prediction & Telemetry Flow](#prediction--telemetry-flow)
3. [Contributors](#contributors)
4. [Development Timeline & Activity Charts](#development-timeline--activity-charts)
5. [Core Features](#core-features)
6. [Global CCTV Coverage](#global-cctv-coverage)
7. [FastAPI Endpoints (17 Routes)](#fastapi-endpoints-17-routes)
8. [50-Point Security Hardening (Sections A–F)](#50-point-security-hardening-sections-af)
9. [Testing & CI/CD](#testing--cicd)
10. [Quick Start (Local, CLI & Docker)](#quick-start-local-cli--docker)
11. [Full Commit History](./CONTRIBUTORS.md)

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend (Next.js 16 + TypeScript + MapLibre GL 5)"]
        HOME["Wireframe Globe Homepage (/home)"]
        MAP["MapLibre 3D/2D Globe + GPU CCTV Clusters"]
        WALL["Camera Wall (HLS / MP4 / MJPEG / JPG, max 8)"]
        HUD["OSIRIS Dual Rails, Search (Ctrl+K), OI Assist"]
    end

    subgraph StaticData["Static & Direct Live Feeds (No Auth)"]
        BUNDLE["global_cameras.json (18,657 cams, 322.6 KB gz)"]
        GOV["Open-Gov APIs (TfL, Caltrans, Austin, Ottawa, Calgary, FI, HK, SG)"]
        LES["Live-Environment-Streams GeoJSON (CC-BY-4.0)"]
        OSINT["USGS, NASA EONET, OpenSky, GDELT/RSS, RainViewer, Open-Meteo"]
    end

    subgraph Backend["FastAPI Backend (server.py — 17 Routes)"]
        SEC["Security Middleware (CORS, Hosts, Rate Limit, Body Caps, Headers)"]
        ML["GeoCLIP + CUDA FP16 / ONNX INT8 + OCR + VLM Fusion"]
        IMG["Image Security (Pillow Re-encode, EXIF Scrub, Dedupe, ClamAV)"]
        RECON["SSRF-Guarded Recon + DNS/WHOIS/RDAP"]
        WINDY["Windy Webcams v3 (8-min cache, 45 gap countries)"]
        DB[("SQLite + Optional SQLCipher / Fernet")]
    end

    HOME --> MAP
    MAP --> WALL
    HUD --> MAP
    MAP --> BUNDLE
    MAP --> GOV
    MAP --> LES
    MAP --> OSINT
    HUD --> SEC
    SEC --> ML
    SEC --> IMG
    SEC --> RECON
    SEC --> WINDY
    ML --> DB
    RECON --> DB
    WINDY --> DB
```

---

## Prediction & Telemetry Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as "Next.js 16 + MapLibre UI"
    participant API as "FastAPI (server.py)"
    participant Guard as "Security & Image Guards"
    participant AI as "GeoCLIP + OCR + VLM"
    participant DB as "SQLite (Encrypted Optional)"

    User->>UI: Drop image / paste URL
    UI->>API: POST /api/predict/stream (SSE)
    API->>Guard: Rate limit, size cap, SSRF + magic bytes, re-encode, EXIF scrub
    Guard-->>API: Verified RGB image + privacy warnings
    API->>AI: Inference (CUDA FP16 / ONNX INT8) + optional OCR & VLM fusion
    AI-->>UI: Streamed Top-K (lat, lon, confidence) + landmarks
    API->>DB: Save parameterized scan record (TTL retention)
    UI->>User: Fly to lock pin, render confidence arcs & Camera Wall match
```

---

## Contributors

Exact statistics measured from `git log` on `main` (`100` commits, `2026-12-24` → `2026-12-27`, excluding `fc2172e` which was purged for containing an accidentally committed key in `.env.example`).

| Rank | Contributor | Git Author Identities | Commits | Share | Lines Added / Deleted (non-merge) | File Edits | Primary Focus Areas |
| :---: | :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| 1 | **SmoothnOperator** | `SmoothnOperator` (80) + `Nikhil` (2) | **82** | **82%** | `+43,884 / -11,224` | 334 | Core GeoCLIP backend, Next.js 16 + MapLibre GL 5 migration, OSIRIS dual-rail UI, 4 themes, 3D buildings, 29k+ global CCTV & GPU clustering, Windy v3, 50-item security hardening (Sections A–F), CI/CD & Gitleaks |
| 2 | **Venu277** | `Venu277` (13) + `Venugopal Yelaburgi` (4) | **17** | **17%** | `+8,081 / -280` | 61 | PR #2 (VLM fusion, SSE `/api/predict/stream`, OI Assist, 50 km geofence sweep, `?bbox=`, Cyber-OSINT Recon, CUDA/ONNX INT8 export), PR #3 (3D dot-hologram & wireframe globe homepage, shatter transition, TEAM modal), README setup commit |
| 3 | **git-harshcode** | `git-harshcode` (1) | **1** | **1%** | `+15,103 / -13,016` | 62 | Snapshot commit `01052d9` (GeoDetector OSINT 3D globe, GeoCLIP photo geolocation, and 2026 API integrations; preserved in Git history and integrated/restored in `b0632c0`) |
| — | **Total** | **5 Git identities (3 contributors)** | **100** | **100%** | **`+67,068 / -24,520`** | **457** | Full history listed in [CONTRIBUTORS.md](./CONTRIBUTORS.md) |

> *Line counts come from `git log --no-merges --numstat` across text files (binary/JSON single-line assets may vary by diff stats).*

### Commits by Contributor

```mermaid
xychart-beta
    title "Commits on main by Contributor (100 total)"
    x-axis ["SmoothnOperator + Nikhil", "Venu277 + Venugopal Y.", "git-harshcode"]
    y-axis "Commits" 0 --> 90
    bar [82, 17, 1]
```

---

## Development Timeline & Activity Charts

### Commits per Day on `main`

```mermaid
xychart-beta
    title "Daily Commit Activity (2026-12-24 to 2026-12-27)"
    x-axis ["Dec 24", "Dec 25", "Dec 26", "Dec 27"]
    y-axis "Commits" 0 --> 35
    bar [30, 24, 18, 28]
    line [30, 24, 18, 28]
```

### Delivery Phases

```mermaid
flowchart LR
    P1["Day 1 · Dec 24 (30 commits)<br/>GeoCLIP + FastAPI + globe.gl<br/>11 OSINT layers + SQLite"] --> P2["Day 2 · Dec 25 (24 commits)<br/>Next.js 16 + MapLibre GL 5<br/>PR #2 (VLM/SSE/OI/Recon/ONNX)<br/>PR #3 (3D hologram home)"]
    P2 --> P3["Day 3 · Dec 26 (18 commits)<br/>OSIRIS dual rails + Wireframe home<br/>Zoom-tiered labels + 2D fix"]
    P3 --> P4["Day 4 · Dec 27 (28 commits)<br/>4 themes + 3D buildings + 29k CCTV<br/>GPU clustering + Windy v3<br/>50 security items + green CI"]
```

| Date | Commits | Major Milestones |
| :--- | ---: | :--- |
| **2026-12-24** | 30 | Initial GeoCLIP + CLI + Gradio (`70306ed`), FastAPI + React HUD + `globe.gl`, RTX CUDA FP16, React Bits shaders, all 11 OSINT layers, SQLite backend (`119adb7`), `.agents/environment.json` |
| **2026-12-25** | 24 | GitHub Pages CI, Esri satellite tiles, Hugging Face Spaces & Render Dockerfiles, SSRF/upload hardening (`bcb50da`), OSIRIS parity + 250 countries, Next.js 16 + MapLibre GL 5 (`91640cb`), PR #2 (`fcce96e`–`2d62630`, merged `ba268a0`), Black & Grey 2D/3D mode + galaxy backdrop, PR #3 (`9edb2fe`, merged `7f73e75`) |
| **2026-12-26** | 18 | Root wireframe globe homepage (`2201995`, `4f8ddc2`, `f636bfa`), `01052d9` snapshot, OSIRIS dual rails & closed initial drawer, GLSL shaders, zoom-tiered country→state/city labels, duplicate label & 2D world-copy fixes |
| **2026-12-27** | 28 | 4 themes (`Obsidian`/`Earth`/`Tactical`/`Thermal`), 3D extruded buildings (zoom 13.8+), 60 FPS restoration, global CCTV (`24d1053`→`61f3af2`), Solar Shadow removal, 50-item Security Hardening Sections A–F (`65f22ba`→`9d5cf81`), green Bandit/`pip-audit`/Trivy CI (`3777990`), +10 CR511 networks + GPU clustering (`b06827b`), Windy v3 (`fe0fd4d`→`6c4efd8`), `.gitleaks.toml` tightened (`1b30013`) |

---

## Core Features

| Area | Capabilities |
| :--- | :--- |
| **AI Photo Geolocation** | GeoCLIP Top-K `(lat, lon)` predictions, confidence scores, EXIF extraction & GPS privacy scrubbing, URL/clipboard paste, Haversine km error scoring, batch CSV evaluation (`/api/evaluate`) |
| **Acceleration & Fallback** | NVIDIA RTX CUDA FP16 inference, safe `weights_only=True` / `.safetensors` loading, ONNX Runtime INT8 CPU fallback (`scripts/export_onnx.py`), CUDA diagnostics |
| **VLM & OI Assist** | Optional VLM evidence fusion, SSE streaming (`/api/predict/stream`), split visual verification, `Ctrl+K` natural-language OI Assist, prompt-injection defense tags |
| **3D/2D OSINT Globe** | MapLibre GL JS 5 with 2D Mercator & 3D Globe toggle, 4 themes (**Obsidian**, **Earth**, **Tactical**, **Thermal**), 3D extruded buildings (`Z13.8+`), zoom-tiered country→state/city labels, galaxy backdrop, live cursor telemetry HUD |
| **Global OSINT Layers** | Earthquakes (USGS), Live Flights (OpenSky), Wildfires (NASA EONET), Live News (GDELT/RSS), Satellites (ISS + orbits), Submarine Cables (TeleGeography), Airports & Ports, Maritime Chokepoints (+ optional `AISSTREAM_API_KEY`), World Capitals, 250 Countries (World Bank), RainViewer Radar & Open-Meteo Wind |
| **Spatial & Recon Tools** | 2-point geodesic distance ruler, 50 km geofence sweep + GeoJSON export (`/api/sweep`), `?bbox=` viewport loading, Cyber-OSINT Recon (DNS/WHOIS/RDAP with SSRF domain guards), shareable `?layers=` URLs |
| **Homepage & Team** | Wireframe globe logo homepage (`/home`) with West-to-East spin, shatter transition, and expandable `TEAM` contributions modal |

---

## Global CCTV Coverage

### Pre-Synced Static Bundle (`frontend/public/data/global_cameras.json`)
Measured from `scripts/sync_global_cameras.py` (`generated_at: 2026-12-27T10:47:59Z`): **`18,657` cameras**, **`23` zero-auth government networks**, **`2,282.8 KB` raw / `322.6 KB` gzipped** (`17.8 B/cam` gz).

```mermaid
xychart-beta
    title "Static Bundle Cameras by Country (18,657 total)"
    x-axis ["US", "CA", "ZA", "NO", "NZ", "ES"]
    y-axis "Cameras" 0 --> 15500
    bar [14576, 1648, 1236, 907, 252, 38]
```

| Layer / Source | Countries | Cameras | Media Types | Availability |
| :--- | :--- | ---: | :--- | :--- |
| **Static Bundle (`global_cameras.json`)** | US (14,576), CA (1,648), ZA (1,236), NO (907), NZ (252), ES (38) | **18,657** | `jpg` | GitHub Pages + Backend |
| **Direct CORS Open-Gov APIs** | HK (1,015), US Caltrans/Austin (2,491), GB TfL (889), FI Digitraffic (811), CA Ottawa/Calgary (648), SG LTA (8) | **~5,862** | `mp4`, `hls`, `jpg` | GitHub Pages + Backend |
| **LES Verified (`VERIFIED_LES_FAMILIES`)** | US (4,897), ID (181), NO (106), TW (63), DE (8) | **~5,255** | `hls`, `mp4`, `mjpeg` | GitHub Pages + Backend |
| **Windy Webcams API v3** *(optional key)* | 32 countries incl. CH (92), KE (69), TR (55), IT (35), JP (31), CL (25), DE (24), IL (23), KR (11), TH (10), FR (10), GR (9), IN (8), BR (8), MA (7), AR (7), PT (7), SE (7), EG (2), … | **~472** | `jpg` (8-min cache) | Backend with `WINDY_API_KEY` |
| **Curated Landmark Directory** | 21 countries (`PUBLIC_CCTV_FEEDS`) | **26** | `link` | Fallback everywhere |

- **Live browser verification (`http://127.0.0.1:8000/`):** **`29,484`** cameras loaded across 14 networks with GPU clustering (`clusterMaxZoom: 10`, `clusterRadius: 42`), up to **6** city-zoom floating preview bubbles (`Z11.2+`), and up to **8** feeds in the **Camera Wall**.
- **Backend capacity:** `get_cctv_feeds()` SQLite cap raised from `30,000` → **`100,000`**.

---

## FastAPI Endpoints (17 Routes)

| Method | Path | Purpose | Role / Protection |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Runtime, GPU/CUDA/ONNX, `ais_configured`, `windy_configured`, `db_encryption`, `bot_protection` | Public |
| `GET` | `/api/layers/{layer_name}` | `earthquakes`, `satellites`, `flights`, `wildfires`, `news`, `cables`, `hubs`, `capitals`, `maritime`, `cctv`, `weather_grid`, `countries`, `landmarks` (+ `?bbox=`) | `viewer` + rate limit |
| `GET` | `/api/layers/cctv/windy` | Cached Windy Webcams API v3 feeds (8-min TTL, `?countries=`, `?limit=`) | `viewer` + rate limit |
| `POST` | `/api/predict` | Single-image or URL GeoCLIP prediction + EXIF + OCR + landmarks | `viewer` + strict rate/size/Turnstile |
| `POST` | `/api/predict/stream` | SSE streaming GeoCLIP + optional VLM evidence fusion | `viewer` + strict rate/size/Turnstile |
| `POST` | `/api/evaluate` | Batch CSV accuracy evaluation (Haversine error metrics) | `admin` + 2 MB cap |
| `POST` | `/api/assistant` | OI Assist natural-language map & layer assistant | `viewer` + prompt-injection guard |
| `GET` | `/api/sweep` | Geofence radius sweep (`?format=json\|geojson`) | `viewer` + rate limit |
| `GET` | `/api/point-intel` | Weather, nearest capital, reverse geocode & closest CCTV (`<=100 km`) | `viewer` + rate limit |
| `GET` | `/api/country/{code}` | Country profile, World Bank metrics & activity summary | `viewer` + rate limit |
| `GET` | `/api/recon` | SSRF-guarded Cyber-OSINT Recon (DNS/WHOIS/RDAP) | `viewer` + domain/IP guard |
| `GET` | `/api/verify-imagery` | Optional Mapillary street-level imagery check | `viewer` + rate limit |
| `GET` | `/api/scans` | Persistent SQLite scan history (`?limit=`) | `viewer` |
| `DELETE` | `/api/scans` | Clear saved scan history | `admin` |
| `GET` | `/api/data/summary` | SQLite counts, average error & latest snapshot telemetry | `viewer` |
| `POST` | `/api/data/refresh` | Refresh OSINT layer snapshots in SQLite | `admin` |
| `POST` | `/api/admin/purge` | Purge expired scans, snapshots & stale CCTV rows (TTL) | `admin` |

---

## 50-Point Security Hardening (Sections A–F)

| Section | Items | Implemented Controls | Commit |
| :--- | :---: | :--- | :--- |
| **A. API & Backend Defense** | 1–10 | Strict CORS allowlist, sliding-window per-IP/endpoint rate limiting, optional API key/JWT auth, viewer/admin RBAC, global payload body caps, strict Pydantic validation, prod-hidden `/docs`/`/redoc`/`/openapi.json`, timeout & concurrency guards, error sanitization, `TrustedHostMiddleware` | `65f22ba` |
| **B. SSRF & Egress Protection** | 11–17 | RFC1918/loopback/link-local/metadata/IPv6-mapped SSRF blocking, per-redirect DNS re-validation, `http`/`https`-only schemes, Recon internal-suffix/allowlist/denylist guards, Squid/iptables egress configs (`deploy/`), streaming 10 MB abort cap, `Content-Type` + magic-byte checks | `6378bcc` |
| **C. Upload, Image & AI/ML Safety** | 18–27 | `Image.MAX_IMAGE_PIXELS` bomb cap, Pillow `frombytes` re-encoding, EXIF GPS privacy scrubbing, UUID4 sandboxed temp cleanup, SHA-256 blocklist + optional ClamAV `INSTREAM`, `<untrusted_*>` prompt-injection tags, LLM/VLM output bounds validation, `weights_only=True`/`.safetensors` loading, SHA-256/`ahash` dedupe throttling, OCR/GPU memory guardrails | `8df2939` |
| **D. Frontend & Browser Security** | 28–37 | CSP `<meta>` & Nginx headers, **0** `dangerouslySetInnerHTML`/`innerHTML` sinks, DOMPurify sanitization, `http(s)`-only external link validation, `nosniff`/`X-Frame-Options`/`Referrer-Policy`/`Permissions-Policy`, SRI hash pinning, prod HSTS, validated `localStorage`, clamped `?layers=`/`?lat=`/`?lon=` params, sandboxed iframes | `e06548a` |
| **E. Data, DB & Secrets** | 38–44 | Parameterized SQL everywhere, optional SQLCipher / Fernet (`enc:v1:`) encryption at rest, automatic TTL retention purge (`/api/admin/purge`), `.env` isolation (`.env` gitignored, auto-loaded locally), **Gitleaks CI** (`.env.example` strictly scanned as of `1b30013`), least-privilege key policy, dev/staging/prod DB & config isolation | `366f203` · `1b30013` |
| **F. Infra, CI/CD & Supply Chain** | 45–50 | Multi-stage non-root `Dockerfile` & `Dockerfile.hf` (`HEALTHCHECK`, no `build-essential` in runtime, no `chmod 777`), exact `==` pins + `package-lock.json` (`npm ci`) + Dependabot, Bandit/`pip-audit`/`npm audit`/Trivy CI, structured redacted JSON audit logs, optional Cloudflare Turnstile, branch protection script & WAF docs | `9d5cf81` · `3777990` |

---

## Testing & CI/CD

### Python Unit Test Suite (`129/129` passing)

| Test Suite | Tests | Scope |
| :--- | ---: | :--- |
| `tests/test_security_api.py` | 32 | Section A: CORS, RBAC, rate limits, Pydantic, body caps, errors, TrustedHost |
| `tests/test_backend.py` | 24 | Core API, SQLite, GeoCLIP utilities, sweep, Recon, EXIF, evaluation |
| `tests/test_ml_upload_security.py` | 18 | Section C: bomb guard, re-encode, EXIF scrub, malware, prompt injection, `safe_torch_load` |
| `tests/test_ssrf_protection.py` | 16 | Section B: IPv4/IPv6 SSRF, redirects, schemes, streaming cap, magic bytes |
| `tests/test_frontend_security.py` | 14 | Section D: CSP, zero XSS sinks, DOMPurify, URL params, SRI, iframe sandbox |
| `tests/test_data_secrets_security.py` | 11 | Section E: parameterized SQL, encryption, TTL purge, `.gitleaks.toml`, env isolation |
| `tests/test_infra_supply_chain.py` | 11 | Section F: Dockerfiles, hardened Compose, pins, Security CI, audit logs, Turnstile |
| `tests/test_windy_integration.py` | 3 | Windy v3: disabled mode, ISO2 validation, `country_code`, cache & secret isolation |
| **Total** | **129** | `python -m unittest discover -s tests -q` |

### GitHub Actions Workflows (all green on `1b30013`)

| Workflow | File | Checks |
| :--- | :--- | :--- |
| **Deploy Frontend to GitHub Pages** | `.github/workflows/pages.yml` | `npm ci --legacy-peer-deps`, Next.js static export, deploy to `gh-pages` |
| **Security CI** | `.github/workflows/security-ci.yml` | Bandit SAST (`-ll -ii`), `pip-audit`, `npm audit --audit-level=high`, Docker build + Trivy (`CRITICAL,HIGH`) |
| **Secret Scan** | `.github/workflows/secret-scan.yml` | Gitleaks full-history scan (`fetch-depth: 0`, `.env.example` included) |

---

## Quick Start (Local, CLI & Docker)

### Local Backend + Prebuilt UI
```powershell
cd "d:\Projects\Location Detector"
python -m pip install -r requirements-server.txt
python -m pip install --no-deps -r requirements-geoclip.txt
Copy-Item .env.example .env   # Optional: add WINDY_API_KEY, AISSTREAM_API_KEY, etc. (never commit .env!)
python server.py
```
Open **`http://127.0.0.1:8000`**.

### Frontend Development
```powershell
cd "d:\Projects\Location Detector\frontend"
npm ci --legacy-peer-deps
npm run typecheck
npm run build   # or: npm run dev
```

### Sync Global CCTV Bundle
```powershell
python scripts/sync_global_cameras.py
```

### Docker (Hardened Non-Root Multi-Stage)
```bash
docker build -t geodetector:latest .
docker run --rm -p 8000:8000 --env-file .env geodetector:latest
# Or hardened compose spec (read_only, cap_drop ALL, no-new-privileges):
docker compose -f deploy/docker-compose.hardened.yml up --build
```

### CLI & Verification
```powershell
.\.venv\Scripts\python.exe server.py
# In a second terminal:
npm --prefix frontend run dev

# Run automated backend tests
.\.venv\Scripts\python.exe -m unittest tests/test_backend.py -v
```

---

## Documentation Index

- **[CONTRIBUTORS.md](./CONTRIBUTORS.md)** — Complete contributor log & statistics
- **[deploy/EGRESS_SECURITY.md](./deploy/EGRESS_SECURITY.md)** — Squid forward-proxy & iptables egress isolation
- **[deploy/SECRETS_AND_DB_SECURITY.md](./deploy/SECRETS_AND_DB_SECURITY.md)** — Credential rotation, SQLCipher and Fernet encryption & TTL policies
- **[deploy/BRANCH_PROTECTION_AND_BOT_WAF.md](./deploy/BRANCH_PROTECTION_AND_BOT_WAF.md)** — Cloudflare Turnstile, WAF & GitHub branch protection
- **[.env.example](./.env.example)** — Full environment variable reference (never place real keys here)

## Data & Service Attributions
Esri World Imagery / Street Map · OpenStreetMap Nominatim · NASA EOSDIS GIBS & EONET · RainViewer Weather Maps API (Personal / Educational) · TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0) · OpenSky Network & adsb.lol · OurAirports & AviationWeather.gov · USGS Earthquake Hazards · NOAA SWPC · GeoNames (CC BY 4.0) · WRI Global Power Plant Database (CC BY 4.0) · PeeringDB · Georgia Tech IODA & Cloudflare Radar · GDELT Project 2.0 · Panoramax · World Bank Open Data.
