/**
 * Realistic Three.js Adaptive Globe Effects Layer for MapLibre GL JS 5.
 *
 * Shares MapLibre's EXACT WebGL2 context (0 extra WebGL contexts!) and adapts
 * cleanly across Lite / Balanced / Full hardware tiers:
 *   1. Outer & Inner Atmospheric Fresnel Rim (Rayleigh/Mie glow, theme-tinted)
 *   2. Gentle Subsolar Ocean/Limb Sheen (NO harsh blue terminator seam!)
 *   3. 3D Polar Aurora Ribbons (north & south oval curtains — Full tier)
 *   4. 3D Orbital Satellite Rings + Moving Beacon Dots (Balanced + Full)
 *   5. Sun Limb Glare Sprite (soft directional lens bloom — Full tier)
 *   6. Occasional Diagonal Shooting Comet Streak (Full tier)
 */

import * as THREE from "three";
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { computeSubsolarDirection } from "./globeShaders";

export interface ThreeGlobeEffectsState {
  tier: "lite" | "balanced" | "full";
  theme: "obsidian" | "earth" | "tactical" | "thermal";
  globeSkin: "day" | "night";
  reducedMotion: boolean;
  sphereSegs: [number, number];
  driftIntervalMs: number;
  showAurora: boolean;
  showOrbitalRings: boolean;
  showCometsAndGlare: boolean;
  showSunSheen: boolean;
}

function getThemePalette(theme: ThreeGlobeEffectsState["theme"]) {
  if (theme === "earth") {
    return {
      atmoOuter: new THREE.Color("#38bdf8"),
      atmoInner: new THREE.Color("#93c5fd"),
      mieTint: new THREE.Color("#fb923c"),
      auroraA: new THREE.Color("#10b981"),
      auroraB: new THREE.Color("#38bdf8"),
      orbit: new THREE.Color("#7dd3fc"),
      glare: new THREE.Color("#fef3c7"),
      strength: 1.0,
    };
  }
  if (theme === "tactical") {
    return {
      atmoOuter: new THREE.Color("#10b981"),
      atmoInner: new THREE.Color("#6ee7b7"),
      mieTint: new THREE.Color("#34d399"),
      auroraA: new THREE.Color("#059669"),
      auroraB: new THREE.Color("#a7f3d0"),
      orbit: new THREE.Color("#34d399"),
      glare: new THREE.Color("#a7f3d0"),
      strength: 0.9,
    };
  }
  if (theme === "thermal") {
    return {
      atmoOuter: new THREE.Color("#f59e0b"),
      atmoInner: new THREE.Color("#fde68a"),
      mieTint: new THREE.Color("#fb923c"),
      auroraA: new THREE.Color("#f97316"),
      auroraB: new THREE.Color("#fde047"),
      orbit: new THREE.Color("#fbbf24"),
      glare: new THREE.Color("#fde68a"),
      strength: 0.88,
    };
  }
  return {
    atmoOuter: new THREE.Color("#94a3b8"),
    atmoInner: new THREE.Color("#e2e8f0"),
    mieTint: new THREE.Color("#cbd5e1"),
    auroraA: new THREE.Color("#22d3ee"),
    auroraB: new THREE.Color("#818cf8"),
    orbit: new THREE.Color("#94a3b8"),
    glare: new THREE.Color("#e2e8f0"),
    strength: 0.78,
  };
}

const ATMO_VERT = /* glsl */ `
precision mediump float;
varying vec3 vNormalDir;
void main() {
  vNormalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Inner atmospheric Fresnel scatter + soft subsolar ocean/continent sheen
const ATMO_INNER_FRAG = /* glsl */ `
precision mediump float;

uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform vec3 uColorInner;
uniform vec3 uColorMie;
uniform float uStrength;
uniform float uZoom;
uniform float uGlobeMix;
uniform float uShowSheen;

varying vec3 vNormalDir;

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.015) discard;

  float zoomFade = 1.0 - smoothstep(4.2, 7.0, uZoom);
  if (zoomFade < 0.005) discard;

  float nLen = max(length(uClipPlane.xyz), 1e-5);
  float viewDot = clamp(dot(vNormalDir, uClipPlane.xyz / nLen), 0.0, 1.0);
  float cosSun = dot(vNormalDir, normalize(uSunDir));

  // Crisp ISS-style limb glow hugging the horizon edge
  float fresnel = pow(clamp(1.0 - viewDot, 0.0, 1.0), 3.1);
  float sunBoost = 0.52 + 0.48 * smoothstep(-0.35, 0.55, cosSun);
  float duskGlow = exp(-pow(cosSun / 0.34, 2.0));
  vec3 rimCol = mix(uColorInner, uColorMie, duskGlow * 0.38);
  float rimAlpha = fresnel * 0.54 * sunBoost * uStrength * zoomFade * uGlobeMix;

  // Ultra-subtle specular gleam on sunlit hemisphere (strictly NO hard line!)
  float sheenAlpha = 0.0;
  if (uShowSheen > 0.5) {
    float spec = pow(max(cosSun, 0.0), 9.0) * pow(viewDot, 0.5);
    sheenAlpha = spec * 0.075 * uStrength * zoomFade * uGlobeMix;
  }

  vec3 col = rimCol * rimAlpha + uColorInner * sheenAlpha;
  float alpha = clamp(rimAlpha + sheenAlpha, 0.0, 0.72);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// Outer soft atmospheric halo hugging outside the planet's limb
const ATMO_OUTER_FRAG = /* glsl */ `
precision mediump float;

uniform vec3 uSunDir;
uniform vec4 uClipPlane;
uniform vec3 uColorOuter;
uniform vec3 uColorMie;
uniform float uStrength;
uniform float uZoom;
uniform float uGlobeMix;

varying vec3 vNormalDir;

void main() {
  float zoomFade = 1.0 - smoothstep(4.0, 6.6, uZoom);
  if (zoomFade < 0.005) discard;

  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  // Soft peak right along the outer horizon silhouette, fades gently into space
  float halo = exp(-pow((clipVal + 0.025) / 0.145, 2.0));
  float outerCut = smoothstep(-0.38, -0.02, clipVal);
  float cosSun = dot(vNormalDir, normalize(uSunDir));
  float sunWeight = 0.44 + 0.56 * smoothstep(-0.4, 0.55, cosSun);
  vec3 col = mix(uColorOuter, uColorMie, exp(-pow(cosSun / 0.35, 2.0)) * 0.32);

  float alpha = clamp(halo * outerCut * 0.48 * sunWeight * uStrength * zoomFade * uGlobeMix, 0.0, 0.62);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// 3D Polar Aurora Oval Curtain Shader
const AURORA_VERT = /* glsl */ `
precision mediump float;
attribute float aRibbonV;
attribute float aAngle;
uniform float uTime;
varying float vV;
varying float vAngle;
varying vec3 vNormalDir;

void main() {
  vV = aRibbonV;
  vAngle = aAngle;
  // Gentle living curtain ripple along the polar oval
  float wave = sin(aAngle * 6.0 + uTime * 0.65) * 0.006 + cos(aAngle * 11.0 - uTime * 0.42) * 0.004;
  vec3 displaced = position * (1.0 + wave * aRibbonV);
  vNormalDir = normalize(displaced);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
}
`;

const AURORA_FRAG = /* glsl */ `
precision mediump float;

uniform vec4 uClipPlane;
uniform vec3 uAuroraA;
uniform vec3 uAuroraB;
uniform float uTime;
uniform float uZoom;
uniform float uGlobeMix;

varying float vV;
varying float vAngle;
varying vec3 vNormalDir;

void main() {
  float clipVal = dot(vNormalDir, uClipPlane.xyz) + uClipPlane.w;
  if (clipVal < -0.02) discard;

  float zoomFade = 1.0 - smoothstep(4.4, 6.8, uZoom);
  if (zoomFade < 0.005) discard;

  float verticalFade = smoothstep(0.0, 0.22, vV) * (1.0 - smoothstep(0.32, 1.0, vV));
  float streaks = 0.55 + 0.45 * sin(vAngle * 22.0 + uTime * 1.15 + sin(vAngle * 7.0 - uTime * 0.4));
  float arcs = 0.45 + 0.55 * sin(vAngle * 5.0 - uTime * 0.28);
  vec3 col = mix(uAuroraA, uAuroraB, smoothstep(0.15, 0.85, vV));

  float alpha = verticalFade * streaks * arcs * 0.52 * smoothstep(-0.02, 0.16, clipVal) * zoomFade * uGlobeMix;
  if (alpha < 0.005) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Shooting Comet Streak Shader
const COMET_VERT = /* glsl */ `
precision mediump float;
attribute float aProg;
varying float vProg;
void main() {
  vProg = aProg;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const COMET_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uColor;
uniform float uAlpha;
varying float vProg;
void main() {
  float a = pow(vProg, 2.2) * uAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * a, a);
}
`;

function buildAuroraGeometry(): THREE.BufferGeometry {
  const segs = 96;
  const positions: number[] = [];
  const ribbonVs: number[] = [];
  const angles: number[] = [];
  const indices: number[] = [];

  let baseVert = 0;
  for (const hemi of [1, -1]) {
    const baseLat = (69.5 * Math.PI) / 180;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ovalShift = (Math.sin(a + (hemi === 1 ? 0.6 : 2.1)) * 3.8 * Math.PI) / 180;
      const lat = (baseLat + ovalShift) * hemi;
      const cl = Math.cos(lat);
      const sl = Math.sin(lat);
      const nx = Math.sin(a) * cl;
      const ny = sl;
      const nz = Math.cos(a) * cl;

      const rBot = 1.022;
      const rTop = 1.062;

      positions.push(nx * rBot, ny * rBot, nz * rBot);
      ribbonVs.push(0);
      angles.push(a);

      positions.push(nx * rTop, ny * rTop, nz * rTop);
      ribbonVs.push(1);
      angles.push(a);
    }

    for (let i = 0; i < segs; i++) {
      const i0 = baseVert + i * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      indices.push(i0, i1, i2, i2, i1, i3);
    }
    baseVert += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("aRibbonV", new THREE.Float32BufferAttribute(ribbonVs, 1));
  geo.setAttribute("aAngle", new THREE.Float32BufferAttribute(angles, 1));
  geo.setIndex(indices);
  return geo;
}

interface OrbitSpec {
  radius: number;
  inclination: number;
  node: number;
  speed: number;
  phase: number;
}

const ORBIT_SPECS: OrbitSpec[] = [
  { radius: 1.075, inclination: 0.90, node: 0.4, speed: 0.14, phase: 0.0 },   // ISS-like 51.6°
  { radius: 1.115, inclination: 1.48, node: 1.9, speed: 0.10, phase: 2.1 },   // Polar sun-sync
  { radius: 1.155, inclination: 0.28, node: 3.7, speed: 0.065, phase: 4.0 },  // Mid-inclination MEO
];

function evalOrbitPoint(spec: OrbitSpec, theta: number, out: THREE.Vector3): THREE.Vector3 {
  const x0 = Math.cos(theta) * spec.radius;
  const z0 = Math.sin(theta) * spec.radius;
  const ci = Math.cos(spec.inclination);
  const si = Math.sin(spec.inclination);
  const y1 = -z0 * si;
  const z1 = z0 * ci;
  const cn = Math.cos(spec.node);
  const sn = Math.sin(spec.node);
  return out.set(x0 * cn - z1 * sn, y1, x0 * sn + z1 * cn);
}

function buildOrbitRingGeometry(spec: OrbitSpec, segs = 96): THREE.BufferGeometry {
  const pts: number[] = [];
  const tmp = new THREE.Vector3();
  for (let i = 0; i < segs; i++) {
    evalOrbitPoint(spec, (i / segs) * Math.PI * 2, tmp);
    pts.push(tmp.x, tmp.y, tmp.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return geo;
}

function createGlareTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    g.addColorStop(0.18, "rgba(255, 248, 225, 0.55)");
    g.addColorStop(0.45, "rgba(255, 240, 200, 0.16)");
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createThreeGlobeEffectsLayer(
  getState: () => ThreeGlobeEffectsState
): CustomLayerInterface {
  let mapInstance: MapLibreMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.Camera | null = null;

  let innerGeo: THREE.SphereGeometry | null = null;
  let outerGeo: THREE.SphereGeometry | null = null;
  let innerMat: THREE.ShaderMaterial | null = null;
  let outerMat: THREE.ShaderMaterial | null = null;

  let auroraGeo: THREE.BufferGeometry | null = null;
  let auroraMat: THREE.ShaderMaterial | null = null;
  let auroraMesh: THREE.Mesh | null = null;

  const orbitGroup = new THREE.Group();
  const orbitGeos: THREE.BufferGeometry[] = [];
  const orbitMats: THREE.LineBasicMaterial[] = [];
  let beaconGeo: THREE.BufferGeometry | null = null;
  let beaconMat: THREE.PointsMaterial | null = null;
  let beaconPosAttr: THREE.BufferAttribute | null = null;

  let glareTex: THREE.CanvasTexture | null = null;
  let glareMat: THREE.SpriteMaterial | null = null;
  let glareSprite: THREE.Sprite | null = null;

  let cometGeo: THREE.BufferGeometry | null = null;
  let cometMat: THREE.ShaderMaterial | null = null;
  let cometLine: THREE.Line | null = null;
  let cometPosAttr: THREE.BufferAttribute | null = null;

  let driftTimer: ReturnType<typeof setInterval> | null = null;
  let interacting = false;

  const projMatrix = new THREE.Matrix4();
  const matScratch = new Array<number>(16).fill(0);
  const sunVec = new THREE.Vector3(0, 0, 1);
  const clipVec = new THREE.Vector4(0, 0, 1, 0);
  const tmpPt = new THREE.Vector3();
  const startTime = performance.now();

  const onInteractStart = () => {
    interacting = true;
  };
  const onInteractEnd = () => {
    interacting = false;
  };

  return {
    id: "three-globe-effects",
    type: "custom",
    renderingMode: "3d",
    onAdd(map, gl) {
      mapInstance = map;
      scene = new THREE.Scene();
      camera = new THREE.Camera();

      const init = getState();
      const [segW, segH] = init.sphereSegs;

      // 1. Inner Fresnel atmospheric rim + gentle sunlight sheen
      innerGeo = new THREE.SphereGeometry(1.006, segW, segH);
      innerMat = new THREE.ShaderMaterial({
        uniforms: {
          uSunDir: { value: new THREE.Vector3(0, 0, 1) },
          uClipPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
          uColorInner: { value: new THREE.Color("#e2e8f0") },
          uColorMie: { value: new THREE.Color("#cbd5e1") },
          uStrength: { value: 0.78 },
          uZoom: { value: 1.75 },
          uGlobeMix: { value: 1 },
          uShowSheen: { value: 1 },
        },
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_INNER_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
      });
      const innerMesh = new THREE.Mesh(innerGeo, innerMat);
      innerMesh.renderOrder = 1;
      scene.add(innerMesh);

      // 2. Outer atmospheric halo hugging the planet horizon
      outerGeo = new THREE.SphereGeometry(1.055, segW, segH);
      outerMat = new THREE.ShaderMaterial({
        uniforms: {
          uSunDir: { value: new THREE.Vector3(0, 0, 1) },
          uClipPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
          uColorOuter: { value: new THREE.Color("#94a3b8") },
          uColorMie: { value: new THREE.Color("#cbd5e1") },
          uStrength: { value: 0.78 },
          uZoom: { value: 1.75 },
          uGlobeMix: { value: 1 },
        },
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_OUTER_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
      });
      const outerMesh = new THREE.Mesh(outerGeo, outerMat);
      outerMesh.renderOrder = 0;
      scene.add(outerMesh);

      // 3. Polar Aurora ribbons (Full tier)
      auroraGeo = buildAuroraGeometry();
      auroraMat = new THREE.ShaderMaterial({
        uniforms: {
          uClipPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
          uAuroraA: { value: new THREE.Color("#22d3ee") },
          uAuroraB: { value: new THREE.Color("#818cf8") },
          uTime: { value: 0 },
          uZoom: { value: 1.75 },
          uGlobeMix: { value: 1 },
        },
        vertexShader: AURORA_VERT,
        fragmentShader: AURORA_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      auroraMesh = new THREE.Mesh(auroraGeo, auroraMat);
      auroraMesh.renderOrder = 2;
      scene.add(auroraMesh);

      // 4. Orbital satellite rings + glowing moving beacons (Balanced + Full)
      for (const spec of ORBIT_SPECS) {
        const geo = buildOrbitRingGeometry(spec);
        const mat = new THREE.LineBasicMaterial({
          color: 0x94a3b8,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          depthTest: false,
        });
        orbitGeos.push(geo);
        orbitMats.push(mat);
        orbitGroup.add(new THREE.LineLoop(geo, mat));
      }
      const beaconCoords = new Float32Array(ORBIT_SPECS.length * 3);
      beaconPosAttr = new THREE.BufferAttribute(beaconCoords, 3);
      beaconGeo = new THREE.BufferGeometry();
      beaconGeo.setAttribute("position", beaconPosAttr);
      beaconMat = new THREE.PointsMaterial({
        color: 0xe2e8f0,
        size: 5.5,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });
      orbitGroup.add(new THREE.Points(beaconGeo, beaconMat));
      orbitGroup.renderOrder = 3;
      scene.add(orbitGroup);

      // 5. Soft directional sun limb glare sprite (Full tier)
      glareTex = createGlareTexture();
      glareMat = new THREE.SpriteMaterial({
        map: glareTex,
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });
      glareSprite = new THREE.Sprite(glareMat);
      glareSprite.scale.set(0.55, 0.55, 1);
      glareSprite.renderOrder = 4;
      scene.add(glareSprite);

      // 6. Occasional orbital shooting comet streak (Full tier)
      const cometSegs = 12;
      const cometCoords = new Float32Array(cometSegs * 3);
      const cometProg = new Float32Array(cometSegs);
      for (let i = 0; i < cometSegs; i++) cometProg[i] = i / (cometSegs - 1);
      cometPosAttr = new THREE.BufferAttribute(cometCoords, 3);
      cometGeo = new THREE.BufferGeometry();
      cometGeo.setAttribute("position", cometPosAttr);
      cometGeo.setAttribute("aProg", new THREE.BufferAttribute(cometProg, 1));
      cometMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color("#f8fafc") },
          uAlpha: { value: 0 },
        },
        vertexShader: COMET_VERT,
        fragmentShader: COMET_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });
      cometLine = new THREE.Line(cometGeo, cometMat);
      cometLine.frustumCulled = false;
      cometLine.renderOrder = 5;
      scene.add(cometLine);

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

      // Tier-paced idle repaint ticker (completely dormant in Lite mode!)
      let lastTick = 0;
      driftTimer = setInterval(() => {
        const s = getState();
        if (
          s.reducedMotion ||
          s.driftIntervalMs <= 0 ||
          (!s.showAurora && !s.showOrbitalRings && !s.showCometsAndGlare) ||
          interacting ||
          document.hidden
        ) {
          return;
        }
        const now = performance.now();
        if (now - lastTick < s.driftIntervalMs) return;
        lastTick = now;
        if ((map.getZoom() ?? 2) <= 6.2) {
          map.triggerRepaint();
        }
      }, 65);
    },
    render(gl, options: CustomRenderMethodInput) {
      if (!renderer || !scene || !camera || !innerMat || !outerMat) return;
      const pd = options.defaultProjectionData;
      if (!pd) return;

      const globeMix = pd.projectionTransition;
      if (globeMix < 0.04) return;

      const zoom = mapInstance?.getZoom() ?? 1.75;
      if (zoom > 7.2) return;

      const state = getState();
      const palette = getThemePalette(state.theme);
      const elapsed = state.reducedMotion ? 1.5 : (performance.now() - startTime) * 0.001;
      const sun = computeSubsolarDirection(new Date());
      sunVec.set(sun[0], sun[1], sun[2]);
      clipVec.set(
        pd.clippingPlane[0],
        pd.clippingPlane[1],
        pd.clippingPlane[2],
        pd.clippingPlane[3]
      );

      innerMat.uniforms.uSunDir.value.copy(sunVec);
      innerMat.uniforms.uClipPlane.value.copy(clipVec);
      innerMat.uniforms.uColorInner.value.copy(palette.atmoInner);
      innerMat.uniforms.uColorMie.value.copy(palette.mieTint);
      innerMat.uniforms.uStrength.value = palette.strength;
      innerMat.uniforms.uZoom.value = zoom;
      innerMat.uniforms.uGlobeMix.value = globeMix;
      innerMat.uniforms.uShowSheen.value = state.showSunSheen ? 1.0 : 0.0;

      outerMat.uniforms.uSunDir.value.copy(sunVec);
      outerMat.uniforms.uClipPlane.value.copy(clipVec);
      outerMat.uniforms.uColorOuter.value.copy(palette.atmoOuter);
      outerMat.uniforms.uColorMie.value.copy(palette.mieTint);
      outerMat.uniforms.uStrength.value = palette.strength;
      outerMat.uniforms.uZoom.value = zoom;
      outerMat.uniforms.uGlobeMix.value = globeMix;

      if (auroraMesh && auroraMat) {
        auroraMesh.visible = state.showAurora && zoom <= 6.2;
        if (auroraMesh.visible) {
          auroraMat.uniforms.uClipPlane.value.copy(clipVec);
          auroraMat.uniforms.uAuroraA.value.copy(palette.auroraA);
          auroraMat.uniforms.uAuroraB.value.copy(palette.auroraB);
          auroraMat.uniforms.uTime.value = elapsed;
          auroraMat.uniforms.uZoom.value = zoom;
          auroraMat.uniforms.uGlobeMix.value = globeMix;
        }
      }

      const ringFade = Math.max(0, Math.min(1, 1 - (zoom - 3.6) / 2.2)) * globeMix;
      orbitGroup.visible = state.showOrbitalRings && ringFade > 0.02;
      if (orbitGroup.visible && beaconPosAttr && beaconMat) {
        for (let i = 0; i < orbitMats.length; i++) {
          orbitMats[i].color.copy(palette.orbit);
          orbitMats[i].opacity = (i === 0 ? 0.28 : 0.17) * ringFade;
        }
        beaconMat.color.copy(palette.atmoInner);
        beaconMat.opacity = 0.88 * ringFade;
        for (let i = 0; i < ORBIT_SPECS.length; i++) {
          const spec = ORBIT_SPECS[i];
          evalOrbitPoint(spec, spec.phase + elapsed * spec.speed, tmpPt);
          beaconPosAttr.setXYZ(i, tmpPt.x, tmpPt.y, tmpPt.z);
        }
        beaconPosAttr.needsUpdate = true;
      }

      if (glareSprite && glareMat) {
        const sunFacing = sunVec.dot(tmpPt.set(clipVec.x, clipVec.y, clipVec.z).normalize());
        const limbMask = Math.exp(-Math.pow((sunFacing - 0.12) / 0.36, 2));
        const glareFade = Math.max(0, Math.min(1, 1 - (zoom - 2.6) / 2.4)) * globeMix;
        glareSprite.visible = state.showCometsAndGlare && limbMask * glareFade > 0.04;
        if (glareSprite.visible) {
          glareSprite.position.copy(sunVec).multiplyScalar(1.09);
          glareMat.color.copy(palette.glare);
          glareMat.opacity = 0.42 * limbMask * glareFade;
        }
      }

      if (cometLine && cometMat && cometPosAttr) {
        const cycle = 11.5;
        const localT = elapsed % cycle;
        const active = !state.reducedMotion && state.showCometsAndGlare && zoom <= 4.0 && localT < 2.2;
        cometLine.visible = active;
        if (active) {
          const p = localT / 2.2;
          const fade = Math.sin(p * Math.PI);
          const orbitIndex = Math.floor(elapsed / cycle) % 3;
          const baseLon = 0.8 + orbitIndex * 2.1;
          const headA = -0.9 + p * 1.9;
          const count = cometPosAttr.count;
          for (let i = 0; i < count; i++) {
            const frac = i / (count - 1);
            const theta = headA - (1 - frac) * 0.32;
            const r = 1.24 + orbitIndex * 0.03;
            const x = Math.cos(theta) * r;
            const y = Math.sin(theta) * r * 0.58 + (orbitIndex - 1) * 0.22;
            const z = Math.sin(theta) * r * 0.36;
            const cn = Math.cos(baseLon);
            const sn = Math.sin(baseLon);
            cometPosAttr.setXYZ(i, x * cn - z * sn, y, x * sn + z * cn);
          }
          cometPosAttr.needsUpdate = true;
          cometMat.uniforms.uColor.value.copy(palette.atmoInner);
          cometMat.uniforms.uAlpha.value = fade * 0.85 * globeMix;
        }
      }

      const mm = pd.mainMatrix as ArrayLike<number>;
      for (let i = 0; i < 16; i++) matScratch[i] = mm[i];
      projMatrix.fromArray(matScratch);

      camera.projectionMatrix.copy(projMatrix);
      camera.projectionMatrixInverse.copy(projMatrix).invert();

      renderer.resetState();
      renderer.render(scene, camera);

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
      innerGeo?.dispose();
      outerGeo?.dispose();
      innerMat?.dispose();
      outerMat?.dispose();
      auroraGeo?.dispose();
      auroraMat?.dispose();
      for (const g of orbitGeos) g.dispose();
      for (const m of orbitMats) m.dispose();
      orbitGeos.length = 0;
      orbitMats.length = 0;
      beaconGeo?.dispose();
      beaconMat?.dispose();
      glareTex?.dispose();
      glareMat?.dispose();
      cometGeo?.dispose();
      cometMat?.dispose();
      renderer?.dispose();
      innerGeo = null;
      outerGeo = null;
      innerMat = null;
      outerMat = null;
      auroraGeo = null;
      auroraMat = null;
      auroraMesh = null;
      beaconGeo = null;
      beaconMat = null;
      beaconPosAttr = null;
      glareTex = null;
      glareMat = null;
      glareSprite = null;
      cometGeo = null;
      cometMat = null;
      cometLine = null;
      cometPosAttr = null;
      renderer = null;
      scene = null;
      camera = null;
      mapInstance = null;
    },
  };
}
