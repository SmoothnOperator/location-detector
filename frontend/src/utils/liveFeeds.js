/**
 * 24/7 Live OSINT data & tile adapter for GeoDetector.
 * Features:
 * - Backend-first proxy queries (/api/layers, /api/radar/frames, /api/weather/metar)
 * - Dual IndexedDB + Memory SWR cache (`cacheStore.js`) with freshness telemetry
 * - 2026 API constraints respected: OpenSky budget-guarded proxy + adsb.lol fallback,
 *   RainViewer strictly past-2h Universal Blue scheme (2) maxZoom 7 (no nowcast/IR),
 *   NASA GIBS daily WMTS with date switcher, Cloudflare Radar + IODA notices,
 *   GDELT 2.0 deduplication & filtering, OurAirports + AviationWeather.gov METAR proxy.
 */

import { formatFreshness, swrFetch } from "./cacheStore.js";

export { formatFreshness };

const MAJOR_HUBS = [
  { name: "DEL — Indira Gandhi Intl", kind: "airport", lat: 28.5562, lon: 77.1 },
  { name: "BOM — Chhatrapati Shivaji Intl", kind: "airport", lat: 19.0896, lon: 72.8656 },
  { name: "BLR — Kempegowda Intl", kind: "airport", lat: 13.1986, lon: 77.7066 },
  { name: "DXB — Dubai Intl", kind: "airport", lat: 25.2532, lon: 55.3657 },
  { name: "SIN — Singapore Changi", kind: "airport", lat: 1.3644, lon: 103.9915 },
  { name: "LHR — London Heathrow", kind: "airport", lat: 51.47, lon: -0.4543 },
  { name: "CDG — Paris Charles de Gaulle", kind: "airport", lat: 49.0097, lon: 2.5479 },
  { name: "FRA — Frankfurt", kind: "airport", lat: 50.0379, lon: 8.5622 },
  { name: "AMS — Amsterdam Schiphol", kind: "airport", lat: 52.3105, lon: 4.7683 },
  { name: "IST — Istanbul Airport", kind: "airport", lat: 41.2753, lon: 28.7519 },
  { name: "HND — Tokyo Haneda", kind: "airport", lat: 35.5494, lon: 139.7798 },
  { name: "ICN — Seoul Incheon", kind: "airport", lat: 37.4602, lon: 126.4407 },
  { name: "HKG — Hong Kong Intl", kind: "airport", lat: 22.308, lon: 113.9185 },
  { name: "PEK — Beijing Capital", kind: "airport", lat: 40.0799, lon: 116.6031 },
  { name: "BKK — Bangkok Suvarnabhumi", kind: "airport", lat: 13.69, lon: 100.7501 },
  { name: "JFK — New York JFK", kind: "airport", lat: 40.6413, lon: -73.7781 },
  { name: "ATL — Atlanta Hartsfield", kind: "airport", lat: 33.6407, lon: -84.4277 },
  { name: "ORD — Chicago O'Hare", kind: "airport", lat: 41.9742, lon: -87.9073 },
  { name: "LAX — Los Angeles Intl", kind: "airport", lat: 33.9416, lon: -118.4085 },
  { name: "GRU — São Paulo Guarulhos", kind: "airport", lat: -23.4356, lon: -46.4731 },
  { name: "JNB — Johannesburg O.R. Tambo", kind: "airport", lat: -26.1367, lon: 28.2411 },
  { name: "CAI — Cairo Intl", kind: "airport", lat: 30.1219, lon: 31.4056 },
  { name: "SYD — Sydney Kingsford Smith", kind: "airport", lat: -33.9399, lon: 151.1753 },
  { name: "Port of Singapore", kind: "port", lat: 1.2644, lon: 103.822 },
  { name: "Port of Shanghai", kind: "port", lat: 31.2304, lon: 121.4737 },
  { name: "Port of Rotterdam", kind: "port", lat: 51.9244, lon: 4.4777 },
  { name: "Port of Antwerp", kind: "port", lat: 51.2602, lon: 4.4025 },
  { name: "Port of Busan", kind: "port", lat: 35.1028, lon: 129.0403 },
  { name: "Jebel Ali Port (Dubai)", kind: "port", lat: 24.9857, lon: 55.0273 },
  { name: "Nhava Sheva / JNPT (Mumbai)", kind: "port", lat: 18.9499, lon: 72.9502 },
  { name: "Port of Chennai", kind: "port", lat: 13.0844, lon: 80.2921 },
  { name: "Port of Los Angeles", kind: "port", lat: 33.7406, lon: -118.272 },
  { name: "Port of New York & NJ", kind: "port", lat: 40.6697, lon: -74.1422 },
  { name: "Port of Suez", kind: "port", lat: 29.9668, lon: 32.5498 },
  { name: "Port of Santos (Brazil)", kind: "port", lat: -23.9608, lon: -46.3336 },
  { name: "Port of Durban", kind: "port", lat: -29.8723, lon: 31.0292 },
];

const CURATED_METAR_AIRPORTS = [
  { icao: "VIDP", name: "Delhi Indira Gandhi Intl", lat: 28.5562, lon: 77.1 },
  { icao: "VABB", name: "Mumbai Chhatrapati Shivaji", lat: 19.0896, lon: 72.8656 },
  { icao: "VOBL", name: "Bengaluru Kempegowda", lat: 13.1986, lon: 77.7066 },
  { icao: "OMDB", name: "Dubai Intl", lat: 25.2532, lon: 55.3657 },
  { icao: "WSSS", name: "Singapore Changi", lat: 1.3644, lon: 103.9915 },
  { icao: "EGLL", name: "London Heathrow", lat: 51.47, lon: -0.4543 },
  { icao: "LFPG", name: "Paris Charles de Gaulle", lat: 49.0097, lon: 2.5479 },
  { icao: "EDDF", name: "Frankfurt Airport", lat: 50.0379, lon: 8.5622 },
  { icao: "KJFK", name: "New York JFK", lat: 40.6413, lon: -73.7781 },
  { icao: "KLAX", name: "Los Angeles Intl", lat: 33.9416, lon: -118.4085 },
  { icao: "RJTT", name: "Tokyo Haneda", lat: 35.5494, lon: 139.7798 },
  { icao: "YSSY", name: "Sydney Kingsford Smith", lat: -33.9399, lon: 151.1753 },
];

const WORLD_CAPITALS = [
  { city: "New Delhi", country: "India", lat: 28.6139, lon: 77.209, tz: "Asia/Kolkata" },
  { city: "Beijing", country: "China", lat: 39.9042, lon: 116.4074, tz: "Asia/Shanghai" },
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503, tz: "Asia/Tokyo" },
  { city: "Seoul", country: "South Korea", lat: 37.5665, lon: 126.978, tz: "Asia/Seoul" },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198, tz: "Asia/Singapore" },
  { city: "Bangkok", country: "Thailand", lat: 13.7563, lon: 100.5018, tz: "Asia/Bangkok" },
  { city: "Jakarta", country: "Indonesia", lat: -6.2088, lon: 106.8456, tz: "Asia/Jakarta" },
  { city: "Abu Dhabi", country: "UAE", lat: 24.4539, lon: 54.3773, tz: "Asia/Dubai" },
  { city: "Riyadh", country: "Saudi Arabia", lat: 24.7136, lon: 46.6753, tz: "Asia/Riyadh" },
  { city: "Ankara", country: "Turkey", lat: 39.9334, lon: 32.8597, tz: "Europe/Istanbul" },
  { city: "Moscow", country: "Russia", lat: 55.7558, lon: 37.6173, tz: "Europe/Moscow" },
  { city: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278, tz: "Europe/London" },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522, tz: "Europe/Paris" },
  { city: "Berlin", country: "Germany", lat: 52.52, lon: 13.405, tz: "Europe/Berlin" },
  { city: "Rome", country: "Italy", lat: 41.9028, lon: 12.4964, tz: "Europe/Rome" },
  { city: "Madrid", country: "Spain", lat: 40.4168, lon: -3.7038, tz: "Europe/Madrid" },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357, tz: "Africa/Cairo" },
  { city: "Nairobi", country: "Kenya", lat: -1.2921, lon: 36.8219, tz: "Africa/Nairobi" },
  { city: "Pretoria", country: "South Africa", lat: -25.7479, lon: 28.2293, tz: "Africa/Johannesburg" },
  { city: "Abuja", country: "Nigeria", lat: 9.0765, lon: 7.3986, tz: "Africa/Lagos" },
  { city: "Washington, D.C.", country: "United States", lat: 38.9072, lon: -77.0369, tz: "America/New_York" },
  { city: "Ottawa", country: "Canada", lat: 45.4215, lon: -75.6972, tz: "America/Toronto" },
  { city: "Mexico City", country: "Mexico", lat: 19.4326, lon: -99.1332, tz: "America/Mexico_City" },
  { city: "Brasília", country: "Brazil", lat: -15.7975, lon: -47.8919, tz: "America/Sao_Paulo" },
  { city: "Buenos Aires", country: "Argentina", lat: -34.6037, lon: -58.3816, tz: "America/Argentina/Buenos_Aires" },
  { city: "Canberra", country: "Australia", lat: -35.2809, lon: 149.13, tz: "Australia/Sydney" },
  { city: "Wellington", country: "New Zealand", lat: -41.2865, lon: 174.7762, tz: "Pacific/Auckland" },
  { city: "Islamabad", country: "Pakistan", lat: 33.6844, lon: 73.0479, tz: "Asia/Karachi" },
  { city: "Dhaka", country: "Bangladesh", lat: 23.8103, lon: 90.4125, tz: "Asia/Dhaka" },
  { city: "Colombo", country: "Sri Lanka", lat: 6.9271, lon: 79.8612, tz: "Asia/Colombo" },
  { city: "Kathmandu", country: "Nepal", lat: 27.7172, lon: 85.324, tz: "Asia/Kathmandu" },
];

const ORBITAL_CATALOG = [
  { id: "CSS-48274", name: "TIANGONG", period_min: 91.5, inclination_deg: 41.5, phase: 1.1, altitude_km: 390 },
  { id: "HST-20580", name: "HUBBLE", period_min: 95.4, inclination_deg: 28.5, phase: 2.4, altitude_km: 535 },
  { id: "NOAA20-43013", name: "NOAA-20", period_min: 101.4, inclination_deg: 98.7, phase: 0.6, altitude_km: 824 },
  { id: "GPS-39741", name: "GPS-IIF-6", period_min: 718.0, inclination_deg: 55.0, phase: 3.8, altitude_km: 20200 },
  { id: "STARLINK-1", name: "STARLINK-A", period_min: 95.2, inclination_deg: 53.2, phase: 4.7, altitude_km: 550 },
  { id: "STARLINK-2", name: "STARLINK-B", period_min: 95.2, inclination_deg: 53.2, phase: 1.9, altitude_km: 550 },
];

const FALLBACK_CABLES = [
  { name: "TAT-14 (Transatlantic)", color: "#38bdf8", coords: [[40.7, -74.0], [45.0, -45.0], [50.8, -1.0]] },
  { name: "SEA-ME-WE 5", color: "#10b981", coords: [[43.3, 5.4], [31.2, 30.0], [12.8, 45.0], [19.0, 72.8], [1.3, 103.8]] },
  { name: "FASTER (Transpacific)", color: "#c084fc", coords: [[35.5, 140.0], [38.0, 175.0], [44.0, -124.0]] },
  { name: "SAFE (Africa-India)", color: "#f59e0b", coords: [[-33.9, 18.4], [-20.2, 57.5], [10.0, 76.2]] },
];

export const MARITIME_CHOKEPOINTS = [
  { id: "malacca", name: "Strait of Malacca", lat: 2.5, lon: 101.2, kind: "strait", source: "curated-chokepoints" },
  { id: "suez", name: "Suez Canal", lat: 30.5852, lon: 32.2654, kind: "canal", source: "curated-chokepoints" },
  { id: "hormuz", name: "Strait of Hormuz", lat: 26.5667, lon: 56.25, kind: "strait", source: "curated-chokepoints" },
  { id: "bab-el-mandeb", name: "Bab el-Mandeb", lat: 12.58, lon: 43.33, kind: "strait", source: "curated-chokepoints" },
  { id: "panama", name: "Panama Canal", lat: 9.1012, lon: -79.6967, kind: "canal", source: "curated-chokepoints" },
  { id: "english-channel", name: "English Channel", lat: 50.85, lon: 1.35, kind: "lane", source: "curated-chokepoints" },
  { id: "gibraltar", name: "Strait of Gibraltar", lat: 35.98, lon: -5.45, kind: "strait", source: "curated-chokepoints" },
  { id: "bosphorus", name: "Bosphorus Strait", lat: 41.12, lon: 29.08, kind: "strait", source: "curated-chokepoints" },
  { id: "south-china-sea", name: "South China Sea Lane", lat: 14.5, lon: 114.5, kind: "lane", source: "curated-chokepoints" },
  { id: "cape-good-hope", name: "Cape of Good Hope", lat: -34.35, lon: 18.47, kind: "cape", source: "curated-chokepoints" },
];

export const WEATHER_STATIONS = [
  { city: "New Delhi", lat: 28.61, lon: 77.21 },
  { city: "Mumbai", lat: 19.08, lon: 72.88 },
  { city: "London", lat: 51.51, lon: -0.13 },
  { city: "Paris", lat: 48.86, lon: 2.35 },
  { city: "New York", lat: 40.71, lon: -74.01 },
  { city: "Los Angeles", lat: 34.05, lon: -118.24 },
  { city: "Tokyo", lat: 35.68, lon: 139.65 },
  { city: "Singapore", lat: 1.35, lon: 103.82 },
  { city: "Sydney", lat: -33.87, lon: 151.21 },
  { city: "Cairo", lat: 30.04, lon: 31.24 },
  { city: "Johannesburg", lat: -26.2, lon: 28.04 },
  { city: "São Paulo", lat: -23.55, lon: -46.63 },
];

export const GIBS_PRODUCTS = [
  { id: "MODIS_Terra_CorrectedReflectance_TrueColor", label: "MODIS Terra True Color" },
  { id: "VIIRS_SNPP_CorrectedReflectance_TrueColor", label: "VIIRS SNPP True Color" },
  { id: "VIIRS_NOAA20_CorrectedReflectance_TrueColor", label: "VIIRS NOAA-20 True Color" },
];

const GOOGLE_TILE_HOSTS = [
  "mt0.google.com",
  "mt1.google.com",
  "mt2.google.com",
  "mt3.google.com",
];

/**
 * Resolve Google Maps / Google Earth tile layer parameter (`lyrs`) for basemap skins.
 * - hybrid: Google Earth satellite imagery + crisp roads, streets, buildings, areas & cities (`y`),
 *           or pure satellite imagery (`s`) when earth labels are toggled off.
 * - satellite: pure Google Earth satellite imagery (`s`).
 * - streets: Google Maps streets, roads, buildings, areas & cities (`m`).
 */
export function getGoogleLyrs(globeSkin = "hybrid", showEarthLabels = true) {
  if (globeSkin === "satellite") return "s";
  if (globeSkin === "streets") return "m";
  if (globeSkin === "hybrid") return showEarthLabels ? "y" : "s";
  return null;
}

export function buildGoogleTileUrlFn(
  globeSkin = "hybrid",
  showEarthLabels = true,
  hiDpi = true
) {
  const lyrs = getGoogleLyrs(globeSkin, showEarthLabels);
  if (!lyrs) return null;
  const scaleParam = hiDpi ? "&scale=2" : "";
  return (x, y, l) => {
    const host = GOOGLE_TILE_HOSTS[((x + y) & 3)];
    return `https://${host}/vt/lyrs=${lyrs}&hl=en&x=${x}&y=${y}&z=${l}${scaleParam}`;
  };
}

export function buildGoogleLeafletTileUrl(
  globeSkin = "hybrid",
  showEarthLabels = true,
  hiDpi = true
) {
  const lyrs = getGoogleLyrs(globeSkin, showEarthLabels);
  if (!lyrs) return null;
  const scaleParam = hiDpi ? "&scale=2" : "";
  return `https://mt{s}.google.com/vt/lyrs=${lyrs}&hl=en&x={x}&y={y}&z={z}${scaleParam}`;
}

export function buildGibsTileUrl(productId = "MODIS_Terra_CorrectedReflectance_TrueColor", dateStr = "latest") {
  const layer = GIBS_PRODUCTS.some((p) => p.id === productId)
    ? productId
    : "MODIS_Terra_CorrectedReflectance_TrueColor";
  const cleanDate = String(dateStr || "latest").trim();
  const useDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate) ? `${cleanDate}/` : "";
  return (x, y, l) =>
    `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${useDate}GoogleMapsCompatible_Level9/${l}/${y}/${x}.jpg`;
}

const LAYER_TTL_MS = {
  flights: 180_000,
  mil_flights: 60_000,
  metar: 180_000,
  satellites: 20_000,
  earthquakes: 120_000,
  wildfires: 300_000,
  disasters: 300_000,
  news: 180_000,
  outages: 300_000,
  weather_grid: 300_000,
  air_quality: 600_000,
  space_weather: 300_000,
  cables: 3_600_000,
  landing_points: 3_600_000,
  ixps: 3_600_000,
  power_plants: 3_600_000,
  countries: 86_400_000,
  cities: 21_600_000,
  hubs: 3_600_000,
  capitals: 21_600_000,
  maritime: 3_600_000,
  cctv: 3_600_000,
  live_news: 180_000,
};

function _toDmsPart(val, pos, neg) {
  const hemi = val >= 0 ? pos : neg;
  const abs = Math.abs(Number(val) || 0);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60;
  return `${deg}°${String(min).padStart(2, "0")}'${sec.toFixed(1).padStart(4, "0")}"${hemi}`;
}

export function formatDms(lat, lon) {
  return `${_toDmsPart(lat, "N", "S")} ${_toDmsPart(lon, "E", "W")}`;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function approxOrbit(sat, nowSec) {
  const omega = (2 * Math.PI) / ((sat.period_min || 95) * 60);
  const theta = omega * nowSec + (sat.phase || 0);
  const inc = ((sat.inclination_deg || 51.6) * Math.PI) / 180;
  const lat = (Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(theta)))) * 180) / Math.PI;
  const earthRot = (nowSec / 86400) * 360;
  const lonRaw = (Math.atan2(Math.cos(inc) * Math.sin(theta), Math.cos(theta)) * 180) / Math.PI - earthRot;
  const lon = ((((lonRaw + 180) % 360) + 360) % 360) - 180;
  return {
    id: sat.id,
    name: sat.name,
    lat: Number(lat.toFixed(3)),
    lon: Number(lon.toFixed(3)),
    altitude_km: sat.altitude_km,
    inclination_deg: sat.inclination_deg,
    period_min: sat.period_min,
    _phase_rad: theta,
    _base_lon: Number(lon.toFixed(3)),
    _epoch_ts: nowSec,
    source: "propagated",
  };
}

export function getApiBase() {
  const saved = typeof window !== "undefined" ? localStorage.getItem("geodetector_api_base") : "";
  return (saved || import.meta.env.VITE_API_BASE || "").replace(/\/+$/, "");
}

async function fetchJsonSafe(url, timeoutMs = 7500) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

async function fetchTextSafe(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(id);
  }
}

let _nePlacesCache = null;
export async function fetchNaturalEarthPlaces() {
  if (_nePlacesCache) return _nePlacesCache;
  try {
    const data = await fetchJsonSafe(
      "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson",
      12000
    );
    const items = (data?.features || [])
      .filter((f) => f.geometry?.type === "Point" && f.properties?.name)
      .map((f) => ({
        name: f.properties.nameascii || f.properties.name,
        country_code: f.properties.iso_a2 || "",
        lat: Number(f.geometry.coordinates[1]),
        lon: Number(f.geometry.coordinates[0]),
        population: Number(f.properties.pop_max || 0),
        scalerank: Number(f.properties.scalerank ?? 8),
        is_capital: Number(f.properties.adm0cap || 0) === 1,
      }))
      .sort((a, b) => b.population - a.population);
    _nePlacesCache = items;
    return items;
  } catch {
    return [];
  }
}

let _allBordersCache = null;
export async function fetchAllCountryBorders() {
  if (_allBordersCache) return _allBordersCache;
  try {
    const data = await fetchJsonSafe(
      "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson",
      10000
    );
    _allBordersCache = data?.features || [];
    return _allBordersCache;
  } catch {
    return [];
  }
}

let _stateBordersCache = null;
export async function fetchStateBorderLines() {
  if (_stateBordersCache) return _stateBordersCache;
  try {
    const data = await fetchJsonSafe(
      "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces_lines.geojson",
      12000
    );
    _stateBordersCache = data?.features || [];
    return _stateBordersCache;
  } catch {
    return [];
  }
}

const GDELT_THEMES = {
  all: "earthquake OR flood OR storm OR wildfire OR protest OR aviation OR outage",
  protest: "protest OR demonstration OR strike OR unrest",
  conflict: "conflict OR airstrike OR shelling OR ceasefire OR military",
  disaster: "earthquake OR flood OR hurricane OR cyclone OR wildfire OR tsunami",
  aviation: "airport OR airspace OR flight diversion OR aviation OR runway",
};

function dedupeGdeltClient(items, cellDeg = 0.45) {
  const buckets = new Map();
  const sorted = [...items].sort((a, b) => (b.count || 1) - (a.count || 1));
  for (const it of sorted) {
    const norm = String(it.name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .slice(0, 32);
    const key = `${Math.round(it.lat / cellDeg)}:${Math.round(it.lon / cellDeg)}:${norm}`;
    if (!buckets.has(key)) buckets.set(key, it);
  }
  return Array.from(buckets.values());
}

async function fetchLayerDirectOrBackend(layerId, options = {}) {
  const base = getApiBase();
  const params = new URLSearchParams();
  if (layerId === "news") {
    if (options.theme) params.set("theme", options.theme);
    if (options.query) params.set("query", options.query);
    if (options.minCount) params.set("min_count", String(options.minCount));
  }
  if (layerId === "flights" && options.bbox) {
    params.set("lamin", String(options.bbox[0]));
    params.set("lomin", String(options.bbox[1]));
    params.set("lamax", String(options.bbox[2]));
    params.set("lomax", String(options.bbox[3]));
  }
  const qs = params.toString() ? `?${params.toString()}` : "";

  // 1. Try local/configured FastAPI server proxy first (prevents browser quota exhaustion)
  try {
    const data = await fetchJsonSafe(`${base}/api/layers/${layerId}${qs}`, 6500);
    if (data && Array.isArray(data.items)) {
      if (data.items.length > 0 || data.notice) {
        return {
          items: data.items,
          source: data.source || "backend",
          status: data.status || "live",
          cached: Boolean(data.cached),
          rateLimited: Boolean(data.rate_limited),
          attribution: data.attribution || "",
          fetchedAt: data.fetched_at || Date.now(),
          notice: data.notice || null,
          aisConfigured: Boolean(data.ais_configured),
        };
      }
    }
  } catch {
    // Fall through to browser direct adapters when hosted statically
  }

  // 2. Direct CORS-enabled browser adapters
  const nowTs = Date.now();
  if (layerId === "hubs") {
    return {
      items: MAJOR_HUBS,
      source: "builtin",
      status: "live",
      attribution: "OurAirports / Curated Hubs",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "capitals") {
    return {
      items: WORLD_CAPITALS,
      source: "builtin",
      status: "live",
      attribution: "GeoNames / Built-in Capitals",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "cities") {
    const ne = await fetchNaturalEarthPlaces();
    return {
      items: ne.slice(0, 400),
      source: ne.length ? "natural-earth-direct" : "empty",
      status: ne.length ? "live" : "degraded",
      attribution: "Natural Earth Populated Places",
      fetchedAt: nowTs,
      notice: ne.length ? null : "Could not load Natural Earth places.",
    };
  }
  if (layerId === "countries") {
    const [raw, pops] = await Promise.all([fetchCountriesRaw(), fetchWbBulkPopulation()]);
    const items = raw
      .filter((c) => c.cca2 && c.name?.common && Array.isArray(c.latlng) && c.latlng.length >= 2)
      .map((c) => ({
        iso2: String(c.cca2).toUpperCase(),
        iso3: String(c.cca3 || "").toUpperCase(),
        name: c.name.common,
        capital: Array.isArray(c.capital) && c.capital[0] ? c.capital[0] : "",
        lat: Number(c.latlng[0]),
        lon: Number(c.latlng[1]),
        population: pops[String(c.cca3 || "").toUpperCase()] ?? null,
        region: c.region || "",
        flag_emoji: c.flag || "",
        flag_url: `https://flagcdn.com/w80/${String(c.cca2).toLowerCase()}.png`,
        source: "mledoze+worldbank-direct",
      }))
      .sort((a, b) => (b.population || -1) - (a.population || -1));
    return {
      items,
      source: "mledoze-direct",
      status: "live",
      attribution: "World Bank + mledoze/countries",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "maritime") {
    return {
      items: MARITIME_CHOKEPOINTS,
      source: "curated-chokepoints",
      status: "live",
      attribution: "UN/LOCODE & Strategic Chokepoints",
      fetchedAt: nowTs,
      aisConfigured: false,
      notice: "Live AIS stream requires AISSTREAM_API_KEY on backend; showing chokepoints.",
    };
  }
  if (layerId === "cctv") {
    return {
      items: PUBLIC_CCTV_FEEDS,
      source: "public-directory",
      status: "live",
      attribution: "Public Webcam Directory",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "weather_grid") {
    const lats = WEATHER_STATIONS.map((s) => s.lat).join(",");
    const lons = WEATHER_STATIONS.map((s) => s.lon).join(",");
    const raw = await fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation`,
      8000
    );
    const rows = Array.isArray(raw) ? raw : [raw];
    const items = WEATHER_STATIONS.map((st, idx) => {
      const cur = rows[idx]?.current || {};
      return {
        city: st.city,
        lat: st.lat,
        lon: st.lon,
        temp_c: cur.temperature_2m,
        wind_kmh: cur.wind_speed_10m,
        wind_dir_deg: cur.wind_direction_10m,
        precip_mm: cur.precipitation,
        source: "open-meteo-direct",
      };
    });
    return {
      items,
      source: "open-meteo-direct",
      status: "live",
      attribution: "Open-Meteo Live Weather",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "air_quality") {
    const lats = WEATHER_STATIONS.map((s) => s.lat).join(",");
    const lons = WEATHER_STATIONS.map((s) => s.lon).join(",");
    const raw = await fetchJsonSafe(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lons}&current=pm2_5,pm10,european_aqi,us_aqi`,
      8000
    );
    const rows = Array.isArray(raw) ? raw : [raw];
    const items = WEATHER_STATIONS.map((st, idx) => {
      const cur = rows[idx]?.current || {};
      return {
        city: st.city,
        lat: st.lat,
        lon: st.lon,
        pm2_5: cur.pm2_5,
        pm10: cur.pm10,
        european_aqi: cur.european_aqi,
        us_aqi: cur.us_aqi,
        source: "open-meteo-aq-direct",
      };
    });
    return {
      items,
      source: "open-meteo-aq-direct",
      status: "live",
      attribution: "Open-Meteo Air Quality",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "metar") {
    // AviationWeather.gov is CORS-restricted in browsers; degrade gracefully to Open-Meteo conditions at airport stations
    const lats = CURATED_METAR_AIRPORTS.map((a) => a.lat).join(",");
    const lons = CURATED_METAR_AIRPORTS.map((a) => a.lon).join(",");
    try {
      const raw = await fetchJsonSafe(
        `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m,wind_speed_10m,wind_direction_10m,visibility`,
        8000
      );
      const rows = Array.isArray(raw) ? raw : [raw];
      const items = CURATED_METAR_AIRPORTS.map((ap, i) => {
        const cur = rows[i]?.current || {};
        const visMi = cur.visibility != null ? Number((cur.visibility / 1609.34).toFixed(1)) : 10;
        return {
          id: ap.icao,
          icao: ap.icao,
          name: ap.name,
          lat: ap.lat,
          lon: ap.lon,
          temp_c: cur.temperature_2m,
          wind_dir_deg: cur.wind_direction_10m,
          wind_kt: cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m * 0.539957) : null,
          visibility: visMi,
          flt_cat: visMi < 3 ? "IFR" : visMi <= 5 ? "MVFR" : "VFR",
          raw: `OPEN-METEO FALLBACK ${ap.icao}`,
          source: "open-meteo-airport-fallback",
        };
      });
      return {
        items,
        source: "open-meteo-airport-fallback",
        status: "degraded",
        attribution: "OurAirports + AviationWeather.gov (Proxy needed) / Open-Meteo",
        fetchedAt: nowTs,
        notice: "AviationWeather.gov requires FastAPI server proxy for full METAR; showing Open-Meteo hub conditions.",
      };
    } catch {
      return {
        items: [],
        source: "unavailable",
        status: "degraded",
        attribution: "OurAirports + AviationWeather.gov",
        fetchedAt: nowTs,
        notice: "METAR station feed unavailable without FastAPI proxy.",
      };
    }
  }
  if (layerId === "space_weather") {
    let kpVal = null;
    try {
      const kpRows = await fetchJsonSafe("https://services.swpc.noaa.gov/json/planetary_k_index_1m.json", 6000);
      if (Array.isArray(kpRows) && kpRows.length) {
        const last = kpRows[kpRows.length - 1];
        kpVal = last.estimated_kp ?? last.kp_index ?? null;
      }
    } catch {
      // Optional
    }
    const raw = await fetchJsonSafe("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json", 9000);
    const hot = (raw?.coordinates || [])
      .filter((c) => c.length >= 3 && Number(c[2]) >= 12)
      .sort((a, b) => Number(b[2]) - Number(a[2]));
    const maxPts = 420;
    const step = Math.max(1, Math.floor(hot.length / maxPts));
    const items = hot
      .filter((_, i) => i % step === 0)
      .slice(0, maxPts)
      .map(([lonRaw, latRaw, prob]) => ({
        lat: Number(latRaw),
        lon: Number(lonRaw) > 180 ? Number(lonRaw) - 360 : Number(lonRaw),
        aurora_prob: Number(prob),
        kp_index: kpVal,
        source: "noaa-swpc-direct",
      }));
    return {
      items,
      source: "noaa-swpc-direct",
      status: "live",
      attribution: "NOAA SWPC OVATION",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "live_news") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson",
      7000
    );
    const items = (raw.features || []).slice(0, 20).map((f) => ({
      id: f.id,
      title: f.properties?.title || f.properties?.place || "Significant global event",
      summary: `Magnitude ${f.properties?.mag ?? "?"} event reported via USGS.`,
      link: f.properties?.url || "",
      published: f.properties?.time ? new Date(f.properties.time).toUTCString() : "",
      source: "usgs-significant",
      location: f.properties?.place || "Global",
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      geocoded: true,
    }));
    return {
      items,
      source: "usgs-significant",
      status: "degraded",
      attribution: "USGS Significant Events",
      fetchedAt: nowTs,
      notice: "RSS headlines require backend proxy; showing USGS Significant Events.",
    };
  }
  if (layerId === "earthquakes") {
    const raw = await fetchJsonSafe("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson");
    const items = (raw.features || []).slice(0, 65).map((f) => ({
      id: f.id,
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      mag: f.properties?.mag,
      place: f.properties?.place || "Unknown",
    }));
    return {
      items,
      source: "usgs-direct",
      status: "live",
      attribution: "USGS Earthquake Hazards Program",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "news") {
    const cleanTheme = String(options.theme || "all").toLowerCase();
    const qExpr = String(options.query || "").trim() || GDELT_THEMES[cleanTheme] || GDELT_THEMES.all;
    const minCount = Math.max(1, Number(options.minCount || 1));
    try {
      const gdeltUrl =
        "https://api.gdeltproject.org/api/v2/geo/geo?" +
        new URLSearchParams({
          query: qExpr,
          mode: "PointData",
          format: "GeoJSON",
          timespan: "24h",
        }).toString();
      const raw = await fetchJsonSafe(gdeltUrl, 5500);
      const filtered = (raw.features || [])
        .map((f) => ({
          name: f.properties?.name || "Global incident",
          count: Number(f.properties?.count || 1),
          lat: Number(f.geometry?.coordinates?.[1]),
          lon: Number(f.geometry?.coordinates?.[0]),
          theme: cleanTheme,
          source: "gdelt-2.0-direct",
        }))
        .filter((it) => Number.isFinite(it.lat) && Number.isFinite(it.lon) && it.count >= minCount);
      const deduped = dedupeGdeltClient(filtered).slice(0, 60);
      if (deduped.length > 0) {
        return {
          items: deduped,
          source: "gdelt-2.0-direct",
          status: "live",
          attribution: "GDELT Project 2.0 GEO API",
          fetchedAt: nowTs,
        };
      }
    } catch {
      // Fallback below
    }
    const raw = await fetchJsonSafe("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson");
    const items = (raw.features || []).slice(0, 30).map((f) => ({
      name: f.properties?.title || f.properties?.place || "Significant event",
      count: Number(f.properties?.felt || 1),
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      theme: "disaster",
      source: "usgs-significant",
    }));
    return {
      items,
      source: "usgs-significant",
      status: "degraded",
      attribution: "USGS Significant Events (GDELT fallback)",
      fetchedAt: nowTs,
      notice: "GDELT 2.0 GEO API timed out; showing USGS Significant Events.",
    };
  }
  if (layerId === "wildfires" || layerId === "disasters") {
    const raw = await fetchJsonSafe("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=65");
    const items = [];
    for (const ev of raw.events || []) {
      const latest = ev.geometry?.[ev.geometry.length - 1];
      if (latest?.type === "Point" && latest.coordinates?.length >= 2) {
        items.push({
          id: ev.id,
          title: ev.title || "Natural event",
          category: ev.categories?.[0]?.title || "Event",
          alert_level: "Open",
          lon: Number(latest.coordinates[0]),
          lat: Number(latest.coordinates[1]),
          source: "nasa-eonet-direct",
        });
      }
    }
    return {
      items,
      source: "nasa-eonet-direct",
      status: "live",
      attribution: layerId === "disasters" ? "NASA EONET (ReliefWeb v2 requires backend)" : "NASA EONET",
      fetchedAt: nowTs,
      notice:
        layerId === "disasters"
          ? "ReliefWeb API v2 requires server env RELIEFWEB_APPNAME; showing open NASA EONET hazards."
          : null,
    };
  }
  if (layerId === "satellites") {
    const items = [];
    try {
      const raw = await fetchJsonSafe("https://api.wheretheiss.at/v1/satellites/25544", 5000);
      items.push({
        id: "ISS-25544",
        name: "ISS (ZARYA)",
        lat: Number(raw.latitude),
        lon: Number(raw.longitude),
        altitude_km: Math.round(Number(raw.altitude || 408) * 10) / 10,
        inclination_deg: 51.64,
        period_min: 92.8,
        source: "live-iss",
      });
    } catch {
      // Keep propagated constellation even if ISS rate-limits
    }
    const nowSec = Date.now() / 1000;
    for (const sat of ORBITAL_CATALOG) {
      items.push(approxOrbit(sat, nowSec));
    }
    return {
      items,
      source: "orbital-direct",
      status: "live",
      attribution: "WhereTheISS + Orbital Catalog",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "flights") {
    // Do NOT aggressively poll OpenSky from browser (400/day anon limit) -> use adsb.lol open feed directly
    const raw = await fetchJsonSafe("https://api.adsb.lol/v2/mil", 8000);
    const items = (raw.ac || [])
      .filter((a) => typeof a.lat === "number" && typeof a.lon === "number")
      .slice(0, 110)
      .map((a) => ({
        id: a.hex,
        callsign: String(a.flight || a.r || a.hex || "ADS-B").trim(),
        reg: String(a.r || "").trim(),
        aircraft_type: String(a.t || "").trim(),
        lat: Number(a.lat),
        lon: Number(a.lon),
        altitude_m: Math.round(Number(typeof a.alt_baro === "number" ? a.alt_baro : 0) * 0.3048),
        velocity_ms: Math.round(Number(a.gs || 0) * 0.514444 * 10) / 10,
        source: "adsb.lol-direct",
      }));
    return {
      items,
      source: "adsb.lol-direct",
      status: "degraded",
      attribution: "adsb.lol Open ADS-B",
      fetchedAt: nowTs,
      notice: "OpenSky polling disabled in static browser mode to protect 400/day quota; showing adsb.lol open aircraft.",
    };
  }
  if (layerId === "mil_flights") {
    const raw = await fetchJsonSafe("https://api.adsb.lol/v2/mil", 8000);
    const items = (raw.ac || [])
      .filter((a) => typeof a.lat === "number" && typeof a.lon === "number")
      .slice(0, 110)
      .map((a) => ({
        id: a.hex,
        callsign: String(a.flight || a.r || a.hex || "MIL").trim(),
        reg: String(a.r || "").trim(),
        aircraft_type: String(a.t || "").trim(),
        lat: Number(a.lat),
        lon: Number(a.lon),
        altitude_m: Math.round(Number(typeof a.alt_baro === "number" ? a.alt_baro : 0) * 0.3048),
        velocity_ms: Math.round(Number(a.gs || 0) * 0.514444 * 10) / 10,
        source: "adsb.lol-direct",
      }));
    return {
      items,
      source: "adsb.lol-direct",
      status: "live",
      attribution: "adsb.lol Open ADS-B",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "cables") {
    try {
      const raw = await fetchJsonSafe("https://www.submarinecablemap.com/api/v3/cable/cable-geo.json", 9500);
      const items = [];
      for (const feat of raw.features || []) {
        if (feat.geometry?.type !== "MultiLineString") continue;
        const lines = feat.geometry.coordinates || [];
        if (!lines.length) continue;
        const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), lines[0]);
        if (longest.length < 4) continue;
        const step = Math.max(1, Math.floor(longest.length / 24));
        const coords = longest.filter((_, i) => i % step === 0).map((pt) => [pt[1], pt[0]]);
        items.push({
          id: feat.properties?.id || feat.properties?.name,
          name: feat.properties?.name || "Submarine Cable",
          color: feat.properties?.color || "#38bdf8",
          coords,
        });
        if (items.length >= 75) break;
      }
      if (items.length > 0) {
        return {
          items,
          source: "telegeography-direct",
          status: "live",
          attribution: "TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
          fetchedAt: nowTs,
        };
      }
    } catch {
      // Fallback below
    }
    return {
      items: FALLBACK_CABLES,
      source: "fallback-cables",
      status: "degraded",
      attribution: "TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
      fetchedAt: nowTs,
      notice: "TeleGeography GeoJSON blocked/offline; showing major transoceanic backbone cables.",
    };
  }
  if (layerId === "landing_points") {
    const raw = await fetchJsonSafe("https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json", 9500);
    const items = (raw.features || [])
      .filter((f) => f.geometry?.type === "Point" && !f.properties?.is_tbd)
      .slice(0, 500)
      .map((f) => ({
        id: f.properties?.id,
        name: f.properties?.name || "Landing Point",
        lat: Number(f.geometry.coordinates[1]),
        lon: Number(f.geometry.coordinates[0]),
        source: "telegeography-direct",
      }));
    return {
      items,
      source: "telegeography-direct",
      status: "live",
      attribution: "TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
      fetchedAt: nowTs,
    };
  }
  if (layerId === "outages") {
    try {
      const now = Math.floor(Date.now() / 1000);
      const [ioda, countries] = await Promise.all([
        fetchJsonSafe(
          `https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?entityType=country&from=${now - 86400}&until=${now}&limit=100`,
          8000
        ),
        fetchCountriesRaw(),
      ]);
      const byIso2 = new Map();
      for (const c of countries) {
        if (c.cca2 && Array.isArray(c.latlng) && c.latlng.length >= 2) {
          byIso2.set(String(c.cca2).toUpperCase(), c);
        }
      }
      const seen = new Set();
      const items = [];
      for (const a of ioda?.data || []) {
        const code = String(a?.entity?.code || "").toUpperCase();
        const lvl = String(a?.level || "normal").toLowerCase();
        const c = byIso2.get(code);
        if (!c || lvl === "normal" || seen.has(code)) continue;
        seen.add(code);
        items.push({
          id: `ioda-${code}`,
          country: c.name?.common || code,
          iso2: code,
          lat: Number(c.latlng[0]),
          lon: Number(c.latlng[1]),
          level: lvl,
          datasource: a.datasource || "ioda",
          source: "ioda-direct",
        });
      }
      return {
        items,
        source: "ioda-direct",
        status: "live",
        attribution: "Georgia Tech IODA v2 (+ Cloudflare Radar via backend)",
        fetchedAt: nowTs,
        notice: "Cloudflare Radar requires CLOUDFLARE_RADAR_TOKEN on backend; showing Georgia Tech IODA alerts.",
      };
    } catch {
      return {
        items: [],
        source: "unavailable",
        status: "degraded",
        attribution: "Georgia Tech IODA v2",
        fetchedAt: nowTs,
        notice: "Internet outage feed temporarily unavailable.",
      };
    }
  }
  if (layerId === "power_plants") {
    try {
      const text = await fetchTextSafe(
        "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv",
        12000
      );
      const lines = text.split(/\r?\n/);
      const items = [];
      for (let i = 1; i < lines.length; i++) {
        const row = lines[i];
        if (!row) continue;
        const cols = row.split(",");
        if (cols.length < 8) continue;
        const cap = Number(cols[4]);
        const lat = Number(cols[5]);
        const lon = Number(cols[6]);
        if (!Number.isFinite(cap) || cap < 800 || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        items.push({
          id: cols[3],
          name: cols[2],
          country: cols[0],
          country_long: cols[1],
          capacity_mw: cap,
          lat,
          lon,
          primary_fuel: cols[7] || "Other",
          source: "wri-gppd-direct",
        });
        if (items.length >= 300) break;
      }
      return {
        items,
        source: "wri-gppd-direct",
        status: "live",
        attribution: "WRI Global Power Plant Database (CC BY 4.0)",
        fetchedAt: nowTs,
      };
    } catch {
      return {
        items: [],
        source: "unavailable",
        status: "degraded",
        attribution: "WRI Global Power Plant Database",
        fetchedAt: nowTs,
        notice: "Could not stream WRI Global Power Plant CSV.",
      };
    }
  }
  if (layerId === "ixps") {
    try {
      const raw = await fetchJsonSafe("https://www.peeringdb.com/api/fac?limit=200&status=ok", 8000);
      const items = (raw.data || [])
        .filter((f) => f.latitude != null && f.longitude != null)
        .map((f) => ({
          id: f.id,
          name: f.name,
          city: f.city || "",
          country: f.country || "",
          net_count: Number(f.net_count || 0),
          lat: Number(f.latitude),
          lon: Number(f.longitude),
          source: "peeringdb-direct",
        }));
      return {
        items,
        source: "peeringdb-direct",
        status: "live",
        attribution: "PeeringDB Global Facilities",
        fetchedAt: nowTs,
      };
    } catch {
      return {
        items: [],
        source: "unavailable",
        status: "degraded",
        attribution: "PeeringDB",
        fetchedAt: nowTs,
        notice: "PeeringDB rate-limited or CORS-blocked without backend proxy.",
      };
    }
  }
  return { items: [], source: "empty", status: "degraded", fetchedAt: nowTs };
}

export async function fetchLayerLive(layerId, options = {}) {
  const ttlMs = LAYER_TTL_MS[layerId] || 180_000;
  const subKey =
    layerId === "news"
      ? `${layerId}:${options.theme || "all"}:${options.query || ""}:${options.minCount || 1}`
      : layerId;

  return swrFetch(
    `layer:${subKey}`,
    () => fetchLayerDirectOrBackend(layerId, options),
    {
      ttlMs,
      staleTtlMs: Math.max(ttlMs * 4, 900_000),
      force: Boolean(options.force),
      onRevalidated: options.onRevalidated,
    }
  );
}

/**
 * RainViewer Weather Maps API (strictly past 2h of 10-min frames, Universal Blue scheme 2,
 * max zoom 7, cached 120s — never calls discontinued nowcast or satellite IR endpoints).
 */
export async function fetchRainRadarFrames(force = false) {
  return swrFetch(
    "radar:rainviewer:past",
    async () => {
      const base = getApiBase();
      try {
        const res = await fetchJsonSafe(`${base}/api/radar/frames`, 5500);
        if (res && Array.isArray(res.frames)) {
          return {
            host: res.host || "https://tilecache.rainviewer.com",
            frames: res.frames,
            colorScheme: res.color_scheme ?? 2,
            maxZoom: Math.min(7, res.max_zoom ?? 7),
            attribution: res.attribution || "RainViewer Weather Maps (Personal / Educational)",
            fetchedAt: res.fetched_at || Date.now(),
            notice: res.notice || null,
            status: res.frames.length > 0 ? "live" : "degraded",
          };
        }
      } catch {
        // Direct RainViewer API fallback (past frames only!)
      }
      const data = await fetchJsonSafe("https://api.rainviewer.com/public/weather-maps.json", 8000);
      const host = String(data?.host || "https://tilecache.rainviewer.com").replace(/\/+$/, "");
      const past = (data?.radar?.past || []).slice(-12).map((f) => ({
        time: f.time,
        path: f.path,
        host,
        kind: "past",
      }));
      return {
        host,
        frames: past,
        colorScheme: 2,
        maxZoom: 7,
        attribution: "RainViewer Weather Maps (Personal / Educational)",
        fetchedAt: Date.now(),
        notice: past.length ? null : "RainViewer returned zero recent radar frames.",
        status: past.length ? "live" : "degraded",
      };
    },
    { ttlMs: 120_000, staleTtlMs: 600_000, force }
  );
}

export async function fetchPointIntelLive(lat, lon) {
  const base = getApiBase();
  try {
    const info = await fetchJsonSafe(
      `${base}/api/point-intel?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`,
      4500
    );
    if (info && info.capital) return info;
  } catch {
    // Fallback
  }

  let best = WORLD_CAPITALS[0];
  let bestDist = Infinity;
  for (const c of WORLD_CAPITALS) {
    const d = haversineKm(lat, lon, c.lat, c.lon);
    if (d < bestDist) {
      best = c;
      bestDist = d;
    }
  }

  const approxTz = Math.round(lon / 15);
  const now = new Date();
  const local = new Date(now.getTime() + approxTz * 3600 * 1000);
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  const sign = approxTz >= 0 ? "+" : "";

  const dLat = 0.025;
  const [weather, airQuality, placeName, wiki, panoramax] = await Promise.all([
    fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_speed_10m,precipitation&timezone=auto`,
      5000
    )
      .then((d) =>
        d?.current
          ? {
              temp_c: d.current.temperature_2m,
              wind_kmh: d.current.wind_speed_10m,
              precip_mm: d.current.precipitation,
              elevation_m: d.elevation,
              timezone: d.timezone,
              utc_offset_seconds: d.utc_offset_seconds,
            }
          : null
      )
      .catch(() => null),
    fetchJsonSafe(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=pm2_5,european_aqi,us_aqi`,
      5000
    )
      .then((d) =>
        d?.current
          ? {
              pm2_5: d.current.pm2_5,
              european_aqi: d.current.european_aqi,
              us_aqi: d.current.us_aqi,
            }
          : null
      )
      .catch(() => null),
    fetchJsonSafe(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&format=json&zoom=10`,
      5000
    )
      .then((d) => {
        const a = d?.address || {};
        const parts = [a.city || a.town || a.village || a.county, a.state, a.country].filter(Boolean);
        return parts.join(", ") || d?.display_name || null;
      })
      .catch(() => null),
    fetchJsonSafe(
      `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat.toFixed(5)}|${lon.toFixed(5)}&gsradius=10000&gslimit=4&format=json&origin=*`,
      5000
    )
      .then((d) =>
        (d?.query?.geosearch || []).map((g) => ({
          name: g.title,
          kind: "wikipedia",
          lat: g.lat,
          lon: g.lon,
          url: `https://en.wikipedia.org/?curid=${g.pageid}`,
          source: "wikipedia",
        }))
      )
      .catch(() => []),
    fetchJsonSafe(
      `https://api.panoramax.xyz/api/search?limit=3&bbox=${(lon - dLat).toFixed(4)},${(lat - dLat).toFixed(4)},${(lon + dLat).toFixed(4)},${(lat + dLat).toFixed(4)}`,
      5000
    )
      .then((d) =>
        (d?.features || [])
          .filter((f) => f.assets?.thumb?.href)
          .map((f) => ({
            id: f.id,
            thumb_url: f.assets.thumb.href,
            hd_url: f.assets.hd?.href || f.assets.thumb.href,
            datetime: f.properties?.datetime || "",
          }))
      )
      .catch(() => []),
  ]);

  let resolvedTime = `${hh}:${mm}`;
  let resolvedOffset = `UTC${sign}${approxTz}`;
  const ianaTz = weather?.timezone || (bestDist < 500 ? best.tz : null);
  if (ianaTz) {
    try {
      resolvedTime = new Intl.DateTimeFormat("en-GB", {
        timeZone: ianaTz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(now);
      if (typeof weather?.utc_offset_seconds === "number") {
        const mins = Math.round(weather.utc_offset_seconds / 60);
        const s = mins >= 0 ? "+" : "-";
        const a = Math.abs(mins);
        resolvedOffset = `UTC${s}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
      }
    } catch {
      // Keep fallback
    }
  }

  return {
    lat: Number(lat.toFixed(5)),
    lon: Number(lon.toFixed(5)),
    dms: formatDms(lat, lon),
    capital: {
      nearest_capital: best.city,
      country: best.country,
      distance_km: Number(bestDist.toFixed(1)),
      timezone: ianaTz,
      approx_utc_offset: resolvedOffset,
      approx_local_time: resolvedTime,
    },
    weather,
    air_quality: airQuality,
    nearby_landmarks: wiki,
    street_imagery: panoramax,
    place_name: placeName,
  };
}

export async function fetchDatasetsCatalog() {
  const base = getApiBase();
  return fetchJsonSafe(`${base}/api/datasets/catalog`, 6000);
}

export async function syncGeoDatasets(includeIndiaFull = false) {
  const base = getApiBase();
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(
      `${base}/api/datasets/sync?include_india_full=${includeIndiaFull ? "true" : "false"}`,
      { method: "POST", signal: ctrl.signal }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

export function setApiBase(url) {
  if (typeof window === "undefined") return;
  const cleaned = String(url || "").trim().replace(/\/+$/, "");
  if (cleaned) localStorage.setItem("geodetector_api_base", cleaned);
  else localStorage.removeItem("geodetector_api_base");
}

export const PUBLIC_CCTV_FEEDS = [
  { id: "nyc-times-sq", name: "Times Square Live (NYC)", city: "New York", lat: 40.758, lon: -73.9855, url: "https://www.earthcam.com/usa/newyork/timessquare/", source: "public-directory" },
  { id: "london-abbey", name: "Abbey Road Crossing (London)", city: "London", lat: 51.532, lon: -0.1773, url: "https://www.earthcam.com/world/england/london/abbeyroad/", source: "public-directory" },
  { id: "tokyo-shibuya", name: "Shibuya Crossing (Tokyo)", city: "Tokyo", lat: 35.6595, lon: 139.7005, url: "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shibuya-crossing.html", source: "public-directory" },
  { id: "paris-eiffel", name: "Eiffel Tower Cam (Paris)", city: "Paris", lat: 48.8584, lon: 2.2945, url: "https://www.earthcam.com/world/france/paris/", source: "public-directory" },
  { id: "dubai-marina", name: "Dubai Marina Live", city: "Dubai", lat: 25.0805, lon: 55.1403, url: "https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai-marina.html", source: "public-directory" },
  { id: "venice-canal", name: "Grand Canal (Venice)", city: "Venice", lat: 45.438, lon: 12.3359, url: "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/canal-grande.html", source: "public-directory" },
  { id: "singapore-bay", name: "Marina Bay (Singapore)", city: "Singapore", lat: 1.2834, lon: 103.8607, url: "https://www.earthcam.com/world/singapore/", source: "public-directory" },
  { id: "sydney-harbour", name: "Sydney Harbour Live", city: "Sydney", lat: -33.8568, lon: 151.2153, url: "https://www.earthcam.com/world/australia/sydney/", source: "public-directory" },
];

export function getNearestCctv(lat, lon) {
  let best = PUBLIC_CCTV_FEEDS[0];
  let bestDist = Infinity;
  for (const cam of PUBLIC_CCTV_FEEDS) {
    const d = haversineKm(lat, lon, cam.lat, cam.lon);
    if (d < bestDist) {
      best = cam;
      bestDist = d;
    }
  }
  return { ...best, distance_km: Number(bestDist.toFixed(1)) };
}

export async function searchPlaceLive(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return [{ label: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon }];
    }
  }
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5`;
  const rows = await fetchJsonSafe(url, 6000);
  return (rows || []).map((r) => ({
    label: r.display_name,
    lat: Number(r.lat),
    lon: Number(r.lon),
  }));
}

let _countriesMetaCache = null;
let _wbPopCache = null;

async function fetchCountriesRaw() {
  if (_countriesMetaCache) return _countriesMetaCache;
  const data = await fetchJsonSafe(
    "https://raw.githubusercontent.com/mledoze/countries/master/countries.json",
    12000
  );
  _countriesMetaCache = Array.isArray(data) ? data : [];
  return _countriesMetaCache;
}

async function fetchWbBulkPopulation() {
  if (_wbPopCache) return _wbPopCache;
  try {
    const payload = await fetchJsonSafe(
      "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=350",
      8000
    );
    const rows = Array.isArray(payload) && payload[1] ? payload[1] : [];
    const map = {};
    for (const row of rows) {
      const code = String(row?.countryiso3code || "").toUpperCase();
      if (code && typeof row?.value === "number") map[code] = Math.round(row.value);
    }
    _wbPopCache = map;
    return map;
  } catch {
    return {};
  }
}

async function fetchWbIndicator(iso3, indicator) {
  if (!iso3) return { value: null, year: null };
  try {
    const payload = await fetchJsonSafe(
      `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${indicator}?format=json&mrnev=1`,
      6000
    );
    const rows = Array.isArray(payload) && payload[1] ? payload[1] : [];
    if (rows[0] && rows[0].value !== null && rows[0].value !== undefined) {
      return { value: Number(rows[0].value), year: String(rows[0].date || "") };
    }
  } catch {
    // Fallback
  }
  return { value: null, year: null };
}

export async function fetchCountryIntelLive(codeOrName, contextData = {}) {
  const query = String(codeOrName || "").trim();
  if (!query) return null;
  const base = getApiBase();

  try {
    const data = await fetchJsonSafe(`${base}/api/country/${encodeURIComponent(query)}`, 6000);
    if (data && data.iso2) return data;
  } catch {
    // Fallback
  }

  const all = await fetchCountriesRaw();
  const upper = query.toUpperCase();
  const lower = query.toLowerCase();
  const match =
    all.find(
      (c) =>
        String(c.cca2 || "").toUpperCase() === upper ||
        String(c.cca3 || "").toUpperCase() === upper ||
        String(c.name?.common || "").toLowerCase() === lower
    ) ||
    all.find((c) => String(c.name?.common || "").toLowerCase().includes(lower));
  if (!match) return null;

  const iso2 = String(match.cca2 || "").toUpperCase();
  const iso3 = String(match.cca3 || "").toUpperCase();
  const lat = Number(match.latlng?.[0] ?? 0);
  const lon = Number(match.latlng?.[1] ?? 0);
  const name = match.name?.common || query;
  const capital = Array.isArray(match.capital) && match.capital[0] ? match.capital[0] : "";

  const [pops, gdp, net, den, weather, aq] = await Promise.all([
    fetchWbBulkPopulation(),
    fetchWbIndicator(iso3, "NY.GDP.MKTP.CD"),
    fetchWbIndicator(iso3, "IT.NET.USER.ZS"),
    fetchWbIndicator(iso3, "EN.POP.DNST"),
    fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_speed_10m,precipitation`,
      5000
    )
      .then((d) =>
        d?.current
          ? {
              temp_c: d.current.temperature_2m,
              wind_kmh: d.current.wind_speed_10m,
              precip_mm: d.current.precipitation,
              elevation_m: d.elevation,
            }
          : null
      )
      .catch(() => null),
    fetchJsonSafe(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=pm2_5,european_aqi,us_aqi`,
      5000
    )
      .then((d) => (d?.current ? d.current : null))
      .catch(() => null),
  ]);

  const within = (items = [], kmLimit = 1800) =>
    items
      .filter((it) => typeof it.lat === "number" && typeof it.lon === "number")
      .map((it) => ({ ...it, distance_km: Number(haversineKm(lat, lon, it.lat, it.lon).toFixed(1)) }))
      .filter((it) => it.distance_km <= kmLimit)
      .sort((a, b) => a.distance_km - b.distance_km);

  const cname = name.toLowerCase();
  const ccap = capital.toLowerCase();
  const newsHits = (contextData.live_news || []).filter((n) => {
    const loc = String(n.location || "").toLowerCase();
    const title = String(n.title || "").toLowerCase();
    return (cname && (loc.includes(cname) || title.includes(cname))) || (ccap && (loc.includes(ccap) || title.includes(ccap)));
  });
  const hubsNear = within(contextData.hubs?.length ? contextData.hubs : MAJOR_HUBS, 1500);
  const cctvNear = within(contextData.cctv?.length ? contextData.cctv : PUBLIC_CCTV_FEEDS, 2200);
  const quakesNear = within(contextData.earthquakes || [], 1800);
  const firesNear = within(contextData.wildfires || [], 1800);
  const flightsNear = within(contextData.flights || [], 1200);

  return {
    iso2,
    iso3,
    name,
    official_name: match.name?.official || name,
    capital,
    lat,
    lon,
    population: pops[iso3] ?? null,
    area_km2: typeof match.area === "number" ? match.area : null,
    region: match.region || "",
    subregion: match.subregion || "",
    un_member: Boolean(match.unMember),
    currencies: Object.entries(match.currencies || {}).map(
      ([code, meta]) => `${code} (${meta?.name || code}${meta?.symbol ? " " + meta.symbol : ""})`
    ),
    languages: Object.values(match.languages || {}).map(String),
    borders: Array.isArray(match.borders) ? match.borders : [],
    flag_emoji: match.flag || "",
    flag_url: `https://flagcdn.com/w80/${iso2.toLowerCase()}.png`,
    source: "mledoze+worldbank-direct",
    indicators: {
      gdp_usd: gdp.value,
      gdp_year: gdp.year,
      internet_pct: net.value !== null ? Number(net.value.toFixed(1)) : null,
      internet_year: net.year,
      pop_density: den.value !== null ? Number(den.value.toFixed(1)) : null,
      density_year: den.year,
      source: "worldbank-direct",
    },
    weather,
    air_quality: aq,
    activity: {
      news: newsHits.slice(0, 5),
      news_count: newsHits.length,
      earthquakes: quakesNear.slice(0, 5),
      earthquakes_count: quakesNear.length,
      wildfires: firesNear.slice(0, 5),
      wildfires_count: firesNear.length,
      flights_count: flightsNear.length,
      hubs: hubsNear.slice(0, 5),
      hubs_count: hubsNear.length,
      cctv: cctvNear.slice(0, 3),
      cctv_count: cctvNear.length,
    },
  };
}

export async function fetchCountryBorder(countryName) {
  const target = String(countryName || "").trim().toLowerCase();
  if (!target) return null;
  const features = await fetchAllCountryBorders();
  const aliases = {
    usa: "united states of america",
    "united states": "united states of america",
    uk: "united kingdom",
    uae: "united arab emirates",
  };
  const norm = aliases[target] || target;
  return (
    features.find((f) => {
      const p = f.properties || {};
      const candidates = [p.NAME, p.ADMIN, p.NAME_LONG, p.name, p.ISO_A2]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase());
      return candidates.some((name) => name === norm || name.includes(norm) || norm.includes(name));
    }) || null
  );
}
