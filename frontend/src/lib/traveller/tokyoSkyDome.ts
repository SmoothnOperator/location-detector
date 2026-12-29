/**
 * Custom GLSL Atmospheric Sky Dome with Sun/Moon, Drifting Clouds & Stars.
 *
 * Replaces flat RGB `scene.background` with a GTA-style dynamic Rayleigh/Mie
 * horizon gradient synchronized with JST solar elevation (Dawn / Day / Dusk /
 * Night). Single draw call for the sky + 1 draw call for twinkling stars.
 */

import * as THREE from "three";
import type { EnvironmentState } from "./tokyoEnvironment";

export interface TokyoSkyDome {
  group: THREE.Group;
  update: (env: EnvironmentState, elapsed: number, cameraPos: THREE.Vector3) => void;
  dispose: () => void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  precision mediump float;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform float uNight;
  uniform float uDusk;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.52));

    // Soft atmospheric dusk/night city-light bounce along Tokyo horizon
    float cityGlow = pow(1.0 - h, 5.0) * (0.28 * uNight + 0.35 * uDusk);
    col += mix(vec3(0.14, 0.28, 0.45), vec3(0.75, 0.32, 0.16), uDusk) * cityGlow;

    // Sun disc & Mie scattering halo
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float halo = pow(sunDot, 12.0) * (0.35 + 0.45 * uDusk) * (1.0 - uNight * 0.7);
    float disc = smoothstep(0.9965, 0.9992, sunDot) * (1.0 - uNight * 0.65);
    col += uSunColor * (halo + disc * 1.4);

    // Subtle drifting high-altitude clouds
    if (dir.y > 0.03) {
      vec2 uv = dir.xz / (dir.y + 0.18) * 1.8 + vec2(uTime * 0.012, uTime * 0.005);
      float c = noise(uv) * 0.6 + noise(uv * 2.4 + 3.1) * 0.4;
      float cloudMask = smoothstep(0.56, 0.82, c) * smoothstep(0.03, 0.25, dir.y);
      vec3 cloudCol = mix(vec3(0.95, 0.96, 1.0), vec3(0.98, 0.58, 0.38), uDusk);
      cloudCol = mix(cloudCol, vec3(0.14, 0.20, 0.32), uNight);
      col = mix(col, cloudCol, cloudMask * 0.36);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createTokyoSkyDome(): TokyoSkyDome {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  const uniforms = {
    uZenith: { value: new THREE.Color(0x0b1f3f) },
    uHorizon: { value: new THREE.Color(0x3a6a9c) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.4).normalize() },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uTime: { value: 0 },
    uNight: { value: 0 },
    uDusk: { value: 0 },
  };

  const skyGeo = new THREE.SphereGeometry(1250, 28, 16);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // Twinkling night starfield hemisphere
  const starCount = 480;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.12 + Math.random() * 0.88);
    const r = 1120;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe2e8f0,
    size: 3.2,
    transparent: true,
    opacity: 0,
    sizeAttenuation: false,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);
  disposables.push(starGeo, starMat);

  const zDay = new THREE.Color(0x16447a);
  const zDusk = new THREE.Color(0x1d1f44);
  const zNight = new THREE.Color(0x040814);

  const hDay = new THREE.Color(0x6fa1cc);
  const hDusk = new THREE.Color(0xd96e43);
  const hNight = new THREE.Color(0x0d1b33);

  const sDay = new THREE.Color(0xfff7e6);
  const sDusk = new THREE.Color(0xfb923c);
  const sNight = new THREE.Color(0x93c5fd);

  return {
    group,
    update: (env, elapsed, cameraPos) => {
      group.position.set(cameraPos.x, 0, cameraPos.z);
      uniforms.uTime.value = elapsed;
      uniforms.uNight.value = env.nightFactor;
      uniforms.uDusk.value = env.duskFactor;

      const angle = ((env.hourJst - 6) / 12) * Math.PI;
      uniforms.uSunDir.value
        .set(Math.cos(angle) * 0.9, Math.max(0.08, Math.sin(angle) * 0.95), 0.42)
        .normalize();

      uniforms.uZenith.value
        .copy(zDay)
        .lerp(zDusk, env.duskFactor * 0.9)
        .lerp(zNight, env.nightFactor);
      uniforms.uHorizon.value
        .copy(hDay)
        .lerp(hDusk, env.duskFactor * 0.85)
        .lerp(hNight, env.nightFactor);
      uniforms.uSunColor.value
        .copy(sDay)
        .lerp(sDusk, env.duskFactor * 0.9)
        .lerp(sNight, env.nightFactor);

      starMat.opacity = Math.max(0, (env.nightFactor - 0.15) * 0.95);
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
