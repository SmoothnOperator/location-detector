/**
 * Lightweight AWS Terrain Tiles (Terrarium PNG) elevation sampler.
 *
 * Uses zoom 13 (~19 m/px, ~20-45 KB per PNG) so an entire city district fits
 * in 1-4 tiny tiles — super friendly to 5-15 Mbps links. Always returns 0m
 * immediately until tiles finish decoding, so rendering never blocks.
 */

import type { GeoPoint } from "./types";
import { BandwidthTracker, enuToLatLon } from "./geo";

const TERRARIUM_ZOOM = 13;
const TILE_SIZE = 256;

function latLonToTileFloat(lat: number, lon: number, zoom: number): { tx: number; ty: number } {
  const n = 1 << zoom;
  const tx = ((lon + 180) / 360) * n;
  const latRad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  const ty =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

interface DecodedDemTile {
  x: number;
  y: number;
  heights: Float32Array;
}

export class TerrainSampler {
  private tiles = new Map<string, DecodedDemTile>();
  private loading = new Set<string>();
  private origin: GeoPoint;
  private baseElevationM = 0;
  private hasBase = false;
  private bandwidth?: BandwidthTracker;

  constructor(origin: GeoPoint, bandwidth?: BandwidthTracker) {
    this.origin = origin;
    this.bandwidth = bandwidth;
  }

  setOrigin(origin: GeoPoint): void {
    this.origin = origin;
    this.baseElevationM = 0;
    this.hasBase = false;
  }

  private tileKey(x: number, y: number): string {
    return `${TERRARIUM_ZOOM}/${x}/${y}`;
  }

  /** Preload tiles covering a radius around origin (typically 1-4 tiny PNGs). */
  preload(radiusMeters: number, signal?: AbortSignal, onUpdated?: () => void): void {
    const sw = enuToLatLon(-radiusMeters, radiusMeters, this.origin);
    const ne = enuToLatLon(radiusMeters, -radiusMeters, this.origin);
    const a = latLonToTileFloat(ne.lat, sw.lon, TERRARIUM_ZOOM);
    const b = latLonToTileFloat(sw.lat, ne.lon, TERRARIUM_ZOOM);
    const maxTile = (1 << TERRARIUM_ZOOM) - 1;
    const x0 = Math.max(0, Math.floor(Math.min(a.tx, b.tx)));
    const x1 = Math.min(maxTile, Math.floor(Math.max(a.tx, b.tx)));
    const y0 = Math.max(0, Math.floor(Math.min(a.ty, b.ty)));
    const y1 = Math.min(maxTile, Math.floor(Math.max(a.ty, b.ty)));

    // Hard cap to 4 tiles to protect low-bandwidth connections
    let started = 0;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (started >= 4) return;
        const key = this.tileKey(x, y);
        if (this.tiles.has(key) || this.loading.has(key)) continue;
        started++;
        this.fetchTile(x, y, signal).then((ok) => {
          if (ok) {
            if (!this.hasBase) {
              const raw = this.sampleRawLatLon(this.origin.lat, this.origin.lon);
              if (raw !== null) {
                this.baseElevationM = raw;
                this.hasBase = true;
              }
            }
            onUpdated?.();
          }
        });
      }
    }
  }

  private async fetchTile(x: number, y: number, signal?: AbortSignal): Promise<boolean> {
    const key = this.tileKey(x, y);
    this.loading.add(key);
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TERRARIUM_ZOOM}/${x}/${y}.png`;
    try {
      const res = await fetch(url, { signal, mode: "cors" });
      if (!res.ok) return false;
      const blob = await res.blob();
      this.bandwidth?.record(blob.size);
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = TILE_SIZE;
      canvas.height = TILE_SIZE;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        bmp.close();
        return false;
      }
      ctx.drawImage(bmp, 0, 0, TILE_SIZE, TILE_SIZE);
      bmp.close();
      const rgba = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
      const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
      for (let i = 0; i < TILE_SIZE * TILE_SIZE; i++) {
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        heights[i] = r * 256 + g + b / 256 - 32768;
      }
      this.tiles.set(key, { x, y, heights });
      return true;
    } catch {
      return false;
    } finally {
      this.loading.delete(key);
    }
  }

  private sampleRawLatLon(lat: number, lon: number): number | null {
    const { tx, ty } = latLonToTileFloat(lat, lon, TERRARIUM_ZOOM);
    const tileX = Math.floor(tx);
    const tileY = Math.floor(ty);
    const tile = this.tiles.get(this.tileKey(tileX, tileY));
    if (!tile) return null;

    const fx = (tx - tileX) * (TILE_SIZE - 1);
    const fy = (ty - tileY) * (TILE_SIZE - 1);
    const x0 = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor(fy)));
    const x1 = Math.min(TILE_SIZE - 1, x0 + 1);
    const y1 = Math.min(TILE_SIZE - 1, y0 + 1);
    const ux = fx - x0;
    const uy = fy - y0;

    const h00 = tile.heights[y0 * TILE_SIZE + x0];
    const h10 = tile.heights[y0 * TILE_SIZE + x1];
    const h01 = tile.heights[y1 * TILE_SIZE + x0];
    const h11 = tile.heights[y1 * TILE_SIZE + x1];
    const h0 = h00 + (h10 - h00) * ux;
    const h1 = h01 + (h11 - h01) * ux;
    return h0 + (h1 - h0) * uy;
  }

  /** Relative elevation in meters (0 at district origin). Safe & O(1). */
  sampleHeight(x: number, z: number): number {
    if (!this.hasBase) return 0;
    const { lat, lon } = enuToLatLon(x, z, this.origin);
    const raw = this.sampleRawLatLon(lat, lon);
    if (raw === null) return 0;
    // Clamp absurd DEM spikes gracefully
    return Math.max(-45, Math.min(180, raw - this.baseElevationM));
  }

  getBaseElevation(): number {
    return this.baseElevationM;
  }

  getLoadedTileCount(): number {
    return this.tiles.size;
  }

  dispose(): void {
    this.tiles.clear();
    this.loading.clear();
  }
}
