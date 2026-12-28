/**
 * Ultra-fast batched Three.js district mesh builder.
 *
 * Merges hundreds of OSM buildings, streets, crossings, water bodies, and
 * double-rail tracks (with instanced sleepers & street lamps) into ~8-12 draw
 * calls total so the 3D scene runs at a rock-solid 60 FPS on mid/low hardware.
 */

import * as THREE from "three";
import type { TerrainSampler } from "./terrain";
import type { DistrictChunkData, TravellerRail, Vec2 } from "./types";

export interface BuiltDistrictScene {
  group: THREE.Group;
  buildingMesh: THREE.Mesh;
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
  dispose: () => void;
}

/** Merges non-indexed BufferGeometries sharing position/normal/color attributes. */
function mergeSimpleGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geometries.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute("color", new THREE.BufferAttribute(new Float32Array(0), 3));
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

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const n = g.getAttribute("normal") as THREE.BufferAttribute;
    const c = g.getAttribute("color") as THREE.BufferAttribute | undefined;
    positions.set(p.array as Float32Array, offset * 3);
    normals.set(n.array as Float32Array, offset * 3);
    if (c) {
      colors.set(c.array as Float32Array, offset * 3);
    } else {
      for (let k = 0; k < p.count * 3; k++) colors[offset * 3 + k] = 0.72;
    }
    offset += p.count;
    if (g !== geometries[i]) g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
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
  // Two triangles: a-b-c, a-c-d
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
  elevated = false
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
    const y0 = terrain.sampleHeight(p0.x, p0.z) + yOffset + (elevated ? 5.2 : 0);
    const y1 = terrain.sampleHeight(p1.x, p1.z) + yOffset + (elevated ? 5.2 : 0);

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

function createSubtleGroundTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#11161d";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(56,189,248,0.12)";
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
    ctx.strokeStyle = "rgba(148,163,184,0.22)";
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
  tex.repeat.set(36, 36);
  return tex;
}

export function buildDistrictScene(
  chunk: DistrictChunkData,
  terrain: TerrainSampler
): BuiltDistrictScene {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  // 1. Displaced terrain ground mesh + crisp horizon grid
  const groundSize = Math.max(1100, chunk.radiusMeters * 2.8);
  const segs = 40;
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
  group.add(groundMesh);
  disposables.push(groundGeo, groundTex, groundMat);

  // Subtle contour grid lines slightly above terrain for tactical readability
  const gridVerts: number[] = [];
  const gridExtent = 600;
  const gridStep = 60;
  for (let g = -gridExtent; g <= gridExtent; g += gridStep) {
    const seg = 24;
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

  // 2. Buildings (merged ExtrudeGeometries + EdgesGeometry + vertex point cloud)
  const bGeos: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];
  const pointVerts: number[] = [];

  for (let i = 0; i < chunk.buildings.length; i++) {
    const b = chunk.buildings[i];
    if (b.footprint.length < 3) continue;
    const baseElev = terrain.sampleHeight(b.centroid.x, b.centroid.z) + b.minHeight;
    const extrudeDepth = Math.max(2.5, b.height - b.minHeight);

    const shape = new THREE.Shape();
    // Shape sits in XY; after rotateX(-PI/2), shape Y maps to -Z, so negate Z here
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

    // Subtle height-based architectural shading baked into vertex colors
    const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const baseTint =
      b.kind === "commercial" || b.kind === "office"
        ? [0.22, 0.29, 0.37]
        : b.kind === "hotel"
          ? [0.28, 0.27, 0.34]
          : [0.24, 0.27, 0.31];
    for (let v = 0; v < posAttr.count; v++) {
      const py = posAttr.getY(v);
      const t = Math.max(0, Math.min(1, (py - baseElev) / Math.max(10, extrudeDepth)));
      const shade = 0.62 + t * 0.68;
      colors[v * 3] = Math.min(1, baseTint[0] * shade);
      colors[v * 3 + 1] = Math.min(1, baseTint[1] * shade);
      colors[v * 3 + 2] = Math.min(1, baseTint[2] * shade);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    bGeos.push(geo);

    // Lightweight architectural outline segments (roof + vertical corners)
    const fp = b.footprint;
    const topY = baseElev + extrudeDepth + 0.08;
    const botY = baseElev + 0.1;
    for (let k = 0; k < fp.length; k++) {
      const a = fp[k];
      const next = fp[(k + 1) % fp.length];
      // Roof edge
      edgeVerts.push(a.x, topY, a.z, next.x, topY, next.z);
      // Vertical corner
      edgeVerts.push(a.x, botY, a.z, a.x, topY, a.z);
      // Point-cloud samples along facade edges (used in sci-fi scan mode)
      const steps = Math.min(4, Math.max(2, Math.floor(extrudeDepth / 14)));
      for (let s = 0; s <= steps; s++) {
        const y = botY + (s / steps) * extrudeDepth;
        pointVerts.push(a.x, y, a.z);
      }
    }
  }

  const mergedBuildingsGeo = mergeSimpleGeometries(bGeos);
  for (let i = 0; i < bGeos.length; i++) bGeos[i].dispose();

  const buildingMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.35,
  });
  const buildingMesh = new THREE.Mesh(mergedBuildingsGeo, buildingMat);
  group.add(buildingMesh);
  disposables.push(mergedBuildingsGeo, buildingMat);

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

  // 3. Roads, sidewalks, crossings & center lane markings
  const rPos: number[] = [];
  const rNorm: number[] = [];
  const rCol: number[] = [];
  const markingVerts: number[] = [];
  const lampPositions: { x: number; y: number; z: number }[] = [];

  for (let i = 0; i < chunk.roads.length; i++) {
    const road = chunk.roads[i];
    const yOff =
      road.kind === "crossing"
        ? 0.24
        : road.kind === "motorway" || road.kind === "primary"
          ? 0.19
          : road.kind === "secondary"
            ? 0.16
            : road.kind === "pedestrian"
              ? 0.14
              : 0.13;
    const rgb: [number, number, number] =
      road.kind === "crossing"
        ? [0.88, 0.92, 0.96]
        : road.kind === "pedestrian"
          ? [0.22, 0.24, 0.28]
          : road.kind === "motorway" || road.kind === "primary"
            ? [0.16, 0.18, 0.22]
            : [0.14, 0.16, 0.19];
    buildRibbon(road.points, road.width, yOff, terrain, rgb, rPos, rNorm, rCol, false);

    // Subtle centerline marks & sparse street lamps along main roads
    if (road.kind === "motorway" || road.kind === "primary" || road.kind === "secondary") {
      for (let k = 0; k < road.points.length - 1; k++) {
        const a = road.points[k];
        const b = road.points[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 6) continue;
        const ya = terrain.sampleHeight(a.x, a.z) + yOff + 0.05;
        const yb = terrain.sampleHeight(b.x, b.z) + yOff + 0.05;
        markingVerts.push(a.x, ya, a.z, b.x, yb, b.z);

        if (lampPositions.length < 220 && len >= 24) {
          const nx = (-dz / len) * (road.width * 0.5 + 1.2);
          const nz = (dx / len) * (road.width * 0.5 + 1.2);
          const lx = (a.x + b.x) * 0.5 + nx;
          const lz = (a.z + b.z) * 0.5 + nz;
          lampPositions.push({ x: lx, y: terrain.sampleHeight(lx, lz), z: lz });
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
  group.add(roadMesh);
  disposables.push(roadGeo, roadMat);

  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute("position", new THREE.Float32BufferAttribute(markingVerts, 3));
  const markMat = new THREE.LineBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.4,
  });
  const roadMarkingMesh = new THREE.LineSegments(markGeo, markMat);
  group.add(roadMarkingMesh);
  disposables.push(markGeo, markMat);

  // 4. Railway tracks: ballast bed + dual steel rails + instanced sleepers
  const tPos: number[] = [];
  const tNorm: number[] = [];
  const tCol: number[] = [];
  const steelVerts: number[] = [];
  const sleeperTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const buildSingleRail = (rail: TravellerRail) => {
    const elevated = Boolean(rail.elevated);
    const bedY = elevated ? 0.25 : 0.28;
    const bedRgb: [number, number, number] =
      rail.kind === "subway" ? [0.16, 0.22, 0.29] : [0.27, 0.24, 0.22];
    buildRibbon(rail.points, 3.1, bedY, terrain, bedRgb, tPos, tNorm, tCol, elevated);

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
      const baseAdd = bedY + 0.14 + (elevated ? 5.2 : 0);
      const ya = terrain.sampleHeight(a.x, a.z) + baseAdd;
      const yb = terrain.sampleHeight(b.x, b.z) + baseAdd;
      // Left and right steel rails
      steelVerts.push(a.x + nx, ya, a.z + nz, b.x + nx, yb, b.z + nz);
      steelVerts.push(a.x - nx, ya, a.z - nz, b.x - nx, yb, b.z - nz);

      // Instanced sleepers every ~2.8m (capped for low-end GPUs)
      const count = Math.floor(len / 2.8);
      const yaw = Math.atan2(dx, dz);
      for (let s = 0; s < count && sleeperTransforms.length < 1800; s++) {
        const t = (s + 0.5) / Math.max(1, count);
        const sx = a.x + dx * t;
        const sz = a.z + dz * t;
        const sy = terrain.sampleHeight(sx, sz) + baseAdd - 0.08;
        dummy.position.set(sx, sy, sz);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        sleeperTransforms.push(dummy.matrix.clone());
      }
    }
  };

  for (let i = 0; i < chunk.rails.length; i++) buildSingleRail(chunk.rails[i]);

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

  // 5. Instanced street lamp poles (single draw call)
  let lampsMesh: THREE.InstancedMesh | null = null;
  if (lampPositions.length > 0) {
    const lGeo = new THREE.CylinderGeometry(0.11, 0.15, 6.2, 6);
    lGeo.translate(0, 3.1, 0);
    const lMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.25,
      roughness: 0.5,
      metalness: 0.7,
    });
    lampsMesh = new THREE.InstancedMesh(lGeo, lMat, lampPositions.length);
    for (let i = 0; i < lampPositions.length; i++) {
      const lp = lampPositions[i];
      dummy.position.set(lp.x, lp.y, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      lampsMesh.setMatrixAt(i, dummy.matrix);
    }
    lampsMesh.instanceMatrix.needsUpdate = true;
    group.add(lampsMesh);
    disposables.push(lGeo, lMat);
  }

  // 6. Water polygons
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
      g.translate(0, 0.03, 0);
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

  return {
    group,
    buildingMesh,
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
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) disposables[i].dispose();
    },
  };
}
