import type { GeoPoint, Vec2 } from "./types";

const EARTH_RADIUS_M = 6378137;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Local tangent-plane projection centered at `origin`.
 * +X = East (meters), -Z = North (meters), +Y = Up (meters).
 * Matches Three.js right-handed coordinate conventions so compass heading
 * aligns naturally (yaw 0 faces North / -Z, clockwise positive = East / +X).
 */
export function latLonToEnu(lat: number, lon: number, origin: GeoPoint): Vec2 {
  const cosLat = Math.cos(origin.lat * DEG2RAD);
  const dx = (lon - origin.lon) * DEG2RAD * EARTH_RADIUS_M * cosLat;
  const dyNorth = (lat - origin.lat) * DEG2RAD * EARTH_RADIUS_M;
  return { x: dx, z: -dyNorth };
}

export function enuToLatLon(x: number, z: number, origin: GeoPoint): GeoPoint {
  const cosLat = Math.max(0.05, Math.cos(origin.lat * DEG2RAD));
  const lat = origin.lat + (-z / EARTH_RADIUS_M) * RAD2DEG;
  const lon = origin.lon + (x / (EARTH_RADIUS_M * cosLat)) * RAD2DEG;
  return { lat, lon };
}

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = (b.lat - a.lat) * DEG2RAD;
  const dLon = (b.lon - a.lon) * DEG2RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(a.lat * DEG2RAD) * Math.cos(b.lat * DEG2RAD) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polygonCentroidAndRadius(points: Vec2[]): {
  centroid: Vec2;
  radius: number;
} {
  if (points.length === 0) return { centroid: { x: 0, z: 0 }, radius: 0 };
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < points.length; i++) {
    sx += points[i].x;
    sz += points[i].z;
  }
  const cx = sx / points.length;
  const cz = sz / points.length;
  let maxR2 = 0;
  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - cx;
    const dz = points[i].z - cz;
    const r2 = dx * dx + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return { centroid: { x: cx, z: cz }, radius: Math.sqrt(maxR2) };
}

/** Deterministic PRNG for seeded procedural fallback districts. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFromLatLon(lat: number, lon: number): number {
  const la = Math.round(lat * 1000) + 90000;
  const lo = Math.round(lon * 1000) + 180000;
  return (Math.imul(la, 73856093) ^ Math.imul(lo, 19349663)) >>> 0;
}

export function makeChunkKey(lat: number, lon: number, radiusM: number): string {
  // Quantize to ~250m grid cells so small pans hit the same cache entry
  const qLat = Math.round(lat / 0.0022) * 0.0022;
  const qLon = Math.round(lon / 0.0022) * 0.0022;
  return `osm_${qLat.toFixed(4)}_${qLon.toFixed(4)}_${Math.round(radiusM)}`;
}

export function formatCoord(value: number, posLabel: string, negLabel: string): string {
  const dir = value >= 0 ? posLabel : negLabel;
  return `${Math.abs(value).toFixed(4)} ${dir}`;
}

export function formatClockForTimezone(date: Date, timezone?: string): string {
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: timezone || "UTC",
    });
    return fmt.format(date);
  } catch {
    return date.toISOString().slice(11, 19);
  }
}

export function approxTimezoneFromLon(lon: number): string {
  const offset = Math.round(lon / 15);
  if (offset === 0) return "UTC";
  // Etc/GMT signs are intentionally inverted in IANA database
  const clamped = Math.max(-12, Math.min(14, offset));
  return clamped > 0 ? `Etc/GMT-${clamped}` : `Etc/GMT+${Math.abs(clamped)}`;
}

/** Lightweight rolling network throughput tracker (no side effects, zero allocations). */
export class BandwidthTracker {
  private totalBytes = 0;
  private samples: { ts: number; bytes: number }[] = [];

  record(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    const now = performance.now();
    this.totalBytes += bytes;
    this.samples.push({ ts: now, bytes });
    this.prune(now);
  }

  private prune(now: number): void {
    const cutoff = now - 6000;
    while (this.samples.length > 0 && this.samples[0].ts < cutoff) {
      this.samples.shift();
    }
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  getKbps(): number {
    const now = performance.now();
    this.prune(now);
    if (this.samples.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.samples.length; i++) sum += this.samples[i].bytes;
    const spanSec = Math.max(0.5, (now - this.samples[0].ts) / 1000);
    return (sum * 8) / 1000 / spanSec;
  }
}

/** Suggests safe streaming profile when user chooses "auto" using Network Information API if present. */
export function detectBandwidthProfile(): "low" | "balanced" | "high" {
  if (typeof navigator === "undefined") return "balanced";
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; downlink?: number; saveData?: boolean };
  };
  const conn = nav.connection;
  if (!conn) return "balanced";
  if (conn.saveData) return "low";
  if (conn.effectiveType === "2g" || conn.effectiveType === "3g") return "low";
  if (typeof conn.downlink === "number") {
    if (conn.downlink < 6) return "low";
    if (conn.downlink <= 18) return "balanced";
    return "high";
  }
  return "balanced";
}

/** True when coordinates lie inside Japan (used for Left-Hand-Drive traffic & Tokyo presets). */
export function isJapanBbox(lat: number, lon: number): boolean {
  return lat >= 24.0 && lat <= 46.0 && lon >= 122.5 && lon <= 154.0;
}

/** True when coordinates lie inside the Greater Tokyo metropolitan region. */
export function isTokyoBbox(lat: number, lon: number): boolean {
  return lat >= 35.48 && lat <= 35.85 && lon >= 139.50 && lon <= 139.98;
}

/** Returns current wall-clock hour (0..24 float) in the given IANA timezone. */
export function getLocalHourFloat(date: Date, timezone = "Asia/Tokyo"): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: timezone,
    }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 12) % 24;
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    const s = Number(parts.find((p) => p.type === "second")?.value ?? 0);
    return h + m / 60 + s / 3600;
  } catch {
    return date.getUTCHours() + date.getUTCMinutes() / 60;
  }
}
