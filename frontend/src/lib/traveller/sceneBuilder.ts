/**
 * Ultra-fast batched Three.js district mesh builder with Tokyo Architecture.
 *
 * Merges hundreds of OSM buildings (split into Commercial glass & Residential
 * UV-mapped facade atlases with emissive night windows), elevated expressway &
 * rail viaduct piers, crosswalks (incl. Shibuya Scramble diagonal X-paint),
 * parks, street trees, rooftop props/beacons, traffic signals, and iconic
 * Tokyo landmarks into ~20 draw calls total for smooth 60 FPS even on i3/UHD.
 */

import * as THREE from "three";
import { isTokyoBbox, latLonToEnu } from "./geo";
import {
  buildTokyoLandmarks,
  createFacadeAtlasSet,
  type FacadeAtlasSet,
  type LandmarkBuildResult,
} from "./tokyoArchitecture";
import type { TerrainSampler } from "./terrain";
import type { DistrictChunkData, TravellerRail, Vec2 } from "./types";

export interface SignalLightRef {
  pos: Vec2;
  redMat: THREE.MeshBasicMaterial;
  greenMat: THREE.MeshBasicMaterial;
}

export interface BuiltDistrictScene {
  group: THREE.Group;
  buildingMesh: THREE.Mesh; // Commercial / primary merged mesh (kept for compatibility)
  buildingMeshes: THREE.Mesh[];
  buildingMaterials: THREE.MeshStandardMaterial[];
  buildingEdges: THREE.LineSegments;
  buildingPointCloud: THREE.Points;
  roadMesh: THREE.Mesh;
  roadMarkingMesh: THREE.LineSegments;
  railBedMesh: THREE.Mesh;
  railSteelMesh: THREE.LineSegments;
  sleepersMesh: THREE.InstancedMesh | null;
  lampsMesh: THREE.InstancedMesh | null;
  waterMesh: THREE.Mesh | null;
  groundMesh: THREE.Mesh;
  gridHelper: THREE.LineSegments;
  landmarks: LandmarkBuildResult | null;
  beaconMaterials: THREE.MeshBasicMaterial[];
  signalLights: SignalLightRef[];
  dispose: () => void;
}

/** Merges non-indexed BufferGeometries sharing position/normal/uv/color attributes. */
function mergeSimpleGeometries(
  geometries: THREE.BufferGeometry[],
  includeUv = false
): THREE.BufferGeometry {
  if (geometries.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute("color", new THREE.BufferAttribute(new Float32Array(0), 3));
    if (includeUv) {
      empty.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(0), 2));
    }
    return empty;
  }

  let totalVerts = 0;
  const nonIndexed: THREE.BufferGeometry[] = [];
  for (let i = 0; i < geometries.length; i++) {
    const g = geometries[i].index ? geometries[i].toNonIndexed() : geometries[i];
    const pos = g.getAttribute("position");
    if (!pos || pos.count === 0) {
      if (g !== geometries[i]) g.dispose();
      continue;
    }
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    totalVerts += pos.count;
    nonIndexed.push(g);
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = includeUv ? new Float32Array(totalVerts * 2) : null;

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const n = g.getAttribute("normal") as THREE.BufferAttribute;
    const c = g.getAttribute("color") as THREE.BufferAttribute | undefined;
    const u = includeUv ? (g.getAttribute("uv") as THREE.BufferAttribute | undefined) : undefined;
    positions.set(p.array as Float32Array, offset * 3);
    normals.set(n.array as Float32Array, offset * 3);
    if (c) {
      colors.set(c.array as Float32Array, offset * 3);
    } else {
      for (let k = 0; k < p.count * 3; k++) colors[offset * 3 + k] = 0.85;
    }
    if (uvs && u) {
      uvs.set(u.array as Float32Array, offset * 2);
    }
    offset += p.count;
    if (g !== geometries[i]) g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  if (uvs) merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

function appendQuad(
  pos: number[],
  norm: number[],
  col: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  rgb: [number, number, number]
): void {
  const pushV = (v: [number, number, number]) => {
    pos.push(v[0], v[1], v[2]);
    norm.push(0, 1, 0);
    col.push(rgb[0], rgb[1], rgb[2]);
  };
  pushV(a);
  pushV(b);
  pushV(c);
  pushV(a);
  pushV(c);
  pushV(d);
}

function buildRibbon(
  points: Vec2[],
  width: number,
  yOffset: number,
  terrain: TerrainSampler,
  rgb: [number, number, number],
  outPos: number[],
  outNorm: number[],
  outCol: number[],
  elevOffsetM = 0
): void {
  const halfW = width * 0.5;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const nx = (-dz / len) * halfW;
    const nz = (dx / len) * halfW;
    const y0 = terrain.sampleHeight(p0.x, p0.z) + yOffset + elevOffsetM;
    const y1 = terrain.sampleHeight(p1.x, p1.z) + yOffset + elevOffsetM;

    appendQuad(
      outPos,
      outNorm,
      outCol,
      [p0.x + nx, y0, p0.z + nz],
      [p1.x + nx, y1, p1.z + nz],
      [p1.x - nx, y1, p1.z - nz],
      [p0.x - nx, y0, p0.z - nz],
      rgb
    );
  }
}

function hexToRgbTuple(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function createSubtleGroundTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#161b22";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(56,189,248,0.08)";
    ctx.lineWidth = 1;
    const step = 32;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i + 0.5, 0);
      ctx.lineTo(i + 0.5, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i + 0.5);
      ctx.lineTo(size, i + 0.5);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(148,163,184,0.16)";
    ctx.beginPath();
    ctx.moveTo(0.5, 0);
    ctx.lineTo(0.5, size);
    ctx.moveTo(0, 0.5);
    ctx.lineTo(size, 0.5);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(42, 42);
  return tex;
}

export function buildDistrictScene(
  chunk: DistrictChunkData,
  terrain: TerrainSampler,
  qualityTier: "low" | "balanced" | "high" = "balanced"
): BuiltDistrictScene {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const inTokyo = isTokyoBbox(chunk.origin.lat, chunk.origin.lon);
  const dummy = new THREE.Object3D();

  const atlas: FacadeAtlasSet = createFacadeAtlasSet(qualityTier);
  disposables.push(atlas);

  // 1. Displaced terrain ground mesh + crisp horizon grid
  const groundSize = Math.max(1200, chunk.radiusMeters * 2.8);
  const segs = qualityTier === "low" ? 28 : 42;
  const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize, segs, segs);
  groundGeo.rotateX(-Math.PI / 2);
  const gPos = groundGeo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < gPos.count; i++) {
    const gx = gPos.getX(i);
    const gz = gPos.getZ(i);
    gPos.setY(i, terrain.sampleHeight(gx, gz) - 0.06);
  }
  groundGeo.computeVertexNormals();
  const groundTex = createSubtleGroundTexture();
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: groundTex,
    roughness: 0.94,
    metalness: 0.08,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  disposables.push(groundGeo, groundTex, groundMat);

  // Subtle contour grid lines
  const gridVerts: number[] = [];
  const gridExtent = Math.min(720, Math.max(520, chunk.radiusMeters * 1.15));
  const gridStep = 60;
  for (let g = -gridExtent; g <= gridExtent; g += gridStep) {
    const seg = 20;
    for (let s = 0; s < seg; s++) {
      const t0 = -gridExtent + (s / seg) * gridExtent * 2;
      const t1 = -gridExtent + ((s + 1) / seg) * gridExtent * 2;
      gridVerts.push(g, terrain.sampleHeight(g, t0) + 0.04, t0);
      gridVerts.push(g, terrain.sampleHeight(g, t1) + 0.04, t1);
      gridVerts.push(t0, terrain.sampleHeight(t0, g) + 0.04, g);
      gridVerts.push(t1, terrain.sampleHeight(t1, g) + 0.04, g);
    }
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(gridVerts, 3));
  const gridMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.08,
  });
  const gridHelper = new THREE.LineSegments(gridGeo, gridMat);
  group.add(gridHelper);
  disposables.push(gridGeo, gridMat);

  // 2. Buildings split into Commercial glass & Residential masonry UV atlases
  const commGeos: THREE.BufferGeometry[] = [];
  const resGeos: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];
  const pointVerts: number[] = [];
  const roofProps: THREE.Matrix4[] = [];
  const beaconPositions: THREE.Vector3[] = [];
  const maxRoofProps = qualityTier === "low" ? 0 : qualityTier === "high" ? 280 : 120;

  for (let i = 0; i < chunk.buildings.length; i++) {
    const b = chunk.buildings[i];
    if (b.footprint.length < 3) continue;
    const baseElev = terrain.sampleHeight(b.centroid.x, b.centroid.z) + b.minHeight;
    const extrudeDepth = Math.max(2.5, b.height - b.minHeight);

    const shape = new THREE.Shape();
    shape.moveTo(b.footprint[0].x, -b.footprint[0].z);
    for (let k = 1; k < b.footprint.length; k++) {
      shape.lineTo(b.footprint[k].x, -b.footprint[k].z);
    }
    shape.closePath();

    let geo: THREE.BufferGeometry;
    try {
      geo = new THREE.ExtrudeGeometry(shape, {
        depth: extrudeDepth,
        bevelEnabled: false,
        curveSegments: 1,
      });
    } catch {
      continue;
    }
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, baseElev, 0);

    // Rescale ExtrudeGeometry world-meter UVs so windows repeat at true human floor scale
    const isCommercial =
      b.kind === "commercial" ||
      b.kind === "office" ||
      b.kind === "hotel" ||
      b.kind === "retail" ||
      b.height > 32;
    const uvAttr = geo.getAttribute("uv") as THREE.BufferAttribute | undefined;
    if (uvAttr) {
      const tileW = isCommercial ? 20 : 15;
      const tileH = isCommercial ? 34 : 26;
      for (let u = 0; u < uvAttr.count; u++) {
        uvAttr.setXY(u, uvAttr.getX(u) / tileW, uvAttr.getY(u) / tileH);
      }
    }

    // Subtle vertex color shading (respects OSM building:colour if provided)
    const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
    const normAttr = geo.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const colors = new Float32Array(posAttr.count * 3);
    const defaultTint: [number, number, number] = isCommercial
      ? [0.84, 0.90, 0.98]
      : [0.92, 0.90, 0.88];
    const baseTint = hexToRgbTuple(b.color, defaultTint);
    for (let v = 0; v < posAttr.count; v++) {
      const py = posAttr.getY(v);
      const isRoof = normAttr ? normAttr.getY(v) > 0.75 : false;
      const t = Math.max(0, Math.min(1, (py - baseElev) / Math.max(10, extrudeDepth)));
      const shade = isRoof ? 0.42 : 0.65 + t * 0.45;
      colors[v * 3] = Math.min(1, baseTint[0] * shade);
      colors[v * 3 + 1] = Math.min(1, baseTint[1] * shade);
      colors[v * 3 + 2] = Math.min(1, baseTint[2] * shade);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    if (isCommercial) commGeos.push(geo);
    else resGeos.push(geo);

    // Rooftop mechanical penthouse / HVAC units on mid/high-rise buildings
    if (roofProps.length < maxRoofProps && extrudeDepth >= 16 && b.radius >= 5.5) {
      const pw = Math.min(14, b.radius * 0.55);
      const pd = Math.min(11, b.radius * 0.42);
      const ph = extrudeDepth > 45 ? 4.2 : 2.6;
      dummy.position.set(b.centroid.x, baseElev + extrudeDepth + ph * 0.5, b.centroid.z);
      dummy.rotation.set(0, (i * 0.7) % Math.PI, 0);
      dummy.scale.set(pw, ph, pd);
      dummy.updateMatrix();
      roofProps.push(dummy.matrix.clone());
    }
    if (qualityTier !== "low" && b.height >= 72 && beaconPositions.length < 36) {
      beaconPositions.push(new THREE.Vector3(b.centroid.x, baseElev + extrudeDepth + 4.8, b.centroid.z));
    }

    // Lightweight architectural outline segments (roof + vertical corners)
    const fp = b.footprint;
    const topY = baseElev + extrudeDepth + 0.08;
    const botY = baseElev + 0.1;
    for (let k = 0; k < fp.length; k++) {
      const a = fp[k];
      const next = fp[(k + 1) % fp.length];
      edgeVerts.push(a.x, topY, a.z, next.x, topY, next.z);
      edgeVerts.push(a.x, botY, a.z, a.x, topY, a.z);
      const steps = Math.min(4, Math.max(2, Math.floor(extrudeDepth / 14)));
      for (let s = 0; s <= steps; s++) {
        const y = botY + (s / steps) * extrudeDepth;
        pointVerts.push(a.x, y, a.z);
      }
    }
  }
  dummy.scale.set(1, 1, 1);

  const commGeo = mergeSimpleGeometries(commGeos, true);
  const resGeo = mergeSimpleGeometries(resGeos, true);
  for (let i = 0; i < commGeos.length; i++) commGeos[i].dispose();
  for (let i = 0; i < resGeos.length; i++) resGeos[i].dispose();

  const commMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: atlas.commercialMap,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: atlas.commercialEmissive,
    emissiveIntensity: 0.25,
    roughness: 0.42,
    metalness: 0.45,
  });
  const resMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: atlas.residentialMap,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: atlas.residentialEmissive,
    emissiveIntensity: 0.22,
    roughness: 0.68,
    metalness: 0.18,
  });

  const buildingMesh = new THREE.Mesh(commGeo, commMat);
  const resBuildingMesh = new THREE.Mesh(resGeo, resMat);
  buildingMesh.castShadow = true;
  buildingMesh.receiveShadow = true;
  resBuildingMesh.castShadow = true;
  resBuildingMesh.receiveShadow = true;
  group.add(buildingMesh);
  group.add(resBuildingMesh);
  disposables.push(commGeo, resGeo, commMat, resMat);

  // Instanced rooftop mechanical boxes
  if (roofProps.length > 0) {
    const rpGeo = new THREE.BoxGeometry(1, 1, 1);
    const rpMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.85,
      metalness: 0.25,
    });
    const rpMesh = new THREE.InstancedMesh(rpGeo, rpMat, roofProps.length);
    for (let i = 0; i < roofProps.length; i++) rpMesh.setMatrixAt(i, roofProps[i]);
    rpMesh.instanceMatrix.needsUpdate = true;
    group.add(rpMesh);
    disposables.push(rpGeo, rpMat);
  }

  // Aviation obstruction beacons on tall Tokyo skyscrapers
  const beaconMaterials: THREE.MeshBasicMaterial[] = [];
  if (beaconPositions.length > 0) {
    const bGeo = new THREE.SphereGeometry(0.95, 6, 6);
    const bMat = new THREE.MeshBasicMaterial({ color: 0xff3b47 });
    const bMesh = new THREE.InstancedMesh(bGeo, bMat, beaconPositions.length);
    for (let i = 0; i < beaconPositions.length; i++) {
      dummy.position.copy(beaconPositions[i]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bMesh.setMatrixAt(i, dummy.matrix);
    }
    bMesh.instanceMatrix.needsUpdate = true;
    group.add(bMesh);
    beaconMaterials.push(bMat);
    disposables.push(bGeo, bMat);
  }

  const edgesGeo = new THREE.BufferGeometry();
  edgesGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgeVerts, 3));
  const edgesMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.22,
  });
  const buildingEdges = new THREE.LineSegments(edgesGeo, edgesMat);
  group.add(buildingEdges);
  disposables.push(edgesGeo, edgesMat);

  const pointsGeo = new THREE.BufferGeometry();
  pointsGeo.setAttribute("position", new THREE.Float32BufferAttribute(pointVerts, 3));
  const pointsMat = new THREE.PointsMaterial({
    color: 0x67e8f9,
    size: 1.6,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
  });
  const buildingPointCloud = new THREE.Points(pointsGeo, pointsMat);
  buildingPointCloud.visible = false;
  group.add(buildingPointCloud);
  disposables.push(pointsGeo, pointsMat);

  // 3. Roads, sidewalks, crosswalks, elevated expressway piers & lane markings
  const rPos: number[] = [];
  const rNorm: number[] = [];
  const rCol: number[] = [];
  const markingVerts: number[] = [];
  const lampPositions: { x: number; y: number; z: number }[] = [];
  const pierTransforms: THREE.Matrix4[] = [];

  for (let i = 0; i < chunk.roads.length; i++) {
    const road = chunk.roads[i];
    if (road.tunnel) continue;
    const isElevated = Boolean(road.bridge) || (road.layer ?? 0) >= 1;
    const elevM = isElevated ? Math.min(12, Math.max(6.2, (road.layer ?? 1) * 6.2)) : 0;
    const yOff =
      road.kind === "crossing"
        ? 0.25
        : road.kind === "motorway" || road.kind === "primary"
          ? 0.20
          : road.kind === "secondary"
            ? 0.17
            : road.kind === "pedestrian"
              ? 0.14
              : 0.13;
    const rgb: [number, number, number] =
      road.kind === "crossing"
        ? [0.92, 0.95, 0.99]
        : road.kind === "pedestrian"
          ? [0.24, 0.26, 0.30]
          : isElevated
            ? [0.20, 0.22, 0.26]
            : road.kind === "motorway" || road.kind === "primary"
              ? [0.15, 0.17, 0.21]
              : [0.13, 0.15, 0.18];
    // Raised concrete sidewalks/curbs flanking primary/secondary surface roads (Balanced/Full, 0 extra draw calls)
    if (
      qualityTier !== "low" &&
      !isElevated &&
      (road.kind === "primary" || road.kind === "secondary")
    ) {
      buildRibbon(
        road.points,
        road.width + 3.8,
        yOff - 0.045,
        terrain,
        [0.34, 0.37, 0.43],
        rPos,
        rNorm,
        rCol,
        elevM
      );
    }
    buildRibbon(road.points, road.width, yOff, terrain, rgb, rPos, rNorm, rCol, elevM);

    // Subtle Japanese lane markings + street lamps + viaduct piers
    if (road.kind === "motorway" || road.kind === "primary" || road.kind === "secondary") {
      for (let k = 0; k < road.points.length - 1; k++) {
        const a = road.points[k];
        const b = road.points[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 6) continue;
        const ya = terrain.sampleHeight(a.x, a.z) + yOff + elevM + 0.05;
        const yb = terrain.sampleHeight(b.x, b.z) + yOff + elevM + 0.05;
        markingVerts.push(a.x, ya, a.z, b.x, yb, b.z);

        // Edge lines on primary/motorway roads
        if (road.width >= 10) {
          const ex = (-dz / len) * (road.width * 0.46);
          const ez = (dx / len) * (road.width * 0.46);
          markingVerts.push(a.x + ex, ya, a.z + ez, b.x + ex, yb, b.z + ez);
          markingVerts.push(a.x - ex, ya, a.z - ez, b.x - ex, yb, b.z - ez);
        }

        // Elevated Shuto Expressway concrete support piers
        if (isElevated && pierTransforms.length < 180 && len >= 18) {
          const count = Math.max(1, Math.floor(len / 34));
          for (let p = 0; p < count; p++) {
            const t = (p + 0.5) / count;
            const px = a.x + dx * t;
            const pz = a.z + dz * t;
            const py = terrain.sampleHeight(px, pz);
            dummy.position.set(px, py + elevM * 0.5, pz);
            dummy.rotation.set(0, Math.atan2(dx, dz), 0);
            dummy.scale.set(1.6, elevM, 1.6);
            dummy.updateMatrix();
            pierTransforms.push(dummy.matrix.clone());
          }
        }

        if (!isElevated && lampPositions.length < 240 && len >= 24) {
          const nx = (-dz / len) * (road.width * 0.5 + 1.2);
          const nz = (dx / len) * (road.width * 0.5 + 1.2);
          const lx = (a.x + b.x) * 0.5 + nx;
          const lz = (a.z + b.z) * 0.5 + nz;
          lampPositions.push({ x: lx, y: terrain.sampleHeight(lx, lz), z: lz });
        }
      }
    }
  }
  dummy.scale.set(1, 1, 1);

  // Iconic Shibuya Scramble Crossing bold white zebra stripes
  if (inTokyo) {
    const shibuyaPos = latLonToEnu(35.6595, 139.7006, chunk.origin);
    if (Math.hypot(shibuyaPos.x, shibuyaPos.z) < chunk.radiusMeters * 0.9) {
      const sy = terrain.sampleHeight(shibuyaPos.x, shibuyaPos.z) + 0.29;
      const zebraRgb: [number, number, number] = [0.95, 0.97, 1.0];
      const stripes = [
        { a: { x: -16, z: -16 }, b: { x: 16, z: 16 } },
        { a: { x: -16, z: 16 }, b: { x: 16, z: -16 } },
        { a: { x: -18, z: -16 }, b: { x: 18, z: -16 } },
        { a: { x: -18, z: 16 }, b: { x: 18, z: 16 } },
        { a: { x: -16, z: -18 }, b: { x: -16, z: 18 } },
        { a: { x: 16, z: -18 }, b: { x: 16, z: 18 } },
      ];
      for (const st of stripes) {
        const dx = st.b.x - st.a.x;
        const dz = st.b.z - st.a.z;
        const len = Math.hypot(dx, dz);
        const ux = dx / len;
        const uz = dz / len;
        const nx = -uz;
        const nz = ux;
        const step = 1.65;
        for (let d = 1; d < len - 1; d += step) {
          const cx = shibuyaPos.x + st.a.x + ux * d;
          const cz = shibuyaPos.z + st.a.z + uz * d;
          const sw = 0.42;
          const sl = 2.1;
          appendQuad(
            rPos,
            rNorm,
            rCol,
            [cx - nx * sl - ux * sw, sy, cz - nz * sl - uz * sw],
            [cx - nx * sl + ux * sw, sy, cz - nz * sl + uz * sw],
            [cx + nx * sl + ux * sw, sy, cz + nz * sl + uz * sw],
            [cx + nx * sl - ux * sw, sy, cz + nz * sl - uz * sw],
            zebraRgb
          );
        }
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
  roadGeo.setAttribute("normal", new THREE.Float32BufferAttribute(rNorm, 3));
  roadGeo.setAttribute("color", new THREE.Float32BufferAttribute(rCol, 3));
  const roadMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.08,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  disposables.push(roadGeo, roadMat);

  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute("position", new THREE.Float32BufferAttribute(markingVerts, 3));
  const markMat = new THREE.LineBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.48,
  });
  const roadMarkingMesh = new THREE.LineSegments(markGeo, markMat);
  group.add(roadMarkingMesh);
  disposables.push(markGeo, markMat);

  // 4. Railway tracks: ballast/viaduct bed + dual steel rails + instanced sleepers + piers
  const tPos: number[] = [];
  const tNorm: number[] = [];
  const tCol: number[] = [];
  const steelVerts: number[] = [];
  const sleeperTransforms: THREE.Matrix4[] = [];

  const buildSingleRail = (rail: TravellerRail) => {
    const elevated = Boolean(rail.elevated);
    const elevM = elevated ? 5.6 : 0;
    const bedY = elevated ? 0.28 : 0.26;
    const bedRgb: [number, number, number] =
      rail.kind === "subway" ? [0.16, 0.22, 0.29] : elevated ? [0.36, 0.38, 0.42] : [0.27, 0.24, 0.22];
    buildRibbon(rail.points, 3.3, bedY, terrain, bedRgb, tPos, tNorm, tCol, elevM);

    const halfGauge = 0.72;
    for (let k = 0; k < rail.points.length - 1; k++) {
      const a = rail.points[k];
      const b = rail.points[k + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const nx = (-dz / len) * halfGauge;
      const nz = (dx / len) * halfGauge;
      const baseAdd = bedY + 0.14 + elevM;
      const ya = terrain.sampleHeight(a.x, a.z) + baseAdd;
      const yb = terrain.sampleHeight(b.x, b.z) + baseAdd;
      steelVerts.push(a.x + nx, ya, a.z + nz, b.x + nx, yb, b.z + nz);
      steelVerts.push(a.x - nx, ya, a.z - nz, b.x - nx, yb, b.z - nz);

      if (elevated && pierTransforms.length < 240 && len >= 22) {
        const pCount = Math.max(1, Math.floor(len / 32));
        for (let p = 0; p < pCount; p++) {
          const t = (p + 0.5) / pCount;
          const px = a.x + dx * t;
          const pz = a.z + dz * t;
          const py = terrain.sampleHeight(px, pz);
          dummy.position.set(px, py + elevM * 0.5, pz);
          dummy.rotation.set(0, Math.atan2(dx, dz), 0);
          dummy.scale.set(1.2, elevM, 1.2);
          dummy.updateMatrix();
          pierTransforms.push(dummy.matrix.clone());
        }
      }

      const count = Math.floor(len / 2.8);
      const yaw = Math.atan2(dx, dz);
      for (let s = 0; s < count && sleeperTransforms.length < 1800; s++) {
        const t = (s + 0.5) / Math.max(1, count);
        const sx = a.x + dx * t;
        const sz = a.z + dz * t;
        const sy = terrain.sampleHeight(sx, sz) + baseAdd - 0.08;
        dummy.position.set(sx, sy, sz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        sleeperTransforms.push(dummy.matrix.clone());
      }
    }
  };

  for (let i = 0; i < chunk.rails.length; i++) buildSingleRail(chunk.rails[i]);

  if (pierTransforms.length > 0) {
    const pGeo = new THREE.BoxGeometry(1, 1, 1);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.9,
      metalness: 0.1,
    });
    const pierMesh = new THREE.InstancedMesh(pGeo, pMat, pierTransforms.length);
    for (let i = 0; i < pierTransforms.length; i++) pierMesh.setMatrixAt(i, pierTransforms[i]);
    pierMesh.instanceMatrix.needsUpdate = true;
    group.add(pierMesh);
    disposables.push(pGeo, pMat);
  }

  const railBedGeo = new THREE.BufferGeometry();
  railBedGeo.setAttribute("position", new THREE.Float32BufferAttribute(tPos, 3));
  railBedGeo.setAttribute("normal", new THREE.Float32BufferAttribute(tNorm, 3));
  railBedGeo.setAttribute("color", new THREE.Float32BufferAttribute(tCol, 3));
  const railBedMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.12,
  });
  const railBedMesh = new THREE.Mesh(railBedGeo, railBedMat);
  group.add(railBedMesh);
  disposables.push(railBedGeo, railBedMat);

  const railSteelGeo = new THREE.BufferGeometry();
  railSteelGeo.setAttribute("position", new THREE.Float32BufferAttribute(steelVerts, 3));
  const railSteelMat = new THREE.LineBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.95,
  });
  const railSteelMesh = new THREE.LineSegments(railSteelGeo, railSteelMat);
  group.add(railSteelMesh);
  disposables.push(railSteelGeo, railSteelMat);

  let sleepersMesh: THREE.InstancedMesh | null = null;
  if (sleeperTransforms.length > 0) {
    const sGeo = new THREE.BoxGeometry(2.1, 0.12, 0.34);
    const sMat = new THREE.MeshStandardMaterial({
      color: 0x57483d,
      roughness: 0.9,
      metalness: 0.08,
    });
    sleepersMesh = new THREE.InstancedMesh(sGeo, sMat, sleeperTransforms.length);
    for (let i = 0; i < sleeperTransforms.length; i++) {
      sleepersMesh.setMatrixAt(i, sleeperTransforms[i]);
    }
    sleepersMesh.instanceMatrix.needsUpdate = true;
    group.add(sleepersMesh);
    disposables.push(sGeo, sMat);
  }

  // 5. Instanced street lamp poles
  let lampsMesh: THREE.InstancedMesh | null = null;
  if (lampPositions.length > 0) {
    const lGeo = new THREE.CylinderGeometry(0.11, 0.15, 6.2, 6);
    lGeo.translate(0, 3.1, 0);
    const lMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0xfde68a,
      emissiveIntensity: 0.35,
      roughness: 0.5,
      metalness: 0.7,
    });
    lampsMesh = new THREE.InstancedMesh(lGeo, lMat, lampPositions.length);
    for (let i = 0; i < lampPositions.length; i++) {
      const lp = lampPositions[i];
      dummy.position.set(lp.x, lp.y, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampsMesh.setMatrixAt(i, dummy.matrix);
    }
    lampsMesh.instanceMatrix.needsUpdate = true;
    group.add(lampsMesh);
    disposables.push(lGeo, lMat);

    // Painted soft amber/warm street-lamp light pools on wet Tokyo asphalt (1 draw call!)
    const poolCanvas = document.createElement("canvas");
    poolCanvas.width = 64;
    poolCanvas.height = 64;
    const pCtx = poolCanvas.getContext("2d");
    if (pCtx) {
      const grad = pCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, "rgba(253,224,138,0.42)");
      grad.addColorStop(0.5, "rgba(251,191,36,0.14)");
      grad.addColorStop(1, "rgba(251,191,36,0)");
      pCtx.fillStyle = grad;
      pCtx.fillRect(0, 0, 64, 64);
    }
    const poolTex = new THREE.CanvasTexture(poolCanvas);
    const poolGeo = new THREE.PlaneGeometry(13, 13);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.72,
    });
    const poolMesh = new THREE.InstancedMesh(poolGeo, poolMat, lampPositions.length);
    for (let i = 0; i < lampPositions.length; i++) {
      const lp = lampPositions[i];
      dummy.position.set(lp.x, lp.y + 0.27, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poolMesh.setMatrixAt(i, dummy.matrix);
    }
    poolMesh.instanceMatrix.needsUpdate = true;
    group.add(poolMesh);
    disposables.push(poolTex, poolGeo, poolMat);
  }

  // 6. Traffic signals (synchronized with liveTraffic.ts!)
  const signalLights: SignalLightRef[] = [];
  const signalsData = chunk.signals || [];
  const maxSignals = qualityTier === "low" ? 0 : qualityTier === "high" ? 32 : 16;
  if (signalsData.length > 0 && maxSignals > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.14, 5.4, 5);
    poleGeo.translate(0, 2.7, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.5 });
    const bulbGeo = new THREE.SphereGeometry(0.32, 6, 6);
    const slice = signalsData.slice(0, maxSignals);
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, slice.length);
    for (let i = 0; i < slice.length; i++) {
      const sp = slice[i];
      const sy = terrain.sampleHeight(sp.x, sp.z);
      dummy.position.set(sp.x, sy, sp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      const redMat = new THREE.MeshBasicMaterial({ color: 0x331111 });
      const greenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      const rBulb = new THREE.Mesh(bulbGeo, redMat);
      rBulb.position.set(sp.x, sy + 5.65, sp.z);
      const gBulb = new THREE.Mesh(bulbGeo, greenMat);
      gBulb.position.set(sp.x, sy + 5.05, sp.z);
      group.add(rBulb, gBulb);
      signalLights.push({ pos: sp, redMat, greenMat });
      disposables.push(redMat, greenMat);
    }
    poles.instanceMatrix.needsUpdate = true;
    group.add(poles);
    disposables.push(poleGeo, poleMat, bulbGeo);
  }

  // 7. Street trees (subtle sakura accents mixed into Tokyo parks/boulevards)
  const treesData = chunk.trees || [];
  const maxTrees = qualityTier === "low" ? 0 : qualityTier === "high" ? 260 : 120;
  if (treesData.length > 0 && maxTrees > 0) {
    const tSlice = treesData.slice(0, maxTrees);
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 3.6, 5);
    trunkGeo.translate(0, 1.8, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
    const crownGeo = new THREE.DodecahedronGeometry(2.4, 0);
    crownGeo.translate(0, 4.9, 0);
    const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, tSlice.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, tSlice.length);
    const green = new THREE.Color(0x2f6f44);
    const darkGreen = new THREE.Color(0x245536);
    const sakura = new THREE.Color(0xf9a8d4);
    for (let i = 0; i < tSlice.length; i++) {
      const tp = tSlice[i];
      const ty = terrain.sampleHeight(tp.x, tp.z);
      const sc = 0.78 + (i % 5) * 0.12;
      dummy.position.set(tp.x, ty, tp.z);
      dummy.rotation.set(0, (i * 1.1) % Math.PI, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
      crowns.setColorAt(i, inTokyo && i % 7 === 0 ? sakura : i % 2 === 0 ? green : darkGreen);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    group.add(trunks, crowns);
    disposables.push(trunkGeo, trunkMat, crownGeo, crownMat);
  }

  // 8. Parks & water polygons
  const parks = chunk.parks || [];
  const pGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < parks.length; i++) {
    const pk = parks[i];
    if (pk.polygon.length < 3) continue;
    const shape = new THREE.Shape();
    shape.moveTo(pk.polygon[0].x, -pk.polygon[0].z);
    for (let k = 1; k < pk.polygon.length; k++) shape.lineTo(pk.polygon[k].x, -pk.polygon[k].z);
    shape.closePath();
    try {
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.06, 0);
      pGeos.push(g);
    } catch {
      // skip degenerate
    }
  }
  if (pGeos.length > 0) {
    const pMerged = mergeSimpleGeometries(pGeos);
    for (let i = 0; i < pGeos.length; i++) pGeos[i].dispose();
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x1e462d,
      roughness: 0.96,
      metalness: 0.02,
    });
    group.add(new THREE.Mesh(pMerged, pMat));
    disposables.push(pMerged, pMat);
  }

  let waterMesh: THREE.Mesh | null = null;
  const wGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < chunk.waters.length; i++) {
    const w = chunk.waters[i];
    if (w.polygon.length < 3) continue;
    const shape = new THREE.Shape();
    shape.moveTo(w.polygon[0].x, -w.polygon[0].z);
    for (let k = 1; k < w.polygon.length; k++) shape.lineTo(w.polygon[k].x, -w.polygon[k].z);
    shape.closePath();
    try {
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.04, 0);
      wGeos.push(g);
    } catch {
      // Skip degenerate polygon
    }
  }
  if (wGeos.length > 0) {
    const wMerged = mergeSimpleGeometries(wGeos);
    for (let i = 0; i < wGeos.length; i++) wGeos[i].dispose();
    const wMat = new THREE.MeshStandardMaterial({
      color: 0x0c4a6e,
      roughness: 0.22,
      metalness: 0.65,
      transparent: true,
      opacity: 0.85,
    });
    waterMesh = new THREE.Mesh(wMerged, wMat);
    group.add(waterMesh);
    disposables.push(wMerged, wMat);
  }

  // 9. Iconic Tokyo Landmarks (Shibuya billboards, Tokyo Tower, Skytree, Cocoon, Tokyo Station, Odaiba)
  const landmarks = inTokyo
    ? buildTokyoLandmarks(chunk.origin, chunk.radiusMeters, terrain, atlas.billboardTex)
    : null;
  if (landmarks && landmarks.count > 0) {
    group.add(landmarks.group);
    beaconMaterials.push(...landmarks.beaconMaterials);
    disposables.push(landmarks);
  }

  return {
    group,
    buildingMesh,
    buildingMeshes: [buildingMesh, resBuildingMesh],
    buildingMaterials: [commMat, resMat],
    buildingEdges,
    buildingPointCloud,
    roadMesh,
    roadMarkingMesh,
    railBedMesh,
    railSteelMesh,
    sleepersMesh,
    lampsMesh,
    waterMesh,
    groundMesh,
    gridHelper,
    landmarks,
    beaconMaterials,
    signalLights,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) disposables[i].dispose();
    },
  };
}
