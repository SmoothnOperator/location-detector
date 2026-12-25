"""Cyber-OSINT reconnaissance module (DNS, WHOIS, IP/ASN geolocation, URLhaus check).

Strict SSRF protection rejects private, loopback, link-local, multicast,
reserved, and unspecified IP targets before performing any outbound query.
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


_DOMAIN_RE = re.compile(
    r"^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$"
)


def _is_forbidden_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def sanitize_recon_target(
    raw_target: str,
    ip_validator: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    """Validate and classify a domain or public IP target; raise ValueError if blocked."""
    cleaned = (raw_target or "").strip()
    if not cleaned:
        raise ValueError("Target domain or IP address is required")

    # Strip scheme/path if user pasted a URL
    if "://" in cleaned:
        parsed = urllib.parse.urlparse(cleaned)
        host = (parsed.hostname or "").strip().lower()
    else:
        host = cleaned.split("/", 1)[0].split("?", 1)[0].strip().lower()
        if ":" in host and not host.startswith("["):
            # Handle host:port for IPv4 or domains
            try:
                ipaddress.ip_address(host)
            except ValueError:
                host = host.rsplit(":", 1)[0]

    if not host:
        raise ValueError("Invalid target host")
    if host in ("localhost", "localhost.localdomain", "0.0.0.0"):
        raise ValueError("Localhost targets are blocked")

    # Check if literal IP address
    try:
        ip_obj = ipaddress.ip_address(host)
        if _is_forbidden_ip(ip_obj):
            raise ValueError("Private, loopback, or reserved IP addresses are blocked")
        if ip_validator is not None:
            ip_validator(str(ip_obj))
        return {"host": str(ip_obj), "target_type": "ip", "resolved_ip": str(ip_obj)}
    except ValueError as exc:
        if "blocked" in str(exc).lower():
            raise

    if not _DOMAIN_RE.fullmatch(host):
        raise ValueError(f"Invalid domain or IP address: '{host}'")

    # Resolve domain and reject any private/loopback DNS result (SSRF protection)
    resolved_ips: List[str] = []
    try:
        addr_infos = socket.getaddrinfo(host, None)
        for info in addr_infos:
            ip_str = str(info[4][0])
            try:
                ip_obj = ipaddress.ip_address(ip_str)
            except ValueError:
                continue
            if _is_forbidden_ip(ip_obj):
                raise ValueError(
                    f"Target '{host}' resolves to a private or reserved IP address and is blocked"
                )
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
    token = os.getenv("IPINFO_TOKEN", "").strip()
    if token:
        try:
            url = f"https://ipinfo.io/{urllib.parse.quote(ip_or_host)}/json?token={urllib.parse.quote(token)}"
            req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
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
            f"http://ip-api.com/json/{urllib.parse.quote(ip_or_host)}"
            "?fields=status,message,country,countryCode,regionName,city,lat,lon,isp,org,as,query"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "LocationDetectorHUD/2.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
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
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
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
