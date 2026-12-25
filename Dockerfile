FROM python:3.12-slim

WORKDIR /app

# Install minimal system dependencies for Pillow / GeoCLIP
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install CPU-only PyTorch first (much smaller & faster for Render CPU containers)
RUN pip install --no-cache-dir \
    --index-url https://download.pytorch.org/whl/cpu \
    torch torchvision

COPY requirements-server.txt .
RUN pip install --no-cache-dir -r requirements-server.txt

COPY geo_utils.py predictor.py layers.py backend_data.py ocr_utils.py vlm_utils.py assistant_utils.py recon_utils.py server.py ./
RUN mkdir -p /app/data /app/models

ENV PORT=8000
EXPOSE 8000

CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}"]
