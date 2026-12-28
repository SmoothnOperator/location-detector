import maplibregl from "maplibre-gl";

export type ThermalSource = "open-meteo" | "nasa";

export interface ThermalMeta {
  minC: number;
  maxC: number;
  updatedAt: string;
}

export interface ThermalLegendSpec {
  title: string;
  unitLabel: string;
  gradientCss: string;
  ticks: string[];
  note: string;
}

export const NASA_GIBS_LST_TILE_URL =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_L3_Land_Surface_Temp_8Day_Day/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png";

// Open-Meteo live air temperature (2m) color ramp: -40°C -> +45°C
const OPEN_METEO_STOPS: { temp: number; rgb: [number, number, number] }[] = [
  { temp: -40, rgb: [67, 56, 202] },  // deep indigo
  { temp: -20, rgb: [37, 99, 235] },  // cobalt blue
  { temp: 0, rgb: [6, 182, 212] },    // ice cyan
  { temp: 12, rgb: [34, 197, 94] },   // emerald green
  { temp: 24, rgb: [250, 204, 21] },  // warm yellow
  { temp: 34, rgb: [249, 115, 22] },  // vivid orange
  { temp: 45, rgb: [220, 38, 38] },   // crimson red
];

export const THERMAL_LEGENDS: Record<ThermalSource, ThermalLegendSpec> = {
  "open-meteo": {
    title: "OPEN-METEO · 2M TEMP",
    unitLabel: "°C",
    gradientCss:
      "linear-gradient(90deg, #4338ca 0%, #2563eb 23.5%, #06b6d4 47%, #22c55e 61%, #facc15 75%, #f97316 87%, #dc2626 100%)",
    ticks: ["-40°", "-20°", "0°", "20°", "45°"],
    note: "Live global model",
  },
  nasa: {
    // Matches NASA GIBS colormaps/v1.3/MODIS_Land_Surface_Temp.xml (200 K .. 350 K)
    title: "NASA GIBS · LAND TEMP",
    unitLabel: "°C",
    gradientCss:
      "linear-gradient(90deg, rgb(201,0,255) 0%, rgb(37,0,255) 16%, rgb(0,173,255) 33%, rgb(98,255,26) 50%, rgb(255,255,0) 67%, rgb(255,127,0) 83%, rgb(255,1,0) 100%)",
    ticks: ["-73°", "-24°", "1°", "27°", "77°"],
    note: "VIIRS NOAA-20 · 8-Day",
  },
};

const LAT_MIN = -75;
const LAT_MAX = 75;
const LAT_STEP = 15; // 11 rows: -75, -60, ..., +75
const LON_STEP = 15; // 24 cols: -180, -165, ..., +165
const NUM_LATS = Math.round((LAT_MAX - LAT_MIN) / LAT_STEP) + 1; // 11
const NUM_LONS = Math.round(360 / LON_STEP); // 24
const CACHE_TTL_MS = 15 * 60 * 1000;
const MASTER_SIZE = 512;
const TILE_SIZE = 256;

let cachedCanvas: HTMLCanvasElement | null = null;
let cachedMeta: ThermalMeta | null = null;
let cachedAt = 0;
let cachedVersion = 0;
let inflight: Promise<{ meta: ThermalMeta; version: number }> | null = null;
let protocolRegistered = false;

function sampleTempColor(tempC: number): [number, number, number] {
  const first = OPEN_METEO_STOPS[0];
  const last = OPEN_METEO_STOPS[OPEN_METEO_STOPS.length - 1];
  if (tempC <= first.temp) return first.rgb;
  if (tempC >= last.temp) return last.rgb;
  for (let i = 0; i < OPEN_METEO_STOPS.length - 1; i++) {
    const a = OPEN_METEO_STOPS[i];
    const b = OPEN_METEO_STOPS[i + 1];
    if (tempC >= a.temp && tempC <= b.temp) {
      const t = (tempC - a.temp) / (b.temp - a.temp);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t),
      ];
    }
  }
  return last.rgb;
}

function buildMercatorThermalCanvas(grid: (number | null)[][]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = MASTER_SIZE;
  canvas.height = MASTER_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const img = ctx.createImageData(MASTER_SIZE, MASTER_SIZE);
  const data = img.data;

  // Fill missing cells from nearest row neighbor so oceans/gaps never appear blank
  const filled: number[][] = grid.map((row) =>
    row.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : NaN))
  );
  for (let r = 0; r < NUM_LATS; r++) {
    let lastValid = 15;
    for (let c = 0; c < NUM_LONS; c++) {
      if (Number.isFinite(filled[r][c])) lastValid = filled[r][c];
      else filled[r][c] = lastValid;
    }
  }

  for (let py = 0; py < MASTER_SIZE; py++) {
    // Exact inverse Web Mercator latitude for pixel row py
    const mercY = Math.PI * (1 - (2 * (py + 0.5)) / MASTER_SIZE);
    const latDeg = ((2 * Math.atan(Math.exp(mercY)) - Math.PI / 2) * 180) / Math.PI;
    const clampedLat = Math.max(LAT_MIN, Math.min(LAT_MAX, latDeg));
    const latF = (clampedLat - LAT_MIN) / LAT_STEP;
    const r0 = Math.min(NUM_LATS - 1, Math.floor(latF));
    const r1 = Math.min(NUM_LATS - 1, r0 + 1);
    const tr = latF - r0;

    for (let px = 0; px < MASTER_SIZE; px++) {
      const lonDeg = ((px + 0.5) / MASTER_SIZE) * 360 - 180;
      const lonF = (((lonDeg + 180) / LON_STEP) % NUM_LONS + NUM_LONS) % NUM_LONS;
      const c0 = Math.floor(lonF) % NUM_LONS;
      const c1 = (c0 + 1) % NUM_LONS; // wraps cleanly across ±180° antimeridian
      const tc = lonF - Math.floor(lonF);

      const t00 = filled[r0][c0];
      const t10 = filled[r0][c1];
      const t01 = filled[r1][c0];
      const t11 = filled[r1][c1];
      const top = t00 + (t10 - t00) * tc;
      const bot = t01 + (t11 - t01) * tc;
      const tempC = top + (bot - top) * tr;

      const [r, g, b] = sampleTempColor(tempC);
      const off = (py * MASTER_SIZE + px) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = 215;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function canvasToPngBuffer(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(new ArrayBuffer(0));
          return;
        }
        blob.arrayBuffer().then(resolve).catch(() => resolve(new ArrayBuffer(0)));
      },
      "image/png"
    );
  });
}

export function ensureThermalProtocol(): void {
  if (protocolRegistered) return;
  protocolRegistered = true;

  maplibregl.addProtocol("gd-thermal", async (params) => {
    const match = params.url.match(/gd-thermal:\/\/open-meteo\/(\d+)\/(-?\d+)\/(-?\d+)/);
    const tile = document.createElement("canvas");
    tile.width = TILE_SIZE;
    tile.height = TILE_SIZE;
    const tctx = tile.getContext("2d");

    if (match && tctx && cachedCanvas) {
      const z = Number(match[1]);
      const rawX = Number(match[2]);
      const y = Number(match[3]);
      const n = Math.pow(2, z);
      if (y >= 0 && y < n) {
        // Wrap X modulo 2^z so 2D world-copy scrolling repeats seamlessly!
        const x = ((rawX % n) + n) % n;
        const srcSize = MASTER_SIZE / n;
        const sx = x * srcSize;
        const sy = y * srcSize;
        tctx.imageSmoothingEnabled = true;
        tctx.imageSmoothingQuality = "high";
        tctx.drawImage(cachedCanvas, sx, sy, srcSize, srcSize, 0, 0, TILE_SIZE, TILE_SIZE);
      }
    }

    const data = await canvasToPngBuffer(tile);
    return { data };
  });
}

export function thermalOpenMeteoTileUrl(version: number): string {
  return `gd-thermal://open-meteo/{z}/{x}/{y}?v=${version}`;
}

export async function fetchOpenMeteoThermalGrid(
  forceRefresh = false
): Promise<{ meta: ThermalMeta; version: number }> {
  const now = Date.now();
  if (!forceRefresh && cachedCanvas && cachedMeta && now - cachedAt < CACHE_TTL_MS) {
    return { meta: cachedMeta, version: cachedVersion };
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const lats: string[] = [];
    const lons: string[] = [];
    for (let r = 0; r < NUM_LATS; r++) {
      const lat = LAT_MIN + r * LAT_STEP;
      for (let c = 0; c < NUM_LONS; c++) {
        const lon = -180 + c * LON_STEP;
        lats.push(String(lat));
        lons.push(String(lon));
      }
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 14000);
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(",")}&longitude=${lons.join(",")}&current=temperature_2m`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Open-Meteo HTTP ${res.status}`);
      }
      const raw = (await res.json()) as Array<{ current?: { temperature_2m?: number | null } }>;
      if (!Array.isArray(raw) || raw.length < NUM_LATS * NUM_LONS) {
        throw new Error("Incomplete Open-Meteo grid response");
      }

      const grid: (number | null)[][] = [];
      let minC = Infinity;
      let maxC = -Infinity;
      for (let r = 0; r < NUM_LATS; r++) {
        const row: (number | null)[] = [];
        for (let c = 0; c < NUM_LONS; c++) {
          const val = raw[r * NUM_LONS + c]?.current?.temperature_2m;
          if (typeof val === "number" && Number.isFinite(val)) {
            row.push(val);
            if (val < minC) minC = val;
            if (val > maxC) maxC = val;
          } else {
            row.push(null);
          }
        }
        grid.push(row);
      }

      if (!Number.isFinite(minC) || !Number.isFinite(maxC)) {
        throw new Error("No valid temperature readings returned");
      }

      cachedCanvas = buildMercatorThermalCanvas(grid);
      cachedVersion += 1;
      cachedAt = Date.now();
      cachedMeta = {
        minC: Math.round(minC * 10) / 10,
        maxC: Math.round(maxC * 10) / 10,
        updatedAt: new Date(cachedAt).toISOString().slice(11, 16) + " UTC",
      };
      return { meta: cachedMeta, version: cachedVersion };
    } finally {
      window.clearTimeout(timer);
      inflight = null;
    }
  })();

  return inflight;
}
