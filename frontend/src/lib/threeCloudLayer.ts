/**
 * Three.js 3D Volumetric Cloud, Zoom Fly-Through Mist & Orbital Cirrus Layer
 * for MapLibre GL JS 5.
 *
 * Shares MapLibre's WebGL2 context directly via `CustomLayerInterface` (zero
 * duplicate canvases, zero extra mouse-event handling, zero external PNGs).
 *
 * Layers inside the Three.js scene:
 *   1. SphereGeometry(1.003) — Offset cloud surface shadow pass for 3D altitude depth
 *   2. SphereGeometry(1.015) — Seamless 3D domain-warped fBM volumetric cloud deck
 *      with zoom-adaptive high-frequency detail, drifting along equatorial trade
 *      winds & mid-latitude jet streams, lit by live UTC sun (`uSunDir`)
 *   3. THREE.Points (420)    — High-altitude stratospheric cirrus / orbital dust
 *      shell (radius 1.032–1.085) for real 3D parallax as you pan/tilt/zoom
 *   4. PlaneGeometry(2, 2)   — Screen-space cloud fly-through mist quad (NDC) that
 *      swells & rushes radially outward as you zoom in through the cloud deck
 *      (zoom 2.5 → 12+), keeping the center clear so pins/streets stay readable
 */

import * as THREE from "three";
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { computeSubsolarDirection } from "./globeShaders";

export interface ThreeCloudState {
  enabled: boolean;
  globeSkin: "day" | "night";
  reducedMotion: boolean;
}

const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

float fbm(vec3 p) {
  float value = 0.0;
  float amp = 0.52;
  mat3 rot = mat3(
    0.80, -0.60,  0.00,
    0.60,  0.80,  0.00,
    0.00,  0.00,  1.00
  );
  for (int i = 0; i < 5; i++) {
    value += amp * vnoise(p);
    p = rot * p * 2.04 + vec3(11.3, 4.7, 7.1);
    amp *= 0.49;
  }
  return value;
}

vec3 rotY(vec3 p, float a) {
  float s = sin(a);
  float c = cos(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

float cloudDensity(vec3 unitPos, float t, float detailMix) {
  // Latitude-banded jet-stream drift (trade winds west, mid-latitudes east)
  float lat = unitPos.y;
  float bandSpeed = mix(-0.022, 0.030, smoothstep(0.15, 0.58, abs(lat)));
  vec3 drifted = rotY(unitPos, t * bandSpeed);

  // Domain warp so weather fronts curl smoothly over time
  vec3 warpInput = drifted * 2.8 + vec3(0.0, t * 0.009, 0.0);
  float warp = fbm(warpInput);
  vec3 q = drifted * 3.15 + vec3(warp * 0.85, -warp * 0.42, warp * 0.65);

  float base = fbm(q);

  // Extra crisp wispy turbulence that fades in while zooming closer
  float fine = 0.0;
  if (detailMix > 0.01) {
    fine = (vnoise(q * 3.4 + vec3(t * 0.03, 0.0, -t * 0.02)) - 0.48) * 0.24 * detailMix
         + (vnoise(q * 7.2 - vec3(0.0, t * 0.04, t * 0.025)) - 0.48) * 0.12 * detailMix;
  }

  // Subtle boost near ITCZ equatorial belt and storm tracks
  float beltBoost =
    0.055 * exp(-pow(lat / 0.19, 2.0)) +
    0.045 * exp(-pow((abs(lat) - 0.66) / 0.18, 2.0));
  return smoothstep(0.47, 0.79, base + beltBoost + fine);
}
`;

const CLOUD_VERT = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormalDir;
void main() {
  vPos = position;
  vNormalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform float uIsNight;
uniform float uZoom;
uniform float uGlobeMix;
uniform float uZoomVel;

varying vec3 vPos;
varying vec3 vNormalDir;

${NOISE_GLSL}

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.01) discard;

  // Swell slightly on approach (zoom 4 -> 6.8), then part gently as you dive through (7.2 -> 10.6)
  float detailMix = smoothstep(2.8, 7.2, uZoom);
  float approachBoost = 1.0 + 0.22 * exp(-pow((uZoom - 5.6) / 1.8, 2.0));
  float zoomFade = 1.0 - smoothstep(7.2, 10.6, uZoom);
  if (zoomFade < 0.005) discard;

  float density = cloudDensity(vNormalDir, uTime, detailMix);
  if (density < 0.015) discard;

  float cosSun = dot(vNormalDir, normalize(uSunDir));
  float dayLight = smoothstep(-0.26, 0.48, cosSun);
  float duskRim = exp(-pow((cosSun + 0.04) / 0.11, 2.0));

  vec3 nightLit = vec3(0.86, 0.89, 0.94);
  vec3 nightShade = vec3(0.24, 0.27, 0.33);
  vec3 dayLit = vec3(0.97, 0.99, 1.0);
  vec3 dayShade = vec3(0.18, 0.25, 0.38);
  vec3 duskTint = mix(vec3(1.0, 0.54, 0.26), vec3(0.72, 0.80, 0.90), uIsNight);

  vec3 col = mix(
    mix(dayShade, dayLit, dayLight),
    mix(nightShade, nightLit, 0.32 + 0.68 * dayLight),
    uIsNight
  );
  col = mix(col, duskTint, duskRim * mix(0.55, 0.22, uIsNight));

  // Soft horizon rim glow
  float limb = clamp(1.0 - max(clipVal, 0.0) * 1.65, 0.0, 1.0);
  float rimLift = pow(limb, 2.2) * 0.18 * (0.35 + 0.65 * dayLight);
  col += mix(vec3(0.68, 0.85, 1.0), vec3(0.85, 0.88, 0.94), uIsNight) * rimLift;

  float baseOpacity = mix(0.74, 0.54, uIsNight) * approachBoost * (1.0 + uZoomVel * 0.18);
  float alpha = density * baseOpacity * zoomFade * uGlobeMix;
  alpha = clamp(alpha * (0.45 + 0.55 * dayLight + duskRim * 0.2), 0.0, 0.82);
  if (alpha < 0.006) discard;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const SHADOW_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform float uIsNight;
uniform float uZoom;
uniform float uGlobeMix;

varying vec3 vPos;
varying vec3 vNormalDir;

${NOISE_GLSL}

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.01) discard;

  float zoomFade = 1.0 - smoothstep(6.2, 9.6, uZoom);
  if (zoomFade < 0.005) discard;

  float detailMix = smoothstep(2.8, 6.8, uZoom);
  vec3 sun = normalize(uSunDir);
  vec3 shifted = normalize(vNormalDir + sun * 0.024);
  float density = cloudDensity(shifted, uTime, detailMix);
  if (density < 0.02) discard;

  float dayMask = smoothstep(-0.18, 0.35, dot(vNormalDir, sun));
  float alpha = density * mix(0.22, 0.15, uIsNight) * dayMask * zoomFade * uGlobeMix;
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
}
`;

const DUST_VERT = /* glsl */ `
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
  float zoomScale = mix(1.0, 1.85, smoothstep(2.0, 7.5, uZoom));
  gl_PointSize = clamp(aScale * 2.8 * zoomScale, 1.0, 5.5);
}
`;

const DUST_FRAG = /* glsl */ `
precision highp float;
uniform float uIsNight;
uniform float uZoom;
uniform float uGlobeMix;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float zoomFade = 1.0 - smoothstep(6.0, 9.2, uZoom);
  float soft = (1.0 - smoothstep(0.05, 0.5, d));
  float alpha = soft * vAlpha * mix(0.34, 0.30, uIsNight) * zoomFade * uGlobeMix;
  if (alpha < 0.004) discard;
  vec3 col = mix(vec3(0.76, 0.89, 1.0), vec3(0.84, 0.86, 0.90), uIsNight);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Screen-space cloud fly-through mist quad (punches outward as you scroll/zoom in)
const MIST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uIsNight;
uniform float uZoom;
uniform float uZoomVel;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise2(p);
    p = rot * p * 2.05 + vec2(7.1, 3.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  // Peak when camera passes through the cloud deck (zoom ~5.2 -> 10.5),
  // plus responsive passing wisps whenever actively zooming (uZoomVel)
  float deckPass = exp(-pow((uZoom - 7.6) / 2.25, 2.0));
  float zoomRush = clamp(uZoomVel, 0.0, 1.0) * smoothstep(2.0, 4.8, uZoom) * (1.0 - smoothstep(11.5, 14.5, uZoom));
  float strength = max(deckPass * 0.85, zoomRush * 0.95);
  if (strength < 0.01) discard;

  vec2 centered = vUv - 0.5;
  float dist = length(centered) * 1.48;

  // Radially expand clouds outward from screen center as zoom increases
  float radialScale = exp(-(uZoom - 5.0) * 0.20);
  vec2 driftA = vec2(uTime * 0.035, -uTime * 0.015);
  vec2 driftB = vec2(-uTime * 0.025, uTime * 0.020);

  vec2 pA = centered * (3.2 * clamp(radialScale, 0.35, 2.2)) + driftA;
  vec2 pB = centered * (5.6 * clamp(radialScale, 0.40, 2.6)) + driftB;

  float w = fbm2(pA);
  float wisps = fbm2(pB + vec2(w * 1.25, -w * 0.95));
  float clouds = smoothstep(0.36, 0.82, wisps * 0.72 + w * 0.38);

  // Keep the middle clearer so target city/pin stays sharp while clouds rush past the edges
  float edgeMask = mix(0.24, 1.0, smoothstep(0.18, 0.95, dist));
  float alpha = clamp(clouds * edgeMask * strength * mix(0.46, 0.38, uIsNight), 0.0, 0.52);
  if (alpha < 0.004) discard;

  vec3 col = mix(vec3(0.90, 0.95, 1.0), vec3(0.76, 0.79, 0.84), uIsNight);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

function createOrbitalDustGeometry(count = 420): THREE.BufferGeometry {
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
  let cloudMat: THREE.ShaderMaterial | null = null;
  let shadowMat: THREE.ShaderMaterial | null = null;
  let dustMat: THREE.ShaderMaterial | null = null;
  let mistMat: THREE.ShaderMaterial | null = null;
  let cloudGeo: THREE.SphereGeometry | null = null;
  let shadowGeo: THREE.SphereGeometry | null = null;
  let dustGeo: THREE.BufferGeometry | null = null;
  let mistGeo: THREE.PlaneGeometry | null = null;
  const projMatrix = new THREE.Matrix4();
  const sunVec = new THREE.Vector3(0, 0, 1);
  const clipVec = new THREE.Vector4(0, 0, 1, 0);
  const startTime = performance.now();
  let lastFrameTs = startTime;
  let lastZoom: number | null = null;
  let zoomVel = 0;

  return {
    id: "three-clouds-3d",
    type: "custom",
    renderingMode: "3d",
    onAdd(map, gl) {
      mapInstance = map;
      scene = new THREE.Scene();
      camera = new THREE.Camera();
      mistScene = new THREE.Scene();
      mistCamera = new THREE.Camera();

      const sharedUniforms = () => ({
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 0, 1) },
        uClipPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
        uIsNight: { value: 1 },
        uZoom: { value: 1.75 },
        uGlobeMix: { value: 1 },
        uZoomVel: { value: 0 },
      });

      shadowGeo = new THREE.SphereGeometry(1.003, 96, 64);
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
      scene.add(shadowMesh);

      cloudGeo = new THREE.SphereGeometry(1.015, 96, 64);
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
      scene.add(cloudMesh);

      dustGeo = createOrbitalDustGeometry(420);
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
        antialias: true,
      });
      renderer.autoClear = false;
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
      const pd = options.defaultProjectionData;
      if (!pd) return;

      const zoom = mapInstance?.getZoom() ?? 1.75;
      if (zoom > 14.5) return;

      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastFrameTs) / 1000));
      lastFrameTs = now;

      // Track smooth zoom speed so cloud wisps surge naturally while zooming in/out
      if (lastZoom !== null && !state.reducedMotion) {
        const dzRate = Math.abs(zoom - lastZoom) / dt;
        const targetVel = Math.min(1.0, dzRate * 0.45);
        zoomVel += (targetVel - zoomVel) * (1.0 - Math.exp(-dt * (targetVel > zoomVel ? 12.0 : 3.2)));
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
      const globeMix = pd.projectionTransition;

      for (const mat of [shadowMat, cloudMat, dustMat, mistMat]) {
        mat.uniforms.uTime.value = elapsed;
        (mat.uniforms.uSunDir.value as THREE.Vector3).copy(sunVec);
        (mat.uniforms.uClipPlane.value as THREE.Vector4).copy(clipVec);
        mat.uniforms.uIsNight.value = isNight;
        mat.uniforms.uZoom.value = zoom;
        mat.uniforms.uGlobeMix.value = globeMix;
        mat.uniforms.uZoomVel.value = state.reducedMotion ? 0 : zoomVel;
      }

      renderer.resetState();

      // 1. Render 3D spherical cloud deck, shadows, and orbital cirrus in globe mode
      if (globeMix >= 0.05 && zoom <= 10.6) {
        projMatrix.fromArray(Array.from(pd.mainMatrix as ArrayLike<number>));
        camera.projectionMatrix.copy(projMatrix);
        camera.projectionMatrixInverse.copy(projMatrix).invert();
        renderer.render(scene, camera);
      }

      // 2. Render screen-space cloud fly-through mist when descending through cloud altitude
      //    or actively zooming (works seamlessly across globe -> Mercator transition)
      if (zoom >= 2.0 && zoom <= 14.5) {
        renderer.render(mistScene, mistCamera);
      }

      renderer.resetState();

      // Restore clean premultiplied alpha blending for MapLibre layers that follow
      const gl2 = gl as WebGL2RenderingContext;
      gl2.disable(gl2.DEPTH_TEST);
      gl2.enable(gl2.BLEND);
      gl2.blendFunc(gl2.ONE, gl2.ONE_MINUS_SRC_ALPHA);

      if (!state.reducedMotion) {
        mapInstance?.triggerRepaint();
      }
    },
    onRemove() {
      cloudGeo?.dispose();
      shadowGeo?.dispose();
      dustGeo?.dispose();
      mistGeo?.dispose();
      cloudMat?.dispose();
      shadowMat?.dispose();
      dustMat?.dispose();
      mistMat?.dispose();
      renderer?.dispose();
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
