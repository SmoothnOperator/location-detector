/**
 * Client-side security utilities for GeoDetector (Next.js + TypeScript).
 *
 * Covers:
 * - Item 28: Safe text sanitization via DOMPurify (with strict SSR fallback) & safe HTTP URL validation
 * - Item 30: API base URL validation (HTTPS required; HTTP only for localhost / 127.0.0.1 dev)
 * - Item 31: Secret-key denylist & hardened JSON localStorage wrappers
 * - Item 35: Strict validation/sanitization for persisted HistoryEntry records & shareable URL params
 * - Item 36: Strict Content Security Policy string for static-export `<meta>` tag
 */

import DOMPurify from "dompurify";
import type {
  GlobeTheme,
  HistoryEntry,
  LayerKey,
  Prediction,
  ReasoningInfo,
} from "@/types/osint";

const CONTROL_CHARS_WHITESPACE_RE = /[\t\r\n]+/g;
const CONTROL_CHARS_REMOVE_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const HTML_SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_TAG_RE = /<[^>]*>/g;
const MULTI_SPACE_RE = /\s{2,}/g;
const FORBIDDEN_URL_CHARS_RE = /[\u0000-\u001F\u007F\s]/;
const FORBIDDEN_SECRET_KEY_RE = /(token|secret|password|jwt|api[_-]?key|auth)/i;
const FORBIDDEN_LAYER_TOKENS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_GLOBE_MODES = new Set<string>(["2d", "3d"]);
const ALLOWED_GLOBE_THEMES = new Set<GlobeTheme>([
  "obsidian",
  "earth",
  "tactical",
  "thermal",
]);

function clampNumber(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Strips all HTML tags, attributes, null bytes, and control characters from untrusted text,
 * then caps length to `maxLen`.
 *
 * Uses DOMPurify (`ALLOWED_TAGS: []`, `ALLOWED_ATTR: []`) in the browser and a strict
 * regex fallback during SSR when `window` is unavailable.
 */
export function sanitizeText(input: unknown, maxLen = 300): string {
  if (input === null || input === undefined) return "";
  const cap = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 300;
  if (cap === 0) return "";

  const raw = String(input)
    .replace(CONTROL_CHARS_WHITESPACE_RE, " ")
    .replace(CONTROL_CHARS_REMOVE_RE, "");

  let stripped: string;
  if (typeof window !== "undefined" && typeof DOMPurify?.sanitize === "function") {
    stripped = DOMPurify.sanitize(raw, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
  } else {
    stripped = raw.replace(HTML_SCRIPT_STYLE_RE, "").replace(HTML_TAG_RE, "");
  }

  return stripped
    .replace(CONTROL_CHARS_WHITESPACE_RE, " ")
    .replace(CONTROL_CHARS_REMOVE_RE, "")
    .replace(MULTI_SPACE_RE, " ")
    .trim()
    .slice(0, cap);
}

/**
 * Allows ONLY `https:` and `http:` URLs parsed via `new URL(...)`.
 * Rejects `javascript:`, `data:`, `file:`, `vbscript:`, control characters,
 * and embedded credentials (`user:pass@host`).
 */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || FORBIDDEN_URL_CHARS_RE.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  return parsed.href;
}

/**
 * Validates and normalizes a user-configured FastAPI backend base URL.
 *
 * - Blank input returns `""` (same-origin).
 * - Requires `https:`, except `http:` is permitted strictly for `127.0.0.1` / `localhost` dev.
 * - Rejects embedded credentials, control chars, and invalid URLs (returns `""`).
 * - Strips query strings, fragments, and trailing slashes.
 */
export function validateApiBaseUrl(raw: string): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || FORBIDDEN_URL_CHARS_RE.test(trimmed)) return "";

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }

  if (parsed.username || parsed.password) {
    return "";
  }

  const host = parsed.hostname.toLowerCase();
  const isLocalDev = host === "127.0.0.1" || host === "localhost";
  const allowedProtocol =
    parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocalDev);

  if (!allowedProtocol) {
    return "";
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Returns `true` when a storage key name looks like it may hold credentials or secrets
 * (`token`, `secret`, `password`, `jwt`, `api_key`/`api-key`/`apikey`, `auth`).
 */
export function isForbiddenSecretKey(key: string): boolean {
  if (typeof key !== "string") return true;
  return FORBIDDEN_SECRET_KEY_RE.test(key);
}

/**
 * Safely reads, parses, and runtime-validates JSON from `localStorage`.
 * Refuses secret-like keys and guards SSR, SecurityError, and corrupt JSON.
 */
export function safeReadStorageJson<T>(
  key: string,
  validator: (v: unknown) => v is T,
  fallback: T
): T {
  if (typeof window === "undefined" || !key || isForbiddenSecretKey(key)) {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return validator(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Safely serializes and writes JSON to `localStorage`.
 * Refuses secret-like keys and guards SSR, quota exceeded, and SecurityError.
 */
export function safeWriteStorageJson(key: string, value: unknown): boolean {
  if (typeof window === "undefined" || !key || isForbiddenSecretKey(key)) {
    return false;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isValidPrediction(v: unknown): v is Prediction {
  if (!isPlainObject(v)) return false;
  const { rank, lat, lon, probability, place_name, google_maps_url } = v;
  if (typeof rank !== "number" || !Number.isFinite(rank)) return false;
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    return false;
  }
  if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return false;
  }
  if (
    typeof probability !== "number" ||
    !Number.isFinite(probability) ||
    probability < 0 ||
    probability > 1
  ) {
    return false;
  }
  if (place_name !== undefined && place_name !== null && typeof place_name !== "string") {
    return false;
  }
  if (safeHttpUrl(google_maps_url) === null) return false;
  return true;
}

function sanitizeReasoning(raw: unknown): ReasoningInfo | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || !isPlainObject(raw)) return null;

  const out: ReasoningInfo = {};
  if (typeof raw.selected_rank === "number" && Number.isFinite(raw.selected_rank)) {
    out.selected_rank = Math.floor(raw.selected_rank);
  }
  if (
    typeof raw.refined_lat === "number" &&
    Number.isFinite(raw.refined_lat) &&
    raw.refined_lat >= -90 &&
    raw.refined_lat <= 90
  ) {
    out.refined_lat = raw.refined_lat;
  }
  if (
    typeof raw.refined_lon === "number" &&
    Number.isFinite(raw.refined_lon) &&
    raw.refined_lon >= -180 &&
    raw.refined_lon <= 180
  ) {
    out.refined_lon = raw.refined_lon;
  }
  if (typeof raw.country_guess === "string") {
    out.country_guess = sanitizeText(raw.country_guess, 140);
  }
  if (typeof raw.region_guess === "string") {
    out.region_guess = sanitizeText(raw.region_guess, 140);
  }
  if (typeof raw.confidence_tier === "string") {
    out.confidence_tier = sanitizeText(raw.confidence_tier, 40);
  }
  if (isPlainObject(raw.environment_signals)) {
    const src = raw.environment_signals;
    const sig: NonNullable<ReasoningInfo["environment_signals"]> = {};
    for (const key of [
      "architecture",
      "vegetation_terrain",
      "road_and_traffic",
      "signage_and_language",
      "utilities_and_plates",
      "climate_and_lighting",
    ] as const) {
      if (typeof src[key] === "string") {
        const cleaned = sanitizeText(src[key], 180);
        if (cleaned) sig[key] = cleaned;
      }
    }
    if (Object.keys(sig).length > 0) {
      out.environment_signals = sig;
    }
  }
  if (typeof raw.ocr_match_summary === "string") {
    out.ocr_match_summary = sanitizeText(raw.ocr_match_summary, 300);
  }
  if (Array.isArray(raw.evidence_clues)) {
    out.evidence_clues = raw.evidence_clues
      .slice(0, 10)
      .map((clue) => sanitizeText(clue, 200))
      .filter((clue) => clue.length > 0);
  }
  if (typeof raw.provider === "string") {
    out.provider = sanitizeText(raw.provider, 64);
  }
  if (typeof raw.model === "string") {
    out.model = sanitizeText(raw.model, 80);
  }
  if (typeof raw.mode === "string") {
    out.mode = sanitizeText(raw.mode, 32);
  }
  return out;
}

/**
 * Runtime type guard for persisted `HistoryEntry` objects.
 * Verifies shape, finite `lat`/`lon` bounds, `probability` in `[0, 1]`,
 * and valid HTTP(S) `google_maps_url` for every prediction.
 */
export function isValidHistoryEntry(v: unknown): v is HistoryEntry {
  if (!isPlainObject(v)) return false;
  const { id, label, predictions, errorKm, reasoning, ts } = v;
  if (typeof id !== "number" || !Number.isFinite(id)) return false;
  if (typeof label !== "string") return false;
  if (typeof ts !== "string") return false;
  if (
    errorKm !== null &&
    (typeof errorKm !== "number" || !Number.isFinite(errorKm) || errorKm < 0)
  ) {
    return false;
  }
  if (reasoning !== undefined && reasoning !== null && !isPlainObject(reasoning)) {
    return false;
  }
  if (!Array.isArray(predictions)) return false;
  return predictions.every(isValidPrediction);
}

/**
 * Sanitizes an untrusted array (e.g., from `localStorage`) into bounded, safe `HistoryEntry` items.
 * Invalid entries or predictions are dropped; text fields are stripped via `sanitizeText`,
 * URLs validated via `safeHttpUrl`, and length capped to `maxItems`.
 */
export function sanitizeHistoryArray(
  raw: unknown,
  maxItems = 12
): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const cap = Number.isFinite(maxItems) ? Math.max(0, Math.floor(maxItems)) : 12;
  if (cap === 0) return [];

  const result: HistoryEntry[] = [];
  for (const item of raw) {
    if (result.length >= cap) break;
    if (!isPlainObject(item)) continue;

    const { id, label, predictions, errorKm, reasoning, ts } = item;
    if (typeof id !== "number" || !Number.isFinite(id)) continue;
    if (typeof label !== "string" || typeof ts !== "string") continue;
    if (!Array.isArray(predictions)) continue;

    const cleanPredictions: Prediction[] = [];
    for (const pred of predictions) {
      if (cleanPredictions.length >= 10) break;
      if (!isValidPrediction(pred)) continue;
      const safeUrl = safeHttpUrl(pred.google_maps_url);
      if (!safeUrl) continue;
      cleanPredictions.push({
        rank: Math.floor(pred.rank),
        lat: pred.lat,
        lon: pred.lon,
        probability: pred.probability,
        place_name:
          typeof pred.place_name === "string"
            ? sanitizeText(pred.place_name, 200)
            : pred.place_name ?? null,
        google_maps_url: safeUrl,
      });
    }

    if (cleanPredictions.length === 0 && predictions.length > 0) continue;

    const safeErrorKm =
      typeof errorKm === "number" && Number.isFinite(errorKm) && errorKm >= 0
        ? errorKm
        : null;

    result.push({
      id,
      label: sanitizeText(label, 200) || "Scan",
      predictions: cleanPredictions,
      errorKm: safeErrorKm,
      reasoning: sanitizeReasoning(reasoning),
      ts: sanitizeText(ts, 64),
    });
  }

  return result;
}

export interface SafeGlobeParams {
  hasCoords: boolean;
  lat: number | null;
  lng: number | null;
  z: number | null;
  layers: LayerKey[] | null;
  mode: "2d" | "3d" | null;
  theme: GlobeTheme | null;
}

function parseFiniteParam(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

/**
 * Safely parses shareable globe query parameters (`?lat=&lng=&lon=&z=&layers=&mode=&theme=`).
 *
 * - Clamps `lat` to `[-90, 90]`, `lng`/`lon` to `[-180, 180]`, `z` to `[0.05, 18]`.
 * - Filters `layers` strictly through a `Set` allowlist (ignoring prototype keys & unknown entries).
 * - Restricts `mode` to `"2d" | "3d"` and `theme` to `"obsidian" | "earth" | "tactical" | "thermal"`.
 */
export function parseSafeGlobeParams(
  search: string,
  validLayers: readonly LayerKey[]
): SafeGlobeParams {
  const params = new URLSearchParams(typeof search === "string" ? search : "");

  const rawLat = parseFiniteParam(params.get("lat"));
  const rawLng = parseFiniteParam(params.get("lng") ?? params.get("lon"));
  const rawZ = parseFiniteParam(params.get("z"));

  const lat = rawLat !== null ? clampNumber(rawLat, -90, 90) : null;
  const lng = rawLng !== null ? clampNumber(rawLng, -180, 180) : null;
  const z = rawZ !== null ? clampNumber(rawZ, 0.05, 18) : null;

  let layers: LayerKey[] | null = null;
  if (params.has("layers")) {
    const allowlist = new Set<string>(validLayers);
    const seen = new Set<LayerKey>();
    const rawLayers = (params.get("layers") ?? "").split(",");
    for (const entry of rawLayers) {
      const key = entry.trim();
      if (!key || FORBIDDEN_LAYER_TOKENS.has(key)) continue;
      if (!allowlist.has(key)) continue;
      seen.add(key as LayerKey);
    }
    layers = Array.from(seen);
  }

  const modeRaw = (params.get("mode") ?? "").trim().toLowerCase();
  const mode: "2d" | "3d" | null = ALLOWED_GLOBE_MODES.has(modeRaw)
    ? (modeRaw as "2d" | "3d")
    : null;

  const themeRaw = (params.get("theme") ?? "").trim().toLowerCase();
  const theme: GlobeTheme | null = ALLOWED_GLOBE_THEMES.has(themeRaw as GlobeTheme)
    ? (themeRaw as GlobeTheme)
    : null;

  return {
    hasCoords: lat !== null && lng !== null,
    lat,
    lng,
    z,
    layers,
    mode,
    theme,
  };
}

/**
 * Strict Content Security Policy suitable for `<meta http-equiv="Content-Security-Policy">`.
 *
 * Security notes:
 * - `frame-ancestors` is intentionally omitted because browsers ignore it inside `<meta>` tags;
 *   configure `frame-ancestors 'none'` as an HTTP response header at the host/proxy layer.
 * - `'unsafe-inline'` is retained on `script-src` and `style-src` because Next.js static export
 *   emits inline hydration/RSC bootstrap scripts and Tailwind/Framer Motion apply inline styles.
 *   `'unsafe-eval'` is intentionally NOT allowed.
 * - `img-src` and `media-src` permit `https:` so 25,000+ verified public CCTV snapshot/video feeds
 *   and map tiles render without breaking, while blocking insecure `http:` and dangerous schemes.
 * - `worker-src` and `child-src` permit `blob:` for MapLibre GL JS and `hls.js` web workers.
 */
const CONNECT_SRC_ORIGINS = [
  "'self'",
  "https://smoothnoperator.github.io",
  "https://location-detector-api.onrender.com",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "https://*.arcgisonline.com",
  "https://tiles.openfreemap.org",
  "https://*.rainviewer.com",
  "https://raw.githubusercontent.com",
  "https://api.tfl.gov.uk",
  "https://cwwp2.dot.ca.gov",
  "https://data.austintexas.gov",
  "https://traffic.ottawa.ca",
  "https://data.calgary.ca",
  "https://tie.digitraffic.fi",
  "https://api.data.gov.sg",
  "https://static.data.gov.hk",
  "https://api.open-meteo.com",
  "https://gibs.earthdata.nasa.gov",
  "https://celestrak.org",
  "https://api.worldbank.org",
  "https://earthquake.usgs.gov",
  "https://eonet.gsfc.nasa.gov",
  "https://api.wheretheiss.at",
  "https://opensky-network.org",
  "https://api.adsbdb.com",
  "https://nominatim.openstreetmap.org",
  "https://www.submarinecablemap.com",
  "https://overpass-api.de",
  "https://overpass.kumi.systems",
  "https://overpass.private.coffee",
  "https://s3.amazonaws.com",
  "https://assets.cms.plateau.re.mlit.go.jp",
  "https://tile.googleapis.com",
  "https://api.panoramax.xyz",
  "https://panoramax.openstreetmap.fr",
  "https://panoramax.ign.fr",
  "https://graph.mapillary.com",
].join(" ");

export const META_CONTENT_SECURITY_POLICY: string = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.cdnfonts.com",
  "font-src 'self' data: https://fonts.gstatic.com https://fonts.cdnfonts.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  `connect-src ${CONNECT_SRC_ORIGINS}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
