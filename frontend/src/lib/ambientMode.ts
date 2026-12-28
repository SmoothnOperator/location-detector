"use client";

import type { GlobeTheme } from "@/types/osint";

export type AmbientVibeId = "orbital" | "midnight" | "airspace" | "tactical";

export interface AmbientVibe {
  id: AmbientVibeId;
  label: string;
  shortLabel: string;
  theme: GlobeTheme;
  clouds: boolean;
  description: string;
}

export const AMBIENT_VIBES: AmbientVibe[] = [
  {
    id: "orbital",
    label: "Orbital Drift",
    shortLabel: "Orbital",
    theme: "earth",
    clouds: true,
    description: "Sunlight Earth with drifting 3D clouds & atmosphere",
  },
  {
    id: "midnight",
    label: "Midnight Space",
    shortLabel: "Midnight",
    theme: "obsidian",
    clouds: true,
    description: "Quiet obsidian globe with aurora & subtle rim glow",
  },
  {
    id: "airspace",
    label: "Live Airspace",
    shortLabel: "Airspace",
    theme: "earth",
    clouds: false,
    description: "Crystal-clear global aviation view without clouds",
  },
  {
    id: "tactical",
    label: "Tactical Watch",
    shortLabel: "Tactical",
    theme: "tactical",
    clouds: false,
    description: "Emerald night-watch radar aesthetic",
  },
];

export interface AmbientTourStop {
  city: string;
  country: string;
  lat: number;
  lon: number;
  zoom: number;
  pitch: number;
}

export const AMBIENT_TOUR_STOPS: AmbientTourStop[] = [
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503, zoom: 3.6, pitch: 24 },
  { city: "Mumbai", country: "India", lat: 19.076, lon: 72.8777, zoom: 3.5, pitch: 20 },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522, zoom: 3.8, pitch: 25 },
  { city: "New York", country: "USA", lat: 40.7128, lon: -74.006, zoom: 3.7, pitch: 26 },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357, zoom: 3.6, pitch: 20 },
  { city: "Reykjavik", country: "Iceland", lat: 64.1466, lon: -21.9426, zoom: 3.4, pitch: 22 },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198, zoom: 3.8, pitch: 22 },
  { city: "Rio de Janeiro", country: "Brazil", lat: -22.9068, lon: -43.1729, zoom: 3.5, pitch: 24 },
  { city: "Sydney", country: "Australia", lat: -33.8688, lon: 151.2093, zoom: 3.5, pitch: 22 },
  { city: "London", country: "UK", lat: 51.5072, lon: -0.1276, zoom: 3.8, pitch: 24 },
];

export interface AmbientPrefs {
  vibe: AmbientVibeId;
  rotatePaused: boolean;
  rotateSpeed: number; // degrees per second (0.4 .. 3.0)
  tourEnabled: boolean;
  dimPercent: number; // 0 .. 55 overlay dimming
  vignette: boolean;
  audioEnabled: boolean;
  audioVolume: number; // 0 .. 1
}

export const DEFAULT_AMBIENT_PREFS: AmbientPrefs = {
  vibe: "orbital",
  rotatePaused: false,
  rotateSpeed: 1.4,
  tourEnabled: false,
  dimPercent: 0,
  vignette: true,
  audioEnabled: false, // ALWAYS muted by default
  audioVolume: 0.35,
};

const STORAGE_KEY = "geodetector_ambient_prefs";
const VALID_VIBES = new Set<AmbientVibeId>(["orbital", "midnight", "airspace", "tactical"]);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function loadAmbientPrefs(): AmbientPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_AMBIENT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AMBIENT_PREFS };
    const p = JSON.parse(raw) as Partial<AmbientPrefs>;
    const vibe: AmbientVibeId =
      p.vibe && VALID_VIBES.has(p.vibe) ? p.vibe : DEFAULT_AMBIENT_PREFS.vibe;
    return {
      vibe,
      rotatePaused: Boolean(p.rotatePaused),
      rotateSpeed: clampNum(p.rotateSpeed, 0.4, 3.5, DEFAULT_AMBIENT_PREFS.rotateSpeed),
      tourEnabled: Boolean(p.tourEnabled),
      dimPercent: clampNum(p.dimPercent, 0, 55, DEFAULT_AMBIENT_PREFS.dimPercent),
      vignette: typeof p.vignette === "boolean" ? p.vignette : true,
      // Always start audio muted across fresh reloads to respect autoplay rules
      audioEnabled: false,
      audioVolume: clampNum(p.audioVolume, 0, 1, DEFAULT_AMBIENT_PREFS.audioVolume),
    };
  } catch {
    return { ...DEFAULT_AMBIENT_PREFS };
  }
}

export function saveAmbientPrefs(prefs: AmbientPrefs): void {
  if (typeof window === "undefined") return;
  try {
    const toStore: Partial<AmbientPrefs> = {
      vibe: prefs.vibe,
      rotatePaused: prefs.rotatePaused,
      rotateSpeed: prefs.rotateSpeed,
      tourEnabled: prefs.tourEnabled,
      dimPercent: prefs.dimPercent,
      vignette: prefs.vignette,
      audioVolume: prefs.audioVolume,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getAmbientVibe(id: AmbientVibeId): AmbientVibe {
  return AMBIENT_VIBES.find((v) => v.id === id) ?? AMBIENT_VIBES[0];
}
