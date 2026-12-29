"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Plus, Minus, RotateCcw, Ruler, Box } from "lucide-react";
import type {
  ActualPoint,
  CableItem,
  CapitalItem,
  CctvFeed,
  CountryItem,
  EarthquakeItem,
  FlightCategory,
  FlightItem,
  FlyTarget,
  GlobeTheme,
  HubItem,
  MaritimeItem,
  NewsIncidentItem,
  Prediction,
  RainFrame,
  ReconArc,
  SatelliteItem,
  SweepCircle,
  ViewportBounds,
  WeatherGridItem,
  WildfireItem,
} from "@/types/osint";
import { FLIGHT_CATEGORY_META, iso2ToFlag } from "@/components/AircraftIntelModal";
import {
  downsampleFlightsForLite,
  getTierLimits,
  resolvePerfTier,
  type ResolvedPerf,
} from "@/lib/perfMode";
import { safeHttpUrl, sanitizeText } from "@/lib/security";
import { fetchNeCountryBordersCached } from "@/lib/liveFeeds";
import {
  NASA_GIBS_LST_TILE_URL,
  THERMAL_LEGENDS,
  ensureThermalProtocol,
  fetchOpenMeteoThermalGrid,
  thermalOpenMeteoTileUrl,
  type ThermalMeta,
  type ThermalSource,
} from "@/lib/thermalLayer";
import {
  NASA_BLACK_MARBLE_TILE_URL,
  buildTacticalSatGeoJson,
  fetchCelesTrakCatalog,
  fetchTacticalAircraft,
  type TacticalSatElement,
} from "@/lib/tacticalLayers";
import { createThreeCloudLayer } from "@/lib/threeCloudLayer";
import { createThreeGlobeEffectsLayer } from "@/lib/threeGlobeEffects";
import { createGeodesicRadarLayer, type RadarTarget } from "@/lib/globeShaders";
import { syncTokyoMapLibreLayers } from "@/lib/tokyoMapLibreLayer";

function drawAirlinerShape(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(32, 4);
  ctx.quadraticCurveTo(36, 10, 36, 20);
  ctx.lineTo(36, 24);
  ctx.lineTo(60, 37);
  ctx.lineTo(59, 43);
  ctx.lineTo(36, 35);
  ctx.lineTo(35, 49);
  ctx.lineTo(46, 56);
  ctx.lineTo(45, 60);
  ctx.lineTo(32, 56);
  ctx.lineTo(19, 60);
  ctx.lineTo(18, 56);
  ctx.lineTo(29, 49);
  ctx.lineTo(28, 35);
  ctx.lineTo(5, 43);
  ctx.lineTo(4, 37);
  ctx.lineTo(28, 24);
  ctx.lineTo(28, 20);
  ctx.quadraticCurveTo(28, 10, 32, 4);
  ctx.closePath();
}

function drawBizjetShape(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(32, 3);
  ctx.lineTo(35.5, 14);
  ctx.lineTo(35.5, 25);
  ctx.lineTo(56, 38);
  ctx.lineTo(55, 42);
  ctx.lineTo(35, 34);
  ctx.lineTo(34.5, 48);
  ctx.lineTo(44, 55);
  ctx.lineTo(43, 59);
  ctx.lineTo(32, 55);
  ctx.lineTo(21, 59);
  ctx.lineTo(20, 55);
  ctx.lineTo(29.5, 48);
  ctx.lineTo(29, 34);
  ctx.lineTo(9, 42);
  ctx.lineTo(8, 38);
  ctx.lineTo(28.5, 25);
  ctx.lineTo(28.5, 14);
  ctx.closePath();
}

function drawPropShape(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(32, 8);
  ctx.lineTo(35, 16);
  ctx.lineTo(35, 23);
  ctx.lineTo(58, 24);
  ctx.lineTo(58, 31);
  ctx.lineTo(35, 32);
  ctx.lineTo(34, 48);
  ctx.lineTo(43, 51);
  ctx.lineTo(43, 56);
  ctx.lineTo(32, 55);
  ctx.lineTo(21, 56);
  ctx.lineTo(21, 51);
  ctx.lineTo(30, 48);
  ctx.lineTo(29, 32);
  ctx.lineTo(6, 31);
  ctx.lineTo(6, 24);
  ctx.lineTo(29, 23);
  ctx.lineTo(29, 16);
  ctx.closePath();
}

function drawMilitaryShape(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(32, 2);
  ctx.lineTo(36, 17);
  ctx.lineTo(42, 20);
  ctx.lineTo(36.5, 24);
  ctx.lineTo(57, 45);
  ctx.lineTo(55, 50);
  ctx.lineTo(36.5, 44);
  ctx.lineTo(36, 56);
  ctx.lineTo(43, 60);
  ctx.lineTo(34, 59);
  ctx.lineTo(32, 54);
  ctx.lineTo(30, 59);
  ctx.lineTo(21, 60);
  ctx.lineTo(28, 56);
  ctx.lineTo(27.5, 44);
  ctx.lineTo(9, 50);
  ctx.lineTo(7, 45);
  ctx.lineTo(27.5, 24);
  ctx.lineTo(22, 20);
  ctx.lineTo(28, 17);
  ctx.closePath();
}

/**
 * Pre-bake crisp RGBA aircraft sprites with dark built-in outlines (sdf: false).
 * Eliminates expensive per-frame multi-pass SDF halo shader work on integrated GPUs
 * while preserving sharp contrast at every zoom level.
 */
function registerAircraftIcons(map: maplibregl.Map) {
  const size = 64;
  const bake = (id: string, color: string, painter: (ctx: CanvasRenderingContext2D) => void) => {
    if (map.hasImage(id)) return;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    painter(ctx);
    ctx.strokeStyle = "rgba(9, 9, 11, 0.92)";
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    const img = ctx.getImageData(0, 0, size, size);
    map.addImage(id, img, { sdf: false });
  };

  bake("plane-commercial", FLIGHT_CATEGORY_META.commercial.color, drawAirlinerShape);
  bake("plane-cargo", FLIGHT_CATEGORY_META.cargo.color, drawAirlinerShape);
  bake("plane-jets", FLIGHT_CATEGORY_META.jets.color, drawBizjetShape);
  bake("plane-military", FLIGHT_CATEGORY_META.military.color, drawMilitaryShape);
  bake("plane-private", FLIGHT_CATEGORY_META.private.color, (ctx) => {
    drawPropShape(ctx);
    ctx.moveTo(23, 8);
    ctx.lineTo(41, 8);
  });
  // Helicopter (dark outline stroke pass then vibrant fill pass)
  if (!map.hasImage("plane-helicopters")) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const paintHeli = (stroke: string, fill: string, extraW: number) => {
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.beginPath();
        ctx.ellipse(32, 27, 7 + extraW * 0.45, 13 + extraW * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 4 + extraW;
        ctx.beginPath();
        ctx.moveTo(32, 36);
        ctx.lineTo(32, 58);
        ctx.stroke();
        ctx.lineWidth = 3.5 + extraW;
        ctx.beginPath();
        ctx.moveTo(25, 56);
        ctx.lineTo(39, 56);
        ctx.stroke();
        ctx.lineWidth = 4.2 + extraW;
        ctx.beginPath();
        ctx.moveTo(10, 12);
        ctx.lineTo(54, 42);
        ctx.moveTo(54, 12);
        ctx.lineTo(10, 42);
        ctx.stroke();
      };
      paintHeli("rgba(9, 9, 11, 0.92)", "rgba(9, 9, 11, 0.92)", 3.8);
      paintHeli(FLIGHT_CATEGORY_META.helicopters.color, FLIGHT_CATEGORY_META.helicopters.color, 0);
      map.addImage("plane-helicopters", ctx.getImageData(0, 0, size, size), { sdf: false });
    }
  }
}

function getFlightIcon(cat: FlightCategory): string {
  if (cat === "military") return "plane-military";
  if (cat === "jets") return "plane-jets";
  if (cat === "private") return "plane-private";
  if (cat === "cargo") return "plane-cargo";
  if (cat === "helicopters") return "plane-helicopters";
  return "plane-commercial";
}

function resolveFlightsWorkerUrl(): string | null {
  if (typeof window === "undefined") return null;
  const base = window.location.pathname.startsWith("/location-detector")
    ? "/location-detector"
    : "";
  return `${base}/workers/flights.worker.js`;
}

function flightKey(f: FlightItem): string {
  return (
    f.id ||
    `${(f.callsign || "unk").trim()}-${Number(f.lat).toFixed(3)}-${Number(f.lon).toFixed(3)}`
  );
}

function buildGeofencePolygon(
  lat: number,
  lon: number,
  radiusKm = 50,
  steps = 48
): GeoJSON.Feature<GeoJSON.Polygon> {
  const earthRadiusKm = 6371.0088;
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const angularDist = radiusKm / earthRadiusKm;
  const ring: [number, number][] = [];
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
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

const WORLD_CENTER: [number, number] = [20, 20];
const WORLD_ZOOM = 1.75;

function emptyFC(): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function windHex(kmh?: number | null): string {
  const s = Number(kmh) || 0;
  if (s > 30) return "#f59e0b";
  if (s >= 15) return "#10b981";
  return "#38bdf8";
}

function greatCircleLine(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  steps = 20
): [number, number][] {
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    coords.push([lon1 + (lon2 - lon1) * t, lat1 + (lat2 - lat1) * t]);
  }
  return coords;
}

interface MapLibreGlobeProps {
  predictions: Prediction[];
  refinedPin?: { lat: number; lon: number; label?: string } | null;
  actual: ActualPoint | null;
  onMapClick?: (lat: number, lon: number) => void;
  selectedRank: number | null;
  globeSkin?: "day" | "night";
  theme?: GlobeTheme;
  thermalSource?: ThermalSource;
  onChangeThermalSource?: (src: ThermalSource) => void;
  mapMode?: "3d" | "2d";
  loading?: boolean;
  earthquakes?: EarthquakeItem[];
  satellites?: SatelliteItem[];
  flights?: FlightItem[];
  selectedFlightId?: string | null;
  onSelectFlight?: (flight: FlightItem) => void;
  wildfires?: WildfireItem[];
  news?: NewsIncidentItem[];
  cables?: CableItem[];
  hubs?: HubItem[];
  capitals?: CapitalItem[];
  countries?: CountryItem[];
  onSelectCountry?: (iso2: string) => void;
  maritime?: MaritimeItem[];
  cctv?: CctvFeed[];
  showCctvPreviews?: boolean;
  selectedCctvIds?: string[];
  weatherGrid?: WeatherGridItem[];
  rainFrame?: RainFrame | null;
  onSelectCctv?: (cam: CctvFeed) => void;
  heatmapPoints?: { lat: number; lon: number }[];
  showConfidenceArcs?: boolean;
  flyTarget?: FlyTarget | null;
  rulerMode?: boolean;
  onToggleRuler?: () => void;
  rulerPoints?: { lat: number; lon: number }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  highlightCountry?: any;
  sweepCircle?: SweepCircle | null;
  reconArc?: ReconArc | null;
  onViewportChange?: (vp: ViewportBounds) => void;
  dockLeftOffset?: number;
  dockRightOffset?: number;
  lowPower?: boolean;
  perfTier?: ResolvedPerf;
  showClouds?: boolean;
  ambientActive?: boolean;
  ambientRotate?: boolean;
  ambientSpeed?: number;
}

function MapLibreGlobe({
  predictions,
  refinedPin = null,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "night",
  theme,
  thermalSource = "open-meteo",
  onChangeThermalSource,
  mapMode = "3d",
  loading = false,
  earthquakes = [],
  satellites = [],
  flights = [],
  selectedFlightId = null,
  onSelectFlight,
  wildfires = [],
  news = [],
  cables = [],
  hubs = [],
  capitals = [],
  countries = [],
  onSelectCountry,
  maritime = [],
  cctv = [],
  showCctvPreviews = false,
  selectedCctvIds = [],
  weatherGrid = [],
  rainFrame = null,
  onSelectCctv,
  heatmapPoints = [],
  showConfidenceArcs = false,
  flyTarget = null,
  rulerMode = false,
  onToggleRuler,
  rulerPoints = [],
  highlightCountry = null,
  sweepCircle = null,
  reconArc = null,
  onViewportChange,
  dockLeftOffset = 0,
  dockRightOffset = 0,
  lowPower = false,
  perfTier,
  showClouds,
  ambientActive = false,
  ambientRotate = false,
  ambientSpeed = 1.4,
}: MapLibreGlobeProps) {
  const effectiveTier: ResolvedPerf = perfTier ?? (lowPower ? "lite" : "full");
  const tierLimits = getTierLimits(effectiveTier);
  const isLiteTier = effectiveTier === "lite";
  const resolvedTheme: GlobeTheme =
    theme ?? (globeSkin === "day" ? "earth" : "obsidian");
  const cloudsEnabled =
    typeof showClouds === "boolean" ? showClouds : tierLimits.showCloudsDefault;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onMapClickRef = useRef(onMapClick);
  const onSelectCountryRef = useRef(onSelectCountry);
  const onSelectCctvRef = useRef(onSelectCctv);
  const onSelectFlightRef = useRef(onSelectFlight);
  const onViewportChangeRef = useRef(onViewportChange);
  const cctvRef = useRef<CctvFeed[]>(cctv);
  const cctvByIdRef = useRef<Map<string, CctvFeed>>(new Map());
  const flightsByIdRef = useRef<Map<string, FlightItem>>(new Map());
  const flightsWorkerRef = useRef<Worker | null>(null);
  const flightReqIdRef = useRef(0);
  const flightFlushRef = useRef<(() => void) | null>(null);
  const prevGeoDepsRef = useRef<Record<string, unknown>>({});
  const mapModeRef = useRef(mapMode);
  useEffect(() => {
    mapModeRef.current = mapMode;
  }, [mapMode]);
  const showCctvPreviewsRef = useRef(showCctvPreviews);
  const lowPowerRef = useRef(isLiteTier);
  const tierRef = useRef<ResolvedPerf>(effectiveTier);
  const themeRef = useRef<GlobeTheme>(resolvedTheme);
  const globeSkinRef = useRef<"day" | "night">(globeSkin);
  const cloudsEnabledRef = useRef<boolean>(cloudsEnabled);
  const radarTargetsRef = useRef<RadarTarget[]>([]);
  useEffect(() => {
    lowPowerRef.current = isLiteTier;
    tierRef.current = effectiveTier;
    themeRef.current = resolvedTheme;
    globeSkinRef.current = globeSkin;
    cloudsEnabledRef.current = cloudsEnabled;
  }, [isLiteTier, effectiveTier, resolvedTheme, globeSkin, cloudsEnabled]);
  const [styleTick, setStyleTick] = useState(0);
  const [isTilted, setIsTilted] = useState(false);
  const [previewCards, setPreviewCards] = useState<{ cam: CctvFeed; x: number; y: number }[]>([]);
  const [previewNonce, setPreviewNonce] = useState(() => Math.floor(Date.now() / 15000));
  const [localThermalSource, setLocalThermalSource] = useState<ThermalSource>(thermalSource);
  const [thermalStatus, setThermalStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [thermalMeta, setThermalMeta] = useState<ThermalMeta | null>(null);
  const [thermalRetryTick, setThermalRetryTick] = useState(0);
  const thermalLastRetryRef = useRef(0);
  const [tacticalNight, setTacticalNight] = useState(true);
  const [tacticalOrbits, setTacticalOrbits] = useState(true);
  const [tacticalMilAir, setTacticalMilAir] = useState(false);
  const [tacticalSatStatus, setTacticalSatStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [tacticalSatCounts, setTacticalSatCounts] = useState<{ total: number; stations: number }>({ total: 0, stations: 0 });
  const [tacticalAirStatus, setTacticalAirStatus] = useState<"idle" | "loading" | "ready" | "backend_required" | "error">("idle");
  const [tacticalAirCount, setTacticalAirCount] = useState(0);
  const tacticalSatsRef = useRef<TacticalSatElement[]>([]);

  const activeThermalSource = onChangeThermalSource ? thermalSource : localThermalSource;
  const setThermalSource = onChangeThermalSource ?? setLocalThermalSource;

  useEffect(() => {
    const mapById = new Map<string, FlightItem>();
    for (const f of flights) {
      mapById.set(flightKey(f), f);
    }
    flightsByIdRef.current = mapById;
  }, [flights]);

  useEffect(() => {
    onSelectFlightRef.current = onSelectFlight;
  }, [onSelectFlight]);

  useEffect(() => {
    cctvRef.current = cctv;
    const mapById = new Map<string, CctvFeed>();
    for (const cam of cctv) {
      const cid = cam.id || `${cam.lat.toFixed(4)}-${cam.lon.toFixed(4)}`;
      mapById.set(cid, cam);
    }
    cctvByIdRef.current = mapById;
  }, [cctv]);
  useEffect(() => {
    showCctvPreviewsRef.current = showCctvPreviews;
  }, [showCctvPreviews]);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);
  useEffect(() => {
    onSelectCountryRef.current = onSelectCountry;
  }, [onSelectCountry]);
  useEffect(() => {
    onSelectCctvRef.current = onSelectCctv;
  }, [onSelectCctv]);
  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
  }, [onViewportChange]);

  // Initialize MapLibre GL JS 3D Globe
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const bootTier = resolvePerfTier();
    const bootLimits = getTierLimits(bootTier);
    const map = new maplibregl.Map({
      container: containerRef.current,
      center: WORLD_CENTER,
      zoom: WORLD_ZOOM,
      minZoom: 0.9,
      maxZoom: 18,
      maxPitch: 75,
      pitch: 0,
      pixelRatio: Math.min(window.devicePixelRatio || 1, bootLimits.pixelRatioCap),
      fadeDuration: bootLimits.fadeDuration,
      maxTileCacheSize: bootLimits.maxTileCacheSize,
      renderWorldCopies: false,
      canvasContextAttributes: {
        antialias: bootLimits.antialias,
        alpha: true,
        preserveDrawingBuffer: false,
        powerPreference: bootTier === "full" ? "high-performance" : bootTier === "lite" ? "low-power" : "default",
      },
      attributionControl: { compact: true },
      style: {
        version: 8,
        projection: { type: "globe" },
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        light: {
          anchor: "viewport",
          color: "#f8fafc",
          intensity: 0.58,
          position: [1.5, 90, 62],
        },
        sky: {
          "sky-color": "transparent",
          "sky-horizon-blend": 0.45,
          "horizon-color": "rgba(113, 113, 122, 0.32)",
          "horizon-fog-blend": 0.55,
          "fog-color": "rgba(9, 9, 11, 0.28)",
          "fog-ground-blend": 0.35,
          "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.5, 5, 0.22, 8, 0],
        },
        sources: {
          "esri-sat": {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 17,
            attribution: "Tiles © Esri",
          },
          "esri-labels": {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 17,
          },
          "esri-dark": {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 16,
            attribution: "Tiles © Esri",
          },
          "esri-dark-labels": {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 16,
          },
          "openfreemap-src": {
            type: "vector",
            url: "https://tiles.openfreemap.org/planet",
            maxzoom: 14,
          },
          "country-borders-src": { type: "geojson", data: emptyFC() },
          "world-tint-src": {
            type: "geojson",
            data: {
              type: "FeatureCollection",
              features: [
                [-180, -90], [-90, 0], [0, 90], [90, 180],
              ].flatMap(([w, e]) => [
                {
                  type: "Feature" as const,
                  properties: {},
                  geometry: {
                    type: "Polygon" as const,
                    coordinates: [[[w, -85.05], [e, -85.05], [e, 0], [w, 0], [w, -85.05]]],
                  },
                },
                {
                  type: "Feature" as const,
                  properties: {},
                  geometry: {
                    type: "Polygon" as const,
                    coordinates: [[[w, 0], [e, 0], [e, 85.05], [w, 85.05], [w, 0]]],
                  },
                },
              ]),
            },
          },
          "country-names-src": { type: "geojson", data: emptyFC() },
          "highlight-src": { type: "geojson", data: emptyFC() },
          "sweep-src": { type: "geojson", data: emptyFC() },
          "recon-src": { type: "geojson", data: emptyFC() },
          "cables-src": { type: "geojson", data: emptyFC() },
          "arcs-src": { type: "geojson", data: emptyFC() },
          "wind-src": { type: "geojson", data: emptyFC() },
          "heatmap-src": { type: "geojson", data: emptyFC() },
          "countries-src": { type: "geojson", data: emptyFC() },
          "hubs-src": { type: "geojson", data: emptyFC() },
          "capitals-src": { type: "geojson", data: emptyFC() },
          "maritime-src": { type: "geojson", data: emptyFC() },
          "flights-src": { type: "geojson", data: emptyFC() },
          "flights-selected-src": { type: "geojson", data: emptyFC() },
          "earthquakes-src": { type: "geojson", data: emptyFC() },
          "wildfires-src": { type: "geojson", data: emptyFC() },
          "news-src": { type: "geojson", data: emptyFC() },
          "cctv-src": {
            type: "geojson",
            data: emptyFC(),
            cluster: true,
            clusterMaxZoom: 10,
            clusterRadius: 42,
          },
          "cctv-selected-src": { type: "geojson", data: emptyFC() },
          "ruler-src": { type: "geojson", data: emptyFC() },
        },
        layers: [
          {
            id: "base-esri-sat",
            type: "raster",
            source: "esri-sat",
            layout: { visibility: "none" },
          },
          {
            id: "base-esri-dark",
            type: "raster",
            source: "esri-dark",
            layout: { visibility: "visible" },
            paint: {
              "raster-saturation": -1,
              "raster-brightness-min": 0,
              "raster-brightness-max": 0.58,
              "raster-contrast": 0.32,
            },
          },
          {
            id: "theme-tint-layer",
            type: "fill",
            source: "world-tint-src",
            layout: { visibility: "none" },
            paint: {
              "fill-color": "#10b981",
              "fill-opacity": 0.22,
              "fill-antialias": false,
            },
          },
          {
            id: "base-esri-dark-labels",
            type: "raster",
            source: "esri-dark-labels",
            minzoom: 5.0,
            layout: { visibility: "visible" },
            paint: {
              "raster-saturation": -1,
              "raster-opacity": ["interpolate", ["linear"], ["zoom"], 5.0, 0, 5.45, 0.9],
              "raster-brightness-max": 0.92,
            },
          },
          {
            id: "base-esri-labels",
            type: "raster",
            source: "esri-labels",
            minzoom: 5.0,
            layout: { visibility: "none" },
            paint: {
              "raster-opacity": ["interpolate", ["linear"], ["zoom"], 5.0, 0, 5.45, 0.9],
            },
          },
          {
            id: "3d-buildings-layer",
            type: "fill-extrusion",
            source: "openfreemap-src",
            "source-layer": "building",
            minzoom: 13.8,
            filter: ["!=", ["get", "hide_3d"], true],
            layout: { visibility: "visible" },
            paint: {
              "fill-extrusion-color": [
                "interpolate",
                ["linear"],
                ["coalesce", ["get", "render_height"], 10],
                0,
                "#3f3f46",
                30,
                "#52525b",
                120,
                "#a1a1aa",
              ],
              "fill-extrusion-height": [
                "interpolate",
                ["linear"],
                ["zoom"],
                13.8,
                0,
                14.6,
                ["coalesce", ["get", "render_height"], 10],
              ],
              "fill-extrusion-base": [
                "interpolate",
                ["linear"],
                ["zoom"],
                13.8,
                0,
                14.6,
                ["coalesce", ["get", "render_min_height"], 0],
              ],
              "fill-extrusion-opacity": 0.88,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          {
            id: "country-borders-layer",
            type: "line",
            source: "country-borders-src",
            maxzoom: 5.5,
            layout: { visibility: "none" },
            paint: {
              "line-color": "rgba(255, 255, 255, 0.42)",
              "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.65, 4.5, 1.0, 5.4, 1.0],
              "line-opacity": ["interpolate", ["linear"], ["zoom"], 1, 0.9, 4.95, 0.8, 5.4, 0],
            },
          },
          {
            id: "highlight-fill",
            type: "fill",
            source: "highlight-src",
            paint: {
              "fill-color": "#38bdf8",
              "fill-opacity": 0.12,
            },
          },
          {
            id: "highlight-line",
            type: "line",
            source: "highlight-src",
            paint: {
              "line-color": "#38bdf8",
              "line-width": 2.2,
            },
          },
          {
            id: "sweep-fill",
            type: "fill",
            source: "sweep-src",
            paint: {
              "fill-color": "#10b981",
              "fill-opacity": 0.14,
            },
          },
          {
            id: "sweep-line",
            type: "line",
            source: "sweep-src",
            paint: {
              "line-color": "#10b981",
              "line-width": 2,
            },
          },
          {
            id: "recon-point-layer",
            type: "circle",
            source: "recon-src",
            paint: {
              "circle-radius": 7,
              "circle-color": "#a78bfa",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "cables-layer",
            type: "line",
            source: "cables-src",
            paint: {
              "line-color": ["coalesce", ["get", "color"], "#38bdf8"],
              "line-width": 1.5,
              "line-opacity": 0.78,
              "line-dasharray": [2, 1.5],
            },
          },
          {
            id: "wind-layer",
            type: "line",
            source: "wind-src",
            paint: {
              "line-color": ["coalesce", ["get", "color"], "#38bdf8"],
              "line-width": 2.4,
              "line-opacity": 0.92,
              "line-dasharray": [1.5, 0.8],
            },
          },
          {
            id: "arcs-layer",
            type: "line",
            source: "arcs-src",
            paint: {
              "line-color": ["coalesce", ["get", "color"], "#38bdf8"],
              "line-width": ["coalesce", ["get", "width"], 2.0],
              "line-opacity": 0.9,
              "line-dasharray": [2, 1],
            },
          },
          {
            id: "heatmap-layer",
            type: "circle",
            source: "heatmap-src",
            paint: {
              "circle-radius": 10,
              "circle-color": "#10b981",
              "circle-opacity": 0.25,
              "circle-stroke-width": 1.5,
              "circle-stroke-color": "#10b981",
            },
          },
          {
            id: "countries-layer",
            type: "circle",
            source: "countries-src",
            paint: {
              "circle-radius": ["coalesce", ["get", "radius"], 4.5],
              "circle-color": "#a78bfa",
              "circle-opacity": 0.85,
              "circle-stroke-width": 1,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "hubs-layer",
            type: "circle",
            source: "hubs-src",
            paint: {
              "circle-radius": 4.2,
              "circle-color": [
                "match",
                ["get", "kind"],
                "port",
                "#2dd4bf",
                "#38bdf8",
              ],
              "circle-stroke-width": 1,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "capitals-layer",
            type: "circle",
            source: "capitals-src",
            paint: {
              "circle-radius": 4.2,
              "circle-color": "#f4f4f5",
              "circle-stroke-width": 1.2,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "maritime-layer",
            type: "circle",
            source: "maritime-src",
            paint: {
              "circle-radius": 5.5,
              "circle-color": "#14b8a6",
              "circle-stroke-width": 1.5,
              "circle-stroke-color": "#042f2e",
            },
          },
          {
            id: "flights-emergency-layer",
            type: "circle",
            source: "flights-src",
            filter: ["==", ["get", "emergency"], true],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                1,
                8,
                5,
                12,
                10,
                15,
              ],
              "circle-color": "rgba(239, 68, 68, 0.22)",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ef4444",
            },
          },
          {
            id: "flights-selected-layer",
            type: "circle",
            source: "flights-selected-src",
            paint: {
              "circle-radius": 14,
              "circle-color": "rgba(255, 255, 255, 0.08)",
              "circle-stroke-width": 2.2,
              "circle-stroke-color": ["coalesce", ["get", "color"], "#38bdf8"],
            },
          },
          {
            id: "flights-layer",
            type: "symbol",
            source: "flights-src",
            layout: {
              "icon-image": ["get", "icon"],
              "icon-rotate": ["get", "track"],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                1,
                0.2,
                3,
                0.28,
                6,
                0.44,
                9,
                0.65,
                13,
                0.88,
              ],
            },
            paint: {
              "icon-opacity": 0.96,
            },
          },
          {
            id: "earthquakes-layer",
            type: "circle",
            source: "earthquakes-src",
            paint: {
              "circle-radius": ["coalesce", ["get", "radius"], 6],
              "circle-color": "#f59e0b",
              "circle-opacity": 0.82,
              "circle-stroke-width": 1.5,
              "circle-stroke-color": "#fde68a",
            },
          },
          {
            id: "wildfires-layer",
            type: "circle",
            source: "wildfires-src",
            paint: {
              "circle-radius": 5.2,
              "circle-color": "#ef4444",
              "circle-opacity": 0.88,
              "circle-stroke-width": 1.2,
              "circle-stroke-color": "#fecaca",
            },
          },
          {
            id: "news-layer",
            type: "circle",
            source: "news-src",
            paint: {
              "circle-radius": 4.8,
              "circle-color": "#c084fc",
              "circle-opacity": 0.85,
              "circle-stroke-width": 1.2,
              "circle-stroke-color": "#f3e8ff",
            },
          },
          {
            id: "cctv-clusters",
            type: "circle",
            source: "cctv-src",
            filter: ["has", "point_count"],
            paint: {
              "circle-color": [
                "step",
                ["get", "point_count"],
                "#10b981",
                25,
                "#06b6d4",
                150,
                "#f59e0b",
                1000,
                "#f43f5e",
              ],
              "circle-radius": [
                "step",
                ["get", "point_count"],
                12,
                25,
                16,
                150,
                20,
                1000,
                25,
              ],
              "circle-opacity": 0.88,
              "circle-stroke-width": 1.6,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "cctv-cluster-count",
            type: "symbol",
            source: "cctv-src",
            filter: ["has", "point_count"],
            layout: {
              "text-field": ["get", "point_count_abbreviated"],
              "text-font": ["Noto Sans Bold"],
              "text-size": 10.5,
              "text-allow-overlap": true,
            },
            paint: {
              "text-color": "#09090b",
            },
          },
          {
            id: "cctv-layer",
            type: "circle",
            source: "cctv-src",
            filter: ["!", ["has", "point_count"]],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                1.5,
                2.5,
                6,
                3.4,
                10,
                4.6,
                14,
                6.2,
              ],
              "circle-color": "#10b981",
              "circle-opacity": 0.9,
              "circle-stroke-width": 1,
              "circle-stroke-color": "#052e16",
            },
          },
          {
            id: "cctv-selected-layer",
            type: "circle",
            source: "cctv-selected-src",
            paint: {
              "circle-radius": 10,
              "circle-color": "rgba(245, 158, 11, 0.2)",
              "circle-stroke-width": 2.2,
              "circle-stroke-color": "#f59e0b",
            },
          },
          {
            id: "cctv-selected-label",
            type: "symbol",
            source: "cctv-selected-src",
            layout: {
              "text-field": ["get", "slot"],
              "text-font": ["Noto Sans Bold"],
              "text-size": 10,
              "text-allow-overlap": true,
            },
            paint: {
              "text-color": "#fef3c7",
              "text-halo-color": "#09090b",
              "text-halo-width": 1.2,
            },
          },
          {
            id: "ruler-layer",
            type: "circle",
            source: "ruler-src",
            paint: {
              "circle-radius": 6,
              "circle-color": "#f59e0b",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#09090b",
            },
          },
          {
            id: "country-names-layer",
            type: "symbol",
            source: "country-names-src",
            maxzoom: 5.0,
            layout: {
              visibility: "none",
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Bold"],
              "text-size": ["interpolate", ["linear"], ["zoom"], 1, 9, 2.5, 11, 4.5, 13.5, 5.0, 14.5],
              "text-letter-spacing": 0.14,
              "text-max-width": 8,
              "text-padding": 4,
              "symbol-sort-key": ["coalesce", ["get", "rank"], 6],
            },
            paint: {
              "text-color": "#f8fafc",
              "text-halo-color": "rgba(2, 6, 23, 0.82)",
              "text-halo-width": 1.3,
              "text-opacity": ["interpolate", ["linear"], ["zoom"], 1, 0.88, 4.4, 0.95, 4.95, 0],
            },
          },
        ],
      },
    });

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
    });
    popupRef.current = popup;

    const hoverLayers = [
      "countries-layer",
      "hubs-layer",
      "capitals-layer",
      "maritime-layer",
      "flights-layer",
      "earthquakes-layer",
      "wildfires-layer",
      "news-layer",
      "cables-layer",
      "cctv-clusters",
      "cctv-layer",
    ];

    let aborted = false;

    // Guard against accidental clicks firing when rotating, panning, or zooming the globe
    let downPt: { x: number; y: number } | null = null;
    let dragMoved = false;
    let lastGestureEndTs = 0;

    const canvasEl = map.getCanvas();
    const onPointerDownGuard = (ev: PointerEvent) => {
      downPt = { x: ev.clientX, y: ev.clientY };
      dragMoved = false;
    };
    const onPointerMoveGuard = (ev: PointerEvent) => {
      if (!downPt || dragMoved) return;
      if (Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y) > 5) {
        dragMoved = true;
      }
    };
    const onPointerUpGuard = () => {
      downPt = null;
    };
    const onGestureStart = () => {
      dragMoved = true;
    };
    const onGestureEnd = () => {
      lastGestureEndTs = performance.now();
    };
    const shouldIgnoreClick = () =>
      dragMoved || performance.now() - lastGestureEndTs < 180;

    canvasEl.addEventListener("pointerdown", onPointerDownGuard, { passive: true });
    canvasEl.addEventListener("pointermove", onPointerMoveGuard, { passive: true });
    window.addEventListener("pointerup", onPointerUpGuard, { passive: true });
    map.on("dragstart", onGestureStart);
    map.on("dragend", onGestureEnd);
    map.on("rotatestart", onGestureStart);
    map.on("rotateend", onGestureEnd);
    map.on("zoomstart", onGestureStart);
    map.on("zoomend", onGestureEnd);

    map.on("load", () => {
      readyRef.current = true;
      registerAircraftIcons(map);

      // Mount adaptive Three.js globe stack on MapLibre's EXACT WebGL2 context (1 context total!)
      try {
        const beforeClouds = map.getLayer("cables-layer") ? "cables-layer" : undefined;
        map.addLayer(
          createThreeCloudLayer(() => {
            const limits = getTierLimits(tierRef.current);
            return {
              enabled: cloudsEnabledRef.current && tierRef.current !== "lite" && mapModeRef.current !== "2d",
              globeSkin: globeSkinRef.current,
              theme: themeRef.current,
              reducedMotion: tierRef.current === "lite",
              tier: tierRef.current,
              cloudTexWidth: limits.cloudTexWidth,
              sphereSegs: limits.sphereSegs,
              driftIntervalMs: limits.threeDriftIntervalMs,
              showMist: limits.showCloudMist,
              showShadows: limits.showCloudShadows,
              showDust: limits.showOrbitalDust,
            };
          }),
          beforeClouds
        );
      } catch {
        // Safe degradation if WebGL context blocks custom layers
      }

      try {
        const beforeFx = map.getLayer("flights-layer") ? "flights-layer" : undefined;
        map.addLayer(
          createThreeGlobeEffectsLayer(() => {
            const limits = getTierLimits(tierRef.current);
            return {
              tier: tierRef.current,
              theme: themeRef.current,
              globeSkin: globeSkinRef.current,
              reducedMotion: tierRef.current === "lite",
              sphereSegs: limits.sphereSegs,
              driftIntervalMs: limits.threeDriftIntervalMs,
              showAurora: limits.showAurora,
              showOrbitalRings: limits.showOrbitalRings,
              showCometsAndGlare: limits.showCometsAndGlare,
              showSunSheen: limits.showSunSheen,
            };
          }),
          beforeFx
        );
      } catch {
        // Safe degradation
      }

      try {
        const beforeRadar = map.getLayer("flights-layer") ? "flights-layer" : undefined;
        map.addLayer(
          createGeodesicRadarLayer(() => ({
            targets: radarTargetsRef.current,
            reducedMotion: tierRef.current === "lite",
          })),
          beforeRadar
        );
      } catch {
        // Safe degradation
      }

      // Load clean country polygons + label centroids (cached in IndexedDB for 7 days)
      fetchNeCountryBordersCached()
        .then((geo) => {
          if (aborted || !geo || !Array.isArray(geo.features)) return;
          const borderSrc = map.getSource("country-borders-src") as
            | maplibregl.GeoJSONSource
            | undefined;
          if (borderSrc) borderSrc.setData(geo);

          const labelFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
          for (const f of geo.features) {
            const p = f?.properties;
            const rawName = p?.NAME || p?.ADMIN;
            const lx = Number(p?.LABEL_X);
            const ly = Number(p?.LABEL_Y);
            if (!rawName || !Number.isFinite(lx) || !Number.isFinite(ly)) continue;
            labelFeatures.push({
              type: "Feature",
              properties: {
                name: sanitizeText(rawName, 80).toUpperCase(),
                rank: Number.isFinite(Number(p?.LABELRANK)) ? Number(p.LABELRANK) : 6,
              },
              geometry: { type: "Point", coordinates: [lx, ly] },
            });
          }
          const nameSrc = map.getSource("country-names-src") as
            | maplibregl.GeoJSONSource
            | undefined;
          if (nameSrc) {
            nameSrc.setData({ type: "FeatureCollection", features: labelFeatures });
          }
        })
        .catch(() => {
          // Graceful fallback: Esri labels still appear when zoomed in
        });

      setStyleTick((v) => v + 1);

      for (const layerId of hoverLayers) {
        map.on("mouseenter", layerId, (e) => {
          map.getCanvas().style.cursor = "pointer";
          const f = e.features?.[0];
          const props = f?.properties;
          const label = props?.point_count
            ? `${Number(props.point_count).toLocaleString()} live cameras — click to zoom`
            : sanitizeText(props?.label, 240);
          if (label && e.lngLat) {
            popup.setLngLat(e.lngLat).setText(label).addTo(map);
          }
        });
        map.on("mousemove", layerId, (e) => {
          const f = e.features?.[0];
          const props = f?.properties;
          const label = props?.point_count
            ? `${Number(props.point_count).toLocaleString()} live cameras — click to zoom`
            : sanitizeText(props?.label, 240);
          if (label && e.lngLat) {
            popup.setLngLat(e.lngLat).setText(label);
          }
        });
        map.on("mouseleave", layerId, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
      }

      map.on("click", "countries-layer", (e) => {
        if (shouldIgnoreClick()) return;
        const iso2 = e.features?.[0]?.properties?.iso2;
        if (iso2) {
          e.preventDefault();
          onSelectCountryRef.current?.(String(iso2));
        }
      });

      map.on("click", "cctv-clusters", async (e) => {
        if (shouldIgnoreClick()) return;
        const feat = e.features?.[0];
        const clusterId = feat?.properties?.cluster_id;
        if (clusterId == null || !feat?.geometry || feat.geometry.type !== "Point") return;
        const src = map.getSource("cctv-src") as maplibregl.GeoJSONSource | undefined;
        if (!src) return;
        try {
          const zoom = await src.getClusterExpansionZoom(Number(clusterId));
          const [lng, lat] = feat.geometry.coordinates as [number, number];
          map.easeTo({ center: [lng, lat], zoom: Math.min(zoom + 0.5, 16), duration: 450 });
        } catch {
          // Cluster may have updated mid-click
        }
      });

      map.on("click", "flights-layer", (e) => {
        if (shouldIgnoreClick()) return;
        const fid = e.features?.[0]?.properties?.id;
        if (fid) {
          e.preventDefault();
          const flight = flightsByIdRef.current.get(String(fid));
          if (flight) onSelectFlightRef.current?.(flight);
        }
      });

      map.on("click", "cctv-layer", (e) => {
        if (shouldIgnoreClick()) return;
        const cid = e.features?.[0]?.properties?.id;
        if (cid) {
          e.preventDefault();
          const cam = cctvByIdRef.current.get(String(cid));
          if (cam) onSelectCctvRef.current?.(cam);
        }
      });

      map.on("click", (e) => {
        if (shouldIgnoreClick()) return;
        const hits = map.queryRenderedFeatures(e.point, {
          layers: ["countries-layer", "cctv-clusters", "cctv-layer", "flights-layer"],
        });
        if (hits.length > 0) return;
        onMapClickRef.current?.(e.lngLat.lat, e.lngLat.lng);
      });
    });

    // 500 ms debounced regional viewport listener for ?bbox= layer loading
    let vpTimer: ReturnType<typeof setTimeout> | undefined;
    const emitViewport = () => {
      if (!onViewportChangeRef.current) return;
      if (vpTimer) clearTimeout(vpTimer);
      vpTimer = setTimeout(() => {
        const b = map.getBounds();
        const c = map.getCenter();
        const zoom = map.getZoom();
        const altitude = 2.2 / Math.max(0.5, zoom);
        const rawW = b.getWest();
        const rawE = b.getEast();
        const spansSeam = rawE - rawW >= 360 || rawW < -180 || rawE > 180;
        const safeW = spansSeam ? -180 : Math.max(-180, Math.min(180, rawW));
        const safeE = spansSeam ? 180 : Math.max(-180, Math.min(180, rawE));
        const safeS = Math.max(-90, Math.min(90, b.getSouth()));
        const safeN = Math.max(-90, Math.min(90, b.getNorth()));
        onViewportChangeRef.current?.({
          lat: c.lat,
          lng: c.lng,
          altitude,
          bbox: [safeS, safeW, safeN, safeE],
        });
      }, 500);
    };
    map.on("moveend", emitViewport);

    // Debounced viewport-culled flight sync (100% of visible planes when zoomed in)
    let flightCullTimer: ReturnType<typeof setTimeout> | undefined;
    const onFlightViewportMove = () => {
      if (flightCullTimer) clearTimeout(flightCullTimer);
      flightCullTimer = setTimeout(() => {
        flightFlushRef.current?.();
      }, 120);
    };
    map.on("moveend", onFlightViewportMove);

    // Zero-lag live cursor telemetry HUD (direct DOM text write = 0 React re-renders)
    let hudLat = WORLD_CENTER[1];
    let hudLon = WORLD_CENTER[0];
    const writeHud = () => {
      if (!telemetryRef.current) return;
      const z = map.getZoom();
      const altKm = Math.round(16000 / Math.pow(2, z - 1));
      const altStr = altKm >= 1000 ? `${(altKm / 1000).toFixed(1)}k km` : `${Math.max(1, altKm)} km`;
      const latDir = hudLat >= 0 ? "N" : "S";
      const lonDir = hudLon >= 0 ? "E" : "W";
      telemetryRef.current.textContent =
        `${Math.abs(hudLat).toFixed(2)}°${latDir} · ${Math.abs(hudLon).toFixed(2)}°${lonDir} · Z${z.toFixed(1)} · ${altStr}`;
    };
    let hudRaf = 0;
    const onHudMove = (e: maplibregl.MapMouseEvent) => {
      hudLat = e.lngLat.lat;
      hudLon = e.lngLat.lng;
      if (!hudRaf) {
        hudRaf = requestAnimationFrame(() => {
          hudRaf = 0;
          writeHud();
        });
      }
    };
    const onHudCenterSync = () => {
      const c = map.getCenter();
      hudLat = c.lat;
      hudLon = c.lng;
      writeHud();
    };
    const onPitch = () => {
      setIsTilted(map.getPitch() > 15);
    };
    map.on("mousemove", onHudMove);
    map.on("moveend", onHudCenterSync);
    map.on("zoom", writeHud);
    map.on("pitch", onPitch);
    map.on("load", writeHud);

    const onResize = () => map.resize();
    window.addEventListener("resize", onResize);

    mapRef.current = map;

    return () => {
      aborted = true;
      if (vpTimer) clearTimeout(vpTimer);
      if (flightCullTimer) clearTimeout(flightCullTimer);
      if (hudRaf) cancelAnimationFrame(hudRaf);
      map.off("moveend", emitViewport);
      map.off("moveend", onFlightViewportMove);
      map.off("dragstart", onGestureStart);
      map.off("dragend", onGestureEnd);
      map.off("rotatestart", onGestureStart);
      map.off("rotateend", onGestureEnd);
      map.off("zoomstart", onGestureStart);
      map.off("zoomend", onGestureEnd);
      canvasEl.removeEventListener("pointerdown", onPointerDownGuard);
      canvasEl.removeEventListener("pointermove", onPointerMoveGuard);
      window.removeEventListener("pointerup", onPointerUpGuard);
      map.off("mousemove", onHudMove);
      map.off("moveend", onHudCenterSync);
      map.off("zoom", writeHud);
      map.off("pitch", onPitch);
      window.removeEventListener("resize", onResize);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      popup.remove();
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, []);

  // Switch 2D flat Mercator map <-> 3D Globe projection smoothly in place
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    try {
      const is2d = mapMode === "2d";
      const curCenter = map.getCenter();
      const curZoom = map.getZoom();
      const safeLat = Number.isFinite(curCenter.lat)
        ? Math.max(-80, Math.min(80, curCenter.lat))
        : WORLD_CENTER[1];
      const safeLng = Number.isFinite(curCenter.lng)
        ? curCenter.lng
        : WORLD_CENTER[0];
      const safeZoom = Number.isFinite(curZoom) ? curZoom : WORLD_ZOOM;

      // Always clear maxBounds before switching projections (MapLibre 5 _constrain bug)
      map.setMaxBounds(null);
      map.setProjection({ type: is2d ? "mercator" : "globe" });
      if (is2d) {
        if (map.getLayer("3d-buildings-layer")) {
          map.setLayoutProperty("3d-buildings-layer", "visibility", "none");
        }
        // Enable seamless 360° horizontal wrap-around scrolling in flat 2D mode
        // so users can drag freely across the Pacific (Asia/NZ <-> Americas) without switching to 3D.
        map.setRenderWorldCopies(true);
        map.setMinZoom(1.0);
        map.setMaxPitch(0);
        map.dragRotate.disable();
        map.touchPitch.disable();
        map.dragPan.enable();
        map.scrollZoom.enable();
        if (safeZoom <= 2.4) {
          map.fitBounds(
            [
              [-179, -60],
              [179, 78],
            ],
            { padding: { top: 48, bottom: 88, left: 60, right: 60 }, animate: false }
          );
        } else {
          map.jumpTo({
            center: [safeLng, safeLat],
            zoom: Math.max(1.0, safeZoom),
            pitch: 0,
            bearing: 0,
          });
        }
      } else {
        if (map.getLayer("3d-buildings-layer")) {
          map.setLayoutProperty(
            "3d-buildings-layer",
            "visibility",
            tierLimits.show3dBuildings ? "visible" : "none"
          );
        }
        map.setRenderWorldCopies(false);
        map.setMinZoom(0.9);
        map.setMaxPitch(75);
        map.dragRotate.enable();
        map.touchPitch.enable();
        map.dragPan.enable();
        map.scrollZoom.enable();
        map.jumpTo({
          center: [safeLng, safeLat],
          zoom: Math.max(1.5, safeZoom),
        });
      }
    } catch {
      // Safe guard during teardown
    }
  }, [mapMode, tierLimits.show3dBuildings, styleTick]);

  // Dynamically apply Lite / Balanced / Full GPU settings when tier shifts live (no WebGL context recreate!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    try {
      const targetDpr = Math.min(window.devicePixelRatio || 1, tierLimits.pixelRatioCap);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (typeof (map as any).setPixelRatio === "function") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (map as any).setPixelRatio(targetDpr);
      }
      if (map.getLayer("3d-buildings-layer")) {
        map.setLayoutProperty(
          "3d-buildings-layer",
          "visibility",
          !tierLimits.show3dBuildings || mapMode === "2d" ? "none" : "visible"
        );
      }
      // Sync zoomed-in Tokyo rail corridors & 3D landmark extrusions (respects Lite tier)
      syncTokyoMapLibreLayers(map, tierLimits.show3dBuildings && mapMode !== "2d");
      map.triggerRepaint();
    } catch {
      // Ignore during style transition
    }
  }, [effectiveTier, tierLimits.pixelRatioCap, tierLimits.show3dBuildings, cloudsEnabled, mapMode, styleTick]);

  // Keep geodesic SDF radar rings synced with active predictions & geofence sweeps
  useEffect(() => {
    const nextTargets: RadarTarget[] = [];
    if (sweepCircle && Number.isFinite(sweepCircle.lat) && Number.isFinite(sweepCircle.lon)) {
      nextTargets.push({
        lat: sweepCircle.lat,
        lon: sweepCircle.lon,
        radiusKm: sweepCircle.radiusKm || 50,
        color: resolvedTheme === "thermal" ? [0.98, 0.72, 0.18] : [0.06, 0.73, 0.51],
        sweep: true,
      });
    } else if (predictions.length > 0) {
      const top =
        (selectedRank !== null
          ? predictions.find((p) => p.rank === selectedRank)
          : predictions[0]) || predictions[0];
      if (top && Number.isFinite(top.lat) && Number.isFinite(top.lon)) {
        nextTargets.push({
          lat: top.lat,
          lon: top.lon,
          radiusKm: Math.max(25, Math.min(350, Math.round(180 * (1 - Math.min(0.85, top.probability || 0.4))))),
          color:
            resolvedTheme === "tactical"
              ? [0.20, 0.83, 0.60]
              : resolvedTheme === "thermal"
                ? [0.98, 0.65, 0.16]
                : [0.22, 0.74, 0.97],
          sweep: false,
        });
      }
    }
    radarTargetsRef.current = nextTargets;
    if (mapRef.current && readyRef.current) {
      mapRef.current.triggerRepaint();
    }
  }, [predictions, selectedRank, sweepCircle, resolvedTheme, styleTick]);

  // Sync live cursor telemetry visibility & ambient orbital auto-rotation (tier-paced, pauses on user input)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !ambientActive || !ambientRotate || mapMode === "2d") return;

    let pausedUntil = 0;
    const pause = () => {
      pausedUntil = performance.now() + 3500;
    };
    const events = ["dragstart", "zoomstart", "rotatestart", "wheel", "pointerdown", "touchstart"] as const;
    for (const ev of events) map.on(ev, pause);

    const stepMs = effectiveTier === "lite" ? 80 : effectiveTier === "balanced" ? 42 : 20;
    let lastTs = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.2, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (document.hidden || now < pausedUntil) return;
      try {
        const c = map.getCenter();
        const nextLng = ((c.lng + ambientSpeed * dt + 540) % 360) - 180;
        map.setCenter([nextLng, c.lat]);
      } catch {
        // Ignore teardown transition
      }
    }, stepMs);

    return () => {
      window.clearInterval(timer);
      for (const ev of events) map.off(ev, pause);
    };
  }, [ambientActive, ambientRotate, ambientSpeed, effectiveTier, mapMode, styleTick]);

  // Apply 4 cinematic themes (Obsidian / Earth / Tactical / Thermal)
  // via zero-cost GPU raster paint grading + live MapLibre sky atmosphere.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const isEarth = resolvedTheme === "earth";
    const isTactical = resolvedTheme === "tactical";
    const isThermal = resolvedTheme === "thermal";

    map.setLayoutProperty("base-esri-sat", "visibility", isEarth ? "visible" : "none");
    map.setLayoutProperty("base-esri-labels", "visibility", isEarth ? "visible" : "none");
    map.setLayoutProperty("base-esri-dark", "visibility", isEarth ? "none" : "visible");
    map.setLayoutProperty("base-esri-dark-labels", "visibility", isEarth ? "none" : "visible");

    // Country borders visible in Earth (subtle), Tactical (emerald), and Thermal (amber).
    // Only show Natural Earth country names in Earth mode (Dark Gray Base already bakes them).
    if (map.getLayer("country-borders-layer")) {
      map.setLayoutProperty(
        "country-borders-layer",
        "visibility",
        isEarth || isTactical || isThermal ? "visible" : "none"
      );
      map.setPaintProperty(
        "country-borders-layer",
        "line-color",
        isTactical ? "#34d399" : isThermal ? "#fbbf24" : "rgba(255, 255, 255, 0.28)"
      );
      map.setPaintProperty(
        "country-borders-layer",
        "line-opacity",
        isTactical ? 0.52 : isThermal ? 0.55 : 0.45
      );
    }
    if (map.getLayer("country-names-layer")) {
      map.setLayoutProperty("country-names-layer", "visibility", isEarth ? "visible" : "none");
    }

    // Globe-clipped NVG (Tactical) / FLIR (Thermal) tint layer (keeps space starfield pure black!)
    if (map.getLayer("theme-tint-layer")) {
      map.setLayoutProperty(
        "theme-tint-layer",
        "visibility",
        isTactical || isThermal ? "visible" : "none"
      );
      if (isTactical) {
        map.setPaintProperty("theme-tint-layer", "fill-color", "#10b981");
        map.setPaintProperty("theme-tint-layer", "fill-opacity", tacticalNight ? 0.16 : 0.24);
      } else if (isThermal) {
        // Keep tint very subtle so real Open-Meteo / NASA LST temperature colors shine through cleanly
        map.setPaintProperty("theme-tint-layer", "fill-color", "#ea580c");
        map.setPaintProperty("theme-tint-layer", "fill-opacity", 0.05);
      }
    }

    // Theme-tuned 3D buildings palette + opacity
    if (map.getLayer("3d-buildings-layer")) {
      if (isEarth) {
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-color", [
          "case",
          ["has", "colour"],
          ["to-color", ["get", "colour"], "#cbd5e1"],
          ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 10], 0, "#cbd5e1", 40, "#e2e8f0", 120, "#f8fafc"],
        ]);
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-opacity", 0.86);
      } else if (isTactical) {
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-color", [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], 10],
          0,
          "#064e3b",
          35,
          "#10b981",
          120,
          "#6ee7b7",
        ]);
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-opacity", 0.88);
      } else if (isThermal) {
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-color", [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], 10],
          0,
          "#451a03",
          35,
          "#d97706",
          120,
          "#fde68a",
        ]);
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-opacity", 0.88);
      } else {
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-color", [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], 10],
          0,
          "#3f3f46",
          35,
          "#52525b",
          120,
          "#a1a1aa",
        ]);
        map.setPaintProperty("3d-buildings-layer", "fill-extrusion-opacity", 0.88);
      }
    }

    // Theme-tuned Dark Gray Canvas paint grading (zero extra tile downloads!)
    if (!isEarth) {
      map.setPaintProperty("base-esri-dark", "raster-saturation", -1);
      map.setPaintProperty("base-esri-dark", "raster-hue-rotate", 0);
      map.setPaintProperty("base-esri-dark", "raster-brightness-min", isTactical ? 0.04 : isThermal ? 0.06 : 0);
      map.setPaintProperty("base-esri-dark", "raster-brightness-max", isTactical ? 0.68 : isThermal ? 0.72 : 0.58);
      map.setPaintProperty("base-esri-dark", "raster-contrast", isTactical ? 0.52 : isThermal ? 0.54 : 0.32);
    }

    // Theme-matched selected country highlight border/fill
    if (map.getLayer("highlight-line")) {
      map.setPaintProperty(
        "highlight-line",
        "line-color",
        isTactical ? "#34d399" : isThermal ? "#fbbf24" : "#38bdf8"
      );
    }
    if (map.getLayer("highlight-fill")) {
      map.setPaintProperty(
        "highlight-fill",
        "fill-color",
        isTactical ? "#10b981" : isThermal ? "#f59e0b" : "#38bdf8"
      );
    }

    // Avoid double-blended sky fog when Three.js outer atmosphere shell is active in 3D mode
    try {
      const horizonColor = isEarth
        ? "rgba(56, 189, 248, 0.52)"
        : isTactical
          ? "rgba(16, 185, 129, 0.42)"
          : isThermal
            ? "rgba(245, 158, 11, 0.42)"
            : "rgba(148, 163, 184, 0.30)";
      const fogColor = isEarth
        ? "rgba(12, 34, 68, 0.32)"
        : isTactical
          ? "rgba(2, 24, 18, 0.32)"
          : isThermal
            ? "rgba(28, 16, 4, 0.32)"
            : "rgba(9, 9, 11, 0.28)";
      const hasThreeAtmo = mapMode !== "2d" && Boolean(map.getLayer("three-globe-effects"));
      map.setSky({
        "sky-color": "transparent",
        "sky-horizon-blend": 0.48,
        "horizon-color": horizonColor,
        "horizon-fog-blend": 0.56,
        "fog-color": fogColor,
        "fog-ground-blend": 0.35,
        "atmosphere-blend":
          mapMode === "2d" || tierLimits.skyAtmosphere === 0 || hasThreeAtmo
            ? 0
            : ["interpolate", ["linear"], ["zoom"], 0, tierLimits.skyAtmosphere, 5, tierLimits.skyAtmosphere * 0.4, 8, 0],
      });
    } catch {
      // Safe guard if sky API unavailable during transition
    }
  }, [resolvedTheme, tacticalNight, mapMode, tierLimits.skyAtmosphere, styleTick]);

  // Native GPU RainViewer radar raster layer (low maxzoom to avoid HTTP 429 rate-limits)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const srcId = "rain-radar-src";
    const layerId = "rain-radar-layer";
    if (!rainFrame?.path) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(srcId)) map.removeSource(srcId);
      return;
    }
    const tileUrl = `${rainFrame.host}${rainFrame.path}/256/{z}/{x}/{y}/2/1_1.png`;
    const existing = map.getSource(srcId) as maplibregl.RasterTileSource | undefined;
    if (existing) {
      try {
        existing.setTiles([tileUrl]);
      } catch {
        // Ignore transient style swap
      }
    } else {
      map.addSource(srcId, {
        type: "raster",
        tiles: [tileUrl],
        tileSize: 256,
        maxzoom: 6,
      });
      map.addLayer(
        {
          id: layerId,
          type: "raster",
          source: srcId,
          paint: { "raster-opacity": 0.62, "raster-fade-duration": 0 },
        },
        "highlight-fill"
      );
    }
  }, [rainFrame, styleTick]);

  // Live Thermal Overlay (Open-Meteo 2m temp grid OR NASA GIBS VIIRS NOAA-20 Land Surface Temp)
  // Cross-fades smoothly between dual raster layers so switching 3D or 2D never flashes blank.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const layers: Record<ThermalSource, { srcId: string; layerId: string; targetOpacity: number }> = {
      "open-meteo": { srcId: "thermal-om-src", layerId: "thermal-om-layer", targetOpacity: 0.72 },
      nasa: { srcId: "thermal-nasa-src", layerId: "thermal-nasa-layer", targetOpacity: 0.86 },
    };
    const safeRemove = (srcId: string, layerId: string) => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(srcId)) map.removeSource(srcId);
      } catch {
        // Ignore transient style teardown
      }
    };
    const getOpacity = (layerId: string): number => {
      try {
        const val = map.getLayer(layerId)
          ? (map.getPaintProperty(layerId, "raster-opacity") as number | undefined)
          : 0;
        return typeof val === "number" && Number.isFinite(val) ? val : 0;
      } catch {
        return 0;
      }
    };
    const setOpacity = (layerId: string, value: number) => {
      try {
        if (map.getLayer(layerId)) {
          map.setPaintProperty(layerId, "raster-opacity", value);
        }
      } catch {
        // Ignore transient style teardown
      }
    };

    if (resolvedTheme !== "thermal") {
      safeRemove(layers["open-meteo"].srcId, layers["open-meteo"].layerId);
      safeRemove(layers.nasa.srcId, layers.nasa.layerId);
      setThermalStatus("idle");
      return;
    }

    let cancelled = false;
    let fadeRaf = 0;

    const crossFadeTo = (incomingKey: ThermalSource) => {
      const incoming = layers[incomingKey];
      const outgoingKey: ThermalSource = incomingKey === "nasa" ? "open-meteo" : "nasa";
      const outgoing = layers[outgoingKey];
      const startIn = getOpacity(incoming.layerId);
      const startOut = getOpacity(outgoing.layerId);
      const durationMs = 460;
      const startTime = performance.now();

      const step = (now: number) => {
        if (cancelled) return;
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        setOpacity(incoming.layerId, startIn + (incoming.targetOpacity - startIn) * eased);
        if (map.getLayer(outgoing.layerId)) {
          setOpacity(outgoing.layerId, startOut * (1 - eased));
        }
        if (rawT < 1) {
          fadeRaf = requestAnimationFrame(step);
        } else {
          safeRemove(outgoing.srcId, outgoing.layerId);
        }
      };
      fadeRaf = requestAnimationFrame(step);
    };

    const beforeLayer = map.getLayer("base-esri-dark-labels")
      ? "base-esri-dark-labels"
      : map.getLayer("country-borders-layer")
        ? "country-borders-layer"
        : undefined;

    if (activeThermalSource === "nasa") {
      try {
        const { srcId, layerId } = layers.nasa;
        if (!map.getSource(srcId)) {
          map.addSource(srcId, {
            type: "raster",
            tiles: [NASA_GIBS_LST_TILE_URL],
            tileSize: 256,
            maxzoom: 7,
            attribution: "NASA EOSDIS GIBS (VIIRS NOAA-20 LST)",
          });
          map.addLayer(
            {
              id: layerId,
              type: "raster",
              source: srcId,
              paint: {
                "raster-opacity": 0,
                "raster-fade-duration": 220,
                "raster-resampling": "linear",
              },
            },
            beforeLayer
          );
        }
        setThermalMeta(null);
        setThermalStatus("ready");
        crossFadeTo("nasa");
      } catch {
        setThermalStatus("error");
      }
      return () => {
        cancelled = true;
        if (fadeRaf) cancelAnimationFrame(fadeRaf);
      };
    }

    // Default: Open-Meteo live global temperature gradient via custom gd-thermal:// raster protocol
    ensureThermalProtocol();
    setThermalStatus("loading");
    const forceRefresh = thermalRetryTick !== thermalLastRetryRef.current;
    thermalLastRetryRef.current = thermalRetryTick;
    fetchOpenMeteoThermalGrid(forceRefresh)
      .then(({ meta, version }) => {
        if (cancelled || !mapRef.current || !readyRef.current) return;
        const { srcId, layerId } = layers["open-meteo"];
        if (!map.getSource(srcId)) {
          map.addSource(srcId, {
            type: "raster",
            tiles: [thermalOpenMeteoTileUrl(version)],
            tileSize: 256,
            maxzoom: 6,
            attribution: "Open-Meteo",
          });
          map.addLayer(
            {
              id: layerId,
              type: "raster",
              source: srcId,
              paint: {
                "raster-opacity": 0,
                "raster-fade-duration": 220,
                "raster-resampling": "linear",
              },
            },
            beforeLayer
          );
        } else {
          const existing = map.getSource(srcId) as maplibregl.RasterTileSource | undefined;
          if (forceRefresh && existing) {
            existing.setTiles([thermalOpenMeteoTileUrl(version)]);
          }
        }
        setThermalMeta(meta);
        setThermalStatus("ready");
        crossFadeTo("open-meteo");
      })
      .catch(() => {
        if (cancelled) return;
        safeRemove(layers["open-meteo"].srcId, layers["open-meteo"].layerId);
        setThermalStatus("error");
      });

    return () => {
      cancelled = true;
      if (fadeRaf) cancelAnimationFrame(fadeRaf);
    };
  }, [resolvedTheme, activeThermalSource, styleTick, thermalRetryTick]);

  // Tactical Mode: NASA VIIRS Black Marble Nighttime Lights (emerald-graded, smooth fade in/out)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const srcId = "tactical-night-src";
    const layerId = "tactical-night-layer";
    let cancelled = false;
    let fadeRaf = 0;

    const removeNight = () => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(srcId)) map.removeSource(srcId);
      } catch {
        // Safe teardown guard
      }
    };

    const getOpacity = (): number => {
      try {
        const val = map.getLayer(layerId)
          ? (map.getPaintProperty(layerId, "raster-opacity") as number | undefined)
          : 0;
        return typeof val === "number" && Number.isFinite(val) ? val : 0;
      } catch {
        return 0;
      }
    };

    const animateOpacity = (target: number, durationMs: number, removeAtEnd = false) => {
      const startVal = getOpacity();
      const startTime = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        try {
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, "raster-opacity", startVal + (target - startVal) * eased);
          }
        } catch {
          return;
        }
        if (rawT < 1) {
          fadeRaf = requestAnimationFrame(step);
        } else if (removeAtEnd) {
          removeNight();
        }
      };
      fadeRaf = requestAnimationFrame(step);
    };

    if (resolvedTheme !== "tactical") {
      removeNight();
      return;
    }

    if (!tacticalNight) {
      if (map.getLayer(layerId)) {
        animateOpacity(0, 380, true);
      }
      return () => {
        cancelled = true;
        if (fadeRaf) cancelAnimationFrame(fadeRaf);
      };
    }

    const beforeLayer = map.getLayer("theme-tint-layer")
      ? "theme-tint-layer"
      : map.getLayer("base-esri-dark-labels")
        ? "base-esri-dark-labels"
        : undefined;

    if (!map.getSource(srcId)) {
      try {
        map.addSource(srcId, {
          type: "raster",
          tiles: [NASA_BLACK_MARBLE_TILE_URL],
          tileSize: 256,
          maxzoom: 8,
          attribution: "NASA EOSDIS GIBS (VIIRS Black Marble)",
        });
        map.addLayer(
          {
            id: layerId,
            type: "raster",
            source: srcId,
            paint: {
              "raster-opacity": 0,
              "raster-hue-rotate": 96,
              "raster-saturation": 0.85,
              "raster-contrast": 0.42,
              "raster-brightness-min": 0,
              "raster-brightness-max": 0.96,
              "raster-fade-duration": 200,
            },
          },
          beforeLayer
        );
      } catch {
        // Ignore transient style state
      }
    }

    animateOpacity(0.92, 420, false);

    return () => {
      cancelled = true;
      if (fadeRaf) cancelAnimationFrame(fadeRaf);
    };
  }, [resolvedTheme, tacticalNight, styleTick]);

  // Tactical Mode: Live CelesTrak satellites + real Keplerian orbit ground tracks (CORS=*)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const satSrcId = "tactical-sats-src";
    const trackSrcId = "tactical-tracks-src";
    const layerIds = ["tactical-sats-label", "tactical-sats-core", "tactical-sats-glow", "tactical-orbits-line"];

    const cleanup = () => {
      try {
        for (const id of layerIds) {
          if (map.getLayer(id)) map.removeLayer(id);
        }
        if (map.getSource(satSrcId)) map.removeSource(satSrcId);
        if (map.getSource(trackSrcId)) map.removeSource(trackSrcId);
      } catch {
        // Safe teardown guard
      }
    };

    if (resolvedTheme !== "tactical" || !tacticalOrbits) {
      cleanup();
      if (resolvedTheme !== "tactical") setTacticalSatStatus("idle");
      return;
    }

    let cancelled = false;
    let intervalId: number | null = null;

    const onSatClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const p = f.properties || {};
      const coords = f.geometry.coordinates as [number, number];
      const name = sanitizeText(String(p.name || "Satellite"), 80);
      const group = p.group === "stations" ? "SPACE STATION" : "GPS CONSTELLATION";
      const html = `
        <div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.45;color:#ecfdf5;min-width:170px">
          <div style="font-weight:700;color:#6ee7b7;margin-bottom:2px">${name}</div>
          <div style="font-size:9px;color:#a7f3d0;letter-spacing:0.08em;margin-bottom:4px">${group} · NORAD ${Number(p.noradId) || "-"}</div>
          <div>ALT: <strong>${Number(p.altKm) || 0} km</strong></div>
          <div>VEL: <strong>${Number(p.speedKmh) || 0} km/h</strong></div>
          <div>PERIOD: <strong>${Number(p.periodMin) || 0} min</strong></div>
        </div>
      `;
      popupRef.current?.setLngLat(coords).setHTML(html).addTo(map);
    };
    const onEnter = () => { map.getCanvas().style.cursor = "pointer"; };
    const onLeave = () => { map.getCanvas().style.cursor = ""; };

    const updatePositions = () => {
      const sats = tacticalSatsRef.current;
      if (!sats.length) return;
      const { pointsFC, tracksFC } = buildTacticalSatGeoJson(sats, Date.now());
      const sSrc = map.getSource(satSrcId) as maplibregl.GeoJSONSource | undefined;
      const tSrc = map.getSource(trackSrcId) as maplibregl.GeoJSONSource | undefined;
      if (sSrc) sSrc.setData(pointsFC);
      if (tSrc) tSrc.setData(tracksFC);
    };

    setTacticalSatStatus("loading");
    fetchCelesTrakCatalog()
      .then((sats) => {
        if (cancelled || !mapRef.current || !readyRef.current) return;
        tacticalSatsRef.current = sats;
        const stationsCount = sats.filter((s) => s.group === "stations").length;
        setTacticalSatCounts({ total: sats.length, stations: stationsCount });

        const { pointsFC, tracksFC } = buildTacticalSatGeoJson(sats, Date.now());
        if (!map.getSource(trackSrcId)) {
          map.addSource(trackSrcId, { type: "geojson", data: tracksFC });
        }
        if (!map.getSource(satSrcId)) {
          map.addSource(satSrcId, { type: "geojson", data: pointsFC });
        }
        if (!map.getLayer("tactical-orbits-line")) {
          map.addLayer({
            id: "tactical-orbits-line",
            type: "line",
            source: trackSrcId,
            paint: {
              "line-color": [
                "case",
                ["==", ["get", "group"], "stations"],
                "rgba(110, 231, 183, 0.72)",
                "rgba(16, 185, 129, 0.34)",
              ],
              "line-width": [
                "case",
                ["==", ["get", "group"], "stations"],
                1.35,
                0.85,
              ],
              "line-dasharray": [2, 2],
              "line-opacity": 0,
              "line-opacity-transition": { duration: 360, delay: 0 },
            },
          });
        }
        if (!map.getLayer("tactical-sats-glow")) {
          map.addLayer({
            id: "tactical-sats-glow",
            type: "circle",
            source: satSrcId,
            paint: {
              "circle-radius": ["case", ["==", ["get", "group"], "stations"], 9, 6],
              "circle-color": ["case", ["==", ["get", "group"], "stations"], "#6ee7b7", "#10b981"],
              "circle-opacity": 0,
              "circle-opacity-transition": { duration: 360, delay: 0 },
            },
          });
        }
        if (!map.getLayer("tactical-sats-core")) {
          map.addLayer({
            id: "tactical-sats-core",
            type: "circle",
            source: satSrcId,
            paint: {
              "circle-radius": ["case", ["==", ["get", "group"], "stations"], 4, 2.8],
              "circle-color": ["case", ["==", ["get", "group"], "stations"], "#ecfdf5", "#34d399"],
              "circle-stroke-color": "#064e3b",
              "circle-stroke-width": 1.2,
              "circle-opacity": 0,
              "circle-stroke-opacity": 0,
              "circle-opacity-transition": { duration: 360, delay: 0 },
              "circle-stroke-opacity-transition": { duration: 360, delay: 0 },
            },
          });
        }
        if (!map.getLayer("tactical-sats-label")) {
          map.addLayer({
            id: "tactical-sats-label",
            type: "symbol",
            source: satSrcId,
            filter: ["==", ["get", "group"], "stations"],
            layout: {
              "text-font": ["Noto Sans Bold"],
              "text-field": ["get", "name"],
              "text-size": 9.5,
              "text-offset": [0, 1.1],
              "text-anchor": "top",
              "text-allow-overlap": false,
            },
            paint: {
              "text-color": "#a7f3d0",
              "text-halo-color": "#022c22",
              "text-halo-width": 1.2,
              "text-opacity": 0,
              "text-opacity-transition": { duration: 360, delay: 0 },
            },
          });
        }
        requestAnimationFrame(() => {
          if (cancelled || !mapRef.current) return;
          try {
            if (map.getLayer("tactical-orbits-line")) map.setPaintProperty("tactical-orbits-line", "line-opacity", 1);
            if (map.getLayer("tactical-sats-glow")) map.setPaintProperty("tactical-sats-glow", "circle-opacity", 0.25);
            if (map.getLayer("tactical-sats-core")) {
              map.setPaintProperty("tactical-sats-core", "circle-opacity", 1);
              map.setPaintProperty("tactical-sats-core", "circle-stroke-opacity", 1);
            }
            if (map.getLayer("tactical-sats-label")) map.setPaintProperty("tactical-sats-label", "text-opacity", 1);
          } catch {
            // Safe teardown guard
          }
        });

        map.on("click", "tactical-sats-core", onSatClick);
        map.on("mouseenter", "tactical-sats-core", onEnter);
        map.on("mouseleave", "tactical-sats-core", onLeave);
        setTacticalSatStatus("ready");
        intervalId = window.setInterval(
          () => {
            if (!document.hidden) updatePositions();
          },
          getTierLimits(tierRef.current).satPollMs
        );
      })
      .catch(() => {
        if (!cancelled) setTacticalSatStatus("error");
      });

    return () => {
      cancelled = true;
      if (intervalId !== null) window.clearInterval(intervalId);
      try {
        map.off("click", "tactical-sats-core", onSatClick);
        map.off("mouseenter", "tactical-sats-core", onEnter);
        map.off("mouseleave", "tactical-sats-core", onLeave);
      } catch {
        // Ignore teardown
      }
      cleanup();
    };
  }, [resolvedTheme, tacticalOrbits, styleTick]);

  // Tactical Mode: adsb.lol military/unfiltered aircraft via FastAPI backend proxy (/api/tactical/aircraft)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const srcId = "tactical-milair-src";
    const layerIds = ["tactical-milair-label", "tactical-milair-circle"];

    const cleanup = () => {
      try {
        for (const id of layerIds) {
          if (map.getLayer(id)) map.removeLayer(id);
        }
        if (map.getSource(srcId)) map.removeSource(srcId);
      } catch {
        // Safe teardown guard
      }
    };

    if (resolvedTheme !== "tactical" || !tacticalMilAir) {
      cleanup();
      setTacticalAirStatus("idle");
      setTacticalAirCount(0);
      return;
    }

    let cancelled = false;
    let intervalId: number | null = null;

    const onAcClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const p = f.properties || {};
      const coords = f.geometry.coordinates as [number, number];
      const cs = sanitizeText(String(p.callsign || p.hex || "AIRCRAFT"), 24);
      const reg = sanitizeText(String(p.reg || "—"), 20);
      const acType = sanitizeText(String(p.type || "—"), 16);
      const hex = sanitizeText(String(p.hex || "—"), 16);
      const alt = p.altFt != null ? `${Number(p.altFt).toLocaleString()} ft` : "—";
      const gs = p.gsKt != null ? `${Number(p.gsKt)} kt` : "—";
      const trk = p.trackDeg != null ? `${Number(p.trackDeg)}°` : "—";
      const html = `
        <div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.45;color:#fef3c7;min-width:165px">
          <div style="font-weight:700;color:#fcd34d;margin-bottom:2px">${cs}</div>
          <div style="font-size:9px;color:#fde68a;letter-spacing:0.08em;margin-bottom:4px">ADSB.LOL MIL · ${hex}</div>
          <div>TYPE: <strong>${acType}</strong> · REG: <strong>${reg}</strong></div>
          <div>ALT: <strong>${alt}</strong> · SPD: <strong>${gs}</strong></div>
          <div>HDG: <strong>${trk}</strong></div>
        </div>
      `;
      popupRef.current?.setLngLat(coords).setHTML(html).addTo(map);
    };
    const onEnter = () => { map.getCanvas().style.cursor = "pointer"; };
    const onLeave = () => { map.getCanvas().style.cursor = ""; };

    const loadAircraft = async () => {
      setTacticalAirStatus((prev) => (prev === "ready" ? prev : "loading"));
      const res = await fetchTacticalAircraft();
      if (cancelled || !mapRef.current || !readyRef.current) return;
      if (res.status !== "ok") {
        setTacticalAirStatus(res.status);
        setTacticalAirCount(0);
        return;
      }
      setTacticalAirCount(res.items.length);
      const fc: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: res.items.map((a) => ({
          type: "Feature",
          properties: {
            hex: a.hex,
            callsign: a.callsign || a.hex,
            reg: a.reg,
            type: a.type,
            altFt: a.altFt,
            gsKt: a.gsKt,
            trackDeg: a.trackDeg,
          },
          geometry: { type: "Point", coordinates: [a.lon, a.lat] },
        })),
      };
      const existing = map.getSource(srcId) as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(fc);
      } else {
        map.addSource(srcId, { type: "geojson", data: fc });
        map.addLayer({
          id: "tactical-milair-circle",
          type: "circle",
          source: srcId,
          paint: {
            "circle-radius": 4.2,
            "circle-color": "#fbbf24",
            "circle-stroke-color": "#022c22",
            "circle-stroke-width": 1.3,
          },
        });
        map.addLayer({
          id: "tactical-milair-label",
          type: "symbol",
          source: srcId,
          minzoom: 3.5,
          layout: {
            "text-font": ["Noto Sans Bold"],
            "text-field": ["get", "callsign"],
            "text-size": 9,
            "text-offset": [0, 0.9],
            "text-anchor": "top",
          },
          paint: {
            "text-color": "#fde68a",
            "text-halo-color": "#09090b",
            "text-halo-width": 1,
          },
        });
        map.on("click", "tactical-milair-circle", onAcClick);
        map.on("mouseenter", "tactical-milair-circle", onEnter);
        map.on("mouseleave", "tactical-milair-circle", onLeave);
      }
      setTacticalAirStatus("ready");
    };

    loadAircraft();
    intervalId = window.setInterval(
      () => {
        if (!document.hidden) loadAircraft();
      },
      getTierLimits(tierRef.current).milAirPollMs
    );

    return () => {
      cancelled = true;
      if (intervalId !== null) window.clearInterval(intervalId);
      try {
        map.off("click", "tactical-milair-circle", onAcClick);
        map.off("mouseenter", "tactical-milair-circle", onEnter);
        map.off("mouseleave", "tactical-milair-circle", onLeave);
      } catch {
        // Ignore teardown
      }
      cleanup();
    };
  }, [resolvedTheme, tacticalMilAir, styleTick]);

  // Highlighted country border & sweep geofence
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const hSrc = map.getSource("highlight-src") as maplibregl.GeoJSONSource | undefined;
    if (hSrc) {
      hSrc.setData(
        highlightCountry
          ? { type: "FeatureCollection", features: [highlightCountry] }
          : emptyFC()
      );
    }

    const swSrc = map.getSource("sweep-src") as maplibregl.GeoJSONSource | undefined;
    if (swSrc) {
      swSrc.setData(
        sweepCircle
          ? {
              type: "FeatureCollection",
              features: [buildGeofencePolygon(sweepCircle.lat, sweepCircle.lon, sweepCircle.radiusKm || 50)],
            }
          : emptyFC()
      );
    }
  }, [highlightCountry, sweepCircle, styleTick]);

  // Update all GPU GeoJSON layer sources (diffed per source so changing one layer never rebuilds the others)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const prev = prevGeoDepsRef.current;
    const styleChanged = prev.__styleTick !== styleTick;
    prev.__styleTick = styleTick;

    const setData = (id: string, features: GeoJSON.Feature[]) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData({ type: "FeatureCollection", features });
    };

    const changed = (key: string, val: unknown) => {
      if (!styleChanged && prev[key] === val) return false;
      prev[key] = val;
      return true;
    };

    if (changed("cables", cables)) {
      setData(
        "cables-src",
        cables.map((c) => ({
          type: "Feature",
          properties: { color: c.color || "#38bdf8", label: sanitizeText(c.name, 160) },
          geometry: {
            type: "LineString",
            coordinates: c.coords.map((pt) => [pt[1], pt[0]]),
          },
        }))
      );
    }

    if (changed("weatherGrid", weatherGrid)) {
      setData(
        "wind-src",
        weatherGrid
          .filter((w) => Number.isFinite(Number(w.wind_kmh)) && Number.isFinite(Number(w.wind_dir_deg)))
          .map((w) => {
            const spd = Number(w.wind_kmh);
            const fromDeg = Number(w.wind_dir_deg);
            const towardRad = (((fromDeg + 180) % 360) * Math.PI) / 180;
            const lenDeg = Math.min(8.0, Math.max(2.6, 2.2 + spd * 0.14));
            const endLat = Math.max(-82, Math.min(82, w.lat + Math.cos(towardRad) * lenDeg));
            const cosLat = Math.max(0.25, Math.cos((w.lat * Math.PI) / 180));
            const endLng = w.lon + (Math.sin(towardRad) * lenDeg) / cosLat;
            return {
              type: "Feature",
              properties: {
                color: windHex(spd),
                label: sanitizeText(
                  `${sanitizeText(w.city, 80)}: ${w.temp_c ?? "?"}°C · ${spd} km/h · ${w.precip_mm ?? 0}mm`,
                  200
                ),
              },
              geometry: {
                type: "LineString",
                coordinates: [
                  [w.lon, w.lat],
                  [endLng, endLat],
                ],
              },
            };
          })
      );
    }

    const arcsDirty =
      styleChanged ||
      prev.__pred !== predictions ||
      prev.__actual !== actual ||
      prev.__confArcs !== showConfidenceArcs ||
      prev.__ruler !== rulerPoints ||
      prev.__recon !== reconArc;
    if (arcsDirty) {
      prev.__pred = predictions;
      prev.__actual = actual;
      prev.__confArcs = showConfidenceArcs;
      prev.__ruler = rulerPoints;
      prev.__recon = reconArc;
      const arcFeatures: GeoJSON.Feature[] = [];
      if (actual && predictions.length > 0) {
        arcFeatures.push({
          type: "Feature",
          properties: { color: "#10b981", width: 2.2 },
          geometry: {
            type: "LineString",
            coordinates: greatCircleLine(predictions[0].lat, predictions[0].lon, actual.lat, actual.lon),
          },
        });
      }
      if (showConfidenceArcs && predictions.length > 1) {
        for (let i = 0; i < predictions.length - 1; i++) {
          arcFeatures.push({
            type: "Feature",
            properties: { color: "#38bdf8", width: 1.8 },
            geometry: {
              type: "LineString",
              coordinates: greatCircleLine(
                predictions[i].lat,
                predictions[i].lon,
                predictions[i + 1].lat,
                predictions[i + 1].lon
              ),
            },
          });
        }
      }
      if (rulerPoints.length === 2) {
        arcFeatures.push({
          type: "Feature",
          properties: { color: "#f59e0b", width: 2.4 },
          geometry: {
            type: "LineString",
            coordinates: greatCircleLine(
              rulerPoints[0].lat,
              rulerPoints[0].lon,
              rulerPoints[1].lat,
              rulerPoints[1].lon
            ),
          },
        });
      }
      if (reconArc) {
        arcFeatures.push({
          type: "Feature",
          properties: { color: "#a78bfa", width: 2.4 },
          geometry: {
            type: "LineString",
            coordinates: greatCircleLine(
              reconArc.startLat,
              reconArc.startLng,
              reconArc.endLat,
              reconArc.endLng
            ),
          },
        });
      }
      setData("arcs-src", arcFeatures);
    }

    if (changed("reconArc", reconArc)) {
      setData(
        "recon-src",
        reconArc
          ? [
              {
                type: "Feature",
                properties: {
                  label: sanitizeText(
                    `Recon Host: ${sanitizeText(reconArc.label, 120) || "Target Server"}`,
                    160
                  ),
                },
                geometry: { type: "Point", coordinates: [reconArc.endLng, reconArc.endLat] },
              },
            ]
          : []
      );
    }

    if (changed("heatmapPoints", heatmapPoints)) {
      setData(
        "heatmap-src",
        heatmapPoints.map((pt) => ({
          type: "Feature",
          properties: { label: `Saved scan: ${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}` },
          geometry: { type: "Point", coordinates: [pt.lon, pt.lat] },
        }))
      );
    }

    if (changed("countries", countries)) {
      setData(
        "countries-src",
        countries.map((c) => {
          const pop = Number(c.population) || 100000;
          const radius = Math.min(7.5, Math.max(3.2, 1.5 + Math.log10(Math.max(1000, pop)) * 0.62));
          const safeCap = sanitizeText(c.capital, 100);
          return {
            type: "Feature",
            properties: {
              iso2: c.iso2,
              radius,
              label: sanitizeText(
                `${sanitizeText(c.flag_emoji, 16)} ${sanitizeText(c.name, 100)}${safeCap ? " — " + safeCap : ""} (click to inspect)`,
                220
              ),
            },
            geometry: { type: "Point", coordinates: [c.lon, c.lat] },
          };
        })
      );
    }

    if (changed("hubs", hubs)) {
      setData(
        "hubs-src",
        hubs.map((h) => ({
          type: "Feature",
          properties: {
            kind: h.kind,
            label: sanitizeText(`${h.kind === "port" ? "⚓" : "✈"} ${sanitizeText(h.name, 120)}`, 160),
          },
          geometry: { type: "Point", coordinates: [h.lon, h.lat] },
        }))
      );
    }

    if (changed("capitals", capitals)) {
      setData(
        "capitals-src",
        capitals.map((c) => ({
          type: "Feature",
          properties: {
            label: sanitizeText(`★ ${sanitizeText(c.city, 100)}, ${sanitizeText(c.country, 100)}`, 200),
          },
          geometry: { type: "Point", coordinates: [c.lon, c.lat] },
        }))
      );
    }

    if (changed("maritime", maritime)) {
      setData(
        "maritime-src",
        maritime.map((m) => ({
          type: "Feature",
          properties: {
            label: sanitizeText(
              `⚓ ${sanitizeText(m.name, 120)} (${sanitizeText(m.kind, 40)} · ${sanitizeText(m.source, 60) || "curated"})`,
              220
            ),
          },
          geometry: { type: "Point", coordinates: [m.lon, m.lat] },
        }))
      );
    }

    if (changed("earthquakes", earthquakes)) {
      setData(
        "earthquakes-src",
        earthquakes.map((eq) => {
          const mag = Number(eq.mag) || 4.5;
          return {
            type: "Feature",
            properties: {
              radius: Math.min(12, Math.max(4.5, (mag - 3.5) * 2.5)),
              label: sanitizeText(`M${eq.mag ?? "?"} — ${sanitizeText(eq.place, 160)}`, 200),
            },
            geometry: { type: "Point", coordinates: [eq.lon, eq.lat] },
          };
        })
      );
    }

    if (changed("wildfires", wildfires)) {
      setData(
        "wildfires-src",
        wildfires.map((ev) => ({
          type: "Feature",
          properties: {
            label: sanitizeText(`${sanitizeText(ev.category, 60)}: ${sanitizeText(ev.title, 160)}`, 220),
          },
          geometry: { type: "Point", coordinates: [ev.lon, ev.lat] },
        }))
      );
    }

    if (changed("news", news)) {
      setData(
        "news-src",
        news.map((n) => ({
          type: "Feature",
          properties: { label: sanitizeText(`${sanitizeText(n.name, 180)} (${n.count})`, 220) },
          geometry: { type: "Point", coordinates: [n.lon, n.lat] },
        }))
      );
    }

    if (changed("rulerPoints", rulerPoints)) {
      setData(
        "ruler-src",
        rulerPoints.map((pt, idx) => ({
          type: "Feature",
          properties: { label: `Ruler ${idx === 0 ? "A" : "B"}` },
          geometry: { type: "Point", coordinates: [pt.lon, pt.lat] },
        }))
      );
    }
  }, [
    predictions,
    actual,
    earthquakes,
    wildfires,
    news,
    cables,
    hubs,
    capitals,
    countries,
    maritime,
    weatherGrid,
    heatmapPoints,
    showConfidenceArcs,
    rulerPoints,
    reconArc,
    styleTick,
  ]);

  // Off-main-thread Web Worker for flight culling, sanitization & GeoJSON building
  // (keeps main thread free for 60 FPS rotation; zooms show 100% of visible aircraft)
  useEffect(() => {
    const workerUrl = resolveFlightsWorkerUrl();
    if (!workerUrl || typeof Worker === "undefined") return;
    let worker: Worker | null = null;
    try {
      worker = new Worker(workerUrl);
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data;
        if (!msg || !msg.fc || msg.requestId !== flightReqIdRef.current) return;
        const map = mapRef.current;
        if (!map || !readyRef.current) return;
        const src = map.getSource("flights-src") as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(msg.fc);
      };
      flightsWorkerRef.current = worker;
    } catch {
      flightsWorkerRef.current = null;
    }
    return () => {
      if (worker) worker.terminate();
      flightsWorkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const sendFlightsToMap = (pushData: boolean) => {
      const map = mapRef.current;
      if (!map || !readyRef.current) return;
      const src = map.getSource("flights-src") as maplibregl.GeoJSONSource | undefined;
      if (!src) return;

      const c = map.getCenter();
      const b = map.getBounds();
      const rawW = b.getWest();
      const rawE = b.getEast();
      const spansSeam = rawE - rawW >= 350 || rawW < -180 || rawE > 180;
      const view = {
        isGlobe: mapModeRef.current !== "2d",
        zoom: map.getZoom(),
        center: [c.lng, c.lat] as [number, number],
        bounds: [
          spansSeam ? -180 : Math.max(-180, Math.min(180, rawW)),
          Math.max(-90, Math.min(90, b.getSouth())),
          spansSeam ? 180 : Math.max(-180, Math.min(180, rawE)),
          Math.max(-90, Math.min(90, b.getNorth())),
        ] as [number, number, number, number],
      };

      const maxGlobal = Number.isFinite(tierLimits.maxFlights)
        ? tierLimits.maxFlights
        : 1_000_000;

      const worker = flightsWorkerRef.current;
      if (worker) {
        const reqId = ++flightReqIdRef.current;
        worker.postMessage({
          type: pushData ? "setFlights" : "cull",
          requestId: reqId,
          flights: pushData ? flights : undefined,
          view,
          maxGlobal,
        });
        return;
      }

      // Inline fallback if Worker API unavailable
      const renderFlights =
        view.zoom >= 4.2 || !Number.isFinite(tierLimits.maxFlights)
          ? flights
          : downsampleFlightsForLite(flights, tierLimits.maxFlights);
      src.setData({
        type: "FeatureCollection",
        features: renderFlights
          .filter((f) => Number.isFinite(Number(f.lat)) && Number.isFinite(Number(f.lon)))
          .map((f) => {
            const cat: FlightCategory = (f.category || "commercial") as FlightCategory;
            const meta = FLIGHT_CATEGORY_META[cat] || FLIGHT_CATEGORY_META.commercial;
            const track = Number.isFinite(Number(f.track)) ? Number(f.track) : 0;
            const altFt = Math.round((Number(f.altitude_m) || 0) * 3.28084);
            const spdKt = Math.round((Number(f.velocity_ms) || 0) * 1.94384);
            const typeStr = f.aircraft_type ? ` · ${sanitizeText(f.aircraft_type, 12)}` : "";
            const flag = iso2ToFlag(f.country_iso);
            const countryStr = f.country
              ? ` · ${flag ? `${flag} ` : ""}${sanitizeText(f.country, 40)}`
              : "";
            const statusStr = f.status_label
              ? ` · ${sanitizeText(f.status_label, 18)}`
              : f.on_ground
                ? " · ON GROUND"
                : " · CRUISING";
            const sqkStr = f.emergency && f.squawk ? ` · SQK ${sanitizeText(f.squawk, 6)}` : "";
            const altLabel = f.on_ground ? "GND" : `${altFt.toLocaleString()} ft`;
            return {
              type: "Feature",
              properties: {
                id: flightKey(f),
                icon: getFlightIcon(cat),
                track,
                emergency: Boolean(f.emergency),
                label: sanitizeText(
                  `✈ ${sanitizeText(f.callsign || f.id || "FLIGHT", 28)} [${meta.label}${typeStr}]${countryStr}${statusStr} · ${altLabel} · ${spdKt} kt · ${Math.round(track)}°${sqkStr}`,
                  240
                ),
              },
              geometry: { type: "Point", coordinates: [f.lon, f.lat] },
            };
          }),
      });
    };

    flightFlushRef.current = () => sendFlightsToMap(false);
    sendFlightsToMap(true);
  }, [flights, tierLimits.maxFlights, mapMode, styleTick]);

  // Selection ring highlight for currently inspected aircraft
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource("flights-selected-src") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const selected = selectedFlightId ? flightsByIdRef.current.get(selectedFlightId) : null;
    if (!selected) {
      src.setData(emptyFC());
      return;
    }
    const cat: FlightCategory = (selected.category || "commercial") as FlightCategory;
    const meta = FLIGHT_CATEGORY_META[cat] || FLIGHT_CATEGORY_META.commercial;
    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { color: selected.emergency ? "#ef4444" : meta.color },
          geometry: { type: "Point", coordinates: [selected.lon, selected.lat] },
        },
      ],
    });
  }, [selectedFlightId, flights, styleTick]);

  // Dedicated GPU GeoJSON sync for 25k+ global CCTV dots (never re-runs on ruler/selection edits)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource("cctv-src") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: cctv.map((cam) => {
        const cid = cam.id || `${cam.lat.toFixed(4)}-${cam.lon.toFixed(4)}`;
        const safeName = sanitizeText(cam.name, 140) || "Camera";
        const safeCity = sanitizeText(cam.city, 80);
        const safeCountry = sanitizeText(cam.country, 80);
        const safeSource = sanitizeText(cam.source, 60) || "public";
        const place = [safeCity, safeCountry].filter(Boolean).join(", ");
        const badge =
          cam.media_type === "hls"
            ? "HLS"
            : cam.media_type === "mp4"
              ? "MP4"
              : cam.media_type === "mjpeg"
                ? "MJPEG"
                : cam.preview_url
                  ? "LIVE"
                  : "LINK";
        return {
          type: "Feature",
          properties: {
            id: cid,
            label: sanitizeText(
              `${safeName}${place ? ` · ${place}` : ""} [${badge} · ${safeSource}]`,
              240
            ),
          },
          geometry: { type: "Point", coordinates: [cam.lon, cam.lat] },
        };
      }),
    });
  }, [cctv, styleTick]);

  // Dedicated highlight ring sync for open Camera Wall feeds (up to 8)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource("cctv-selected-src") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const selectedFeatures: GeoJSON.Feature[] = [];
    selectedCctvIds.forEach((cid, idx) => {
      const cam = cctvByIdRef.current.get(cid);
      if (!cam) return;
      selectedFeatures.push({
        type: "Feature",
        properties: { id: cid, slot: String(idx + 1) },
        geometry: { type: "Point", coordinates: [cam.lon, cam.lat] },
      });
    });
    src.setData({ type: "FeatureCollection", features: selectedFeatures });
  }, [selectedCctvIds, cctv, styleTick]);

  // Interactive HTML Markers (Predictions, Actual Pin, Satellites — 5k+ CCTV uses GPU GeoJSON)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    predictions.forEach((p) => {
      const el = document.createElement("div");
      const pct = (p.probability * 100).toFixed(1);
      if (p.rank === 1) {
        const pin = document.createElement("div");
        pin.className = "pulse-pin";
        pin.setAttribute("title", `#1 Prediction (${pct}%)`);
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
        pin.setAttribute("title", `#${p.rank} Prediction (${pct}%)`);
        pin.textContent = String(p.rank);
        el.appendChild(pin);
      }
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map)
      );
    });

    if (
      refinedPin &&
      Number.isFinite(refinedPin.lat) &&
      Number.isFinite(refinedPin.lon)
    ) {
      const el = document.createElement("div");
      const badge = document.createElement("div");
      badge.style.padding = "2px 6px";
      badge.style.borderRadius = "999px";
      badge.style.background = "rgba(16, 185, 129, 0.92)";
      badge.style.border = "1.5px solid #d1fae5";
      badge.style.color = "#052e16";
      badge.style.fontFamily = "ui-monospace,monospace";
      badge.style.fontSize = "9px";
      badge.style.fontWeight = "700";
      badge.style.boxShadow = "0 0 12px rgba(16, 185, 129, 0.65)";
      badge.style.whiteSpace = "nowrap";
      badge.textContent = "VLM";
      badge.setAttribute(
        "title",
        sanitizeText(refinedPin.label || "Vision API refined location", 160)
      );
      el.appendChild(badge);
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([refinedPin.lon, refinedPin.lat])
          .addTo(map)
      );
    }

    if (actual) {
      const el = document.createElement("div");
      const pin = document.createElement("div");
      pin.className = "actual-pin";
      pin.setAttribute("title", "Actual Location");
      el.appendChild(pin);
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([actual.lon, actual.lat]).addTo(map)
      );
    }

    satellites.forEach((sat) => {
      const el = document.createElement("div");
      const safeSatName = sanitizeText(sat.name, 120) || "SAT";
      const safeSatSource = sanitizeText(sat.source, 60) || "live";
      const isIss = safeSatName.includes("ISS");
      const border = isIss ? "#38bdf8" : "#71717a";
      const label = isIss ? "ISS" : safeSatName.slice(0, 6);
      const altText = Number.isFinite(Number(sat.altitude_km)) ? String(sat.altitude_km) : "?";
      const badge = document.createElement("div");
      badge.style.padding = "1px 5px";
      badge.style.borderRadius = "4px";
      badge.style.background = "#09090b";
      badge.style.border = `1px solid ${border}`;
      badge.style.color = "#e4e4e7";
      badge.style.fontFamily = "ui-monospace,monospace";
      badge.style.fontSize = "8px";
      badge.style.fontWeight = "600";
      badge.style.whiteSpace = "nowrap";
      badge.setAttribute("title", `${safeSatName} (${altText} km alt · ${safeSatSource})`);
      badge.textContent = label;
      el.appendChild(badge);
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([sat.lon, sat.lat]).addTo(map)
      );
    });
  }, [predictions, refinedPin, actual, satellites, styleTick]);

  // OSIRIS-style floating live snapshot bubbles anchored to up to 6 visible cams at city zoom
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !showCctvPreviews || cctv.length === 0) {
      setPreviewCards([]);
      return;
    }

    let rafId = 0;
    const recompute = () => {
      rafId = 0;
      if (!showCctvPreviewsRef.current || map.getZoom() < 11.2) {
        setPreviewCards([]);
        return;
      }
      const bounds = map.getBounds();
      const canvas = map.getCanvas();
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const placed: { cam: CctvFeed; x: number; y: number }[] = [];
      for (const cam of cctvRef.current) {
        const safePreview = safeHttpUrl(cam.preview_url);
        if (!safePreview) {
          continue;
        }
        if (!bounds.contains([cam.lon, cam.lat])) continue;
        const pt = map.project([cam.lon, cam.lat]);
        if (pt.x < 70 || pt.x > w - 70 || pt.y < 120 || pt.y > h - 80) continue;
        const tooClose = placed.some(
          (p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 145
        );
        if (tooClose) continue;
        placed.push({ cam, x: Math.round(pt.x), y: Math.round(pt.y) });
        if (placed.length >= getTierLimits(tierRef.current).maxCctvPreviews) break;
      }
      setPreviewCards(placed);
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(recompute);
    };

    recompute();
    map.on("move", schedule);
    map.on("zoom", schedule);
    map.on("moveend", schedule);

    const refreshTimer = setInterval(() => {
      if (!document.hidden) setPreviewNonce(Math.floor(Date.now() / 15000));
    }, 15000);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      clearInterval(refreshTimer);
      map.off("move", schedule);
      map.off("zoom", schedule);
      map.off("moveend", schedule);
    };
  }, [showCctvPreviews, cctv, styleTick]);

  // Smooth flyTo on Search, URL params, News clicks, or Country selection
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !flyTarget) return;
    const z =
      flyTarget.zoom ??
      (flyTarget.altitude !== undefined
        ? Math.max(2, Math.min(14, 2.2 / Math.max(0.16, flyTarget.altitude)))
        : 5);
    map.flyTo({ center: [flyTarget.lng, flyTarget.lat], zoom: z, speed: 1.25 });
  }, [flyTarget, styleTick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || predictions.length === 0 || loading) return;
    map.flyTo({ center: [predictions[0].lon, predictions[0].lat], zoom: 5.5, speed: 1.2 });
  }, [predictions, loading]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !selectedRank) return;
    const t = predictions.find((p) => p.rank === selectedRank);
    if (t) {
      map.flyTo({ center: [t.lon, t.lat], zoom: 7.5, speed: 1.3 });
    }
  }, [selectedRank, predictions]);

  const zoomStep = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    const minZ = map.getMinZoom();
    map.easeTo({ zoom: Math.max(minZ, Math.min(18, map.getZoom() + delta)), duration: 240 });
  };

  return (
    <div
      className="relative h-full w-full"
      style={{ ["--map-ctrl-right" as string]: `${dockRightOffset + 8}px` }}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* OSIRIS-style city-zoom floating CCTV live preview bubbles (max 6 visible) */}
      {showCctvPreviews && previewCards.length > 0 && (
        <div className="pointer-events-none fixed inset-0 z-[950] overflow-hidden">
          {previewCards.map(({ cam, x, y }) => {
            const safePreview = safeHttpUrl(cam.preview_url);
            if (!safePreview) return null;
            const cid = cam.id || `${cam.lat.toFixed(4)}-${cam.lon.toFixed(4)}`;
            const safeCamName = sanitizeText(cam.name, 140) || "Camera";
            const isMp4 = cam.media_type === "mp4" || Boolean(cam.stream_url?.toLowerCase().includes(".mp4"));
            const isMjpeg = cam.media_type === "mjpeg";
            const imgSrc = isMjpeg
              ? safePreview
              : `${safePreview}${safePreview.includes("?") ? "&" : "?"}_t=${previewNonce}`;
            return (
              <button
                key={cid}
                type="button"
                onClick={() => onSelectCctvRef.current?.(cam)}
                style={{ left: x, top: y }}
                title={`Open ${safeCamName} in Camera Wall`}
                className="pointer-events-auto group absolute w-[132px] -translate-x-1/2 -translate-y-[calc(100%+12px)] overflow-hidden rounded-lg border border-emerald-500/55 bg-zinc-950/95 text-left shadow-[0_8px_24px_rgba(0,0,0,0.75)] backdrop-blur-sm transition hover:z-20 hover:scale-105 hover:border-amber-400"
              >
                <div className="relative h-[74px] w-full overflow-hidden bg-black">
                  <span className="pointer-events-none absolute left-1 top-1 z-10 h-2 w-2 border-l border-t border-emerald-400/80" />
                  <span className="pointer-events-none absolute right-1 top-1 z-10 h-2 w-2 border-r border-t border-emerald-400/80" />
                  <span className="pointer-events-none absolute bottom-1 left-1 z-10 h-2 w-2 border-b border-l border-emerald-400/80" />
                  <span className="pointer-events-none absolute bottom-1 right-1 z-10 h-2 w-2 border-b border-r border-emerald-400/80" />
                  <div
                    className="pointer-events-none absolute inset-0 z-10 opacity-20"
                    style={{
                      backgroundImage:
                        "repeating-linear-gradient(0deg, rgba(0,0,0,0.5) 0px, rgba(0,0,0,0.5) 1px, transparent 1px, transparent 3px)",
                    }}
                  />
                  <span className="absolute left-1.5 top-1 z-20 flex items-center gap-1 rounded bg-black/75 px-1 py-[1px] font-mono text-[7px] font-bold uppercase tracking-wider text-zinc-100">
                    <span className="h-1 w-1 animate-pulse rounded-full bg-red-500" />
                    {isMp4 ? "MP4" : isMjpeg ? "MJPEG" : "LIVE"}
                  </span>
                  <img
                    src={imgSrc}
                    alt={safeCamName}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="truncate border-t border-emerald-500/25 bg-zinc-950 px-1.5 py-0.5 font-mono text-[7.5px] uppercase tracking-wide text-emerald-200 group-hover:text-amber-200">
                  {safeCamName}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Bottom-left Tactical live intel HUD + smooth soft-glass switches */}
      {resolvedTheme === "tactical" && (() => {
        const tacBoxWidth =
          tacticalOrbits && tacticalMilAir ? 314 : tacticalMilAir ? 216 : 206;
        const statusSummary =
          !tacticalOrbits && !tacticalMilAir
            ? tacticalNight
              ? "Night lights & borders"
              : "Borders only"
            : null;
        return (
          <div
            style={{ left: dockLeftOffset + 10 }}
            className="pointer-events-none fixed bottom-14 z-[1001] flex max-w-[calc(100vw-84px)] flex-wrap items-end gap-2 transition-[left] duration-300"
          >
            <div
              style={{ width: tacBoxWidth }}
              className="gd-liquid-glass pointer-events-auto relative flex flex-col gap-1 rounded-2xl px-3 py-2 font-mono transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              <div className="relative z-10 flex items-center gap-2 whitespace-nowrap">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-300 ${
                    tacticalSatStatus === "loading" || tacticalAirStatus === "loading"
                      ? "animate-pulse bg-emerald-400"
                      : tacticalSatStatus === "error"
                        ? "bg-red-400"
                        : "bg-emerald-400"
                  }`}
                />
                <span className="text-[9px] font-semibold tracking-wider text-emerald-200">
                  TACTICAL · LIVE RECON
                </span>
              </div>
              <div className="relative z-10 h-3.5 overflow-hidden whitespace-nowrap text-[9px] tabular-nums text-zinc-200/85">
                <div className="flex items-center gap-2 transition-opacity duration-300">
                  {tacticalOrbits && (
                    <span>
                      {tacticalSatStatus === "loading"
                        ? "Loading CelesTrak…"
                        : tacticalSatStatus === "error"
                          ? "CelesTrak err"
                          : `${tacticalSatCounts.total} sats · ${tacticalSatCounts.stations} stn`}
                    </span>
                  )}
                  {tacticalOrbits && tacticalMilAir && <span className="text-zinc-500">·</span>}
                  {tacticalMilAir && (
                    <span
                      className={
                        tacticalAirStatus === "backend_required"
                          ? "text-amber-300"
                          : tacticalAirStatus === "error"
                            ? "text-red-300"
                            : "text-amber-200"
                      }
                      title={
                        tacticalAirStatus === "backend_required"
                          ? "adsb.lol lacks browser CORS — run the FastAPI backend (/api/tactical/aircraft) to stream live military aircraft"
                          : "Live adsb.lol military aircraft"
                      }
                    >
                      {tacticalAirStatus === "loading"
                        ? "Loading mil air…"
                        : tacticalAirStatus === "backend_required"
                          ? "Mil Air: backend req"
                          : tacticalAirStatus === "error"
                            ? "Mil Air err"
                            : `${tacticalAirCount} mil ac`}
                    </span>
                  )}
                  {statusSummary && <span className="text-zinc-400">{statusSummary}</span>}
                </div>
              </div>
            </div>

            <div
              role="group"
              aria-label="Tactical layers"
              className="gd-liquid-glass pointer-events-auto relative flex items-center gap-0.5 rounded-full p-1 font-mono text-[9.5px]"
            >
              <button
                type="button"
                onClick={() => setTacticalNight((v) => !v)}
                aria-pressed={tacticalNight}
                className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1.5 font-semibold transition-colors duration-300 ${
                  tacticalNight ? "text-emerald-100" : "text-zinc-200/70 hover:text-white"
                }`}
                title="Toggle NASA VIIRS Black Marble nighttime lights"
              >
                <span
                  aria-hidden="true"
                  className={`gd-tac-pill tone-emerald ${tacticalNight ? "is-active" : ""}`}
                />
                <span className="relative z-10">Night</span>
              </button>
              <button
                type="button"
                onClick={() => setTacticalOrbits((v) => !v)}
                aria-pressed={tacticalOrbits}
                className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1.5 font-semibold transition-colors duration-300 ${
                  tacticalOrbits ? "text-emerald-100" : "text-zinc-200/70 hover:text-white"
                }`}
                title="Toggle live CelesTrak satellites & orbit ground tracks"
              >
                <span
                  aria-hidden="true"
                  className={`gd-tac-pill tone-emerald ${tacticalOrbits ? "is-active" : ""}`}
                />
                <span className="relative z-10">Orbits</span>
              </button>
              <button
                type="button"
                onClick={() => setTacticalMilAir((v) => !v)}
                aria-pressed={tacticalMilAir}
                className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1.5 font-semibold transition-colors duration-300 ${
                  tacticalMilAir ? "text-amber-100" : "text-zinc-200/70 hover:text-white"
                }`}
                title="Toggle adsb.lol military aircraft (requires FastAPI backend proxy for CORS)"
              >
                <span
                  aria-hidden="true"
                  className={`gd-tac-pill tone-amber ${tacticalMilAir ? "is-active" : ""}`}
                />
                <span className="relative z-10">Mil Air</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Bottom-left Thermal temperature gradient legend + gliding Open-Meteo / NASA LST switch (soft glass) */}
      {resolvedTheme === "thermal" && (() => {
        const isNasa = activeThermalSource === "nasa";
        const omLegend = THERMAL_LEGENDS["open-meteo"];
        const nasaLegend = THERMAL_LEGENDS.nasa;
        const activeLegend = isNasa ? nasaLegend : omLegend;
        return (
          <div
            style={{ left: dockLeftOffset + 10 }}
            className="pointer-events-none fixed bottom-14 z-[1001] flex max-w-[calc(100vw-84px)] flex-wrap items-end gap-2 transition-[left] duration-300"
          >
            {/* Smoothly expanding & cross-fading temperature gradient box */}
            <div
              style={{ width: isNasa ? 298 : 264 }}
              className="gd-liquid-glass pointer-events-auto relative flex flex-col gap-1.5 rounded-2xl px-3 py-2 font-mono transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[9px] font-semibold tracking-wider text-amber-100">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      thermalStatus === "loading"
                        ? "animate-pulse bg-amber-400"
                        : thermalStatus === "error"
                          ? "bg-red-400"
                          : "bg-emerald-400"
                    }`}
                  />
                  <span className="relative h-3.5 w-[144px] overflow-hidden whitespace-nowrap">
                    <span
                      className={`absolute inset-0 flex items-center transition-all duration-300 ${
                        isNasa ? "-translate-y-1 opacity-0" : "translate-y-0 opacity-100"
                      }`}
                    >
                      {omLegend.title}
                    </span>
                    <span
                      className={`absolute inset-0 flex items-center transition-all duration-300 ${
                        isNasa ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
                      }`}
                    >
                      {nasaLegend.title}
                    </span>
                  </span>
                </span>
                {thermalStatus === "loading" ? (
                  <span className="shrink-0 text-[8.5px] text-zinc-200/80">LOADING…</span>
                ) : thermalStatus === "error" ? (
                  <button
                    type="button"
                    onClick={() => setThermalRetryTick((t) => t + 1)}
                    className="shrink-0 rounded-full border border-red-400/40 bg-red-500/10 px-1.5 py-0.5 text-[8.5px] text-red-200 transition hover:bg-red-500/20"
                  >
                    RETRY
                  </button>
                ) : (
                  <span className="shrink-0 whitespace-nowrap text-[8.5px] tabular-nums text-zinc-200/80 transition-opacity duration-300">
                    {!isNasa && thermalMeta
                      ? `${thermalMeta.minC}° / ${thermalMeta.maxC}°C`
                      : activeLegend.note}
                  </span>
                )}
              </div>

              {/* Stacked dual gradient strips for silky cross-fade + expansion */}
              <div className="gd-liquid-bar relative z-10 h-2.5 w-full overflow-hidden rounded-full">
                <div
                  className="gd-thermal-grad-layer"
                  style={{
                    background: omLegend.gradientCss,
                    opacity: isNasa ? 0 : 1,
                    transform: isNasa ? "scaleX(0.92)" : "scaleX(1)",
                  }}
                />
                <div
                  className="gd-thermal-grad-layer"
                  style={{
                    background: nasaLegend.gradientCss,
                    opacity: isNasa ? 1 : 0,
                    transform: isNasa ? "scaleX(1)" : "scaleX(0.88)",
                  }}
                />
              </div>

              {/* Stacked °C ticks cross-fade smoothly with zero height jump */}
              <div className="relative z-10 h-3.5 text-[9px] tabular-nums text-zinc-100/90">
                <div
                  className={`absolute inset-0 flex items-center justify-between transition-all duration-300 ease-out ${
                    isNasa ? "-translate-y-1 opacity-0" : "translate-y-0 opacity-100"
                  }`}
                >
                  {omLegend.ticks.map((t, idx) => (
                    <span key={`om-${idx}`}>
                      {t}
                      {idx === omLegend.ticks.length - 1 ? "C" : ""}
                    </span>
                  ))}
                </div>
                <div
                  className={`absolute inset-0 flex items-center justify-between transition-all duration-300 ease-out ${
                    isNasa ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
                  }`}
                >
                  {nasaLegend.ticks.map((t, idx) => (
                    <span key={`nasa-${idx}`}>
                      {t}
                      {idx === nasaLegend.ticks.length - 1 ? "C" : ""}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Gliding soft-glass switch beside the gradient box */}
            <div
              role="group"
              aria-label="Thermal data source"
              className="gd-liquid-glass pointer-events-auto relative grid grid-cols-2 items-center rounded-full p-1 font-mono text-[9.5px]"
            >
              <span
                aria-hidden="true"
                className={`gd-thermal-thumb ${isNasa ? "is-nasa" : ""}`}
              />
              <button
                type="button"
                onClick={() => setThermalSource("open-meteo")}
                aria-pressed={!isNasa}
                className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1.5 font-semibold transition-colors duration-300 ${
                  !isNasa ? "text-amber-200" : "text-zinc-200/70 hover:text-white"
                }`}
                title="Live Open-Meteo global 2m air temperature"
              >
                Open-Meteo
              </button>
              <button
                type="button"
                onClick={() => setThermalSource("nasa")}
                aria-pressed={isNasa}
                className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1.5 font-semibold transition-colors duration-300 ${
                  isNasa ? "text-amber-200" : "text-zinc-200/70 hover:text-white"
                }`}
                title="NASA GIBS VIIRS NOAA-20 satellite land surface temperature"
              >
                NASA LST
              </button>
            </div>
          </div>
        );
      })()}

      {/* Live zero-lag orbital cursor telemetry HUD (hidden cleanly in Ambient Mode) */}
      {!ambientActive && (
      <div
        style={{ left: dockLeftOffset + 10 }}
        className={`gd-liquid-glass pointer-events-none fixed bottom-4 z-[999] hidden items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[10px] text-zinc-100 transition-[left] duration-300 ${
          dockLeftOffset > 100 ? "2xl:flex" : "md:flex"
        }`}
      >
        <span className="gd-accent-dot relative z-10 h-1.5 w-1.5 rounded-full" />
        <span ref={telemetryRef} className="relative z-10 tabular-nums tracking-tight">
          20.00°N · 20.00°E · Z1.8 · 9.2k km
        </span>
      </div>
      )}

      {!ambientActive && (
      <div
        style={{ left: dockLeftOffset, right: dockRightOffset }}
        className="pointer-events-none fixed bottom-4 z-[1000] flex justify-center transition-[left,right] duration-300"
      >
        <div className="pointer-events-auto flex flex-row overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/95 shadow-lg">
          <button
            type="button"
            onClick={() => zoomStep(1)}
            className="flex h-9 w-9 items-center justify-center border-r border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
            title="Zoom in"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => zoomStep(-1)}
            className="flex h-9 w-9 items-center justify-center border-r border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
            title="Zoom out"
          >
            <Minus className="h-4 w-4" />
          </button>
          {mapMode === "3d" && (
            <button
              type="button"
              onClick={() => {
                const map = mapRef.current;
                if (!map) return;
                map.easeTo({
                  pitch: map.getPitch() > 15 ? 0 : 58,
                  bearing: map.getPitch() > 15 ? 0 : map.getBearing() || -18,
                  duration: 650,
                });
              }}
              className={`flex h-9 w-9 items-center justify-center border-r border-zinc-800 transition ${
                isTilted
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
              title={isTilted ? "Top-down view (0°)" : "3D tilted view (58° · or right-click drag)"}
            >
              <Box className="h-3.5 w-3.5" />
            </button>
          )}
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
            onClick={() => {
              const map = mapRef.current;
              if (!map) return;
              if (mapMode === "2d") {
                map.fitBounds(
                  [
                    [-179, -60],
                    [179, 78],
                  ],
                  { padding: { top: 48, bottom: 88, left: 60, right: 60 }, duration: 450 }
                );
              } else {
                map.flyTo({ center: WORLD_CENTER, zoom: WORLD_ZOOM, pitch: 0, bearing: 0 });
              }
            }}
            className="flex h-9 w-9 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
            title="Reset globe view"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
}

export default React.memo(MapLibreGlobe);
