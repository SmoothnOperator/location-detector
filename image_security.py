"""Image upload security, sanitization, malware scanning, sandboxed temp files, and spam deduplication.

Covers Section C defenses:
- Item 18: Decompression-bomb / pixel-count protection (`enforce_pixel_limits`)
- Item 19: Pillow re-encode sanitization stripping trailing bytes/polyglots/metadata (`sanitize_and_reencode_image`)
- Item 20: EXIF GPS privacy scrubbing helper (`should_scrub_exif`)
- Item 21: Sandboxed UUID4 temp files with guaranteed cleanup (`get_sandbox_temp_dir`, `sandboxed_temp_path`, `sandboxed_temp_file`)
- Item 22: SHA-256 blocklist & optional ClamAV `INSTREAM` scan (`compute_sha256`, `scan_bytes_for_malware`)
- Item 26: Perceptual/exact duplicate upload throttling (`compute_ahash`, `hamming_distance`, `ImageDedupeCache`)
"""

from __future__ import annotations

import hashlib
import io
import logging
import math
import os
import socket
import struct
import tempfile
import threading
import time
import uuid
import warnings
from collections import deque
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Deque, Dict, Iterator, Optional, Set, Tuple, Union

from fastapi import HTTPException
from PIL import Image, ExifTags, ImageOps, UnidentifiedImageError

from geo_utils import _dms_to_decimal

logger = logging.getLogger("geodetector.image_security")

# ---------------------------------------------------------------------------
# Constants & Configuration Helpers
# ---------------------------------------------------------------------------

DEFAULT_MAX_IMAGE_PIXELS = 25_000_000
DEFAULT_MAX_IMAGE_SIDE = 8192
DEFAULT_REENCODE_MAX_SIDE = 2048

SAFE_TEMP_SUFFIXES: frozenset[str] = frozenset({".jpg", ".jpeg", ".png", ".webp"})
ALLOWED_OUTPUT_FORMATS: frozenset[str] = frozenset({"JPEG", "PNG"})

_CLAMAV_CHUNK_SIZE = 65_536
_CLAMAV_DEFAULT_PORT = 3310
_CLAMAV_DEFAULT_TIMEOUT_S = 5.0

_REPO_ROOT = Path(__file__).resolve().parent
_FORBIDDEN_STATIC_REL_PARTS: Tuple[Tuple[str, str], ...] = (
    ("frontend", "out"),
    ("frontend", "dist"),
    ("frontend", "public"),
)

# Pillow stores MAX_IMAGE_PIXELS globally; serialize temporary updates.
_PILLOW_LIMIT_LOCK = threading.Lock()

_RESAMPLE_LANCZOS = getattr(getattr(Image, "Resampling", Image), "LANCZOS")
_RESAMPLE_BILINEAR = getattr(getattr(Image, "Resampling", Image), "BILINEAR")


def _env_flag(name: str, *, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _get_max_image_pixels(max_pixels: Optional[int] = None) -> int:
    if max_pixels is not None:
        value = int(max_pixels)
    else:
        raw = os.getenv("MAX_IMAGE_PIXELS")
        value = int(raw) if raw and raw.strip() else DEFAULT_MAX_IMAGE_PIXELS
    if value <= 0:
        raise ValueError("max_pixels must be a positive integer")
    return value


def _get_max_image_side(max_side: Optional[int] = None) -> int:
    if max_side is not None:
        value = int(max_side)
    else:
        raw = os.getenv("MAX_IMAGE_SIDE")
        value = int(raw) if raw and raw.strip() else DEFAULT_MAX_IMAGE_SIDE
    if value <= 0:
        raise ValueError("max_side must be a positive integer")
    return value


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------------------
# Item 18: Decompression-bomb / pixel-count protection
# ---------------------------------------------------------------------------


def enforce_pixel_limits(
    data: bytes,
    *,
    max_pixels: Optional[int] = None,
    max_side: Optional[int] = None,
) -> Tuple[int, int, str]:
    """Validate image header dimensions against pixel and side limits before full decode.

    Temporarily configures ``Image.MAX_IMAGE_PIXELS`` and escalates
    ``Image.DecompressionBombWarning`` into an exception.

    Returns ``(width, height, format)`` on success; raises ``ValueError`` if invalid
    or exceeding configured limits.
    """
    if not isinstance(data, (bytes, bytearray)) or not data:
        raise ValueError("Image payload is empty or invalid")

    limit_pixels = _get_max_image_pixels(max_pixels)
    limit_side = _get_max_image_side(max_side)

    with _PILLOW_LIMIT_LOCK:
        prev_limit = Image.MAX_IMAGE_PIXELS
        try:
            Image.MAX_IMAGE_PIXELS = limit_pixels
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as img:
                    width, height = img.size
                    fmt = (img.format or "").upper()
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ValueError(
                f"Image rejected: exceeds decompression-bomb pixel limit ({limit_pixels})"
            ) from exc
        except (UnidentifiedImageError, OSError, SyntaxError) as exc:
            raise ValueError("Uploaded file is not a valid image") from exc
        finally:
            Image.MAX_IMAGE_PIXELS = prev_limit

    if width <= 0 or height <= 0:
        raise ValueError("Image has invalid dimensions")
    if width * height > limit_pixels:
        raise ValueError(
            f"Image exceeds maximum pixel count ({width}x{height} = {width * height} > {limit_pixels})"
        )
    if width > limit_side or height > limit_side:
        raise ValueError(
            f"Image dimensions exceed maximum side length ({width}x{height} > {limit_side})"
        )
    return width, height, fmt


# ---------------------------------------------------------------------------
# Item 20: EXIF GPS privacy scrubbing helper
# ---------------------------------------------------------------------------


def should_scrub_exif(requested: Optional[bool] = None) -> bool:
    """Return whether EXIF metadata should be scrubbed from uploaded images.

    Honors explicit caller choice when provided; otherwise reads
    ``SCRUB_EXIF_DEFAULT`` env var (defaults to ``False`` for local dev compatibility).
    """
    if requested is not None:
        return bool(requested)
    return _env_flag("SCRUB_EXIF_DEFAULT", default=False)


# ---------------------------------------------------------------------------
# Item 19: Pillow re-encode sanitization (strip trailing bytes/polyglots/metadata)
# ---------------------------------------------------------------------------


def _extract_metadata_and_gps(
    img: Image.Image,
) -> Tuple[Dict[str, Optional[str]], bool, Optional[Tuple[float, float]]]:
    """Safely extract non-sensitive EXIF summary and GPS coordinates from an opened image."""
    info: Dict[str, Optional[str]] = {
        "resolution": f"{img.width}x{img.height}",
        "camera": None,
        "datetime": None,
    }
    has_gps_exif = False
    gps_coords: Optional[Tuple[float, float]] = None

    try:
        exif = img.getexif()
        if not exif:
            return info, False, None

        decoded = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}
        make = str(decoded.get("Make", "")).strip()
        model = str(decoded.get("Model", "")).strip()
        if make or model:
            info["camera"] = f"{make} {model}".strip()
        dt = decoded.get("DateTimeOriginal") or decoded.get("DateTime")
        if dt:
            info["datetime"] = str(dt).strip() or None

        gps_info = None
        for tag_id, value in exif.items():
            if ExifTags.TAGS.get(tag_id) == "GPSInfo":
                gps_info = value
                has_gps_exif = True
                break

        if (not isinstance(gps_info, dict) or not gps_info) and hasattr(exif, "get_ifd"):
            try:
                ifd = exif.get_ifd(0x8825)
                if ifd:
                    gps_info = ifd
                    has_gps_exif = True
            except Exception:
                pass

        if isinstance(gps_info, dict) and gps_info:
            gps_data = {ExifTags.GPSTAGS.get(k, k): v for k, v in gps_info.items()}
            if (
                "GPSLatitude" in gps_data
                and "GPSLatitudeRef" in gps_data
                and "GPSLongitude" in gps_data
                and "GPSLongitudeRef" in gps_data
            ):
                lat = _dms_to_decimal(
                    gps_data["GPSLatitude"], str(gps_data["GPSLatitudeRef"])
                )
                lon = _dms_to_decimal(
                    gps_data["GPSLongitude"], str(gps_data["GPSLongitudeRef"])
                )
                if (
                    math.isfinite(lat)
                    and math.isfinite(lon)
                    and -90.0 <= lat <= 90.0
                    and -180.0 <= lon <= 180.0
                ):
                    gps_coords = (lat, lon)
                    has_gps_exif = True
    except Exception:
        # Malformed EXIF must never crash sanitization; pixels are still re-encoded cleanly.
        pass

    return info, has_gps_exif, gps_coords


def _normalize_target_format(
    target_format: Optional[str], source_format: str, img: Image.Image
) -> str:
    if target_format is not None:
        normalized = target_format.strip().upper()
        if normalized == "JPG":
            normalized = "JPEG"
        if normalized not in ALLOWED_OUTPUT_FORMATS:
            raise ValueError(f"Unsupported target format: {target_format!r}")
        return normalized

    has_alpha = img.mode in ("RGBA", "LA", "PA") or (
        img.mode == "P" and "transparency" in img.info
    )
    if source_format == "PNG" or has_alpha:
        return "PNG"
    return "JPEG"


def _to_clean_mode(img: Image.Image, target_fmt: str) -> Image.Image:
    has_alpha = img.mode in ("RGBA", "LA", "PA") or (
        img.mode == "P" and "transparency" in img.info
    )
    if target_fmt == "PNG" and has_alpha:
        return img.convert("RGBA")
    if has_alpha and target_fmt == "JPEG":
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    return img.convert("RGB")


def sanitize_and_reencode_image(
    data: bytes,
    *,
    target_format: Optional[str] = None,
    scrub_exif: bool = False,
    max_side: int = DEFAULT_REENCODE_MAX_SIDE,
    max_pixels: Optional[int] = None,
) -> Dict[str, Any]:
    """Decode, validate, optionally downscale, and re-encode an image with zero metadata/trailing bytes.

    Strips EXIF, ICC profiles, PNG text chunks, comments, and any appended polyglot payloads.
    Extracts non-sensitive EXIF summary and GPS coordinates before stripping.
    """
    _, _, header_fmt = enforce_pixel_limits(data, max_pixels=max_pixels)
    limit_pixels = _get_max_image_pixels(max_pixels)
    if max_side <= 0:
        raise ValueError("max_side must be a positive integer")

    with _PILLOW_LIMIT_LOCK:
        prev_limit = Image.MAX_IMAGE_PIXELS
        try:
            Image.MAX_IMAGE_PIXELS = limit_pixels
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as raw_img:
                    source_fmt = (raw_img.format or header_fmt or "JPEG").upper()
                    exif_info, has_gps_exif, gps_coords = _extract_metadata_and_gps(raw_img)
                    raw_img.load()
                    transposed = ImageOps.exif_transpose(raw_img)
                    out_fmt = _normalize_target_format(target_format, source_fmt, transposed)
                    converted = _to_clean_mode(transposed, out_fmt)
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ValueError(
                f"Image rejected: exceeds decompression-bomb pixel limit ({limit_pixels})"
            ) from exc
        except ValueError:
            raise
        except (UnidentifiedImageError, OSError, SyntaxError) as exc:
            raise ValueError("Uploaded file is not a valid image") from exc
        finally:
            Image.MAX_IMAGE_PIXELS = prev_limit

    if max(converted.width, converted.height) > max_side:
        converted.thumbnail((max_side, max_side), _RESAMPLE_LANCZOS)

    # Rebuild a brand-new pixel-only Image object so no ancillary chunks/info survive.
    clean_img = Image.frombytes(converted.mode, converted.size, converted.tobytes())
    buf = io.BytesIO()
    if out_fmt == "PNG":
        clean_img.save(buf, format="PNG")
        suffix = ".png"
    else:
        clean_img.save(buf, format="JPEG", quality=92)
        suffix = ".jpg"

    clean_bytes = buf.getvalue()
    clean_w, clean_h = clean_img.size

    if scrub_exif:
        out_exif_info: Dict[str, Optional[str]] = {
            "resolution": f"{clean_w}x{clean_h}",
            "camera": None,
            "datetime": None,
        }
        out_gps_coords: Optional[Tuple[float, float]] = None
        privacy_warning: Optional[str] = (
            "GPS EXIF metadata was stripped before saving" if has_gps_exif else None
        )
    else:
        out_exif_info = exif_info
        out_gps_coords = gps_coords
        privacy_warning = (
            "Image contains GPS EXIF coordinates; enable strip_exif to scrub before saving"
            if has_gps_exif
            else None
        )

    return {
        "bytes": clean_bytes,
        "format": out_fmt,
        "suffix": suffix,
        "width": clean_w,
        "height": clean_h,
        "exif_info": out_exif_info,
        "has_gps_exif": has_gps_exif,
        "gps_coords": out_gps_coords,
        "exif_scrubbed": bool(scrub_exif),
        "privacy_warning": privacy_warning,
        "sha256": compute_sha256(clean_bytes),
    }


# ---------------------------------------------------------------------------
# Item 21: Sandboxed UUID temp files & guaranteed cleanup
# ---------------------------------------------------------------------------


def _is_forbidden_static_dir(candidate: Path) -> bool:
    resolved = candidate.resolve()
    # Direct check relative to this repo's frontend directories.
    for parent_name, child_name in _FORBIDDEN_STATIC_REL_PARTS:
        forbidden = (_REPO_ROOT / parent_name / child_name).resolve()
        if resolved == forbidden or _is_within(resolved, forbidden):
            return True

    # Generic check against any .../frontend/{out,dist,public}(/...) path segment pair.
    lowered_parts = tuple(p.lower() for p in resolved.parts)
    for i in range(len(lowered_parts) - 1):
        pair = (lowered_parts[i], lowered_parts[i + 1])
        if pair in _FORBIDDEN_STATIC_REL_PARTS:
            return True
    return False


def get_sandbox_temp_dir() -> Path:
    """Return the sandboxed upload temp directory, strictly outside public frontend dirs."""
    raw = os.getenv("UPLOAD_TEMP_DIR")
    if raw and raw.strip():
        sandbox = Path(raw.strip()).expanduser().resolve()
    else:
        sandbox = (Path(tempfile.gettempdir()) / "geodetector_uploads").resolve()

    if _is_forbidden_static_dir(sandbox):
        raise ValueError(
            "UPLOAD_TEMP_DIR must not be inside frontend/out, frontend/dist, or frontend/public"
        )

    sandbox.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(sandbox, 0o700)
    except OSError:
        # Best-effort on Windows / restricted filesystems.
        pass
    return sandbox


def sandboxed_temp_path(suffix: str = ".jpg") -> Path:
    """Allocate a random UUID4 filename inside the sandboxed upload directory."""
    if not isinstance(suffix, str) or "\x00" in suffix or "/" in suffix or "\\" in suffix:
        raise ValueError(f"Unsafe temporary file suffix: {suffix!r}")

    normalized_suffix = suffix.strip().lower()
    if normalized_suffix not in SAFE_TEMP_SUFFIXES:
        raise ValueError(
            f"Unsupported temporary file suffix {suffix!r}; allowed: {sorted(SAFE_TEMP_SUFFIXES)}"
        )

    sandbox = get_sandbox_temp_dir()
    candidate = (sandbox / f"{uuid.uuid4().hex}{normalized_suffix}").resolve()
    if candidate.parent != sandbox or not _is_within(candidate, sandbox):
        raise ValueError("Resolved temporary path escaped sandbox directory")
    return candidate


@contextmanager
def sandboxed_temp_file(data: bytes, suffix: str = ".jpg") -> Iterator[Path]:
    """Write ``data`` to a UUID4 sandboxed temp file and guarantee deletion on exit."""
    path = sandboxed_temp_path(suffix=suffix)
    fd: Optional[int] = None
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        if hasattr(os, "O_BINARY"):
            flags |= os.O_BINARY
        fd = os.open(str(path), flags, 0o600)
        with os.fdopen(fd, "wb") as f:
            fd = None
            f.write(data)
            f.flush()
        yield path
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


# ---------------------------------------------------------------------------
# Item 22: Malware / SHA-256 reputation + optional ClamAV daemon scan
# ---------------------------------------------------------------------------


def compute_sha256(data: bytes) -> str:
    """Return lowercase hex SHA-256 digest of ``data``."""
    return hashlib.sha256(data).hexdigest()


def _load_malware_blocklist() -> Set[str]:
    blocked: Set[str] = set()

    env_list = os.getenv("MALWARE_SHA256_BLOCKLIST", "")
    if env_list:
        for item in env_list.split(","):
            digest = item.strip().lower()
            if digest:
                blocked.add(digest)

    hash_file = os.getenv("MALWARE_HASH_FILE", "").strip()
    if hash_file:
        path = Path(hash_file)
        if path.is_file():
            try:
                with path.open("r", encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        stripped = line.strip()
                        if not stripped or stripped.startswith("#"):
                            continue
                        token = stripped.split("#", 1)[0].strip().split()[0].lower()
                        if token:
                            blocked.add(token)
            except OSError as exc:
                logger.warning("Failed to read MALWARE_HASH_FILE %s: %s", hash_file, exc)

    return blocked


def _parse_clamav_host_port(raw_host: str) -> Tuple[str, int]:
    default_port_raw = os.getenv("CLAMAV_PORT", str(_CLAMAV_DEFAULT_PORT)).strip()
    try:
        port = int(default_port_raw) if default_port_raw else _CLAMAV_DEFAULT_PORT
    except ValueError:
        port = _CLAMAV_DEFAULT_PORT

    host = raw_host.strip()
    if ":" in host and not host.startswith("["):
        h, p_str = host.rsplit(":", 1)
        if p_str.isdigit():
            host = h.strip()
            port = int(p_str)
    elif host.startswith("[") and "]:" in host:
        h, p_str = host[1:].rsplit("]:", 1)
        if p_str.isdigit():
            host = h.strip()
            port = int(p_str)
    return host, port


def _scan_with_clamav(
    data: bytes,
    *,
    socket_path: Optional[str],
    host: Optional[str],
    port: int,
    timeout_s: float,
) -> str:
    if socket_path:
        if not hasattr(socket, "AF_UNIX"):
            raise OSError("Unix domain sockets are not supported on this platform")
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(timeout_s)
        sock.connect(socket_path)
    elif host:
        sock = socket.create_connection((host, port), timeout=timeout_s)
        sock.settimeout(timeout_s)
    else:
        raise ValueError("ClamAV host or socket path is required")

    try:
        sock.sendall(b"zINSTREAM\x00")
        view = memoryview(data)
        offset = 0
        total = len(view)
        while offset < total:
            chunk = view[offset : offset + _CLAMAV_CHUNK_SIZE]
            sock.sendall(struct.pack("!I", len(chunk)))
            sock.sendall(chunk)
            offset += len(chunk)
        sock.sendall(struct.pack("!I", 0))

        chunks = []
        received = 0
        while received < 4096:
            resp_chunk = sock.recv(1024)
            if not resp_chunk:
                break
            chunks.append(resp_chunk)
            received += len(resp_chunk)
            if b"\x00" in resp_chunk or b"\n" in resp_chunk:
                break
        response = b"".join(chunks).replace(b"\x00", b"").decode("utf-8", errors="replace").strip()
    finally:
        try:
            sock.close()
        except OSError:
            pass

    upper = response.upper()
    if "FOUND" in upper:
        raise ValueError("Malware detected by ClamAV")
    if "OK" in upper:
        return "clean"
    raise RuntimeError(f"Unexpected ClamAV response: {response!r}")


def scan_bytes_for_malware(data: bytes) -> Dict[str, Any]:
    """Check SHA-256 reputation blocklists and optionally stream bytes to ClamAV ``clamd``.

    Raises ``ValueError`` if matched against a blocked hash, detected by ClamAV, or if
    ``CLAMAV_FAIL_CLOSED=1`` and ``clamd`` is unreachable.
    """
    if not isinstance(data, (bytes, bytearray)):
        raise ValueError("Payload must be bytes")

    sha256 = compute_sha256(data)
    if sha256.lower() in _load_malware_blocklist():
        raise ValueError("Uploaded file matched blocked malware hash")

    socket_path = os.getenv("CLAMAV_SOCKET", "").strip() or None
    raw_host = os.getenv("CLAMAV_HOST", "").strip() or None
    if not socket_path and not raw_host:
        return {"sha256": sha256, "status": "skipped", "engine": "sha256_blocklist"}

    host: Optional[str] = None
    port = _CLAMAV_DEFAULT_PORT
    if raw_host:
        host, port = _parse_clamav_host_port(raw_host)

    raw_timeout = os.getenv("CLAMAV_TIMEOUT_S", "").strip()
    try:
        timeout_s = float(raw_timeout) if raw_timeout else _CLAMAV_DEFAULT_TIMEOUT_S
    except ValueError:
        timeout_s = _CLAMAV_DEFAULT_TIMEOUT_S
    timeout_s = max(0.5, min(timeout_s, 30.0))

    try:
        status = _scan_with_clamav(
            data,
            socket_path=socket_path,
            host=host,
            port=port,
            timeout_s=timeout_s,
        )
        return {"sha256": sha256, "status": status, "engine": "clamav"}
    except ValueError as exc:
        if "Malware detected" in str(exc):
            raise
        if _env_flag("CLAMAV_FAIL_CLOSED", default=False):
            raise ValueError("Malware scanner unavailable (fail-closed)") from exc
        logger.warning("ClamAV scan error: %s", exc)
        return {"sha256": sha256, "status": "clamav_unavailable", "engine": "clamav"}
    except (OSError, RuntimeError) as exc:
        if _env_flag("CLAMAV_FAIL_CLOSED", default=False):
            raise ValueError("Malware scanner unavailable (fail-closed)") from exc
        logger.warning("ClamAV daemon unavailable: %s", exc)
        return {"sha256": sha256, "status": "clamav_unavailable", "engine": "clamav"}


# ---------------------------------------------------------------------------
# Item 26: Adversarial / spam image deduplication & throttling
# ---------------------------------------------------------------------------


def compute_ahash(data_or_img: Union[bytes, bytearray, Image.Image], hash_size: int = 8) -> int:
    """Compute a perceptual average hash (default 64-bit for ``hash_size=8``)."""
    if hash_size < 2 or hash_size > 16:
        raise ValueError("hash_size must be between 2 and 16")

    if isinstance(data_or_img, (bytes, bytearray)):
        enforce_pixel_limits(bytes(data_or_img))
        with Image.open(io.BytesIO(data_or_img)) as opened:
            gray = opened.convert("L").resize((hash_size, hash_size), _RESAMPLE_BILINEAR)
            pixels = list(gray.getdata())
    elif isinstance(data_or_img, Image.Image):
        gray = data_or_img.convert("L").resize((hash_size, hash_size), _RESAMPLE_BILINEAR)
        pixels = list(gray.getdata())
    else:
        raise ValueError("Expected image bytes or PIL.Image.Image")

    mean_val = sum(pixels) / len(pixels)
    bits = 0
    for px in pixels:
        bits = (bits << 1) | (1 if px >= mean_val else 0)
    return bits


def hamming_distance(a: int, b: int) -> int:
    """Return Hamming bit distance between two integer perceptual hashes."""
    x = int(a) ^ int(b)
    if hasattr(x, "bit_count"):
        return x.bit_count()
    return bin(x).count("1")


class ImageDedupeCache:
    """Thread-safe per-IP duplicate/near-duplicate image upload throttler."""

    def __init__(
        self,
        ttl_s: float = 120.0,
        max_repeats: int = 3,
        max_entries: int = 2048,
        hamming_threshold: int = 4,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if ttl_s <= 0:
            raise ValueError("ttl_s must be positive")
        if max_repeats < 1:
            raise ValueError("max_repeats must be at least 1")
        if max_entries < 1:
            raise ValueError("max_entries must be at least 1")
        if hamming_threshold < 0:
            raise ValueError("hamming_threshold must be non-negative")

        self.ttl_s = float(ttl_s)
        self.max_repeats = int(max_repeats)
        self.max_entries = int(max_entries)
        self.hamming_threshold = int(hamming_threshold)
        self._clock = clock
        self._lock = threading.Lock()
        # Maps client_ip -> deque of (timestamp, sha256, optional_ahash)
        self._buckets: Dict[str, Deque[Tuple[float, str, Optional[int]]]] = {}
        self._total_entries = 0

    def _prune_locked(self, now: float) -> None:
        cutoff = now - self.ttl_s
        empty_ips = []
        for ip, bucket in self._buckets.items():
            while bucket and bucket[0][0] <= cutoff:
                bucket.popleft()
                self._total_entries -= 1
            if not bucket:
                empty_ips.append(ip)
        for ip in empty_ips:
            self._buckets.pop(ip, None)

        # Bound memory strictly to max_entries by evicting oldest records globally.
        while self._total_entries > self.max_entries and self._buckets:
            oldest_ip: Optional[str] = None
            oldest_ts = float("inf")
            for ip, bucket in self._buckets.items():
                if bucket and bucket[0][0] < oldest_ts:
                    oldest_ts = bucket[0][0]
                    oldest_ip = ip
            if oldest_ip is None:
                break
            oldest_bucket = self._buckets[oldest_ip]
            oldest_bucket.popleft()
            self._total_entries -= 1
            if not oldest_bucket:
                self._buckets.pop(oldest_ip, None)

    def check_and_record(
        self,
        client_ip: str,
        sha256: str,
        ahash: Optional[int] = None,
    ) -> None:
        """Record an image upload for ``client_ip`` and raise HTTP 429 on excessive repeats."""
        now = float(self._clock())
        norm_ip = (client_ip or "unknown").strip() or "unknown"
        norm_sha = (sha256 or "").strip().lower()

        with self._lock:
            self._prune_locked(now)
            bucket = self._buckets.get(norm_ip)
            matches_ts = []
            if bucket:
                for ts, prev_sha, prev_ahash in bucket:
                    is_exact = bool(norm_sha) and prev_sha == norm_sha
                    is_similar = (
                        ahash is not None
                        and prev_ahash is not None
                        and hamming_distance(prev_ahash, ahash) <= self.hamming_threshold
                    )
                    if is_exact or is_similar:
                        matches_ts.append(ts)

            if len(matches_ts) >= self.max_repeats:
                retry_after = max(1, math.ceil((matches_ts[0] + self.ttl_s) - now))
                raise HTTPException(
                    status_code=429,
                    detail="Duplicate or near-identical image uploads are throttled. Try again shortly.",
                    headers={"Retry-After": str(retry_after)},
                )

            if bucket is None:
                bucket = deque()
                self._buckets[norm_ip] = bucket
            bucket.append((now, norm_sha, ahash))
            self._total_entries += 1
            self._prune_locked(now)

    def reset(self) -> None:
        """Clear all recorded deduplication entries."""
        with self._lock:
            self._buckets.clear()
            self._total_entries = 0

    def entry_count(self) -> int:
        """Return count of active non-expired entries."""
        now = float(self._clock())
        with self._lock:
            self._prune_locked(now)
            return self._total_entries


__all__ = [
    "DEFAULT_MAX_IMAGE_PIXELS",
    "DEFAULT_MAX_IMAGE_SIDE",
    "DEFAULT_REENCODE_MAX_SIDE",
    "SAFE_TEMP_SUFFIXES",
    "ALLOWED_OUTPUT_FORMATS",
    "enforce_pixel_limits",
    "should_scrub_exif",
    "sanitize_and_reencode_image",
    "get_sandbox_temp_dir",
    "sandboxed_temp_path",
    "sandboxed_temp_file",
    "compute_sha256",
    "scan_bytes_for_malware",
    "compute_ahash",
    "hamming_distance",
    "ImageDedupeCache",
]
