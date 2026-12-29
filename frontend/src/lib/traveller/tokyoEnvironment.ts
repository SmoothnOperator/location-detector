/**
 * Live Japan Standard Time (Asia/Tokyo) solar lighting & day/dusk/night mood engine.
 *
 * Drives scene sky/fog, directional sun/moon, hemisphere fill, building window
 * emissive glow, billboard brightness, and vehicle headlight intensity smoothly
 * with zero dynamic point lights so low-end i3/UHD GPUs stay at 60 FPS.
 */

import * as THREE from "three";
import { getLocalHourFloat } from "./geo";
import type { BuiltDistrictScene } from "./sceneBuilder";
import type { TravellerVisualStyle } from "./types";

export type TimeOfDayMode = "live" | "day" | "dusk" | "night" | "custom";

export interface EnvironmentState {
  hourJst: number;
  label: string;
  nightFactor: number; // 0 = bright noon, 1 = deep night
  duskFactor: number; // peak during sunrise/sunset
}

export function resolveHourJst(mode: TimeOfDayMode, customHour: number, timezone = "Asia/Tokyo"): number {
  if (mode === "day") return 13.0;
  if (mode === "dusk") return 17.8;
  if (mode === "night") return 21.5;
  if (mode === "custom") return ((customHour % 24) + 24) % 24;
  return getLocalHourFloat(new Date(), timezone);
}

export function computeEnvironmentState(hourJst: number): EnvironmentState {
  const h = ((hourJst % 24) + 24) % 24;
  // Simple smooth solar elevation curve peaking at 12:30 JST
  const sunElev = Math.sin(((h - 6.0) / 12.0) * Math.PI);
  const nightFactor = Math.max(0, Math.min(1, 1 - (sunElev + 0.15) / 0.55));
  const duskFactor = Math.max(0, 1 - Math.abs(sunElev - 0.05) / 0.28);

  let label = "DAY";
  if (h >= 5.0 && h < 7.5) label = "DAWN";
  else if (h >= 7.5 && h < 16.5) label = "DAY";
  else if (h >= 16.5 && h < 19.0) label = "DUSK";
  else label = "NIGHT";

  const hh = String(Math.floor(h)).padStart(2, "0");
  const mm = String(Math.floor((h % 1) * 60)).padStart(2, "0");
  return { hourJst: h, label: `${hh}:${mm} ${label}`, nightFactor, duskFactor };
}

const SKY_DAY = new THREE.Color(0x1f3654);
const SKY_DUSK = new THREE.Color(0x3a243d);
const SKY_NIGHT = new THREE.Color(0x060b16);

const SUN_DAY = new THREE.Color(0xfff7ed);
const SUN_DUSK = new THREE.Color(0xfb923c);
const SUN_NIGHT = new THREE.Color(0x60a5fa);

const tmpSky = new THREE.Color();
const tmpSun = new THREE.Color();

export function applyEnvironmentToScene(
  env: EnvironmentState,
  style: TravellerVisualStyle,
  scene: THREE.Scene,
  hemi: THREE.HemisphereLight,
  sun: THREE.DirectionalLight,
  built: BuiltDistrictScene | null
): void {
  // Sun position arc across the Tokyo sky
  const angle = ((env.hourJst - 6) / 12) * Math.PI;
  const sunX = Math.cos(angle) * 260;
  const sunY = Math.max(45, Math.sin(angle) * 320);
  sun.position.set(sunX, sunY, 150);

  if (style === "real") {
    tmpSky.copy(SKY_DAY).lerp(SKY_DUSK, env.duskFactor * 0.85).lerp(SKY_NIGHT, env.nightFactor);
    scene.background = tmpSky.clone();
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(tmpSky);
      scene.fog.density = 0.0011 + env.nightFactor * 0.0005;
    }

    tmpSun.copy(SUN_DAY).lerp(SUN_DUSK, env.duskFactor * 0.9).lerp(SUN_NIGHT, env.nightFactor);
    sun.color.copy(tmpSun);
    sun.intensity = 1.45 - env.nightFactor * 0.95;
    hemi.intensity = 1.05 - env.nightFactor * 0.52;
  } else if (style === "scan") {
    sun.intensity = 0.95;
    hemi.intensity = 0.85;
  } else {
    sun.intensity = 0.7;
    hemi.intensity = 0.65;
  }

  // Ramp facade emissive windows & street lamps smoothly at dusk/night
  if (built) {
    const windowGlow =
      style === "real"
        ? 0.04 + env.nightFactor * 0.56 + env.duskFactor * 0.24
        : style === "scan"
          ? 0.2 + env.nightFactor * 0.25
          : 0.08;

    for (const mat of built.buildingMaterials) {
      mat.emissiveIntensity = windowGlow;
    }
    if (built.lampsMesh) {
      const lm = built.lampsMesh.material as THREE.MeshStandardMaterial;
      lm.emissiveIntensity = 0.15 + env.nightFactor * 1.1 + env.duskFactor * 0.55;
    }
  }
}
