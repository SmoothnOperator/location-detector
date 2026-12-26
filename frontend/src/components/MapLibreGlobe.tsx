"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Plus, Minus, RotateCcw, Ruler, Box } from "lucide-react";
import {
  createAtmosphereSolarLayer,
  createGeodesicRadarLayer,
  type AtmosphereShaderState,
  type RadarShaderState,
  type RadarTarget,
} from "@/lib/globeShaders";
import { createThreeCloudLayer, type ThreeCloudState } from "@/lib/threeCloudLayer";
import type {
  ActualPoint,
  CableItem,
  CapitalItem,
  CctvFeed,
  CountryItem,
  EarthquakeItem,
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

function buildNightPolygon(now = new Date()): GeoJSON.Feature<GeoJSON.Polygon> {
  const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const dayOfYear = Math.floor((now.getTime() - startOfYear.getTime()) / 86400000) + 1;
  const decl = 23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours =
    now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const subsolarLon = -15 * (utcHours - 12);
  const nightLat = -decl * (Math.PI / 180);
  const nightLon = (((subsolarLon + 180 + 540) % 360) - 180) * (Math.PI / 180);

  const ring: [number, number][] = [];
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
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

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
  actual: ActualPoint | null;
  onMapClick?: (lat: number, lon: number) => void;
  selectedRank: number | null;
  globeSkin?: "day" | "night";
  theme?: GlobeTheme;
  mapMode?: "3d" | "2d";
  loading?: boolean;
  earthquakes?: EarthquakeItem[];
  satellites?: SatelliteItem[];
  flights?: FlightItem[];
  wildfires?: WildfireItem[];
  news?: NewsIncidentItem[];
  cables?: CableItem[];
  hubs?: HubItem[];
  capitals?: CapitalItem[];
  countries?: CountryItem[];
  onSelectCountry?: (iso2: string) => void;
  maritime?: MaritimeItem[];
  cctv?: CctvFeed[];
  weatherGrid?: WeatherGridItem[];
  rainFrame?: RainFrame | null;
  onSelectCctv?: (cam: CctvFeed) => void;
  heatmapPoints?: { lat: number; lon: number }[];
  showClouds?: boolean;
  showSolarTerminator?: boolean;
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
}

export default function MapLibreGlobe({
  predictions,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "night",
  theme,
  mapMode = "3d",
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
  onSelectCountry,
  maritime = [],
  cctv = [],
  weatherGrid = [],
  rainFrame = null,
  onSelectCctv,
  heatmapPoints = [],
  showClouds = true,
  showSolarTerminator = false,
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
}: MapLibreGlobeProps) {
  const resolvedTheme: GlobeTheme =
    theme ?? (globeSkin === "day" ? "earth" : "obsidian");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onMapClickRef = useRef(onMapClick);
  const onSelectCountryRef = useRef(onSelectCountry);
  const onSelectCctvRef = useRef(onSelectCctv);
  const onViewportChangeRef = useRef(onViewportChange);
  const atmoStateRef = useRef<AtmosphereShaderState>({
    globeSkin,
    theme: resolvedTheme,
    showSolarTerminator,
  });
  const cloudStateRef = useRef<ThreeCloudState>({
    enabled: showClouds,
    globeSkin,
    theme: resolvedTheme,
    reducedMotion: false,
  });
  const radarStateRef = useRef<RadarShaderState>({
    targets: [],
    reducedMotion: false,
  });
  const [styleTick, setStyleTick] = useState(0);
  const [isTilted, setIsTilted] = useState(false);

  useEffect(() => {
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    radarStateRef.current.reducedMotion = Boolean(reducedMotion);
    cloudStateRef.current.reducedMotion = Boolean(reducedMotion);
  }, []);

  useEffect(() => {
    const effectiveSkin = resolvedTheme === "earth" ? "day" : "night";
    atmoStateRef.current = {
      globeSkin: effectiveSkin,
      theme: resolvedTheme,
      showSolarTerminator,
    };
    cloudStateRef.current.enabled = showClouds;
    cloudStateRef.current.globeSkin = effectiveSkin;
    cloudStateRef.current.theme = resolvedTheme;
    mapRef.current?.triggerRepaint();
  }, [resolvedTheme, globeSkin, showSolarTerminator, showClouds]);

  useEffect(() => {
    const targets: RadarTarget[] = [];
    if (predictions.length > 0) {
      const activePred =
        (selectedRank ? predictions.find((p) => p.rank === selectedRank) : null) ??
        predictions[0];
      targets.push({
        lat: activePred.lat,
        lon: activePred.lon,
        radiusKm: 180,
        color: [0.22, 0.74, 0.97],
        sweep: false,
      });
    }
    if (sweepCircle) {
      targets.push({
        lat: sweepCircle.lat,
        lon: sweepCircle.lon,
        radiusKm: sweepCircle.radiusKm || 50,
        color: [0.06, 0.73, 0.51],
        sweep: true,
      });
    }
    radarStateRef.current.targets = targets;
    mapRef.current?.triggerRepaint();
  }, [predictions, selectedRank, sweepCircle]);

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

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: WORLD_CENTER,
      zoom: WORLD_ZOOM,
      minZoom: 0.9,
      maxZoom: 18,
      maxPitch: 75,
      pitch: 0,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true, alpha: true },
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
          },
          "terrain-dem": {
            type: "raster-dem",
            tiles: [
              "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
            ],
            tileSize: 256,
            maxzoom: 15,
            encoding: "terrarium",
          },
          "solar-src": { type: "geojson", data: emptyFC() },
          "country-borders-src": { type: "geojson", data: emptyFC() },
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
          "earthquakes-src": { type: "geojson", data: emptyFC() },
          "wildfires-src": { type: "geojson", data: emptyFC() },
          "news-src": { type: "geojson", data: emptyFC() },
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
            id: "terrain-hillshade",
            type: "hillshade",
            source: "terrain-dem",
            minzoom: 3.5,
            layout: { visibility: "visible" },
            paint: {
              "hillshade-exaggeration": 0.36,
              "hillshade-shadow-color": "rgba(0, 0, 0, 0.55)",
              "hillshade-highlight-color": "rgba(255, 255, 255, 0.25)",
            },
          },
          {
            id: "3d-buildings-layer",
            type: "fill-extrusion",
            source: "openfreemap-src",
            "source-layer": "building",
            minzoom: 12.8,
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
                12.8,
                0,
                14.0,
                ["coalesce", ["get", "render_height"], 10],
              ],
              "fill-extrusion-base": [
                "interpolate",
                ["linear"],
                ["zoom"],
                12.8,
                0,
                14.0,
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
            id: "solar-fill",
            type: "fill",
            source: "solar-src",
            paint: {
              "fill-color": "#020617",
              "fill-opacity": 0.48,
            },
          },
          {
            id: "solar-line",
            type: "line",
            source: "solar-src",
            paint: {
              "line-color": "rgba(56,189,248,0.45)",
              "line-width": 1.2,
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
            id: "flights-layer",
            type: "circle",
            source: "flights-src",
            paint: {
              "circle-radius": 3.4,
              "circle-color": "#7dd3fc",
              "circle-opacity": 0.92,
              "circle-stroke-width": 0.8,
              "circle-stroke-color": "#0c4a6e",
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
    ];

    let aborted = false;

    map.on("load", () => {
      readyRef.current = true;
      try {
        if (!map.getLayer("glsl-atmosphere-solar")) {
          map.addLayer(createAtmosphereSolarLayer(() => atmoStateRef.current), "cables-layer");
        }
        if (!map.getLayer("three-clouds-3d")) {
          map.addLayer(createThreeCloudLayer(() => cloudStateRef.current), "cables-layer");
        }
        if (!map.getLayer("glsl-geodesic-radar")) {
          map.addLayer(createGeodesicRadarLayer(() => radarStateRef.current), "arcs-layer");
        }
      } catch (err) {
        console.warn("[GeoDetector GLSL] Failed to register custom shader layers:", err);
      }

      // Load clean country polygons + label centroids so zoomed-out view shows
      // ONLY country names first, then state/city labels fade in while zooming.
      fetch(
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson"
      )
        .then((r) => (r.ok ? r.json() : null))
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
                name: String(rawName).toUpperCase(),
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
          const label = f?.properties?.label;
          if (label && e.lngLat) {
            popup.setLngLat(e.lngLat).setText(String(label)).addTo(map);
          }
        });
        map.on("mousemove", layerId, (e) => {
          const f = e.features?.[0];
          const label = f?.properties?.label;
          if (label && e.lngLat) {
            popup.setLngLat(e.lngLat).setText(String(label));
          }
        });
        map.on("mouseleave", layerId, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
      }

      map.on("click", "countries-layer", (e) => {
        const iso2 = e.features?.[0]?.properties?.iso2;
        if (iso2) {
          e.preventDefault();
          onSelectCountryRef.current?.(String(iso2));
        }
      });

      map.on("click", (e) => {
        const hits = map.queryRenderedFeatures(e.point, { layers: ["countries-layer"] });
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
        onViewportChangeRef.current?.({
          lat: c.lat,
          lng: c.lng,
          altitude,
          bbox: [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()],
        });
      }, 500);
    };
    map.on("moveend", emitViewport);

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
    const onHudMove = (e: maplibregl.MapMouseEvent) => {
      hudLat = e.lngLat.lat;
      hudLon = e.lngLat.lng;
      writeHud();
    };
    const onPitch = () => {
      setIsTilted(map.getPitch() > 15);
    };
    map.on("mousemove", onHudMove);
    map.on("zoom", writeHud);
    map.on("pitch", onPitch);
    map.on("load", writeHud);

    const onResize = () => map.resize();
    window.addEventListener("resize", onResize);

    mapRef.current = map;

    return () => {
      aborted = true;
      if (vpTimer) clearTimeout(vpTimer);
      map.off("moveend", emitViewport);
      map.off("mousemove", onHudMove);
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
      map.setProjection({ type: mapMode === "3d" ? "globe" : "mercator" });
      if (mapMode === "2d") {
        map.setTerrain(null);
        if (map.getLayer("3d-buildings-layer")) {
          map.setLayoutProperty("3d-buildings-layer", "visibility", "none");
        }
        if (map.getLayer("terrain-hillshade")) {
          map.setLayoutProperty("terrain-hillshade", "visibility", "none");
        }
        map.easeTo({ pitch: 0, bearing: 0, zoom: Math.max(1.2, Math.min(map.getZoom(), 3.2)), duration: 450 });
      } else {
        try {
          map.setTerrain({ source: "terrain-dem", exaggeration: 1.4 });
        } catch {
          // Safe guard if DEM not ready yet
        }
        if (map.getLayer("3d-buildings-layer")) {
          map.setLayoutProperty("3d-buildings-layer", "visibility", "visible");
        }
        if (map.getLayer("terrain-hillshade")) {
          map.setLayoutProperty("terrain-hillshade", "visibility", "visible");
        }
        map.easeTo({ zoom: Math.max(1.5, map.getZoom()), duration: 450 });
      }
    } catch {
      // Safe guard during teardown
    }
  }, [mapMode, styleTick]);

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

    // World_Dark_Gray_Base already bakes country names + borders into its raster tiles.
    // Only show Natural Earth country borders/names in Earth (Satellite) mode below zoom 5.0.
    if (map.getLayer("country-borders-layer")) {
      map.setLayoutProperty("country-borders-layer", "visibility", isEarth ? "visible" : "none");
    }
    if (map.getLayer("country-names-layer")) {
      map.setLayoutProperty("country-names-layer", "visibility", isEarth ? "visible" : "none");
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
      map.setPaintProperty("base-esri-dark", "raster-saturation", isTactical || isThermal ? -0.35 : -1);
      map.setPaintProperty("base-esri-dark", "raster-hue-rotate", isTactical ? 135 : isThermal ? 28 : 0);
      map.setPaintProperty("base-esri-dark", "raster-brightness-max", isTactical ? 0.56 : isThermal ? 0.62 : 0.58);
      map.setPaintProperty("base-esri-dark", "raster-contrast", isTactical ? 0.42 : isThermal ? 0.38 : 0.32);
    }

    // Live 3D atmosphere horizon halo per theme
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
      map.setSky({
        "sky-color": "transparent",
        "sky-horizon-blend": 0.48,
        "horizon-color": horizonColor,
        "horizon-fog-blend": 0.56,
        "fog-color": fogColor,
        "fog-ground-blend": 0.35,
        "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.56, 5, 0.22, 8, 0],
      });
    } catch {
      // Safe guard if sky API unavailable during transition
    }
  }, [resolvedTheme, styleTick]);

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
        "solar-fill"
      );
    }
  }, [rainFrame, styleTick]);

  // Solar terminator & highlighted country border
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const syncSolar = () => {
      // Handled smoothly in real-time by the GLSL glsl-atmosphere-solar shader;
      // keep solar-src empty to avoid double-darkening the night hemisphere.
      const src = map.getSource("solar-src") as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(emptyFC());
      map.triggerRepaint();
    };
    syncSolar();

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

    if (!showSolarTerminator) return;
    const id = setInterval(syncSolar, 60000);
    return () => clearInterval(id);
  }, [showSolarTerminator, highlightCountry, sweepCircle, styleTick]);

  // Update all GPU GeoJSON layer sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const setData = (id: string, features: GeoJSON.Feature[]) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData({ type: "FeatureCollection", features });
    };

    setData(
      "cables-src",
      cables.map((c) => ({
        type: "Feature",
        properties: { color: c.color || "#38bdf8", label: c.name },
        geometry: {
          type: "LineString",
          coordinates: c.coords.map((pt) => [pt[1], pt[0]]),
        },
      }))
    );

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
              label: `${w.city}: ${w.temp_c ?? "?"}°C · ${spd} km/h · ${w.precip_mm ?? 0}mm`,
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

    setData(
      "recon-src",
      reconArc
        ? [
            {
              type: "Feature",
              properties: { label: `Recon Host: ${reconArc.label || "Target Server"}` },
              geometry: { type: "Point", coordinates: [reconArc.endLng, reconArc.endLat] },
            },
          ]
        : []
    );

    setData(
      "heatmap-src",
      heatmapPoints.map((pt) => ({
        type: "Feature",
        properties: { label: `Saved scan: ${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}` },
        geometry: { type: "Point", coordinates: [pt.lon, pt.lat] },
      }))
    );

    setData(
      "countries-src",
      countries.map((c) => {
        const pop = Number(c.population) || 100000;
        const radius = Math.min(7.5, Math.max(3.2, 1.5 + Math.log10(Math.max(1000, pop)) * 0.62));
        return {
          type: "Feature",
          properties: {
            iso2: c.iso2,
            radius,
            label: `${c.flag_emoji || ""} ${c.name}${c.capital ? " — " + c.capital : ""} (click to inspect)`.trim(),
          },
          geometry: { type: "Point", coordinates: [c.lon, c.lat] },
        };
      })
    );

    setData(
      "hubs-src",
      hubs.map((h) => ({
        type: "Feature",
        properties: { kind: h.kind, label: `${h.kind === "port" ? "⚓" : "✈"} ${h.name}` },
        geometry: { type: "Point", coordinates: [h.lon, h.lat] },
      }))
    );

    setData(
      "capitals-src",
      capitals.map((c) => ({
        type: "Feature",
        properties: { label: `★ ${c.city}, ${c.country}` },
        geometry: { type: "Point", coordinates: [c.lon, c.lat] },
      }))
    );

    setData(
      "maritime-src",
      maritime.map((m) => ({
        type: "Feature",
        properties: { label: `⚓ ${m.name} (${m.kind} · ${m.source || "curated"})` },
        geometry: { type: "Point", coordinates: [m.lon, m.lat] },
      }))
    );

    setData(
      "flights-src",
      flights.map((f) => ({
        type: "Feature",
        properties: { label: `✈ ${f.callsign} (${f.country || ""}) · ${f.altitude_m}m` },
        geometry: { type: "Point", coordinates: [f.lon, f.lat] },
      }))
    );

    setData(
      "earthquakes-src",
      earthquakes.map((eq) => {
        const mag = Number(eq.mag) || 4.5;
        return {
          type: "Feature",
          properties: {
            radius: Math.min(12, Math.max(4.5, (mag - 3.5) * 2.5)),
            label: `M${eq.mag ?? "?"} — ${eq.place}`,
          },
          geometry: { type: "Point", coordinates: [eq.lon, eq.lat] },
        };
      })
    );

    setData(
      "wildfires-src",
      wildfires.map((ev) => ({
        type: "Feature",
        properties: { label: `${ev.category}: ${ev.title}` },
        geometry: { type: "Point", coordinates: [ev.lon, ev.lat] },
      }))
    );

    setData(
      "news-src",
      news.map((n) => ({
        type: "Feature",
        properties: { label: `${n.name} (${n.count})` },
        geometry: { type: "Point", coordinates: [n.lon, n.lat] },
      }))
    );

    setData(
      "ruler-src",
      rulerPoints.map((pt, idx) => ({
        type: "Feature",
        properties: { label: `Ruler ${idx === 0 ? "A" : "B"}` },
        geometry: { type: "Point", coordinates: [pt.lon, pt.lat] },
      }))
    );
  }, [
    predictions,
    actual,
    earthquakes,
    flights,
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

  // Interactive HTML Markers (Predictions, Actual Pin, Satellites, CCTV)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    predictions.forEach((p) => {
      const el = document.createElement("div");
      const pct = (p.probability * 100).toFixed(1);
      if (p.rank === 1) {
        el.innerHTML = `<div class="pulse-pin" title="#1 Prediction (${pct}%)"><div class="ring"></div><div class="core"></div></div>`;
      } else {
        el.innerHTML = `<div class="rank-pin" title="#${p.rank} Prediction (${pct}%)">${p.rank}</div>`;
      }
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map)
      );
    });

    if (actual) {
      const el = document.createElement("div");
      el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([actual.lon, actual.lat]).addTo(map)
      );
    }

    satellites.forEach((sat) => {
      const el = document.createElement("div");
      const isIss = sat.name?.includes("ISS");
      const border = isIss ? "#38bdf8" : "#71717a";
      const label = isIss ? "ISS" : sat.name?.slice(0, 6);
      el.innerHTML = `<div style="padding:1px 5px;border-radius:4px;background:#09090b;border:1px solid ${border};color:#e4e4e7;font-family:ui-monospace,monospace;font-size:8px;font-weight:600;white-space:nowrap;" title="${sat.name} (${sat.altitude_km} km alt · ${sat.source || "live"})">${label}</div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([sat.lon, sat.lat]).addTo(map)
      );
    });

    cctv.forEach((cam) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "CAM";
      btn.title = `Live Cam: ${cam.name} (${cam.city || "Public"})`;
      btn.style.cssText =
        "padding:1px 5px;border-radius:4px;background:#052e16;border:1px solid #10b981;color:#6ee7b7;font-family:ui-monospace,monospace;font-size:8px;font-weight:700;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,0.6);";
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectCctvRef.current?.(cam);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: btn }).setLngLat([cam.lon, cam.lat]).addTo(map)
      );
    });
  }, [predictions, actual, satellites, cctv, styleTick]);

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
  }, [flyTarget]);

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
    map.easeTo({ zoom: Math.max(0.9, Math.min(18, map.getZoom() + delta)), duration: 240 });
  };

  return (
    <div
      className="relative h-full w-full"
      style={{ ["--map-ctrl-right" as string]: `${dockRightOffset + 8}px` }}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Live zero-lag orbital cursor telemetry HUD */}
      <div
        style={{ left: dockLeftOffset + 10 }}
        className="gd-telemetry-pill pointer-events-none fixed bottom-4 z-[999] hidden items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950/85 px-2.5 py-1.5 font-mono text-[10px] text-zinc-300 shadow-lg backdrop-blur-md transition-[left] duration-300 md:flex"
      >
        <span className="gd-accent-dot h-1.5 w-1.5 rounded-full" />
        <span ref={telemetryRef} className="tabular-nums tracking-tight">
          20.00°N · 20.00°E · Z1.8 · 9.2k km
        </span>
      </div>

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
              mapRef.current?.flyTo({ center: WORLD_CENTER, zoom: WORLD_ZOOM, pitch: 0, bearing: 0 });
            }}
            className="flex h-9 w-9 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
            title="Reset globe view"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
