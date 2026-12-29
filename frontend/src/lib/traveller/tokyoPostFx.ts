/**
 * Live Tokyo Graphics Upgrade Stack (`tokyoPostFx.ts`).
 *
 * Inspired by Reel 2 (@blackworksgames) & Reel 3 (@twentyai.xyz): upgrades
 * reflections, wet night asphalt bump/puddles, diagonal rain streaks, dusk god
 * rays, water ripples, and exhaust/street steam LIVE while moving — built with
 * fast single-pass Three.js techniques so i3/UHD laptops stay buttery smooth.
 */

import * as THREE from "three";
import type { TokyoFxSettings } from "./types";

export interface TokyoPostFxSystem {
  group: THREE.Group;
  envMap: THREE.Texture | null;
  wetRoadBumpMap: THREE.CanvasTexture;
  wetRoadRoughMap: THREE.CanvasTexture;
  update: (
    dt: number,
    elapsed: number,
    cameraPos: THREE.Vector3,
    carPos: THREE.Vector3 | null,
    carSpeedMs: number,
    fx: TokyoFxSettings,
    nightFactor: number
  ) => void;
  dispose: () => void;
}

function createProceduralTokyoEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture | null {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x0b1220);

    // Horizon neon city band (warm amber + cyan glow reflecting cleanly on wet roads & clearcoat paint)
    const bandGeo = new THREE.CylinderGeometry(18, 18, 4.5, 24, 1, true);
    const bandMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.75,
    });
    envScene.add(new THREE.Mesh(bandGeo, bandMat));

    const warmGeo = new THREE.BoxGeometry(5, 2.8, 1);
    const warmMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const m = new THREE.Mesh(warmGeo, warmMat);
      m.position.set(Math.cos(a) * 14, 1.5, Math.sin(a) * 14);
      m.lookAt(0, 1.5, 0);
      envScene.add(m);
    }

    const skyGeo = new THREE.SphereGeometry(22, 12, 8);
    const skyMat = new THREE.MeshBasicMaterial({ color: 0x1e3a5f, side: THREE.BackSide });
    envScene.add(new THREE.Mesh(skyGeo, skyMat));

    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    bandGeo.dispose();
    bandMat.dispose();
    warmGeo.dispose();
    warmMat.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    return rt.texture;
  } catch {
    return null;
  }
}

function createWetRoadMaps(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const cBump = document.createElement("canvas");
  const cRough = document.createElement("canvas");
  cBump.width = cRough.width = size;
  cBump.height = cRough.height = size;
  const bCtx = cBump.getContext("2d");
  const rCtx = cRough.getContext("2d");

  if (bCtx && rCtx) {
    bCtx.fillStyle = "#808080";
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = "#525252"; // damp sheen base
    rCtx.fillRect(0, 0, size, size);

    // Asphalt micro-grain + glossy rain puddle patches
    let s = 4242;
    const rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < 600; i++) {
      const g = 100 + Math.floor(rng() * 60);
      bCtx.fillStyle = `rgb(${g},${g},${g})`;
      bCtx.fillRect(rng() * size, rng() * size, 3, 3);
    }
    for (let i = 0; i < 18; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const rad = 18 + rng() * 38;
      const grad = rCtx.createRadialGradient(px, py, 2, px, py, rad);
      grad.addColorStop(0, "rgba(18,18,18,0.95)"); // mirror-smooth puddle center
      grad.addColorStop(1, "rgba(95,95,95,0)");
      rCtx.fillStyle = grad;
      rCtx.beginPath();
      rCtx.arc(px, py, rad, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  const bump = new THREE.CanvasTexture(cBump);
  const roughness = new THREE.CanvasTexture(cRough);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  roughness.wrapS = roughness.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(22, 22);
  roughness.repeat.set(22, 22);
  return { bump, roughness };
}

export function createTokyoPostFxSystem(
  renderer: THREE.WebGLRenderer,
  tier: "low" | "balanced" | "high"
): TokyoPostFxSystem {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  const envMap = tier === "low" ? null : createProceduralTokyoEnvMap(renderer);
  const { bump: wetRoadBumpMap, roughness: wetRoadRoughMap } = createWetRoadMaps();
  disposables.push(wetRoadBumpMap, wetRoadRoughMap);

  // 1. Diagonal falling Tokyo rain sheet (centered around camera)
  const rainCount = tier === "low" ? 0 : tier === "high" ? 900 : 420;
  const rainPos = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPos[i * 3] = (Math.random() - 0.5) * 140;
    rainPos[i * 3 + 1] = Math.random() * 80;
    rainPos[i * 3 + 2] = (Math.random() - 0.5) * 140;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0xbae6fd,
    size: 0.45,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const rainPoints = rainCount > 0 ? new THREE.Points(rainGeo, rainMat) : null;
  if (rainPoints) {
    rainPoints.frustumCulled = false;
    group.add(rainPoints);
  }
  disposables.push(rainGeo, rainMat);

  // 2. Additive Dusk/Dawn God Ray light shafts
  const godRayGroup = new THREE.Group();
  const shaftCount = tier === "low" ? 0 : tier === "high" ? 6 : 3;
  const shaftGeo = new THREE.PlaneGeometry(46, 220);
  const shaftMat = new THREE.MeshBasicMaterial({
    color: 0xfde68a,
    transparent: true,
    opacity: 0.06,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  for (let i = 0; i < shaftCount; i++) {
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.set((i - shaftCount * 0.5) * 58, 92, -110 - (i % 2) * 50);
    shaft.rotation.set(0.18, 0.12 * (i - 1), -0.34);
    godRayGroup.add(shaft);
  }
  group.add(godRayGroup);
  disposables.push(shaftGeo, shaftMat);

  // 3. Expanding water ripple rings (Tokyo bayfront / wet plazas)
  const rippleGroup = new THREE.Group();
  const rippleGeo = new THREE.RingGeometry(0.85, 1.0, 32);
  rippleGeo.rotateX(-Math.PI / 2);
  const rippleMats: THREE.MeshBasicMaterial[] = [];
  const rippleMeshes: THREE.Mesh[] = [];
  const rippleCount = tier === "low" ? 0 : tier === "high" ? 8 : 4;
  for (let i = 0; i < rippleCount; i++) {
    const m = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(rippleGeo, m);
    mesh.position.set((i - rippleCount * 0.5) * 28, 0.14, (i % 2 === 0 ? 1 : -1) * 22);
    rippleGroup.add(mesh);
    rippleMats.push(m);
    rippleMeshes.push(mesh);
    disposables.push(m);
  }
  group.add(rippleGroup);
  disposables.push(rippleGeo);

  // 4. Pooled soft volumetric exhaust / street steam puffs (circular radial texture, never blocky squares!)
  const steamCanvas = document.createElement("canvas");
  steamCanvas.width = 64;
  steamCanvas.height = 64;
  const scCtx = steamCanvas.getContext("2d");
  if (scCtx) {
    const grad = scCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(226,232,240,0.65)");
    grad.addColorStop(0.5, "rgba(226,232,240,0.22)");
    grad.addColorStop(1, "rgba(226,232,240,0)");
    scCtx.fillStyle = grad;
    scCtx.fillRect(0, 0, 64, 64);
  }
  const steamTex = new THREE.CanvasTexture(steamCanvas);
  const steamCount = tier === "low" ? 0 : tier === "high" ? 48 : 24;
  const steamPos = new Float32Array(steamCount * 3);
  const steamPhase = new Float32Array(steamCount);
  for (let i = 0; i < steamCount; i++) {
    steamPhase[i] = Math.random();
    steamPos[i * 3 + 1] = -200;
  }
  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute("position", new THREE.BufferAttribute(steamPos, 3));
  const steamMat = new THREE.PointsMaterial({
    map: steamTex,
    color: 0xe2e8f0,
    size: 1.9,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const steamPoints = steamCount > 0 ? new THREE.Points(steamGeo, steamMat) : null;
  if (steamPoints) {
    steamPoints.frustumCulled = false;
    group.add(steamPoints);
  }
  disposables.push(steamTex, steamGeo, steamMat);

  return {
    group,
    envMap,
    wetRoadBumpMap,
    wetRoadRoughMap,
    update: (dt, elapsed, cameraPos, carPos, carSpeedMs, fx, nightFactor) => {
      // Rain update (loops tightly around active camera)
      if (rainPoints) {
        rainPoints.visible = fx.rain;
        if (fx.rain) {
          const attr = rainGeo.getAttribute("position") as THREE.BufferAttribute;
          for (let i = 0; i < rainCount; i++) {
            let y = attr.getY(i) - dt * 62;
            let x = attr.getX(i) + dt * 4.5;
            if (y < -2) {
              y = 74;
              x = cameraPos.x + (Math.random() - 0.5) * 140;
              attr.setZ(i, cameraPos.z + (Math.random() - 0.5) * 140);
            }
            attr.setX(i, x);
            attr.setY(i, y);
          }
          attr.needsUpdate = true;
        }
      }

      // God rays (strongest at dawn/dusk/day, soft fade at midnight)
      godRayGroup.visible = fx.godRays;
      if (fx.godRays) {
        shaftMat.opacity = Math.max(0.015, (1 - nightFactor * 0.72) * 0.075);
      }

      // Water / puddle ripples
      rippleGroup.visible = fx.rain || fx.wetRoads;
      if (rippleGroup.visible) {
        for (let i = 0; i < rippleMeshes.length; i++) {
          const p = (elapsed * 0.55 + i * 0.27) % 1;
          const sc = 0.4 + p * 4.5;
          rippleMeshes[i].scale.set(sc, 1, sc);
          rippleMats[i].opacity = (1 - p) * (fx.rain ? 0.35 : 0.14);
        }
      }

      // Street steam / car exhaust puffs
      if (steamPoints) {
        steamPoints.visible = fx.steam;
        if (fx.steam) {
          const attr = steamGeo.getAttribute("position") as THREE.BufferAttribute;
          for (let i = 0; i < steamCount; i++) {
            steamPhase[i] = (steamPhase[i] + dt * (carPos ? 0.8 : 0.25)) % 1;
            const p = steamPhase[i];
            if (carPos && Math.abs(carSpeedMs) > 2) {
              const spread = (i % 5 - 2) * 0.35;
              attr.setXYZ(
                i,
                carPos.x + spread + Math.sin(elapsed * 2 + i) * p * 1.4,
                carPos.y + 0.35 + p * 1.5,
                carPos.z + p * 4.5
              );
            } else {
              // Ambient Shibuya manhole / vent steam plumes
              const gx = ((i % 6) - 2.5) * 48;
              const gz = (Math.floor(i / 6) % 5 - 2) * 52;
              attr.setXYZ(i, gx + Math.sin(elapsed + i) * p * 2, 0.5 + p * 9.5, gz);
            }
          }
          attr.needsUpdate = true;
        }
      }
    },
    dispose: () => {
      envMap?.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
