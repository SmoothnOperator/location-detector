# ==============================================================================
# GeoDetector API — Hardened Multi-Stage Production Dockerfile
# ==============================================================================
# Stage 1 (builder): installs compiler toolchain + Python deps into /opt/venv
# Stage 2 (runtime): clean minimal image, no compiler toolchain, non-root user

FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Minimal build dependencies for native wheels during installation only
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Install pinned CPU-only PyTorch wheels first from the official PyTorch CPU index
# (much smaller & faster for CPU containers; avoids CUDA wheels & dual-index confusion)
RUN pip install --no-cache-dir \
    --index-url https://download.pytorch.org/whl/cpu \
    torch==2.13.0 torchvision==0.28.0

COPY requirements-server.txt requirements-geoclip.txt /tmp/
RUN grep -vE '^(torch|torchvision)==' /tmp/requirements-server.txt > /tmp/requirements-rest.txt \
    && pip install --no-cache-dir -r /tmp/requirements-rest.txt \
    && pip install --no-cache-dir --no-deps -r /tmp/requirements-geoclip.txt \
    && pip install --no-cache-dir --upgrade setuptools==84.2.1 wheel==0.48.0 jaraco.context==6.1.2 \
    && rm -f /tmp/requirements-server.txt /tmp/requirements-rest.txt /tmp/requirements-geoclip.txt

# ------------------------------------------------------------------------------
# Runtime stage
# ------------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

WORKDIR /app

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UPLOAD_TEMP_DIR=/tmp/geodetector_uploads \
    HF_HOME=/app/.cache/huggingface \
    PORT=8000

# Create non-root runtime user (UID/GID 1000) and writable data/model/cache dirs
RUN groupadd --gid 1000 appuser \
    && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /app --shell /usr/sbin/nologin appuser \
    && mkdir -p /app/data /app/models /app/.cache/huggingface \
    && chown -R appuser:appuser /app/data /app/models /app/.cache

# Copy isolated virtualenv from builder (kept root-owned, read-only to appuser)
COPY --from=builder /opt/venv /opt/venv

# Copy ALL Python runtime modules and configuration package (read-only to appuser)
COPY geo_utils.py \
     datasets_store.py \
     datasets_ml.py \
     predictor.py \
     layers.py \
     flights_utils.py \
     icao_country.py \
     backend_data.py \
     ocr_utils.py \
     vlm_utils.py \
     assistant_utils.py \
     recon_utils.py \
     security_middleware.py \
     image_security.py \
     audit_logger.py \
     server.py \
     ./
COPY config/ ./config/

USER appuser

EXPOSE 8000

# Stdlib healthcheck bypassing outbound HTTP proxy env vars when configured
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.environ.get('PORT', '8000'); urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f'http://127.0.0.1:{port}/api/health', timeout=3).read()"

CMD ["sh", "-c", "exec uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}"]
