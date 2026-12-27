/**
 * Lightweight, bandwidth-capped OGC 3D Tiles (tileset.json / GLB / B3DM) streamer.
 *
 * Uses Three.js's built-in GLTFLoader (zero extra npm dependencies).
 * Designed specifically for 5-15 Mbps connections:
 *   - Strict concurrency limit (2-4 concurrent fetches)
 *   - Hard loaded-tile cap to bound RAM & GPU draw calls
 *   - Cleanly slices embedded GLB payloads from B3DM envelopes
 *   - Validates every URL through `safeHttpUrl` before fetching
 *   - Never blocks the main animation loop
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { safeHttpUrl } from "@/lib/security";
import type { BandwidthTracker } from "./geo";

interface TileNode {
  content?: { uri?: string; url?: string };
  children?: TileNode[];
  transform?: number[];
  geometricError?: number;
}

interface TilesetJson {
  root?: TileNode;
}

export interface Tiles3DStreamOptions {
  tilesetUrl: string;
  profile: "low" | "balanced" | "high";
  bandwidth: BandwidthTracker;
  signal?: AbortSignal;
  onTileLoaded?: (activeCount: number) => void;
  onError?: (msg: string) => void;
}

/** Extracts the raw GLB ArrayBuffer from either a `.glb` or `.b3dm` payload. */
function extractGlbBuffer(buffer: ArrayBuffer): ArrayBuffer {
  if (buffer.byteLength < 28) return buffer;
  const view = new DataView(buffer);
  const magic =
    String.fromCharCode(view.getUint8(0)) +
    String.fromCharCode(view.getUint8(1)) +
    String.fromCharCode(view.getUint8(2)) +
    String.fromCharCode(view.getUint8(3));
  if (magic !== "b3dm") return buffer;

  // B3DM v1 header = 28 bytes
  const featureJsonLen = view.getUint32(12, true);
  const featureBinLen = view.getUint32(16, true);
  const batchJsonLen = view.getUint32(20, true);
  const batchBinLen = view.getUint32(24, true);
  const glbOffset = 28 + featureJsonLen + featureBinLen + batchJsonLen + batchBinLen;
  if (glbOffset >= buffer.byteLength) return buffer;
  return buffer.slice(glbOffset);
}

function resolveRelativeUrl(baseUrl: string, uri: string): string | null {
  try {
    return safeHttpUrl(new URL(uri, baseUrl).href);
  } catch {
    return null;
  }
}

export class ProgressiveTiles3DLayer {
  readonly group = new THREE.Group();
  private loader = new GLTFLoader();
  private activeCount = 0;
  private disposed = false;
  private loadedObjects: THREE.Object3D[] = [];

  async load(opts: Tiles3DStreamOptions): Promise<void> {
    const safeRootUrl = safeHttpUrl(opts.tilesetUrl);
    if (!safeRootUrl) {
      opts.onError?.("Invalid 3D Tiles URL (must be http/https)");
      return;
    }

    const maxTiles = opts.profile === "low" ? 8 : opts.profile === "high" ? 28 : 16;
    const maxConcurrent = opts.profile === "low" ? 2 : opts.profile === "high" ? 4 : 3;

    try {
      const res = await fetch(safeRootUrl, { signal: opts.signal });
      if (!res.ok) {
        opts.onError?.(`3D Tiles HTTP ${res.status}`);
        return;
      }
      const text = await res.text();
      opts.bandwidth.record(text.length);
      const json = JSON.parse(text) as TilesetJson;
      if (!json.root) {
        opts.onError?.("Tileset missing root node");
        return;
      }

      // BFS to prioritize coarse LOD tiles first so geometry pops in cleanly
      const uris: { url: string; transform?: number[] }[] = [];
      const queue: TileNode[] = [json.root];
      while (queue.length > 0 && uris.length < maxTiles) {
        const node = queue.shift()!;
        const rawUri = node.content?.uri || node.content?.url;
        if (rawUri) {
          const full = resolveRelativeUrl(safeRootUrl, rawUri);
          if (full && /\.(glb|gltf|b3dm)(\?|$)/i.test(full)) {
            uris.push({ url: full, transform: node.transform });
          }
        }
        if (Array.isArray(node.children)) {
          for (let i = 0; i < node.children.length; i++) {
            queue.push(node.children[i]);
          }
        }
      }

      if (uris.length === 0) {
        opts.onError?.("No GLB/B3DM tiles found at root level");
        return;
      }

      // Worker-pool concurrency limiter for smooth 5-15 Mbps streaming
      let cursor = 0;
      const runWorker = async () => {
        while (!this.disposed && !opts.signal?.aborted) {
          const idx = cursor++;
          if (idx >= uris.length) return;
          const item = uris[idx];
          await this.fetchAndParseTile(item.url, item.transform, opts);
        }
      };

      const workers = Array.from({ length: Math.min(maxConcurrent, uris.length) }, () =>
        runWorker()
      );
      await Promise.all(workers);
    } catch {
      if (!opts.signal?.aborted) {
        opts.onError?.("Could not stream 3D Tiles (check CORS/network)");
      }
    }
  }

  private async fetchAndParseTile(
    url: string,
    transform: number[] | undefined,
    opts: Tiles3DStreamOptions
  ): Promise<void> {
    try {
      const res = await fetch(url, { signal: opts.signal });
      if (!res.ok) return;
      const rawBuf = await res.arrayBuffer();
      opts.bandwidth.record(rawBuf.byteLength);
      if (this.disposed || opts.signal?.aborted) return;

      const glbBuf = extractGlbBuffer(rawBuf);
      await new Promise<void>((resolve) => {
        this.loader.parse(
          glbBuf,
          "",
          (gltf) => {
            if (this.disposed) {
              resolve();
              return;
            }
            const obj = gltf.scene;
            if (Array.isArray(transform) && transform.length === 16) {
              const m = new THREE.Matrix4().fromArray(transform);
              obj.applyMatrix4(m);
            }
            this.group.add(obj);
            this.loadedObjects.push(obj);
            this.activeCount++;
            opts.onTileLoaded?.(this.activeCount);
            resolve();
          },
          () => resolve()
        );
      });
    } catch {
      // Skip individual failed tiles gracefully
    }
  }

  getActiveTileCount(): number {
    return this.activeCount;
  }

  dispose(): void {
    this.disposed = true;
    for (let i = 0; i < this.loadedObjects.length; i++) {
      this.loadedObjects[i].traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.geometry?.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) {
            for (let m = 0; m < mat.length; m++) mat[m].dispose();
          } else {
            mat?.dispose();
          }
        }
      });
      this.group.remove(this.loadedObjects[i]);
    }
    this.loadedObjects = [];
    this.activeCount = 0;
  }
}

/** Optional env-gated Google Photorealistic 3D Tiles root URL (requires user's own key). */
export function getEnvGoogle3DTilesUrl(): string | null {
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key || key.trim().length < 12) return null;
  return `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(key.trim())}`;
}
