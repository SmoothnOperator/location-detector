# Deploy the GeoCLIP Backend 24/7 on Hugging Face Spaces (Free 16 GB RAM)

Hugging Face Spaces gives you a **free CPU Basic container (2 vCPU, 16 GB RAM)** — plenty for **PyTorch + GeoCLIP + FastAPI + SQLite**.

## Steps

1. Go to **https://huggingface.co/new-space**
2. Fill in:
   - **Space name:** `location-detector-api`
   - **License:** MIT
   - **SDK:** **Docker** → **Blank**
   - **Hardware:** **CPU Basic (Free · 16 GB RAM)**
   - **Visibility:** Public
3. Upload these files from this repo into your Space (via web UI or `git push`):
   - `Dockerfile.hf` → **rename to `Dockerfile`** in the Space root
   - `requirements-server.txt`
   - `geo_utils.py`
   - `datasets_store.py`
   - `datasets_ml.py`
   - `predictor.py`
   - `layers.py`
   - `backend_data.py`
   - `ocr_utils.py`
   - `server.py`
4. Add this YAML block at the top of the Space's `README.md`:
   ```yaml
   ---
   title: Location Detector API
   emoji: 🌍
   colorFrom: blue
   colorTo: green
   sdk: docker
   app_port: 7860
   ---
   ```
5. Wait ~3–5 minutes for the build to turn **Running**. Your backend URL will be:
   ```text
   https://<your-hf-username>-location-detector-api.hf.space
   ```
   Test it at: `/api/health`
6. Open your hosted frontend URL (`https://<your-github-username>.github.io/<repo-name>/`) → click the **Settings (`⚙`)** icon on the left rail → paste your `.hf.space` URL → click **Save & Test Connection**.

Your **24/7 Photo AI (`GeoCLIP`) + Live OSINT Backend** is now connected to the live 3D globe!

> **Note:** On HF Spaces free tier, `data/geodetector.db` resets whenever the Space rebuilds or restarts. Your local scan history in the browser (`localStorage`) stays intact.
