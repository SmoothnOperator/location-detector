"""Structured JSON security audit logger and Cloudflare Turnstile bot verifier.

Items 48 & 49:
- Item 48: Recursive secret redaction, string truncation, single-line JSON
  structured audit events emitted via `logging.getLogger("geodetector.audit")`,
  with optional rotating JSONL file output (`AUDIT_LOG_FILE`, 5 MB x 3 backups).
- Item 49: Optional Cloudflare Turnstile verification (`TURNSTILE_SECRET_KEY`),
  bounded 16 KB response reading, `OUTBOUND_PROXY_URL` support, and fail-closed
  error handling (`HTTPException(503)` unless `TURNSTILE_FAIL_OPEN=1`).
"""

from __future__ import annotations

import json
import logging
import os
import threading
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

import httpx
from fastapi import HTTPException

# ---------------------------------------------------------------------------
# Item 48: Structured JSON Security Audit Logger
# ---------------------------------------------------------------------------

AUDIT_LOGGER_NAME = "geodetector.audit"
MAX_AUDIT_STR_LEN = 300
AUDIT_LOG_MAX_BYTES = 5 * 1024 * 1024  # 5 MB
AUDIT_LOG_BACKUP_COUNT = 3

REDACT_KEYS = frozenset(
    {
        "authorization",
        "api_key",
        "apikey",
        "x-api-key",
        "token",
        "secret",
        "password",
        "jwt",
        "cookie",
        "set-cookie",
        "turnstile_token",
        "db_encryption_key",
    }
)

audit_logger = logging.getLogger(AUDIT_LOGGER_NAME)
_FILE_HANDLER_LOCK = threading.Lock()
_ACTIVE_FILE_HANDLER: Optional[RotatingFileHandler] = None
_ACTIVE_FILE_PATH: Optional[str] = None


def _truncate_str(value: str, max_len: int = MAX_AUDIT_STR_LEN) -> str:
    if len(value) <= max_len:
        return value
    if max_len <= 3:
        return value[:max_len]
    return f"{value[: max_len - 3]}..."


def _redact_value(value: Any, *, max_str_len: int = MAX_AUDIT_STR_LEN) -> Any:
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return _truncate_str(value, max_len=max_str_len)
    if isinstance(value, Mapping):
        out: Dict[str, Any] = {}
        for raw_key, raw_val in value.items():
            key_str = str(raw_key)
            if key_str.strip().lower() in REDACT_KEYS:
                out[key_str] = "[REDACTED]"
            else:
                out[key_str] = _redact_value(raw_val, max_str_len=max_str_len)
        return out
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_redact_value(item, max_str_len=max_str_len) for item in value]
    return _truncate_str(str(value), max_len=max_str_len)


def redact_audit_dict(data: Mapping[str, Any]) -> Dict[str, Any]:
    """Recursively mask sensitive keys and truncate overly long strings (>300 chars)."""
    if not isinstance(data, Mapping):
        return {}
    redacted = _redact_value(data, max_str_len=MAX_AUDIT_STR_LEN)
    return redacted if isinstance(redacted, dict) else {}


def _sync_audit_file_handler() -> None:
    """Attach/rotate or detach the JSONL `RotatingFileHandler` based on `AUDIT_LOG_FILE`."""
    global _ACTIVE_FILE_HANDLER, _ACTIVE_FILE_PATH

    raw_path = os.getenv("AUDIT_LOG_FILE", "").strip()
    target_path = str(Path(raw_path).expanduser().resolve()) if raw_path else None

    with _FILE_HANDLER_LOCK:
        if target_path == _ACTIVE_FILE_PATH:
            return

        if _ACTIVE_FILE_HANDLER is not None:
            audit_logger.removeHandler(_ACTIVE_FILE_HANDLER)
            try:
                _ACTIVE_FILE_HANDLER.close()
            except Exception:
                pass
            _ACTIVE_FILE_HANDLER = None
            _ACTIVE_FILE_PATH = None

        if target_path is not None:
            parent = Path(target_path).parent
            parent.mkdir(parents=True, exist_ok=True)
            handler = RotatingFileHandler(
                target_path,
                maxBytes=AUDIT_LOG_MAX_BYTES,
                backupCount=AUDIT_LOG_BACKUP_COUNT,
                encoding="utf-8",
            )
            handler.setFormatter(logging.Formatter("%(message)s"))
            audit_logger.addHandler(handler)
            if audit_logger.level == logging.NOTSET or audit_logger.level > logging.INFO:
                audit_logger.setLevel(logging.INFO)
            _ACTIVE_FILE_HANDLER = handler
            _ACTIVE_FILE_PATH = target_path


def log_security_event(
    event_type: str,
    *,
    request_id: Optional[str] = None,
    client_ip: Optional[str] = None,
    endpoint: Optional[str] = None,
    method: Optional[str] = None,
    status_code: Optional[int] = None,
    outcome: str = "blocked",
    reason: Optional[str] = None,
    details: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Build, redact, and emit a single-line structured JSON security audit event."""
    _sync_audit_file_handler()

    safe_reason = _truncate_str(reason) if isinstance(reason, str) else reason
    record: Dict[str, Any] = {
        "ts": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "event": str(event_type),
        "outcome": str(outcome),
        "request_id": request_id,
        "client_ip": client_ip,
        "endpoint": endpoint,
        "method": method,
        "status_code": status_code,
        "reason": safe_reason,
        "details": redact_audit_dict(details) if details else {},
    }

    line = json.dumps(record, separators=(",", ":"), default=str)
    is_info = str(outcome).strip().lower() in {"ok", "allowed", "success", "info"} and (
        status_code is None or status_code < 400
    )
    level = logging.INFO if is_info else logging.WARNING
    audit_logger.log(level, line)
    return record


# ---------------------------------------------------------------------------
# Item 49: Cloudflare Turnstile / Bot Protection Verifier
# ---------------------------------------------------------------------------

TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
TURNSTILE_MAX_RESPONSE_BYTES = 16 * 1024  # 16 KB


def _turnstile_fail_open() -> bool:
    return os.getenv("TURNSTILE_FAIL_OPEN", "").strip().lower() in {"1", "true", "yes"}


def get_bot_protection_status() -> Dict[str, Any]:
    """Return bot-protection configuration status without exposing any secret."""
    enabled = bool(os.getenv("TURNSTILE_SECRET_KEY", "").strip())
    return {
        "turnstile_enabled": enabled,
        "provider": "cloudflare-turnstile" if enabled else "none",
    }


async def _read_bounded_bytes(resp: httpx.Response, max_bytes: int) -> bytes:
    """Read at most `max_bytes` from an async streaming httpx response."""
    raw_len = resp.headers.get("content-length")
    if raw_len is not None:
        try:
            if int(raw_len.strip()) > max_bytes:
                raise ValueError("Turnstile response exceeded size limit")
        except ValueError as exc:
            raise ValueError("Turnstile response exceeded or invalid Content-Length") from exc

    buf = bytearray()
    async for chunk in resp.aiter_bytes():
        if not chunk:
            continue
        if len(buf) + len(chunk) > max_bytes:
            raise ValueError("Turnstile response exceeded size limit")
        buf.extend(chunk)
    return bytes(buf)


async def verify_turnstile_token(
    token: Optional[str],
    client_ip: Optional[str] = None,
    *,
    secret: Optional[str] = None,
    timeout_s: float = 5.0,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> bool:
    """Verify a Cloudflare Turnstile response token.

    - When no secret is configured (neither `secret` arg nor `TURNSTILE_SECRET_KEY`
      env var), verification is disabled and returns `True`.
    - When configured and `token` is missing/empty -> raises `HTTPException(403)`.
    - Calls `https://challenges.cloudflare.com/turnstile/v0/siteverify` with a 16 KB
      response cap and optional `OUTBOUND_PROXY_URL` (ignored if `transport` is injected).
    - Fail-closed on network/upstream error (`HTTPException(503)` unless
      `TURNSTILE_FAIL_OPEN=1`).
    """
    effective_secret = (
        os.getenv("TURNSTILE_SECRET_KEY", "") if secret is None else secret
    ).strip()
    if not effective_secret:
        return True

    cleaned_token = (token or "").strip()
    if not cleaned_token:
        raise HTTPException(status_code=403, detail="Bot verification required")

    form_data: Dict[str, str] = {
        "secret": effective_secret,
        "response": cleaned_token,
    }
    if client_ip and client_ip != "unknown":
        form_data["remoteip"] = client_ip

    client_kwargs: Dict[str, Any] = {
        "timeout": timeout_s,
        "follow_redirects": False,
    }
    if transport is not None:
        client_kwargs["transport"] = transport
    else:
        proxy_url = os.getenv("OUTBOUND_PROXY_URL", "").strip()
        if proxy_url:
            client_kwargs["proxy"] = proxy_url

    try:
        async with httpx.AsyncClient(**client_kwargs) as client:
            async with client.stream("POST", TURNSTILE_VERIFY_URL, data=form_data) as resp:
                if not (200 <= resp.status_code < 300):
                    raise ValueError(f"Unexpected Turnstile HTTP status: {resp.status_code}")
                body = await _read_bounded_bytes(resp, TURNSTILE_MAX_RESPONSE_BYTES)
        data = json.loads(body.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Invalid Turnstile JSON payload")
    except (httpx.HTTPError, ValueError, UnicodeDecodeError, RuntimeError) as exc:
        if _turnstile_fail_open():
            log_security_event(
                "bot_check_fail_open",
                client_ip=client_ip,
                endpoint=TURNSTILE_VERIFY_URL,
                outcome="allowed",
                reason=f"Turnstile unreachable ({type(exc).__name__}); fail-open enabled",
            )
            return True
        raise HTTPException(
            status_code=503,
            detail="Bot verification service unavailable",
        ) from exc

    if data.get("success") is True:
        return True
    raise HTTPException(status_code=403, detail="Bot verification failed")


__all__ = [
    "AUDIT_LOG_BACKUP_COUNT",
    "AUDIT_LOG_MAX_BYTES",
    "AUDIT_LOGGER_NAME",
    "MAX_AUDIT_STR_LEN",
    "REDACT_KEYS",
    "TURNSTILE_MAX_RESPONSE_BYTES",
    "TURNSTILE_VERIFY_URL",
    "audit_logger",
    "get_bot_protection_status",
    "log_security_event",
    "redact_audit_dict",
    "verify_turnstile_token",
]
