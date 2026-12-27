import { getApiBase } from "@/lib/liveFeeds";

export const NASA_BLACK_MARBLE_TILE_URL =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png";

export type TacticalSatGroup = "stations" | "gps";

export interface TacticalSatElement {
  name: string;
  noradId: number;
  group: TacticalSatGroup;
  epochMs: number;
  meanMotionRevPerDay: number;
  eccentricity: number;
  inclinationRad: number;
  raanRad: number;
  argPerigeeRad: number;
  meanAnomalyRad: number;
  periodMin: number;
}

export interface TacticalAircraftItem {
  hex: string;
  callsign: string;
  reg: string;
  type: string;
  isMil: boolean;
  lat: number;
  lon: number;
  altFt: number | null;
  gsKt: number | null;
  trackDeg: number | null;
}

export interface TacticalAircraftResult {
  status: "ok" | "backend_required" | "error";
  items: TacticalAircraftItem[];
  mode?: string;
}

interface CelesTrakRawGP {
  OBJECT_NAME?: string;
  NORAD_CAT_ID?: number;
  EPOCH?: string;
  MEAN_MOTION?: number;
  ECCENTRICITY?: number;
  INCLINATION?: number;
  RA_OF_ASC_NODE?: number;
  ARG_OF_PERICENTER?: number;
  MEAN_ANOMALY?: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_MU_KM3_S2 = 398600.4418;
const EARTH_RADIUS_KM = 6378.137;
const TWO_PI = Math.PI * 2;
const SAT_CACHE_TTL_MS = 30 * 60 * 1000;

let cachedSats: TacticalSatElement[] | null = null;
let cachedSatsAt = 0;
let inflightSats: Promise<TacticalSatElement[]> | null = null;

function parseCelesTrakRow(row: CelesTrakRawGP, group: TacticalSatGroup): TacticalSatElement | null {
  const name = (row.OBJECT_NAME || "").trim();
  const noradId = Number(row.NORAD_CAT_ID);
  const mm = Number(row.MEAN_MOTION);
  const ecc = Number(row.ECCENTRICITY ?? 0);
  const inc = Number(row.INCLINATION);
  const raan = Number(row.RA_OF_ASC_NODE);
  const argp = Number(row.ARG_OF_PERICENTER);
  const ma = Number(row.MEAN_ANOMALY);
  const epochRaw = row.EPOCH ? (row.EPOCH.endsWith("Z") ? row.EPOCH : `${row.EPOCH}Z`) : "";
  const epochMs = Date.parse(epochRaw);

  if (
    !name ||
    !Number.isFinite(noradId) ||
    !Number.isFinite(mm) ||
    mm <= 0 ||
    !Number.isFinite(epochMs) ||
    !Number.isFinite(inc) ||
    !Number.isFinite(raan) ||
    !Number.isFinite(argp) ||
    !Number.isFinite(ma)
  ) {
    return null;
  }

  return {
    name,
    noradId,
    group,
    epochMs,
    meanMotionRevPerDay: mm,
    eccentricity: Math.max(0, Math.min(0.95, ecc)),
    inclinationRad: inc * DEG2RAD,
    raanRad: raan * DEG2RAD,
    argPerigeeRad: argp * DEG2RAD,
    meanAnomalyRad: ma * DEG2RAD,
    periodMin: 1440 / mm,
  };
}

export async function fetchCelesTrakCatalog(forceRefresh = false): Promise<TacticalSatElement[]> {
  const now = Date.now();
  if (!forceRefresh && cachedSats && now - cachedSatsAt < SAT_CACHE_TTL_MS) {
    return cachedSats;
  }
  if (inflightSats) return inflightSats;

  inflightSats = (async () => {
    const fetchGroup = async (groupParam: string, group: TacticalSatGroup) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(
          `https://celestrak.org/NORAD/elements/gp.php?GROUP=${groupParam}&FORMAT=json`,
          { signal: controller.signal }
        );
        if (!res.ok) throw new Error(`CelesTrak HTTP ${res.status}`);
        const data = (await res.json()) as CelesTrakRawGP[];
        if (!Array.isArray(data)) return [];
        const out: TacticalSatElement[] = [];
        for (const row of data) {
          const parsed = parseCelesTrakRow(row, group);
          if (parsed) out.push(parsed);
        }
        return out;
      } finally {
        window.clearTimeout(timer);
      }
    };

    try {
      const [stationsRes, gpsRes] = await Promise.allSettled([
        fetchGroup("stations", "stations"),
        fetchGroup("gps-ops", "gps"),
      ]);
      const stations = stationsRes.status === "fulfilled" ? stationsRes.value : [];
      const gps = gpsRes.status === "fulfilled" ? gpsRes.value.slice(0, 24) : [];
      const merged = [...stations, ...gps];
      if (merged.length === 0) {
        throw new Error("CelesTrak returned no satellite elements");
      }
      cachedSats = merged;
      cachedSatsAt = Date.now();
      return merged;
    } finally {
      inflightSats = null;
    }
  })();

  return inflightSats;
}

function gmstRad(unixMs: number): number {
  const jd = unixMs / 86400000 + 2440587.5;
  const d = jd - 2451545.0;
  const gmstDeg = (280.46061837 + 360.98564736629 * d) % 360;
  return (((gmstDeg + 360) % 360) * DEG2RAD);
}

function solveKepler(M: number, e: number): number {
  let E = M;
  for (let i = 0; i < 6; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-6) break;
  }
  return E;
}

export function propagateSatellite(
  sat: TacticalSatElement,
  unixMs: number
): { lat: number; lon: number; altKm: number; speedKmh: number } {
  const dtSec = (unixMs - sat.epochMs) / 1000;
  const nRadSec = (sat.meanMotionRevPerDay * TWO_PI) / 86400;
  const aKm = Math.cbrt(EARTH_MU_KM3_S2 / (nRadSec * nRadSec));
  const e = sat.eccentricity;

  // Mean anomaly wrapped to [-pi, pi]
  let M = (sat.meanAnomalyRad + nRadSec * dtSec) % TWO_PI;
  if (M > Math.PI) M -= TWO_PI;
  if (M < -Math.PI) M += TWO_PI;

  const E = solveKepler(M, e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusE2 = Math.sqrt(Math.max(0, 1 - e * e));
  const nu = Math.atan2(sqrtOneMinusE2 * sinE, cosE - e);
  const rKm = aKm * (1 - e * cosE);

  // Argument of latitude
  const u = sat.argPerigeeRad + nu;
  const cosO = Math.cos(sat.raanRad);
  const sinO = Math.sin(sat.raanRad);
  const cosU = Math.cos(u);
  const sinU = Math.sin(u);
  const cosI = Math.cos(sat.inclinationRad);
  const sinI = Math.sin(sat.inclinationRad);

  // ECI position
  const xEci = rKm * (cosO * cosU - sinO * sinU * cosI);
  const yEci = rKm * (sinO * cosU + cosO * sinU * cosI);
  const zEci = rKm * (sinU * sinI);

  // Rotate ECI -> ECEF via GMST
  const gmst = gmstRad(unixMs);
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);
  const x = cosG * xEci + sinG * yEci;
  const y = -sinG * xEci + cosG * yEci;
  const z = zEci;

  const lon = Math.atan2(y, x) * RAD2DEG;
  const lat = Math.atan2(z, Math.hypot(x, y)) * RAD2DEG;
  const altKm = Math.max(120, rKm - EARTH_RADIUS_KM);
  // Vis-viva equation (km/s -> km/h)
  const speedKmh = Math.sqrt(Math.max(0, EARTH_MU_KM3_S2 * (2 / rKm - 1 / aKm))) * 3600;

  return {
    lat: Math.max(-89.9, Math.min(89.9, lat)),
    lon: ((lon + 540) % 360) - 180,
    altKm,
    speedKmh,
  };
}

export function buildTacticalSatGeoJson(
  sats: TacticalSatElement[],
  nowMs: number
): { pointsFC: GeoJSON.FeatureCollection; tracksFC: GeoJSON.FeatureCollection } {
  const pointFeatures: GeoJSON.Feature[] = [];
  const trackFeatures: GeoJSON.Feature[] = [];

  for (const sat of sats) {
    const pos = propagateSatellite(sat, nowMs);
    pointFeatures.push({
      type: "Feature",
      properties: {
        name: sat.name,
        noradId: sat.noradId,
        group: sat.group,
        altKm: Math.round(pos.altKm),
        speedKmh: Math.round(pos.speedKmh),
        periodMin: Math.round(sat.periodMin),
      },
      geometry: { type: "Point", coordinates: [pos.lon, pos.lat] },
    });

    // Draw one full orbit ground track split cleanly at the ±180° antimeridian
    const steps = sat.group === "stations" ? 64 : 44;
    const periodMs = Math.min(sat.periodMin, 720) * 60 * 1000;
    let segment: [number, number][] = [];
    let prevLon: number | null = null;
    for (let i = 0; i <= steps; i++) {
      const t = nowMs + (i / steps - 0.15) * periodMs;
      const p = propagateSatellite(sat, t);
      if (prevLon !== null && Math.abs(p.lon - prevLon) > 170) {
        if (segment.length >= 2) {
          trackFeatures.push({
            type: "Feature",
            properties: { group: sat.group, name: sat.name },
            geometry: { type: "LineString", coordinates: segment },
          });
        }
        segment = [];
      }
      segment.push([p.lon, p.lat]);
      prevLon = p.lon;
    }
    if (segment.length >= 2) {
      trackFeatures.push({
        type: "Feature",
        properties: { group: sat.group, name: sat.name },
        geometry: { type: "LineString", coordinates: segment },
      });
    }
  }

  return {
    pointsFC: { type: "FeatureCollection", features: pointFeatures },
    tracksFC: { type: "FeatureCollection", features: trackFeatures },
  };
}

export async function fetchTacticalAircraft(opts?: {
  lat?: number;
  lon?: number;
  radiusNm?: number;
}): Promise<TacticalAircraftResult> {
  const apiBase = getApiBase();
  if (!apiBase) {
    return { status: "backend_required", items: [] };
  }
  const params = new URLSearchParams();
  if (
    opts &&
    typeof opts.lat === "number" &&
    typeof opts.lon === "number" &&
    Number.isFinite(opts.lat) &&
    Number.isFinite(opts.lon)
  ) {
    params.set("lat", opts.lat.toFixed(3));
    params.set("lon", opts.lon.toFixed(3));
    params.set("radius_nm", String(Math.round(opts.radiusNm ?? 250)));
  }
  const qs = params.toString();
  const url = `${apiBase}/api/tactical/aircraft${qs ? `?${qs}` : ""}`;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 404 || res.status === 502 || res.status === 503) {
      return { status: "backend_required", items: [] };
    }
    if (!res.ok) {
      return { status: "error", items: [] };
    }
    const data = (await res.json()) as { mode?: string; items?: TacticalAircraftItem[] };
    const items = Array.isArray(data.items)
      ? data.items.filter(
          (a) => typeof a.lat === "number" && typeof a.lon === "number" && Number.isFinite(a.lat) && Number.isFinite(a.lon)
        )
      : [];
    return { status: "ok", items, mode: data.mode };
  } catch {
    return { status: "backend_required", items: [] };
  } finally {
    window.clearTimeout(timer);
  }
}
