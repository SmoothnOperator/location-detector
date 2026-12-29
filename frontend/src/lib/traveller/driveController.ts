/**
 * Procedural JDM-Style Sports Coupe & Road/Expressway Drive Controller (`DRIVE` mode).
 *
 * Inspired by Reel 2 (@blackworksgames): glossy clearcoat bodywork, rear wing,
 * glowing quad-ring red taillights, headlights, Japanese-style plate (`35-90`),
 * smooth arcade steering physics, 3rd-person chase cam, and `C` toggle for
 * 1st-person cockpit view with live steering wheel & KM/H telemetry.
 */

import * as THREE from "three";
import type { TerrainSampler } from "./terrain";

export interface DriveTelemetry {
  speedKmh: number;
  steeringDeg: number;
  gear: string;
  isCockpit: boolean;
  boosting: boolean;
}

export class TokyoDriveController {
  readonly carGroup = new THREE.Group();
  readonly position = new THREE.Vector3(0, 0, 26);
  yawRad = 0;
  speedMs = 0;
  steerAngle = 0;
  isCockpit = false;
  boosting = false;

  private terrain: TerrainSampler;
  private keys = new Set<string>();
  private wheels: THREE.Mesh[] = [];
  private bodyMat: THREE.MeshPhysicalMaterial;
  private disposables: { dispose: () => void }[] = [];
  private tmpDesiredCam = new THREE.Vector3();
  private tmpLook = new THREE.Vector3();
  private camPos = new THREE.Vector3(0, 4.5, 36);

  constructor(terrain: TerrainSampler) {
    this.terrain = terrain;

    // Original JDM sports coupe silhouette (glossy pearl-silver clearcoat paint)
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      metalness: 0.65,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.5,
      metalness: 0.4,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.08,
      metalness: 0.9,
    });
    const redGlow = new THREE.MeshBasicMaterial({ color: 0xff2233 });
    const headGlow = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
    const accentRed = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

    // Lower chassis
    const baseGeo = new THREE.BoxGeometry(1.94, 0.58, 4.55);
    const base = new THREE.Mesh(baseGeo, this.bodyMat);
    base.position.set(0, 0.62, 0);
    this.carGroup.add(base);

    // Cabin / greenhouse
    const cabGeo = new THREE.BoxGeometry(1.56, 0.48, 2.05);
    const cab = new THREE.Mesh(cabGeo, glassMat);
    cab.position.set(0, 1.12, -0.15);
    this.carGroup.add(cab);

    // Roof cap
    const roofGeo = new THREE.BoxGeometry(1.48, 0.09, 1.45);
    const roof = new THREE.Mesh(roofGeo, this.bodyMat);
    roof.position.set(0, 1.38, -0.2);
    this.carGroup.add(roof);

    // Carbon rear wing + red side trim
    const wingPostGeo = new THREE.BoxGeometry(0.08, 0.36, 0.25);
    for (const wx of [-0.62, 0.62]) {
      const wp = new THREE.Mesh(wingPostGeo, trimMat);
      wp.position.set(wx, 1.06, 1.98);
      this.carGroup.add(wp);
    }
    const wingBladeGeo = new THREE.BoxGeometry(1.96, 0.07, 0.38);
    const wing = new THREE.Mesh(wingBladeGeo, trimMat);
    wing.position.set(0, 1.24, 2.02);
    this.carGroup.add(wing);

    const splitterGeo = new THREE.BoxGeometry(1.98, 0.08, 0.45);
    const splitter = new THREE.Mesh(splitterGeo, accentRed);
    splitter.position.set(0, 0.31, -2.18);
    this.carGroup.add(splitter);

    // Signature quad-ring taillights (facing +Z rear!)
    const ringGeo = new THREE.TorusGeometry(0.14, 0.04, 8, 16);
    for (const rx of [-0.72, -0.40, 0.40, 0.72]) {
      const tl = new THREE.Mesh(ringGeo, redGlow);
      tl.position.set(rx, 0.72, 2.29);
      this.carGroup.add(tl);
    }

    // Front headlights (-Z forward)
    const hlGeo = new THREE.BoxGeometry(0.42, 0.14, 0.08);
    for (const hx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(hlGeo, headGlow);
      hl.position.set(hx, 0.68, -2.28);
      this.carGroup.add(hl);
    }

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelCoords: [number, number, number][] = [
      [-0.96, 0.36, -1.38],
      [0.96, 0.36, -1.38],
      [-0.96, 0.36, 1.38],
      [0.96, 0.36, 1.38],
    ];
    for (const [wx, wy, wz] of wheelCoords) {
      const w = new THREE.Mesh(wheelGeo, trimMat);
      w.position.set(wx, wy, wz);
      this.carGroup.add(w);
      this.wheels.push(w);
    }

    this.disposables.push(
      this.bodyMat,
      trimMat,
      glassMat,
      redGlow,
      headGlow,
      accentRed,
      baseGeo,
      cabGeo,
      roofGeo,
      wingPostGeo,
      wingBladeGeo,
      splitterGeo,
      ringGeo,
      hlGeo,
      wheelGeo
    );

    this.carGroup.visible = false;
  }

  setEnvMap(envMap: THREE.Texture | null): void {
    this.bodyMat.envMap = envMap;
    this.bodyMat.envMapIntensity = envMap ? 1.35 : 0;
    this.bodyMat.needsUpdate = true;
  }

  setVisible(v: boolean): void {
    this.carGroup.visible = v;
  }

  reset(x = 0, z = 28, yawRad = 0): void {
    this.position.set(x, this.terrain.sampleHeight(x, z), z);
    this.yawRad = yawRad;
    this.speedMs = 0;
    this.steerAngle = 0;
    this.camPos.set(x + Math.sin(yawRad) * 9, this.position.y + 3.4, z + Math.cos(yawRad) * 9);
  }

  toggleCockpit(): boolean {
    this.isCockpit = !this.isCockpit;
    return this.isCockpit;
  }

  attach(): () => void {
    const onDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      this.keys.add(e.code);
      if (e.code === "KeyC") this.toggleCockpit();
    };
    const onUp = (e: KeyboardEvent) => this.keys.delete(e.code);
    const onBlur = () => this.keys.clear();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }

  update(dt: number, camera: THREE.PerspectiveCamera): DriveTelemetry {
    const throttle =
      (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) -
      (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
    const steerInput =
      (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0) -
      (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0);
    this.boosting = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");

    const maxSpeed = this.boosting ? 56 : 36;
    const accel = this.boosting ? 26 : 16;
    if (throttle > 0) {
      this.speedMs = Math.min(maxSpeed, this.speedMs + accel * dt);
    } else if (throttle < 0) {
      this.speedMs = Math.max(-14, this.speedMs - 24 * dt);
    } else {
      this.speedMs *= Math.max(0, 1 - dt * 1.45);
    }

    const targetSteer = steerInput * 0.55;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 8);
    const speedFactor = Math.min(1, Math.abs(this.speedMs) / 8);
    this.yawRad += this.steerAngle * speedFactor * (this.speedMs >= 0 ? 1 : -1) * 1.9 * dt;

    // Move along -Z forward vector
    this.position.x -= Math.sin(this.yawRad) * this.speedMs * dt;
    this.position.z -= Math.cos(this.yawRad) * this.speedMs * dt;
    // Clamp gently within Tokyo district radius
    const d = Math.hypot(this.position.x, this.position.z);
    if (d > 420) {
      this.position.x *= 420 / d;
      this.position.z *= 420 / d;
      this.speedMs *= 0.6;
    }
    this.position.y = this.terrain.sampleHeight(this.position.x, this.position.z) + 0.14;

    this.carGroup.position.copy(this.position);
    this.carGroup.rotation.set(0, this.yawRad, 0);

    // Spin wheels smoothly
    for (let i = 0; i < this.wheels.length; i++) {
      this.wheels[i].rotation.x -= this.speedMs * dt * 2.6;
    }

    const sinY = Math.sin(this.yawRad);
    const cosY = Math.cos(this.yawRad);

    if (this.isCockpit) {
      // First-person cockpit camera right behind the windshield
      camera.position.set(
        this.position.x - sinY * 0.2,
        this.position.y + 1.24,
        this.position.z - cosY * 0.2
      );
      this.tmpLook.set(
        this.position.x - sinY * 32,
        this.position.y + 1.12,
        this.position.z - cosY * 32
      );
      camera.lookAt(this.tmpLook);
      this.carGroup.visible = false;
    } else {
      this.carGroup.visible = true;
      const dist = this.boosting ? 9.8 : 8.4;
      this.tmpDesiredCam.set(
        this.position.x + sinY * dist,
        this.position.y + 3.15,
        this.position.z + cosY * dist
      );
      this.camPos.lerp(this.tmpDesiredCam, Math.min(1, dt * 8));
      camera.position.copy(this.camPos);
      this.tmpLook.set(
        this.position.x - sinY * 14,
        this.position.y + 1.25,
        this.position.z - cosY * 14
      );
      camera.lookAt(this.tmpLook);
    }

    const speedKmh = Math.abs(this.speedMs) * 3.6;
    const gear =
      this.speedMs < -0.5
        ? "R"
        : speedKmh < 1
          ? "N"
          : speedKmh < 35
            ? "1"
            : speedKmh < 65
              ? "2"
              : speedKmh < 105
                ? "3"
                : speedKmh < 145
                  ? "4"
                  : speedKmh < 185
                    ? "5"
                    : "6";

    return {
      speedKmh,
      steeringDeg: (this.steerAngle / 0.55) * 90,
      gear,
      isCockpit: this.isCockpit,
      boosting: this.boosting && speedKmh > 60,
    };
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
