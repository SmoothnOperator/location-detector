"""Sync verified global public CCTV snapshot networks into a compact JSON bundle.

Generates `frontend/public/data/global_cameras.json` (array-of-tuples format)
so static hosting (GitHub Pages) can plot 14,000+ live public government cameras
even when the upstream agency's JSON metadata endpoint omits CORS headers.
(Every image URL is rendered in standard <img> tags, which do not need CORS.)

Sources (all published for public viewing by government road agencies):
  - FL511 (Florida, US)
  - 511 Georgia (US)
  - 511PA (Pennsylvania, US)
  - 511 Ontario (Canada)
  - 511 Idaho (US)
  - 511 Alberta (Canada)
  - 511 Saskatchewan (Canada)
  - 511 Nova Scotia (Canada)
  - 511 New Brunswick (Canada)
  - Statens vegvesen OGC (Norway — NLOD)
  - NZTA Waka Kotahi (New Zealand — CC BY 4.0)
"""

from __future__ import annotations

import concurrent.futures
import gzip
import json
import math
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone


def _safe_urlopen(req: urllib.request.Request, timeout: int = 20):
    if urllib.parse.urlparse(req.full_url).scheme not in ("http", "https"):
        raise ValueError("Disallowed outbound URL scheme")
    return urllib.request.urlopen(req, timeout=timeout)  # nosec B310 — scheme validated above


def _safe_parse_xml(raw_xml: bytes) -> ET.Element:
    try:
        import defusedxml.ElementTree as defused_et  # type: ignore

        return defused_et.fromstring(raw_xml)
    except ImportError:
        head = raw_xml[:4096].upper()
        if b"<!DOCTYPE" in head or b"<!ENTITY" in head:
            raise ValueError("XML DTD/entity declarations are forbidden")
        return ET.fromstring(raw_xml)  # nosec B314 — DTD/entities rejected above
from pathlib import Path
from typing import Any, Dict, List, Tuple

OUT_PATH = Path(__file__).resolve().parent.parent / "frontend" / "public" / "data" / "global_cameras.json"
LES_OUT_PATH = Path(__file__).resolve().parent.parent / "frontend" / "public" / "data" / "les_verified.json"

VERIFIED_LES_FAMILIES = {
    "caltrans",
    "vdot",
    "mndot",
    "mdsha",
    "seattle_sdot",
    "ladotd_511",
    "deldot",
    "vegvesen_video",
    "cctv-jogjakota",
    "atcs-cianjur",
    "cctv-kebumen",
    "atcs-tasikmalaya",
    "cctv-padang",
    "tdx_city_cctv",
    "hessen_mobil",
}

CR511_SITES: List[Tuple[str, str, str, str, str]] = [
    # (prefix, host, country, region, label)
    ("fl511", "fl511.com", "US", "Florida", "FL511"),
    ("ga511", "511ga.org", "US", "Georgia", "511 Georgia"),
    ("pa511", "511pa.com", "US", "Pennsylvania", "511PA"),
    ("on511", "511on.ca", "CA", "Ontario", "511 Ontario"),
    ("id511", "511.idaho.gov", "US", "Idaho", "511 Idaho"),
    ("ab511", "511.alberta.ca", "CA", "Alberta", "511 Alberta"),
    ("sk511", "hotline.gov.sk.ca", "CA", "Saskatchewan", "511 Saskatchewan"),
    ("ns511", "511.novascotia.ca", "CA", "Nova Scotia", "511 Nova Scotia"),
    ("nb511", "511.gnb.ca", "CA", "New Brunswick", "511 New Brunswick"),
    ("mb511", "manitoba511.ca", "CA", "Manitoba", "Manitoba 511"),
    ("nl511", "511nl.ca", "CA", "Newfoundland & Labrador", "511 NL"),
    ("yt511", "511yukon.ca", "CA", "Yukon", "511 Yukon"),
    ("pe511", "511.gov.pe.ca", "CA", "Prince Edward Island", "511 PEI"),
    ("nc511", "drivenc.gov", "US", "North Carolina", "DriveNC"),
    ("nv511", "nvroads.com", "US", "Nevada", "NV Roads"),
    ("az511", "az511.com", "US", "Arizona", "AZ 511"),
    ("ct511", "ctroads.org", "US", "Connecticut", "CT Roads"),
    ("la511", "511la.org", "US", "Louisiana", "511 LA"),
    ("ak511", "511.alaska.gov", "US", "Alaska", "511 Alaska"),
    ("za511", "www.i-traffic.co.za", "ZA", "South Africa", "i-Traffic ZA"),
]


def _get_json(url: str, timeout: int = 20, referer: str | None = None) -> Any:
    headers = {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    }
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with _safe_urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


# Real geographic bounding boxes per country code (lat_min, lat_max, lon_min, lon_max)
# Rejects upstream typos such as US cameras with positive longitude appearing inside India.
_COUNTRY_BOUNDS: Dict[str, Tuple[float, float, float, float]] = {
    "US": (17.0, 72.0, -180.0, -64.0),
    "CA": (41.0, 84.0, -142.0, -52.0),
    "ZA": (-36.0, -21.0, 15.0, 34.0),
    "NO": (57.0, 81.5, 3.0, 33.0),
    "ES": (27.0, 44.5, -19.0, 5.0),
    "DE": (47.0, 55.2, 5.5, 15.5),
    "ID": (-11.5, 6.5, 94.5, 141.5),
    "TW": (21.5, 25.5, 119.0, 122.5),
}


def _utm30n_to_wgs84(easting: float, northing: float) -> Tuple[float, float]:
    """Convert EPSG:25830 (UTM Zone 30N, ETRS89/WGS84) coordinates to (lat, lon)."""
    a = 6378137.0
    e2 = 0.0066943799901413165
    e1 = (1.0 - math.sqrt(1.0 - e2)) / (1.0 + math.sqrt(1.0 - e2))
    k0 = 0.9996
    x = easting - 500000.0
    y = northing
    m = y / k0
    mu = m / (a * (1.0 - e2 / 4.0 - 3.0 * e2**2 / 64.0 - 5.0 * e2**3 / 256.0))
    phi1 = (
        mu
        + (3.0 * e1 / 2.0 - 27.0 * e1**3 / 32.0) * math.sin(2.0 * mu)
        + (21.0 * e1**2 / 16.0 - 55.0 * e1**4 / 32.0) * math.sin(4.0 * mu)
        + (151.0 * e1**3 / 96.0) * math.sin(6.0 * mu)
        + (1097.0 * e1**4 / 512.0) * math.sin(8.0 * mu)
    )
    ep2 = e2 / (1.0 - e2)
    sin_p = math.sin(phi1)
    cos_p = math.cos(phi1)
    tan_p = math.tan(phi1)
    c1 = ep2 * cos_p**2
    t1 = tan_p**2
    n1 = a / math.sqrt(1.0 - e2 * sin_p**2)
    r1 = a * (1.0 - e2) / ((1.0 - e2 * sin_p**2) ** 1.5)
    d = x / (n1 * k0)
    lat = phi1 - (n1 * tan_p / r1) * (
        d**2 / 2.0
        - (5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * c1**2 - 9.0 * ep2) * d**4 / 24.0
        + (61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * t1**2 - 252.0 * ep2 - 3.0 * c1**2) * d**6 / 720.0
    )
    lon0 = math.radians(-3.0)  # UTM zone 30N central meridian
    lon = lon0 + (
        d
        - (1.0 + 2.0 * t1 + c1) * d**3 / 6.0
        + (5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * c1**2 + 8.0 * ep2 + 24.0 * t1**2) * d**5 / 120.0
    ) / cos_p
    return math.degrees(lat), math.degrees(lon)


def _coord_in_country(country: str, lat: float, lon: float) -> bool:
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
        return False
    if country == "NZ":
        return -48.0 <= lat <= -33.0 and (lon >= 165.0 or lon <= -175.0)
    bounds = _COUNTRY_BOUNDS.get(country)
    if not bounds:
        return True
    lat_min, lat_max, lon_min, lon_max = bounds
    return lat_min <= lat <= lat_max and lon_min <= lon <= lon_max


def fetch_cr511(spec: Tuple[str, str, str, str, str]) -> Tuple[str, List[List[Any]]]:
    prefix, host, country, region, label = spec
    try:
        data = _get_json(f"https://{host}/map/mapIcons/Cameras", timeout=20, referer=f"https://{host}/")
        items = data if isinstance(data, list) else (data.get("item2") or [])
        rows: List[List[Any]] = []
        for it in items:
            iid = it.get("itemId")
            loc = it.get("location")
            if iid is None or not isinstance(loc, list) or len(loc) < 2:
                continue
            lat, lon = float(loc[0]), float(loc[1])
            if not _coord_in_country(country, lat, lon):
                continue
            title = str(it.get("title") or "").strip()
            rows.append([
                f"{prefix}-{iid}",
                title[:80] if title else f"{region} Cam {iid}",
                round(lat, 5),
                round(lon, 5),
                f"https://{host}/map/Cctv/{iid}",
                region,
                country,
                label,
                "jpg",
            ])
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def fetch_spain_catalonia() -> Tuple[str, List[List[Any]]]:
    label = "Catalonia SCT"
    try:
        req = urllib.request.Request(
            "https://www.gencat.cat/transit/opendata/cameres.xml",
            headers={"User-Agent": "Mozilla/5.0"},
        )
        with _safe_urlopen(req, timeout=20) as resp:
            raw = resp.read()
        root = _safe_parse_xml(raw)
        rows: List[List[Any]] = []
        idx = 0
        for elem in root.iter():
            if not elem.tag.endswith("cameres"):
                continue
            coords_text = None
            road = ""
            muni = ""
            link = ""
            for child in elem.iter():
                tag = child.tag.split("}")[-1]
                txt = (child.text or "").strip()
                if tag == "coordinates" and txt:
                    coords_text = txt
                elif tag == "carretera" and txt:
                    road = txt
                elif tag == "municipi" and txt:
                    muni = txt
                elif tag == "link" and txt:
                    link = txt
            if not coords_text or not link:
                continue
            parts = coords_text.split(",")
            if len(parts) < 2:
                continue
            lon, lat = float(parts[0]), float(parts[1])
            if link.startswith("http://"):
                link = "https://" + link[len("http://"):]
            idx += 1
            name = " · ".join(p for p in [road, muni.title()] if p) or f"Catalonia Cam {idx}"
            rows.append([
                f"es-cat-{idx}",
                name[:80],
                round(lat, 5),
                round(lon, 5),
                link,
                muni.title() or "Catalonia",
                "ES",
                label,
                "jpg",
            ])
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def fetch_norway() -> Tuple[str, List[List[Any]]]:
    label = "Statens vegvesen"
    base = "https://ogckart-sn1.atlas.vegvesen.no/ogc/features/v1/collections/datex_3_1:CctvSimple/items"
    rows: List[List[Any]] = []
    start_idx = 0
    matched = None
    try:
        while start_idx < 5000 and (matched is None or start_idx < matched):
            data = _get_json(f"{base}?limit=1000&startIndex={start_idx}&f=json", timeout=25)
            matched = int(data.get("numberMatched") or 0)
            feats = data.get("features") or []
            if not feats:
                break
            for f in feats:
                p = f.get("properties") or {}
                coords = (f.get("geometry") or {}).get("coordinates") or []
                img = p.get("stillImageUrl")
                cid = p.get("cameraId")
                if not cid or not img or len(coords) < 2:
                    continue
                avail = p.get("status.stillImageAvailability") or ""
                if avail and avail != "videoOrImagesAvailable":
                    continue
                lon, lat = float(coords[0]), float(coords[1])
                name = " — ".join(
                    s.strip() for s in [str(p.get("description") or ""), str(p.get("orientationDescription") or "")] if s.strip()
                ) or f"Norway Cam {cid}"
                rows.append([
                    f"no-{cid}",
                    name[:80],
                    round(lat, 5),
                    round(lon, 5),
                    img,
                    str(p.get("roadNumber") or "Norway"),
                    "NO",
                    label,
                    "jpg",
                ])
            start_idx += len(feats)
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def fetch_nzta() -> Tuple[str, List[List[Any]]]:
    label = "NZTA Waka Kotahi"
    try:
        data = _get_json("https://trafficnz.info/service/traffic/rest/4/cameras/all", timeout=25)
        cams = (data.get("response") or {}).get("camera") or []
        rows: List[List[Any]] = []
        for c in cams:
            if c.get("offline") is True:
                continue
            img = c.get("imageUrl")
            lat = c.get("latitude")
            lon = c.get("longitude")
            if not img or lat is None or lon is None:
                continue
            img_url = img if img.startswith("http") else f"https://trafficnz.info{img}"
            name = " — ".join(
                s.strip() for s in [str(c.get("name") or ""), str(c.get("description") or "")] if s.strip()
            ) or f"NZ Cam {c.get('id')}"
            reg = c.get("region")
            city = reg.get("name") if isinstance(reg, dict) else (str(c.get("highway") or "New Zealand"))
            rows.append([
                f"nz-{c.get('id')}",
                name[:80],
                round(float(lat), 5),
                round(float(lon), 5),
                img_url,
                str(city or "New Zealand"),
                "NZ",
                label,
                "jpg",
            ])
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def fetch_drivebc() -> Tuple[str, List[List[Any]]]:
    label = "DriveBC"
    try:
        data = _get_json("https://www.drivebc.ca/api/webcams/", timeout=25)
        items = data if isinstance(data, list) else []
        rows: List[List[Any]] = []
        for c in items:
            if c.get("is_on") is False:
                continue
            cid = c.get("id")
            coords = (c.get("location") or {}).get("coordinates") or []
            if cid is None or len(coords) < 2:
                continue
            lon, lat = float(coords[0]), float(coords[1])
            if not _coord_in_country("CA", lat, lon):
                continue
            img_url = f"https://www.drivebc.ca/images/{cid}.jpg"
            name = str(c.get("name") or f"DriveBC Cam {cid}").strip()
            region = str(c.get("region_name") or "British Columbia").strip()
            rows.append([
                f"bc-{cid}",
                name[:80],
                round(lat, 5),
                round(lon, 5),
                img_url,
                region[:60],
                "CA",
                label,
                "jpg",
            ])
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def _check_https_image(url: str) -> bool:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "image/*"})
        with _safe_urlopen(req, timeout=8) as resp:
            ct = (resp.headers.get("Content-Type") or "").lower()
            return resp.status == 200 and ct.startswith("image/")
    except Exception:
        return False


def fetch_euskadi() -> Tuple[str, List[List[Any]]]:
    label = "Euskadi Traffic"
    rows: List[List[Any]] = []
    host_https_ok: Dict[str, bool] = {}
    try:
        page = 1
        total_pages = 1
        while page <= total_pages and page <= 30:
            data = _get_json(f"https://api.euskadi.eus/traffic/v1.0/cameras?page={page}", timeout=20)
            total_pages = int(data.get("totalPages") or 1)
            cams = data.get("cameras") or []
            if not cams:
                break
            for c in cams:
                raw_img = str(c.get("urlImage") or "").strip()
                if not raw_img:
                    continue
                img_url = "https://" + raw_img[len("http://"):] if raw_img.startswith("http://") else raw_img
                if not img_url.startswith("https://"):
                    continue
                host = urllib.parse.urlparse(img_url).netloc.lower()
                if not host:
                    continue
                if host not in host_https_ok:
                    host_https_ok[host] = _check_https_image(img_url)
                if not host_https_ok[host]:
                    continue
                try:
                    raw_lat = float(c.get("latitude"))
                    raw_lon = float(c.get("longitude"))
                except (TypeError, ValueError):
                    continue
                # Euskadi API returns UTM Zone 30N (EPSG:25830) meters when magnitude > 180
                if abs(raw_lat) > 90 or abs(raw_lon) > 180:
                    lat, lon = _utm30n_to_wgs84(raw_lon, raw_lat)
                else:
                    lat, lon = raw_lat, raw_lon
                if not _coord_in_country("ES", lat, lon):
                    continue
                cid = str(c.get("cameraId") or len(rows) + 1)
                name = str(c.get("cameraName") or "").strip() or f"Euskadi Cam {cid}"
                road = str(c.get("road") or "").strip()
                addr = str(c.get("address") or "Basque Country").strip()
                title = f"{road} · {name}" if road else name
                rows.append([
                    f"es-eus-{cid}",
                    title[:80],
                    round(lat, 5),
                    round(lon, 5),
                    img_url,
                    addr[:60],
                    "ES",
                    label,
                    "jpg",
                ])
            page += 1
        return label, rows
    except Exception as exc:
        print(f"[warn] {label} failed: {exc}")
        return label, []


def sync_les_verified() -> None:
    """Build compact verified CC-BY-4.0 Live-Environment-Streams bundle (`les_verified.json`)."""
    url = "https://raw.githubusercontent.com/william-ricchiuti/Live-Environment-Streams/main/streams.geojson"
    try:
        data = _get_json(url, timeout=30)
        features = data.get("features") or []
        rows: List[List[Any]] = []
        sources: Dict[str, int] = {}
        seen = set()
        for i, f in enumerate(features):
            p = f.get("properties") or {}
            coords = (f.get("geometry") or {}).get("coordinates") or []
            fam = str(p.get("source_family") or "")
            if fam not in VERIFIED_LES_FAMILIES or len(coords) < 2:
                continue
            stream_url = str(p.get("url") or "").strip()
            if not stream_url.startswith("https://"):
                continue
            lon, lat = float(coords[0]), float(coords[1])
            cc = str(p.get("country_code") or "").upper()
            if not _coord_in_country(cc, lat, lon):
                continue
            raw_type = str(p.get("url_type") or "").lower()
            if raw_type == "hls" or ".m3u8" in stream_url:
                mtype = "hls"
            elif raw_type == "mp4" or ".mp4" in stream_url:
                mtype = "mp4"
            elif raw_type == "mjpeg":
                mtype = "mjpeg"
            else:
                continue
            cid = f"les-{fam}-{i}"
            if cid in seen:
                continue
            seen.add(cid)
            name = str(p.get("name") or p.get("display_name") or "Live Stream").strip()[:90]
            city = str(p.get("display_name") or cc).strip()[:60]
            src_label = str(p.get("attribution") or fam).strip()[:60]
            rows.append([
                cid,
                name,
                round(lat, 5),
                round(lon, 5),
                stream_url,
                city,
                cc,
                src_label,
                mtype,
            ])
            sources[fam] = sources.get(fam, 0) + 1
        payload = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "count": len(rows),
            "license": "CC-BY-4.0 (Live-Environment-Streams)",
            "sources": dict(sorted(sources.items(), key=lambda kv: -kv[1])),
            "cams": rows,
        }
        LES_OUT_PATH.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {len(rows)} verified LES streams -> {LES_OUT_PATH} ({LES_OUT_PATH.stat().st_size / 1024:.1f} KB)")
    except Exception as exc:
        print(f"[warn] LES verified bundle failed: {exc}")


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    all_rows: List[List[Any]] = []
    sources: Dict[str, int] = {}
    seen = set()

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(fetch_cr511, spec) for spec in CR511_SITES]
        futs.append(ex.submit(fetch_norway))
        futs.append(ex.submit(fetch_nzta))
        futs.append(ex.submit(fetch_drivebc))
        futs.append(ex.submit(fetch_spain_catalonia))
        futs.append(ex.submit(fetch_euskadi))
        for fut in concurrent.futures.as_completed(futs):
            label, rows = fut.result()
            added = 0
            for row in rows:
                if row[0] in seen:
                    continue
                seen.add(row[0])
                all_rows.append(row)
                added += 1
            if added:
                sources[label] = added
            print(f"  {label:20s}: {added:5d}")

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "count": len(all_rows),
        "sources": dict(sorted(sources.items(), key=lambda kv: -kv[1])),
        "cams": all_rows,
    }
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    size_kb = OUT_PATH.stat().st_size / 1024
    print(f"Wrote {len(all_rows)} cameras -> {OUT_PATH} ({size_kb:.1f} KB)")
    sync_les_verified()


if __name__ == "__main__":
    main()
