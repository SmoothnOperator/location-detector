import React, { useEffect, useRef } from "react";
import Globe from "globe.gl";
import * as THREE from "three";
import { Plus, Minus, RotateCcw, Pause, Play, Ruler } from "lucide-react";

const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.15 };

// Real satellite imagery tiles (Esri World Imagery — ArcGIS uses {z}/{y}/{x})
const ESRI_SATELLITE_TILE = (x, y, l) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${l}/${y}/${x}`;

// High-DPI Space Grotesk label sprite generator
const _labelTexCache = new Map();
function createEarthLabelSprite(d) {
  const isOcean = d.text.includes("OCEAN");
  const key = `${d.text}|${d.color}|${isOcean ? 1 : 0}`;
  let entry = _labelTexCache.get(key);
  if (!entry) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const fontSize = isOcean ? 46 : 36;
    const fontSpec = isOcean
      ? `500 ${fontSize}px "Space Grotesk", system-ui, sans-serif`
      : `600 ${fontSize}px "Space Grotesk", system-ui, sans-serif`;
    ctx.font = fontSpec;
    const labelText = isOcean ? d.text.split("").join(" ") : d.text;
    const padX = isOcean ? 18 : 30;
    const textW = Math.ceil(ctx.measureText(labelText).width);
    canvas.width = Math.max(64, textW + padX * 2);
    canvas.height = isOcean ? 74 : 62;

    ctx.font = fontSpec;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    // Crisp subtle dark halo like Google Earth for readability over bright terrain & water
    ctx.lineJoin = "round";
    ctx.lineWidth = isOcean ? 4 : 6;
    ctx.strokeStyle = isOcean ? "rgba(2, 6, 23, 0.55)" : "rgba(2, 6, 23, 0.85)";
    ctx.strokeText(labelText, canvas.width / 2, canvas.height / 2);

    ctx.fillStyle = isOcean ? "rgba(203, 213, 225, 0.78)" : d.color || "#f4f4f5";
    ctx.fillText(labelText, canvas.width / 2, canvas.height / 2);

    if (!isOcean) {
      // Tiny Google Earth city dot
      ctx.beginPath();
      ctx.arc(14, canvas.height / 2, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = d.color || "#ffffff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(2, 6, 23, 0.9)";
      ctx.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 4;
    entry = { texture, aspect: canvas.width / canvas.height };
    _labelTexCache.set(key, entry);
  }

  const mat = new THREE.SpriteMaterial({
    map: entry.texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  const h = (d.size || 0.5) * (isOcean ? 6.2 : 4.2);
  sprite.scale.set(h * entry.aspect, h, 1);
  return sprite;
}

// Native WebGL text labels across all continents & oceans (rendered on GPU canvas — crisp & smooth)
const WORLD_LABELS = [
  // Asia
  { text: "NEW DELHI", lat: 28.61, lng: 77.21, size: 0.72, color: "#38bdf8" },
  { text: "MUMBAI", lat: 19.07, lng: 72.87, size: 0.52, color: "#e4e4e7" },
  { text: "BENGALURU", lat: 12.97, lng: 77.59, size: 0.48, color: "#e4e4e7" },
  { text: "KOLKATA", lat: 22.57, lng: 88.36, size: 0.45, color: "#e4e4e7" },
  { text: "DUBAI", lat: 25.2, lng: 55.27, size: 0.58, color: "#10b981" },
  { text: "RIYADH", lat: 24.71, lng: 46.67, size: 0.46, color: "#a1a1aa" },
  { text: "TEHRAN", lat: 35.69, lng: 51.39, size: 0.45, color: "#a1a1aa" },
  { text: "KARACHI", lat: 24.86, lng: 67.0, size: 0.42, color: "#a1a1aa" },
  { text: "DHAKA", lat: 23.81, lng: 90.41, size: 0.44, color: "#a1a1aa" },
  { text: "BANGKOK", lat: 13.75, lng: 100.5, size: 0.5, color: "#e4e4e7" },
  { text: "SINGAPORE", lat: 1.35, lng: 103.82, size: 0.58, color: "#10b981" },
  { text: "JAKARTA", lat: -6.2, lng: 106.84, size: 0.5, color: "#e4e4e7" },
  { text: "MANILA", lat: 14.59, lng: 120.98, size: 0.44, color: "#a1a1aa" },
  { text: "HONG KONG", lat: 22.32, lng: 114.17, size: 0.48, color: "#e4e4e7" },
  { text: "SHANGHAI", lat: 31.23, lng: 121.47, size: 0.58, color: "#38bdf8" },
  { text: "BEIJING", lat: 39.9, lng: 116.4, size: 0.65, color: "#38bdf8" },
  { text: "SEOUL", lat: 37.56, lng: 126.97, size: 0.5, color: "#e4e4e7" },
  { text: "TOKYO", lat: 35.67, lng: 139.65, size: 0.68, color: "#38bdf8" },
  // Europe
  { text: "LONDON", lat: 51.5, lng: -0.12, size: 0.68, color: "#38bdf8" },
  { text: "PARIS", lat: 48.85, lng: 2.35, size: 0.58, color: "#e4e4e7" },
  { text: "MADRID", lat: 40.41, lng: -3.7, size: 0.48, color: "#a1a1aa" },
  { text: "BERLIN", lat: 52.52, lng: 13.4, size: 0.55, color: "#e4e4e7" },
  { text: "ROME", lat: 41.9, lng: 12.49, size: 0.48, color: "#e4e4e7" },
  { text: "ISTANBUL", lat: 41.0, lng: 28.97, size: 0.52, color: "#10b981" },
  { text: "MOSCOW", lat: 55.75, lng: 37.61, size: 0.66, color: "#38bdf8" },
  { text: "STOCKHOLM", lat: 59.33, lng: 18.06, size: 0.42, color: "#a1a1aa" },
  { text: "KYIV", lat: 50.45, lng: 30.52, size: 0.44, color: "#a1a1aa" },
  // Africa
  { text: "CAIRO", lat: 30.04, lng: 31.23, size: 0.58, color: "#10b981" },
  { text: "LAGOS", lat: 6.52, lng: 3.37, size: 0.52, color: "#e4e4e7" },
  { text: "NAIROBI", lat: -1.29, lng: 36.82, size: 0.5, color: "#e4e4e7" },
  { text: "JOHANNESBURG", lat: -26.2, lng: 28.04, size: 0.56, color: "#38bdf8" },
  { text: "CAPE TOWN", lat: -33.92, lng: 18.42, size: 0.44, color: "#a1a1aa" },
  { text: "CASABLANCA", lat: 33.57, lng: -7.58, size: 0.42, color: "#a1a1aa" },
  { text: "ADDIS ABABA", lat: 9.03, lng: 38.74, size: 0.42, color: "#a1a1aa" },
  // North America
  { text: "NEW YORK", lat: 40.71, lng: -74.0, size: 0.72, color: "#38bdf8" },
  { text: "WASHINGTON", lat: 38.9, lng: -77.03, size: 0.52, color: "#e4e4e7" },
  { text: "TORONTO", lat: 43.65, lng: -79.38, size: 0.52, color: "#e4e4e7" },
  { text: "CHICAGO", lat: 41.87, lng: -87.62, size: 0.52, color: "#e4e4e7" },
  { text: "MIAMI", lat: 25.76, lng: -80.19, size: 0.48, color: "#10b981" },
  { text: "MEXICO CITY", lat: 19.43, lng: -99.13, size: 0.56, color: "#e4e4e7" },
  { text: "LOS ANGELES", lat: 34.05, lng: -118.24, size: 0.62, color: "#38bdf8" },
  { text: "SAN FRANCISCO", lat: 37.77, lng: -122.42, size: 0.5, color: "#10b981" },
  { text: "ANCHORAGE", lat: 61.21, lng: -149.9, size: 0.4, color: "#a1a1aa" },
  // South America
  { text: "BOGOTÁ", lat: 4.71, lng: -74.07, size: 0.46, color: "#a1a1aa" },
  { text: "LIMA", lat: -12.04, lng: -77.04, size: 0.48, color: "#e4e4e7" },
  { text: "BRASÍLIA", lat: -15.79, lng: -47.88, size: 0.5, color: "#e4e4e7" },
  { text: "SÃO PAULO", lat: -23.55, lng: -46.63, size: 0.64, color: "#38bdf8" },
  { text: "BUENOS AIRES", lat: -34.6, lng: -58.38, size: 0.56, color: "#e4e4e7" },
  { text: "SANTIAGO", lat: -33.44, lng: -70.66, size: 0.46, color: "#a1a1aa" },
  // Oceania
  { text: "SYDNEY", lat: -33.86, lng: 151.2, size: 0.66, color: "#38bdf8" },
  { text: "MELBOURNE", lat: -37.81, lng: 144.96, size: 0.46, color: "#a1a1aa" },
  { text: "PERTH", lat: -31.95, lng: 115.86, size: 0.44, color: "#a1a1aa" },
  { text: "AUCKLAND", lat: -36.85, lng: 174.76, size: 0.48, color: "#e4e4e7" },
  // Continents & Oceans (large subtle markers)
  { text: "PACIFIC OCEAN", lat: 8, lng: -155, size: 1.15, color: "rgba(125,211,252,0.42)" },
  { text: "ATLANTIC OCEAN", lat: 24, lng: -42, size: 1.1, color: "rgba(125,211,252,0.42)" },
  { text: "INDIAN OCEAN", lat: -18, lng: 76, size: 1.1, color: "rgba(125,211,252,0.42)" },
  { text: "ARCTIC OCEAN", lat: 79, lng: 10, size: 0.85, color: "rgba(125,211,252,0.36)" },
];

// Continuous animated orbital data arcs crisscrossing every continent
const AMBIENT_ORBITS = [
  { startLat: 28.61, startLng: 77.21, endLat: 51.5, endLng: -0.12, color: ["#38bdf8", "#10b981"] },
  { startLat: 28.61, startLng: 77.21, endLat: 35.67, endLng: 139.65, color: ["#10b981", "#38bdf8"] },
  { startLat: 28.61, startLng: 77.21, endLat: -33.86, endLng: 151.2, color: ["#38bdf8", "#f59e0b"] },
  { startLat: 28.61, startLng: 77.21, endLat: 25.2, endLng: 55.27, color: ["#10b981", "#38bdf8"] },
  { startLat: 51.5, startLng: -0.12, endLat: 40.71, endLng: -74.0, color: ["#38bdf8", "#c084fc"] },
  { startLat: 40.71, startLng: -74.0, endLat: 34.05, endLng: -118.24, color: ["#10b981", "#38bdf8"] },
  { startLat: 35.67, startLng: 139.65, endLat: 37.77, endLng: -122.42, color: ["#38bdf8", "#10b981"] },
  { startLat: 1.35, startLng: 103.82, endLat: -33.86, endLng: 151.2, color: ["#10b981", "#38bdf8"] },
  { startLat: 40.71, startLng: -74.0, endLat: -23.55, endLng: -46.63, color: ["#38bdf8", "#10b981"] },
  { startLat: 48.85, startLng: 2.35, endLat: 30.04, endLng: 31.23, color: ["#c084fc", "#38bdf8"] },
  { startLat: 30.04, startLng: 31.23, endLat: -26.2, endLng: 28.04, color: ["#f59e0b", "#10b981"] },
  { startLat: 55.75, startLng: 37.61, endLat: 39.9, endLng: 116.4, color: ["#38bdf8", "#10b981"] },
  { startLat: -23.55, startLng: -46.63, endLat: -26.2, endLng: 28.04, color: ["#10b981", "#c084fc"] },
  { startLat: 19.07, startLng: 72.87, endLat: 1.35, endLng: 103.82, color: ["#38bdf8", "#10b981"] },
];

// Live pulsing radar rings across major world hubs
const AMBIENT_HUB_RINGS = [
  { lat: 28.61, lng: 77.21, maxR: 5.5, speed: 2.2, period: 1400, color: () => "rgba(56,189,248,0.85)" },
  { lat: 51.5, lng: -0.12, maxR: 4.5, speed: 1.8, period: 1700, color: () => "rgba(16,185,129,0.75)" },
  { lat: 40.71, lng: -74.0, maxR: 5.0, speed: 2.0, period: 1500, color: () => "rgba(56,189,248,0.8)" },
  { lat: 35.67, lng: 139.65, maxR: 4.5, speed: 2.1, period: 1600, color: () => "rgba(192,132,252,0.75)" },
  { lat: 1.35, lng: 103.82, maxR: 4.0, speed: 1.9, period: 1800, color: () => "rgba(16,185,129,0.75)" },
  { lat: -33.86, lng: 151.2, maxR: 4.0, speed: 1.7, period: 2000, color: () => "rgba(56,189,248,0.7)" },
  { lat: -23.55, lng: -46.63, maxR: 4.2, speed: 1.8, period: 1900, color: () => "rgba(245,158,11,0.7)" },
  { lat: 30.04, lng: 31.23, maxR: 3.8, speed: 1.8, period: 2100, color: () => "rgba(16,185,129,0.7)" },
  { lat: -26.2, lng: 28.04, maxR: 3.8, speed: 1.6, period: 2200, color: () => "rgba(56,189,248,0.7)" },
  { lat: 55.75, lng: 37.61, maxR: 4.0, speed: 1.7, period: 2100, color: () => "rgba(192,132,252,0.65)" },
];

function buildGeofencePolygon(lat, lon, radiusKm = 50, steps = 36) {
  const earthRadiusKm = 6371.0088;
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const angularDist = radiusKm / earthRadiusKm;
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 2 * Math.PI;
    const pLat = Math.asin(
      Math.sin(latRad) * Math.cos(angularDist) +
        Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing)
    );
    const pLon =
      lonRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(pLat)
      );
    ring.push([
      Number((((pLon * 180) / Math.PI + 540) % 360 - 180).toFixed(4)),
      Number(((pLat * 180) / Math.PI).toFixed(4)),
    ]);
  }
  return {
    type: "Feature",
    properties: { name: "Sweep Geofence", radius_km: radiusKm },
    geometry: {
      type: "Polygon",
      coordinates: [ring],
    },
  };
}

function buildNightPolygon(now = new Date()) {
  const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const dayOfYear = Math.floor((now - startOfYear) / 86400000) + 1;
  const decl = 23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours =
    now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const subsolarLon = -15 * (utcHours - 12);
  const nightLat = -decl * (Math.PI / 180);
  const nightLon = (((subsolarLon + 180 + 540) % 360) - 180) * (Math.PI / 180);

  const ring = [];
  for (let i = 0; i <= 72; i++) {
    const bearing = (i / 72) * Math.PI * 2;
    const sinLat = Math.cos(nightLat) * Math.cos(bearing);
    const lat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
    const y = Math.sin(bearing);
    const x = -Math.sin(nightLat) * Math.cos(bearing);
    const lon = nightLon + Math.atan2(y, x);
    let lonDeg = (lon * 180) / Math.PI;
    lonDeg = ((lonDeg + 540) % 360) - 180;
    ring.push([Number(lonDeg.toFixed(2)), Number(((lat * 180) / Math.PI).toFixed(2))]);
  }
  return {
    type: "Feature",
    properties: { name: "Night Side" },
    geometry: {
      type: "Polygon",
      coordinates: [ring],
    },
  };
}

// RainViewer Web Mercator (4x4 zoom-2) -> Equirectangular canvas reprojection cache
const _rainTextureCache = new Map();
function buildRainTexture(frame) {
  if (!frame?.host || !frame?.path) return Promise.resolve(null);
  const key = `${frame.host}${frame.path}`;
  if (_rainTextureCache.has(key)) return Promise.resolve(_rainTextureCache.get(key));

  const z = 2;
  const grid = 1 << z; // 4
  const tileSize = 256;
  const mercSize = grid * tileSize; // 1024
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
      const mercY =
        (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
      const sy = Math.min(mercSize - 1, Math.max(0, Math.floor(mercY * mercSize)));
      octx.drawImage(mercCanvas, 0, sy, mercSize, 1, 0, ey, outW, 1);
    }

    const tex = new THREE.CanvasTexture(outCanvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    // Keep cache compact (max 14 frames)
    if (_rainTextureCache.size >= 14) {
      const oldestKey = _rainTextureCache.keys().next().value;
      const oldTex = _rainTextureCache.get(oldestKey);
      oldTex?.dispose?.();
      _rainTextureCache.delete(oldestKey);
    }
    _rainTextureCache.set(key, tex);
    return tex;
  });
}

function windColor(kmh) {
  const speed = Number(kmh) || 0;
  if (speed > 30) return ["rgba(245, 158, 11, 0.35)", "#f59e0b"];
  if (speed >= 15) return ["rgba(16, 185, 129, 0.35)", "#10b981"];
  return ["rgba(56, 189, 248, 0.32)", "#38bdf8"];
}

export default function MapView({
  predictions,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "day",
  loading = false,
  earthquakes = [],
  satellites = [],
  flights = [],
  wildfires = [],
  news = [],
  cables = [],
  hubs = [],
  capitals = [],
  countries = [],
  onSelectCountry = null,
  maritime = [],
  cctv = [],
  weatherGrid = [],
  rainFrame = null,
  onSelectCctv = null,
  heatmapPoints = [],
  showSolarTerminator = false,
  showConfidenceArcs = false,
  flyTarget = null,
  rulerMode = false,
  onToggleRuler = null,
  rulerPoints = [],
  highlightCountry = null,
  sweepCircle = null,
  reconArc = null,
  onViewportChange = null,
  dockLeftOffset = 0,
  dockRightOffset = 0,
}) {
  const containerRef = useRef(null);
  const globeRef = useRef(null);
  const cloudsRef = useRef(null);
  const rainMeshRef = useRef(null);
  const cloudsRafRef = useRef(null);
  const skinRef = useRef(globeSkin);
  const onMapClickRef = useRef(onMapClick);
  const onSelectCctvRef = useRef(onSelectCctv);
  const onSelectCountryRef = useRef(onSelectCountry);
  const onViewportChangeRef = useRef(onViewportChange);
  const [autoRotate, setAutoRotate] = React.useState(true);

  useEffect(() => {
    skinRef.current = globeSkin;
  }, [globeSkin]);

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
    onViewportChangeRef.current = onViewportChange;
  }, [onViewportChange]);

  // Initialize lively 3D Globe filled with names, radar rings, arcs & orbital grid
  useEffect(() => {
    if (!containerRef.current || globeRef.current) return;

    const width = containerRef.current.clientWidth || window.innerWidth;
    const height = containerRef.current.clientHeight || window.innerHeight;

    const globe = Globe({
      rendererConfig: {
        antialias: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      },
    })(containerRef.current)
      .width(width)
      .height(height)
      .backgroundColor("rgba(0, 0, 0, 0)")
      .globeImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
      )
      .globeTileEngineUrl(ESRI_SATELLITE_TILE)
      .globeTileEngineMaxLevel(17)
      .bumpImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-topology.png"
      )
      .showAtmosphere(true)
      .atmosphereColor("#60a5fa")
      .atmosphereAltitude(0.18)
      .showGraticules(false)
      .onGlobeClick(({ lat, lng }) => {
        if (onMapClickRef.current) {
          onMapClickRef.current(lat, lng);
        }
      })
      // Keep globe surface free of floating text labels
      .customLayerData([])
      .customThreeObject((d) => createEarthLabelSprite(d))
      .customThreeObjectUpdate((obj, d) => {
        Object.assign(
          obj.position,
          globe.getCoords(d.lat, d.lng, d.text.includes("OCEAN") ? 0.012 : 0.026)
        );
      })
      // GPU-instanced points
      .pointLat("lat")
      .pointLng("lng")
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      .pointLabel("label")
      .pointsTransitionDuration(0)
      .pointsMerge(false)
      .onPointClick((pt) => {
        if (pt?.countryIso2) {
          onSelectCountryRef.current?.(pt.countryIso2);
        }
      })
      // Static functional arcs (no moving light pulses)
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
      // Static submarine fiber cables (no moving light pulses)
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
      // Solar terminator night hemisphere polygon
      .polygonCapColor(() => "rgba(2, 6, 23, 0.52)")
      .polygonSideColor(() => "rgba(0, 0, 0, 0)")
      .polygonStrokeColor(() => "rgba(56, 189, 248, 0.4)")
      .polygonAltitude(0.003)
      .polygonsTransitionDuration(0)
      // No pulsing radar light rings
      .ringsData([])
      // Minimal HTML markers (predictions, actual pin, satellites)
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
        } else if (d.type === "sat") {
          const isIss = d.name?.includes("ISS");
          const border = isIss ? "#38bdf8" : "#a1a1aa";
          el.innerHTML = `<div style="padding:1px 5px;border-radius:4px;background:#09090b;border:1px solid ${border};color:#e4e4e7;font-family:ui-monospace,monospace;font-size:8px;font-weight:600;white-space:nowrap;" title="${d.label}">${d.short}</div>`;
        } else if (d.type === "cctv") {
          el.innerHTML = `<button type="button" style="padding:1px 5px;border-radius:4px;background:#052e16;border:1px solid #10b981;color:#6ee7b7;font-family:ui-monospace,monospace;font-size:8px;font-weight:700;white-space:nowrap;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,0.6);" title="${d.label}">CAM</button>`;
          el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onSelectCctvRef.current?.(d.cam);
          });
        } else if (d.rank === 1) {
          el.innerHTML = `<div class="pulse-pin" title="#1 Prediction (${d.pct}%)"><div class="ring"></div><div class="core"></div></div>`;
        } else {
          el.innerHTML = `<div class="rank-pin" title="#${d.rank} Prediction (${d.pct}%)">${d.rank}</div>`;
        }
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        return el;
      });

    const renderer = globe.renderer();
    if (renderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    }

    // Photorealistic ocean reflections, raised terrain, and sunlight shading
    const globeMat = globe.globeMaterial();
    globeMat.bumpScale = 8;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(
      "https://unpkg.com/three-globe/example/img/earth-water.png",
      (waterTex) => {
        globeMat.specularMap = waterTex;
        globeMat.specular = new THREE.Color("#3b82f6");
        globeMat.shininess = 22;
      }
    );

    // Directional sunlight + cool space fill light for genuine spherical depth
    const scene = globe.scene();
    const sunLight = new THREE.DirectionalLight(0xfff7ed, 1.25);
    sunLight.position.set(220, 120, 180);
    scene.add(sunLight);

    // Translucent RainViewer radar overlay sphere (aligned to three-globe's prime meridian)
    const rainRadius = globe.getGlobeRadius() * 1.007;
    const rainMesh = new THREE.Mesh(
      new THREE.SphereGeometry(rainRadius, 48, 32),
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

    // Translucent drifting 3D cloud layer (lightweight 32x32 sphere)
    const cloudRadius = globe.getGlobeRadius() * 1.011;
    loader.load(
      "https://raw.githubusercontent.com/vasturiano/globe.gl/master/example/clouds/clouds.png",
      (cloudsTex) => {
        const clouds = new THREE.Mesh(
          new THREE.SphereGeometry(cloudRadius, 32, 32),
          new THREE.MeshPhongMaterial({
            map: cloudsTex,
            transparent: true,
            opacity: globeSkin === "night" ? 0.12 : 0.36,
            depthWrite: false,
          })
        );
        clouds.rotation.y = -Math.PI / 2;
        scene.add(clouds);
        cloudsRef.current = clouds;
        const spinClouds = () => {
          if (cloudsRef.current && globeRef.current) {
            cloudsRef.current.rotation.y += 0.00022;
            // Fade clouds out smoothly when zoomed in close (Google Earth behavior)
            const alt = globeRef.current.pointOfView()?.altitude ?? 2;
            const targetOpacity =
              skinRef.current === "night"
                ? 0.08
                : Math.max(0, Math.min(0.32, (alt - 0.55) * 0.35));
            cloudsRef.current.material.opacity = targetOpacity;
            cloudsRef.current.visible = targetOpacity > 0.01;
          }
          cloudsRafRef.current = requestAnimationFrame(spinClouds);
        };
        spinClouds();
      }
    );

    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.2;
    controls.zoomSpeed = 0.78;
    controls.rotateSpeed = 0.65;
    controls.minDistance = 104;
    controls.maxDistance = 480;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.4;

    globe.pointOfView(WORLD_POV, 0);
    globeRef.current = globe;

    // 500 ms debounced regional viewport listener for ?bbox= layer loading
    let vpTimer = null;
    const handleControlsChange = () => {
      if (!onViewportChangeRef.current || !globeRef.current) return;
      if (vpTimer) clearTimeout(vpTimer);
      vpTimer = setTimeout(() => {
        if (!globeRef.current) return;
        const pov = globeRef.current.pointOfView();
        if (!pov || typeof pov.altitude !== "number") return;
        const halfLat = Math.max(2, Math.min(60, pov.altitude * 32));
        const cosLat = Math.max(0.25, Math.cos((pov.lat * Math.PI) / 180));
        const halfLon = Math.max(2, Math.min(90, halfLat / cosLat));
        const minLat = Math.max(-90, pov.lat - halfLat);
        const maxLat = Math.min(90, pov.lat + halfLat);
        const minLon = Math.max(-180, pov.lng - halfLon);
        const maxLon = Math.min(180, pov.lng + halfLon);
        onViewportChangeRef.current({
          lat: pov.lat,
          lng: pov.lng,
          altitude: pov.altitude,
          bbox: [minLat, minLon, maxLat, maxLon],
        });
      }, 500);
    };
    controls.addEventListener("change", handleControlsChange);

    const handleResize = () => {
      if (!containerRef.current || !globeRef.current) return;
      globeRef.current
        .width(containerRef.current.clientWidth || window.innerWidth)
        .height(containerRef.current.clientHeight || window.innerHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      if (vpTimer) clearTimeout(vpTimer);
      controls.removeEventListener("change", handleControlsChange);
      window.removeEventListener("resize", handleResize);
      if (cloudsRafRef.current) cancelAnimationFrame(cloudsRafRef.current);
      cloudsRef.current = null;
      rainMeshRef.current = null;
      globeRef.current = null;
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
      }
    };
  }, []);

  // Switch Google-Earth Satellite Tiles (Day) vs NASA City Lights (Night)
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    if (globeSkin === "night") {
      globe
        .globeTileEngineUrl(null)
        .globeImageUrl("https://unpkg.com/three-globe/example/img/earth-night.jpg")
        .showGraticules(true);
    } else {
      globe
        .globeImageUrl("https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg")
        .globeTileEngineUrl(ESRI_SATELLITE_TILE)
        .globeTileEngineMaxLevel(17)
        .showGraticules(false);
    }
  }, [globeSkin]);

  // Live RainViewer radar overlay sphere update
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
        rainMeshRef.current.material.needsUpdate = true;
        rainMeshRef.current.visible = true;
      })
      .catch(() => {
        if (!cancelled && rainMeshRef.current) {
          rainMeshRef.current.visible = false;
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rainFrame]);

  // Toggle continuous slow globe rotation
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.controls().autoRotate = autoRotate && predictions.length === 0;
  }, [autoRotate, predictions.length]);

  // Solar terminator night shadow + highlighted country border + geofence sweep ring
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const syncPolygons = () => {
      const polys = [];
      if (showSolarTerminator) {
        polys.push(buildNightPolygon(new Date()));
      }
      if (highlightCountry) {
        polys.push(highlightCountry);
      }
      if (sweepCircle && typeof sweepCircle.lat === "number" && typeof sweepCircle.lon === "number") {
        polys.push(buildGeofencePolygon(sweepCircle.lat, sweepCircle.lon, sweepCircle.radiusKm || 50, 36));
      }
      globeRef.current?.polygonsData(polys);
    };
    globe
      .polygonCapColor((feat) => {
        if (feat?.properties?.name === "Night Side") return "rgba(2, 6, 23, 0.52)";
        if (feat?.properties?.name === "Sweep Geofence") return "rgba(16, 185, 129, 0.14)";
        return "rgba(56, 189, 248, 0.08)";
      })
      .polygonStrokeColor((feat) => {
        if (feat?.properties?.name === "Night Side") return "rgba(56, 189, 248, 0.4)";
        if (feat?.properties?.name === "Sweep Geofence") return "#10b981";
        return "#38bdf8";
      })
      .polygonAltitude((feat) => {
        if (feat?.properties?.name === "Night Side") return 0.003;
        if (feat?.properties?.name === "Sweep Geofence") return 0.012;
        return 0.008;
      });
    syncPolygons();
    if (!showSolarTerminator) return;
    const id = setInterval(syncPolygons, 60000);
    return () => clearInterval(id);
  }, [showSolarTerminator, highlightCountry, sweepCircle]);

  // Submarine cables pathsData
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.pathsData(cables || []);
  }, [cables]);

  // Keep pulsing radar light rings disabled
  useEffect(() => {
    globeRef.current?.ringsData([]);
  }, [heatmapPoints, predictions]);

  // Update GPU points, HTML markers, labels (including live predicted place/capitals), and animated arcs
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    const markers = predictions.map((p) => ({
      type: "pred",
      rank: p.rank,
      lat: p.lat,
      lng: p.lon,
      pct: (p.probability * 100).toFixed(1),
    }));

    if (actual) {
      markers.push({
        type: "actual",
        rank: 0,
        lat: actual.lat,
        lng: actual.lon,
        pct: "100",
      });
    }

    satellites.forEach((sat) => {
      markers.push({
        type: "sat",
        name: sat.name,
        short: sat.name?.includes("ISS") ? "ISS" : sat.name?.slice(0, 6),
        lat: sat.lat,
        lng: sat.lon,
        label: `${sat.name} (${sat.altitude_km} km alt · ${sat.source || "live"})`,
      });
    });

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

    // Keep globe surface clean with no floating country/city/place text labels
    globe.customLayerData([]);

    const gpuPoints = predictions.map((p) => ({
      lat: p.lat,
      lng: p.lon,
      altitude: p.rank === 1 ? 0.24 : 0.08,
      radius: p.rank === 1 ? 0.3 : 0.18,
      color: p.rank === 1 ? "#38bdf8" : "#10b981",
      label: `#${p.rank} (${(p.probability * 100).toFixed(1)}%)`,
    }));

    earthquakes.forEach((eq) => {
      const mag = Number(eq.mag) || 4.5;
      gpuPoints.push({
        lat: eq.lat,
        lng: eq.lon,
        altitude: Math.min(0.18, Math.max(0.02, (mag - 4) * 0.04)),
        radius: 0.22,
        color: "#f59e0b",
        label: `M${eq.mag ?? "?"} — ${eq.place}`,
      });
    });

    flights.forEach((fl) => {
      gpuPoints.push({
        lat: fl.lat,
        lng: fl.lon,
        altitude: 0.035,
        radius: 0.14,
        color: "#7dd3fc",
        label: `✈ ${fl.callsign} · ${fl.altitude_m}m`,
      });
    });

    wildfires.forEach((ev) => {
      gpuPoints.push({
        lat: ev.lat,
        lng: ev.lon,
        altitude: 0.08,
        radius: 0.24,
        color: "#ef4444",
        label: `🔥 ${ev.category}: ${ev.title}`,
      });
    });

    news.forEach((n) => {
      gpuPoints.push({
        lat: n.lat,
        lng: n.lon,
        altitude: 0.07,
        radius: 0.2,
        color: "#c084fc",
        label: `📰 ${n.name} (${n.count})`,
      });
    });

    hubs.forEach((h) => {
      gpuPoints.push({
        lat: h.lat,
        lng: h.lon,
        altitude: 0.025,
        radius: 0.2,
        color: h.kind === "port" ? "#2dd4bf" : "#38bdf8",
        label: `${h.kind === "port" ? "⚓" : "🛫"} ${h.name}`,
      });
    });

    capitals.forEach((c) => {
      gpuPoints.push({
        lat: c.lat,
        lng: c.lon,
        altitude: 0.04,
        radius: 0.2,
        color: "#f4f4f5",
        label: `★ ${c.city}`,
      });
    });

    countries.forEach((c) => {
      const pop = Number(c.population) || 100000;
      const radius = Math.min(0.42, Math.max(0.16, 0.08 + Math.log10(Math.max(1000, pop)) * 0.032));
      gpuPoints.push({
        lat: c.lat,
        lng: c.lon,
        altitude: 0.015,
        radius,
        color: "#a78bfa",
        countryIso2: c.iso2,
        label: `${c.flag_emoji || "●"} ${c.capital || "Click to inspect"}`,
      });
    });

    maritime.forEach((m) => {
      gpuPoints.push({
        lat: m.lat,
        lng: m.lon,
        altitude: 0.03,
        radius: 0.26,
        color: "#14b8a6",
        label: `⚓ ${m.name} (${m.kind} · ${m.source || "curated"})`,
      });
    });

    weatherGrid.forEach((w) => {
      const spd = Number(w.wind_kmh) || 0;
      const col = spd > 30 ? "#f59e0b" : spd >= 15 ? "#10b981" : "#38bdf8";
      gpuPoints.push({
        lat: w.lat,
        lng: w.lon,
        altitude: 0.03,
        radius: 0.2,
        color: col,
        label: `🌬 ${w.city}: ${w.temp_c ?? "?"}°C · ${w.wind_kmh ?? "?"} km/h · ${w.precip_mm ?? 0}mm`,
      });
    });

    rulerPoints.forEach((pt, idx) => {
      gpuPoints.push({
        lat: pt.lat,
        lng: pt.lon,
        altitude: 0.14,
        radius: 0.26,
        color: "#f59e0b",
        label: `Ruler ${idx === 0 ? "A" : "B"}: ${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}`,
      });
    });

    // Static scan heatmap markers (replaces pulsing rings)
    (heatmapPoints || []).forEach((pt) => {
      gpuPoints.push({
        lat: pt.lat,
        lng: pt.lon,
        altitude: 0.04,
        radius: 0.34,
        color: "#10b981",
        label: `Saved scan: ${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}`,
      });
    });

    if (reconArc && typeof reconArc.endLat === "number" && typeof reconArc.endLng === "number") {
      gpuPoints.push({
        lat: reconArc.endLat,
        lng: reconArc.endLng,
        altitude: 0.14,
        radius: 0.32,
        color: "#a78bfa",
        label: `Recon Host: ${reconArc.label || "Target Server"}`,
      });
    }

    globe.pointsData(gpuPoints);

    // Only functional arcs (actual error line, confidence links, wind vectors, ruler) — no ambient moving lights
    const arcs = [];

    if (actual && predictions.length > 0) {
      arcs.push({
        startLat: predictions[0].lat,
        startLng: predictions[0].lon,
        endLat: actual.lat,
        endLng: actual.lon,
        color: ["#38bdf8", "#10b981"],
        altitude: 0.18,
        speed: 1200,
      });
    }
    if (showConfidenceArcs && predictions.length > 1) {
      for (let i = 0; i < predictions.length - 1; i++) {
        arcs.push({
          startLat: predictions[i].lat,
          startLng: predictions[i].lon,
          endLat: predictions[i + 1].lat,
          endLng: predictions[i + 1].lon,
          color: ["rgba(56,189,248,0.95)", "rgba(16,185,129,0.8)"],
          altitude: 0.15,
          speed: 1400,
        });
      }
    }
    // Animated directional wind vectors across the live Open-Meteo 12-city weather grid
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
        dashLen: 0.55,
        dashGap: 0.35,
        speed: Math.max(550, Math.round(2000 - spd * 35)),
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
        speed: 900,
      });
    }
    if (
      reconArc &&
      typeof reconArc.startLat === "number" &&
      typeof reconArc.startLng === "number" &&
      typeof reconArc.endLat === "number" &&
      typeof reconArc.endLng === "number"
    ) {
      arcs.push({
        startLat: reconArc.startLat,
        startLng: reconArc.startLng,
        endLat: reconArc.endLat,
        endLng: reconArc.endLng,
        color: ["#a78bfa", "#38bdf8"],
        altitude: 0.26,
        stroke: 1.15,
      });
    }
    globe.arcsData(arcs);

    if (predictions.length > 0 && !loading) {
      globe.pointOfView(
        {
          lat: predictions[0].lat,
          lng: predictions[0].lon,
          altitude: 0.72,
        },
        950
      );
    }
  }, [
    predictions,
    actual,
    loading,
    earthquakes,
    satellites,
    flights,
    wildfires,
    news,
    hubs,
    capitals,
    countries,
    maritime,
    cctv,
    weatherGrid,
    showConfidenceArcs,
    rulerPoints,
    reconArc,
  ]);

  // Smooth flyTo triggered by Search (Ctrl+K) or shareable URL params
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !flyTarget) return;
    globe.controls().autoRotate = false;
    globe.pointOfView(
      {
        lat: flyTarget.lat,
        lng: flyTarget.lng,
        altitude: flyTarget.altitude ?? 0.45,
      },
      1100
    );
  }, [flyTarget]);

  // Fly to a specific selected prediction
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !selectedRank) return;
    const target = predictions.find((p) => p.rank === selectedRank);
    if (target) {
      globe.pointOfView(
        { lat: target.lat, lng: target.lon, altitude: 0.38 },
        800
      );
    }
  }, [selectedRank, predictions]);

  const zoomBy = (factor) => {
    const globe = globeRef.current;
    if (!globe) return;
    const pov = globe.pointOfView();
    const nextAlt = Math.max(0.04, Math.min(3.0, pov.altitude * factor));
    globe.pointOfView({ ...pov, altitude: nextAlt }, 260);
  };

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {/* Minimal horizontal zoom dock — centered in open globe area between drawer & right deck */}
      <div
        style={{ left: dockLeftOffset, right: dockRightOffset }}
        className="pointer-events-none fixed bottom-4 z-[1000] flex justify-center transition-[left,right] duration-300"
      >
        <div className="pointer-events-auto flex flex-row overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/95 shadow-lg">
        <button
          type="button"
          onClick={() => zoomBy(0.68)}
          className="flex h-9 w-9 items-center justify-center border-r border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom in"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.4)}
          className="flex h-9 w-9 items-center justify-center border-r border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom out"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          className="flex h-9 w-9 items-center justify-center border-r border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title={autoRotate ? "Pause auto-rotate" : "Resume auto-rotate"}
        >
          {autoRotate ? (
            <Pause className="h-3.5 w-3.5 text-sky-400" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
        </button>
        {onToggleRuler && (
          <button
            type="button"
            onClick={onToggleRuler}
            className={`flex h-9 w-9 items-center justify-center border-r border-zinc-800 transition ${
              rulerMode
                ? "bg-amber-500/20 text-amber-300"
                : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
            }`}
            title={rulerMode ? "Exit distance ruler" : "Measure distance (click 2 points)"}
          >
            <Ruler className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => globeRef.current?.pointOfView(WORLD_POV, 700)}
          className="flex h-9 w-9 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Reset view"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        </div>
      </div>
    </div>
  );
}
