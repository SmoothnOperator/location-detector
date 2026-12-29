/**
 * Live Tokyo Transit & Traffic Poller (ODPT + JARTIC backend proxy with zero-key JST fallback).
 *
 * When the FastAPI backend is reachable and configured with ODPT_API_KEY, streams
 * sanitized real-time JR East / Tokyo Metro train locations. On static GitHub
 * Pages (or when no key is set), gracefully reports `jst-sim` so the 3D scene
 * continues running smoothly with 0 console errors.
 */

import type { TokyoTrafficSource } from "./types";

export interface LiveTrainRecord {
  lineId: string;
  trainNumber: string;
  fromStation: string;
  toStation: string;
  delaySec: number;
  updatedAt: string;
}

export interface TokyoLiveSnapshot {
  source: TokyoTrafficSource;
  trains: LiveTrainRecord[];
  trafficDensity: number; // 0.5 .. 1.6 multiplier
  updatedAt: string;
}

function getApiBase(): string {
  if (typeof window === "undefined") return "";
  const envBase = process.env.NEXT_PUBLIC_API_BASE?.trim();
  if (envBase) return envBase.replace(/\/+$/, "");
  const host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost") {
    return "http://127.0.0.1:8000";
  }
  return "";
}

export async function fetchTokyoLiveSnapshot(
  signal?: AbortSignal
): Promise<TokyoLiveSnapshot> {
  const base = getApiBase();
  const fallback: TokyoLiveSnapshot = {
    source: "jst-sim",
    trains: [],
    trafficDensity: 1.0,
    updatedAt: new Date().toISOString(),
  };
  if (!base) return fallback;

  let source: TokyoTrafficSource = "jst-sim";
  let trains: LiveTrainRecord[] = [];
  let trafficDensity = 1.0;

  try {
    const [trRes, tfRes] = await Promise.allSettled([
      fetch(`${base}/api/tokyo/trains`, { signal }),
      fetch(`${base}/api/tokyo/traffic`, { signal }),
    ]);

    if (trRes.status === "fulfilled" && trRes.value.ok) {
      const data = (await trRes.value.json()) as {
        mode?: string;
        trains?: LiveTrainRecord[];
      };
      if (data.mode === "live-odpt" && Array.isArray(data.trains) && data.trains.length > 0) {
        source = "live-odpt";
        trains = data.trains.slice(0, 120);
      }
    }

    if (tfRes.status === "fulfilled" && tfRes.value.ok) {
      const data = (await tfRes.value.json()) as {
        mode?: string;
        density_multiplier?: number;
      };
      if (typeof data.density_multiplier === "number" && Number.isFinite(data.density_multiplier)) {
        trafficDensity = Math.max(0.45, Math.min(1.65, data.density_multiplier));
        if (source === "jst-sim" && data.mode === "live-jartic") {
          source = "live-jartic";
        }
      }
    }
  } catch {
    return fallback;
  }

  return {
    source,
    trains,
    trafficDensity,
    updatedAt: new Date().toISOString(),
  };
}
