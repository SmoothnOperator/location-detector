# Contributors & Full Commit History

Complete log of all **`100` commits** on `main` (`2026-12-24` → `2026-12-27`), generated directly from `git log`.

> **History note:** Commit `fc2172e` (an accidental `.env.example` paste) and its revert `4538be1` were purged from `main` history in `1b30013` after tightening `.gitleaks.toml`.

## Summary Table

| Contributor | Git Identities | Commits | Share | Non-Merge Diff (`+/-`) | File Edits | Date Range |
| :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| **SmoothnOperator** | `SmoothnOperator` (80) + `Nikhil` (2) | **82** | **82%** | `+43,884 / -11,224` | 334 | 2026-12-24 → 2026-12-27 |
| **Venu277** | `Venu277` (13) + `Venugopal Yelaburgi` (4) | **17** | **17%** | `+8,081 / -280` | 61 | 2026-12-25 → 2026-12-27 |
| **git-harshcode** | `git-harshcode` (1) | **1** | **1%** | `+15,103 / -13,016` | 62 | 2026-12-26 |
| **Total** | **5 identities (3 contributors)** | **100** | **100%** | **`+67,068 / -24,520`** | **457** | **4 days** |

```mermaid
xychart-beta
    title "Commits by Exact Git Author Identity"
    x-axis ["SmoothnOperator", "Venu277", "Venugopal Y.", "Nikhil", "git-harshcode"]
    y-axis "Commits" 0 --> 85
    bar [80, 13, 4, 2, 1]
```

---

## SmoothnOperator + Nikhil (82 Commits)

### 2026-12-24 (30 Commits)
| SHA | Author | Message |
| :--- | :--- | :--- |
| `70306ed` | SmoothnOperator | Initial commit: India-first Location Detector (GeoCLIP + Gradio + CLI) |
| `218e58e` | SmoothnOperator | Add FastAPI + React Cyber HUD UI with 3D Google-Earth-style globe (globe.gl) |
| `f1d6f21` | SmoothnOperator | Add globe.gl dependency to frontend |
| `e1e7cbf` | SmoothnOperator | Upgrade 3D globe: clouds, day/night toggle, India border, city labels, lock beam, orbital scan arcs, water specular |
| `9e7f255` | SmoothnOperator | Render glowing border polygons for all countries worldwide on 3D globe |
| `a6cdcd1` | SmoothnOperator | Optimize 3D globe FPS: remove polygon side walls, lower cloud segments, cap pixel ratio |
| `3903195` | SmoothnOperator | 60 FPS globe optimization: remove blur over WebGL, drop 250-country polygons & cloud sphere |
| `e564395` | SmoothnOperator | Remove floating city/state labels from 3D globe |
| `c929faf` | SmoothnOperator | Ultra-smooth globe: drop heavy GeoJSON/bump/specular shaders, add zero-lag CSS cyber circuit rings |
| `ba5fe64` | SmoothnOperator | Add reverse geocoding, EXIF inspector, URL/clipboard paste, KPI strip, scan history, JSON/CSV export |
| `f9e5054` | SmoothnOperator | Switch HUD to World-only mode and remove India toggle |
| `e89d842` | SmoothnOperator | Add OSIRIS-style OSINT layers panel: USGS earthquakes, ISS live satellite, OSM nearby landmarks |
| `a15cab4` | SmoothnOperator | Add animated cyber intro logo splash screen with replay button |
| `cfb2aa7` | SmoothnOperator | Redesign UI to OSIRIS Tactical layout: matte-dark neutral, icon rail & collapsible drawer |
| `54f241e` | SmoothnOperator | Enable RTX CUDA FP16 inference and GPU telemetry badge |
| `9a5356c` | SmoothnOperator | Add framer-motion React animations across UI, drawer, laser scan, and intro splash |
| `6cb2dd5` | SmoothnOperator | Eliminate zoom lag: high-performance WebGL config, disable MSAA, move earthquakes to GPU points |
| `a9d63ff` | SmoothnOperator | Add React Bits animations: DecryptedText, ShinyText, SpotlightCard, CountUp, ClickSpark, StarBorder |
| `661eec3` | SmoothnOperator | Add official React Bits WebGL2 LightTunnel shader behind IntroSplash |
| `2698c76` | SmoothnOperator | Integrate official React Bits WebGL2 Particles backdrop inside drawer |
| `091cbfd` | SmoothnOperator | Keep live animations running: globe auto-rotate toggle, ambient arcs, constellation particles, shiny title |
| `77c3268` | SmoothnOperator | Add all 11 OSINT globe layers: flights, wildfires, solar terminator, incidents, satellites, cables, hubs, weather, capitals, heatmap, confidence arcs |
| `1332f74` | SmoothnOperator | Fill 3D globe with 57 global names, 14 animated arcs, 10 pulsing hub rings, graticules, and flowing cable pulses |
| `5e1954e` | SmoothnOperator | Split OSINT layers into 3 collapsible floating card boxes on the right side |
| `3b08994` | SmoothnOperator | Add custom AsciiStream coordinate telemetry animation behind IntroSplash |
| `90ae9be` | SmoothnOperator | Integrate official React Bits AnimatedList into split right-side OSINT layer boxes and fix clipping |
| `2e0db77` | SmoothnOperator | Integrate official React Bits ParticleRays WebGL2 god-rays behind IntroSplash |
| `126b5de` | SmoothnOperator | Add animated deep-space backdrop (starfield, aurora, reticle, meteors, dot-grid) and fix bottom-right clipping |
| `119adb7` | SmoothnOperator | Add persistent SQLite backend data layer, maritime, CCTV directory, and Open-Meteo weather grid |
| `e2bed62` | Nikhil | Add `.agents/environment.json` for automated environment setup |

### 2026-12-25 (16 Commits)
| SHA | Author | Message |
| :--- | :--- | :--- |
| `1869d6f` | Nikhil | Merge pull request #1 from `SmoothnOperator/chore/add-agent-environment` |
| `1e8c831` | SmoothnOperator | Add GitHub Pages deployment workflow and live demo link in README |
| `aa3a3c0` | SmoothnOperator | Enable 24/7 live OSINT layers & point intel directly on GitHub Pages + add Dockerfile/render.yaml |
| `08433ef` | SmoothnOperator | Make 3D globe photorealistic: topology bump map, ocean specular reflections, drifting clouds, directional sunlight |
| `89c5221` | SmoothnOperator | Enable Google-Earth-style live satellite tile streaming (Esri World Imagery z/y/x up to zoom 17) |
| `27896a6` | SmoothnOperator | Upgrade globe labels to Google Earth Classic Roboto & Roboto Italic high-DPI sprites |
| `a95e75c` | SmoothnOperator | Switch globe labels to Space Grotesk font and raise city label altitude |
| `e069bb0` | SmoothnOperator | Add Ctrl+K search, 2-point distance ruler, shareable URLs, Street View/Earth/CCTV links, backend URL settings, country border highlight, and optional OCR |
| `2cce07f` | SmoothnOperator | Add Hugging Face Spaces Docker setup (16GB free tier) + slim requirements-server.txt + fix Dockerfile ocr_utils copy |
| `bcb50da` | SmoothnOperator | Harden backend: SSRF guard, 10MB/image checks, rate limit, tightened CORS, EXIF auto-rotate, top-3 geocoding, bg worker, /api/evaluate, 9 unit tests |
| `f99445d` | SmoothnOperator | feat: add all 7 OSIRIS parity upgrades (maritime, CCTV modal, wind vectors, RainViewer radar, live news RSS, presets & `?layers=` URLs, AIS hook) |
| `50e0c8e` | SmoothnOperator | feat: add all 250 countries + World Bank intel, fix Render Dockerfile/UI polish/clouds CORS/US geocoding, remove globe names & moving light effects |
| `91640cb` | SmoothnOperator | feat: migrate frontend to Next.js 16 (App Router + Turbopack) + TypeScript + MapLibre GL JS 5 3D globe |
| `ec7ef73` | SmoothnOperator | feat: Black & Grey monochrome theme, 2D/3D projection toggle, Milky Way & spiral galaxy backdrop |
| `00a06e8` | SmoothnOperator | feat: integrate PR #2 (VLM fusion, SSE stream, visual verify, OI Assist, 50km sweep, dynamic CCTV, Cyber Recon, CUDA/ONNX) into Next.js 16 + MapLibre |
| `ba268a0` | SmoothnOperator | Merge PR #2 (`Venu277/layering`) — integrated & ported to Next.js 16 + MapLibre in `00a06e8` |

### 2026-12-26 (12 Commits)
| SHA | Author | Message |
| :--- | :--- | :--- |
| `5e2a17a` | SmoothnOperator | feat: remove globe auto-rotate and redesign right layers into OSIRIS-style icon rail |
| `934a781` | SmoothnOperator | fix: anchor OSIRIS right-side icon rail and flyouts to `top-[58px]` to prevent transform clipping |
| `5e911d3` | SmoothnOperator | feat: match left icon rail and floating drawer to OSIRIS right-side pill style |
| `6975037` | SmoothnOperator | fix: keep left drawer closed on initial load |
| `a5edc23` | SmoothnOperator | feat: add custom GLSL atmosphere, solar terminator, graticule, and geodesic radar shaders |
| `b0632c0` | SmoothnOperator | feat: restore Next.js 16 + MapLibre + OSIRIS dual rails + GLSL shaders (keep `01052d9` in history) |
| `5e1594c` | SmoothnOperator | feat: add Three.js 3D volumetric cloud deck, surface shadows, and orbital cirrus dust layer |
| `85723be` | SmoothnOperator | feat: add zoom fly-through cloud mist, adaptive turbulence detail, and velocity wisps |
| `18fa06f` | SmoothnOperator | feat: show only country names when zoomed out and fade in state/city labels on zoom |
| `f6cfdb0` | SmoothnOperator | fix: eliminate double country labels at zoom 5.0 and bake Three.js clouds for smooth 60fps rotation |
| `791c03e` | SmoothnOperator | fix: hide Natural Earth labels in Black & Grey mode where Esri Dark Gray Base already bakes country names |
| `7ba33f2` | SmoothnOperator | fix: disable renderWorldCopies to stop repeated continents and country names in 2D mode |

### 2026-12-27 (24 Commits)
| SHA | Author | Message |
| :--- | :--- | :--- |
| `482c298` | SmoothnOperator | feat: add 4 3D themes (Obsidian/Earth/Tactical/Thermal), live sky halo, theme-aware GLSL/Three.js clouds, and zero-lag telemetry HUD |
| `d7d0f6f` | SmoothnOperator | feat: add 3D extruded buildings (OpenFreeMap), 3D terrain DEM/hillshade (AWS), directional light, and 58-deg 3D Tilt button |
| `6618fe4` | SmoothnOperator | fix: remove global raster-dem terrain double-pass choking globe rotation; keep 3D buildings smooth from zoom 13.8+ |
| `2710e99` | SmoothnOperator | fix: remove shared-context Three.js and custom GLSL layers freezing MapLibre rotation; restore native smooth 60fps globe |
| `188647c` | SmoothnOperator | fix: fire initial deep-link flyTo on load, match Point Intel capital to geocoded country (+real TZ), skip static-host `/api/point-intel` 404 |
| `24d1053` | SmoothnOperator | feat(cctv): add 5k+ global live cameras, floating previews, and OSIRIS Camera Wall |
| `2b1da46` | SmoothnOperator | feat(cctv): 26k+ global live cameras (HLS/MP4/MJPEG/JPG), direct right-rail buttons, South Africa/Norway/NZ/Spain/DE/TW/ID |
| `61f3af2` | SmoothnOperator | chore(cctv): track verified `global_cameras.json` (15,360 live public cameras) for GitHub Pages |
| `6dd2a90` | SmoothnOperator | fix(globe): remove Solar Shadow day/night terminator option and blue line |
| `65f22ba` | SmoothnOperator | feat(security): add 10 FastAPI backend defense layers with 32 security tests |
| `6378bcc` | SmoothnOperator | feat(security): add Section B SSRF, redirect, egress, streaming-cap & magic-byte defenses (items 11-17) |
| `8df2939` | SmoothnOperator | feat(security): add Section C upload, EXIF privacy, malware, LLM/VLM & ML guardrails (items 18-27) |
| `e06548a` | SmoothnOperator | feat(security): add Section D frontend CSP, DOMPurify, zero innerHTML, SRI, HSTS & iframe sandbox (items 28-37) |
| `366f203` | SmoothnOperator | feat(security): add Section E SQL hardening, DB encryption, TTL purge, gitleaks CI & env isolation (items 38-44) |
| `9d5cf81` | SmoothnOperator | feat(security): add Section F non-root Docker, pinned deps, SAST/Trivy CI, audit logs & Turnstile (items 45-50) |
| `288bf16` | SmoothnOperator | fix(ci): pin `trivy-action@v0.36.0` and resolve all 23 Bandit findings (defusedxml + scheme checks) |
| `200b148` | SmoothnOperator | fix(deps): pin `pillow==12.3.0` to satisfy `geoclip 1.2.1` (`Pillow<13`) |
| `2a5d180` | SmoothnOperator | fix(ci): upgrade `pillow 13.0.0`, `geoclip 1.3.0`, and venv build tools for pip-audit & Trivy |
| `3777990` | SmoothnOperator | fix(ci): isolate `geoclip==1.3.0` (`--no-deps`) to resolve `huggingface-hub` conflict with `transformers 5.27.1` |
| `b06827b` | SmoothnOperator | feat(cctv): add 10 verified US/CA 511 networks (+3,297 cams), raise API cap to 100k, enable GPU clustering |
| `fe0fd4d` | SmoothnOperator | feat(cctv): upgrade Windy Webcams API v3 with balanced gap-region pagination & 8-min cached endpoint |
| `cb7cb97` | SmoothnOperator | feat(server): auto-load gitignored local `.env` on startup |
| `6c4efd8` | SmoothnOperator | fix(windy): map snake_case `location.country_code` from Windy Webcams API v3 |
| `1b30013` | SmoothnOperator | security(gitleaks): stop allowlisting `.env.example` so real secrets are caught |

---

## Venu277 + Venugopal Yelaburgi (17 Commits)

| Date | SHA | Author | Message |
| :--- | :--- | :--- | :--- |
| 2026-12-25 | `f91e69a` | Venugopal Yelaburgi | Update README with setup instructions for Python |
| 2026-12-25 | `fcce96e` | Venu277 | feat(phase1): add VLM evidence fusion, SSE `/api/predict/stream`, and visual verification split-view |
| 2026-12-25 | `c9c038e` | Venu277 | feat(phase2): add OI Assist `Ctrl+K` assistant, 50km geofence sweep + GeoJSON, and `?bbox=` viewport loading |
| 2026-12-25 | `7c9b8d5` | Venu277 | feat(phase3): add dynamic CCTV camera SQLite sync and Cyber-OSINT Recon tab |
| 2026-12-25 | `2d62630` | Venu277 | feat(phase4): add CUDA diagnostics, ONNX INT8 export script, and auto-select CPU fallback |
| 2026-12-25 | `9edb2fe` | Venu277 | feat(home): add standalone 3D dot-hologram Earth homepage with warp transition and Interstellar space audio |
| 2026-12-25 | `5ac3ee7` | Venugopal Yelaburgi | Merge branch `SmoothnOperator:main` into `main` |
| 2026-12-25 | `7f73e75` | Venugopal Yelaburgi | Merge pull request #3 from `Venu277/main` |
| 2026-12-26 | `2201995` | Venu277 | feat(home): wire 3D dot-hologram homepage as default root route and fix GitHub Pages subpath |
| 2026-12-26 | `8d79f1b` | Venu277 | Merge remote-tracking branch `upstream/main` |
| 2026-12-26 | `4f8ddc2` | Venu277 | feat(frontend): add wireframe globe logo homepage with shatter transition and TEAM credits |
| 2026-12-26 | `f636bfa` | Venu277 | feat(frontend): update wireframe globe logo homepage, shatter transition, and TEAM credits |
| 2026-12-26 | `a396935` | Venugopal Yelaburgi | Add files via upload |
| 2026-12-27 | `d6a1260` | Venu277 | fix(home): fix mirrored wireframe globe coordinates and West-to-East spin direction |
| 2026-12-27 | `c2cdcdf` | Venu277 | Merge remote-tracking branch `upstream/main` |
| 2026-12-27 | `ced5ea1` | Venu277 | Merge remote-tracking branch `origin/main` |
| 2026-12-27 | `796c827` | Venu277 | feat(home): add bordered TEAM box expanding into soft-glass squircle contributions modal |

---

## git-harshcode (1 Commit)

| Date | SHA | Author | Message |
| :--- | :--- | :--- | :--- |
| 2026-12-26 | `01052d9` | git-harshcode | feat: GeoDetector OSINT 3D globe, GeoCLIP photo geolocation, and 2026 API integrations |
