/**
 * GPU crowd, Left-Hand-Drive Japanese vehicle, color-coded articulated Tokyo
 * train & traffic-signal simulation layer.
 *
 * Keeps draw calls ultra-low (InstancedMesh + per-instance color palettes) so
 * hundreds of moving cars, buses, taxis, multi-car JR/Metro/Shinkansen trains,
 * headlights/taillights, and Shibuya crossing crowds stay at 60 FPS on i3 GPUs.
 */

import * as THREE from "three";
import { isJapanBbox } from "./geo";
import type { SignalLightRef } from "./sceneBuilder";
import type { TerrainSampler } from "./terrain";
import type { DistrictChunkData, TravellerVisualStyle, Vec2 } from "./types";

interface TrackPath {
  points: Vec2[];
  cumDist: number[];
  totalLen: number;
  elevated: boolean;
  lineColor?: string;
  lineId?: string;
  isShinkansen?: boolean;
  elevM: number;
}

interface MovingAgent {
  pathIdx: number;
  dist: number;
  speed: number;
  baseSpeed: number;
  dir: 1 | -1;
  laneOffset: number;
  kind: "car" | "bus" | "taxi" | "truck";
}

export interface LiveTrafficSystem {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  setVisualStyle: (style: TravellerVisualStyle) => void;
  setNightFactor: (night: number) => void;
  setDensityMultiplier: (mult: number) => void;
  setLightTrails: (enabled: boolean) => void;
  dispose: () => void;
}

function buildTrackPaths(
  items: {
    points: Vec2[];
    elevated?: boolean;
    bridge?: boolean;
    layer?: number;
    lineColor?: string;
    lineId?: string;
    isShinkansen?: boolean;
  }[],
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
    const elevated = Boolean(items[i].elevated || items[i].bridge || (items[i].layer ?? 0) >= 1);
    const elevM = elevated ? Math.min(12, Math.max(5.6, (items[i].layer ?? 1) * 5.6)) : 0;
    paths.push({
      points: pts,
      cumDist: cum,
      totalLen: total,
      elevated,
      lineColor: items[i].lineColor,
      lineId: items[i].lineId,
      isShinkansen: items[i].isShinkansen,
      elevM,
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

const CAR_COLORS = [0xf8fafc, 0xcbd5e1, 0x334155, 0x1e3a5f, 0x94a3b8, 0xdc2626];
const TAXI_COLORS = [0x15803d, 0xfacc15, 0x0f172a];

export function createLiveTrafficSystem(
  chunk: DistrictChunkData,
  terrain: TerrainSampler,
  maxVehicles = 110,
  maxCrowd = 260,
  signalLights: SignalLightRef[] = [],
  carsPerTrain = 6
): LiveTrafficSystem {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const dummy = new THREE.Object3D();
  const sample = { x: 0, z: 0, yaw: 0 };
  const lhd = isJapanBbox(chunk.origin.lat, chunk.origin.lon);
  // Left-Hand-Drive polarity: in Japan (+Z south / forward yaw=0), left lane is -X / offset inverted
  const driveSideSign = lhd ? -1 : 1;
  let densityMult = 1.0;

  // 1. Road paths & Japanese multi-archetype vehicles
  const roadPaths = buildTrackPaths(
    chunk.roads.filter((r) => !r.tunnel && r.kind !== "pedestrian" && r.kind !== "crossing"),
    26,
    180
  );
  const carAgents: MovingAgent[] = [];
  if (roadPaths.length > 0) {
    for (let i = 0; i < maxVehicles; i++) {
      const pIdx = i % roadPaths.length;
      const p = roadPaths[pIdx];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const mod = i % 10;
      const kind: MovingAgent["kind"] =
        mod === 0 ? "bus" : mod === 1 ? "truck" : mod === 2 || mod === 3 ? "taxi" : "car";
      const baseSpeed =
        kind === "bus" ? 6.8 : kind === "truck" ? 7.5 : 8.5 + (i % 7) * 1.8;
      carAgents.push({
        pathIdx: pIdx,
        dist: (i * 37.3) % p.totalLen,
        speed: baseSpeed,
        baseSpeed,
        dir,
        laneOffset: 2.0 * dir * driveSideSign,
        kind,
      });
    }
  }

  const carGeo = new THREE.BoxGeometry(1.75, 0.72, 3.85);
  const carMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.52,
  });
  const cabinGeo = new THREE.BoxGeometry(1.48, 0.52, 1.95);
  const cabinMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.88,
  });
  const shadowGeo = new THREE.PlaneGeometry(2.5, 4.9);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const carMesh =
    carAgents.length > 0 ? new THREE.InstancedMesh(carGeo, carMat, carAgents.length) : null;
  const cabinMesh =
    carAgents.length > 0 ? new THREE.InstancedMesh(cabinGeo, cabinMat, carAgents.length) : null;
  const carShadowMesh =
    carAgents.length > 0 ? new THREE.InstancedMesh(shadowGeo, shadowMat, carAgents.length) : null;
  if (carMesh && cabinMesh && carShadowMesh) {
    const c = new THREE.Color();
    for (let i = 0; i < carAgents.length; i++) {
      const a = carAgents[i];
      if (a.kind === "bus") c.setHex(0x16a34a);
      else if (a.kind === "truck") c.setHex(0xe2e8f0);
      else if (a.kind === "taxi") c.setHex(TAXI_COLORS[i % TAXI_COLORS.length]);
      else c.setHex(CAR_COLORS[i % CAR_COLORS.length]);
      carMesh.setColorAt(i, c);
    }
    if (carMesh.instanceColor) carMesh.instanceColor.needsUpdate = true;
    carMesh.frustumCulled = false;
    cabinMesh.frustumCulled = false;
    carShadowMesh.frustumCulled = false;
    group.add(carShadowMesh, carMesh, cabinMesh);
  }
  disposables.push(carGeo, carMat, cabinGeo, cabinMat, shadowGeo, shadowMat);

  // Headlights (warm white) & taillights (red) batched point clouds
  const headPositions = new Float32Array(carAgents.length * 3);
  const tailPositions = new Float32Array(carAgents.length * 3);
  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute("position", new THREE.BufferAttribute(headPositions, 3));
  const tailGeo = new THREE.BufferGeometry();
  tailGeo.setAttribute("position", new THREE.BufferAttribute(tailPositions, 3));
  // Shared crisp circular glow texture so WebGL Points never render as blocky squares close to camera!
  const dotCanvas = document.createElement("canvas");
  dotCanvas.width = 64;
  dotCanvas.height = 64;
  const dCtx = dotCanvas.getContext("2d");
  if (dCtx) {
    const g = dCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, "rgba(255,255,255,1.0)");
    g.addColorStop(0.4, "rgba(255,255,255,0.65)");
    g.addColorStop(1, "rgba(255,255,255,0.0)");
    dCtx.fillStyle = g;
    dCtx.fillRect(0, 0, 64, 64);
  }
  const dotTex = new THREE.CanvasTexture(dotCanvas);
  disposables.push(dotTex);

  const headMat = new THREE.PointsMaterial({
    map: dotTex,
    color: 0xfef9c3,
    size: 0.72,
    transparent: true,
    opacity: 0.75,
    sizeAttenuation: true,
    depthWrite: false,
  });
  const tailMat = new THREE.PointsMaterial({
    map: dotTex,
    color: 0xef4444,
    size: 0.68,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
    depthWrite: false,
  });
  const headPoints = carAgents.length > 0 ? new THREE.Points(headGeo, headMat) : null;
  const tailPoints = carAgents.length > 0 ? new THREE.Points(tailGeo, tailMat) : null;
  if (headPoints && tailPoints) {
    headPoints.frustumCulled = false;
    tailPoints.frustumCulled = false;
    group.add(headPoints, tailPoints);
  }
  disposables.push(headGeo, headMat, tailGeo, tailMat);

  // Reel 1-style glowing traffic light-trail streaks behind moving vehicles
  const trailPositions = new Float32Array(carAgents.length * 6);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPositions, 3));
  const trailMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const trailLines = carAgents.length > 0 ? new THREE.LineSegments(trailGeo, trailMat) : null;
  if (trailLines) {
    trailLines.frustumCulled = false;
    group.add(trailLines);
  }
  disposables.push(trailGeo, trailMat);

  // 2. Railway paths & color-coded articulated multi-car Tokyo trains
  const railPaths = buildTrackPaths(chunk.rails, 45, 32);
  const trainCarList: {
    pathIdx: number;
    baseDist: number;
    carOffset: number;
    speed: number;
    dir: 1 | -1;
    colorHex: string;
    isShinkansen: boolean;
  }[] = [];
  for (let r = 0; r < railPaths.length; r++) {
    const path = railPaths[r];
    const dir: 1 | -1 = r % 2 === 0 ? 1 : -1;
    const speed = path.isShinkansen ? 32 : 14 + (r % 3) * 3.5;
    const cars = path.totalLen > 180 ? carsPerTrain : Math.max(2, Math.min(4, carsPerTrain));
    const colorHex = path.lineColor || "#80c342";
    for (let c = 0; c < cars; c++) {
      trainCarList.push({
        pathIdx: r,
        baseDist: (r * 65) % path.totalLen,
        carOffset: c * 11.4,
        speed,
        dir,
        colorHex,
        isShinkansen: Boolean(path.isShinkansen),
      });
    }
  }
  const trainGeo = new THREE.BoxGeometry(2.65, 3.15, 10.6);
  const trainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.18,
    roughness: 0.3,
    metalness: 0.55,
  });
  const trainMesh =
    trainCarList.length > 0 ? new THREE.InstancedMesh(trainGeo, trainMat, trainCarList.length) : null;
  if (trainMesh) {
    const tc = new THREE.Color();
    for (let i = 0; i < trainCarList.length; i++) {
      tc.set(trainCarList[i].colorHex);
      trainMesh.setColorAt(i, tc);
    }
    if (trainMesh.instanceColor) trainMesh.instanceColor.needsUpdate = true;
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
    130
  );
  const crowdAgents: MovingAgent[] = [];
  const crowdPositions = new Float32Array(maxCrowd * 3);
  if (crowdPaths.length > 0) {
    for (let i = 0; i < maxCrowd; i++) {
      const pIdx = i % crowdPaths.length;
      const p = crowdPaths[pIdx];
      const baseSpeed = 1.3 + (i % 5) * 0.35;
      crowdAgents.push({
        pathIdx: pIdx,
        dist: (i * 19.7) % p.totalLen,
        speed: baseSpeed,
        baseSpeed,
        dir: i % 2 === 0 ? 1 : -1,
        laneOffset: ((i % 9) - 4) * 1.15,
        kind: "car",
      });
    }
  }
  const crowdGeo = new THREE.BufferGeometry();
  crowdGeo.setAttribute("position", new THREE.BufferAttribute(crowdPositions, 3));
  const crowdMat = new THREE.PointsMaterial({
    map: dotTex,
    color: 0x67e8f9,
    size: 0.58,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
    depthWrite: false,
  });
  const crowdPoints = crowdAgents.length > 0 ? new THREE.Points(crowdGeo, crowdMat) : null;
  if (crowdPoints) {
    crowdPoints.frustumCulled = false;
    group.add(crowdPoints);
  }
  disposables.push(crowdGeo, crowdMat);

  // 4. Expanding holographic scan sweep ring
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
      trainMat.emissiveIntensity = 0.45;
      crowdMat.color.setHex(0xfb923c);
      ringMat.color.setHex(0xf97316);
      sweepRing.visible = true;
    } else if (style === "pointcloud") {
      carMat.color.setHex(0x67e8f9);
      trainMat.color.setHex(0xfbbf24);
      trainMat.emissiveIntensity = 0.35;
      crowdMat.color.setHex(0xe0f2fe);
      ringMat.color.setHex(0x67e8f9);
      sweepRing.visible = true;
    } else if (style === "real") {
      carMat.color.setHex(0xffffff);
      trainMat.color.setHex(0xffffff);
      trainMat.emissiveIntensity = 0.22;
      crowdMat.color.setHex(0x93c5fd);
      ringMat.color.setHex(0x38bdf8);
      sweepRing.visible = false;
    } else {
      carMat.color.setHex(0x38bdf8);
      trainMat.color.setHex(0xffffff);
      trainMat.emissiveIntensity = 0.35;
      crowdMat.color.setHex(0x67e8f9);
      ringMat.color.setHex(0x22d3ee);
      sweepRing.visible = true;
    }
  };

  const setNightFactor = (night: number) => {
    headMat.opacity = 0.15 + night * 0.8;
    tailMat.opacity = 0.2 + night * 0.75;
    trainMat.emissiveIntensity = 0.12 + night * 0.55;
  };

  const setDensityMultiplier = (mult: number) => {
    densityMult = Math.max(0.45, Math.min(1.65, mult));
  };

  const setLightTrails = (enabled: boolean) => {
    if (trailLines) trailLines.visible = enabled;
  };

  const update = (dt: number, elapsed: number) => {
    // Synchronized Tokyo intersection signal cycle (18s green, 6s all-red scramble)
    const cyclePhase = elapsed % 24;
    const isAllRed = cyclePhase >= 18;
    for (let s = 0; s < signalLights.length; s++) {
      const sl = signalLights[s];
      sl.redMat.color.setHex(isAllRed ? 0xff3b30 : 0x331111);
      sl.greenMat.color.setHex(isAllRed ? 0x0f2a1a : 0x22c55e);
    }

    // Update vehicles (LHD + gentle deceleration near origin scramble on all-red)
    if (carMesh && headPoints && tailPoints) {
      const hAttr = headGeo.getAttribute("position") as THREE.BufferAttribute;
      const tAttr = tailGeo.getAttribute("position") as THREE.BufferAttribute;
      const trAttr = trailLines ? (trailGeo.getAttribute("position") as THREE.BufferAttribute) : null;
      const activeLimit = Math.min(
        carAgents.length,
        Math.max(12, Math.floor(carAgents.length * Math.min(1, densityMult)))
      );

      for (let i = 0; i < carAgents.length; i++) {
        if (i >= activeLimit) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          carMesh.setMatrixAt(i, dummy.matrix);
          cabinMesh?.setMatrixAt(i, dummy.matrix);
          carShadowMesh?.setMatrixAt(i, dummy.matrix);
          hAttr.setXYZ(i, 0, -500, 0);
          tAttr.setXYZ(i, 0, -500, 0);
          if (trAttr) {
            trAttr.setXYZ(i * 2, 0, -500, 0);
            trAttr.setXYZ(i * 2 + 1, 0, -500, 0);
          }
          continue;
        }
        const a = carAgents[i];
        const path = roadPaths[a.pathIdx];
        samplePath(path, a.dist, sample);

        // Brake smoothly near Shibuya central intersection during all-red pedestrian scramble
        let speedFactor = 1.0;
        if (!path.elevated && isAllRed) {
          const distCenter = Math.hypot(sample.x, sample.z);
          if (distCenter > 15 && distCenter < 34) speedFactor = 0.08;
        }
        a.speed = a.speed + (a.baseSpeed * speedFactor - a.speed) * Math.min(1, dt * 4);
        a.dist += a.speed * a.dir * dt;
        if (a.dist > path.totalLen) a.dist -= path.totalLen;
        if (a.dist < 0) a.dist += path.totalLen;
        samplePath(path, a.dist, sample);

        const nx = -Math.cos(sample.yaw) * a.laneOffset;
        const nz = Math.sin(sample.yaw) * a.laneOffset;
        const px = sample.x + nx;
        const pz = sample.z + nz;
        const travelYaw = sample.yaw + (a.dir < 0 ? Math.PI : 0);
        const yGround = terrain.sampleHeight(px, pz) + path.elevM;

        // Archetype sizing (Bus / Truck / Taxi / Car) + sculpted cabin & contact shadow
        if (a.kind === "bus") dummy.scale.set(1.38, 2.8, 2.45);
        else if (a.kind === "truck") dummy.scale.set(1.25, 2.4, 1.65);
        else dummy.scale.set(1.0, 1.0, 1.0);

        dummy.position.set(px, yGround + (a.kind === "bus" ? 1.2 : a.kind === "truck" ? 1.05 : 0.62), pz);
        dummy.rotation.set(0, travelYaw, 0);
        dummy.updateMatrix();
        carMesh.setMatrixAt(i, dummy.matrix);

        if (cabinMesh) {
          if (a.kind === "bus" || a.kind === "truck") {
            dummy.scale.set(0, 0, 0);
          } else {
            dummy.scale.set(1.0, 1.0, 1.0);
            dummy.position.set(px, yGround + 1.18, pz);
          }
          dummy.updateMatrix();
          cabinMesh.setMatrixAt(i, dummy.matrix);
        }
        if (carShadowMesh) {
          dummy.scale.set(a.kind === "bus" ? 1.35 : 1.0, 1, a.kind === "bus" ? 2.3 : 1.0);
          dummy.position.set(px, yGround + 0.06, pz);
          dummy.updateMatrix();
          carShadowMesh.setMatrixAt(i, dummy.matrix);
        }

        // Front headlights & rear taillights
        const fx = Math.sin(travelYaw);
        const fz = Math.cos(travelYaw);
        const halfLen = a.kind === "bus" ? 4.8 : a.kind === "truck" ? 3.3 : 2.0;
        hAttr.setXYZ(i, px + fx * halfLen, yGround + 0.85, pz + fz * halfLen);
        tAttr.setXYZ(i, px - fx * halfLen, yGround + 0.9, pz - fz * halfLen);
        if (trAttr && trailLines?.visible) {
          const trailLen = Math.max(4, Math.min(18, a.speed * 0.95));
          trAttr.setXYZ(i * 2, px - fx * halfLen, yGround + 0.85, pz - fz * halfLen);
          trAttr.setXYZ(i * 2 + 1, px - fx * (halfLen + trailLen), yGround + 0.85, pz - fz * (halfLen + trailLen));
        }
      }
      dummy.scale.set(1, 1, 1);
      carMesh.instanceMatrix.needsUpdate = true;
      if (cabinMesh) cabinMesh.instanceMatrix.needsUpdate = true;
      if (carShadowMesh) carShadowMesh.instanceMatrix.needsUpdate = true;
      hAttr.needsUpdate = true;
      tAttr.needsUpdate = true;
      if (trAttr && trailLines?.visible) trAttr.needsUpdate = true;
    }

    // Update color-coded multi-car articulated trains
    if (trainMesh) {
      for (let i = 0; i < trainCarList.length; i++) {
        const tc = trainCarList[i];
        const path = railPaths[tc.pathIdx];
        const travel = (tc.baseDist + elapsed * tc.speed * tc.dir - tc.carOffset * tc.dir) % path.totalLen;
        const d = travel < 0 ? travel + path.totalLen : travel;
        samplePath(path, d, sample);
        dummy.position.set(
          sample.x,
          terrain.sampleHeight(sample.x, sample.z) + path.elevM + 1.95,
          sample.z
        );
        dummy.rotation.set(0, sample.yaw + (tc.dir < 0 ? Math.PI : 0), 0);
        dummy.scale.set(1, 1, tc.isShinkansen ? 1.15 : 1);
        dummy.updateMatrix();
        trainMesh.setMatrixAt(i, dummy.matrix);
      }
      dummy.scale.set(1, 1, 1);
      trainMesh.instanceMatrix.needsUpdate = true;
    }

    // Update pedestrian crowd dots (surge faster during all-red scramble crossing!)
    if (crowdPoints) {
      const attr = crowdGeo.getAttribute("position") as THREE.BufferAttribute;
      const pedMult = isAllRed ? 1.85 : 0.65;
      for (let i = 0; i < crowdAgents.length; i++) {
        const a = crowdAgents[i];
        const path = crowdPaths[a.pathIdx];
        a.dist += a.baseSpeed * pedMult * a.dir * dt;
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

    // Expanding radar sweep ring
    if (sweepRing.visible) {
      const cycle = (elapsed * 0.16) % 1;
      const radius = 14 + cycle * 440;
      sweepRing.scale.set(radius, 1, radius);
      ringMat.opacity = (1 - cycle) * 0.42;
    }
  };

  return {
    group,
    update,
    setVisualStyle,
    setNightFactor,
    setDensityMultiplier,
    setLightTrails,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) disposables[i].dispose();
    },
  };
}
