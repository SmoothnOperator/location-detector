FROM python:3.12-slim

WORKDIR /app

# Install system dependencies for Pillow / GeoCLIP
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY geo_utils.py predictor.py layers.py backend_data.py ocr_utils.py server.py ./

EXPOSE 8000

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
