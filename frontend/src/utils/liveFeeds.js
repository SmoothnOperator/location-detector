/**
 * 24/7 Live OSINT data adapter for GeoDetector.
 * Tries the local/configured FastAPI backend (/api/...) first, and automatically
 * falls back to direct CORS-enabled public APIs when hosted statically (e.g. GitHub Pages).
 */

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

const WORLD_CAPITALS = [
  { city: "New Delhi", country: "India", lat: 28.6139, lon: 77.209 },
  { city: "Beijing", country: "China", lat: 39.9042, lon: 116.4074 },
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503 },
  { city: "Seoul", country: "South Korea", lat: 37.5665, lon: 126.978 },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Bangkok", country: "Thailand", lat: 13.7563, lon: 100.5018 },
  { city: "Jakarta", country: "Indonesia", lat: -6.2088, lon: 106.8456 },
  { city: "Dubai", country: "UAE", lat: 25.2048, lon: 55.2708 },
  { city: "Riyadh", country: "Saudi Arabia", lat: 24.7136, lon: 46.6753 },
  { city: "Ankara", country: "Turkey", lat: 39.9334, lon: 32.8597 },
  { city: "Moscow", country: "Russia", lat: 55.7558, lon: 37.6173 },
  { city: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278 },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522 },
  { city: "Berlin", country: "Germany", lat: 52.52, lon: 13.405 },
  { city: "Rome", country: "Italy", lat: 41.9028, lon: 12.4964 },
  { city: "Madrid", country: "Spain", lat: 40.4168, lon: -3.7038 },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357 },
  { city: "Nairobi", country: "Kenya", lat: -1.2921, lon: 36.8219 },
  { city: "Pretoria", country: "South Africa", lat: -25.7479, lon: 28.2293 },
  { city: "Abuja", country: "Nigeria", lat: 9.0765, lon: 7.3986 },
  { city: "Washington, D.C.", country: "United States", lat: 38.9072, lon: -77.0369 },
  { city: "Ottawa", country: "Canada", lat: 45.4215, lon: -75.6972 },
  { city: "Mexico City", country: "Mexico", lat: 19.4326, lon: -99.1332 },
  { city: "Brasília", country: "Brazil", lat: -15.7975, lon: -47.8919 },
  { city: "Buenos Aires", country: "Argentina", lat: -34.6037, lon: -58.3816 },
  { city: "Canberra", country: "Australia", lat: -35.2809, lon: 149.13 },
  { city: "Wellington", country: "New Zealand", lat: -41.2865, lon: 174.7762 },
  { city: "Islamabad", country: "Pakistan", lat: 33.6844, lon: 73.0479 },
  { city: "Dhaka", country: "Bangladesh", lat: 23.8103, lon: 90.4125 },
  { city: "Colombo", country: "Sri Lanka", lat: 6.9271, lon: 79.8612 },
  { city: "Kathmandu", country: "Nepal", lat: 27.7172, lon: 85.324 },
];

const ORBITAL_CATALOG = [
  { id: "CSS-48274", name: "TIANGONG", periodMin: 91.5, inc: 41.5, phase: 1.1, altKm: 390 },
  { id: "HST-20580", name: "HUBBLE", periodMin: 95.4, inc: 28.5, phase: 2.4, altKm: 535 },
  { id: "NOAA20-43013", name: "NOAA-20", periodMin: 101.4, inc: 98.7, phase: 0.6, altKm: 824 },
  { id: "GPS-39741", name: "GPS-IIF-6", periodMin: 718.0, inc: 55.0, phase: 3.8, altKm: 20200 },
  { id: "STARLINK-1", name: "STARLINK-A", periodMin: 95.2, inc: 53.2, phase: 4.7, altKm: 550 },
  { id: "STARLINK-2", name: "STARLINK-B", periodMin: 95.2, inc: 53.2, phase: 1.9, altKm: 550 },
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
  { city: "Johannesburg", lat: -26.20, lon: 28.04 },
  { city: "São Paulo", lat: -23.55, lon: -46.63 },
];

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
  const omega = (2 * Math.PI) / (sat.periodMin * 60);
  const theta = omega * nowSec + sat.phase;
  const inc = (sat.inc * Math.PI) / 180;
  const lat = (Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(theta)))) * 180) / Math.PI;
  const earthRot = (nowSec / 86400) * 360;
  const lonRaw = (Math.atan2(Math.cos(inc) * Math.sin(theta), Math.cos(theta)) * 180) / Math.PI - earthRot;
  const lon = ((((lonRaw + 180) % 360) + 360) % 360) - 180;
  return {
    id: sat.id,
    name: sat.name,
    lat: Number(lat.toFixed(3)),
    lon: Number(lon.toFixed(3)),
    altitude_km: sat.altKm,
    source: "propagated",
  };
}

export function getApiBase() {
  const saved = typeof window !== "undefined" ? localStorage.getItem("geodetector_api_base") : "";
  return (saved || import.meta.env.VITE_API_BASE || "").replace(/\/+$/, "");
}

async function fetchJsonSafe(url, timeoutMs = 7000) {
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

export async function fetchLayerLive(layerId, bbox = null) {
  const base = getApiBase();
  const bboxQuery =
    Array.isArray(bbox) && bbox.length === 4
      ? `?bbox=${bbox.map((v) => Number(v).toFixed(4)).join(",")}`
      : "";
  // 1. Try local/configured FastAPI backend first
  try {
    const data = await fetchJsonSafe(`${base}/api/layers/${layerId}${bboxQuery}`, 4500);
    if (data && Array.isArray(data.items) && (data.items.length > 0 || bboxQuery)) {
      return {
        items: data.items,
        source: bboxQuery ? "backend-bbox" : "backend",
        aisConfigured: Boolean(data.ais_configured),
      };
    }
  } catch {
    // Fall through to 24/7 direct browser APIs
  }

  // 2. Direct 24/7 CORS-friendly public API fallbacks
  if (layerId === "hubs") {
    return { items: MAJOR_HUBS, source: "builtin" };
  }
  if (layerId === "capitals") {
    return { items: WORLD_CAPITALS, source: "builtin" };
  }
  if (layerId === "countries") {
    const raw = await fetchCountriesRaw();
    const pops = await fetchWbBulkPopulation();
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
    return { items, source: "mledoze-direct" };
  }
  if (layerId === "maritime") {
    return { items: MARITIME_CHOKEPOINTS, source: "curated-chokepoints", aisConfigured: false };
  }
  if (layerId === "cctv") {
    return { items: PUBLIC_CCTV_FEEDS, source: "public-directory" };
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
    return { items, source: "open-meteo-direct" };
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
    return { items, source: "usgs-significant" };
  }
  if (layerId === "earthquakes") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
    );
    const items = (raw.features || []).slice(0, 50).map((f) => ({
      id: f.id,
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      mag: f.properties?.mag,
      place: f.properties?.place || "Unknown",
    }));
    return { items, source: "usgs-direct" };
  }
  if (layerId === "news") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson"
    );
    const items = (raw.features || []).slice(0, 30).map((f) => ({
      name: f.properties?.title || f.properties?.place || "Significant event",
      count: f.properties?.felt || 1,
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      source: "usgs-significant",
    }));
    return { items, source: "usgs-direct" };
  }
  if (layerId === "wildfires") {
    const raw = await fetchJsonSafe(
      "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=60"
    );
    const items = [];
    for (const ev of raw.events || []) {
      const latest = ev.geometry?.[ev.geometry.length - 1];
      if (latest?.type === "Point" && latest.coordinates?.length >= 2) {
        items.push({
          id: ev.id,
          title: ev.title || "Natural event",
          category: ev.categories?.[0]?.title || "Event",
          lon: Number(latest.coordinates[0]),
          lat: Number(latest.coordinates[1]),
        });
      }
    }
    return { items, source: "nasa-direct" };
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
        source: "live",
      });
    } catch {
      // Keep propagated constellation even if ISS endpoint rate-limits
    }
    const nowSec = Date.now() / 1000;
    for (const sat of ORBITAL_CATALOG) {
      items.push(approxOrbit(sat, nowSec));
    }
    return { items, source: "direct" };
  }
  if (layerId === "flights") {
    const raw = await fetchJsonSafe("https://opensky-network.org/api/states/all", 9000);
    const valid = (raw.states || []).filter(
      (s) => s.length >= 8 && s[5] !== null && s[6] !== null
    );
    const limit = 120;
    const step = Math.max(1, Math.floor(valid.length / limit));
    const items = valid
      .filter((_, i) => i % step === 0)
      .slice(0, limit)
      .map((s) => ({
        id: s[0],
        callsign: String(s[1] || s[0] || "FLIGHT").trim(),
        country: s[2] || "",
        lon: Number(s[5]),
        lat: Number(s[6]),
        altitude_m: Math.round(Number(s[7] || 0)),
      }));
    return { items, source: "opensky-direct" };
  }
  if (layerId === "cables") {
    try {
      const raw = await fetchJsonSafe(
        "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json",
        9000
      );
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
        if (items.length >= 45) break;
      }
      if (items.length > 0) return { items, source: "telegeography-direct" };
    } catch {
      // Fallback curated transoceanic cables
    }
    return { items: FALLBACK_CABLES, source: "fallback" };
  }
  return { items: [], source: "empty" };
}

export async function fetchPointIntelLive(lat, lon) {
  const base = getApiBase();
  // 1. Try backend first
  try {
    const info = await fetchJsonSafe(
      `${base}/api/point-intel?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`,
      4000
    );
    if (info && info.capital) return info;
  } catch {
    // Fall through to 24/7 direct browser APIs
  }

  // 2. Direct browser lookup: nearest capital + local time + Open-Meteo + Nominatim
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

  const [weather, placeName] = await Promise.all([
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
  ]);

  return {
    lat: Number(lat.toFixed(5)),
    lon: Number(lon.toFixed(5)),
    capital: {
      nearest_capital: best.city,
      country: best.country,
      distance_km: Number(bestDist.toFixed(1)),
      approx_utc_offset: `UTC${sign}${approxTz}`,
      approx_local_time: `${hh}:${mm}`,
    },
    weather,
    place_name: placeName,
  };
}

export function setApiBase(url) {
  if (typeof window === "undefined") return;
  const cleaned = String(url || "").trim().replace(/\/+$/, "");
  if (cleaned) {
    localStorage.setItem("geodetector_api_base", cleaned);
  } else {
    localStorage.removeItem("geodetector_api_base");
  }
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

export async function fetchRainRadarFrames() {
  const data = await fetchJsonSafe("https://api.rainviewer.com/public/weather-maps.json", 8000);
  const host = data?.host || "https://tilecache.rainviewer.com";
  const past = (data?.radar?.past || []).map((f) => ({
    time: f.time,
    path: f.path,
    host,
    kind: "past",
  }));
  const nowcast = (data?.radar?.nowcast || []).map((f) => ({
    time: f.time,
    path: f.path,
    host,
    kind: "nowcast",
  }));
  return { host, frames: [...past, ...nowcast] };
}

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
  // Direct "lat, lon" coordinate parsing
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
    // Graceful null fallback
  }
  return { value: null, year: null };
}

export async function fetchCountryIntelLive(codeOrName, contextData = {}) {
  const query = String(codeOrName || "").trim();
  if (!query) return null;
  const base = getApiBase();

  // 1. Try FastAPI SQLite + World Bank cached backend first
  try {
    const data = await fetchJsonSafe(
      `${base}/api/country/${encodeURIComponent(query)}`,
      6000
    );
    if (data && data.iso2) return data;
  } catch {
    // Fall through to 24/7 direct browser APIs (GitHub Pages)
  }

  // 2. Direct browser fallback: mledoze + World Bank + Open-Meteo + local layer cross-filter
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

  const [pops, gdp, net, den, weather] = await Promise.all([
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
            }
          : null
      )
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

let _countriesGeoCache = null;
export async function fetchCountryBorder(countryName) {
  const target = String(countryName || "").trim().toLowerCase();
  if (!target) return null;
  if (!_countriesGeoCache) {
    try {
      const data = await fetchJsonSafe(
        "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson",
        10000
      );
      _countriesGeoCache = data?.features || [];
    } catch {
      _countriesGeoCache = [];
    }
  }
  const aliases = {
    usa: "united states of america",
    "united states": "united states of america",
    uk: "united kingdom",
    uae: "united arab emirates",
  };
  const norm = aliases[target] || target;
  return (
    _countriesGeoCache.find((f) => {
      const name = String(f.properties?.name || f.properties?.ADMIN || "").toLowerCase();
      return name === norm || name.includes(norm) || norm.includes(name);
    }) || null
  );
}

export async function fetchAssistantCommand(query) {
  const base = getApiBase();
  const res = await fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    throw new Error(`Assistant HTTP ${res.status}`);
  }
  return await res.json();
}

export async function fetchSweepLive(lat, lon, radiusKm = 50, format = "json", fallbackLayers = {}) {
  const base = getApiBase();
  try {
    const data = await fetchJsonSafe(
      `${base}/api/sweep?lat=${Number(lat).toFixed(5)}&lon=${Number(lon).toFixed(5)}&radius_km=${Number(radiusKm)}&format=${format}`,
      6000
    );
    if (data && (format === "geojson" ? data.type === "FeatureCollection" : Array.isArray(data.items))) {
      return data;
    }
  } catch {
    // Fall through to client-side sweep over loaded layers
  }

  const hits = [];
  for (const [layerName, items] of Object.entries(fallbackLayers || {})) {
    if (!Array.isArray(items) || layerName === "cables" || layerName === "countries") continue;
    for (const it of items) {
      if (typeof it?.lat !== "number" || typeof it?.lon !== "number") continue;
      const dist = haversineKm(lat, lon, it.lat, it.lon);
      if (dist <= radiusKm) {
        hits.push({
          layer: layerName,
          title: it.title || it.name || it.place || it.callsign || it.city || layerName,
          lat: Number(it.lat.toFixed(6)),
          lon: Number(it.lon.toFixed(6)),
          distance_km: Number(dist.toFixed(2)),
          source: it.source || layerName,
          url: it.url || it.link || null,
        });
      }
    }
  }
  hits.sort((a, b) => a.distance_km - b.distance_km);

  if (format === "geojson") {
    return {
      type: "FeatureCollection",
      properties: {
        center: [Number(lon.toFixed(6)), Number(lat.toFixed(6))],
        radius_km: Number(radiusKm),
        count: hits.length,
      },
      features: hits.map((h) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [h.lon, h.lat] },
        properties: { layer: h.layer, title: h.title, distance_km: h.distance_km, source: h.source },
      })),
    };
  }

  const counts_by_layer = {};
  for (const h of hits) {
    counts_by_layer[h.layer] = (counts_by_layer[h.layer] || 0) + 1;
  }
  return {
    center: { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) },
    radius_km: Number(radiusKm),
    count: hits.length,
    counts_by_layer,
    items: hits,
  };
}

export async function fetchReconLive(target) {
  const base = getApiBase();
  const res = await fetch(`${base}/api/recon?target=${encodeURIComponent(String(target || "").trim())}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Recon failed (HTTP ${res.status})`);
  }
  return await res.json();
}
