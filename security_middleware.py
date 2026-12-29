"""Backend security primitives and middleware for GeoDetector's FastAPI API.

Pure Python stdlib + FastAPI/Starlette/Pydantic (no extra third-party deps).

Provides 10 composable defenses:
1. Strict CORS allowlist configuration (`load_security_config`)
2. Per-IP & per-endpoint sliding-window `RateLimiter` (bounded memory, pruning)
3. Optional API key & HS256 JWT authentication (constant-time HMAC verification)
4. Role-based access control dependency factory (`require_role`)
5. Global ASGI `BodySizeLimitMiddleware` (Content-Length + streamed byte cap)
6. Strict Pydantic request/query models & standalone input validators
7. Production OpenAPI/docs toggle flags on `SecurityConfig`
8. Async concurrency & timeout limiter (`ConcurrencyGuard`)
9. Error sanitization, `X-Request-ID`, and security headers (`install_error_handlers`)
10. Trusted hosts allowlist (`SecurityConfig.allowed_hosts`)

Environment variables:
    ENV                    - "production" disables /docs, /redoc, /openapi.json
                             and drops localhost/Vite dev CORS origins.
    ALLOWED_ORIGINS        - Comma-separated exact CORS origins ("*" rejected).
    ALLOWED_HOSTS          - Comma-separated TrustedHostMiddleware hosts ("*" rejected).
    TRUST_PROXY_HEADERS    - "1" to trust the first IP in X-Forwarded-For.
    API_KEYS               - Comma-separated viewer-role API keys.
    ADMIN_API_KEYS         - Comma-separated admin-role API keys.
    JWT_SECRET             - Shared secret for HS256 JWT verification.
    AUTH_REQUIRED          - "1" to require auth on all protected routes (fails closed).
    MAX_CONCURRENT_HEAVY   - Max concurrent heavy inference/OCR/recon tasks (default 4).
    HEAVY_TIMEOUT_S        - Timeout in seconds for heavy tasks (default 60.0).
    REQUEST_TIMEOUT_S      - Default timeout in seconds for standard tasks (default 30.0).
    RATE_LIMIT_MAX_BUCKETS - Upper bound on in-memory rate-limit IP/endpoint keys (default 10000).
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import hmac
import inspect
import ipaddress
import json
import logging
import math
import os
import re
import socket
import threading
import time
import urllib.parse
import uuid
import weakref
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, FrozenSet, List, Literal, Optional, Tuple, Union

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger("geodetector.security")

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

ALLOWED_CORS_METHODS: List[str] = ["GET", "POST", "DELETE", "OPTIONS"]
ALLOWED_CORS_HEADERS: List[str] = [
    "Authorization",
    "Content-Type",
    "X-API-Key",
    "Accept",
]

PROD_DEFAULT_ORIGINS: List[str] = [
    "https://smoothnoperator.github.io",
    "http://127.0.0.1:8000",
]
DEV_EXTRA_ORIGINS: List[str] = [
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
]
DEFAULT_ALLOWED_HOSTS: List[str] = ["127.0.0.1", "localhost", "testserver"]

DEFAULT_BODY_LIMITS: Dict[str, int] = {
    "/api/predict": 10 * 1024 * 1024,         # 10 MB
    "/api/predict/stream": 10 * 1024 * 1024,  # 10 MB
    "/api/evaluate": 2 * 1024 * 1024,         # 2 MB
}
DEFAULT_API_BODY_LIMIT: int = 64 * 1024  # 64 KB

DEFAULT_RATE_PROFILES: Dict[str, Tuple[int, float]] = {
    "/api/predict": (15, 60.0),
    "/api/predict/stream": (15, 60.0),
    "/api/recon": (10, 60.0),
    "/api/assistant": (20, 60.0),
    "/api/evaluate": (5, 60.0),
    "/api/data/refresh": (6, 60.0),
    "/api/scans:delete": (10, 60.0),
    "/api/verify-imagery": (30, 60.0),
    "/api/point-intel": (45, 60.0),
    "/api/sweep": (45, 60.0),
    "default": (120, 60.0),
}

PERMISSIONS_POLICY: str = (
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
)

HSTS_HEADER: str = "max-age=31536000; includeSubDomains; preload"

# Note: 'unsafe-inline' is required for Next.js static-export hydration scripts
# and Tailwind/MapLibre inline styles. `frame-src 'self'` and
# `frame-ancestors 'self'` preserve the same-origin landing page iframe.
HTTP_CONTENT_SECURITY_POLICY: str = "; ".join(
    (
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.cdnfonts.com",
        "font-src 'self' data: https://fonts.gstatic.com https://fonts.cdnfonts.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' data: blob: https:",
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "frame-src 'self'",
        "frame-ancestors 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "connect-src 'self' "
        "http://127.0.0.1:8000 http://localhost:8000 "
        "https://smoothnoperator.github.io "
        "https://location-detector-api.onrender.com "
        "https://*.arcgisonline.com "
        "https://tiles.openfreemap.org "
        "https://*.rainviewer.com "
        "https://raw.githubusercontent.com "
        "https://api.adsbdb.com "
        "https://api.data.gov.sg "
        "https://api.open-meteo.com "
        "https://api.tfl.gov.uk "
        "https://api.wheretheiss.at "
        "https://api.worldbank.org "
        "https://cctv.austinmobility.io "
        "https://cwwp2.dot.ca.gov "
        "https://data.austintexas.gov "
        "https://data.calgary.ca "
        "https://data.gov.hk "
        "https://data.gov.sg "
        "https://earthquake.usgs.gov "
        "https://eonet.gsfc.nasa.gov "
        "https://flagcdn.com "
        "https://liikennetilanne.fintraffic.fi "
        "https://nominatim.openstreetmap.org "
        "https://opensky-network.org "
        "https://static.data.gov.hk "
        "https://tfl.gov.uk "
        "https://tie.digitraffic.fi "
        "https://traffic.ottawa.ca "
        "https://trafficcam.calgary.ca "
        "https://weathercam.digitraffic.fi "
        "https://overpass-api.de "
        "https://overpass.kumi.systems "
        "https://overpass.private.coffee "
        "https://s3.amazonaws.com "
        "https://assets.cms.plateau.re.mlit.go.jp "
        "https://api.plateauview.mlit.go.jp "
        "https://assets.cms.plateau.re.jp "
        "https://tile.googleapis.com "
        "https://api.panoramax.xyz "
        "https://panoramax.openstreetmap.fr "
        "https://panoramax.ign.fr "
        "https://graph.mapillary.com",
    )
)

SECURITY_HEADERS: Dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": PERMISSIONS_POLICY,
    "Content-Security-Policy": HTTP_CONTENT_SECURITY_POLICY,
}

ALLOWED_LAYER_NAMES: FrozenSet[str] = frozenset(
    {
        "earthquakes",
        "satellites",
        "flights",
        "mil_flights",
        "metar",
        "wildfires",
        "disasters",
        "cyclones",
        "news",
        "cables",
        "landing_points",
        "hubs",
        "capitals",
        "cities",
        "maritime",
        "cctv",
        "weather_grid",
        "air_quality",
        "space_weather",
        "ixps",
        "outages",
        "power_plants",
        "live_news",
        "countries",
        "landmarks",
        "street_imagery",
    }
)

_SAFE_COUNTRY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9 .'\-]{0,63}$")
_SAFE_SWEEP_LAYER_RE = re.compile(r"^[a-z0-9_]{1,48}$")
_SAFE_DOMAIN_RE = re.compile(
    r"^[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?)*\.?$"
)
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_SENSITIVE_DETAIL_PATTERNS: Tuple[re.Pattern[str], ...] = (
    re.compile(r"traceback\s*\(most recent call last\)", re.IGNORECASE),
    re.compile(r'file\s+"[^"]+"', re.IGNORECASE),
    re.compile(r"\bline\s+\d+,\s+in\s+", re.IGNORECASE),
    re.compile(r"[A-Za-z]:\\"),
    re.compile(r"[A-Za-z]:/[^\s]*\.py\b", re.IGNORECASE),
    re.compile(r"/(?:usr|lib|opt|var|tmp|home|root|etc|app|srv|Users)/"),
    re.compile(r"\b[A-Za-z0-9_./\\-]+\.py\b", re.IGNORECASE),
    re.compile(r"\b0x[0-9a-fA-F]{6,}\b"),
    re.compile(r"\b(?:python|fastapi|starlette|uvicorn|pydantic|torch|onnx|pillow)\s*[/v]?\s*\d+\.\d+", re.IGNORECASE),
)

_ROLE_RANK: Dict[str, int] = {
    "anonymous": 0,
    "viewer": 1,
    "admin": 2,
}

# ---------------------------------------------------------------------------
# SSRF, Image Magic-Byte & Outbound Fetch Constants
# ---------------------------------------------------------------------------

BLOCKED_HOST_SUFFIXES: Tuple[str, ...] = (
    ".local",
    ".internal",
    ".localhost",
    ".corp",
    ".lan",
    ".home.arpa",
    ".svc",
    ".cluster.local",
    ".invalid",
    ".test",
)

BLOCKED_EXACT_HOSTS: FrozenSet[str] = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "0.0.0.0",  # nosec B104 — blocklist entry, not a socket bind
        "metadata.google.internal",
        "metadata.goog",
        "instance-data",
    }
)

_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")
_NAT64_WELL_KNOWN = ipaddress.ip_network("64:ff9b::/96")
_METADATA_IPS: FrozenSet[Union[ipaddress.IPv4Address, ipaddress.IPv6Address]] = frozenset(
    {
        ipaddress.ip_address("169.254.169.254"),
        ipaddress.ip_address("169.254.170.2"),
        ipaddress.ip_address("fd00:ec2::254"),
    }
)

_ALLOWED_IMAGE_MIMES: Dict[str, str] = {
    "image/jpeg": "jpeg",
    "image/jpg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
}

_REDIRECT_STATUS_CODES: FrozenSet[int] = frozenset({301, 302, 303, 307, 308})


# ---------------------------------------------------------------------------
# 1, 7, 10. Security Configuration (CORS, Docs Toggle, Trusted Hosts, Limits)
# ---------------------------------------------------------------------------


def _parse_csv_env(name: str) -> List[str]:
    raw = os.getenv(name, "").strip()
    if not raw:
        return []
    return [item.strip() for item in raw.split(",") if item.strip()]


def _parse_bool_env(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes")


def _parse_int_env(name: str, default: int, min_val: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(min_val, int(raw))
    except ValueError:
        logger.warning("Invalid integer for %s=%r; using default %d", name, raw, default)
        return default


def _parse_float_env(name: str, default: float, min_val: float = 0.01) -> float:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        val = float(raw)
    except ValueError:
        logger.warning("Invalid float for %s=%r; using default %.2f", name, raw, default)
        return default
    if not math.isfinite(val) or val < min_val:
        logger.warning("Out-of-range float for %s=%r; using default %.2f", name, raw, default)
        return default
    return val


@dataclass(frozen=True)
class SecurityConfig:
    """Immutable runtime security configuration loaded from environment variables."""

    env: str
    is_production: bool
    allowed_origins: List[str]
    allowed_cors_methods: List[str]
    allowed_cors_headers: List[str]
    allowed_hosts: List[str]
    docs_url: Optional[str]
    redoc_url: Optional[str]
    openapi_url: Optional[str]
    trust_proxy_headers: bool
    auth_required: bool
    api_keys: FrozenSet[str]
    admin_api_keys: FrozenSet[str]
    jwt_secret: Optional[str]
    max_concurrent_heavy: int
    heavy_timeout_s: float
    request_timeout_s: float
    rate_limit_max_buckets: int = 10_000


def _sanitize_origin_list(entries: List[str]) -> List[str]:
    cleaned: List[str] = []
    for entry in entries:
        origin = entry.strip().rstrip("/")
        if not origin:
            continue
        if "*" in origin:
            logger.warning("Rejecting wildcard CORS origin %r from ALLOWED_ORIGINS", entry)
            continue
        if origin not in cleaned:
            cleaned.append(origin)
    return cleaned


def _sanitize_host_list(entries: List[str]) -> List[str]:
    cleaned: List[str] = []
    for entry in entries:
        host = entry.strip().lower()
        if not host:
            continue
        if "*" in host:
            logger.warning("Rejecting wildcard host %r from ALLOWED_HOSTS", entry)
            continue
        if host not in cleaned:
            cleaned.append(host)
    return cleaned


def load_security_config() -> SecurityConfig:
    """Load strict security settings from process environment variables."""
    env = (os.getenv("ENV", "development").strip().lower() or "development")
    is_production = env == "production"

    raw_origins = _parse_csv_env("ALLOWED_ORIGINS")
    if raw_origins:
        allowed_origins = _sanitize_origin_list(raw_origins)
    elif is_production:
        allowed_origins = list(PROD_DEFAULT_ORIGINS)
    else:
        allowed_origins = list(PROD_DEFAULT_ORIGINS) + list(DEV_EXTRA_ORIGINS)

    raw_hosts = _parse_csv_env("ALLOWED_HOSTS")
    if raw_hosts:
        allowed_hosts = _sanitize_host_list(raw_hosts)
    else:
        allowed_hosts = list(DEFAULT_ALLOWED_HOSTS)

    api_keys = frozenset(_parse_csv_env("API_KEYS"))
    admin_api_keys = frozenset(_parse_csv_env("ADMIN_API_KEYS"))
    jwt_secret_raw = os.getenv("JWT_SECRET", "").strip()
    jwt_secret = jwt_secret_raw or None

    return SecurityConfig(
        env=env,
        is_production=is_production,
        allowed_origins=allowed_origins,
        allowed_cors_methods=list(ALLOWED_CORS_METHODS),
        allowed_cors_headers=list(ALLOWED_CORS_HEADERS),
        allowed_hosts=allowed_hosts,
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
        trust_proxy_headers=_parse_bool_env("TRUST_PROXY_HEADERS", False),
        auth_required=_parse_bool_env("AUTH_REQUIRED", False),
        api_keys=api_keys,
        admin_api_keys=admin_api_keys,
        jwt_secret=jwt_secret,
        max_concurrent_heavy=_parse_int_env("MAX_CONCURRENT_HEAVY", 4, min_val=1),
        heavy_timeout_s=_parse_float_env("HEAVY_TIMEOUT_S", 60.0, min_val=0.1),
        request_timeout_s=_parse_float_env("REQUEST_TIMEOUT_S", 30.0, min_val=0.1),
        rate_limit_max_buckets=_parse_int_env("RATE_LIMIT_MAX_BUCKETS", 10_000, min_val=10),
    )


# ---------------------------------------------------------------------------
# 2. Client IP Extraction & Sliding-Window Per-IP / Per-Endpoint Rate Limiter
# ---------------------------------------------------------------------------


def get_client_ip(request: Request, trust_proxy_headers: Optional[bool] = None) -> str:
    """Extract client IP, trusting `X-Forwarded-For` only when explicitly enabled."""
    if trust_proxy_headers is None:
        trust_proxy_headers = _parse_bool_env("TRUST_PROXY_HEADERS", False)

    if trust_proxy_headers:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            candidate = xff.split(",", 1)[0].strip()
            try:
                ipaddress.ip_address(candidate)
                return candidate
            except ValueError:
                pass

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


class RateLimiter:
    """Thread-safe sliding-window rate limiter keyed by `(endpoint, client_ip)`.

    Automatically prunes expired/idle buckets and caps total tracked keys at
    `max_buckets` to guarantee bounded memory usage.
    """

    def __init__(
        self,
        profiles: Optional[Dict[str, Tuple[int, float]]] = None,
        max_buckets: int = 10_000,
        prune_every: int = 256,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._profiles: Dict[str, Tuple[int, float]] = dict(
            DEFAULT_RATE_PROFILES if profiles is None else profiles
        )
        if "default" not in self._profiles:
            self._profiles["default"] = (120, 60.0)
        self._max_buckets = max(1, int(max_buckets))
        self._prune_every = max(1, int(prune_every))
        self._clock = clock
        self._lock = threading.Lock()
        self._buckets: Dict[str, List[float]] = {}
        self._bucket_windows: Dict[str, float] = {}
        self._bucket_last_seen: Dict[str, float] = {}
        self._ops = 0

    def _resolve_profile(
        self,
        endpoint: str,
        limit: Optional[int],
        window_s: Optional[float],
    ) -> Tuple[int, float]:
        default_limit, default_window = self._profiles.get(endpoint, self._profiles["default"])
        resolved_limit = int(limit) if limit is not None else int(default_limit)
        resolved_window = float(window_s) if window_s is not None else float(default_window)
        return max(1, resolved_limit), max(0.001, resolved_window)

    def _prune_unlocked(self, now: float) -> int:
        stale_keys: List[str] = []
        for key, timestamps in self._buckets.items():
            window = self._bucket_windows.get(key, 60.0)
            cutoff = now - window
            kept = [ts for ts in timestamps if ts > cutoff]
            if kept:
                self._buckets[key] = kept
            else:
                stale_keys.append(key)
        for key in stale_keys:
            self._buckets.pop(key, None)
            self._bucket_windows.pop(key, None)
            self._bucket_last_seen.pop(key, None)
        return len(stale_keys)

    def _evict_oldest_unlocked(self, target_size: int) -> None:
        if len(self._buckets) <= target_size:
            return
        ordered = sorted(self._bucket_last_seen.items(), key=lambda kv: kv[1])
        excess = len(self._buckets) - target_size
        for key, _ts in ordered[:excess]:
            self._buckets.pop(key, None)
            self._bucket_windows.pop(key, None)
            self._bucket_last_seen.pop(key, None)

    def prune_expired(self) -> int:
        """Explicitly prune all expired/idle IP+endpoint buckets and return count removed."""
        with self._lock:
            return self._prune_unlocked(self._clock())

    def check(
        self,
        client_ip: str,
        endpoint: str = "default",
        *,
        limit: Optional[int] = None,
        window_s: Optional[float] = None,
    ) -> None:
        """Consume one request slot or raise HTTP 429 with `Retry-After` header."""
        norm_endpoint = (endpoint or "default").strip().lower()
        norm_ip = (client_ip or "unknown").strip()
        max_requests, window = self._resolve_profile(norm_endpoint, limit, window_s)
        bucket_key = f"{norm_endpoint}:{norm_ip}"
        now = self._clock()
        cutoff = now - window

        with self._lock:
            self._ops += 1
            if self._ops % self._prune_every == 0 or len(self._buckets) >= self._max_buckets:
                self._prune_unlocked(now)

            if bucket_key not in self._buckets and len(self._buckets) >= self._max_buckets:
                self._evict_oldest_unlocked(self._max_buckets - 1)

            hits = [ts for ts in self._buckets.get(bucket_key, []) if ts > cutoff]
            if len(hits) >= max_requests:
                self._buckets[bucket_key] = hits
                self._bucket_windows[bucket_key] = window
                self._bucket_last_seen[bucket_key] = now
                retry_after = max(1, math.ceil((hits[0] + window) - now))
                raise HTTPException(
                    status_code=429,
                    detail=(
                        f"Rate limit exceeded ({max_requests} requests/"
                        f"{int(window) if window.is_integer() else window}s). "
                        "Try again shortly."
                    ),
                    headers={"Retry-After": str(retry_after)},
                )

            hits.append(now)
            self._buckets[bucket_key] = hits
            self._bucket_windows[bucket_key] = window
            self._bucket_last_seen[bucket_key] = now

    def limit_dependency(
        self,
        endpoint: str = "default",
        *,
        limit: Optional[int] = None,
        window_s: Optional[float] = None,
        trust_proxy_headers: Optional[bool] = None,
    ) -> Callable[[Request], None]:
        """Return a FastAPI dependency that enforces per-IP/per-endpoint rate limiting."""

        def _rate_limit_dep(request: Request) -> None:
            client_ip = get_client_ip(request, trust_proxy_headers=trust_proxy_headers)
            self.check(client_ip, endpoint=endpoint, limit=limit, window_s=window_s)

        return _rate_limit_dep

    def bucket_count(self) -> int:
        with self._lock:
            return len(self._buckets)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()
            self._bucket_windows.clear()
            self._bucket_last_seen.clear()
            self._ops = 0


# ---------------------------------------------------------------------------
# 3 & 4. Optional API Key / HS256 JWT Auth & RBAC (`require_role`)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class AuthPrincipal:
    """Authenticated caller identity returned by `require_role` dependencies."""

    role: Literal["anonymous", "viewer", "admin"]
    method: Literal["none", "api_key", "jwt"]
    subject: str


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def create_hs256_jwt(payload: Dict[str, Any], secret: str) -> str:
    """Create a signed HS256 JWT using Python stdlib HMAC-SHA256."""
    if not secret:
        raise ValueError("JWT secret must be non-empty")
    header_b64 = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
    )
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    )
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def _unauthorized(detail: str = "Authentication required") -> HTTPException:
    return HTTPException(
        status_code=401,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def verify_hs256_jwt(
    token: str,
    secret: str,
    *,
    leeway_s: float = 0.0,
) -> Dict[str, Any]:
    """Verify an HS256 JWT (algorithm, signature, exp, nbf, role)."""
    if not secret:
        raise _unauthorized("JWT authentication is not configured")

    parts = token.split(".")
    if len(parts) != 3 or not all(parts):
        raise _unauthorized("Invalid bearer token")

    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
    except (ValueError, UnicodeDecodeError, binascii.Error):
        raise _unauthorized("Invalid JWT header")

    if not isinstance(header, dict) or header.get("alg") != "HS256":
        raise _unauthorized("Unsupported JWT algorithm")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(expected_sig, sig_b64):
        raise _unauthorized("Invalid JWT signature")

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (ValueError, UnicodeDecodeError, binascii.Error):
        raise _unauthorized("Invalid JWT payload")

    if not isinstance(payload, dict):
        raise _unauthorized("Invalid JWT payload")

    now = time.time()
    exp = payload.get("exp")
    if isinstance(exp, bool) or not isinstance(exp, (int, float)):
        raise _unauthorized("JWT missing valid exp claim")
    if now > float(exp) + leeway_s:
        raise _unauthorized("JWT has expired")

    if "nbf" in payload:
        nbf = payload["nbf"]
        if isinstance(nbf, bool) or not isinstance(nbf, (int, float)):
            raise _unauthorized("JWT has invalid nbf claim")
        if now + leeway_s < float(nbf):
            raise _unauthorized("JWT is not yet valid")

    role = payload.get("role")
    if role not in ("viewer", "admin"):
        raise _unauthorized("JWT has invalid or missing role claim")

    return payload


def _constant_time_in_set(candidate: str, keys: FrozenSet[str]) -> bool:
    matched = False
    for key in keys:
        if hmac.compare_digest(candidate, key):
            matched = True
    return matched


def _extract_credential(request: Request) -> Optional[str]:
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header:
        parts = auth_header.split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1].strip()
            if token:
                return token
        # Malformed Authorization header counts as an invalid credential attempt
        raise _unauthorized("Invalid Authorization header format")

    api_key = request.headers.get("x-api-key", "").strip()
    if api_key:
        return api_key
    return None


def _current_auth_settings() -> Tuple[bool, FrozenSet[str], FrozenSet[str], Optional[str]]:
    auth_required = _parse_bool_env("AUTH_REQUIRED", False)
    api_keys = frozenset(_parse_csv_env("API_KEYS"))
    admin_api_keys = frozenset(_parse_csv_env("ADMIN_API_KEYS"))
    jwt_secret = os.getenv("JWT_SECRET", "").strip() or None
    return auth_required, api_keys, admin_api_keys, jwt_secret


def authenticate_request(request: Request) -> Optional[AuthPrincipal]:
    """Validate API key or HS256 JWT if present; return None if no credential was sent."""
    token = _extract_credential(request)
    if token is None:
        return None

    _auth_required, api_keys, admin_api_keys, jwt_secret = _current_auth_settings()

    if _constant_time_in_set(token, admin_api_keys):
        return AuthPrincipal(role="admin", method="api_key", subject="admin-key")
    if _constant_time_in_set(token, api_keys):
        return AuthPrincipal(role="viewer", method="api_key", subject="viewer-key")
    if jwt_secret and token.count(".") == 2:
        claims = verify_hs256_jwt(token, jwt_secret)
        role: Literal["viewer", "admin"] = claims["role"]
        subject = str(claims.get("sub") or role)
        return AuthPrincipal(role=role, method="jwt", subject=subject)

    raise _unauthorized("Invalid API key or token")


def require_role(role: Literal["viewer", "admin"]) -> Callable[[Request], AuthPrincipal]:
    """Return a FastAPI dependency enforcing optional/mandatory RBAC authentication.

    Behavior matrix (evaluated dynamically from env vars per request):
    - Credential provided -> ALWAYS verified (invalid key/JWT -> 401; insufficient role -> 403).
    - No credential provided:
      * `role="viewer"`: enforced when `AUTH_REQUIRED=1`, `API_KEYS`, or `JWT_SECRET` is set.
      * `role="admin"`: enforced when `AUTH_REQUIRED=1`, `ADMIN_API_KEYS`, `API_KEYS`, or
        `JWT_SECRET` is set.
      * When `AUTH_REQUIRED=1` and no auth mechanism is configured -> fails closed with 503.
      * When auth is completely unconfigured in local dev -> returns anonymous principal so
        existing unauthenticated local development and tests continue to operate.
    """
    if role not in ("viewer", "admin"):
        raise ValueError(f"Unsupported role: {role!r}")

    def _role_dep(request: Request) -> AuthPrincipal:
        auth_required, api_keys, admin_api_keys, jwt_secret = _current_auth_settings()
        any_configured = bool(api_keys or admin_api_keys or jwt_secret)

        if role == "viewer":
            enforced = auth_required or bool(api_keys) or bool(jwt_secret)
        else:
            enforced = auth_required or any_configured

        principal = authenticate_request(request)
        if principal is None:
            if not enforced:
                return AuthPrincipal(role="anonymous", method="none", subject="dev-open")
            if auth_required and not any_configured:
                raise HTTPException(
                    status_code=503,
                    detail="Authentication is required but no API keys or JWT secret are configured",
                )
            raise _unauthorized("Authentication required")

        if _ROLE_RANK[principal.role] < _ROLE_RANK[role]:
            raise HTTPException(
                status_code=403,
                detail=f"{role.capitalize()} role required",
            )
        return principal

    return _role_dep


# ---------------------------------------------------------------------------
# 5. Global ASGI Body Size Limit Middleware (Pre-Parsing Hard Caps)
# ---------------------------------------------------------------------------


class _BodyTooLargeError(Exception):
    """Internal sentinel raised when streamed request bytes exceed the route cap."""


class BodySizeLimitMiddleware:
    """Pure ASGI middleware enforcing hard request body byte limits before parsing.

    Checks both the `Content-Length` header and actual streamed bytes (chunked
    transfer encoding or lying `Content-Length`). Emits clean JSON HTTP 413.
    """

    def __init__(
        self,
        app: ASGIApp,
        limits: Optional[Dict[str, int]] = None,
        default_api_limit: int = DEFAULT_API_BODY_LIMIT,
    ) -> None:
        self.app = app
        self._limits = {
            k.rstrip("/").lower(): int(v)
            for k, v in (DEFAULT_BODY_LIMITS if limits is None else limits).items()
        }
        self._default_api_limit = int(default_api_limit)

    def _limit_for_path(self, path: str) -> Optional[int]:
        norm = path.rstrip("/").lower() or "/"
        if norm in self._limits:
            return self._limits[norm]
        if norm == "/api" or norm.startswith("/api/"):
            return self._default_api_limit
        return None

    @staticmethod
    async def _send_json_error(send: Send, status_code: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        headers = [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode("ascii")),
            (b"x-content-type-options", b"nosniff"),
            (b"x-frame-options", b"DENY"),
            (b"referrer-policy", b"no-referrer"),
        ]
        await send({"type": "http.response.start", "status": status_code, "headers": headers})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = self._limit_for_path(scope.get("path", ""))
        if limit is None:
            await self.app(scope, receive, send)
            return

        # Pre-check Content-Length header before reading any body bytes
        for raw_key, raw_val in scope.get("headers") or ():
            if raw_key.lower() == b"content-length":
                try:
                    content_length = int(raw_val.decode("ascii").strip())
                except (ValueError, UnicodeDecodeError):
                    await self._send_json_error(
                        send, 400, {"detail": "Invalid Content-Length header"}
                    )
                    return
                if content_length < 0:
                    await self._send_json_error(
                        send, 400, {"detail": "Invalid Content-Length header"}
                    )
                    return
                if content_length > limit:
                    await self._send_json_error(
                        send,
                        413,
                        {"detail": f"Request body exceeds {limit} byte limit", "max_bytes": limit},
                    )
                    return

        total_bytes = 0
        limit_exceeded = False
        response_started = False

        async def limited_receive() -> Message:
            nonlocal total_bytes, limit_exceeded
            message = await receive()
            if message["type"] == "http.request":
                chunk = message.get("body", b"")
                total_bytes += len(chunk)
                if total_bytes > limit:
                    limit_exceeded = True
                    raise _BodyTooLargeError()
            return message

        async def send_wrapper(message: Message) -> None:
            nonlocal response_started
            if limit_exceeded:
                # Suppress downstream error response; emit clean 413 after app unwinds
                return
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, send_wrapper)
        except _BodyTooLargeError:
            pass

        if limit_exceeded and not response_started:
            await self._send_json_error(
                send,
                413,
                {"detail": f"Request body exceeds {limit} byte limit", "max_bytes": limit},
            )


# ---------------------------------------------------------------------------
# 6. Strict Pydantic Validation Models & Validators
# ---------------------------------------------------------------------------


def _ensure_finite(value: float, label: str = "value") -> float:
    if isinstance(value, bool) or not math.isfinite(float(value)):
        raise ValueError(f"{label} must be a finite number")
    return float(value)


def validate_country_code(code: str) -> str:
    """Validate an ISO2/ISO3 country code or safe country name (max 64 chars)."""
    if not isinstance(code, str):
        raise ValueError("Country code must be a string")
    cleaned = code.strip()
    if not cleaned or len(cleaned) > 64:
        raise ValueError("Country code must be between 1 and 64 characters")
    if "\x00" in cleaned or _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError("Country code contains invalid control characters")
    if not _SAFE_COUNTRY_RE.match(cleaned):
        raise ValueError("Country code contains disallowed characters")
    return cleaned


def validate_layer_name(name: str) -> str:
    """Validate a layer name against the strict server allowlist."""
    if not isinstance(name, str):
        raise ValueError("Layer name must be a string")
    cleaned = name.strip().lower()
    if cleaned not in ALLOWED_LAYER_NAMES:
        raise ValueError(f"Unsupported layer name: {name!r}")
    return cleaned


def validate_region(region: str) -> str:
    """Validate GeoCLIP region identifier ('india' or 'world')."""
    if not isinstance(region, str):
        raise ValueError("region must be a string")
    cleaned = region.strip().lower()
    if cleaned not in ("india", "world"):
        raise ValueError("region must be 'india' or 'world'")
    return cleaned


def validate_top_k(top_k: int) -> int:
    """Validate `top_k` prediction count in [1, 10]."""
    if isinstance(top_k, bool) or not isinstance(top_k, int):
        raise ValueError("top_k must be an integer")
    if top_k < 1 or top_k > 10:
        raise ValueError("top_k must be between 1 and 10")
    return top_k


def validate_optional_coords(
    true_lat: Optional[float],
    true_lon: Optional[float],
) -> Tuple[Optional[float], Optional[float]]:
    """Validate optional ground-truth coordinates as finite WGS84 lat/lon values."""
    out_lat: Optional[float] = None
    out_lon: Optional[float] = None
    if true_lat is not None:
        out_lat = _ensure_finite(true_lat, "true_lat")
        if not (-90.0 <= out_lat <= 90.0):
            raise ValueError("true_lat must be between -90 and 90")
    if true_lon is not None:
        out_lon = _ensure_finite(true_lon, "true_lon")
        if not (-180.0 <= out_lon <= 180.0):
            raise ValueError("true_lon must be between -180 and 180")
    return out_lat, out_lon


def validate_domain_or_ip(target: str) -> str:
    """Validate a recon target as a safe domain name or IPv4/IPv6 literal (1..253 chars)."""
    if not isinstance(target, str):
        raise ValueError("Target must be a string")
    cleaned = target.strip()
    if not cleaned or len(cleaned) > 253:
        raise ValueError("Target must be between 1 and 253 characters")
    if any(ch.isspace() for ch in cleaned) or _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError("Target must not contain whitespace or control characters")

    # Allow raw IPv4/IPv6 literals (SSRF blocking is enforced downstream by recon_utils)
    try:
        ipaddress.ip_address(cleaned)
        return cleaned
    except ValueError:
        pass

    if not _SAFE_DOMAIN_RE.match(cleaned):
        raise ValueError("Target must be a valid domain name or IP address")
    return cleaned


class AssistantRequest(BaseModel):
    """Strict request schema for `POST /api/assistant`."""

    model_config = ConfigDict(extra="forbid")

    query: str = Field(..., min_length=1, max_length=500)

    @field_validator("query", mode="before")
    @classmethod
    def _clean_query(cls, value: Any) -> str:
        if not isinstance(value, str):
            raise ValueError("query must be a string")
        if "\x00" in value:
            raise ValueError("query must not contain null bytes")
        if _CONTROL_CHAR_RE.search(value):
            raise ValueError("query contains invalid control characters")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("query must not be empty")
        if len(cleaned) > 500:
            raise ValueError("query must be at most 500 characters")
        return cleaned


class SweepQueryParams(BaseModel):
    """Strict query parameter schema for `GET /api/sweep`."""

    model_config = ConfigDict(extra="forbid")

    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    radius_km: float = Field(50.0, ge=1.0, le=2500.0)
    format: Literal["json", "geojson"] = "json"
    layers: Optional[str] = Field(None, max_length=512)

    @field_validator("lat", "lon", "radius_km")
    @classmethod
    def _finite_numbers(cls, value: float, info) -> float:
        return _ensure_finite(value, info.field_name)

    @field_validator("format", mode="before")
    @classmethod
    def _norm_format(cls, value: Any) -> str:
        if not isinstance(value, str):
            raise ValueError("format must be 'json' or 'geojson'")
        return value.strip().lower()

    @field_validator("layers")
    @classmethod
    def _check_layers(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if "\x00" in value or _CONTROL_CHAR_RE.search(value):
            raise ValueError("layers contains invalid control characters")
        tokens = [tok.strip().lower() for tok in value.split(",") if tok.strip()]
        if len(tokens) > 20:
            raise ValueError("At most 20 layers may be specified per sweep")
        for tok in tokens:
            if not _SAFE_SWEEP_LAYER_RE.match(tok):
                raise ValueError(f"Invalid layer identifier: {tok!r}")
        return ",".join(tokens) if tokens else None

    @property
    def layer_list(self) -> Optional[List[str]]:
        if not self.layers:
            return None
        return [tok for tok in self.layers.split(",") if tok]


class PointIntelParams(BaseModel):
    """Strict query parameter schema for `GET /api/point-intel`."""

    model_config = ConfigDict(extra="forbid")

    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)

    @field_validator("lat", "lon")
    @classmethod
    def _finite_coords(cls, value: float, info) -> float:
        return _ensure_finite(value, info.field_name)


class VerifyImageryParams(BaseModel):
    """Strict query parameter schema for `GET /api/verify-imagery`."""

    model_config = ConfigDict(extra="forbid")

    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    radius_m: float = Field(250.0, ge=50.0, le=2000.0)

    @field_validator("lat", "lon", "radius_m")
    @classmethod
    def _finite_vals(cls, value: float, info) -> float:
        return _ensure_finite(value, info.field_name)


class ScansLimitParams(BaseModel):
    """Strict query parameter schema for `GET /api/scans`."""

    model_config = ConfigDict(extra="forbid")

    limit: int = Field(50, ge=1, le=200)


# ---------------------------------------------------------------------------
# 8. Concurrency & Timeout Limiter
# ---------------------------------------------------------------------------


class ConcurrencyGuard:
    """Bounded async concurrency semaphore + execution timeout wrapper.

    Raises HTTP 503 when saturated (queue timeout exceeded) and HTTP 504 when
    execution exceeds the configured timeout.
    """

    def __init__(
        self,
        max_concurrent: int = 4,
        execution_timeout_s: float = 60.0,
        queue_timeout_s: float = 1.0,
    ) -> None:
        self._max_concurrent = max(1, int(max_concurrent))
        self._execution_timeout_s = max(0.01, float(execution_timeout_s))
        self._queue_timeout_s = max(0.0, float(queue_timeout_s))
        self._semaphores: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
            weakref.WeakKeyDictionary()
        )
        self._active = 0
        self._lock = threading.Lock()

    @property
    def max_concurrent(self) -> int:
        return self._max_concurrent

    @property
    def execution_timeout_s(self) -> float:
        return self._execution_timeout_s

    @property
    def queue_timeout_s(self) -> float:
        return self._queue_timeout_s

    @property
    def active_count(self) -> int:
        with self._lock:
            return self._active

    def _get_semaphore(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        sem = self._semaphores.get(loop)
        if sem is None:
            sem = asyncio.Semaphore(self._max_concurrent)
            self._semaphores[loop] = sem
        return sem

    async def run_bounded(
        self,
        target: Union[Awaitable[Any], Callable[..., Any]],
        *args: Any,
        timeout_s: Optional[float] = None,
        queue_timeout_s: Optional[float] = None,
        **kwargs: Any,
    ) -> Any:
        """Execute an awaitable or callable under concurrency and timeout bounds.

        - If `target` is a coroutine/awaitable, it is awaited directly.
        - If `target` is an async callable, it is invoked after acquiring a slot.
        - If `target` is a sync callable, it runs via `asyncio.to_thread`.
        """
        exec_timeout = self._execution_timeout_s if timeout_s is None else max(0.01, float(timeout_s))
        q_timeout = self._queue_timeout_s if queue_timeout_s is None else max(0.0, float(queue_timeout_s))
        sem = self._get_semaphore()

        try:
            await asyncio.wait_for(sem.acquire(), timeout=q_timeout)
        except asyncio.TimeoutError as exc:
            if inspect.iscoroutine(target):
                target.close()
            raise HTTPException(
                status_code=503,
                detail="Server busy; maximum concurrent requests reached. Retry shortly.",
                headers={"Retry-After": "5"},
            ) from exc

        with self._lock:
            self._active += 1
        try:
            if inspect.isawaitable(target):
                awaitable = target
            elif inspect.iscoroutinefunction(target):
                awaitable = target(*args, **kwargs)
            elif callable(target):
                awaitable = asyncio.to_thread(target, *args, **kwargs)
            else:
                raise TypeError("target must be an awaitable or callable")

            return await asyncio.wait_for(awaitable, timeout=exec_timeout)
        except asyncio.TimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail="Request timed out during processing",
            ) from exc
        finally:
            with self._lock:
                self._active = max(0, self._active - 1)
            sem.release()


# ---------------------------------------------------------------------------
# 9. Error Sanitization, X-Request-ID & Security Response Headers
# ---------------------------------------------------------------------------


def sanitize_error_detail(
    exc: Union[BaseException, str],
    fallback: str = "An internal processing error occurred",
) -> str:
    """Return a safe client-facing error message without paths, tracebacks, or versions."""
    raw = str(exc) if exc is not None else ""
    cleaned = " ".join(raw.split())
    if not cleaned:
        return fallback
    for pattern in _SENSITIVE_DETAIL_PATTERNS:
        if pattern.search(cleaned):
            return fallback
    if len(cleaned) > 160:
        return fallback
    return cleaned


class SecurityHeadersMiddleware:
    """Pure ASGI middleware attaching `X-Request-ID` and hardened security headers.

    - `/api/*` JSON routes receive `X-Frame-Options: DENY`.
    - Non-`/api/*` HTML/static routes receive `X-Frame-Options: SAMEORIGIN` so the
      same-origin landing page iframe (`./home/index.html` and `../?dashboard=1`)
      keeps working, paired with CSP `frame-ancestors 'self'`.
    - `Strict-Transport-Security` is emitted ONLY when `ENV=production` so local
      HTTP development is never broken.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = uuid.uuid4().hex
        scope.setdefault("state", {})["request_id"] = request_id

        raw_path = (scope.get("path") or "").rstrip("/").lower()
        is_api = raw_path == "/api" or raw_path.startswith("/api/")
        frame_options = b"DENY" if is_api else b"SAMEORIGIN"

        extra_headers: List[Tuple[bytes, bytes]] = [
            (b"x-request-id", request_id.encode("ascii")),
            (b"x-content-type-options", b"nosniff"),
            (b"x-frame-options", frame_options),
            (b"referrer-policy", b"no-referrer"),
            (b"permissions-policy", PERMISSIONS_POLICY.encode("ascii")),
            (b"content-security-policy", HTTP_CONTENT_SECURITY_POLICY.encode("ascii")),
        ]
        if os.getenv("ENV", "").strip().lower() == "production":
            extra_headers.append((b"strict-transport-security", HSTS_HEADER.encode("ascii")))

        extra_keys = {k for k, _ in extra_headers}

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                existing = [
                    (k, v)
                    for k, v in (message.get("headers") or ())
                    if k.lower() not in extra_keys
                ]
                existing.extend(extra_headers)
                message = {**message, "headers": existing}
            await send(message)

        await self.app(scope, receive, send_wrapper)


def install_error_handlers(app: FastAPI) -> None:
    """Install `SecurityHeadersMiddleware` and sanitized unhandled-500 JSON handler."""
    if not getattr(app.state, "_geodetector_sec_headers_installed", False):
        app.add_middleware(SecurityHeadersMiddleware)
        app.state._geodetector_sec_headers_installed = True

    async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None) or uuid.uuid4().hex
        logger.exception(
            "Unhandled exception [request_id=%s path=%s]",
            request_id,
            request.url.path,
            exc_info=exc,
        )
        headers = dict(SECURITY_HEADERS)
        headers["X-Request-ID"] = request_id
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error", "request_id": request_id},
            headers=headers,
        )

    app.add_exception_handler(Exception, _unhandled_exception_handler)


# ---------------------------------------------------------------------------
# 11-13, 16-17. SSRF Guards, Image Magic-Byte Validation & Bounded Fetching
# ---------------------------------------------------------------------------


def is_forbidden_ip(
    ip_obj: Union[ipaddress.IPv4Address, ipaddress.IPv6Address, str],
) -> bool:
    """Return True if an IP is private, loopback, link-local, metadata, CGNAT, or mapped-forbidden.

    Unwraps IPv6-mapped IPv4 (`::ffff:127.0.0.1`), 6to4, Teredo, and NAT64 prefixes
    before evaluating the embedded IPv4 address.
    """
    if isinstance(ip_obj, str):
        cleaned = ip_obj.strip().strip("[]").split("%", 1)[0]
        try:
            addr = ipaddress.ip_address(cleaned)
        except ValueError:
            return True
    else:
        addr = ip_obj

    if addr in _METADATA_IPS:
        return True

    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None and is_forbidden_ip(addr.ipv4_mapped):
            return True
        if addr.sixtofour is not None and is_forbidden_ip(addr.sixtofour):
            return True
        if addr.teredo is not None:
            server_ip, client_ip = addr.teredo
            if is_forbidden_ip(server_ip) or is_forbidden_ip(client_ip):
                return True
        if addr in _NAT64_WELL_KNOWN:
            embedded_v4 = ipaddress.IPv4Address(int(addr) & 0xFFFFFFFF)
            if is_forbidden_ip(embedded_v4):
                return True

    if isinstance(addr, ipaddress.IPv4Address) and addr in _CGNAT_NETWORK:
        return True

    return bool(
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def _is_blocked_hostname(host: str) -> bool:
    norm = host.strip().lower().rstrip(".")
    if not norm:
        return True
    if norm in BLOCKED_EXACT_HOSTS:
        return True
    return norm.endswith(BLOCKED_HOST_SUFFIXES)


def detect_image_type(data: bytes) -> Optional[str]:
    """Detect supported raster image type (`jpeg`, `png`, `webp`) via magic bytes."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        return None
    head = bytes(data[:16])
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def _normalize_content_type(content_type: str) -> str:
    return content_type.split(";", 1)[0].strip().lower()


def validate_image_bytes(
    data: bytes,
    content_type: Optional[str] = None,
) -> str:
    """Verify bytes match JPEG/PNG/WEBP magic bytes and (if given) a matching MIME header."""
    detected = detect_image_type(data)
    if detected is None:
        raise ValueError(
            "Unsupported or invalid image format (only JPEG, PNG, and WEBP are allowed)"
        )
    if content_type is not None and content_type.strip():
        mime = _normalize_content_type(content_type)
        expected = _ALLOWED_IMAGE_MIMES.get(mime)
        if expected is None:
            raise ValueError(f"Disallowed image Content-Type: {mime!r}")
        if expected != detected:
            raise ValueError(
                f"Image Content-Type ({mime}) does not match detected format ({detected})"
            )
    return detected


def validate_public_url(
    raw_url: str,
    *,
    allowed_schemes: Tuple[str, ...] = ("http", "https"),
    max_redirects: int = 5,
) -> Tuple[str, List[str]]:
    """Validate URL scheme, credentials, hostname blocklist, and all DNS-resolved IPs.

    Raises `ValueError` on any violation. Returns `(cleaned_url, validated_ips)`.
    """
    if max_redirects < 0:
        raise ValueError("max_redirects must be non-negative")
    if not isinstance(raw_url, str):
        raise ValueError("URL must be a string")

    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("URL must not be empty")
    if any(ch.isspace() for ch in cleaned) or _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError("URL must not contain whitespace or control characters")

    parsed = urllib.parse.urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    allowed = {s.lower() for s in allowed_schemes}
    if scheme not in allowed:
        schemes_label = ", ".join(sorted(allowed))
        raise ValueError(f"Only {schemes_label} URL schemes are allowed")

    if parsed.username is not None or parsed.password is not None or "@" in (parsed.netloc or ""):
        raise ValueError("Embedded credentials in URLs are not allowed")

    host = parsed.hostname
    if not host:
        raise ValueError("Invalid URL host")

    host_norm = host.strip().lower().rstrip(".")
    if _is_blocked_hostname(host_norm):
        raise ValueError("Target host is blocked by egress policy")

    # Direct IP literal check (handles IPv4, IPv6, and IPv6-mapped IPv4)
    try:
        literal_ip = ipaddress.ip_address(host_norm.split("%", 1)[0])
    except ValueError:
        literal_ip = None

    if literal_ip is not None:
        if is_forbidden_ip(literal_ip):
            raise ValueError(
                "URLs pointing to private, loopback, link-local, or metadata IP addresses are blocked"
            )
        return cleaned, [str(literal_ip)]

    port = parsed.port or (443 if scheme == "https" else 80)
    try:
        addr_infos = socket.getaddrinfo(host_norm, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("Could not resolve URL host") from exc

    validated_ips: List[str] = []
    for info in addr_infos:
        raw_ip = str(info[4][0]).split("%", 1)[0]
        try:
            ip_obj = ipaddress.ip_address(raw_ip)
        except ValueError as exc:
            raise ValueError("Host resolved to an invalid IP address") from exc
        if is_forbidden_ip(ip_obj):
            raise ValueError(
                "URLs pointing to private, loopback, link-local, or metadata IP addresses are blocked"
            )
        ip_str = str(ip_obj)
        if ip_str not in validated_ips:
            validated_ips.append(ip_str)

    if not validated_ips:
        raise ValueError("Could not resolve URL host")

    return cleaned, validated_ips


def _check_content_length_cap(headers: httpx.Headers, max_bytes: int) -> None:
    raw_len = headers.get("content-length")
    if raw_len is None:
        return
    try:
        length = int(raw_len.strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid remote Content-Length header") from exc
    if length < 0:
        raise HTTPException(status_code=400, detail="Invalid remote Content-Length header")
    if length > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Remote image exceeds {max_bytes} byte limit",
        )


def read_bounded_response_bytes(resp: httpx.Response, max_bytes: int) -> bytes:
    """Synchronously read up to `max_bytes` from an `httpx.Response`, aborting with HTTP 413."""
    _check_content_length_cap(resp.headers, max_bytes)
    buf = bytearray()
    for chunk in resp.iter_bytes():
        if not chunk:
            continue
        if len(buf) + len(chunk) > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Remote image exceeds {max_bytes} byte limit",
            )
        buf.extend(chunk)
    return bytes(buf)


async def aread_bounded_response_bytes(resp: httpx.Response, max_bytes: int) -> bytes:
    """Asynchronously stream up to `max_bytes` from an `httpx.Response`, aborting with HTTP 413."""
    _check_content_length_cap(resp.headers, max_bytes)
    buf = bytearray()
    async for chunk in resp.aiter_bytes():
        if not chunk:
            continue
        if len(buf) + len(chunk) > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Remote image exceeds {max_bytes} byte limit",
            )
        buf.extend(chunk)
    return bytes(buf)


async def fetch_image_bytes_safe(
    raw_url: str,
    *,
    max_bytes: int = 10 * 1024 * 1024,
    max_redirects: int = 5,
    timeout_s: float = 10.0,
    allowed_schemes: Tuple[str, ...] = ("http", "https"),
    proxy: Optional[str] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Tuple[bytes, str, str]:
    """Fetch a remote image safely with per-hop SSRF checks, streaming cap, and magic-byte validation.

    Returns `(image_bytes, detected_format, final_url)`.
    Raises `HTTPException(400)` for blocked/invalid URLs, redirects, or non-image content,
    and `HTTPException(413)` if `Content-Length` or streamed bytes exceed `max_bytes`.
    """
    try:
        current_url, _ips = validate_public_url(
            raw_url,
            allowed_schemes=allowed_schemes,
            max_redirects=max_redirects,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if transport is not None and proxy is None:
        effective_proxy: Optional[str] = None
    else:
        effective_proxy = (
            proxy if proxy is not None else (os.getenv("OUTBOUND_PROXY_URL", "").strip() or None)
        )

    client_kwargs: Dict[str, Any] = {
        "follow_redirects": False,
        "timeout": timeout_s,
        "headers": {"User-Agent": "LocationDetectorHUD/2.0"},
    }
    if effective_proxy is not None:
        client_kwargs["proxy"] = effective_proxy
    if transport is not None:
        client_kwargs["transport"] = transport

    async with httpx.AsyncClient(**client_kwargs) as client:
        for hop in range(max_redirects + 1):
            try:
                async with client.stream("GET", current_url) as resp:
                    if resp.status_code in _REDIRECT_STATUS_CODES:
                        if hop >= max_redirects:
                            raise HTTPException(
                                status_code=400,
                                detail=f"Too many redirects (maximum {max_redirects})",
                            )
                        location = resp.headers.get("location", "").strip()
                        if not location:
                            raise HTTPException(
                                status_code=400,
                                detail="Redirect response missing Location header",
                            )
                        next_url = urllib.parse.urljoin(current_url, location)
                        try:
                            current_url, _next_ips = validate_public_url(
                                next_url,
                                allowed_schemes=allowed_schemes,
                                max_redirects=max_redirects,
                            )
                        except ValueError as exc:
                            raise HTTPException(status_code=400, detail=str(exc)) from exc
                        continue

                    if not (200 <= resp.status_code < 300):
                        raise HTTPException(
                            status_code=400,
                            detail=f"Remote image request failed (HTTP {resp.status_code})",
                        )

                    raw_ct = resp.headers.get("content-type", "").strip()
                    if raw_ct:
                        mime = _normalize_content_type(raw_ct)
                        if mime not in _ALLOWED_IMAGE_MIMES:
                            raise HTTPException(
                                status_code=400,
                                detail=f"Disallowed remote Content-Type: {mime!r}",
                            )

                    content = await aread_bounded_response_bytes(resp, max_bytes)
                    if not content:
                        raise HTTPException(
                            status_code=400,
                            detail="Downloaded image is empty",
                        )
                    try:
                        detected = validate_image_bytes(content, content_type=raw_ct or None)
                    except ValueError as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc

                    return content, detected, current_url
            except HTTPException:
                raise
            except httpx.HTTPError as exc:
                raise HTTPException(
                    status_code=400,
                    detail="Failed to fetch remote image",
                ) from exc

    raise HTTPException(status_code=400, detail="Too many redirects")


__all__ = [
    "ALLOWED_CORS_HEADERS",
    "ALLOWED_CORS_METHODS",
    "ALLOWED_LAYER_NAMES",
    "BLOCKED_EXACT_HOSTS",
    "BLOCKED_HOST_SUFFIXES",
    "DEFAULT_ALLOWED_HOSTS",
    "DEFAULT_API_BODY_LIMIT",
    "DEFAULT_BODY_LIMITS",
    "DEFAULT_RATE_PROFILES",
    "DEV_EXTRA_ORIGINS",
    "HSTS_HEADER",
    "HTTP_CONTENT_SECURITY_POLICY",
    "PERMISSIONS_POLICY",
    "PROD_DEFAULT_ORIGINS",
    "SECURITY_HEADERS",
    "AssistantRequest",
    "AuthPrincipal",
    "BodySizeLimitMiddleware",
    "ConcurrencyGuard",
    "PointIntelParams",
    "RateLimiter",
    "ScansLimitParams",
    "SecurityConfig",
    "SecurityHeadersMiddleware",
    "SweepQueryParams",
    "VerifyImageryParams",
    "aread_bounded_response_bytes",
    "authenticate_request",
    "create_hs256_jwt",
    "detect_image_type",
    "fetch_image_bytes_safe",
    "get_client_ip",
    "install_error_handlers",
    "is_forbidden_ip",
    "load_security_config",
    "read_bounded_response_bytes",
    "require_role",
    "sanitize_error_detail",
    "validate_country_code",
    "validate_domain_or_ip",
    "validate_image_bytes",
    "validate_layer_name",
    "validate_optional_coords",
    "validate_public_url",
    "validate_region",
    "validate_top_k",
    "verify_hs256_jwt",
]
