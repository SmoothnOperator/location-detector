import React, { useEffect, useRef, useState } from "react";
import Globe from "globe.gl";
import * as THREE from "three";
import SlippyMap from "three-slippy-map-globe";
import GeoJsonGeometry from "three-geojson-geometry";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import CanvasControlsHud from "./CanvasControlsHud.jsx";
import {
  buildGibsTileUrl,
  buildGoogleTileUrlFn,
  fetchAllCountryBorders,
  fetchNaturalEarthPlaces,
  fetchStateBorderLines,
  formatDms,
} from "../utils/liveFeeds.js";
import { runGeoTask } from "../utils/workerClient.js";

const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.15 };
const MAX_INSTANCES = 2600;

const EARTH_ALBEDO_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_atmos_2048.jpg";
const EARTH_NORMAL_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_normal_2048.jpg";
const EARTH_SPECULAR_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_specular_2048.jpg";
const EARTH_LIGHTS_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_lights_2048.png";
const EARTH_CLOUDS_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_clouds_1024.png";
const EARTH_NIGHT_URL =
  "https://unpkg.com/three-globe/example/img/earth-night.jpg";

function getSubsolarLatLon(now = new Date()) {
  const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const dayOfYear = Math.floor((now - startOfYear) / 86400000) + 1;
  const latDeg = 23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours =
    now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const lonDeg = (((-15 * (utcHours - 12) + 540) % 360) - 180);
  return { latDeg, lonDeg };
}

function latLonToUnitVec(latDeg, lonDeg) {
  const phi = ((90 - latDeg) * Math.PI) / 180;
  const theta = ((90 - lonDeg) * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  return new THREE.Vector3(
    sinPhi * Math.cos(theta),
    Math.cos(phi),
    sinPhi * Math.sin(theta)
  ).normalize();
}

function buildNightPolygon(now = new Date()) {
  const { latDeg, lonDeg } = getSubsolarLatLon(now);
  const nightLat = -latDeg * (Math.PI / 180);
  const nightLon = (((lonDeg + 180 + 540) % 360) - 180) * (Math.PI / 180);

  const ring = [];
  for (let i = 0; i <= 72; i++) {
    const bearing = (i / 72) * Math.PI * 2;
    const sinLat = Math.cos(nightLat) * Math.cos(bearing);
    const lat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
    const y = Math.sin(bearing);
    const x = -Math.sin(nightLat) * Math.cos(bearing);
    const lon = nightLon + Math.atan2(y, x);
    let degLon = (lon * 180) / Math.PI;
    degLon = ((degLon + 540) % 360) - 180;
    ring.push([Number(degLon.toFixed(2)), Number(((lat * 180) / Math.PI).toFixed(2))]);
  }
  return {
    type: "Feature",
    properties: { name: "Night Side" },
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

const _labelTexCache = new Map();
function createEarthLabelSprite(d) {
  const isOcean = d.kind === "ocean";
  const isCap = Boolean(d.is_capital);
  const key = `${d.text}|${d.color}|${isOcean ? 1 : 0}|${isCap ? 1 : 0}`;
  let entry = _labelTexCache.get(key);
  if (!entry) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const fontSize = isOcean ? 36 : isCap ? 30 : 26;
    const fontSpec = isOcean
      ? `500 ${fontSize}px Inter, system-ui, sans-serif`
      : `600 ${fontSize}px Inter, system-ui, sans-serif`;
    ctx.font = fontSpec;
    const labelText = isOcean ? d.text.split("").join(" ") : d.text;
    const padX = isOcean ? 16 : 24;
    const textW = Math.ceil(ctx.measureText(labelText).width);
    canvas.width = Math.max(64, textW + padX * 2);
    canvas.height = isOcean ? 58 : 48;

    ctx.font = fontSpec;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    // Subtle soft typography without thick black outlines
    ctx.shadowColor = isOcean ? "rgba(3, 8, 20, 0.55)" : "rgba(3, 8, 20, 0.85)";
    ctx.shadowBlur = isOcean ? 6 : 5;
    ctx.lineJoin = "round";
    ctx.lineWidth = isOcean ? 2.0 : 3.2;
    ctx.strokeStyle = isOcean ? "rgba(6, 12, 24, 0.45)" : "rgba(6, 12, 24, 0.72)";
    ctx.strokeText(labelText, canvas.width / 2, canvas.height / 2);

    ctx.fillStyle = isOcean ? "rgba(186, 230, 253, 0.62)" : d.color || "#f1f5f9";
    ctx.fillText(labelText, canvas.width / 2, canvas.height / 2);

    if (!isOcean) {
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(11, canvas.height / 2, isCap ? 4.4 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = isCap ? "#fbbf24" : d.color || "#ffffff";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(6, 12, 24, 0.85)";
      ctx.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    entry = { texture, aspect: canvas.width / canvas.height };
    _labelTexCache.set(key, entry);
  }

  const mat = new THREE.SpriteMaterial({
    map: entry.texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  const h = (d.size || 0.45) * (isOcean ? 5.2 : 3.2);
  sprite.scale.set(h * entry.aspect, h, 1);
  return sprite;
}

const OCEAN_LABELS = [
  { text: "NORTH PACIFIC OCEAN", lat: 24, lng: -155, size: 1.0, kind: "ocean" },
  { text: "SOUTH PACIFIC OCEAN", lat: -22, lng: -135, size: 1.0, kind: "ocean" },
  { text: "NORTH ATLANTIC OCEAN", lat: 29, lng: -43, size: 0.95, kind: "ocean" },
  { text: "SOUTH ATLANTIC OCEAN", lat: -24, lng: -18, size: 0.95, kind: "ocean" },
  { text: "INDIAN OCEAN", lat: -16, lng: 76, size: 1.0, kind: "ocean" },
  { text: "ARCTIC OCEAN", lat: 79, lng: 10, size: 0.85, kind: "ocean" },
];

const CORE_LABELS = [
  { text: "New Delhi", lat: 28.6139, lng: 77.209, size: 0.6, color: "#38bdf8", is_capital: true, tier: 1 },
  { text: "Mumbai", lat: 19.076, lng: 72.8777, size: 0.48, color: "#e2e8f0", tier: 1 },
  { text: "Bengaluru", lat: 12.9716, lng: 77.5946, size: 0.44, color: "#e2e8f0", tier: 2 },
  { text: "Dubai", lat: 25.2048, lng: 55.2708, size: 0.5, color: "#10b981", tier: 1 },
  { text: "Singapore", lat: 1.3521, lng: 103.8198, size: 0.52, color: "#10b981", is_capital: true, tier: 1 },
  { text: "Beijing", lat: 39.9042, lng: 116.4074, size: 0.56, color: "#38bdf8", is_capital: true, tier: 1 },
  { text: "Shanghai", lat: 31.2304, lng: 121.4737, size: 0.5, color: "#e2e8f0", tier: 1 },
  { text: "Tokyo", lat: 35.6762, lng: 139.6503, size: 0.58, color: "#38bdf8", is_capital: true, tier: 1 },
  { text: "Seoul", lat: 37.5665, lng: 126.978, size: 0.46, color: "#e2e8f0", is_capital: true, tier: 2 },
  { text: "London", lat: 51.5074, lng: -0.1278, size: 0.58, color: "#38bdf8", is_capital: true, tier: 1 },
  { text: "Paris", lat: 48.8566, lng: 2.3522, size: 0.52, color: "#e2e8f0", is_capital: true, tier: 1 },
  { text: "Berlin", lat: 52.52, lng: 13.405, size: 0.48, color: "#e2e8f0", is_capital: true, tier: 2 },
  { text: "Istanbul", lat: 41.0082, lng: 28.9784, size: 0.46, color: "#10b981", tier: 2 },
  { text: "Moscow", lat: 55.7558, lng: 37.6173, size: 0.56, color: "#38bdf8", is_capital: true, tier: 1 },
  { text: "Cairo", lat: 30.0444, lng: 31.2357, size: 0.52, color: "#10b981", is_capital: true, tier: 1 },
  { text: "Nairobi", lat: -1.2921, lng: 36.8219, size: 0.46, color: "#e2e8f0", is_capital: true, tier: 2 },
  { text: "Johannesburg", lat: -26.2041, lng: 28.0473, size: 0.5, color: "#38bdf8", tier: 1 },
  { text: "New York", lat: 40.7128, lng: -74.006, size: 0.6, color: "#38bdf8", tier: 1 },
  { text: "Washington, D.C.", lat: 38.9072, lng: -77.0369, size: 0.48, color: "#e2e8f0", is_capital: true, tier: 2 },
  { text: "Los Angeles", lat: 34.0522, lng: -118.2437, size: 0.52, color: "#38bdf8", tier: 1 },
  { text: "Mexico City", lat: 19.4326, lng: -99.1332, size: 0.5, color: "#e2e8f0", is_capital: true, tier: 1 },
  { text: "São Paulo", lat: -23.5505, lng: -46.6333, size: 0.54, color: "#38bdf8", tier: 1 },
  { text: "Buenos Aires", lat: -34.6037, lng: -58.3816, size: 0.48, color: "#e2e8f0", is_capital: true, tier: 2 },
  { text: "Sydney", lat: -33.8688, lng: 151.2093, size: 0.56, color: "#38bdf8", tier: 1 },
];

const _rainTextureCache = new Map();
function buildRainTexture(frame) {
  if (!frame?.host || !frame?.path) return Promise.resolve(null);
  const key = `${frame.host}${frame.path}`;
  if (_rainTextureCache.has(key)) return Promise.resolve(_rainTextureCache.get(key));

  // Zoom 2 composite projected onto equirectangular sphere; strict Universal Blue scheme (color=2)
  const z = 2;
  const grid = 1 << z;
  const tileSize = 256;
  const mercSize = grid * tileSize;
  const outW = 1024;
  const outH = 512;

  const mercCanvas = document.createElement("canvas");
  mercCanvas.width = mercSize;
  mercCanvas.height = mercSize;
  const mctx = mercCanvas.getContext("2d");

  const jobs = [];
  for (let x = 0; x < grid; x++) {
    for (let y = 0; y < grid; y++) {
      jobs.push(
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            mctx.drawImage(img, x * tileSize, y * tileSize, tileSize, tileSize);
            resolve(true);
          };
          img.onerror = () => resolve(false);
          img.src = `${frame.host}${frame.path}/${tileSize}/${z}/${x}/${y}/2/1_1.png`;
        })
      );
    }
  }

  return Promise.all(jobs).then(() => {
    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext("2d");

    for (let ey = 0; ey < outH; ey++) {
      const latDeg = 90 - ((ey + 0.5) / outH) * 180;
      if (latDeg > 85.0511 || latDeg < -85.0511) continue;
      const latRad = (latDeg * Math.PI) / 180;
      const mercY = (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
      const sy = Math.min(mercSize - 1, Math.max(0, Math.floor(mercY * mercSize)));
      octx.drawImage(mercCanvas, 0, sy, mercSize, 1, 0, ey, outW, 1);
    }

    const tex = new THREE.CanvasTexture(outCanvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    if (_rainTextureCache.size >= 8) {
      const oldestKey = _rainTextureCache.keys().next().value;
      _rainTextureCache.get(oldestKey)?.dispose?.();
      _rainTextureCache.delete(oldestKey);
    }
    _rainTextureCache.set(key, tex);
    return tex;
  });
}

function buildBordersMesh(features, radius, color, opacity, resolution = 4) {
  const geoms = [];
  for (const feat of features || []) {
    const geom = feat?.geometry;
    if (!geom || !geom.type) continue;
    if (!["Polygon", "MultiPolygon", "LineString", "MultiLineString"].includes(geom.type)) {
      continue;
    }
    try {
      const g = new GeoJsonGeometry(geom, radius, resolution);
      if (g?.attributes?.position?.count > 0) geoms.push(g);
    } catch {
      // Ignore degenerate geometry rings
    }
  }
  if (!geoms.length) return null;
  const merged = mergeGeometries(geoms, false);
  geoms.forEach((g) => g.dispose());
  if (!merged) return null;
  return new THREE.LineSegments(
    merged,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
}

function buildGeodesicErrorCircle(latDeg, lonDeg, errorRadiusKm, radius, colorHex) {
  const theta = Math.max(0.002, Math.min(Math.PI / 3, errorRadiusKm / 6371.0));
  const nVec = latLonToUnitVec(latDeg, lonDeg);
  const up = Math.abs(nVec.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const east = new THREE.Vector3().crossVectors(up, nVec).normalize();
  const north = new THREE.Vector3().crossVectors(nVec, east).normalize();

  const segments = 64;
  const pts = [];
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const r = radius * 1.004;
  for (let i = 0; i < segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    const dir = new THREE.Vector3()
      .addScaledVector(nVec, cosT)
      .addScaledVector(east, sinT * Math.cos(ang))
      .addScaledVector(north, sinT * Math.sin(ang))
      .normalize();
    pts.push(dir.multiplyScalar(r));
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  return new THREE.LineLoop(geom, mat);
}

function createStarfield(radius, count) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tints = [
    new THREE.Color("#f8fafc"),
    new THREE.Color("#bae6fd"),
    new THREE.Color("#e0e7ff"),
    new THREE.Color("#fef3c7"),
  ];
  let seed = 42197;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const phi = rand() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = radius * (11.5 + rand() * 4.5);
    positions[i * 3] = r * s * Math.cos(phi);
    positions[i * 3 + 1] = r * u;
    positions[i * 3 + 2] = r * s * Math.sin(phi);
    const col = tints[i % tints.length];
    const bright = 0.55 + rand() * 0.45;
    colors[i * 3] = col.r * bright;
    colors[i * 3 + 1] = col.g * bright;
    colors[i * 3 + 2] = col.b * bright;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 1.7,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const pts = new THREE.Points(geom, mat);
  pts.frustumCulled = false;
  return pts;
}

function createRayleighAtmosphere(radius, sunUniform) {
  const geom = new THREE.SphereGeometry(radius * 1.042, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: {
      uSunDir: sunUniform,
      uAtmosOpacity: { value: 0.48 },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uAtmosOpacity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float rim = clamp(0.58 - dot(-vWorldNormal, viewDir), 0.0, 1.0);
        float rayleigh = pow(rim, 3.8);
        float sunTerm = dot(normalize(vWorldPos), normalize(uSunDir));
        float dayWeight = smoothstep(-0.35, 0.45, sunTerm);
        vec3 dayBlue = vec3(0.31, 0.64, 0.99);
        vec3 duskWarm = vec3(0.92, 0.46, 0.25);
        float duskBand = smoothstep(0.24, -0.04, abs(sunTerm)) * 0.42;
        vec3 col = mix(dayBlue * (0.30 + 0.70 * dayWeight), duskWarm, duskBand);
        gl_FragColor = vec4(col, rayleigh * uAtmosOpacity);
      }
    `,
  });
  return new THREE.Mesh(geom, mat);
}

function approxDegDist(lat1, lng1, lat2, lng2) {
  const dLat = lat1 - lat2;
  let dLng = Math.abs(lng1 - lng2);
  if (dLng > 180) dLng = 360 - dLng;
  return Math.hypot(dLat, dLng);
}

function normalizeLabelName(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/,.*$/, "")
    .toLowerCase()
    .trim();
}

function enforceSingleTileLevel(overlay) {
  if (!overlay) return;
  const target = overlay.level;
  let hasTarget = false;
  let fallbackLevel = -1;
  for (let i = 1; i < overlay.children.length; i++) {
    const lvl = overlay.children[i]?.userData?.tileLevel;
    if (lvl === target) {
      hasTarget = true;
      break;
    }
    if (typeof lvl === "number" && lvl <= target && lvl > fallbackLevel) {
      fallbackLevel = lvl;
    }
  }
  const showLevel = hasTarget ? target : fallbackLevel;
  for (let i = 1; i < overlay.children.length; i++) {
    const child = overlay.children[i];
    if (!child) continue;
    child.visible = child.userData?.tileLevel === showLevel;
    if (child.material) {
      child.material.depthWrite = false;
      child.material.transparent = true;
    }
  }
}

function createTransparentOverlay(radius, minLevel, maxLevel, factor, defaultOpacity = 1) {
  const overlay = new SlippyMap(radius, { minLevel, maxLevel });
  if (overlay.children[0]) {
    Object.defineProperty(overlay.children[0], "visible", {
      get: () => false,
      set: () => {},
    });
  }
  overlay.userData.overlayOpacity = defaultOpacity;
  const origAdd = overlay.add.bind(overlay);
  overlay.add = function (obj) {
    if (obj?.material) {
      const src = String(obj.material.map?.image?.src || "");
      const m = src.match(/\/(?:tile|GoogleMapsCompatible_Level\d+)\/(\d+)\//);
      obj.userData.tileLevel = m ? Number(m[1]) : overlay.level;
      obj.material.transparent = true;
      obj.material.opacity = overlay.userData.overlayOpacity ?? 1;
      obj.material.depthWrite = false;
      obj.material.alphaTest = 0.02;
      obj.material.polygonOffset = true;
      obj.material.polygonOffsetFactor = factor;
      obj.material.polygonOffsetUnits = factor;
      obj.material.needsUpdate = true;
    }
    const res = origAdd(obj);
    enforceSingleTileLevel(overlay);
    return res;
  };
  return overlay;
}

function setOverlayOpacity(overlay, opacity) {
  if (!overlay) return;
  overlay.userData.overlayOpacity = opacity;
  for (let i = 1; i < overlay.children.length; i++) {
    const m = overlay.children[i]?.material;
    if (m) m.opacity = opacity;
  }
}

function disposeObjectTree(obj) {
  if (!obj) return;
  obj.traverse?.((node) => {
    node.geometry?.dispose?.();
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        m.map?.dispose?.();
        m.normalMap?.dispose?.();
        m.specularMap?.dispose?.();
        m.emissiveMap?.dispose?.();
        m.dispose?.();
      }
    }
  });
}

function windColor(kmh) {
  const speed = Number(kmh) || 0;
  if (speed > 30) return ["rgba(245, 158, 11, 0.35)", "#f59e0b"];
  if (speed >= 15) return ["rgba(16, 185, 129, 0.35)", "#10b981"];
  return ["rgba(56, 189, 248, 0.32)", "#38bdf8"];
}

function fuelColor(fuel) {
  const f = String(fuel || "").toLowerCase();
  if (f.includes("solar")) return "#facc15";
  if (f.includes("nuclear")) return "#f43f5e";
  if (f.includes("hydro")) return "#38bdf8";
  if (f.includes("wind")) return "#34d399";
  if (f.includes("gas")) return "#fb923c";
  if (f.includes("coal")) return "#a1a1aa";
  return "#c084fc";
}

function aqiColor(aqi) {
  const v = Number(aqi) || 0;
  if (v > 100) return "#ef4444";
  if (v > 60) return "#f59e0b";
  if (v > 30) return "#eab308";
  return "#22c55e";
}

function metarColor(fltCat) {
  const c = String(fltCat || "VFR").toUpperCase();
  if (c === "LIFR") return "#c084fc";
  if (c === "IFR") return "#f43f5e";
  if (c === "MVFR") return "#38bdf8";
  return "#10b981";
}

export default function MapView({
  predictions = [],
  actual = null,
  onMapClick,
  selectedRank = null,
  globeSkin = "hybrid",
  showEarthLabels = true,
  qualityMode = "auto",
  effectiveLowPower = false,
  loading = false,
  earthquakes = [],
  satellites = [],
  flights = [],
  milFlights = [],
  metar = [],
  wildfires = [],
  disasters = [],
  news = [],
  outages = [],
  cables = [],
  landingPoints = [],
  hubs = [],
  capitals = [],
  cities = [],
  countries = [],
  onSelectCountry = null,
  maritime = [],
  cctv = [],
  weatherGrid = [],
  airQuality = [],
  spaceWeather = [],
  ixps = [],
  powerPlants = [],
  rainFrame = null,
  rainPlaying = true,
  gibsEnabled = false,
  gibsProduct = "MODIS_Terra_CorrectedReflectance_TrueColor",
  gibsDate = "latest",
  layerOpacities = {},
  onSelectCctv = null,
  heatmapPoints = [],
  showSolarTerminator = false,
  showConfidenceArcs = false,
  flyTarget = null,
  rulerMode = false,
  onToggleRuler = null,
  rulerPoints = [],
  highlightCountry = null,
  viewMode = "3d",
  onToggleViewMode = null,
  autoRotate: autoRotateProp,
  onToggleAutoRotate = null,
  initialPov = WORLD_POV,
  onPovSync = null,
  dockLeftOffset = 0,
  dockRightOffset = 0,
  activeLegendItems = [],
}) {
  const containerRef = useRef(null);
  const tooltipRef = useRef(null);
  const telemetryRef = useRef(null);
  const telemetryDmsRef = useRef(null);
  const telemetryDecRef = useRef(null);
  const telemetryAltRef = useRef(null);

  const globeRef = useRef(null);
  const tileEngineRef = useRef(null);
  const lastTileKeyRef = useRef("");
  const cloudsReadyRef = useRef(false);
  const flyTimersRef = useRef([]);
  const syncCameraFnRef = useRef(null);
  const ensureTileEngineRef = useRef(null);
  const gibsOverlayRef = useRef(null);
  const countryBordersRef = useRef(null);
  const stateBordersRef = useRef(null);
  const stateBordersRequestedRef = useRef(false);
  const rainMeshRef = useRef(null);
  const cloudMeshRef = useRef(null);
  const atmosMeshRef = useRef(null);
  const starfieldRef = useRef(null);
  const instancedRef = useRef(null);
  const instanceMetaRef = useRef([]);
  const errorCircleRef = useRef(null);

  const sunUniformRef = useRef({ value: new THREE.Vector3(0, 0, 1) });
  const lightsMixUniformRef = useRef({ value: 0.9 });
  const pbrTexRef = useRef({ normal: null, specular: null, lights: null, clouds: null });

  const skinRef = useRef(globeSkin);
  const lowPowerRef = useRef(effectiveLowPower);
  const qualityRef = useRef(qualityMode);
  const labelsEnabledRef = useRef(showEarthLabels);
  const gibsRef = useRef({ enabled: gibsEnabled, product: gibsProduct, date: gibsDate });
  const nePlacesRef = useRef([]);
  const povRef = useRef(initialPov || WORLD_POV);
  const lastLodPovRef = useRef({ lat: 999, lng: 999, altitude: 999 });
  const lastOverlayPovRef = useRef({ lat: 999, lng: 999, altitude: 999 });
  const idleUntilRef = useRef(0);
  const animPausedRef = useRef(false);

  const onMapClickRef = useRef(onMapClick);
  const onSelectCctvRef = useRef(onSelectCctv);
  const onSelectCountryRef = useRef(onSelectCountry);
  const onPovSyncRef = useRef(onPovSync);
  const [internalAutoRotate, setInternalAutoRotate] = useState(false);
  const autoRotate =
    typeof autoRotateProp === "boolean" ? autoRotateProp : internalAutoRotate;
  const setAutoRotateVal = (next) => {
    if (onToggleAutoRotate) {
      if (typeof next === "boolean") {
        if (next !== autoRotate) onToggleAutoRotate();
      } else {
        onToggleAutoRotate();
      }
    } else {
      setInternalAutoRotate(next);
    }
  };
  const autoRotateRef = useRef(false);

  const bumpActivity = (durationMs = 2000) => {
    idleUntilRef.current = Math.max(idleUntilRef.current, performance.now() + durationMs);
    const globe = globeRef.current;
    if (globe && animPausedRef.current && !document.hidden) {
      animPausedRef.current = false;
      globe.resumeAnimation();
    }
  };

  useEffect(() => {
    skinRef.current = globeSkin;
  }, [globeSkin]);

  useEffect(() => {
    lowPowerRef.current = effectiveLowPower;
    qualityRef.current = qualityMode;
  }, [effectiveLowPower, qualityMode]);

  useEffect(() => {
    labelsEnabledRef.current = showEarthLabels;
  }, [showEarthLabels]);

  useEffect(() => {
    gibsRef.current = { enabled: gibsEnabled, product: gibsProduct, date: gibsDate };
  }, [gibsEnabled, gibsProduct, gibsDate]);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onSelectCctvRef.current = onSelectCctv;
  }, [onSelectCctv]);

  useEffect(() => {
    onSelectCountryRef.current = onSelectCountry;
  }, [onSelectCountry]);

  useEffect(() => {
    onPovSyncRef.current = onPovSync;
  }, [onPovSync]);

  useEffect(() => {
    autoRotateRef.current = autoRotate && predictions.length === 0;
    const globe = globeRef.current;
    if (globe) {
      globe.controls().autoRotate = autoRotateRef.current;
      bumpActivity(1200);
    }
  }, [autoRotate, predictions.length]);

  const syncLodLabels = (pov, force = false) => {
    const globe = globeRef.current;
    if (!globe) return;
    const skin = skinRef.current;

    if (
      !labelsEnabledRef.current ||
      skin === "hybrid" ||
      skin === "satellite" ||
      skin === "streets"
    ) {
      globe.customLayerData([]);
      lastLodPovRef.current = { lat: 999, lng: 999, altitude: 999 };
      return;
    }

    const alt = pov?.altitude ?? 2.15;
    const centerLat = pov?.lat ?? 20;
    const centerLng = pov?.lng ?? 20;

    const prev = lastLodPovRef.current;
    const relZoom = Math.abs(alt - prev.altitude) / Math.max(0.05, prev.altitude);
    if (
      !force &&
      relZoom < 0.14 &&
      approxDegDist(centerLat, centerLng, prev.lat, prev.lng) < Math.max(1.2, alt * 4)
    ) {
      return;
    }
    lastLodPovRef.current = { lat: centerLat, lng: centerLng, altitude: alt };

    const maxLabels = lowPowerRef.current ? 22 : 44;
    const minSepDeg = Math.max(0.65, alt * 4.2);
    const list = [];
    const seenNames = new Set();

    const canPlace = (lat, lng, name) => {
      const key = normalizeLabelName(name);
      if (!key || seenNames.has(key)) return false;
      for (const existing of list) {
        if (existing.kind === "ocean") continue;
        if (approxDegDist(lat, lng, existing.lat, existing.lng) < minSepDeg) return false;
      }
      seenNames.add(key);
      return true;
    };

    if (alt >= 0.75) {
      for (const oc of OCEAN_LABELS) list.push(oc);
    }

    for (const c of CORE_LABELS) {
      if (list.length >= maxLabels) break;
      if (alt > 1.75 && c.tier > 1) continue;
      if (alt <= 1.2 && approxDegDist(c.lat, c.lng, centerLat, centerLng) > 65) continue;
      if (canPlace(c.lat, c.lng, c.text)) list.push({ ...c, kind: "city" });
    }

    if (!lowPowerRef.current && alt < 1.25 && nePlacesRef.current.length > 0) {
      const minPop = alt < 0.35 ? 120000 : alt < 0.75 ? 550000 : 1400000;
      const maxDeg = alt < 0.35 ? 26 : alt < 0.75 ? 45 : 70;
      for (const p of nePlacesRef.current) {
        if (list.length >= maxLabels) break;
        if (!p.is_capital && p.population < minPop) continue;
        if (approxDegDist(p.lat, p.lon, centerLat, centerLng) > maxDeg) continue;
        if (canPlace(p.lat, p.lon, p.name)) {
          list.push({
            text: p.name,
            lat: p.lat,
            lng: p.lon,
            size: p.is_capital ? 0.48 : 0.4,
            color: p.is_capital ? "#fde68a" : "#e2e8f0",
            is_capital: p.is_capital,
            kind: "city",
          });
        }
      }
    }

    globe.customLayerData(list);
  };

  useEffect(() => {
    if (!containerRef.current || globeRef.current) return;

    const width = containerRef.current.clientWidth || window.innerWidth;
    const height = containerRef.current.clientHeight || window.innerHeight;
    const isLow = lowPowerRef.current;
    const qMode = qualityRef.current;
    const dprCap = qMode === "performance" ? 1.0 : qMode === "high" ? 1.5 : isLow ? 1.1 : 1.35;

    const { latDeg, lonDeg } = getSubsolarLatLon(new Date());
    sunUniformRef.current.value.copy(latLonToUnitVec(latDeg, lonDeg));

    const initialTileFn = buildGoogleTileUrlFn(
      skinRef.current,
      labelsEnabledRef.current,
      qMode === "high"
    );
    lastTileKeyRef.current = initialTileFn
      ? `${skinRef.current}:${labelsEnabledRef.current ? 1 : 0}:${qMode === "high" ? 2 : 1}`
      : "";

    const globe = Globe({
      animateIn: false,
      rendererConfig: {
        antialias: qMode === "high",
        powerPreference: isLow ? "default" : "high-performance",
        preserveDrawingBuffer: false,
      },
    })(containerRef.current)
      .width(width)
      .height(height)
      .backgroundColor("rgba(0, 0, 0, 0)")
      .globeCurvatureResolution(qMode === "performance" ? 8 : qMode === "high" ? 4 : 5)
      .globeImageUrl(EARTH_ALBEDO_URL)
      .globeTileEngineUrl(initialTileFn)
      .globeTileEngineMaxLevel(qMode === "performance" ? 16 : qMode === "high" ? 20 : 19)
      .onGlobeReady(() => {
        const te = ensureTileEngineRef.current?.();
        syncCameraFnRef.current?.(povRef.current?.altitude);
        globeRef.current?.camera()?.updateMatrixWorld?.(true);
        if (te) {
          te.updatePov?.(globeRef.current?.camera?.());
        }
        bumpActivity(2500);
      })
      .showAtmosphere(false)
      .showGraticules(false)
      .lights([
        new THREE.AmbientLight(0xf8fafc, 2.45),
        new THREE.DirectionalLight(0xffffff, 1.05),
      ])
      .customLayerData([])
      .customThreeObject((d) => createEarthLabelSprite(d))
      .customThreeObjectUpdate((obj, d) => {
        Object.assign(
          obj.position,
          globe.getCoords(d.lat, d.lng, d.kind === "ocean" ? 0.012 : 0.025)
        );
      })
      .pointsData([])
      .arcStartLat("startLat")
      .arcStartLng("startLng")
      .arcEndLat("endLat")
      .arcEndLng("endLng")
      .arcColor("color")
      .arcAltitude((d) => d.altitude ?? 0.16)
      .arcStroke((d) => d.stroke ?? 0.6)
      .arcDashLength(1)
      .arcDashGap(0)
      .arcDashAnimateTime(0)
      .pathPoints("coords")
      .pathPointLat((pt) => pt[0])
      .pathPointLng((pt) => pt[1])
      .pathColor((d) => d.color || "rgba(56, 189, 248, 0.7)")
      .pathStroke(1.2)
      .pathDashLength(1)
      .pathDashGap(0)
      .pathDashAnimateTime(0)
      .pathLabel((d) => d.name)
      .pathTransitionDuration(0)
      .polygonsData([])
      .ringsData([])
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          const pin = document.createElement("div");
          pin.className = "actual-pin";
          pin.title = "Actual Location";
          el.appendChild(pin);
        } else if (d.type === "cctv") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.style.cssText =
            "padding:1px 5px;border-radius:4px;background:#052e16;border:1px solid #10b981;color:#6ee7b7;font-family:ui-monospace,monospace;font-size:8px;font-weight:700;white-space:nowrap;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,0.6);";
          btn.title = String(d.label || "Camera");
          btn.textContent = "CAM";
          el.appendChild(btn);
          el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onSelectCctvRef.current?.(d.cam);
          });
        } else if (d.rank === 1) {
          const pin = document.createElement("div");
          pin.className = "pulse-pin";
          pin.title = `#1 Prediction (${d.pct}%)`;
          const ring = document.createElement("div");
          ring.className = "ring";
          const core = document.createElement("div");
          core.className = "core";
          pin.appendChild(ring);
          pin.appendChild(core);
          el.appendChild(pin);
        } else {
          const pin = document.createElement("div");
          pin.className = "rank-pin";
          pin.title = `#${d.rank} Prediction (${d.pct}%)`;
          pin.textContent = String(d.rank);
          el.appendChild(pin);
        }
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        return el;
      });

    const renderer = globe.renderer();
    const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() || 1;
    if (renderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    }

    const scene = globe.scene();
    const radius = globe.getGlobeRadius();
    const texLoader = new THREE.TextureLoader();

    // Lazy helper to attach SlippyMap tuning & async-tile wakeup as soon as ThreeGlobe mounts
    const ensureTileEngine = () => {
      if (tileEngineRef.current) return tileEngineRef.current;
      const g = globeRef.current || globe;
      const gScene = g?.scene?.();
      if (!gScene) return null;
      let found = null;
      gScene.traverse((obj) => {
        if (!found && Array.isArray(obj?.thresholds) && typeof obj?.clearTiles === "function") {
          found = obj;
        }
      });
      if (!found) return null;
      tileEngineRef.current = found;
      found.thresholds = Array.from({ length: 30 }, (_, idx) => 14 / Math.pow(2, idx));
      if (!found.userData._geoPatched) {
        found.userData._geoPatched = true;
        const origTileAdd = found.add.bind(found);
        found.add = function (obj) {
          if (obj?.material) {
            const src = String(obj.material.map?.image?.src || "");
            const zMatch = src.match(/[?&]z=(\d+)/) || src.match(/\/(\d+)\//);
            const tileZ = zMatch ? Number(zMatch[1]) : found.level;
            obj.renderOrder = tileZ;
            if (obj.material.map) {
              obj.material.map.anisotropy = Math.min(
                maxAniso,
                qualityRef.current === "performance" ? 1 : qualityRef.current === "high" ? 8 : 4
              );
              obj.material.map.needsUpdate = true;
            }
            obj.material.depthWrite = true;
          }
          const res = origTileAdd(obj);
          bumpActivity(900);
          return res;
        };
      }
      return found;
    };
    ensureTileEngineRef.current = ensureTileEngine;
    ensureTileEngine();

    // Inject photorealistic night-side city lights along real UTC solar terminator into globeMaterial
    const placeholderBlack = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    placeholderBlack.needsUpdate = true;
    pbrTexRef.current.lights = placeholderBlack;

    const gMat = globe.globeMaterial();
    if (gMat) {
      gMat.specular = new THREE.Color(0x4b749f);
      gMat.shininess = 22;
      gMat.customProgramCacheKey = () => "geodetector-pbr-terminator-v1";
      gMat.onBeforeCompile = (shader) => {
        shader.uniforms.uNightLightsTex = { value: pbrTexRef.current.lights };
        shader.uniforms.uSunDir = sunUniformRef.current;
        shader.uniforms.uLightsMix = lightsMixUniformRef.current;
        gMat.userData.shader = shader;

        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec2 vEarthUv;\nvarying vec3 vEarthWorldPos;"
          )
          .replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvEarthUv = uv;\nvEarthWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;"
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec2 vEarthUv;\nvarying vec3 vEarthWorldPos;\nuniform sampler2D uNightLightsTex;\nuniform vec3 uSunDir;\nuniform float uLightsMix;"
          )
          .replace(
            "#include <emissivemap_fragment>",
            "#include <emissivemap_fragment>\nfloat sunDot = dot(normalize(vEarthWorldPos), normalize(uSunDir));\nfloat nightMask = smoothstep(0.18, -0.20, sunDot);\nvec3 cityGlow = texture2D(uNightLightsTex, vEarthUv).rgb;\ntotalEmissiveRadiance += cityGlow * nightMask * uLightsMix * vec3(1.15, 0.90, 0.54);"
          );
      };
      gMat.needsUpdate = true;

      texLoader.load(EARTH_LIGHTS_URL, (tex) => {
        if (!globeRef.current) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        placeholderBlack.dispose();
        pbrTexRef.current.lights = tex;
        if (gMat.userData?.shader?.uniforms?.uNightLightsTex) {
          gMat.userData.shader.uniforms.uNightLightsTex.value = tex;
        }
        bumpActivity(400);
      });

      if (qMode !== "performance") {
        texLoader.load(EARTH_NORMAL_URL, (tex) => {
          if (!globeRef.current) {
            tex.dispose();
            return;
          }
          pbrTexRef.current.normal = tex;
          gMat.normalMap = tex;
          gMat.normalScale = new THREE.Vector2(0.55, 0.55);
          gMat.needsUpdate = true;
          bumpActivity(400);
        });
        texLoader.load(EARTH_SPECULAR_URL, (tex) => {
          if (!globeRef.current) {
            tex.dispose();
            return;
          }
          pbrTexRef.current.specular = tex;
          gMat.specularMap = tex;
          gMat.needsUpdate = true;
          bumpActivity(400);
        });
      }
    }

    // 1. Batched Procedural Starfield (1 single draw call)
    const stars = createStarfield(radius, qMode === "performance" ? 1300 : 2400);
    scene.add(stars);
    starfieldRef.current = stars;

    // 2. Physically inspired thin Rayleigh scattering atmospheric rim
    const atmos = createRayleighAtmosphere(radius, sunUniformRef.current);
    scene.add(atmos);
    atmosMeshRef.current = atmos;

    // 3. Thin animated translucent cloud sphere (Auto / High quality only)
    const cloudMat = new THREE.MeshLambertMaterial({
      transparent: true,
      opacity: qMode === "performance" ? 0 : 0.28,
      depthWrite: false,
    });
    const cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.0055, 48, 24),
      cloudMat
    );
    cloudMesh.visible = false;
    scene.add(cloudMesh);
    cloudMeshRef.current = cloudMesh;

    if (qMode !== "performance") {
      texLoader.load(EARTH_CLOUDS_URL, (tex) => {
        if (!globeRef.current) {
          tex.dispose();
          return;
        }
        pbrTexRef.current.clouds = tex;
        cloudsReadyRef.current = true;
        cloudMat.map = tex;
        cloudMat.alphaMap = tex;
        cloudMat.needsUpdate = true;
        cloudMesh.visible =
          qualityRef.current !== "performance" &&
          skinRef.current !== "streets" &&
          skinRef.current !== "satellite" &&
          (povRef.current?.altitude ?? 2) > 0.38;
        bumpActivity(500);
      });
    }

    // 4. Batched GPU InstancedMesh for OSINT markers (1 draw call for all points)
    const instGeom = new THREE.CylinderGeometry(0.45, 0.45, 1, 8);
    instGeom.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    instGeom.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -0.5));
    const instMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
    });
    const instMesh = new THREE.InstancedMesh(instGeom, instMat, MAX_INSTANCES);
    instMesh.count = 0;
    instMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    instMesh.frustumCulled = false;
    scene.add(instMesh);
    instancedRef.current = instMesh;

    // 5. Progressive Overlays (NASA GIBS daily Earth obs)
    const gibsOverlay = createTransparentOverlay(radius * 1.0028, 0, 9, -3, 0.85);
    gibsOverlay.visible = Boolean(gibsRef.current.enabled);
    if (gibsRef.current.enabled) {
      gibsOverlay.tileUrl = buildGibsTileUrl(gibsRef.current.product, gibsRef.current.date);
    }
    scene.add(gibsOverlay);
    gibsOverlayRef.current = gibsOverlay;

    // 6. RainViewer Universal Blue (scheme 2) sphere
    const rainMesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.007, 36, 24),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    rainMesh.rotation.y = -Math.PI / 2;
    rainMesh.visible = false;
    scene.add(rainMesh);
    rainMeshRef.current = rainMesh;

    // Vector borders (simplified off-thread via geoWorker)
    const deferTimer = setTimeout(() => {
      fetchAllCountryBorders()
        .then(async (features) => {
          if (!globeRef.current || !features.length) return;
          let simplified = features;
          try {
            simplified = await runGeoTask("SIMPLIFY_BORDERS", { features, toleranceDeg: 0.16 });
          } catch {
            // Fallback to raw polygons
          }
          if (!globeRef.current) return;
          const mesh = buildBordersMesh(simplified, radius * 1.002, "#cbd5e1", 0.34, 4);
          if (mesh) {
            const needVector =
              labelsEnabledRef.current &&
              (skinRef.current === "day" || skinRef.current === "night");
            mesh.visible = needVector;
            scene.add(mesh);
            countryBordersRef.current = mesh;
            bumpActivity(300);
          }
        })
        .catch(() => {});

      if (!isLow) {
        fetchNaturalEarthPlaces()
          .then((places) => {
            nePlacesRef.current = places;
            syncLodLabels(povRef.current, true);
          })
          .catch(() => {});
      }
    }, 300);

    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.14;
    controls.zoomSpeed = 0.85;
    controls.rotateSpeed = 0.65;
    controls.minDistance = radius * 1.00006;
    controls.maxDistance = 480;
    controls.autoRotate = Boolean(autoRotateRef.current);
    controls.autoRotateSpeed = 0.32;

    const syncCameraAndControlsForAlt = (altVal) => {
      const alt = Math.max(0.00005, altVal ?? 2.15);
      const cam = globeRef.current?.camera?.();
      if (cam) {
        const nextNear = alt < 0.08 ? Math.max(0.0008, Math.min(0.35, alt * 6)) : 0.35;
        const nextFar = alt < 0.08 ? 420 : 2500;
        if (cam.near > nextNear * 1.05 || cam.near < nextNear * 0.8 || cam.far !== nextFar) {
          cam.near = nextNear;
          cam.far = nextFar;
          cam.updateProjectionMatrix();
        }
      }
      if (controls) {
        controls.minDistance = radius * 1.00006;
        controls.rotateSpeed = Math.max(0.04, Math.min(0.75, 0.02 + alt * 1.35));
        controls.zoomSpeed = Math.max(0.38, Math.min(0.95, 0.45 + alt * 0.28));
      }
    };
    syncCameraFnRef.current = syncCameraAndControlsForAlt;

    let lodTimer = null;
    const handlePovChange = () => {
      if (!globeRef.current) return;
      bumpActivity(1500);
      const pov = globeRef.current.pointOfView();
      povRef.current = pov;
      onPovSyncRef.current?.(pov);
      syncCameraAndControlsForAlt(pov.altitude);

      // Fade cloud sphere cleanly on city zoom so Google satellite imagery stays crisp
      if (cloudMeshRef.current && qualityRef.current !== "performance") {
        const showClouds =
          cloudsReadyRef.current &&
          skinRef.current !== "streets" &&
          skinRef.current !== "satellite" &&
          pov.altitude > 0.38;
        cloudMeshRef.current.visible = showClouds;
        if (showClouds) {
          const factor = Math.min(1, Math.max(0, (pov.altitude - 0.38) / 0.52));
          cloudMeshRef.current.material.opacity = 0.26 * factor;
        }
      }

      const prevO = lastOverlayPovRef.current;
      const relAltChange =
        Math.abs(pov.altitude - prevO.altitude) / Math.max(0.0001, prevO.altitude);
      const panThreshold = Math.max(0.0002, pov.altitude * 0.35);
      const movedEnough =
        relAltChange > 0.08 ||
        approxDegDist(pov.lat, pov.lng, prevO.lat, prevO.lng) > panThreshold;

      if (movedEnough) {
        lastOverlayPovRef.current = { ...pov };

        const te = ensureTileEngine();
        if (te && te.tileUrl) {
          te.updatePov(globeRef.current.camera());
        }

        if (gibsOverlayRef.current && gibsRef.current.enabled) {
          gibsOverlayRef.current.visible = true;
          gibsOverlayRef.current.updatePov(globeRef.current.camera());
          enforceSingleTileLevel(gibsOverlayRef.current);
        }

        const needVectorState =
          !lowPowerRef.current &&
          labelsEnabledRef.current &&
          (skinRef.current === "day" || skinRef.current === "night") &&
          pov.altitude < 1.15;
        if (needVectorState && !stateBordersRef.current && !stateBordersRequestedRef.current) {
          stateBordersRequestedRef.current = true;
          fetchStateBorderLines()
            .then((features) => {
              if (!globeRef.current || !features.length) return;
              const mesh = buildBordersMesh(features, radius * 1.0022, "#cbd5e1", 0.18, 4);
              if (mesh) {
                mesh.visible =
                  labelsEnabledRef.current &&
                  (skinRef.current === "day" || skinRef.current === "night") &&
                  (povRef.current?.altitude ?? 2) < 1.25;
                scene.add(mesh);
                stateBordersRef.current = mesh;
              }
            })
            .catch(() => {});
        }
        if (stateBordersRef.current) {
          stateBordersRef.current.visible =
            labelsEnabledRef.current &&
            (skinRef.current === "day" || skinRef.current === "night") &&
            pov.altitude < 1.25;
        }
      }

      if (!lodTimer) {
        lodTimer = setTimeout(() => {
          lodTimer = null;
          syncLodLabels(povRef.current);
        }, 200);
      }
    };

    globe.onZoom(handlePovChange);
    controls.addEventListener("change", handlePovChange);

    // Raycasted hover tooltip & click handler for batched InstancedMesh + globe coordinates
    const domEl = containerRef.current;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const isFinePointer = window.matchMedia?.("(pointer: fine)").matches;
    let moveRaf = null;
    let downPt = null;

    const handlePointerDown = (ev) => {
      downPt = { x: ev.clientX, y: ev.clientY };
      bumpActivity(2000);
    };

    const handlePointerUp = (ev) => {
      if (!globeRef.current || !downPt) return;
      const distMoved = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y);
      downPt = null;
      if (distMoved > 6) return; // Dragging camera, not clicking

      const rect = domEl.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      ndc.x = (x / rect.width) * 2 - 1;
      ndc.y = -(y / rect.height) * 2 + 1;

      if (instancedRef.current && instancedRef.current.count > 0) {
        raycaster.setFromCamera(ndc, globeRef.current.camera());
        const hits = raycaster.intersectObject(instancedRef.current, false);
        if (hits.length > 0 && hits[0].instanceId != null) {
          const meta = instanceMetaRef.current[hits[0].instanceId];
          if (meta?.countryIso2) {
            onSelectCountryRef.current?.(meta.countryIso2);
            return;
          }
          if (meta?.cam) {
            onSelectCctvRef.current?.(meta.cam);
            return;
          }
        }
      }

      const coords = globeRef.current.toGlobeCoords(x, y);
      if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
        onMapClickRef.current?.(coords.lat, coords.lng);
      }
    };

    const handleMouseMove = (ev) => {
      bumpActivity(1200);
      if (!isFinePointer || moveRaf) return;
      const rect = domEl.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = null;
        if (!globeRef.current) return;

        // Bottom-right cursor telemetry
        if (telemetryRef.current) {
          const coords = globeRef.current.toGlobeCoords(x, y);
          const pov = globeRef.current.pointOfView();
          if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
            const eyeKm = (pov?.altitude ?? 2.15) * 6371;
            const eyeStr =
              eyeKm < 1
                ? `${Math.round(eyeKm * 1000)} m`
                : eyeKm < 20
                ? `${eyeKm.toFixed(1)} km`
                : `${Math.round(eyeKm).toLocaleString()} km`;
            telemetryDmsRef.current.textContent = formatDms(coords.lat, coords.lng);
            telemetryDecRef.current.textContent = `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
            telemetryAltRef.current.textContent = `3D · Eye ${eyeStr}`;
            telemetryRef.current.style.opacity = "1";
          } else {
            telemetryRef.current.style.opacity = "0";
          }
        }

        // InstancedMesh hover tooltip (XSS-safe textContent)
        if (tooltipRef.current && instancedRef.current && instancedRef.current.count > 0) {
          ndc.x = (x / rect.width) * 2 - 1;
          ndc.y = -(y / rect.height) * 2 + 1;
          raycaster.setFromCamera(ndc, globeRef.current.camera());
          const hits = raycaster.intersectObject(instancedRef.current, false);
          if (hits.length > 0 && hits[0].instanceId != null) {
            const meta = instanceMetaRef.current[hits[0].instanceId];
            if (meta?.label) {
              tooltipRef.current.textContent = meta.label;
              tooltipRef.current.style.transform = `translate3d(${Math.min(
                rect.width - 220,
                x + 14
              )}px, ${Math.max(12, y - 28)}px, 0)`;
              tooltipRef.current.style.opacity = "1";
              return;
            }
          }
          tooltipRef.current.style.opacity = "0";
        }
      });
    };

    domEl.addEventListener("pointerdown", handlePointerDown, { passive: true });
    domEl.addEventListener("pointerup", handlePointerUp, { passive: true });
    if (isFinePointer) {
      domEl.addEventListener("mousemove", handleMouseMove, { passive: true });
    }

    // Update UTC sun vector & slow ambient cloud drift, plus smart idle pause to save GPU/battery
    const sunTimer = setInterval(() => {
      const { latDeg: sLat, lonDeg: sLon } = getSubsolarLatLon(new Date());
      sunUniformRef.current.value.copy(latLonToUnitVec(sLat, sLon));
      bumpActivity(500);
    }, 30000);

    let lastTickPov = { lat: 999, lng: 999, altitude: 999 };
    const idleCheckTimer = setInterval(() => {
      if (!globeRef.current || document.hidden) return;
      if (!animPausedRef.current) {
        const curPov = globeRef.current.pointOfView();
        const relA = Math.abs((curPov.altitude ?? 2) - lastTickPov.altitude) / Math.max(0.0001, curPov.altitude ?? 2);
        if (relA > 0.08 || approxDegDist(curPov.lat, curPov.lng, lastTickPov.lat, lastTickPov.lng) > Math.max(0.0002, (curPov.altitude ?? 2) * 0.3)) {
          lastTickPov = { ...curPov };
          povRef.current = curPov;
          onPovSyncRef.current?.(curPov);
          syncCameraAndControlsForAlt(curPov.altitude);
          const te = ensureTileEngine();
          if (te && te.tileUrl) {
            globeRef.current.camera()?.updateMatrixWorld?.(true);
            te.updatePov(globeRef.current.camera());
          }
        }
      }
      if (cloudMeshRef.current && cloudMeshRef.current.visible && qualityRef.current !== "performance") {
        cloudMeshRef.current.rotation.y += 0.0007;
      }
      const hasAnimation =
        autoRotateRef.current ||
        (cloudMeshRef.current && cloudMeshRef.current.visible && qualityRef.current === "high");
      if (!hasAnimation && performance.now() > idleUntilRef.current) {
        if (!animPausedRef.current) {
          animPausedRef.current = true;
          globeRef.current.pauseAnimation();
        }
      } else if (hasAnimation && animPausedRef.current) {
        animPausedRef.current = false;
        globeRef.current.resumeAnimation();
      }
    }, 400);

    const handleVisibility = () => {
      if (!globeRef.current) return;
      if (document.hidden) {
        animPausedRef.current = true;
        globeRef.current.pauseAnimation();
      } else {
        animPausedRef.current = false;
        bumpActivity(1200);
        globeRef.current.resumeAnimation();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    globe.pointOfView(initialPov || WORLD_POV, 0);
    globeRef.current = globe;
    syncCameraAndControlsForAlt((initialPov || WORLD_POV).altitude);
    controls.update();
    globe.camera()?.updateMatrixWorld?.(true);
    ensureTileEngine()?.updatePov?.(globe.camera());
    syncLodLabels(initialPov || WORLD_POV, true);
    bumpActivity(6000);
    const mountRafId = requestAnimationFrame(() => {
      if (!globeRef.current) return;
      controls.update();
      globeRef.current.camera()?.updateMatrixWorld?.(true);
      const te = ensureTileEngine();
      if (te) {
        te.updatePov?.(globeRef.current.camera());
      }
      bumpActivity(5000);
    });

    const handleResize = () => {
      if (!containerRef.current || !globeRef.current) return;
      bumpActivity(1000);
      globeRef.current
        .width(containerRef.current.clientWidth || window.innerWidth)
        .height(containerRef.current.clientHeight || window.innerHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(mountRafId);
      flyTimersRef.current.forEach((t) => clearTimeout(t));
      flyTimersRef.current = [];
      clearTimeout(deferTimer);
      clearInterval(sunTimer);
      clearInterval(idleCheckTimer);
      if (lodTimer) clearTimeout(lodTimer);
      if (moveRaf) cancelAnimationFrame(moveRaf);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibility);
      domEl.removeEventListener("pointerdown", handlePointerDown);
      domEl.removeEventListener("pointerup", handlePointerUp);
      if (isFinePointer) domEl.removeEventListener("mousemove", handleMouseMove);
      controls.removeEventListener("change", handlePovChange);

      try {
        globe.globeTileEngineClearCache?.();
        gibsOverlayRef.current?.clearTiles?.();
        disposeObjectTree(instancedRef.current);
        disposeObjectTree(starfieldRef.current);
        disposeObjectTree(atmosMeshRef.current);
        disposeObjectTree(cloudMeshRef.current);
        disposeObjectTree(rainMeshRef.current);
        disposeObjectTree(errorCircleRef.current);
        disposeObjectTree(countryBordersRef.current);
        disposeObjectTree(stateBordersRef.current);
        pbrTexRef.current.normal?.dispose?.();
        pbrTexRef.current.specular?.dispose?.();
        pbrTexRef.current.lights?.dispose?.();
        pbrTexRef.current.clouds?.dispose?.();
        for (const entry of _labelTexCache.values()) {
          entry?.texture?.dispose?.();
        }
        _labelTexCache.clear();
        for (const tex of _rainTextureCache.values()) {
          tex?.dispose?.();
        }
        _rainTextureCache.clear();
        controls.dispose?.();
        renderer?.dispose?.();
        globe._destructor?.();
      } catch {
        // Ignore cleanup noise
      }

      rainMeshRef.current = null;
      cloudMeshRef.current = null;
      atmosMeshRef.current = null;
      starfieldRef.current = null;
      instancedRef.current = null;
      errorCircleRef.current = null;
      tileEngineRef.current = null;
      gibsOverlayRef.current = null;
      countryBordersRef.current = null;
      stateBordersRef.current = null;
      globeRef.current = null;
      if (containerRef.current) containerRef.current.replaceChildren();
    };
  }, []);

  // React to Quality Mode changes without re-mounting renderer
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    bumpActivity(1200);
    const renderer = globe.renderer();
    const dprCap =
      qualityMode === "performance"
        ? 1.0
        : qualityMode === "high"
        ? 1.5
        : effectiveLowPower
        ? 1.1
        : 1.35;
    if (renderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    }
    globe.globeCurvatureResolution(qualityMode === "performance" ? 8 : qualityMode === "high" ? 4 : 5);
    globe.globeTileEngineMaxLevel(qualityMode === "performance" ? 16 : qualityMode === "high" ? 20 : 19);
    if (cloudMeshRef.current) {
      cloudMeshRef.current.visible =
        cloudsReadyRef.current &&
        qualityMode !== "performance" &&
        globeSkin !== "streets" &&
        globeSkin !== "satellite" &&
        (povRef.current?.altitude ?? 2) > 0.38;
    }
    if (qualityMode === "performance") {
      setAutoRotateVal(false);
    }
  }, [qualityMode, effectiveLowPower, globeSkin]);

  // Sync labels, borders, Google Earth tiles, skin & NASA GIBS WMTS
  useEffect(() => {
    const globe = globeRef.current;
    const gibsOverlay = gibsOverlayRef.current;
    if (!globe) return;
    bumpActivity(1400);

    const useVectorBorders =
      showEarthLabels && (globeSkin === "day" || globeSkin === "night");
    if (countryBordersRef.current) {
      countryBordersRef.current.visible = useVectorBorders;
      countryBordersRef.current.material.color.set(
        globeSkin === "night" ? "#38bdf8" : "#cbd5e1"
      );
      countryBordersRef.current.material.opacity = globeSkin === "night" ? 0.28 : 0.34;
    }
    if (stateBordersRef.current) {
      stateBordersRef.current.visible =
        useVectorBorders && (povRef.current?.altitude ?? 2) < 1.25;
    }

    const maxTileLvl =
      qualityMode === "performance" ? 16 : qualityMode === "high" ? 20 : 19;
    const hiDpi = qualityMode === "high";
    const googleTileFn = buildGoogleTileUrlFn(globeSkin, showEarthLabels, hiDpi);
    const nextTileKey = googleTileFn
      ? `${globeSkin}:${showEarthLabels ? 1 : 0}:${hiDpi ? 2 : 1}`
      : "";

    const tileEngineChanged = nextTileKey !== lastTileKeyRef.current;
    if (tileEngineChanged) {
      lastTileKeyRef.current = nextTileKey;
      globe.globeTileEngineClearCache?.();
    }

    if (globeSkin === "night") {
      lightsMixUniformRef.current.value = 1.35;
      if (tileEngineChanged) globe.globeTileEngineUrl(null);
      globe
        .globeImageUrl(EARTH_NIGHT_URL)
        .showGraticules(true);
    } else if (globeSkin === "day") {
      // Photorealistic 2K PBR Relief Globe + Ocean Specular + Real UTC Terminator Night Lights
      lightsMixUniformRef.current.value = 1.1;
      if (tileEngineChanged) globe.globeTileEngineUrl(null);
      globe
        .globeImageUrl(EARTH_ALBEDO_URL)
        .showGraticules(false);
    } else {
      // Google Earth Hybrid (lyrs=y / lyrs=s), Pure Google Satellite (lyrs=s), or Google Maps Streets (lyrs=m)
      lightsMixUniformRef.current.value = 0.7;
      globe
        .globeImageUrl(EARTH_ALBEDO_URL)
        .globeTileEngineMaxLevel(maxTileLvl)
        .showGraticules(false);
      if (tileEngineChanged) {
        globe.globeTileEngineUrl(googleTileFn);
      }
      ensureTileEngineRef.current?.()?.updatePov?.(globe.camera());
    }

    if (gibsOverlay) {
      gibsOverlay.visible = Boolean(gibsEnabled);
      setOverlayOpacity(gibsOverlay, layerOpacities.nasa_gibs ?? 0.85);
      if (gibsEnabled) {
        const nextUrl = buildGibsTileUrl(gibsProduct, gibsDate);
        if (gibsOverlay.tileUrl?.toString() !== nextUrl.toString()) {
          gibsOverlay.clearTiles?.();
          gibsOverlay.tileUrl = nextUrl;
        }
        gibsOverlay.updatePov(globe.camera());
        enforceSingleTileLevel(gibsOverlay);
      }
    }

    syncLodLabels(povRef.current, true);
  }, [
    globeSkin,
    showEarthLabels,
    qualityMode,
    gibsEnabled,
    gibsProduct,
    gibsDate,
    layerOpacities.nasa_gibs,
  ]);

  // Sync RainViewer sphere
  useEffect(() => {
    const mesh = rainMeshRef.current;
    if (!mesh) return;
    if (!rainFrame?.path) {
      mesh.visible = false;
      return;
    }
    let cancelled = false;
    buildRainTexture(rainFrame)
      .then((tex) => {
        if (cancelled || !rainMeshRef.current || !tex) return;
        rainMeshRef.current.material.map = tex;
        rainMeshRef.current.material.opacity = layerOpacities.rainRadar ?? 0.72;
        rainMeshRef.current.material.needsUpdate = true;
        rainMeshRef.current.visible = true;
        bumpActivity(rainPlaying ? 2500 : 600);
      })
      .catch(() => {
        if (!cancelled && rainMeshRef.current) rainMeshRef.current.visible = false;
      });
    return () => {
      cancelled = true;
    };
  }, [rainFrame, layerOpacities.rainRadar, rainPlaying]);

  // Solar Terminator Polygon + Highlighted Country Border
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    bumpActivity(800);
    const syncPolygons = () => {
      const polys = [];
      if (showSolarTerminator) polys.push(buildNightPolygon(new Date()));
      if (highlightCountry) polys.push(highlightCountry);
      globeRef.current?.polygonsData(polys);
    };
    globe
      .polygonCapColor((feat) =>
        feat?.properties?.name === "Night Side"
          ? "rgba(2, 6, 23, 0.45)"
          : "rgba(56, 189, 248, 0.08)"
      )
      .polygonStrokeColor((feat) =>
        feat?.properties?.name === "Night Side" ? "rgba(56, 189, 248, 0.35)" : "#38bdf8"
      )
      .polygonAltitude((feat) => (feat?.properties?.name === "Night Side" ? 0.003 : 0.008));
    syncPolygons();
    if (!showSolarTerminator) return;
    const id = setInterval(syncPolygons, 60000);
    return () => clearInterval(id);
  }, [showSolarTerminator, highlightCountry]);

  // Submarine cables
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    bumpActivity(600);
    const alpha = layerOpacities.cables ?? 0.75;
    globe.pathColor((d) => {
      const base = d.color || "#38bdf8";
      if (alpha >= 0.95) return base;
      const c = new THREE.Color(base);
      return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(
        c.b * 255
      )}, ${alpha.toFixed(2)})`;
    });
    globe.pathsData(cables || []);
  }, [cables, layerOpacities.cables]);

  // Predicted Location Error-Band Circle on 3D Globe
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const scene = globe.scene();
    if (errorCircleRef.current) {
      scene.remove(errorCircleRef.current);
      disposeObjectTree(errorCircleRef.current);
      errorCircleRef.current = null;
    }
    if (!predictions.length) return;
    const target =
      predictions.find((p) => p.rank === selectedRank) || predictions[0];
    if (!target) return;
    const radiusKm = target.error_radius_km || 45;
    const circle = buildGeodesicErrorCircle(
      target.lat,
      target.lon,
      radiusKm,
      globe.getGlobeRadius(),
      target.rank === 1 ? "#38bdf8" : "#10b981"
    );
    scene.add(circle);
    errorCircleRef.current = circle;
    bumpActivity(800);
  }, [predictions, selectedRank]);

  const flyGlobeWithTiles = (povTarget, durationMs = 950) => {
    const globe = globeRef.current;
    if (!globe) return;
    flyTimersRef.current.forEach((t) => clearTimeout(t));
    flyTimersRef.current = [];
    bumpActivity(Math.max(1600, durationMs + 1200));
    globe.pointOfView(povTarget, durationMs);
    const syncTick = () => {
      if (!globeRef.current) return;
      const curPov = globeRef.current.pointOfView();
      povRef.current = curPov;
      onPovSyncRef.current?.(curPov);
      syncCameraFnRef.current?.(curPov?.altitude);
      const te = ensureTileEngineRef.current?.();
      if (te && te.tileUrl) {
        globeRef.current.camera()?.updateMatrixWorld?.(true);
        te.updatePov(globeRef.current.camera());
      }
      if (cloudMeshRef.current && qualityRef.current !== "performance") {
        cloudMeshRef.current.visible =
          cloudsReadyRef.current &&
          skinRef.current !== "streets" &&
          skinRef.current !== "satellite" &&
          (curPov?.altitude ?? 2) > 0.38;
      }
      bumpActivity(900);
    };
    const steps = durationMs > 0 ? [durationMs + 60, durationMs + 500] : [20];
    flyTimersRef.current = steps.map((ms) => setTimeout(syncTick, ms));
  };

  // Update batched InstancedMesh + minimal HTML pins + Wind/Confidence Arcs
  useEffect(() => {
    const globe = globeRef.current;
    const instMesh = instancedRef.current;
    if (!globe || !instMesh) return;
    bumpActivity(1200);

    // HTML pins kept strictly sparse (only Predictions + Actual + CCTV) for 60 FPS DOM performance
    const markers = predictions.map((p) => ({
      type: "pred",
      rank: p.rank,
      lat: p.lat,
      lng: p.lon,
      pct: (p.probability * 100).toFixed(1),
    }));
    if (actual) {
      markers.push({ type: "actual", rank: 0, lat: actual.lat, lng: actual.lon, pct: "100" });
    }
    cctv.forEach((cam) => {
      markers.push({
        type: "cctv",
        lat: cam.lat,
        lng: cam.lon,
        cam,
        label: `Live Cam: ${cam.name} (${cam.city || "Public"})`,
      });
    });
    globe.htmlElementsData(markers);

    // Gather all points for single-draw-call InstancedMesh
    const isPerf = qualityMode === "performance" || effectiveLowPower;
    const cap = (arr, limit) => (isPerf ? arr.slice(0, Math.round(limit * 0.65)) : arr);
    const rawPoints = [];

    cap(earthquakes, 80).forEach((eq) => {
      const mag = Number(eq.mag) || 4.5;
      rawPoints.push({
        layer: "earthquakes",
        lat: eq.lat,
        lng: eq.lon,
        altitude: Math.min(0.18, Math.max(0.025, (mag - 4) * 0.04)),
        radius: 0.24,
        color: "#f59e0b",
        label: `M${eq.mag ?? "?"} — ${eq.place}`,
        priority: 3,
      });
    });
    cap(flights, 140).forEach((fl) => {
      rawPoints.push({
        layer: "flights",
        lat: fl.lat,
        lng: fl.lon,
        altitude: 0.04,
        radius: 0.16,
        color: "#7dd3fc",
        label: `✈ ${fl.callsign} · ${fl.altitude_m}m`,
        priority: 2,
      });
    });
    cap(milFlights, 110).forEach((fl) => {
      rawPoints.push({
        layer: "mil_flights",
        lat: fl.lat,
        lng: fl.lon,
        altitude: 0.05,
        radius: 0.2,
        color: "#fbbf24",
        label: `ADS-B ${fl.callsign}${fl.aircraft_type ? ` (${fl.aircraft_type})` : ""}${fl.reg ? ` · ${fl.reg}` : ""}`,
        priority: 3,
      });
    });
    metar.forEach((m) => {
      rawPoints.push({
        layer: "metar",
        lat: m.lat,
        lng: m.lon,
        altitude: 0.045,
        radius: 0.22,
        color: metarColor(m.flt_cat),
        label: `${m.icao} (${m.flt_cat}) · ${m.temp_c ?? "?"}°C · ${m.wind_kt ?? "?"}kt`,
        priority: 3,
      });
    });
    cap(wildfires, 75).forEach((ev) => {
      rawPoints.push({
        layer: "wildfires",
        lat: ev.lat,
        lng: ev.lon,
        altitude: 0.08,
        radius: 0.25,
        color: "#ef4444",
        label: `${ev.category}: ${ev.title}`,
        priority: 3,
      });
    });
    cap(disasters, 40).forEach((d) => {
      rawPoints.push({
        layer: "disasters",
        lat: d.lat,
        lng: d.lon,
        altitude: 0.09,
        radius: 0.26,
        color: "#fb7185",
        label: `${d.event_type || "Alert"}: ${d.title}`,
        priority: 3,
      });
    });
    cap(news, 60).forEach((n) => {
      rawPoints.push({
        layer: "news",
        lat: n.lat,
        lng: n.lon,
        altitude: Math.min(0.14, 0.04 + Math.log10(Math.max(1, n.count || 1)) * 0.03),
        radius: 0.22,
        color: "#c084fc",
        label: `${n.name} (${n.count} mentions)`,
        priority: 2,
      });
    });
    outages.forEach((o) => {
      rawPoints.push({
        layer: "outages",
        lat: o.lat,
        lng: o.lon,
        altitude: o.level === "critical" ? 0.14 : 0.08,
        radius: 0.3,
        color: "#f43f5e",
        label: `Net Outage (${o.level}): ${o.country} · ${o.datasource}`,
        priority: 4,
      });
    });
    cap(landingPoints, 260).forEach((lp) => {
      rawPoints.push({
        layer: "landing_points",
        lat: lp.lat,
        lng: lp.lon,
        altitude: 0.018,
        radius: 0.13,
        color: "#22d3ee",
        label: `Cable Landing: ${lp.name}`,
        priority: 1,
      });
    });
    cap(ixps, 200).forEach((ix) => {
      rawPoints.push({
        layer: "ixps",
        lat: ix.lat,
        lng: ix.lon,
        altitude: 0.028,
        radius: Math.min(0.32, 0.14 + Math.sqrt(ix.net_count || 1) * 0.012),
        color: "#a855f7",
        label: `IXP ${ix.name} (${ix.city}, ${ix.country} · ${ix.net_count} nets)`,
        priority: 2,
      });
    });
    cap(powerPlants, 240).forEach((pp) => {
      const capMw = Number(pp.capacity_mw) || 250;
      rawPoints.push({
        layer: "power_plants",
        lat: pp.lat,
        lng: pp.lon,
        altitude: Math.min(0.14, 0.02 + Math.log10(Math.max(100, capMw)) * 0.025),
        radius: 0.18,
        color: fuelColor(pp.primary_fuel),
        label: `${pp.name} (${pp.primary_fuel} · ${Math.round(capMw)} MW)`,
        priority: 1,
      });
    });
    cap(hubs, 220).forEach((h) => {
      rawPoints.push({
        layer: "hubs",
        lat: h.lat,
        lng: h.lon,
        altitude: 0.022,
        radius: 0.18,
        color: h.kind === "port" ? "#2dd4bf" : "#38bdf8",
        label: h.name,
        priority: 1,
      });
    });
    cap(capitals, 140).forEach((c) => {
      rawPoints.push({
        layer: "capitals",
        lat: c.lat,
        lng: c.lon,
        altitude: 0.04,
        radius: 0.18,
        color: "#f8fafc",
        label: `★ ${c.city}`,
        priority: 2,
      });
    });
    cap(cities, 220).forEach((c) => {
      rawPoints.push({
        layer: "cities",
        lat: c.lat,
        lng: c.lon,
        altitude: 0.018,
        radius: 0.13,
        color: "#bae6fd",
        label: `${c.name} (${c.country_code}) · pop ${Number(c.population || 0).toLocaleString()}`,
        priority: 1,
      });
    });
    countries.forEach((c) => {
      const pop = Number(c.population) || 100000;
      rawPoints.push({
        layer: "countries",
        lat: c.lat,
        lng: c.lon,
        altitude: 0.02,
        radius: Math.min(0.4, Math.max(0.16, 0.08 + Math.log10(Math.max(1000, pop)) * 0.03)),
        color: "#a78bfa",
        countryIso2: c.iso2,
        label: `${c.flag_emoji || "●"} ${c.name} (Click for intel)`,
        priority: 4,
      });
    });
    cap(maritime, 120).forEach((m) => {
      rawPoints.push({
        layer: "maritime",
        lat: m.lat,
        lng: m.lon,
        altitude: 0.026,
        radius: m.kind === "port" ? 0.15 : 0.25,
        color: "#14b8a6",
        label: `${m.name} (${m.kind})`,
        priority: 2,
      });
    });
    weatherGrid.forEach((w) => {
      const spd = Number(w.wind_kmh) || 0;
      rawPoints.push({
        layer: "weather_grid",
        lat: w.lat,
        lng: w.lon,
        altitude: 0.03,
        radius: 0.2,
        color: spd > 30 ? "#f59e0b" : spd >= 15 ? "#10b981" : "#38bdf8",
        label: `${w.city}: ${w.temp_c ?? "?"}°C · ${w.wind_kmh ?? "?"} km/h`,
        priority: 2,
      });
    });
    airQuality.forEach((aq) => {
      const aqi = aq.european_aqi ?? aq.us_aqi ?? 0;
      rawPoints.push({
        layer: "air_quality",
        lat: aq.lat,
        lng: aq.lon,
        altitude: 0.045,
        radius: 0.24,
        color: aqiColor(aqi),
        label: `${aq.city}: EU AQI ${aq.european_aqi ?? "?"} · PM2.5 ${aq.pm2_5 ?? "?"}`,
        priority: 2,
      });
    });
    cap(spaceWeather, 220).forEach((sw) => {
      const p = Number(sw.aurora_prob) || 12;
      rawPoints.push({
        layer: "space_weather",
        lat: sw.lat,
        lng: sw.lon,
        altitude: 0.055,
        radius: 0.25,
        color: p >= 50 ? "#34d399" : "#22d3ee",
        label: `Aurora ${p}%${sw.kp_index != null ? ` · Kp ${sw.kp_index}` : ""}`,
        priority: 1,
      });
    });
    satellites.slice(0, isPerf ? 18 : 36).forEach((sat) => {
      rawPoints.push({
        layer: "satellites",
        lat: sat.lat,
        lng: sat.lon,
        altitude: Math.min(0.28, Math.max(0.06, (Number(sat.altitude_km) || 420) / 8000)),
        radius: sat.name?.includes("ISS") ? 0.34 : 0.22,
        color: sat.name?.includes("ISS") ? "#38bdf8" : "#cbd5e1",
        label: `${sat.name} (${sat.altitude_km} km · ${sat.source || "live"})`,
        priority: 4,
      });
    });
    rulerPoints.forEach((pt, idx) => {
      rawPoints.push({
        layer: "ruler",
        lat: pt.lat,
        lng: pt.lon,
        altitude: 0.14,
        radius: 0.26,
        color: "#f59e0b",
        label: `Ruler ${idx === 0 ? "A" : "B"}: ${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}`,
        priority: 5,
      });
    });
    (heatmapPoints || []).forEach((pt) => {
      rawPoints.push({
        layer: "heatmap",
        lat: pt.lat,
        lng: pt.lon,
        altitude: 0.04,
        radius: 0.32,
        color: "#10b981",
        label: `Saved scan: ${Number(pt.lat).toFixed(3)}, ${Number(pt.lon).toFixed(3)}`,
        priority: 3,
      });
    });

    let cancelled = false;
    const applyInstances = (pts) => {
      if (cancelled || !instancedRef.current || !globeRef.current) return;
      const gRadius = globeRef.current.getGlobeRadius();
      const pxPerDeg = (2 * Math.PI * gRadius) / 360;
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      const count = Math.min(MAX_INSTANCES, pts.length);
      const metas = [];

      for (let i = 0; i < count; i++) {
        const pt = pts[i];
        const coords = globeRef.current.getCoords(pt.lat, pt.lng, 0);
        dummy.position.set(coords.x, coords.y, coords.z);
        dummy.lookAt(coords.x * 2, coords.y * 2, coords.z * 2);
        const rPx = Math.min(30, pt.radius || 0.18) * pxPerDeg;
        const altOpacity = layerOpacities[pt.layer] ?? 1.0;
        const altLen = Math.max(0.15, (pt.altitude || 0.03) * gRadius * (0.4 + 0.6 * altOpacity));
        dummy.scale.set(rPx, rPx, altLen);
        dummy.updateMatrix();
        instMesh.setMatrixAt(i, dummy.matrix);
        col.set(pt.color || "#38bdf8");
        instMesh.setColorAt(i, col);
        metas.push({
          label: pt.label,
          countryIso2: pt.countryIso2 || null,
          cam: pt.cam || null,
        });
      }
      instMesh.count = count;
      instMesh.instanceMatrix.needsUpdate = true;
      if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
      instanceMetaRef.current = metas;
    };

    const alt = povRef.current?.altitude ?? 2.15;
    const clusterCell = rawPoints.length > 500 && alt > 1.1 ? 3.0 : rawPoints.length > 800 ? 1.5 : 0;
    if (clusterCell > 0) {
      runGeoTask("CLUSTER_POINTS", { points: rawPoints, cellDeg: clusterCell, maxPoints: MAX_INSTANCES })
        .then((clustered) => applyInstances(clustered || rawPoints))
        .catch(() => applyInstances(rawPoints));
    } else {
      applyInstances(rawPoints);
    }

    // Arcs: #1 <-> actual, confidence arcs, wind vectors, ruler
    const arcs = [];
    if (actual && predictions.length > 0) {
      arcs.push({
        startLat: predictions[0].lat,
        startLng: predictions[0].lon,
        endLat: actual.lat,
        endLng: actual.lon,
        color: ["#38bdf8", "#10b981"],
        altitude: 0.18,
      });
    }
    if (showConfidenceArcs && predictions.length > 1) {
      for (let i = 0; i < predictions.length - 1; i++) {
        arcs.push({
          startLat: predictions[i].lat,
          startLng: predictions[i].lon,
          endLat: predictions[i + 1].lat,
          endLng: predictions[i + 1].lon,
          color: ["rgba(56,189,248,0.92)", "rgba(16,185,129,0.78)"],
          altitude: 0.15,
        });
      }
    }
    weatherGrid.forEach((w) => {
      const spd = Number(w.wind_kmh);
      const fromDeg = Number(w.wind_dir_deg);
      if (!Number.isFinite(spd) || !Number.isFinite(fromDeg)) return;
      const towardRad = (((fromDeg + 180) % 360) * Math.PI) / 180;
      const lenDeg = Math.min(8.0, Math.max(2.8, 2.4 + spd * 0.14));
      const endLat = Math.max(-82, Math.min(82, w.lat + Math.cos(towardRad) * lenDeg));
      const cosLat = Math.max(0.25, Math.cos((w.lat * Math.PI) / 180));
      const endLng = w.lon + (Math.sin(towardRad) * lenDeg) / cosLat;
      arcs.push({
        startLat: w.lat,
        startLng: w.lon,
        endLat,
        endLng,
        color: windColor(spd),
        altitude: 0.035,
        stroke: 0.95,
      });
    });
    if (rulerPoints.length === 2) {
      arcs.push({
        startLat: rulerPoints[0].lat,
        startLng: rulerPoints[0].lon,
        endLat: rulerPoints[1].lat,
        endLng: rulerPoints[1].lon,
        color: ["#f59e0b", "#fbbf24"],
        altitude: 0.2,
      });
    }
    globe.arcsData(arcs);

    if (predictions.length > 0 && !loading) {
      flyGlobeWithTiles({ lat: predictions[0].lat, lng: predictions[0].lon, altitude: 0.72 }, 950);
    }

    return () => {
      cancelled = true;
    };
  }, [
    qualityMode,
    effectiveLowPower,
    layerOpacities,
    predictions,
    actual,
    loading,
    earthquakes,
    satellites,
    flights,
    milFlights,
    metar,
    wildfires,
    disasters,
    news,
    outages,
    landingPoints,
    ixps,
    powerPlants,
    hubs,
    capitals,
    cities,
    countries,
    maritime,
    cctv,
    weatherGrid,
    airQuality,
    spaceWeather,
    heatmapPoints,
    showConfidenceArcs,
    rulerPoints,
  ]);

  // Smooth flyTo camera arc
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !flyTarget) return;
    setAutoRotateVal(false);
    flyGlobeWithTiles(
      {
        lat: flyTarget.lat,
        lng: flyTarget.lng,
        altitude: flyTarget.altitude ?? 0.45,
      },
      1050
    );
  }, [flyTarget]);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !selectedRank) return;
    const target = predictions.find((p) => p.rank === selectedRank);
    if (target) {
      flyGlobeWithTiles({ lat: target.lat, lng: target.lon, altitude: 0.38 }, 800);
    }
  }, [selectedRank, predictions]);

  const zoomBy = (factor) => {
    const globe = globeRef.current;
    if (!globe) return;
    const pov = globe.pointOfView();
    const nextAlt = Math.max(0.00008, Math.min(3.0, pov.altitude * factor));
    flyGlobeWithTiles({ ...pov, altitude: nextAlt }, 260);
  };

  return (
    <div className="globe-touch-surface relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {/* InstancedMesh Hover Tooltip */}
      <div
        ref={tooltipRef}
        style={{ opacity: 0 }}
        className="pointer-events-none fixed left-0 top-0 z-[1050] max-w-[240px] truncate rounded-md border border-white/15 bg-[#0b0f17]/95 px-2.5 py-1 font-mono text-[10px] text-slate-100 shadow-xl backdrop-blur-md transition-opacity duration-100"
      />

      <CanvasControlsHud
        viewMode={viewMode}
        onToggleViewMode={onToggleViewMode}
        onZoomIn={() => zoomBy(0.6)}
        onZoomOut={() => zoomBy(1.55)}
        onResetView={() => flyGlobeWithTiles(WORLD_POV, 700)}
        autoRotate={autoRotate}
        onToggleAutoRotate={() => setAutoRotateVal((v) => !v)}
        rulerMode={rulerMode}
        onToggleRuler={onToggleRuler}
        dockLeftOffset={dockLeftOffset}
        dockRightOffset={dockRightOffset}
        activeLegendItems={activeLegendItems}
        telemetryRef={telemetryRef}
        telemetryDmsRef={telemetryDmsRef}
        telemetryDecRef={telemetryDecRef}
        telemetryAltRef={telemetryAltRef}
      />
    </div>
  );
}
