/**
 * Zero-bandwidth GPU crowd, vehicle, train & scan-sweep simulation layer.
 *
 * Uses only 3 instanced/points draw calls so hundreds of moving cars, multi-car
 * trains gliding along real OSM railway tracks, and Shibuya-style crossing
 * pedestrian dots run effortlessly at 60 FPS even on laptops.
 */

import * as THREE from "three";
import type { TerrainSampler } from "./terrain";
import type { DistrictChunkData, TravellerVisualStyle, Vec2 } from "./types";

interface TrackPath {
  points: Vec2[];
  cumDist: number[];
  totalLen: number;
  elevated: boolean;
}

interface MovingAgent {
  pathIdx: number;
  dist: number;
  speed: number;
  dir: 1 | -1;
  laneOffset: number;
}

export interface LiveTrafficSystem {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  setVisualStyle: (style: TravellerVisualStyle) => void;
  dispose: () => void;
}

function buildTrackPaths(
  items: { points: Vec2[]; elevated?: boolean }[],
  minLen: number,
  maxPaths: number
): TrackPath[] {
  const paths: TrackPath[] = [];
  for (let i = 0; i < items.length && paths.length < maxPaths; i++) {
    const pts = items[i].points;
    if (pts.length < 2) continue;
    const cum: number[] = [0];
    let total = 0;
    for (let k = 1; k < pts.length; k++) {
      total += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
      cum.push(total);
    }
    if (total < minLen) continue;
    paths.push({
      points: pts,
      cumDist: cum,
      totalLen: total,
      elevated: Boolean(items[i].elevated),
    });
  }
  return paths;
}

function samplePath(
  path: TrackPath,
  dist: number,
  outPos: { x: number; z: number; yaw: number }
): void {
  const clamped = Math.max(0, Math.min(path.totalLen, dist));
  const cum = path.cumDist;
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < clamped) lo = mid + 1;
    else hi = mid;
  }
  const segStart = cum[lo];
  const segLen = Math.max(0.001, cum[lo + 1] - segStart);
  const t = (clamped - segStart) / segLen;
  const a = path.points[lo];
  const b = path.points[lo + 1];
  outPos.x = a.x + (b.x - a.x) * t;
  outPos.z = a.z + (b.z - a.z) * t;
  outPos.yaw = Math.atan2(b.x - a.x, b.z - a.z);
}

export function createLiveTrafficSystem(
  chunk: DistrictChunkData,
  terrain: TerrainSampler,
  maxVehicles = 110,
  maxCrowd = 260
): LiveTrafficSystem {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const dummy = new THREE.Object3D();
  const sample = { x: 0, z: 0, yaw: 0 };

  // 1. Road paths & vehicles
  const roadPaths = buildTrackPaths(
    chunk.roads.filter((r) => r.kind !== "pedestrian" && r.kind !== "crossing"),
    28,
    140
  );
  const carAgents: MovingAgent[] = [];
  if (roadPaths.length > 0) {
    for (let i = 0; i < maxVehicles; i++) {
      const pIdx = i % roadPaths.length;
      const p = roadPaths[pIdx];
      carAgents.push({
        pathIdx: pIdx,
        dist: ((i * 37.3) % p.totalLen),
        speed: 8 + (i % 7) * 1.9,
        dir: i % 2 === 0 ? 1 : -1,
        laneOffset: i % 2 === 0 ? 1.8 : -1.8,
      });
    }
  }
  const carGeo = new THREE.BoxGeometry(1.75, 1.1, 3.8);
  const carMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const carMesh =
    carAgents.length > 0
      ? new THREE.InstancedMesh(carGeo, carMat, carAgents.length)
      : null;
  if (carMesh) {
    carMesh.frustumCulled = false;
    group.add(carMesh);
  }
  disposables.push(carGeo, carMat);

  // 2. Railway paths & articulated multi-car trains
  const railPaths = buildTrackPaths(chunk.rails, 45, 24);
  const trainCarList: {
    pathIdx: number;
    baseDist: number;
    carOffset: number;
    speed: number;
    dir: 1 | -1;
  }[] = [];
  for (let r = 0; r < railPaths.length; r++) {
    const path = railPaths[r];
    const dir: 1 | -1 = r % 2 === 0 ? 1 : -1;
    const speed = 15 + (r % 3) * 4;
    const cars = path.totalLen > 120 ? 4 : 2;
    for (let c = 0; c < cars; c++) {
      trainCarList.push({
        pathIdx: r,
        baseDist: (r * 55) % path.totalLen,
        carOffset: c * 11.4,
        speed,
        dir,
      });
    }
  }
  const trainGeo = new THREE.BoxGeometry(2.6, 3.1, 10.6);
  const trainMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const trainMesh =
    trainCarList.length > 0
      ? new THREE.InstancedMesh(trainGeo, trainMat, trainCarList.length)
      : null;
  if (trainMesh) {
    trainMesh.frustumCulled = false;
    group.add(trainMesh);
  }
  disposables.push(trainGeo, trainMat);

  // 3. Pedestrian / crowd point-cloud flowing along crossings & streets
  const crowdPaths = buildTrackPaths(
    chunk.roads.filter(
      (r) =>
        r.kind === "crossing" ||
        r.kind === "pedestrian" ||
        r.kind === "primary" ||
        r.kind === "secondary"
    ),
    12,
    120
  );
  const crowdAgents: MovingAgent[] = [];
  const crowdPositions = new Float32Array(maxCrowd * 3);
  if (crowdPaths.length > 0) {
    for (let i = 0; i < maxCrowd; i++) {
      const pIdx = i % crowdPaths.length;
      const p = crowdPaths[pIdx];
      crowdAgents.push({
        pathIdx: pIdx,
        dist: (i * 19.7) % p.totalLen,
        speed: 1.3 + (i % 5) * 0.35,
        dir: i % 2 === 0 ? 1 : -1,
        laneOffset: ((i % 9) - 4) * 1.1,
      });
    }
  }
  const crowdGeo = new THREE.BufferGeometry();
  crowdGeo.setAttribute("position", new THREE.BufferAttribute(crowdPositions, 3));
  const crowdMat = new THREE.PointsMaterial({
    color: 0x67e8f9,
    size: 1.75,
    transparent: true,
    opacity: 0.9,
    sizeAttenuation: true,
  });
  const crowdPoints = crowdAgents.length > 0 ? new THREE.Points(crowdGeo, crowdMat) : null;
  if (crowdPoints) {
    crowdPoints.frustumCulled = false;
    group.add(crowdPoints);
  }
  disposables.push(crowdGeo, crowdMat);

  // 4. Expanding holographic scan sweep ring (like the Shibuya reel!)
  const ringGeo = new THREE.RingGeometry(0.96, 1.0, 72);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const sweepRing = new THREE.Mesh(ringGeo, ringMat);
  sweepRing.position.y = 0.5;
  group.add(sweepRing);
  disposables.push(ringGeo, ringMat);

  const setVisualStyle = (style: TravellerVisualStyle) => {
    if (style === "thermal") {
      carMat.color.setHex(0xfef08a);
      trainMat.color.setHex(0xfb7185);
      crowdMat.color.setHex(0xfb923c);
      ringMat.color.setHex(0xf97316);
      sweepRing.visible = true;
    } else if (style === "pointcloud") {
      carMat.color.setHex(0x67e8f9);
      trainMat.color.setHex(0xfbbf24);
      crowdMat.color.setHex(0xe0f2fe);
      ringMat.color.setHex(0x67e8f9);
      sweepRing.visible = true;
    } else if (style === "real") {
      carMat.color.setHex(0xe2e8f0);
      trainMat.color.setHex(0xf59e0b);
      crowdMat.color.setHex(0x93c5fd);
      ringMat.color.setHex(0x38bdf8);
      sweepRing.visible = false;
    } else {
      carMat.color.setHex(0x38bdf8);
      trainMat.color.setHex(0xfbbf24);
      crowdMat.color.setHex(0x67e8f9);
      ringMat.color.setHex(0x22d3ee);
      sweepRing.visible = true;
    }
  };

  const update = (dt: number, elapsed: number) => {
    // Update vehicles
    if (carMesh) {
      for (let i = 0; i < carAgents.length; i++) {
        const a = carAgents[i];
        const path = roadPaths[a.pathIdx];
        a.dist += a.speed * a.dir * dt;
        if (a.dist > path.totalLen) a.dist -= path.totalLen;
        if (a.dist < 0) a.dist += path.totalLen;
        samplePath(path, a.dist, sample);
        const nx = -Math.cos(sample.yaw) * a.laneOffset;
        const nz = Math.sin(sample.yaw) * a.laneOffset;
        const px = sample.x + nx;
        const pz = sample.z + nz;
        dummy.position.set(px, terrain.sampleHeight(px, pz) + 0.78, pz);
        dummy.rotation.set(0, sample.yaw + (a.dir < 0 ? Math.PI : 0), 0);
        dummy.updateMatrix();
        carMesh.setMatrixAt(i, dummy.matrix);
      }
      carMesh.instanceMatrix.needsUpdate = true;
    }

    // Update trains
    if (trainMesh) {
      for (let i = 0; i < trainCarList.length; i++) {
        const tc = trainCarList[i];
        const path = railPaths[tc.pathIdx];
        const travel = (tc.baseDist + elapsed * tc.speed * tc.dir - tc.carOffset * tc.dir) % path.totalLen;
        const d = travel < 0 ? travel + path.totalLen : travel;
        samplePath(path, d, sample);
        const elev = path.elevated ? 5.2 : 0;
        dummy.position.set(
          sample.x,
          terrain.sampleHeight(sample.x, sample.z) + elev + 1.9,
          sample.z
        );
        dummy.rotation.set(0, sample.yaw + (tc.dir < 0 ? Math.PI : 0), 0);
        dummy.updateMatrix();
        trainMesh.setMatrixAt(i, dummy.matrix);
      }
      trainMesh.instanceMatrix.needsUpdate = true;
    }

    // Update pedestrian crowd dots
    if (crowdPoints) {
      const attr = crowdGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < crowdAgents.length; i++) {
        const a = crowdAgents[i];
        const path = crowdPaths[a.pathIdx];
        a.dist += a.speed * a.dir * dt;
        if (a.dist > path.totalLen) a.dist -= path.totalLen;
        if (a.dist < 0) a.dist += path.totalLen;
        samplePath(path, a.dist, sample);
        const nx = -Math.cos(sample.yaw) * a.laneOffset;
        const nz = Math.sin(sample.yaw) * a.laneOffset;
        const px = sample.x + nx;
        const pz = sample.z + nz;
        const py = terrain.sampleHeight(px, pz) + 1.25 + Math.sin(elapsed * 4 + i) * 0.1;
        attr.setXYZ(i, px, py, pz);
      }
      attr.needsUpdate = true;
    }

    // Update expanding radar sweep ring
    if (sweepRing.visible) {
      const cycle = (elapsed * 0.16) % 1;
      const radius = 14 + cycle * 420;
      sweepRing.scale.set(radius, 1, radius);
      ringMat.opacity = (1 - cycle) * 0.42;
    }
  };

  return {
    group,
    update,
    setVisualStyle,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) disposables[i].dispose();
    },
  };
}
