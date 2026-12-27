"""Cyber-OSINT reconnaissance module (DNS, WHOIS, IP/ASN geolocation, URLhaus check).

Strict SSRF protection rejects private, loopback, link-local, CGNAT, cloud
metadata, IPv6-mapped IPv4, 6to4, Teredo, multicast, reserved, and unspecified
IP targets as well as disallowed URL schemes, embedded credentials, and blocked
internal/configured domain suffixes before performing any outbound query.
Optional dependencies (`dnspython`, `python-whois`) degrade gracefully when
not installed so the core server remains lightweight.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, List, Optional

from security_middleware import (
    BLOCKED_EXACT_HOSTS,
    BLOCKED_HOST_SUFFIXES,
    is_forbidden_ip,
)


_DOMAIN_RE = re.compile(
    r"^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$"
)
_ALLOWED_SCHEMES = frozenset({"http", "https"})
_BLOCKED_SCHEME_PREFIXES = (
    "data:",
    "javascript:",
    "vbscript:",
    "file:",
    "ftp:",
    "gopher:",
    "dict:",
    "ldap:",
    "ldaps:",
    "jar:",
    "blob:",
    "about:",
    "mailto:",
)
_MAX_OUTBOUND_JSON_BYTES = 65536  # 64 KB cap for outbound OSINT JSON responses

# Backwards-compatible alias for any callers referencing the private helper name.
_is_forbidden_ip = is_forbidden_ip


def _parse_domain_list_env(name: str) -> List[str]:
    """Read a comma-separated domain allowlist/blocklist from environment."""
    raw = os.getenv(name, "")
    domains: List[str] = []
    for item in raw.split(","):
        cleaned = item.strip().lower().strip(".")
        if cleaned:
            domains.append(cleaned)
    return domains


def _matches_domain(host: str, domain: str) -> bool:
    """Return True if host equals domain or is a subdomain of domain."""
    return host == domain or host.endswith("." + domain)


def _enforce_domain_policy(host: str, *, is_ip: bool = False) -> None:
    """Enforce static blocked hosts/suffixes plus env-based recon allow/block lists."""
    normalized = host.strip().lower().rstrip(".")
    if not normalized:
        raise ValueError("Invalid target host")

    if normalized in BLOCKED_EXACT_HOSTS:
        raise ValueError(f"Target host '{normalized}' is blocked")
    if any(normalized.endswith(suffix) for suffix in BLOCKED_HOST_SUFFIXES):
        raise ValueError(f"Target host '{normalized}' uses a blocked internal suffix")

    blocked_domains = _parse_domain_list_env("RECON_BLOCKED_DOMAINS")
    if any(_matches_domain(normalized, d) for d in blocked_domains):
        raise ValueError(f"Target '{normalized}' is blocked by RECON_BLOCKED_DOMAINS")

    allowed_domains = _parse_domain_list_env("RECON_ALLOWED_DOMAINS")
    if allowed_domains:
        if is_ip:
            if normalized not in allowed_domains:
                raise ValueError(
                    f"Target IP '{normalized}' is not permitted by RECON_ALLOWED_DOMAINS"
                )
        elif not any(_matches_domain(normalized, d) for d in allowed_domains):
            raise ValueError(
                f"Target domain '{normalized}' is not permitted by RECON_ALLOWED_DOMAINS"
            )


def _extract_and_validate_host(raw_target: str) -> str:
    """Parse raw target string, rejecting bad schemes, credentials, and control chars."""
    cleaned = (raw_target or "").strip()
    if not cleaned:
        raise ValueError("Target domain or IP address is required")
    if any(ord(ch) < 32 or ord(ch) == 127 or ch.isspace() for ch in cleaned):
        raise ValueError("Target must not contain whitespace or control characters")

    lowered = cleaned.lower()
    if "://" in cleaned:
        parsed = urllib.parse.urlparse(cleaned)
        scheme = (parsed.scheme or "").lower()
        if scheme not in _ALLOWED_SCHEMES:
            raise ValueError(f"Unsupported URL scheme '{scheme}': only http and https are allowed")
        if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
            raise ValueError("Embedded credentials in URLs are blocked")
        host = (parsed.hostname or "").strip().lower().rstrip(".")
        return host

    # Reject scheme-like prefixes without '://' (e.g., data:, javascript:, file:)
    if lowered.startswith(_BLOCKED_SCHEME_PREFIXES):
        scheme_prefix = lowered.split(":", 1)[0]
        raise ValueError(f"Unsupported URL scheme '{scheme_prefix}': only http and https are allowed")

    authority = cleaned.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0].strip()
    if "@" in authority:
        raise ValueError("Embedded credentials in targets are blocked")

    # Bracketed IPv6 literal with optional :port, e.g. [::1] or [::ffff:127.0.0.1]:8080
    if authority.startswith("["):
        end_bracket = authority.find("]")
        if end_bracket == -1:
            raise ValueError(f"Invalid IPv6 target: '{authority}'")
        host = authority[1:end_bracket].strip().lower()
        rest = authority[end_bracket + 1 :]
        if rest and (not rest.startswith(":") or not rest[1:].isdigit()):
            raise ValueError(f"Invalid port syntax in target: '{authority}'")
        return host

    host = authority.lower().rstrip(".")
    if ":" in host:
        # Preserve bare IPv6 literals (e.g. ::1, ::ffff:127.0.0.1, 2001:db8::1)
        try:
            ipaddress.ip_address(host)
        except ValueError:
            candidate_host, candidate_port = host.rsplit(":", 1)
            if candidate_port.isdigit():
                host = candidate_host.rstrip(".")
            else:
                raise ValueError(
                    f"Unsupported URL scheme or invalid host format: '{cleaned}'"
                )

    return host


def _validate_resolved_ip(ip_str: str, context: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    """Parse an IP string and reject any forbidden/private/mapped address."""
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError as exc:
        raise ValueError(f"Invalid resolved IP address '{ip_str}' for {context}") from exc
    if is_forbidden_ip(ip_obj):
        raise ValueError(
            f"Target '{context}' resolves to a private or reserved IP address and is blocked"
        )
    return ip_obj


def sanitize_recon_target(
    raw_target: str,
    ip_validator: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    """Validate and classify a domain or public IP target; raise ValueError if blocked."""
    host = _extract_and_validate_host(raw_target)
    if not host:
        raise ValueError("Invalid target host")

    # Enforce static blocked hosts/suffixes before DNS or IP checks
    if host in BLOCKED_EXACT_HOSTS:
        raise ValueError("Localhost and internal metadata targets are blocked")
    if any(host.endswith(suffix) for suffix in BLOCKED_HOST_SUFFIXES):
        raise ValueError(f"Target host '{host}' uses a blocked internal suffix")

    # Check if literal IP address (handles IPv4, IPv6, IPv6-mapped IPv4, etc.)
    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if is_forbidden_ip(ip_obj):
            raise ValueError("Private, loopback, or reserved IP addresses are blocked")
        _enforce_domain_policy(str(ip_obj), is_ip=True)
        if ip_validator is not None:
            ip_validator(str(ip_obj))
        return {"host": str(ip_obj), "target_type": "ip", "resolved_ip": str(ip_obj)}

    if not _DOMAIN_RE.fullmatch(host):
        raise ValueError(f"Invalid domain or IP address: '{host}'")

    _enforce_domain_policy(host, is_ip=False)

    # Resolve domain and reject any private/loopback/mapped DNS result (SSRF protection)
    resolved_ips: List[str] = []
    try:
        addr_infos = socket.getaddrinfo(host, None)
        for info in addr_infos:
            ip_str = str(info[4][0])
            try:
                ip_obj = ipaddress.ip_address(ip_str)
            except ValueError:
                continue
            if is_forbidden_ip(ip_obj):
                raise ValueError(
                    f"Target '{host}' resolves to a private or reserved IP address and is blocked"
                )
            if ip_validator is not None:
                ip_validator(str(ip_obj))
            if ip_str not in resolved_ips:
                resolved_ips.append(ip_str)
    except ValueError:
        raise
    except socket.gaierror:
        pass

    return {
        "host": host,
        "target_type": "domain",
        "resolved_ip": resolved_ips[0] if resolved_ips else None,
        "resolved_ips": resolved_ips,
    }


def _open_outbound_url(req: urllib.request.Request, timeout: float = 5.0):
    """Open an outbound HTTP/HTTPS request, honoring optional OUTBOUND_PROXY_URL."""
    parsed = urllib.parse.urlparse(req.full_url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Disallowed outbound URL scheme: {parsed.scheme!r}")
    proxy_url = os.getenv("OUTBOUND_PROXY_URL", "").strip()
    if proxy_url:
        handler = urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
        opener = urllib.request.build_opener(handler)
        return opener.open(req, timeout=timeout)
    return urllib.request.urlopen(req, timeout=timeout)  # nosec B310 — scheme validated above


def _read_bounded_json(
    req: urllib.request.Request,
    *,
    timeout: float = 5.0,
    max_bytes: int = _MAX_OUTBOUND_JSON_BYTES,
) -> Dict[str, Any]:
    """Fetch an outbound JSON document enforcing a hard byte cap."""
    with _open_outbound_url(req, timeout=timeout) as resp:
        headers = getattr(resp, "headers", None)
        if headers is not None:
            raw_len = headers.get("Content-Length")
            if raw_len:
                try:
                    if int(raw_len) > max_bytes:
                        raise ValueError(
                            f"Outbound JSON response exceeds {max_bytes} byte limit"
                        )
                except ValueError as exc:
                    if "exceeds" in str(exc):
                        raise
        raw_bytes = resp.read(max_bytes + 1)
        if len(raw_bytes) > max_bytes:
            raise ValueError(f"Outbound JSON response exceeds {max_bytes} byte limit")
    return json.loads(raw_bytes.decode("utf-8"))


def lookup_dns_records(domain: str) -> Dict[str, List[str]]:
    """Query A, AAAA, MX, TXT, and NS DNS records using dnspython with stdlib fallback."""
    records: Dict[str, List[str]] = {"A": [], "AAAA": [], "MX": [], "TXT": [], "NS": []}
    try:
        import dns.resolver  # type: ignore

        resolver = dns.resolver.Resolver()
        resolver.lifetime = 4.0
        for rtype in ("A", "AAAA", "MX", "TXT", "NS"):
            try:
                answers = resolver.resolve(domain, rtype)
                vals = [str(r).strip() for r in answers][:10]
                records[rtype] = vals
            except Exception:
                continue
        return records
    except ImportError:
        pass

    # Lightweight stdlib fallback for A/AAAA
    try:
        for family, _, _, _, sockaddr in socket.getaddrinfo(domain, None):
            ip_str = str(sockaddr[0])
            bucket = "AAAA" if family == socket.AF_INET6 else "A"
            if ip_str not in records[bucket]:
                records[bucket].append(ip_str)
    except Exception:
        pass
    return records


def lookup_whois_info(host: str) -> Optional[Dict[str, Any]]:
    """Query WHOIS registrar and creation/expiry dates when `python-whois` is installed."""
    try:
        import whois  # type: ignore

        data = whois.whois(host)
        created = data.get("creation_date")
        expires = data.get("expiration_date")
        if isinstance(created, list) and created:
            created = created[0]
        if isinstance(expires, list) and expires:
            expires = expires[0]
        registrar = data.get("registrar")
        if isinstance(registrar, list) and registrar:
            registrar = registrar[0]
        return {
            "registrar": str(registrar) if registrar else None,
            "creation_date": str(created)[:19] if created else None,
            "expiration_date": str(expires)[:19] if expires else None,
            "org": str(data.get("org")) if data.get("org") else None,
            "country": str(data.get("country")) if data.get("country") else None,
        }
    except Exception:
        return None


def lookup_ip_geo(ip_or_host: str) -> Optional[Dict[str, Any]]:
    """Fetch ASN & geolocation via ipinfo.io (if IPINFO_TOKEN set) or ip-api.com."""
    if not ip_or_host:
        return None
    safe_target = urllib.parse.quote(ip_or_host, safe="")
    token = os.getenv("IPINFO_TOKEN", "").strip()
    if token:
        try:
            url = f"https://ipinfo.io/{safe_target}/json?token={urllib.parse.quote(token, safe='')}"
            req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
            raw = _read_bounded_json(req, timeout=5.0)
            loc = str(raw.get("loc") or "").split(",")
            lat = float(loc[0]) if len(loc) == 2 else None
            lon = float(loc[1]) if len(loc) == 2 else None
            return {
                "ip": raw.get("ip") or ip_or_host,
                "lat": lat,
                "lon": lon,
                "city": raw.get("city"),
                "region": raw.get("region"),
                "country": raw.get("country"),
                "isp": raw.get("org"),
                "asn": str(raw.get("org") or "").split(" ", 1)[0] if raw.get("org") else None,
                "source": "ipinfo.io",
            }
        except Exception:
            pass

    try:
        url = (
            f"http://ip-api.com/json/{safe_target}"
            "?fields=status,message,country,countryCode,regionName,city,lat,lon,isp,org,as,query"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
        raw = _read_bounded_json(req, timeout=5.0)
        if raw.get("status") != "success":
            return None
        return {
            "ip": raw.get("query") or ip_or_host,
            "lat": float(raw["lat"]) if raw.get("lat") is not None else None,
            "lon": float(raw["lon"]) if raw.get("lon") is not None else None,
            "city": raw.get("city"),
            "region": raw.get("regionName"),
            "country": raw.get("country"),
            "country_code": raw.get("countryCode"),
            "isp": raw.get("isp"),
            "asn": raw.get("as"),
            "source": "ip-api.com",
        }
    except Exception:
        return None


def check_urlhaus_threat(host: str) -> Dict[str, Any]:
    """Query abuse.ch URLhaus host lookup API for known malware/C2 listings."""
    try:
        data = urllib.parse.urlencode({"host": host}).encode("utf-8")
        req = urllib.request.Request(
            "https://urlhaus-api.abuse.ch/v1/host/",
            data=data,
            headers={
                "User-Agent": "LocationDetectorHUD/2.0",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            method="POST",
        )
        payload = _read_bounded_json(req, timeout=5.0)
        status = payload.get("query_status") or "unknown"
        url_count = int(payload.get("url_count") or 0)
        return {
            "listed": status == "ok" and url_count > 0,
            "status": status,
            "url_count": url_count,
            "source": "abuse.ch-urlhaus",
        }
    except Exception:
        return {
            "listed": False,
            "status": "unavailable",
            "url_count": 0,
            "source": "abuse.ch-urlhaus",
        }


def run_recon(target: str) -> Dict[str, Any]:
    """Execute full Cyber-OSINT recon lookup for a validated public domain or IP."""
    meta = sanitize_recon_target(target)
    host = meta["host"]
    target_type = meta["target_type"]

    dns_records = (
        lookup_dns_records(host)
        if target_type == "domain"
        else {"A": [host] if ":" not in host else [], "AAAA": [host] if ":" in host else [], "MX": [], "TXT": [], "NS": []}
    )
    resolved_ip = meta["resolved_ip"]
    if not resolved_ip and dns_records.get("A"):
        resolved_ip = dns_records["A"][0]
    if not resolved_ip and dns_records.get("AAAA"):
        resolved_ip = dns_records["AAAA"][0]

    # Re-validate all DNS-resolved IPs (including IPv6/mapped) against SSRF rules
    for ip_candidate in list(dns_records.get("A", [])) + list(dns_records.get("AAAA", [])):
        _validate_resolved_ip(ip_candidate, host)
    if resolved_ip:
        _validate_resolved_ip(resolved_ip, host)

    geo = lookup_ip_geo(resolved_ip or host)
    whois_info = lookup_whois_info(host)
    threat = check_urlhaus_threat(host)

    return {
        "target": host,
        "target_type": target_type,
        "resolved_ip": resolved_ip,
        "dns_records": dns_records,
        "whois": whois_info,
        "geo": geo,
        "lat": geo.get("lat") if geo else None,
        "lon": geo.get("lon") if geo else None,
        "threat_intel": threat,
    }
