/**
 * Procedural Tokyo 3D Architecture, Facade Atlases & Iconic Landmark Builder.
 *
 * Zero extra network bytes: generates crisp UV-mapped facade + emissive night
 * window textures on offscreen canvases scaled to the active hardware tier
 * (256px Lite / 512px Balanced / 1024px Full), plus lightweight parametric
 * assemblies for Shibuya Scramble billboards, Tokyo Tower, Tokyo Skytree,
 * Mode Gakuen Cocoon Tower, Tokyo Metropolitan Gov Towers, Tokyo Station
 * Marunouchi domes, and Odaiba Bayfront accents.
 */

import * as THREE from "three";
import { latLonToEnu, isTokyoBbox } from "./geo";
import type { TerrainSampler } from "./terrain";
import type { GeoPoint } from "./types";

export interface FacadeAtlasSet {
  commercialMap: THREE.CanvasTexture;
  commercialEmissive: THREE.CanvasTexture;
  residentialMap: THREE.CanvasTexture;
  residentialEmissive: THREE.CanvasTexture;
  billboardTex: THREE.CanvasTexture;
  dispose: () => void;
}

function makeHash(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildFacadePair(
  size: number,
  kind: "commercial" | "residential"
): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const cMap = document.createElement("canvas");
  const cEm = document.createElement("canvas");
  cMap.width = cEm.width = size;
  cMap.height = cEm.height = size;
  const ctx = cMap.getContext("2d");
  const emCtx = cEm.getContext("2d");
  const rng = makeHash(kind === "commercial" ? 13113 : 13104);

  if (ctx && emCtx) {
    // Base cladding tone
    ctx.fillStyle = kind === "commercial" ? "#263345" : "#404550";
    ctx.fillRect(0, 0, size, size);
    emCtx.fillStyle = "#000000";
    emCtx.fillRect(0, 0, size, size);

    const cols = kind === "commercial" ? 8 : 6;
    const rows = kind === "commercial" ? 12 : 10;
    const cw = size / cols;
    const ch = size / rows;

    // Horizontal architectural spandrel bands / balconies
    for (let r = 0; r < rows; r++) {
      const y = r * ch;
      ctx.fillStyle =
        kind === "commercial"
          ? r % 4 === 0
            ? "#1e293b"
            : "#334155"
          : "#525866";
      ctx.fillRect(0, y, size, ch * (kind === "commercial" ? 0.22 : 0.34));

      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const padX = cw * (kind === "commercial" ? 0.1 : 0.16);
        const padY = ch * (kind === "commercial" ? 0.24 : 0.36);
        const w = cw - padX * 2;
        const h = ch - padY - ch * 0.08;

        const isLit = rng() > (kind === "commercial" ? 0.68 : 0.76);
        const warm = rng() > 0.38;
        const cool = rng() > 0.7;

        // Daylight window reflection gradient
        const grad = ctx.createLinearGradient(x + padX, y + padY, x + padX, y + padY + h);
        if (kind === "commercial") {
          grad.addColorStop(0, cool ? "#4b6f93" : "#38506b");
          grad.addColorStop(1, "#1e2f44");
        } else {
          grad.addColorStop(0, "#3b4759");
          grad.addColorStop(1, "#222933");
        }
        ctx.fillStyle = grad;
        ctx.fillRect(x + padX, y + padY, w, h);

        // Emissive interior window light (scaled by environment night factor)
        if (isLit) {
          emCtx.fillStyle = warm
            ? kind === "commercial"
              ? "#fed7aa"
              : "#fdba74"
            : cool
              ? "#bae6fd"
              : "#cbd5e1";
          emCtx.fillRect(x + padX, y + padY, w, h);
        }
      }
    }

    // Subtle vertical mullions for crisp skyscraper feel
    if (kind === "commercial") {
      ctx.fillStyle = "rgba(15, 23, 42, 0.55)";
      for (let c = 0; c <= cols; c++) {
        ctx.fillRect(c * cw - 1, 0, 2, size);
      }
    }
  }

  const map = new THREE.CanvasTexture(cMap);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissive = new THREE.CanvasTexture(cEm);
  emissive.wrapS = THREE.RepeatWrapping;
  emissive.wrapT = THREE.RepeatWrapping;
  emissive.colorSpace = THREE.SRGBColorSpace;

  return { map, emissive };
}

function buildTokyoBillboardTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = Math.max(128, Math.floor(size * 0.5));
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const w = canvas.width;
    const h = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#0ea5e9");
    grad.addColorStop(0.35, "#3b82f6");
    grad.addColorStop(0.7, "#ec4899");
    grad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Stylized neon grid stripes (non-copyrighted geometric cyber signage)
    ctx.fillStyle = "rgba(2, 6, 23, 0.35)";
    for (let y = 0; y < h; y += 6) {
      ctx.fillRect(0, y, w, 2);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = Math.max(2, Math.floor(h / 45));
    ctx.strokeRect(8, 8, w - 16, h - 16);

    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.floor(h * 0.32)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("TOKYO · 渋谷", w / 2, h * 0.42);
    ctx.fillStyle = "#e0f2fe";
    ctx.font = `600 ${Math.floor(h * 0.14)}px monospace`;
    ctx.fillText("LIVE 3D URBAN TWIN", w / 2, h * 0.72);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFacadeAtlasSet(tier: "low" | "balanced" | "high"): FacadeAtlasSet {
  const size = tier === "low" ? 256 : tier === "high" ? 1024 : 512;
  const commercial = buildFacadePair(size, "commercial");
  const residential = buildFacadePair(size, "residential");
  const billboardTex = buildTokyoBillboardTexture(size);

  return {
    commercialMap: commercial.map,
    commercialEmissive: commercial.emissive,
    residentialMap: residential.map,
    residentialEmissive: residential.emissive,
    billboardTex,
    dispose: () => {
      commercial.map.dispose();
      commercial.emissive.dispose();
      residential.map.dispose();
      residential.emissive.dispose();
      billboardTex.dispose();
    },
  };
}

export interface LandmarkBuildResult {
  group: THREE.Group;
  beaconMaterials: THREE.MeshBasicMaterial[];
  billboardMaterials: THREE.MeshBasicMaterial[];
  count: number;
  dispose: () => void;
}

/**
 * Builds lightweight parametric Tokyo iconic landmarks whenever their real GPS
 * coordinates lie inside the loaded district radius.
 */
export function buildTokyoLandmarks(
  origin: GeoPoint,
  radiusMeters: number,
  terrain: TerrainSampler,
  billboardTex: THREE.CanvasTexture
): LandmarkBuildResult {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const beaconMaterials: THREE.MeshBasicMaterial[] = [];
  const billboardMaterials: THREE.MeshBasicMaterial[] = [];
  let count = 0;

  if (!isTokyoBbox(origin.lat, origin.lon)) {
    return {
      group,
      beaconMaterials,
      billboardMaterials,
      count: 0,
      dispose: () => {},
    };
  }

  const maxDist = radiusMeters * 1.45;
  const inRange = (lat: number, lon: number) => {
    const p = latLonToEnu(lat, lon, origin);
    return Math.hypot(p.x, p.z) <= maxDist ? p : null;
  };

  // Helper for blinking red aviation beacons
  const makeBeacon = (x: number, y: number, z: number, r = 1.6) => {
    const g = new THREE.SphereGeometry(r, 8, 8);
    const m = new THREE.MeshBasicMaterial({ color: 0xff2a3c });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    group.add(mesh);
    beaconMaterials.push(m);
    disposables.push(g, m);
  };

  // 1. Shibuya Scramble Crossing giant LED corner billboards + plaza canopy
  const shibuyaPos = inRange(35.6595, 139.7006);
  if (shibuyaPos) {
    const by = terrain.sampleHeight(shibuyaPos.x, shibuyaPos.z);
    const bMat = new THREE.MeshBasicMaterial({
      map: billboardTex,
      side: THREE.DoubleSide,
    });
    billboardMaterials.push(bMat);
    disposables.push(bMat);

    // Three corner digital billboards framing the scramble intersection
    const screenConfigs = [
      { dx: 24, dz: -26, w: 30, h: 15, y: 19, ry: -0.78 },
      { dx: -26, dz: -24, w: 26, h: 13, y: 18, ry: 0.72 },
      { dx: 28, dz: 20, w: 22, h: 11, y: 17, ry: -2.2 },
    ];
    for (const sc of screenConfigs) {
      const geo = new THREE.PlaneGeometry(sc.w, sc.h);
      const mesh = new THREE.Mesh(geo, bMat);
      mesh.position.set(shibuyaPos.x + sc.dx, by + sc.y, shibuyaPos.z + sc.dz);
      mesh.rotation.y = sc.ry;
      group.add(mesh);
      disposables.push(geo);
    }

    // Glowing Hachiko station canopy awning
    const canopyGeo = new THREE.BoxGeometry(22, 0.9, 10);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.25,
      roughness: 0.35,
      metalness: 0.6,
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.set(shibuyaPos.x + 18, by + 5.6, shibuyaPos.z + 24);
    group.add(canopy);
    disposables.push(canopyGeo, canopyMat);
    count++;
  }

  // 2. Tokyo Tower (333 m)
  const towerPos = inRange(35.6586, 139.7454);
  if (towerPos) {
    const ty = terrain.sampleHeight(towerPos.x, towerPos.z);
    const orangeMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      emissive: 0xc2410c,
      emissiveIntensity: 0.32,
      roughness: 0.45,
      metalness: 0.4,
    });
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xfef3c7,
      emissiveIntensity: 0.22,
      roughness: 0.4,
      metalness: 0.3,
    });
    disposables.push(orangeMat, whiteMat);

    const segs: { y0: number; y1: number; rBot: number; rTop: number; mat: THREE.Material }[] = [
      { y0: 0, y1: 110, rBot: 36, rTop: 15, mat: orangeMat },
      { y0: 110, y1: 150, rBot: 15, rTop: 12, mat: whiteMat },
      { y0: 150, y1: 220, rBot: 12, rTop: 6.5, mat: orangeMat },
      { y0: 220, y1: 255, rBot: 6.5, rTop: 5.5, mat: whiteMat },
      { y0: 255, y1: 310, rBot: 4.5, rTop: 2.0, mat: orangeMat },
      { y0: 310, y1: 333, rBot: 1.6, rTop: 0.4, mat: whiteMat },
    ];
    for (const s of segs) {
      const g = new THREE.CylinderGeometry(s.rTop, s.rBot, s.y1 - s.y0, 4, 1);
      g.rotateY(Math.PI / 4);
      const m = new THREE.Mesh(g, s.mat);
      m.position.set(towerPos.x, ty + (s.y0 + s.y1) * 0.5, towerPos.z);
      group.add(m);
      disposables.push(g);
    }
    // Main Deck (150 m) & Top Deck (250 m)
    const d1Geo = new THREE.BoxGeometry(28, 12, 28);
    const d1 = new THREE.Mesh(d1Geo, whiteMat);
    d1.position.set(towerPos.x, ty + 148, towerPos.z);
    group.add(d1);
    const d2Geo = new THREE.CylinderGeometry(9, 10, 9, 8);
    const d2 = new THREE.Mesh(d2Geo, whiteMat);
    d2.position.set(towerPos.x, ty + 250, towerPos.z);
    group.add(d2);
    disposables.push(d1Geo, d2Geo);
    makeBeacon(towerPos.x, ty + 335, towerPos.z, 2.6);
    count++;
  }

  // 3. Tokyo Skytree (634 m) — sleek inner core + outer diagrid steel lattice
  const skytreePos = inRange(35.7101, 139.8107);
  if (skytreePos) {
    const sy = terrain.sampleHeight(skytreePos.x, skytreePos.z);
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.14,
      roughness: 0.38,
      metalness: 0.62,
    });
    const latticeMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.72,
      roughness: 0.2,
      metalness: 0.7,
    });
    disposables.push(steelMat, latticeMat, deckMat);

    const lowerGeo = new THREE.CylinderGeometry(13, 30, 350, 6, 10);
    const lower = new THREE.Mesh(lowerGeo, steelMat);
    lower.position.set(skytreePos.x, sy + 175, skytreePos.z);
    group.add(lower);

    const lowerLatGeo = new THREE.CylinderGeometry(15.5, 34, 350, 6, 14);
    const lowerLat = new THREE.Mesh(lowerLatGeo, latticeMat);
    lowerLat.position.set(skytreePos.x, sy + 175, skytreePos.z);
    group.add(lowerLat);

    const midGeo = new THREE.CylinderGeometry(8, 13, 145, 8, 6);
    const mid = new THREE.Mesh(midGeo, steelMat);
    mid.position.set(skytreePos.x, sy + 350 + 72.5, skytreePos.z);
    group.add(mid);

    const spireGeo = new THREE.CylinderGeometry(0.8, 4.5, 139, 8);
    const spire = new THREE.Mesh(spireGeo, steelMat);
    spire.position.set(skytreePos.x, sy + 495 + 69.5, skytreePos.z);
    group.add(spire);

    const tembo1Geo = new THREE.CylinderGeometry(23, 21, 18, 16);
    const tembo1 = new THREE.Mesh(tembo1Geo, deckMat);
    tembo1.position.set(skytreePos.x, sy + 350, skytreePos.z);
    group.add(tembo1);

    const tembo2Geo = new THREE.CylinderGeometry(14, 14, 10, 16);
    const tembo2 = new THREE.Mesh(tembo2Geo, deckMat);
    tembo2.position.set(skytreePos.x, sy + 450, skytreePos.z);
    group.add(tembo2);

    disposables.push(lowerGeo, lowerLatGeo, midGeo, spireGeo, tembo1Geo, tembo2Geo);
    makeBeacon(skytreePos.x, sy + 636, skytreePos.z, 3.0);
    count++;
  }

  // 4. Shinjuku Mode Gakuen Cocoon Tower (204 m)
  const cocoonPos = inRange(35.6916, 139.6969);
  if (cocoonPos) {
    const cy = terrain.sampleHeight(cocoonPos.x, cocoonPos.z);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.16,
      roughness: 0.25,
      metalness: 0.72,
    });
    const geo = new THREE.CylinderGeometry(11, 17, 204, 12, 6);
    // Gentle elliptical cocoon bulge
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const t = (y + 102) / 204;
      const bulge = 0.85 + Math.sin(t * Math.PI) * 0.42;
      p.setX(i, p.getX(i) * bulge * 1.15);
      p.setZ(i, p.getZ(i) * bulge * 0.82);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, glassMat);
    mesh.position.set(cocoonPos.x, cy + 102, cocoonPos.z);
    group.add(mesh);
    disposables.push(geo, glassMat);
    makeBeacon(cocoonPos.x, cy + 206, cocoonPos.z, 2.0);
    count++;
  }

  // 5. Tokyo Station Marunouchi red-brick twin octagonal domes
  const tokyoStnPos = inRange(35.6812, 139.7662);
  if (tokyoStnPos) {
    const sy = terrain.sampleHeight(tokyoStnPos.x, tokyoStnPos.z);
    const brickMat = new THREE.MeshStandardMaterial({
      color: 0x9a3412,
      roughness: 0.78,
      metalness: 0.12,
    });
    const slateMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.5,
      metalness: 0.45,
    });
    const hallGeo = new THREE.BoxGeometry(24, 18, 128);
    const hall = new THREE.Mesh(hallGeo, brickMat);
    hall.position.set(tokyoStnPos.x - 42, sy + 9, tokyoStnPos.z);
    group.add(hall);
    disposables.push(hallGeo, brickMat, slateMat);

    for (const dz of [-54, 54]) {
      const dGeo = new THREE.SphereGeometry(11.5, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      const dome = new THREE.Mesh(dGeo, slateMat);
      dome.position.set(tokyoStnPos.x - 42, sy + 18, tokyoStnPos.z + dz);
      group.add(dome);
      disposables.push(dGeo);
    }
    count++;
  }

  // 6. Odaiba Bayfront glowing sphere building accent
  const odaibaPos = inRange(35.6272, 139.7745);
  if (odaibaPos) {
    const oy = terrain.sampleHeight(odaibaPos.x, odaibaPos.z);
    const sphereMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.3,
      roughness: 0.22,
      metalness: 0.85,
    });
    const sGeo = new THREE.SphereGeometry(16, 18, 14);
    const sphere = new THREE.Mesh(sGeo, sphereMat);
    sphere.position.set(odaibaPos.x, oy + 78, odaibaPos.z);
    group.add(sphere);
    disposables.push(sGeo, sphereMat);
    makeBeacon(odaibaPos.x, oy + 102, odaibaPos.z, 2.0);
    count++;
  }

  // 7. Asakusa Kaminarimon (Thunder Gate) — Reel 1 signature wireframe + glowing lantern
  const asakusaPos = inRange(35.7111, 139.7963);
  if (asakusaPos) {
    const ay = terrain.sampleHeight(asakusaPos.x, asakusaPos.z);
    const vermilionMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.35,
      roughness: 0.5,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.72,
      metalness: 0.3,
    });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xfb923c,
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    disposables.push(vermilionMat, roofMat, lanternMat, wireMat);

    // 4 main gate pillars
    const pilGeo = new THREE.CylinderGeometry(0.65, 0.72, 11.5, 10);
    for (const px of [-9.5, -3.5, 3.5, 9.5]) {
      const p = new THREE.Mesh(pilGeo, vermilionMat);
      p.position.set(asakusaPos.x + px, ay + 5.75, asakusaPos.z);
      group.add(p);
    }
    // Cross lintel beams
    const beamGeo = new THREE.BoxGeometry(22, 1.4, 3.2);
    const beam = new THREE.Mesh(beamGeo, vermilionMat);
    beam.position.set(asakusaPos.x, ay + 10.6, asakusaPos.z);
    group.add(beam);

    // Curved dark tiled gable roof
    const roofGeo = new THREE.CylinderGeometry(4.5, 13.5, 4.8, 4);
    roofGeo.rotateY(Math.PI / 4);
    roofGeo.scale(1.65, 1, 0.75);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(asakusaPos.x, ay + 13.8, asakusaPos.z);
    group.add(roof);

    // Giant hanging Kaminarimon paper lantern + wireframe ribs
    const lanGeo = new THREE.SphereGeometry(2.85, 14, 12);
    lanGeo.scale(1, 1.38, 1);
    const lantern = new THREE.Mesh(lanGeo, lanternMat);
    lantern.position.set(asakusaPos.x, ay + 6.8, asakusaPos.z);
    const lanternWire = new THREE.Mesh(lanGeo, wireMat);
    lanternWire.scale.set(1.03, 1.41, 1.03);
    lanternWire.position.set(asakusaPos.x, ay + 6.8, asakusaPos.z);
    group.add(lantern, lanternWire);

    disposables.push(pilGeo, beamGeo, roofGeo, lanGeo);
    count++;
  }

  // 8. Instanced Vertical Japanese Neon Blade Signs & Overhead Power Lines (Reel 1 & 2)
  const isNightlifeHub = Boolean(
    inRange(35.6947, 139.7026) || // Kabukicho
      inRange(35.6595, 139.7006) || // Shibuya
      inRange(35.6984, 139.7731) || // Akihabara
      inRange(35.6717, 139.7649) // Ginza
  );
  if (isNightlifeHub) {
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 64;
    signCanvas.height = 256;
    const sCtx = signCanvas.getContext("2d");
    if (sCtx) {
      sCtx.fillStyle = "#090d16";
      sCtx.fillRect(0, 0, 64, 256);
      sCtx.fillStyle = "#ffffff";
      sCtx.font = "bold 34px sans-serif";
      sCtx.textAlign = "center";
      ["東", "京", "電", "脳", "街"].forEach((ch, idx) => {
        sCtx.fillText(ch, 32, 42 + idx * 46);
      });
    }
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signGeo = new THREE.BoxGeometry(0.45, 7.6, 2.2);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex, color: 0xffffff });
    const signCount = 44;
    const signs = new THREE.InstancedMesh(signGeo, signMat, signCount);
    const dummy = new THREE.Object3D();
    const neonPalette = [0x38bdf8, 0xf472b6, 0xfb923c, 0xa78bfa, 0x34d399, 0xfde047];
    const tmpCol = new THREE.Color();
    const rng = makeHash(356947);
    for (let i = 0; i < signCount; i++) {
      const ang = (i / signCount) * Math.PI * 2 + rng() * 0.25;
      const dist = 28 + rng() * 140;
      const sx = Math.cos(ang) * dist;
      const sz = Math.sin(ang) * dist;
      const sy = terrain.sampleHeight(sx, sz) + 9 + rng() * 20;
      dummy.position.set(sx, sy, sz);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(1, 0.75 + rng() * 0.9, 1);
      dummy.updateMatrix();
      signs.setMatrixAt(i, dummy.matrix);
      tmpCol.setHex(neonPalette[i % neonPalette.length]);
      signs.setColorAt(i, tmpCol);
    }
    signs.instanceMatrix.needsUpdate = true;
    if (signs.instanceColor) signs.instanceColor.needsUpdate = true;
    billboardMaterials.push(signMat);
    group.add(signs);
    disposables.push(signTex, signGeo, signMat);

    // Overhead power lines (classic Tokyo side-street detail)
    const wireVerts: number[] = [];
    for (let i = -3; i <= 3; i++) {
      const zLine = i * 42 + 12;
      const yBase = terrain.sampleHeight(0, zLine) + 8.4;
      wireVerts.push(-140, yBase, zLine, 140, yBase, zLine);
      wireVerts.push(-140, yBase + 0.8, zLine + 0.8, 140, yBase + 0.8, zLine + 0.8);
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute("position", new THREE.Float32BufferAttribute(wireVerts, 3));
    const wMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.45 });
    group.add(new THREE.LineSegments(wGeo, wMat));
    disposables.push(wGeo, wMat);

    // Floating amber tactical POI pins (matching Reel 1 Kabukicho/Ginza target markers)
    const pinGeo = new THREE.OctahedronGeometry(1.8, 0);
    const pinMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true });
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + 0.4;
      const r = 46 + (p % 2) * 32;
      const pin = new THREE.Mesh(pinGeo, pinMat);
      pin.position.set(Math.cos(a) * r, terrain.sampleHeight(Math.cos(a) * r, Math.sin(a) * r) + 42, Math.sin(a) * r);
      group.add(pin);
    }
    disposables.push(pinGeo, pinMat);
  }

  return {
    group,
    beaconMaterials,
    billboardMaterials,
    count,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) disposables[i].dispose();
    },
  };
}
