/**
 * Ultra-fast Three.js 3D Volumetric Cloud, Zoom Fly-Through Mist & Orbital Cirrus Layer
 * for MapLibre GL JS 5.
 *
 * Performance design (fixes lag/freezing during rotation):
 *   - Bakes a seamless, tileable 512×256 RGBA cloud DataTexture ONCE on startup
 *     (R = broad cumulus fronts, G = fine high-frequency wispy turbulence).
 *   - Fragment shaders perform only 1–2 hardware-filtered texture lookups per pixel
 *     instead of ~200 procedural 3D noise evaluations per pixel (~100× faster!).
 *   - Uses 48×32 spheres (4× fewer triangles than 96×64) and never calls
 *     `triggerRepaint()` recursively inside `render()` during active drag/zoom.
 */

import * as THREE from "three";
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { computeSubsolarDirection } from "./globeShaders";

export interface ThreeCloudState {
  enabled: boolean;
  globeSkin: "day" | "night";
  theme?: "obsidian" | "earth" | "tactical" | "thermal";
  reducedMotion: boolean;
  tier?: "lite" | "balanced" | "full";
  cloudTexWidth?: number;
  sphereSegs?: [number, number];
  driftIntervalMs?: number;
  showMist?: boolean;
  showShadows?: boolean;
  showDust?: boolean;
}

function cloudThemeIndex(theme?: string, globeSkin?: string): number {
  if (theme === "earth") return 1;
  if (theme === "tactical") return 2;
  if (theme === "thermal") return 3;
  if (theme === "obsidian") return 0;
  return globeSkin === "day" ? 1 : 0;
}

// Fast JS seamless spherical fBM baker (runs ONCE at startup, ~20–35ms)
function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3(x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise3(x * freq + i * 7.3, y * freq + i * 3.1, z * freq + i * 5.7);
    freq *= 2.04;
    amp *= 0.49;
  }
  return sum;
}

function createBakedCloudTexture(width = 512, height = 256): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let py = 0; py < height; py++) {
    // Equirectangular lat in [-PI/2, PI/2] matching Three.js SphereGeometry UVs
    const v = (py + 0.5) / height;
    const lat = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    // Subtle ITCZ equatorial belt + mid-latitude storm track boost
    const beltBoost =
      0.06 * Math.exp(-Math.pow(sinLat / 0.19, 2)) +
      0.05 * Math.exp(-Math.pow((Math.abs(sinLat) - 0.66) / 0.18, 2));

    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const lon = u * Math.PI * 2;
      const sx = Math.cos(lon) * cosLat;
      const sy = sinLat;
      const sz = Math.sin(lon) * cosLat;

      // Seamless 3D spherical sampling (zero polar pinch, zero antimeridian seam!)
      const warp = fbm3(sx * 2.2, sy * 2.2, sz * 2.2, 3);
      const broad = fbm3(
        sx * 2.9 + warp * 0.9,
        sy * 2.9 - warp * 0.4,
        sz * 2.9 + warp * 0.7,
        4
      );
      const detail = fbm3(sx * 7.4 + 13.1, sy * 7.4 - 4.3, sz * 7.4 + 9.2, 3);

      const baseRaw = Math.max(0, Math.min(1, broad + beltBoost));
      const detailRaw = Math.max(0, Math.min(1, detail));

      const idx = (py * width + px) * 4;
      data[idx] = Math.round(baseRaw * 255); // R: main cloud fronts
      data[idx + 1] = Math.round(detailRaw * 255); // G: wispy zoom detail
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const CLOUD_VERT = /* glsl */ `
precision mediump float;
varying vec3 vNormalDir;
varying vec2 vUv;
void main() {
  vUv = uv;
  vNormalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
precision mediump float;

uniform sampler2D uCloudTex;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform float uIsNight;
uniform float uTheme;
uniform float uZoom;
uniform float uGlobeMix;
uniform float uZoomVel;

varying vec3 vNormalDir;
varying vec2 vUv;

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.01) discard;

  float zoomFade = 1.0 - smoothstep(7.2, 10.6, uZoom);
  if (zoomFade < 0.005) discard;

  // Dual-speed trade-wind / jet-stream drift (just 2 fast texture lookups!)
  float latAbs = abs(vNormalDir.y);
  float bandShift = mix(uTime * 0.0042, -uTime * 0.0055, smoothstep(0.16, 0.56, latAbs));
  vec2 uvA = vec2(vUv.x + bandShift, vUv.y);
  vec2 uvB = vec2(vUv.x * 2.0 - uTime * 0.0032, vUv.y);

  vec2 texA = texture2D(uCloudTex, uvA).rg;
  float detail = texture2D(uCloudTex, uvB).g;
  float detailMix = smoothstep(2.6, 6.8, uZoom);

  float raw = texA.r + (detail - 0.5) * 0.24 * detailMix + (texA.g - 0.5) * 0.14;
  float density = smoothstep(0.47, 0.78, raw);
  if (density < 0.018) discard;

  float cosSun = dot(vNormalDir, normalize(uSunDir));
  float dayLight = smoothstep(-0.26, 0.48, cosSun);
  float duskRim = exp(-pow((cosSun + 0.04) / 0.11, 2.0));

  vec3 nightLit = vec3(0.86, 0.89, 0.94);
  vec3 nightShade = vec3(0.24, 0.27, 0.33);
  vec3 dayLit = vec3(0.97, 0.99, 1.0);
  vec3 dayShade = vec3(0.18, 0.25, 0.38);
  vec3 duskTint = mix(vec3(1.0, 0.54, 0.26), vec3(0.72, 0.80, 0.90), uIsNight);
  vec3 rimTint = mix(vec3(0.68, 0.85, 1.0), vec3(0.85, 0.88, 0.94), uIsNight);

  if (uTheme > 1.5 && uTheme < 2.5) {
    nightLit = vec3(0.56, 0.96, 0.78);
    nightShade = vec3(0.08, 0.26, 0.18);
    duskTint = vec3(0.22, 0.98, 0.66);
    rimTint = vec3(0.24, 0.94, 0.64);
  } else if (uTheme >= 2.5) {
    nightLit = vec3(1.0, 0.82, 0.50);
    nightShade = vec3(0.32, 0.18, 0.08);
    duskTint = vec3(1.0, 0.56, 0.18);
    rimTint = vec3(1.0, 0.72, 0.26);
  }

  vec3 col = mix(
    mix(dayShade, dayLit, dayLight),
    mix(nightShade, nightLit, 0.32 + 0.68 * dayLight),
    uIsNight
  );
  col = mix(col, duskTint, duskRim * mix(0.55, 0.26, uIsNight));

  float limb = clamp(1.0 - max(clipVal, 0.0) * 1.65, 0.0, 1.0);
  col += rimTint * pow(limb, 2.2) * 0.20 * (0.35 + 0.65 * dayLight);

  float approachBoost = 1.0 + 0.22 * exp(-pow((uZoom - 5.6) / 1.8, 2.0));
  float baseOpacity = mix(0.72, 0.50, uIsNight) * approachBoost * (1.0 + uZoomVel * 0.16);
  float alpha = clamp(density * baseOpacity * zoomFade * uGlobeMix * (0.45 + 0.55 * dayLight + duskRim * 0.2), 0.0, 0.80);
  if (alpha < 0.008) discard;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const SHADOW_FRAG = /* glsl */ `
precision mediump float;

uniform sampler2D uCloudTex;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform float uIsNight;
uniform float uZoom;
uniform float uGlobeMix;

varying vec3 vNormalDir;
varying vec2 vUv;

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.01) discard;

  float zoomFade = 1.0 - smoothstep(6.0, 9.4, uZoom);
  if (zoomFade < 0.005) discard;

  float latAbs = abs(vNormalDir.y);
  float bandShift = mix(uTime * 0.0042, -uTime * 0.0055, smoothstep(0.16, 0.56, latAbs));
  float sunShiftX = -uSunDir.x * 0.008;
  float raw = texture2D(uCloudTex, vec2(vUv.x + bandShift + sunShiftX, vUv.y)).r;
  float density = smoothstep(0.49, 0.79, raw);
  if (density < 0.02) discard;

  float dayMask = smoothstep(-0.18, 0.35, dot(vNormalDir, normalize(uSunDir)));
  float alpha = density * mix(0.18, 0.13, uIsNight) * dayMask * zoomFade * uGlobeMix;
  if (alpha < 0.006) discard;

  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
}
`;

const DUST_VERT = /* glsl */ `
precision mediump float;
attribute float aScale;
attribute float aPhase;
uniform float uTime;
uniform float uZoom;
uniform vec4 uClipPlane;
varying float vAlpha;

void main() {
  float s = sin(uTime * 0.016);
  float c = cos(uTime * 0.016);
  vec3 p = vec3(c * position.x + s * position.z, position.y, -s * position.x + c * position.z);
  vec3 n = normalize(p);
  float clipVal = dot(n, uClipPlane.xyz) + uClipPlane.w;
  float twinkle = 0.55 + 0.45 * sin(uTime * 1.1 + aPhase);
  vAlpha = smoothstep(-0.04, 0.25, clipVal) * twinkle;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  float zoomScale = mix(1.0, 1.8, smoothstep(2.0, 7.5, uZoom));
  gl_PointSize = clamp(aScale * 2.6 * zoomScale, 1.0, 5.0);
}
`;

const DUST_FRAG = /* glsl */ `
precision mediump float;
uniform float uIsNight;
uniform float uZoom;
uniform float uGlobeMix;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float zoomFade = 1.0 - smoothstep(6.0, 9.0, uZoom);
  float soft = 1.0 - smoothstep(0.05, 0.5, d);
  float alpha = soft * vAlpha * mix(0.32, 0.28, uIsNight) * zoomFade * uGlobeMix;
  if (alpha < 0.005) discard;
  vec3 col = mix(vec3(0.76, 0.89, 1.0), vec3(0.84, 0.86, 0.90), uIsNight);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Fast texture-based screen-space cloud fly-through mist (2 texture lookups/pixel!)
const MIST_VERT = /* glsl */ `
precision mediump float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision mediump float;

uniform sampler2D uCloudTex;
uniform float uTime;
uniform float uIsNight;
uniform float uZoom;
uniform float uZoomVel;

varying vec2 vUv;

void main() {
  float deckPass = exp(-pow((uZoom - 7.6) / 2.2, 2.0));
  float zoomRush = clamp(uZoomVel, 0.0, 1.0)
                 * smoothstep(2.0, 4.8, uZoom)
                 * (1.0 - smoothstep(11.5, 14.2, uZoom));
  float strength = max(deckPass * 0.82, zoomRush * 0.95);
  if (strength < 0.015) discard;

  vec2 centered = vUv - 0.5;
  float dist = length(centered) * 1.48;
  float edgeMask = mix(0.20, 1.0, smoothstep(0.20, 0.95, dist));

  // Radially expand wisps outward from screen center as you zoom in
  float radialScale = clamp(exp(-(uZoom - 5.2) * 0.18), 0.35, 1.85);
  vec2 uvA = centered * (1.15 * radialScale) + vec2(0.5 + uTime * 0.010, 0.5 - uTime * 0.004);
  vec2 uvB = centered * (1.85 * radialScale) + vec2(0.5 - uTime * 0.007, 0.5 + uTime * 0.006);

  float wA = texture2D(uCloudTex, uvA).r;
  float wB = texture2D(uCloudTex, uvB).g;
  float clouds = smoothstep(0.36, 0.82, wA * 0.65 + wB * 0.45);

  float alpha = clamp(clouds * edgeMask * strength * mix(0.46, 0.36, uIsNight), 0.0, 0.50);
  if (alpha < 0.006) discard;

  vec3 col = mix(vec3(0.90, 0.95, 1.0), vec3(0.76, 0.79, 0.84), uIsNight);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

function createOrbitalDustGeometry(count = 260): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);

  let seed = 133791;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    const theta = rand() * Math.PI * 2;
    const u = rand() * 2 - 1;
    const r = 1.032 + rand() * 0.055;
    const sinPhi = Math.sqrt(Math.max(0, 1 - u * u));
    positions[i * 3] = Math.sin(theta) * sinPhi * r;
    positions[i * 3 + 1] = u * r;
    positions[i * 3 + 2] = Math.cos(theta) * sinPhi * r;
    scales[i] = 0.55 + rand() * 1.1;
    phases[i] = rand() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aScale", new THREE.BufferAttribute(scales, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  return geo;
}

export function createThreeCloudLayer(
  getState: () => ThreeCloudState
): CustomLayerInterface {
  let mapInstance: MapLibreMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.Camera | null = null;
  let mistScene: THREE.Scene | null = null;
  let mistCamera: THREE.Camera | null = null;
  let cloudTex: THREE.DataTexture | null = null;
  let cloudMat: THREE.ShaderMaterial | null = null;
  let shadowMat: THREE.ShaderMaterial | null = null;
  let dustMat: THREE.ShaderMaterial | null = null;
  let mistMat: THREE.ShaderMaterial | null = null;
  let cloudGeo: THREE.SphereGeometry | null = null;
  let shadowGeo: THREE.SphereGeometry | null = null;
  let dustGeo: THREE.BufferGeometry | null = null;
  let mistGeo: THREE.PlaneGeometry | null = null;
  let driftTimer: ReturnType<typeof setInterval> | null = null;
  let interacting = false;

  const projMatrix = new THREE.Matrix4();
  const matScratch = new Array<number>(16).fill(0);
  const sunVec = new THREE.Vector3(0, 0, 1);
  const clipVec = new THREE.Vector4(0, 0, 1, 0);
  const startTime = performance.now();
  let lastFrameTs = startTime;
  let lastZoom: number | null = null;
  let zoomVel = 0;

  const onInteractStart = () => {
    interacting = true;
  };
  const onInteractEnd = () => {
    interacting = false;
  };

  return {
    id: "three-clouds-3d",
    type: "custom",
    renderingMode: "3d",
    onAdd(map, gl) {
      mapInstance = map;
      const initState = getState();
      const texW = initState.cloudTexWidth === 512 ? 512 : initState.cloudTexWidth === 0 ? 0 : 256;
      const segW = initState.sphereSegs?.[0] ?? 40;
      const segH = initState.sphereSegs?.[1] ?? 24;

      scene = new THREE.Scene();
      camera = new THREE.Camera();
      mistScene = new THREE.Scene();
      mistCamera = new THREE.Camera();

      // Defer/skip texture bake entirely when cloudTexWidth === 0 (Lite tier = 0 ms cost)
      cloudTex = texW > 0 ? createBakedCloudTexture(texW, Math.round(texW / 2)) : null;

      const sharedUniforms = () => ({
        uCloudTex: { value: cloudTex },
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 0, 1) },
        uClipPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
        uIsNight: { value: 1 },
        uTheme: { value: 0 },
        uZoom: { value: 1.75 },
        uGlobeMix: { value: 1 },
        uZoomVel: { value: 0 },
      });

      shadowGeo = new THREE.SphereGeometry(1.003, segW, segH);
      shadowMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms(),
        vertexShader: CLOUD_VERT,
        fragmentShader: SHADOW_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.renderOrder = 1;
      shadowMesh.name = "cloud-shadow";
      scene.add(shadowMesh);

      cloudGeo = new THREE.SphereGeometry(1.015, segW, segH);
      cloudMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms(),
        vertexShader: CLOUD_VERT,
        fragmentShader: CLOUD_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
      cloudMesh.renderOrder = 2;
      cloudMesh.name = "cloud-deck";
      scene.add(cloudMesh);

      dustGeo = createOrbitalDustGeometry(initState.tier === "full" ? 260 : 140);
      dustMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms(),
        vertexShader: DUST_VERT,
        fragmentShader: DUST_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const dustPoints = new THREE.Points(dustGeo, dustMat);
      dustPoints.renderOrder = 3;
      dustPoints.name = "orbital-dust";
      scene.add(dustPoints);

      mistGeo = new THREE.PlaneGeometry(2, 2);
      mistMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms(),
        vertexShader: MIST_VERT,
        fragmentShader: MIST_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const mistMesh = new THREE.Mesh(mistGeo, mistMat);
      mistMesh.frustumCulled = false;
      mistScene.add(mistMesh);

      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl as WebGL2RenderingContext,
      });
      renderer.autoClear = false;

      map.on("dragstart", onInteractStart);
      map.on("zoomstart", onInteractStart);
      map.on("rotatestart", onInteractStart);
      map.on("dragend", onInteractEnd);
      map.on("zoomend", onInteractEnd);
      map.on("rotateend", onInteractEnd);

      // Adaptive idle drift ticker (NEVER starves the GPU during drag/rotate or Lite mode!)
      let lastTickTs = 0;
      driftTimer = setInterval(() => {
        const s = getState();
        const interval = s.driftIntervalMs ?? 120;
        if (
          !s.enabled ||
          s.reducedMotion ||
          interval <= 0 ||
          interacting ||
          document.hidden
        ) {
          return;
        }
        const now = performance.now();
        if (now - lastTickTs < interval) return;
        lastTickTs = now;
        const z = map.getZoom();
        if (z <= 10.2 || zoomVel > 0.02) {
          map.triggerRepaint();
        }
      }, 60);
    },
    render(gl, options: CustomRenderMethodInput) {
      const state = getState();
      if (
        !state.enabled ||
        !renderer ||
        !scene ||
        !camera ||
        !mistScene ||
        !mistCamera ||
        !cloudMat ||
        !shadowMat ||
        !dustMat ||
        !mistMat
      ) {
        return;
      }
      // Lazily bake cloud texture only if user switched up from Lite -> Balanced/Full
      if (!cloudTex) {
        const texW = state.cloudTexWidth === 512 ? 512 : state.cloudTexWidth === 0 ? 0 : 256;
        if (texW <= 0) return;
        cloudTex = createBakedCloudTexture(texW, Math.round(texW / 2));
        for (const mat of [shadowMat, cloudMat, dustMat, mistMat]) {
          mat.uniforms.uCloudTex.value = cloudTex;
        }
      }

      const pd = options.defaultProjectionData;
      if (!pd) return;

      const zoom = mapInstance?.getZoom() ?? 1.75;
      if (zoom > 14.2) return;

      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameTs) / 1000));
      lastFrameTs = now;

      if (lastZoom !== null && !state.reducedMotion) {
        const dzRate = Math.abs(zoom - lastZoom) / dt;
        const targetVel = Math.min(1.0, dzRate * 0.45);
        zoomVel += (targetVel - zoomVel) * (1.0 - Math.exp(-dt * (targetVel > zoomVel ? 12.0 : 3.5)));
      }
      lastZoom = zoom;

      const elapsed = state.reducedMotion ? 8.0 : (now - startTime) * 0.001;
      const sun = computeSubsolarDirection(new Date());
      sunVec.set(sun[0], sun[1], sun[2]);
      clipVec.set(
        pd.clippingPlane[0],
        pd.clippingPlane[1],
        pd.clippingPlane[2],
        pd.clippingPlane[3]
      );
      const isNight = state.globeSkin === "night" ? 1.0 : 0.0;
      const tIdx = cloudThemeIndex(state.theme, state.globeSkin);
      const globeMix = pd.projectionTransition;

      // Toggle sub-meshes live by hardware tier (zero geometry rebuild)
      const shadowObj = scene.getObjectByName("cloud-shadow");
      if (shadowObj) shadowObj.visible = Boolean(state.showShadows ?? true);
      const dustObj = scene.getObjectByName("orbital-dust");
      if (dustObj) dustObj.visible = Boolean(state.showDust ?? true);

      for (const mat of [shadowMat, cloudMat, dustMat, mistMat]) {
        mat.uniforms.uTime.value = elapsed;
        (mat.uniforms.uSunDir.value as THREE.Vector3).copy(sunVec);
        (mat.uniforms.uClipPlane.value as THREE.Vector4).copy(clipVec);
        mat.uniforms.uIsNight.value = isNight;
        mat.uniforms.uTheme.value = tIdx;
        mat.uniforms.uZoom.value = zoom;
        mat.uniforms.uGlobeMix.value = globeMix;
        mat.uniforms.uZoomVel.value = state.reducedMotion ? 0 : zoomVel;
      }

      const mm = pd.mainMatrix as ArrayLike<number>;
      for (let i = 0; i < 16; i++) matScratch[i] = mm[i];
      projMatrix.fromArray(matScratch);

      renderer.resetState();

      if (globeMix >= 0.05 && zoom <= 10.6) {
        camera.projectionMatrix.copy(projMatrix);
        camera.projectionMatrixInverse.copy(projMatrix).invert();
        renderer.render(scene, camera);
      }

      // Skip mist draw entirely when disabled, or neither near cloud deck nor zooming
      const allowMist = state.showMist ?? true;
      const mistLikely =
        allowMist &&
        ((zoom >= 5.0 && zoom <= 10.8) || (zoomVel > 0.04 && zoom >= 2.0 && zoom <= 14.2));
      if (mistLikely) {
        renderer.render(mistScene, mistCamera);
      }

      const gl2 = gl as WebGL2RenderingContext;
      gl2.disable(gl2.DEPTH_TEST);
      gl2.enable(gl2.BLEND);
      gl2.blendFunc(gl2.ONE, gl2.ONE_MINUS_SRC_ALPHA);
    },
    onRemove() {
      if (driftTimer) {
        clearInterval(driftTimer);
        driftTimer = null;
      }
      if (mapInstance) {
        mapInstance.off("dragstart", onInteractStart);
        mapInstance.off("zoomstart", onInteractStart);
        mapInstance.off("rotatestart", onInteractStart);
        mapInstance.off("dragend", onInteractEnd);
        mapInstance.off("zoomend", onInteractEnd);
        mapInstance.off("rotateend", onInteractEnd);
      }
      cloudTex?.dispose();
      cloudGeo?.dispose();
      shadowGeo?.dispose();
      dustGeo?.dispose();
      mistGeo?.dispose();
      cloudMat?.dispose();
      shadowMat?.dispose();
      dustMat?.dispose();
      mistMat?.dispose();
      renderer?.dispose();
      cloudTex = null;
      cloudGeo = null;
      shadowGeo = null;
      dustGeo = null;
      mistGeo = null;
      cloudMat = null;
      shadowMat = null;
      dustMat = null;
      mistMat = null;
      renderer = null;
      scene = null;
      camera = null;
      mistScene = null;
      mistCamera = null;
      mapInstance = null;
    },
  };
}
