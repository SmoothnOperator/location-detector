/**
 * Custom WebGL2 / GLSL Shaders for MapLibre GL JS 5 (3D Globe & 2D Mercator).
 *
 * 1. glsl-atmosphere-solar:
 *    - Physically grounded Rayleigh / Mie Fresnel atmospheric limb scattering
 *    - Live UTC subsolar Blinn-Phong orbital lighting & ocean specular gleam
 *    - Smooth civil / nautical / astronomical twilight terminator shader
 *    - Subtle orbital latitude / longitude graticule (fades out at street zoom)
 *
 * 2. glsl-geodesic-radar:
 *    - True curved-surface GLSL SDF geodesic scan rings & expanding sonar pulse
 *      for active photo predictions (#1 / selected) and 50 km geofence sweeps
 *    - Zero idle GPU burn (repaints only when a target or sweep is active)
 */

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";

const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

export interface AtmosphereShaderState {
  globeSkin: "day" | "night";
  theme?: "obsidian" | "earth" | "tactical" | "thermal";
  showSolarTerminator: boolean;
}

function themeIndex(theme?: string, globeSkin?: string): number {
  if (theme === "earth") return 1;
  if (theme === "tactical") return 2;
  if (theme === "thermal") return 3;
  if (theme === "obsidian") return 0;
  return globeSkin === "day" ? 1 : 0;
}

export interface RadarTarget {
  lat: number;
  lon: number;
  radiusKm: number;
  color: [number, number, number];
  sweep?: boolean;
}

export interface RadarShaderState {
  targets: RadarTarget[];
  reducedMotion: boolean;
}

/**
 * Exact UTC subsolar direction vector matching MapLibre GL JS 5's
 * `projectToSphere` coordinate frame:
 *   x = sin(lon) * cos(lat), y = sin(lat), z = cos(lon) * cos(lat)
 */
export function computeSubsolarDirection(now = new Date()): [number, number, number] {
  const startOfYear = Date.UTC(now.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((now.getTime() - startOfYear) / 86400000) + 1;
  const declDeg = 23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours =
    now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const subsolarLonDeg = -15 * (utcHours - 12);
  const latRad = declDeg * DEG;
  const lonRad = subsolarLonDeg * DEG;
  const cosLat = Math.cos(latRad);
  return [Math.sin(lonRad) * cosLat, Math.sin(latRad), Math.cos(lonRad) * cosLat];
}

function latLonToMercator(latDeg: number, lonDeg: number): [number, number] {
  const clampedLat = Math.max(-85.0, Math.min(85.0, latDeg));
  const x = (lonDeg + 180) / 360;
  const sinLat = Math.sin(clampedLat * DEG);
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return [x, y];
}

function latLonToUnitSphere(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const cl = Math.cos(lat);
  return [Math.sin(lon) * cl, Math.sin(lat), Math.cos(lon) * cl];
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn(`[GeoDetector GLSL] ${label} compile error:`, gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

interface CompiledProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSource: string,
  fragSource: string,
  uniformNames: string[],
  label: string
): CompiledProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSource, `${label}:vert`);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSource, `${label}:frag`);
  const program = gl.createProgram();
  if (!vert || !frag || !program) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.bindAttribLocation(program, 0, "a_pos");
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn(`[GeoDetector GLSL] ${label} link error:`, gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniformNames) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function fillGridMesh(
  out: Float32Array,
  cols: number,
  rows: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number
): void {
  let ptr = 0;
  for (let r = 0; r < rows; r++) {
    const v0 = y0 + (r / rows) * (y1 - y0);
    const v1 = y0 + ((r + 1) / rows) * (y1 - y0);
    for (let c = 0; c < cols; c++) {
      const u0 = x0 + (c / cols) * (x1 - x0);
      const u1 = x0 + ((c + 1) / cols) * (x1 - x0);
      out[ptr++] = u0;
      out[ptr++] = v0;
      out[ptr++] = u1;
      out[ptr++] = v0;
      out[ptr++] = u0;
      out[ptr++] = v1;

      out[ptr++] = u0;
      out[ptr++] = v1;
      out[ptr++] = u1;
      out[ptr++] = v0;
      out[ptr++] = u1;
      out[ptr++] = v1;
    }
  }
}

function buildGridMesh(
  cols: number,
  rows: number,
  x0 = 0,
  x1 = 1,
  y0 = 0.002,
  y1 = 0.998
): Float32Array {
  const verts = new Float32Array(cols * rows * 6 * 2);
  fillGridMesh(verts, cols, rows, x0, x1, y0, y1);
  return verts;
}

function bindProjectionUniforms(
  gl: WebGL2RenderingContext,
  uniforms: Record<string, WebGLUniformLocation | null>,
  options: CustomRenderMethodInput
) {
  const pd = options.defaultProjectionData;
  if (uniforms.u_projection_matrix) {
    gl.uniformMatrix4fv(uniforms.u_projection_matrix, false, pd.mainMatrix);
  }
  if (uniforms.u_projection_tile_mercator_coords) {
    gl.uniform4fv(uniforms.u_projection_tile_mercator_coords, pd.tileMercatorCoords);
  }
  if (uniforms.u_projection_clipping_plane) {
    gl.uniform4fv(uniforms.u_projection_clipping_plane, pd.clippingPlane);
  }
  if (uniforms.u_projection_transition) {
    gl.uniform1f(uniforms.u_projection_transition, pd.projectionTransition);
  }
  if (uniforms.u_projection_fallback_matrix) {
    gl.uniformMatrix4fv(uniforms.u_projection_fallback_matrix, false, pd.fallbackMatrix);
  }
}

const PROJECTION_UNIFORMS = [
  "u_projection_matrix",
  "u_projection_tile_mercator_coords",
  "u_projection_clipping_plane",
  "u_projection_transition",
  "u_projection_fallback_matrix",
];

/**
 * Custom GLSL Layer 1:
 * Rayleigh/Mie Fresnel atmosphere limb + live UTC solar terminator + subtle
 * orbital Blinn-Phong sunlight + subtle zoom-faded graticule.
 */
export function createAtmosphereSolarLayer(
  getState: () => AtmosphereShaderState
): CustomLayerInterface {
  let mapInstance: MapLibreMap | null = null;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let vertexCount = 0;
  const programCache = new Map<string, CompiledProgram>();

  const getOrCompile = (gl: WebGL2RenderingContext, options: CustomRenderMethodInput) => {
    const key = options.shaderData.variantName || "default";
    const cached = programCache.get(key);
    if (cached) return cached;

    const vert = `#version 300 es
precision highp float;
${options.shaderData.vertexShaderPrelude}
${options.shaderData.define}

in vec2 a_pos;
out vec2 v_merc;
out float v_limb;
out float v_view_dot;
out float v_globe_mix;

void main() {
  v_merc = a_pos;
  gl_Position = projectTile(a_pos);

  #ifdef GLOBE
    vec3 sp = projectToSphere(a_pos);
    float clipVal = dot(sp, u_projection_clipping_plane.xyz) + u_projection_clipping_plane.w;
    v_limb = clipVal;
    float normLen = max(length(u_projection_clipping_plane.xyz), 1e-5);
    v_view_dot = clamp(dot(sp, u_projection_clipping_plane.xyz / normLen), 0.0, 1.0);
    v_globe_mix = clamp(u_projection_transition, 0.0, 1.0);
  #else
    v_limb = 1.0;
    v_view_dot = 1.0;
    v_globe_mix = 0.0;
  #endif
}`;

    const frag = `#version 300 es
precision highp float;

uniform vec3 u_sun_dir;
uniform float u_terminator;
uniform float u_is_night;
uniform float u_theme;
uniform float u_zoom;

in vec2 v_merc;
in float v_limb;
in float v_view_dot;
in float v_globe_mix;
out vec4 fragColor;

const float GD_PI = 3.14159265359;

void main() {
  // Discard back hemisphere cleanly in 3D globe mode
  if (v_globe_mix > 0.02 && v_limb < -0.004) {
    discard;
  }

  float isEarth = step(0.5, u_theme) * step(u_theme, 1.5);
  float isTactical = step(1.5, u_theme) * step(u_theme, 2.5);
  float isThermal = step(2.5, u_theme);

  // Theme palettes for atmosphere, twilight, sheen, and graticule
  vec3 rayleighCol = vec3(0.56, 0.72, 0.90);
  vec3 mieCol = vec3(0.75, 0.82, 0.92);
  vec3 gratCol = vec3(0.62, 0.68, 0.78);
  vec3 duskBase = vec3(0.52, 0.66, 0.84);
  if (isEarth > 0.5) {
    rayleighCol = vec3(0.24, 0.62, 1.0);
    mieCol = vec3(0.98, 0.56, 0.28);
    gratCol = vec3(0.55, 0.82, 1.0);
    duskBase = vec3(1.0, 0.46, 0.16);
  } else if (isTactical > 0.5) {
    rayleighCol = vec3(0.10, 0.88, 0.56);
    mieCol = vec3(0.32, 0.98, 0.72);
    gratCol = vec3(0.14, 0.86, 0.56);
    duskBase = vec3(0.08, 0.78, 0.52);
  } else if (isThermal > 0.5) {
    rayleighCol = vec3(0.98, 0.66, 0.18);
    mieCol = vec3(1.0, 0.42, 0.14);
    gratCol = vec3(0.96, 0.68, 0.24);
    duskBase = vec3(1.0, 0.48, 0.14);
  }

  // Exact Web Mercator -> Spherical normal in MapLibre's unit-sphere frame
  float lon = v_merc.x * GD_PI * 2.0 + GD_PI;
  float lat = 2.0 * atan(exp(GD_PI - v_merc.y * GD_PI * 2.0)) - GD_PI * 0.5;
  float cosLat = cos(lat);
  vec3 N = vec3(sin(lon) * cosLat, sin(lat), cos(lon) * cosLat);

  float cosTheta = dot(N, normalize(u_sun_dir));
  float zoomFadeOut = 1.0 - smoothstep(3.2, 6.2, u_zoom);

  vec3 accumColor = vec3(0.0);
  float accumAlpha = 0.0;

  // 1. Subtle orbital directional sun shading + specular gleam (only when zoomed out on 3D globe)
  float ambientShading = zoomFadeOut * v_globe_mix * (1.0 - u_terminator * 0.7);
  if (ambientShading > 0.001) {
    float dayTerm = smoothstep(-0.25, 0.55, cosTheta);
    float spec = pow(max(cosTheta, 0.0), 10.0);
    float sheenA = spec * mix(0.095, 0.065, u_is_night) * ambientShading;
    accumColor = mix(accumColor, rayleighCol, sheenA);
    accumAlpha = max(accumAlpha, sheenA);

    float softDarkA = (1.0 - dayTerm) * mix(0.18, 0.22, u_is_night) * ambientShading;
    vec3 softDarkCol = mix(vec3(0.01, 0.025, 0.06), vec3(0.0, 0.0, 0.015), u_is_night);
    accumColor = softDarkCol * softDarkA + accumColor * (1.0 - softDarkA);
    accumAlpha = softDarkA + accumAlpha * (1.0 - softDarkA);
  }

  // 2. Soft UTC Solar Twilight (only if explicitly enabled — no harsh blue seam!)
  if (u_terminator > 0.001) {
    float nightMask = 1.0 - smoothstep(-0.34, 0.24, cosTheta);
    float shadowA = nightMask * mix(0.42, 0.48, u_is_night) * u_terminator;
    vec3 shadowCol = mix(vec3(0.01, 0.02, 0.055), vec3(0.0, 0.0, 0.015), u_is_night);

    // Wide, gentle twilight scattering gradient along dusk / dawn arc
    float duskBand = exp(-pow((cosTheta + 0.02) / 0.16, 2.0)) * u_terminator;
    float duskA = duskBand * mix(0.18, 0.12, u_is_night);

    // Premultiplied blend: shadow first, then soft twilight glow
    accumColor = shadowCol * shadowA + accumColor * (1.0 - shadowA);
    accumAlpha = shadowA + accumAlpha * (1.0 - shadowA);
    accumColor = duskBase * duskA + accumColor * (1.0 - duskA);
    accumAlpha = duskA + accumAlpha * (1.0 - duskA);
  }

  // 3. Subtle orbital latitude / longitude graticule (15° grid, emphasized on equator)
  float gratFade = zoomFadeOut * (isTactical > 0.5 || isThermal > 0.5 ? 0.56 : mix(0.32, 0.42, u_is_night));
  if (gratFade > 0.001) {
    float latDeg = lat * (180.0 / GD_PI);
    float lonDeg = (v_merc.x * 360.0) - 180.0;
    float dLat = abs(fract((latDeg + 7.5) / 15.0) - 0.5) * 15.0;
    float dLon = abs(fract((lonDeg + 7.5) / 15.0) - 0.5) * 15.0;
    float lw = mix(0.18, 0.08, smoothstep(1.2, 3.8, u_zoom));
    float lineLat = 1.0 - smoothstep(0.0, lw, dLat);
    float lineLon = (1.0 - smoothstep(0.0, lw / max(cosLat, 0.25), dLon)) * smoothstep(0.06, 0.22, cosLat);
    float equator = (1.0 - smoothstep(0.0, lw * 1.4, abs(latDeg))) * 0.6;
    float grid = max(max(lineLat, lineLon) * 0.22, equator * 0.35);
    float gA = grid * gratFade;
    accumColor = gratCol * gA + accumColor * (1.0 - gA);
    accumAlpha = gA + accumAlpha * (1.0 - gA);
  }

  // 4. Rayleigh / Mie Fresnel Atmospheric Limb Scattering on 3D Globe
  float atmoFade = v_globe_mix * (1.0 - smoothstep(3.8, 6.2, u_zoom));
  if (atmoFade > 0.001) {
    float rimDist = clamp(1.0 - v_limb * 1.18, 0.0, 1.0);
    float fresnel = pow(rimDist, 2.8) * (0.48 + 0.52 * pow(1.0 - v_view_dot, 1.7));
    float sunRimBoost = 0.55 + 0.45 * smoothstep(-0.35, 0.55, cosTheta);
    float twilightEdge = exp(-pow(cosTheta / 0.28, 2.0));
    vec3 atmoCol = mix(rayleighCol, mieCol, twilightEdge * mix(0.45, 0.32, u_is_night));
    float atmoA = clamp(fresnel * mix(0.68, 0.48, u_is_night) * sunRimBoost * atmoFade, 0.0, 0.78);
    // Additive-leaning premultiplied glow over surface edge
    accumColor += atmoCol * atmoA;
    accumAlpha = clamp(accumAlpha + atmoA * (1.0 - accumAlpha), 0.0, 1.0);
  }

  if (accumAlpha < 0.002) discard;
  fragColor = vec4(accumColor, accumAlpha);
}`;

    const compiled = linkProgram(
      gl,
      vert,
      frag,
      [...PROJECTION_UNIFORMS, "u_sun_dir", "u_terminator", "u_is_night", "u_theme", "u_zoom"],
      "atmosphere-solar"
    );
    if (compiled) programCache.set(key, compiled);
    return compiled;
  };

  return {
    id: "glsl-atmosphere-solar",
    type: "custom",
    renderingMode: "2d",
    onAdd(map, gl) {
      mapInstance = map;
      const gl2 = gl as WebGL2RenderingContext;
      const verts = buildGridMesh(56, 36, 0, 1, 0.003, 0.997);
      vertexCount = verts.length / 2;
      buffer = gl2.createBuffer();
      gl2.bindBuffer(gl2.ARRAY_BUFFER, buffer);
      gl2.bufferData(gl2.ARRAY_BUFFER, verts, gl2.STATIC_DRAW);
      vao = gl2.createVertexArray();
      gl2.bindVertexArray(vao);
      gl2.enableVertexAttribArray(0);
      gl2.vertexAttribPointer(0, 2, gl2.FLOAT, false, 0, 0);
      gl2.bindVertexArray(null);
    },
    render(gl, options) {
      const gl2 = gl as WebGL2RenderingContext;
      if (!buffer || !vao || typeof gl2.createVertexArray !== "function") return;
      const compiled = getOrCompile(gl2, options);
      if (!compiled) return;

      const state = getState();
      const sunDir = computeSubsolarDirection(new Date());
      const zoom = mapInstance?.getZoom() ?? 1.75;

      gl2.useProgram(compiled.program);
      bindProjectionUniforms(gl2, compiled.uniforms, options);
      gl2.uniform3f(compiled.uniforms.u_sun_dir, sunDir[0], sunDir[1], sunDir[2]);
      gl2.uniform1f(compiled.uniforms.u_terminator, state.showSolarTerminator ? 1.0 : 0.0);
      gl2.uniform1f(compiled.uniforms.u_is_night, state.globeSkin === "night" ? 1.0 : 0.0);
      gl2.uniform1f(compiled.uniforms.u_theme, themeIndex(state.theme, state.globeSkin));
      gl2.uniform1f(compiled.uniforms.u_zoom, zoom);

      gl2.disable(gl2.DEPTH_TEST);
      gl2.enable(gl2.BLEND);
      gl2.blendFunc(gl2.ONE, gl2.ONE_MINUS_SRC_ALPHA);

      gl2.bindVertexArray(vao);
      gl2.drawArrays(gl2.TRIANGLES, 0, vertexCount);
      gl2.bindVertexArray(null);
    },
    onRemove(_map, gl) {
      const gl2 = gl as WebGL2RenderingContext;
      programCache.forEach((p) => gl2.deleteProgram(p.program));
      programCache.clear();
      if (buffer) gl2.deleteBuffer(buffer);
      if (vao) gl2.deleteVertexArray(vao);
      buffer = null;
      vao = null;
      mapInstance = null;
    },
  };
}

/**
 * Custom GLSL Layer 2:
 * Hardware-accelerated geodesic SDF radar rings & expanding sonar pulse
 * wrapping seamlessly around the curved 3D globe for active predictions & sweeps.
 */
export function createGeodesicRadarLayer(
  getState: () => RadarShaderState
): CustomLayerInterface {
  let mapInstance: MapLibreMap | null = null;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  const programCache = new Map<string, CompiledProgram>();
  const PATCH_RES = 20;
  const patchVertCount = PATCH_RES * PATCH_RES * 6;
  const patchScratch = new Float32Array(patchVertCount * 2);

  const getOrCompile = (gl: WebGL2RenderingContext, options: CustomRenderMethodInput) => {
    const key = options.shaderData.variantName || "default";
    const cached = programCache.get(key);
    if (cached) return cached;

    const vert = `#version 300 es
precision highp float;
${options.shaderData.vertexShaderPrelude}
${options.shaderData.define}

in vec2 a_pos;
out vec2 v_merc;
out float v_limb;
out float v_globe_mix;

void main() {
  v_merc = a_pos;
  gl_Position = projectTile(a_pos);
  #ifdef GLOBE
    vec3 sp = projectToSphere(a_pos);
    v_limb = dot(sp, u_projection_clipping_plane.xyz) + u_projection_clipping_plane.w;
    v_globe_mix = clamp(u_projection_transition, 0.0, 1.0);
  #else
    v_limb = 1.0;
    v_globe_mix = 0.0;
  #endif
}`;

    const frag = `#version 300 es
precision highp float;

uniform vec3 u_center;
uniform float u_radius_km;
uniform vec3 u_color;
uniform float u_time;
uniform float u_sweep;

in vec2 v_merc;
in float v_limb;
in float v_globe_mix;
out vec4 fragColor;

const float GD_PI = 3.14159265359;
const float EARTH_KM = 6371.0088;

void main() {
  if (v_globe_mix > 0.02 && v_limb < -0.004) discard;

  float lon = v_merc.x * GD_PI * 2.0 + GD_PI;
  float lat = 2.0 * atan(exp(GD_PI - v_merc.y * GD_PI * 2.0)) - GD_PI * 0.5;
  float cl = cos(lat);
  vec3 N = vec3(sin(lon) * cl, sin(lat), cos(lon) * cl);

  float dAngle = acos(clamp(dot(N, normalize(u_center)), -1.0, 1.0));
  float distKm = dAngle * EARTH_KM;
  float r = distKm / max(u_radius_km, 0.5);
  if (r > 1.35) discard;

  float aa = max(fwidth(r), 0.012);

  // Crisp outer perimeter ring + 2 inner range ticks
  float outerRing = 1.0 - smoothstep(0.0, aa * 1.9, abs(r - 1.0));
  float innerRing1 = (1.0 - smoothstep(0.0, aa * 1.4, abs(r - 0.66))) * 0.42;
  float innerRing2 = (1.0 - smoothstep(0.0, aa * 1.4, abs(r - 0.33))) * 0.28;

  // Expanding geodesic sonar wave
  float pulseT = fract(u_time * 0.42);
  float wave = exp(-pow((r - pulseT) / (0.045 + aa), 2.0)) * (1.0 - pulseT) * 0.58;

  // Soft interior fill glow
  float fill = (1.0 - smoothstep(0.0, 1.0, r)) * 0.14;

  // Optional rotating radar sector wedge (for 50 km geofence sweep)
  float sweepGlow = 0.0;
  if (u_sweep > 0.5) {
    vec3 up = abs(u_center.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 east = normalize(cross(up, u_center));
    vec3 north = cross(u_center, east);
    vec3 tangent = N - u_center * dot(N, u_center);
    float az = atan(dot(tangent, east), dot(tangent, north));
    float head = mod(u_time * 1.65, GD_PI * 2.0) - GD_PI;
    float delta = mod(head - az + GD_PI * 2.0, GD_PI * 2.0);
    float wedge = exp(-delta * 3.8) * step(delta, 1.25) * step(r, 1.0);
    sweepGlow = wedge * 0.45;
  }

  float alpha = clamp(outerRing * 0.9 + innerRing1 + innerRing2 + wave + fill + sweepGlow, 0.0, 0.95);
  if (alpha < 0.005) discard;
  fragColor = vec4(u_color * alpha, alpha);
}`;

    const compiled = linkProgram(
      gl,
      vert,
      frag,
      [...PROJECTION_UNIFORMS, "u_center", "u_radius_km", "u_color", "u_time", "u_sweep"],
      "geodesic-radar"
    );
    if (compiled) programCache.set(key, compiled);
    return compiled;
  };

  return {
    id: "glsl-geodesic-radar",
    type: "custom",
    renderingMode: "2d",
    onAdd(map, gl) {
      mapInstance = map;
      const gl2 = gl as WebGL2RenderingContext;
      buffer = gl2.createBuffer();
      gl2.bindBuffer(gl2.ARRAY_BUFFER, buffer);
      gl2.bufferData(gl2.ARRAY_BUFFER, patchScratch.byteLength, gl2.DYNAMIC_DRAW);
      vao = gl2.createVertexArray();
      gl2.bindVertexArray(vao);
      gl2.enableVertexAttribArray(0);
      gl2.vertexAttribPointer(0, 2, gl2.FLOAT, false, 0, 0);
      gl2.bindVertexArray(null);
    },
    render(gl, options) {
      const state = getState();
      if (!state.targets.length || !buffer || !vao) return;
      const gl2 = gl as WebGL2RenderingContext;
      if (typeof gl2.createVertexArray !== "function") return;
      const compiled = getOrCompile(gl2, options);
      if (!compiled) return;

      const t = state.reducedMotion ? 0.35 : performance.now() * 0.001;

      gl2.useProgram(compiled.program);
      bindProjectionUniforms(gl2, compiled.uniforms, options);
      gl2.uniform1f(compiled.uniforms.u_time, t);

      gl2.disable(gl2.DEPTH_TEST);
      gl2.enable(gl2.BLEND);
      gl2.blendFunc(gl2.ONE, gl2.ONE_MINUS_SRC_ALPHA);
      gl2.bindVertexArray(vao);
      gl2.bindBuffer(gl2.ARRAY_BUFFER, buffer);

      for (const target of state.targets) {
        const angularDeg = (target.radiusKm * 1.45) / (EARTH_RADIUS_KM * DEG);
        const cosLat = Math.max(0.22, Math.cos(target.lat * DEG));
        const dLon = Math.min(120, angularDeg / cosLat);
        const [x0, y0] = latLonToMercator(target.lat + angularDeg, target.lon - dLon);
        const [x1, y1] = latLonToMercator(target.lat - angularDeg, target.lon + dLon);
        fillGridMesh(patchScratch, PATCH_RES, PATCH_RES, x0, x1, y0, y1);
        gl2.bufferSubData(gl2.ARRAY_BUFFER, 0, patchScratch);

        const c = latLonToUnitSphere(target.lat, target.lon);
        gl2.uniform3f(compiled.uniforms.u_center, c[0], c[1], c[2]);
        gl2.uniform1f(compiled.uniforms.u_radius_km, target.radiusKm);
        gl2.uniform3f(
          compiled.uniforms.u_color,
          target.color[0],
          target.color[1],
          target.color[2]
        );
        gl2.uniform1f(compiled.uniforms.u_sweep, target.sweep ? 1.0 : 0.0);
        gl2.drawArrays(gl2.TRIANGLES, 0, patchVertCount);
      }

      gl2.bindVertexArray(null);
      if (!state.reducedMotion) {
        mapInstance?.triggerRepaint();
      }
    },
    onRemove(_map, gl) {
      const gl2 = gl as WebGL2RenderingContext;
      programCache.forEach((p) => gl2.deleteProgram(p.program));
      programCache.clear();
      if (buffer) gl2.deleteBuffer(buffer);
      if (vao) gl2.deleteVertexArray(vao);
      buffer = null;
      vao = null;
      mapInstance = null;
    },
  };
}
