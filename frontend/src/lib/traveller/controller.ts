/**
 * Smooth fixed-delta game controller supporting Drone, Walk, and Rail-Ride modes.
 *
 * Features:
 * - WASD / Arrow movement + Q/E or Space/C altitude + Shift sprint
 * - Drag-to-look AND optional Pointer Lock 360° mouselook (full ±88° pitch!)
 * - Virtual joystick input hooks for mobile / trackpad users
 * - Exponential velocity damping for buttery, zero-glitch motion
 * - Fast building-footprint collision in Walk mode
 * - Smooth spline-based Rail-Ride cab view along real OSM railway tracks
 */

import * as THREE from "three";
import type { TerrainSampler } from "./terrain";
import type { TravellerBuilding, TravellerMode, TravellerRail, Vec2 } from "./types";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EYE_HEIGHT_M = 1.75;
const MAX_DRONE_ALT_M = 460;
const PLAYER_RADIUS_M = 1.4;

function pointInPolygon(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface RailRideState {
  railIndex: number;
  segIndex: number;
  segT: number;
  speedMs: number;
}

export class TravellerController {
  readonly position = new THREE.Vector3(0, 74.8, 120);
  readonly velocity = new THREE.Vector3();
  yawRad = 0; // 0 = facing North (-Z), positive = counter-clockwise in Three.js
  pitchRad = -0.58; // negative = looking down
  mode: TravellerMode = "drone";
  speedMs = 0;

  private keys = new Set<string>();
  private virtualMove = { x: 0, z: 0, y: 0 };
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private pointerLocked = false;
  private buildings: TravellerBuilding[] = [];
  private rails: TravellerRail[] = [];
  private railState: RailRideState = { railIndex: 0, segIndex: 0, segT: 0, speedMs: 14 };
  private terrain: TerrainSampler;
  private domElement: HTMLElement | null = null;
  private tmpForward = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpTargetVel = new THREE.Vector3();

  constructor(terrain: TerrainSampler) {
    this.terrain = terrain;
  }

  setWorldData(buildings: TravellerBuilding[], rails: TravellerRail[]): void {
    this.buildings = buildings;
    this.rails = rails;
    if (this.mode === "rail" && rails.length > 0) {
      this.snapToNearestRail();
    }
  }

  setPose(x: number, altM: number, z: number, headingDeg: number, pitchDeg: number): void {
    this.position.set(x, altM, z);
    // Convert compass heading (0=N, 90=E) to Three.js Y-up yaw (0=N/-Z, -PI/2=E/+X)
    this.yawRad = -headingDeg * DEG2RAD;
    this.pitchRad = Math.max(-88, Math.min(88, pitchDeg)) * DEG2RAD;
    this.velocity.set(0, 0, 0);
  }

  setMode(nextMode: TravellerMode): void {
    this.mode = nextMode;
    this.velocity.set(0, 0, 0);
    if (nextMode === "walk") {
      const ground = this.terrain.sampleHeight(this.position.x, this.position.z);
      this.position.y = ground + EYE_HEIGHT_M;
      this.pitchRad = Math.max(-0.4, Math.min(0.45, -0.02));
      this.pushOutOfBuildings();
    } else if (nextMode === "rail") {
      this.snapToNearestRail();
    } else if (nextMode === "drone") {
      const ground = this.terrain.sampleHeight(this.position.x, this.position.z);
      if (this.position.y < ground + 12) {
        this.position.y = ground + 42;
      }
      if (this.pitchRad > -0.1) this.pitchRad = -0.35;
    }
  }

  setVirtualMove(x: number, z: number, y = 0): void {
    this.virtualMove.x = Math.max(-1, Math.min(1, x));
    this.virtualMove.z = Math.max(-1, Math.min(1, z));
    this.virtualMove.y = Math.max(-1, Math.min(1, y));
  }

  addLookDelta(dxPx: number, dyPx: number): void {
    const sens = 0.0032;
    this.yawRad -= dxPx * sens;
    this.pitchRad = Math.max(
      -88 * DEG2RAD,
      Math.min(88 * DEG2RAD, this.pitchRad - dyPx * sens)
    );
  }

  requestPointerLock(): void {
    try {
      this.domElement?.requestPointerLock?.();
    } catch {
      // Ignore unsupported environments
    }
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  attach(domElement: HTMLElement): () => void {
    this.domElement = domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const code = e.code;
      this.keys.add(code);
      if (
        code === "ArrowUp" ||
        code === "ArrowDown" ||
        code === "ArrowLeft" ||
        code === "ArrowRight" ||
        code === "Space"
      ) {
        e.preventDefault();
      }
      if (this.mode === "rail" && (code === "KeyA" || code === "ArrowLeft")) {
        this.cycleRail(-1);
      } else if (this.mode === "rail" && (code === "KeyD" || code === "ArrowRight")) {
        this.cycleRail(1);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    };

    const onMouseUp = () => {
      this.isDragging = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.pointerLocked) {
        this.addLookDelta(e.movementX, e.movementY);
        return;
      }
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.addLookDelta(dx, dy);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (this.mode === "drone") {
        const altDelta = Math.sign(e.deltaY) * 6;
        const minAlt = this.terrain.sampleHeight(this.position.x, this.position.z) + 2.5;
        this.position.y = Math.max(minAlt, Math.min(MAX_DRONE_ALT_M, this.position.y + altDelta));
      } else if (this.mode === "rail") {
        this.railState.speedMs = Math.max(
          -32,
          Math.min(48, this.railState.speedMs - Math.sign(e.deltaY) * 3)
        );
      }
    };

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === domElement;
    };

    const onBlur = () => {
      this.keys.clear();
      this.isDragging = false;
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    domElement.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    domElement.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      domElement.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      domElement.removeEventListener("wheel", onWheel);
      if (document.pointerLockElement === domElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      this.domElement = null;
    };
  }

  private cycleRail(dir: number): void {
    if (this.rails.length === 0) return;
    this.railState.railIndex =
      (this.railState.railIndex + dir + this.rails.length) % this.rails.length;
    this.railState.segIndex = 0;
    this.railState.segT = 0;
  }

  snapToNearestRail(): void {
    if (this.rails.length === 0) return;
    let bestIdx = 0;
    let bestSeg = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < this.rails.length; i++) {
      const pts = this.rails[i].points;
      if (pts.length < 2) continue;
      for (let s = 0; s < pts.length - 1; s++) {
        const dx = pts[s].x - this.position.x;
        const dz = pts[s].z - this.position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
          bestSeg = s;
        }
      }
    }
    this.railState = { railIndex: bestIdx, segIndex: bestSeg, segT: 0, speedMs: 14 };
  }

  private pushOutOfBuildings(): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.height < 2) continue;
      const dx = this.position.x - b.centroid.x;
      const dz = this.position.z - b.centroid.z;
      const dist = Math.hypot(dx, dz);
      if (dist > b.radius + PLAYER_RADIUS_M) continue;
      if (pointInPolygon(this.position.x, this.position.z, b.footprint)) {
        const inv = dist > 0.01 ? 1 / dist : 1;
        this.position.x = b.centroid.x + dx * inv * (b.radius + PLAYER_RADIUS_M + 1.5);
        this.position.z = b.centroid.z + dz * inv * (b.radius + PLAYER_RADIUS_M + 1.5);
      }
    }
  }

  update(rawDt: number, camera: THREE.PerspectiveCamera): void {
    const dt = Math.max(0.001, Math.min(0.05, rawDt));

    if (this.mode === "rail" && this.rails.length > 0) {
      this.updateRailRide(dt);
    } else {
      this.updateFreeMotion(dt);
    }

    camera.position.copy(this.position);
    camera.rotation.order = "YXZ";
    camera.rotation.y = this.yawRad;
    camera.rotation.x = this.pitchRad;
    camera.rotation.z = 0;
  }

  private updateRailRide(dt: number): void {
    const rail = this.rails[this.railState.railIndex % this.rails.length];
    if (!rail || rail.points.length < 2) return;

    const fwdInput =
      (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) -
      (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0) +
      this.virtualMove.z;

    if (fwdInput !== 0) {
      this.railState.speedMs = Math.max(
        -34,
        Math.min(50, this.railState.speedMs + fwdInput * 24 * dt)
      );
    }

    let remaining = this.railState.speedMs * dt;
    let seg = this.railState.segIndex;
    let t = this.railState.segT;

    const pts = rail.points;
    let safety = 0;
    while (Math.abs(remaining) > 1e-4 && safety++ < 16) {
      const a = pts[seg];
      const b = pts[seg + 1];
      const segLen = Math.max(0.25, Math.hypot(b.x - a.x, b.z - a.z));
      const nextT = t + remaining / segLen;
      if (nextT >= 1) {
        remaining -= (1 - t) * segLen;
        if (seg < pts.length - 2) {
          seg++;
          t = 0;
        } else {
          // Loop cleanly at end of line
          seg = 0;
          t = 0;
          remaining = 0;
        }
      } else if (nextT < 0) {
        remaining += t * segLen;
        if (seg > 0) {
          seg--;
          t = 1;
        } else {
          seg = pts.length - 2;
          t = 1;
          remaining = 0;
        }
      } else {
        t = nextT;
        remaining = 0;
      }
    }

    this.railState.segIndex = seg;
    this.railState.segT = t;

    const a = pts[seg];
    const b = pts[seg + 1];
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const groundY = this.terrain.sampleHeight(x, z) + (rail.elevated ? 5.2 : 0);
    this.position.set(x, groundY + 3.4, z);

    // Smoothly guide cab view slightly toward track tangent when not dragging
    if (!this.isDragging && !this.pointerLocked) {
      const dirSign = this.railState.speedMs >= 0 ? 1 : -1;
      const dx = (b.x - a.x) * dirSign;
      const dz = (b.z - a.z) * dirSign;
      const targetYaw = Math.atan2(-dx, -dz);
      let diff = targetYaw - this.yawRad;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yawRad += diff * (1 - Math.exp(-3.2 * dt));
      this.pitchRad += (-0.07 - this.pitchRad) * (1 - Math.exp(-2.8 * dt));
    }

    this.speedMs = Math.abs(this.railState.speedMs);
  }

  private updateFreeMotion(dt: number): void {
    const sprint = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const baseSpeed = this.mode === "drone" ? (sprint ? 78 : 28) : sprint ? 11.5 : 5.2;

    const fwd =
      (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) -
      (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0) +
      this.virtualMove.z;
    const strafe =
      (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) -
      (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0) +
      this.virtualMove.x;
    const vert =
      this.mode === "drone"
        ? (this.keys.has("KeyE") || this.keys.has("Space") ? 1 : 0) -
          (this.keys.has("KeyQ") || this.keys.has("KeyC") ? 1 : 0) +
          this.virtualMove.y
        : 0;

    // Horizontal forward / right basis vectors from yaw
    this.tmpForward.set(-Math.sin(this.yawRad), 0, -Math.cos(this.yawRad));
    this.tmpRight.set(Math.cos(this.yawRad), 0, -Math.sin(this.yawRad));

    this.tmpTargetVel.set(0, 0, 0);
    this.tmpTargetVel.addScaledVector(this.tmpForward, fwd);
    this.tmpTargetVel.addScaledVector(this.tmpRight, strafe);
    if (this.tmpTargetVel.lengthSq() > 1) this.tmpTargetVel.normalize();
    this.tmpTargetVel.multiplyScalar(baseSpeed);
    this.tmpTargetVel.y = vert * baseSpeed * 0.72;

    // Smooth exponential damping (zero snap/jitter even at variable framerates)
    const damping = 1 - Math.exp(-8.5 * dt);
    this.velocity.lerp(this.tmpTargetVel, damping);

    this.position.addScaledVector(this.velocity, dt);

    // Soft district boundary clamp so user never flies into empty void
    const maxRange = 640;
    this.position.x = Math.max(-maxRange, Math.min(maxRange, this.position.x));
    this.position.z = Math.max(-maxRange, Math.min(maxRange, this.position.z));

    const groundY = this.terrain.sampleHeight(this.position.x, this.position.z);
    if (this.mode === "walk") {
      this.pushOutOfBuildings();
      const targetY = groundY + EYE_HEIGHT_M;
      this.position.y += (targetY - this.position.y) * (1 - Math.exp(-12 * dt));
    } else {
      this.position.y = Math.max(groundY + 2.5, Math.min(MAX_DRONE_ALT_M, this.position.y));
    }

    this.speedMs = this.velocity.length();
  }

  getHeadingDeg(): number {
    const raw = (-this.yawRad * RAD2DEG) % 360;
    return (raw + 360) % 360;
  }

  getPitchDeg(): number {
    return this.pitchRad * RAD2DEG;
  }
}
