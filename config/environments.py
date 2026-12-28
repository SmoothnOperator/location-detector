"""Environment isolation profiles and secret-posture checks for GeoDetector.

Centralizes safe defaults across ``development``, ``staging``, and ``production``
so database paths, CORS allowlists, auth enforcement, OpenAPI docs, HSTS, and
retention windows stay isolated by environment.

``validate_secrets_posture()`` inspects configured environment variables for
weak, placeholder, or undersized values and returns non-sensitive warnings
without ever echoing secret contents.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Dict, List, Mapping, Optional, Tuple

CHECKED_SECRET_VARS: Tuple[str, ...] = (
    "JWT_SECRET",
    "DB_ENCRYPTION_KEY",
    "API_KEYS",
    "ADMIN_API_KEYS",
    "AISSTREAM_API_KEY",
    "VLM_API_KEY",
    "MAPILLARY_TOKEN",
    "WINDY_API_KEY",
    "IPINFO_TOKEN",
)

_WEAK_SUBSTRINGS: Tuple[str, ...] = (
    "changeme",
    "change-me",
    "change_me",
    "example",
    "placeholder",
    "replace_with",
    "replace-with",
    "replace_me",
    "replace-me",
    "your_key",
    "your-key",
    "your_token",
    "your-token",
    "your_secret",
    "your-secret",
    "dummy",
    "todo",
    "test-key",
    "test_key",
    "secret123",
    "password",
)

_ANGLE_PLACEHOLDER_RE = re.compile(r"<[^<>]{1,64}>")
_TRUTHY_VALUES = frozenset({"1", "true", "yes", "on"})

_ENV_ALIASES: Dict[str, str] = {
    "dev": "development",
    "development": "development",
    "local": "development",
    "stage": "staging",
    "staging": "staging",
    "prod": "production",
    "production": "production",
}


@dataclass(frozen=True)
class EnvironmentProfile:
    """Immutable security and storage defaults for a deployment environment."""

    name: str
    db_filename: str
    cors_origins: Tuple[str, ...]
    allowed_hosts: Tuple[str, ...]
    auth_required: bool
    docs_enabled: bool
    hsts_enabled: bool
    db_encryption_required: bool
    scans_retention_days: int
    snapshots_retention_hours: int
    cctv_retention_days: int
    scrub_exif_default: bool


_PROFILES: Dict[str, EnvironmentProfile] = {
    "development": EnvironmentProfile(
        name="development",
        db_filename="data/geodetector.db",
        cors_origins=(
            "https://smoothnoperator.github.io",
            "http://127.0.0.1:8000",
            "http://localhost:8000",
            "http://127.0.0.1:5173",
            "http://localhost:5173",
        ),
        allowed_hosts=("127.0.0.1", "localhost", "testserver"),
        auth_required=False,
        docs_enabled=True,
        hsts_enabled=False,
        db_encryption_required=False,
        scans_retention_days=30,
        snapshots_retention_hours=24,
        cctv_retention_days=14,
        scrub_exif_default=True,
    ),
    "staging": EnvironmentProfile(
        name="staging",
        db_filename="data/geodetector.staging.db",
        cors_origins=("https://smoothnoperator.github.io",),
        allowed_hosts=("location-detector-api-staging.onrender.com", "127.0.0.1", "localhost"),
        auth_required=True,
        docs_enabled=True,
        hsts_enabled=True,
        db_encryption_required=False,
        scans_retention_days=14,
        snapshots_retention_hours=12,
        cctv_retention_days=7,
        scrub_exif_default=True,
    ),
    "production": EnvironmentProfile(
        name="production",
        db_filename="data/geodetector.prod.db",
        cors_origins=(
            "https://smoothnoperator.github.io",
            "http://127.0.0.1:8000",
        ),
        allowed_hosts=("location-detector-api.onrender.com", "127.0.0.1", "localhost"),
        auth_required=True,
        docs_enabled=False,
        hsts_enabled=True,
        db_encryption_required=True,
        scans_retention_days=30,
        snapshots_retention_hours=24,
        cctv_retention_days=14,
        scrub_exif_default=True,
    ),
}


def _normalize_env(env: Optional[str], environ: Mapping[str, str]) -> str:
    raw = env if env is not None else environ.get("ENV", "development")
    cleaned = str(raw).strip().lower()
    return _ENV_ALIASES.get(cleaned, "development")


def _looks_weak_or_placeholder(value: str) -> bool:
    lowered = value.strip().lower()
    if not lowered:
        return False
    if _ANGLE_PLACEHOLDER_RE.search(value):
        return True
    return any(marker in lowered for marker in _WEAK_SUBSTRINGS)


def _is_truthy(raw: str) -> bool:
    return raw.strip().lower() in _TRUTHY_VALUES


def get_environment_profile(env: Optional[str] = None) -> EnvironmentProfile:
    """Return the immutable :class:`EnvironmentProfile` for ``env`` (or ``$ENV``)."""
    return _PROFILES[_normalize_env(env, os.environ)]


def validate_secrets_posture(
    env: Optional[str] = None,
    environ: Optional[Mapping[str, str]] = None,
) -> Dict[str, object]:
    """Audit environment secrets posture without ever returning secret values.

    Parameters
    ----------
    env:
        Explicit environment name (``development``, ``staging``, ``production``).
        Defaults to ``environ.get("ENV", "development")``.
    environ:
        Optional mapping to inspect instead of ``os.environ`` (useful for tests).

    Returns
    -------
    dict
        Summary containing ``env``, ``ok`` (bool), ``warnings`` (list[str]),
        ``checked_vars`` (list[str]), and ``configured_vars`` (list[str]).
        No secret value or substring is ever included in the output.
    """
    source: Mapping[str, str] = os.environ if environ is None else environ
    profile = _PROFILES[_normalize_env(env, source)]
    warnings: List[str] = []
    configured_vars: List[str] = []

    jwt_secret = source.get("JWT_SECRET", "").strip()
    if jwt_secret:
        configured_vars.append("JWT_SECRET")
        if _looks_weak_or_placeholder(jwt_secret):
            warnings.append("JWT_SECRET appears to use a weak or placeholder value.")
        if len(jwt_secret) < 32:
            warnings.append("JWT_SECRET is shorter than the recommended minimum of 32 characters.")

    db_key = source.get("DB_ENCRYPTION_KEY", "").strip()
    if db_key:
        configured_vars.append("DB_ENCRYPTION_KEY")
        if _looks_weak_or_placeholder(db_key):
            warnings.append("DB_ENCRYPTION_KEY appears to use a weak or placeholder value.")
        if len(db_key) < 16:
            warnings.append("DB_ENCRYPTION_KEY is shorter than the recommended minimum of 16 characters.")

    for list_var in ("API_KEYS", "ADMIN_API_KEYS"):
        raw_list = source.get(list_var, "").strip()
        if not raw_list:
            continue
        entries = [item.strip() for item in raw_list.split(",") if item.strip()]
        if not entries:
            continue
        configured_vars.append(list_var)
        if any(_looks_weak_or_placeholder(item) for item in entries):
            warnings.append(f"{list_var} contains a weak or placeholder key entry.")
        if any(len(item) < 16 for item in entries):
            warnings.append(f"{list_var} contains a key shorter than 16 characters.")

    for api_var in (
        "AISSTREAM_API_KEY",
        "VLM_API_KEY",
        "MAPILLARY_TOKEN",
        "WINDY_API_KEY",
        "IPINFO_TOKEN",
    ):
        val = source.get(api_var, "").strip()
        if not val:
            continue
        configured_vars.append(api_var)
        if _looks_weak_or_placeholder(val):
            warnings.append(f"{api_var} appears to use a weak or placeholder value.")

    if profile.name == "production":
        if not _is_truthy(source.get("AUTH_REQUIRED", "")):
            warnings.append("AUTH_REQUIRED must be enabled (1) in production.")
        if not (configured_vars and any(v in configured_vars for v in ("API_KEYS", "ADMIN_API_KEYS", "JWT_SECRET"))):
            warnings.append(
                "No authentication credentials (API_KEYS, ADMIN_API_KEYS, or JWT_SECRET) are configured for production."
            )
        if not db_key:
            warnings.append("DB_ENCRYPTION_KEY is not configured for production.")
        if not _is_truthy(source.get("DB_ENCRYPTION_REQUIRED", "")):
            warnings.append("DB_ENCRYPTION_REQUIRED is recommended to be enabled (1) in production.")

    return {
        "env": profile.name,
        "ok": len(warnings) == 0,
        "warnings": warnings,
        "checked_vars": list(CHECKED_SECRET_VARS),
        "configured_vars": configured_vars,
    }
