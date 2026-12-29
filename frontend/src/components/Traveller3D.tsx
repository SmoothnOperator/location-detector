"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { createTokyoSkyDome } from "@/lib/traveller/tokyoSkyDome";
import {
  Compass,
  Eye,
  Footprints,
  Navigation,
  TrainFront,
  X,
  Gauge,
  MapPin,
  MousePointerClick,
  Layers,
  Wifi,
  Sun,
  Moon,
  Sunset,
  Clock,
  CarFront,
  ArrowDownToLine,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import { usePerfMode } from "@/lib/perfMode";
import { TravellerController } from "@/lib/traveller/controller";
import { TokyoDriveController, type DriveTelemetry } from "@/lib/traveller/driveController";
import { createTokyoPostFxSystem, type TokyoPostFxSystem } from "@/lib/traveller/tokyoPostFx";
import {
  SUBWAY_DEPTH_Y,
  createTokyoSubwayConcourse,
  type TokyoSubwaySystem,
} from "@/lib/traveller/tokyoSubway";
import {
  BandwidthTracker,
  approxTimezoneFromLon,
  detectBandwidthProfile,
  enuToLatLon,
  formatClockForTimezone,
  formatCoord,
  isTokyoBbox,
} from "@/lib/traveller/geo";
import {
  generateProceduralDistrict,
  loadDistrictChunk,
  radiusForProfile,
} from "@/lib/traveller/osmLoader";
import { buildDistrictScene, type BuiltDistrictScene } from "@/lib/traveller/sceneBuilder";
import { createLiveTrafficSystem, type LiveTrafficSystem } from "@/lib/traveller/liveTraffic";
import { ProgressiveTiles3DLayer, getEnvGoogle3DTilesUrl } from "@/lib/traveller/tiles3dLoader";
import { TerrainSampler } from "@/lib/traveller/terrain";
import {
  applyEnvironmentToScene,
  computeEnvironmentState,
  resolveHourJst,
  type TimeOfDayMode,
} from "@/lib/traveller/tokyoEnvironment";
import { fetchTokyoLiveSnapshot } from "@/lib/traveller/tokyoLiveData";
import TravellerHudOverlay from "@/components/TravellerHudOverlay";
import TravellerStreetView from "@/components/TravellerStreetView";
import {
  TOKYO_DISTRICTS,
  TRAVELLER_DESTINATIONS,
  defaultFxForTier,
  type BandwidthProfile,
  type DistrictChunkData,
  type GeoPoint,
  type TokyoFxSettings,
  type TokyoTrafficSource,
  type TravellerDestination,
  type TravellerMode,
  type TravellerPresetCandidate,
  type TravellerTelemetry,
  type TravellerViewMode,
  type TravellerVisualStyle,
} from "@/lib/traveller/types";

export interface Traveller3DProps {
  open: boolean;
  initialLat: number;
  initialLon: number;
  initialLabel?: string;
  onClose: () => void;
  onSyncGlobe?: (lat: number, lon: number) => void;
}

const STYLE_LABELS: { id: TravellerVisualStyle; label: string }[] = [
  { id: "real", label: "Real" },
  { id: "scan", label: "Scan" },
  { id: "pointcloud", label: "Cloud" },
  { id: "thermal", label: "Thermal" },
];

const BANDWIDTH_OPTIONS: { id: BandwidthProfile; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "low", label: "5 Mbps" },
  { id: "balanced", label: "15 Mbps" },
  { id: "high", label: "High" },
];

function applyVisualStyleToScene(
  built: BuiltDistrictScene,
  style: TravellerVisualStyle,
  scene: THREE.Scene
): void {
  const eMat = built.buildingEdges.material as THREE.LineBasicMaterial;
  const pMat = built.buildingPointCloud.material as THREE.PointsMaterial;
  const rMat = built.roadMesh.material as THREE.MeshStandardMaterial;
  const mMat = built.roadMarkingMesh.material as THREE.LineBasicMaterial;
  const tSteelMat = built.railSteelMesh.material as THREE.LineBasicMaterial;
  const gMat = built.gridHelper.material as THREE.LineBasicMaterial;
  const groundMat = built.groundMesh.material as THREE.MeshStandardMaterial;

  if (style === "scan") {
    scene.background = new THREE.Color(0x04070d);
    if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(0x04070d);
    for (const bMat of built.buildingMaterials) {
      bMat.vertexColors = false;
      bMat.color.setHex(0x0b1624);
      bMat.transparent = true;
      bMat.opacity = 0.72;
      bMat.wireframe = false;
      bMat.emissiveIntensity = 0.35;
      bMat.needsUpdate = true;
    }
    eMat.color.setHex(0x38bdf8);
    eMat.opacity = 0.85;
    built.buildingEdges.visible = true;
    built.buildingPointCloud.visible = true;
    pMat.color.setHex(0x7dd3fc);
    pMat.opacity = 0.5;
    rMat.color.setHex(0x38bdf8);
    rMat.opacity = 0.55;
    rMat.transparent = true;
    mMat.color.setHex(0x22d3ee);
    mMat.opacity = 0.9;
    tSteelMat.color.setHex(0xf59e0b);
    gMat.color.setHex(0x0ea5e9);
    gMat.opacity = 0.24;
    groundMat.color.setHex(0x1b2b3b);
  } else if (style === "pointcloud") {
    scene.background = new THREE.Color(0x020408);
    if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(0x020408);
    for (const bMat of built.buildingMaterials) {
      bMat.vertexColors = false;
      bMat.color.setHex(0x050911);
      bMat.transparent = true;
      bMat.opacity = 0.22;
      bMat.wireframe = false;
      bMat.emissiveIntensity = 0.1;
      bMat.needsUpdate = true;
    }
    eMat.color.setHex(0x22d3ee);
    eMat.opacity = 0.28;
    built.buildingEdges.visible = true;
    built.buildingPointCloud.visible = true;
    pMat.color.setHex(0x67e8f9);
    pMat.opacity = 0.95;
    rMat.color.setHex(0x1e293b);
    rMat.transparent = true;
    rMat.opacity = 0.35;
    mMat.color.setHex(0x38bdf8);
    mMat.opacity = 0.85;
    tSteelMat.color.setHex(0xfbbf24);
    gMat.color.setHex(0x38bdf8);
    gMat.opacity = 0.16;
    groundMat.color.setHex(0x111827);
  } else if (style === "thermal") {
    scene.background = new THREE.Color(0x0b0508);
    if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(0x0b0508);
    for (const bMat of built.buildingMaterials) {
      bMat.vertexColors = false;
      bMat.color.setHex(0x4a1d32);
      bMat.transparent = true;
      bMat.opacity = 0.86;
      bMat.emissiveIntensity = 0.15;
      bMat.needsUpdate = true;
    }
    eMat.color.setHex(0xfb923c);
    eMat.opacity = 0.72;
    built.buildingEdges.visible = true;
    built.buildingPointCloud.visible = false;
    rMat.color.setHex(0xf59e0b);
    rMat.transparent = true;
    rMat.opacity = 0.65;
    mMat.color.setHex(0xfef08a);
    mMat.opacity = 0.9;
    tSteelMat.color.setHex(0xfef08a);
    gMat.color.setHex(0xf97316);
    gMat.opacity = 0.18;
    groundMat.color.setHex(0x23121e);
  } else {
    scene.background = new THREE.Color(0x0d1522);
    if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(0x0d1522);
    for (const bMat of built.buildingMaterials) {
      bMat.vertexColors = true;
      bMat.color.setHex(0xffffff);
      bMat.transparent = false;
      bMat.opacity = 1;
      bMat.needsUpdate = true;
    }
    eMat.color.setHex(0x38bdf8);
    eMat.opacity = 0.12;
    built.buildingEdges.visible = true;
    built.buildingPointCloud.visible = false;
    rMat.color.setHex(0xffffff);
    rMat.transparent = false;
    rMat.opacity = 1;
    mMat.color.setHex(0xfef08a);
    mMat.opacity = 0.45;
    tSteelMat.color.setHex(0xe2e8f0);
    gMat.color.setHex(0x38bdf8);
    gMat.opacity = 0.06;
    groundMat.color.setHex(0xffffff);
  }
}

export default function Traveller3D({
  open,
  initialLat,
  initialLon,
  initialLabel,
  onClose,
  onSyncGlobe,
}: Traveller3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [origin, setOrigin] = useState<GeoPoint>({ lat: initialLat, lon: initialLon });
  const [locationLabel, setLocationLabel] = useState<string>(
    initialLabel || "Active Viewport"
  );
  const [activeTimezone, setActiveTimezone] = useState<string>(
    approxTimezoneFromLon(initialLon)
  );
  const { resolvedMode: effectiveTier } = usePerfMode();
  const [mode, setMode] = useState<TravellerMode>("drone");
  const [viewMode, setViewMode] = useState<TravellerViewMode>("3d");
  const [streetAnchor, setStreetAnchor] = useState<{ lat: number; lon: number; headingDeg: number } | null>(null);
  const [visualStyle, setVisualStyle] = useState<TravellerVisualStyle>("real");
  const [timeMode, setTimeMode] = useState<TimeOfDayMode>("dusk");
  const [customHour, setCustomHour] = useState<number>(17.8);
  const [trafficSource, setTrafficSource] = useState<TokyoTrafficSource>("jst-sim");
  const [liveTrainCount, setLiveTrainCount] = useState<number>(0);
  const [bandwidthProfile, setBandwidthProfile] = useState<BandwidthProfile>("auto");
  const [showDestinations, setShowDestinations] = useState(false);
  const [showTilesPanel, setShowTilesPanel] = useState(false);
  const [showFxPanel, setShowFxPanel] = useState(false);
  const [fx, setFx] = useState<TokyoFxSettings>(() => defaultFxForTier("balanced"));
  const [glitchFlash, setGlitchFlash] = useState(false);
  const [isCockpit, setIsCockpit] = useState(false);
  const [draggingWipe, setDraggingWipe] = useState(false);
  const [tilesUrlInput, setTilesUrlInput] = useState<string>(() => getEnvGoogle3DTilesUrl() || "");
  const [activeTiles3dCount, setActiveTiles3dCount] = useState(0);
  const [tiles3dStatus, setTiles3dStatus] = useState("");
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [candidates, setCandidates] = useState<TravellerPresetCandidate[]>(() =>
    TRAVELLER_DESTINATIONS.slice(0, 4).map((d, idx) => ({
      id: d.id,
      code: d.code,
      name: d.label.toUpperCase(),
      status: idx === 0 ? "SCAN" : "CLEAR",
      lat: d.lat,
      lon: d.lon,
    }))
  );
  const [clockText, setClockText] = useState(() =>
    formatClockForTimezone(new Date(), approxTimezoneFromLon(initialLon))
  );
  const [telemetry, setTelemetry] = useState<TravellerTelemetry>({
    lat: initialLat,
    lon: initialLon,
    altM: 74.8,
    aglM: 74.8,
    headingDeg: 32,
    pitchDeg: -36,
    speedMs: 0,
    fps: 60,
    dataSource: "loading",
    bandwidthKbps: 0,
    bytesDownloaded: 0,
    tilesLoaded: 0,
    buildingCount: 0,
    roadCount: 0,
    railCount: 0,
    activeTiles3d: 0,
    linkState: "SYNCING",
  });

  const inTokyo = isTokyoBbox(origin.lat, origin.lon);
  const activeTokyoPreset = useMemo(() => {
    if (!inTokyo) return undefined;
    let best = TOKYO_DISTRICTS[0];
    let bestD = Infinity;
    for (const d of TOKYO_DISTRICTS) {
      const dist = Math.hypot(d.lat - origin.lat, d.lon - origin.lon);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return best;
  }, [inTokyo, origin.lat, origin.lon]);

  // Combine hardware tier (perfMode.ts) with network bandwidth profile so i3/UHD laptops stay buttery
  const resolvedProfile = useMemo<"low" | "balanced" | "high">(() => {
    if (bandwidthProfile !== "auto") return bandwidthProfile;
    const bw = detectBandwidthProfile();
    if (effectiveTier === "lite" || bw === "low") return "low";
    if (effectiveTier === "full" && bw === "high") return "high";
    return "balanced";
  }, [bandwidthProfile, effectiveTier]);

  const controllerRef = useRef<TravellerController | null>(null);
  const driveRef = useRef<TokyoDriveController | null>(null);
  const subwayRef = useRef<TokyoSubwaySystem | null>(null);
  const postFxRef = useRef<TokyoPostFxSystem | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const hemiRef = useRef<THREE.HemisphereLight | null>(null);
  const sunRef = useRef<THREE.DirectionalLight | null>(null);
  const builtRef = useRef<BuiltDistrictScene | null>(null);
  const trafficRef = useRef<LiveTrafficSystem | null>(null);
  const tiles3dRef = useRef<ProgressiveTiles3DLayer | null>(null);
  const tiles3dAbortRef = useRef<AbortController | null>(null);
  const terrainRef = useRef<TerrainSampler | null>(null);
  const chunkRef = useRef<DistrictChunkData | null>(null);
  const styleRef = useRef<TravellerVisualStyle>(visualStyle);
  const modeRef = useRef<TravellerMode>(mode);
  const fxRef = useRef<TokyoFxSettings>(fx);
  const timeModeRef = useRef<TimeOfDayMode>(timeMode);
  const customHourRef = useRef<number>(customHour);
  const tzRef = useRef<string>(activeTimezone);
  const bandwidthRef = useRef<BandwidthTracker>(new BandwidthTracker());
  const viewModeRef = useRef<TravellerViewMode>(viewMode);
  const originRef = useRef<GeoPoint>(origin);
  originRef.current = origin;
  styleRef.current = visualStyle;
  modeRef.current = mode;
  fxRef.current = fx;
  timeModeRef.current = timeMode;
  customHourRef.current = customHour;
  tzRef.current = activeTimezone;
  viewModeRef.current = viewMode;

  useEffect(() => {
    if (!open) return;
    setOrigin({ lat: initialLat, lon: initialLon });
    setLocationLabel(initialLabel || "Active Viewport");
    setActiveTimezone(approxTimezoneFromLon(initialLon));
  }, [open, initialLat, initialLon, initialLabel]);

  // Escape key steps out of Street View -> popovers -> Traveller cleanly
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.pointerLockElement) return;
      if (viewModeRef.current === "streetview") {
        setViewMode("3d");
      } else if (showDestinations || showTilesPanel) {
        setShowDestinations(false);
        setShowTilesPanel(false);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, showDestinations, showTilesPanel]);

  // Local timezone clock ticker
  useEffect(() => {
    if (!open) return;
    const tick = () => setClockText(formatClockForTimezone(new Date(), activeTimezone));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, activeTimezone]);

  // Sync visual style & time-of-day changes instantly without rebuilding geometry
  useEffect(() => {
    if (!builtRef.current || !sceneRef.current) return;
    applyVisualStyleToScene(builtRef.current, visualStyle, sceneRef.current);
    trafficRef.current?.setVisualStyle(visualStyle);
    if (hemiRef.current && sunRef.current) {
      const env = computeEnvironmentState(resolveHourJst(timeMode, customHour, activeTimezone));
      applyEnvironmentToScene(env, visualStyle, sceneRef.current, hemiRef.current, sunRef.current, builtRef.current);
      trafficRef.current?.setNightFactor(env.nightFactor);
    }
  }, [visualStyle, timeMode, customHour, activeTimezone]);

  // Pre-fill PLATEAU LOD2 endpoint when entering a Tokyo ward (if user hasn't entered a custom URL)
  useEffect(() => {
    if (activeTokyoPreset?.plateauTilesetUrl && !tilesUrlInput.trim()) {
      setTilesUrlInput(activeTokyoPreset.plateauTilesetUrl);
    }
  }, [activeTokyoPreset, tilesUrlInput]);

  // Poll optional Tokyo live ODPT/JARTIC backend proxy (tier-paced, pauses when hidden)
  useEffect(() => {
    if (!open || !inTokyo) return;
    let cancelled = false;
    const abort = new AbortController();
    const pollMs = resolvedProfile === "low" ? 45000 : resolvedProfile === "high" ? 15000 : 25000;
    const run = async () => {
      if (document.hidden || cancelled) return;
      const snap = await fetchTokyoLiveSnapshot(abort.signal);
      if (cancelled) return;
      setTrafficSource(snap.source);
      setLiveTrainCount(snap.trains.length);
      trafficRef.current?.setDensityMultiplier(snap.trafficDensity);
    };
    void run();
    const id = window.setInterval(() => void run(), pollMs);
    return () => {
      cancelled = true;
      abort.abort();
      window.clearInterval(id);
    };
  }, [open, inTokyo, resolvedProfile]);

  // Sync mode changes into controller + trigger subtle Reel 1 transition flash
  useEffect(() => {
    if (mode === "drone" || mode === "walk" || mode === "rail") {
      controllerRef.current?.setMode(mode);
    }
    subwayRef.current?.setVisible(mode === "subsurface");
    if (builtRef.current) {
      builtRef.current.group.visible = mode !== "subsurface";
    }
    if (trafficRef.current) {
      trafficRef.current.group.visible = mode !== "subsurface";
    }
    if (driveRef.current) {
      driveRef.current.setVisible(mode === "drive");
      if (mode === "drive") {
        driveRef.current.reset(0, 28, 0);
        setIsCockpit(driveRef.current.isCockpit);
      }
    }
    if (mode === "subsurface" || mode === "drive") {
      setGlitchFlash(true);
      const t = window.setTimeout(() => setGlitchFlash(false), 260);
      return () => window.clearTimeout(t);
    }
  }, [mode]);

  // Apply live FX stack changes immediately without rebuilding geometry
  useEffect(() => {
    setFx((prev) => ({
      ...defaultFxForTier(resolvedProfile),
      compareWipe: prev.compareWipe,
      wipePosition: prev.wipePosition,
      scanlines: visualStyle === "scan" || mode === "subsurface",
    }));
  }, [resolvedProfile, visualStyle, mode]);

  useEffect(() => {
    trafficRef.current?.setLightTrails(fx.lightTrails);
    const built = builtRef.current;
    const postFx = postFxRef.current;
    if (built && postFx) {
      const rMat = built.roadMesh.material as THREE.MeshStandardMaterial;
      if (fx.wetRoads && visualStyle === "real") {
        rMat.bumpMap = postFx.wetRoadBumpMap;
        rMat.bumpScale = 0.08;
        rMat.roughnessMap = postFx.wetRoadRoughMap;
        rMat.roughness = 0.34;
        rMat.metalness = 0.38;
        rMat.envMap = fx.reflections ? postFx.envMap : null;
        rMat.envMapIntensity = 0.9;
      } else {
        rMat.bumpMap = null;
        rMat.roughnessMap = null;
        rMat.roughness = 0.9;
        rMat.metalness = 0.08;
        rMat.envMap = null;
      }
      rMat.needsUpdate = true;
      driveRef.current?.setEnvMap(fx.reflections ? postFx.envMap : null);
    }
  }, [fx.lightTrails, fx.wetRoads, fx.reflections, visualStyle]);

  const handleLoadTiles3d = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene || !tilesUrlInput.trim()) return;
    tiles3dAbortRef.current?.abort();
    if (tiles3dRef.current) {
      scene.remove(tiles3dRef.current.group);
      tiles3dRef.current.dispose();
      tiles3dRef.current = null;
    }
    const ctrl = new AbortController();
    tiles3dAbortRef.current = ctrl;
    const layer = new ProgressiveTiles3DLayer();
    scene.add(layer.group);
    tiles3dRef.current = layer;
    setActiveTiles3dCount(0);
    setTiles3dStatus("Streaming...");
    void layer.load({
      tilesetUrl: tilesUrlInput.trim(),
      profile: resolvedProfile,
      bandwidth: bandwidthRef.current,
      signal: ctrl.signal,
      onTileLoaded: (count) => {
        setActiveTiles3dCount(count);
        setTiles3dStatus(`${count} tiles loaded`);
      },
      onError: (msg) => setTiles3dStatus(msg),
    });
  }, [tilesUrlInput, resolvedProfile]);

  const handleClearTiles3d = useCallback(() => {
    tiles3dAbortRef.current?.abort();
    if (tiles3dRef.current && sceneRef.current) {
      sceneRef.current.remove(tiles3dRef.current.group);
      tiles3dRef.current.dispose();
      tiles3dRef.current = null;
    }
    setActiveTiles3dCount(0);
    setTiles3dStatus("");
  }, []);

  const handleSelectDestination = useCallback((dest: TravellerDestination) => {
    setOrigin({ lat: dest.lat, lon: dest.lon });
    setLocationLabel(dest.label);
    setActiveTimezone(dest.timezone);
    setShowDestinations(false);
    const zDist =
      dest.id === "skytree"
        ? 390
        : dest.id === "tokyo-tower"
          ? 280
          : dest.id === "asakusa"
            ? 38
            : 128;
    const pitch =
      dest.id === "skytree"
        ? 18
        : dest.id === "tokyo-tower"
          ? 10
          : dest.id === "asakusa"
            ? 4
            : dest.pitchDeg;
    const hdg =
      dest.id === "skytree" || dest.id === "tokyo-tower" || dest.id === "asakusa"
        ? 0
        : dest.headingDeg;
    controllerRef.current?.setPose(0, dest.altitudeM, zDist, hdg, pitch);
  }, []);

  // Main Three.js renderer + streaming lifecycle
  useEffect(() => {
    if (!open || !containerRef.current) return;
    const container = containerRef.current;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x04070d);
    scene.fog = new THREE.FogExp2(0x04070d, 0.0017);
    sceneRef.current = scene;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(60, width / height, 0.6, 1600);

    const renderer = new THREE.WebGLRenderer({
      antialias: resolvedProfile !== "low",
      powerPreference: "high-performance",
      alpha: false,
    });
    const baseDpr = Math.min(window.devicePixelRatio || 1, resolvedProfile === "low" ? 1.25 : 1.75);
    let currentDpr = baseDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = resolvedProfile === "high" && fxRef.current.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // Optional HDR Neon Bloom Post-Processing Pipeline (Balanced / Full, bypassed on Lite & Compare Wipe)
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42, // subtle cinematic GTA night glow strength
      0.42, // radius
      0.78 // threshold (only neon/billboards/taillights/lanterns/lamps bloom!)
    );
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    // Balanced lighting + real soft directional shadows on Full tier
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.95);
    scene.add(hemi);
    hemiRef.current = hemi;
    const sun = new THREE.DirectionalLight(0xe2e8f0, 1.25);
    sun.position.set(160, 260, 140);
    sun.castShadow = resolvedProfile === "high" && fxRef.current.shadows;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 750;
    sun.shadow.camera.left = -260;
    sun.shadow.camera.right = 260;
    sun.shadow.camera.top = 260;
    sun.shadow.camera.bottom = -260;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.08;
    scene.add(sun);
    sunRef.current = sun;

    // Custom GLSL Atmospheric Sky Dome (Rayleigh/Mie gradient, sun halo, clouds, twinkling stars)
    const skyDome = createTokyoSkyDome();
    scene.add(skyDome.group);

    const terrain = new TerrainSampler(originRef.current, bandwidthRef.current);
    terrainRef.current = terrain;

    // Live FX stack (PMREM night envMap, wet road bump/puddles, rain, god rays, ripples, steam)
    const postFx = createTokyoPostFxSystem(renderer, resolvedProfile);
    scene.add(postFx.group);
    postFxRef.current = postFx;

    // Underground Tokyo Metro station concourse (`SUB-SURFACE` mode)
    const subway = createTokyoSubwayConcourse(
      originRef.current.lon > 139.74 ? "銀座 · Ginza" : "渋谷 · Shibuya"
    );
    subway.setVisible(modeRef.current === "subsurface");
    scene.add(subway.group);
    subwayRef.current = subway;

    // Procedural JDM sports coupe + road/expressway Drive controller (`DRIVE` mode)
    const drive = new TokyoDriveController(terrain);
    drive.setEnvMap(fxRef.current.reflections ? postFx.envMap : null);
    drive.setVisible(modeRef.current === "drive");
    scene.add(drive.carGroup);
    driveRef.current = drive;
    const detachDrive = drive.attach();

    const controller = new TravellerController(terrain);
    controller.setMode(mode === "drive" || mode === "subsurface" ? "drone" : mode);
    const matchingPreset = TRAVELLER_DESTINATIONS.find(
      (d) => Math.hypot(d.lat - originRef.current.lat, d.lon - originRef.current.lon) < 0.0025
    );
    const initZ =
      matchingPreset?.id === "skytree"
        ? 390
        : matchingPreset?.id === "tokyo-tower"
          ? 280
          : matchingPreset?.id === "asakusa"
            ? 38
            : 128;
    const initAlt = matchingPreset?.altitudeM ?? 74.8;
    const initHdg =
      matchingPreset?.id === "skytree" ||
      matchingPreset?.id === "tokyo-tower" ||
      matchingPreset?.id === "asakusa"
        ? 0
        : (matchingPreset?.headingDeg ?? 32);
    const initPitch =
      matchingPreset?.id === "skytree"
        ? 18
        : matchingPreset?.id === "tokyo-tower"
          ? 10
          : matchingPreset?.id === "asakusa"
            ? 4
            : (matchingPreset?.pitchDeg ?? -32);
    controller.setPose(0, initAlt, initZ, initHdg, initPitch);
    controllerRef.current = controller;
    const detachControls = controller.attach(renderer.domElement);

    const abortController = new AbortController();

    const mountChunk = (chunk: DistrictChunkData) => {
      if (abortController.signal.aborted) return;
      if (builtRef.current) {
        scene.remove(builtRef.current.group);
        builtRef.current.dispose();
        builtRef.current = null;
      }
      if (trafficRef.current) {
        scene.remove(trafficRef.current.group);
        trafficRef.current.dispose();
        trafficRef.current = null;
      }
      const built = buildDistrictScene(chunk, terrain, resolvedProfile);
      applyVisualStyleToScene(built, styleRef.current, scene);
      const envNow = computeEnvironmentState(
        resolveHourJst(timeModeRef.current, customHourRef.current, tzRef.current)
      );
      applyEnvironmentToScene(envNow, styleRef.current, scene, hemi, sun, built);
      scene.add(built.group);
      builtRef.current = built;

      const maxVeh = resolvedProfile === "low" ? 45 : resolvedProfile === "high" ? 185 : 110;
      const maxCrowd = resolvedProfile === "low" ? 100 : resolvedProfile === "high" ? 380 : 240;
      const carsPerTrain = resolvedProfile === "low" ? 4 : resolvedProfile === "high" ? 8 : 6;
      const traffic = createLiveTrafficSystem(
        chunk,
        terrain,
        maxVeh,
        maxCrowd,
        built.signalLights,
        carsPerTrain
      );
      traffic.setVisualStyle(styleRef.current);
      traffic.setNightFactor(envNow.nightFactor);
      traffic.setLightTrails(fxRef.current.lightTrails);
      if (fxRef.current.wetRoads && styleRef.current === "real") {
        const rMat = built.roadMesh.material as THREE.MeshStandardMaterial;
        rMat.bumpMap = postFx.wetRoadBumpMap;
        rMat.bumpScale = 0.08;
        rMat.roughnessMap = postFx.wetRoadRoughMap;
        rMat.roughness = 0.34;
        rMat.metalness = 0.38;
        rMat.envMap = fxRef.current.reflections ? postFx.envMap : null;
        rMat.envMapIntensity = 0.9;
        rMat.needsUpdate = true;
      }
      built.group.visible = modeRef.current !== "subsurface";
      traffic.group.visible = modeRef.current !== "subsurface";
      scene.add(traffic.group);
      trafficRef.current = traffic;

      chunkRef.current = chunk;
      controller.setWorldData(chunk.buildings, chunk.rails);
      drive.setBuildings(chunk.buildings);

      // Update tactical CANDIDATES radar with live OSM stations/landmarks + preset fallback
      if (chunk.pois.length > 0) {
        const poiItems: TravellerPresetCandidate[] = chunk.pois.slice(0, 4).map((p, idx) => ({
          id: p.id,
          code: p.kind === "station" ? `ST0${idx + 1}` : `LM0${idx + 1}`,
          name: p.name.toUpperCase().slice(0, 18),
          status: idx === 0 ? "SCAN" : "CLEAR",
          lat: p.lat,
          lon: p.lon,
        }));
        setCandidates(poiItems);
      } else {
        setCandidates(
          TRAVELLER_DESTINATIONS.slice(0, 4).map((d, idx) => ({
            id: d.id,
            code: d.code,
            name: d.label.toUpperCase(),
            status: idx === 0 ? "SCAN" : "CLEAR",
            lat: d.lat,
            lon: d.lon,
          }))
        );
      }
    };

    // Frame 1: Render instant deterministic district immediately (zero wait!)
    const initialRadius = radiusForProfile(resolvedProfile);
    const procChunk = generateProceduralDistrict(originRef.current, initialRadius);
    mountChunk(procChunk);

    // Preload compact AWS Terrarium DEM tiles (1-4 tiny PNGs)
    terrain.preload(initialRadius + 120, abortController.signal, () => {
      if (chunkRef.current && !abortController.signal.aborted) {
        mountChunk(chunkRef.current);
      }
    });

    // Stream real OSM buildings, streets, railways, and stations (cached in IndexedDB)
    let activeDataSource: TravellerTelemetry["dataSource"] = "loading";
    loadDistrictChunk(
      originRef.current,
      resolvedProfile,
      bandwidthRef.current,
      abortController.signal
    )
      .then((chunk) => {
        if (abortController.signal.aborted) return;
        activeDataSource = chunk.source;
        mountChunk(chunk);
      })
      .catch(() => {
        activeDataSource = "procedural";
      });

    // Resize observer for crisp layout resizing
    const onResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    // Render loop with adaptive DPR & throttled HUD updates (zero React thrash!)
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;
    let elapsedSec = 0;
    let frames = 0;
    let fpsAccum = 0;
    let smoothFps = 60;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      // Pause 3D GPU rendering while 360° street-level panorama is open
      if (viewModeRef.current === "streetview") return;
      elapsedSec += dt;

      const activeMode = modeRef.current;
      const activeFx = fxRef.current;
      let driveTel: DriveTelemetry | null = null;

      if (activeMode === "drive") {
        driveTel = drive.update(dt, camera);
        trafficRef.current?.update(dt, elapsedSec);
      } else if (activeMode === "subsurface") {
        // Gentle slow drift along underground Ginza/Shibuya station concourse
        const camZ = 14 + Math.sin(elapsedSec * 0.25) * 14;
        camera.position.set(0.4, SUBWAY_DEPTH_Y + 2.4, camZ);
        camera.lookAt(-2.6, SUBWAY_DEPTH_Y + 1.8, camZ - 18);
        subway.update(dt, elapsedSec);
      } else {
        controller.update(dt, camera);
        trafficRef.current?.update(dt, elapsedSec);
      }

      const envTick = computeEnvironmentState(
        resolveHourJst(timeModeRef.current, customHourRef.current, tzRef.current)
      );
      // Sync live Sky Dome, shadows toggle & Drive headlight cones
      skyDome.group.visible = activeMode !== "subsurface" && styleRef.current === "real";
      if (skyDome.group.visible) skyDome.update(envTick, elapsedSec, camera.position);
      drive.setNightFactor(envTick.nightFactor);
      const wantShadows = resolvedProfile !== "low" && activeFx.shadows && activeMode !== "subsurface";
      if (renderer.shadowMap.enabled !== wantShadows) {
        renderer.shadowMap.enabled = wantShadows;
        sun.castShadow = wantShadows;
        renderer.shadowMap.needsUpdate = true;
      }
      bloomPass.strength = 0.24 + envTick.nightFactor * 0.34 + envTick.duskFactor * 0.14;

      postFx.update(
        dt,
        elapsedSec,
        camera.position,
        activeMode === "drive" ? drive.position : null,
        activeMode === "drive" ? drive.speedMs : 0,
        activeFx,
        envTick.nightFactor
      );

      // Gently blink Tokyo Tower / Skytree / skyscraper aviation obstruction beacons
      const bMats = builtRef.current?.beaconMaterials;
      if (bMats && bMats.length > 0) {
        const blinkOn = Math.sin(elapsedSec * 2.8) > 0.15;
        const hex = blinkOn ? 0xff2a3c : 0x450a0a;
        for (let b = 0; b < bMats.length; b++) bMats[b].color.setHex(hex);
      }

      // Reel 2-style interactive split-screen shader compare wipe (left: raw flat, right: full FX)
      if (activeFx.compareWipe && activeMode !== "subsurface") {
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        const splitX = Math.floor(w * Math.max(0.05, Math.min(0.95, activeFx.wipePosition)));
        renderer.setScissorTest(true);

        // Left half: raw un-textured flat view (FX disabled)
        renderer.setScissor(0, 0, splitX, h);
        const prevFxVis = postFx.group.visible;
        const prevTrafficVis = trafficRef.current?.group.visible ?? true;
        postFx.group.visible = false;
        if (trafficRef.current) trafficRef.current.group.visible = false;
        renderer.render(scene, camera);

        // Right half: full Tokyo FX view
        renderer.setScissor(splitX, 0, w - splitX, h);
        postFx.group.visible = prevFxVis;
        if (trafficRef.current) trafficRef.current.group.visible = prevTrafficVis;
        renderer.render(scene, camera);

        renderer.setScissorTest(false);
      } else {
        renderer.setScissorTest(false);
        if (activeFx.bloom && resolvedProfile !== "low" && activeMode !== "subsurface") {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }
      }

      frames++;
      fpsAccum += dt;
      hudTimer += dt;

      if (hudTimer >= 0.18) {
        const instFps = fpsAccum > 0 ? frames / fpsAccum : 60;
        smoothFps = smoothFps * 0.65 + instFps * 0.35;
        frames = 0;
        fpsAccum = 0;
        hudTimer = 0;

        // Gentle adaptive DPR to maintain butter-smooth fps on weaker GPUs
        if (smoothFps < 34 && currentDpr > 0.85) {
          currentDpr = Math.max(0.85, currentDpr - 0.15);
          renderer.setPixelRatio(currentDpr);
        } else if (smoothFps > 54 && currentDpr < baseDpr) {
          currentDpr = Math.min(baseDpr, currentDpr + 0.1);
          renderer.setPixelRatio(currentDpr);
        }

        const posSrc = activeMode === "drive" ? drive.position : controller.position;
        const geo = enuToLatLon(posSrc.x, posSrc.z, originRef.current);
        const ground = terrain.sampleHeight(posSrc.x, posSrc.z);
        const chunk = chunkRef.current;
        const linkState: TravellerTelemetry["linkState"] =
          activeDataSource === "osm"
            ? "4/4 LIVE"
            : activeDataSource === "cache"
              ? "3/4 CACHE"
              : activeDataSource === "procedural"
                ? "2/4 LOCAL"
                : "SYNCING";

        setIsPointerLocked(controller.isPointerLocked());
        if (driveTel) setIsCockpit(driveTel.isCockpit);
        setTelemetry({
          lat: geo.lat,
          lon: geo.lon,
          altM: activeMode === "subsurface" ? SUBWAY_DEPTH_Y : terrain.getBaseElevation() + posSrc.y,
          aglM: activeMode === "subsurface" ? 0 : Math.max(0, posSrc.y - ground),
          headingDeg:
            activeMode === "drive"
              ? (((-drive.yawRad * 180) / Math.PI) % 360 + 360) % 360
              : controller.getHeadingDeg(),
          pitchDeg: activeMode === "drive" ? -6 : controller.getPitchDeg(),
          speedMs: activeMode === "drive" ? Math.abs(drive.speedMs) : controller.speedMs,
          fps: Math.round(smoothFps),
          dataSource: activeDataSource,
          bandwidthKbps: Math.round(bandwidthRef.current.getKbps()),
          bytesDownloaded: bandwidthRef.current.getTotalBytes(),
          tilesLoaded: terrain.getLoadedTileCount(),
          buildingCount: chunk?.buildings.length ?? 0,
          roadCount: chunk?.roads.length ?? 0,
          railCount: chunk?.rails.length ?? 0,
          activeTiles3d: tiles3dRef.current?.getActiveTileCount() ?? 0,
          linkState,
          depthM: activeMode === "subsurface" ? SUBWAY_DEPTH_Y : undefined,
          fovDeg: camera.fov,
          rollDeg: driveTel ? (driveTel.steeringDeg / 90) * 1.4 : 0,
          steeringDeg: driveTel?.steeringDeg,
          driveGear: driveTel?.gear,
        });
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      abortController.abort();
      resizeObserver.disconnect();
      detachControls();
      detachDrive();
      if (builtRef.current) {
        builtRef.current.dispose();
        builtRef.current = null;
      }
      if (trafficRef.current) {
        trafficRef.current.dispose();
        trafficRef.current = null;
      }
      subway.dispose();
      subwayRef.current = null;
      drive.dispose();
      driveRef.current = null;
      postFx.dispose();
      postFxRef.current = null;
      skyDome.dispose();
      composer.dispose();
      tiles3dAbortRef.current?.abort();
      if (tiles3dRef.current) {
        tiles3dRef.current.dispose();
        tiles3dRef.current = null;
      }
      terrain.dispose();
      terrainRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      hemiRef.current = null;
      sunRef.current = null;
      controllerRef.current = null;
    };
    // Re-initialize cleanly only when open, destination origin, or bandwidth profile changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, origin.lat, origin.lon, resolvedProfile]);

  const handleExit = useCallback(() => {
    const ctrl = controllerRef.current;
    if (ctrl && onSyncGlobe) {
      const g = enuToLatLon(ctrl.position.x, ctrl.position.z, originRef.current);
      onSyncGlobe(g.lat, g.lon);
    }
    onClose();
  }, [onClose, onSyncGlobe]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Traveller 3D Game View"
      className="fixed inset-0 z-[2000] overflow-hidden bg-[#04070d] text-zinc-100 select-none"
    >
      {/* Full-screen Three.js Canvas */}
      <div
        ref={containerRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
      />

      {/* Synced 360° Street-Level Panorama Viewer (Phase 3) */}
      {viewMode === "streetview" && streetAnchor && (
        <TravellerStreetView
          lat={streetAnchor.lat}
          lon={streetAnchor.lon}
          initialHeadingDeg={streetAnchor.headingDeg}
          onExitTo3D={() => setViewMode("3d")}
        />
      )}

      {/* Sci-Fi Tactical HUD Overlay (reticle, altitude/depth ladder, candidates, cockpit, CRT scanlines) */}
      <TravellerHudOverlay
        telemetry={telemetry}
        visualStyle={visualStyle}
        mode={mode}
        scanlines={fx.scanlines}
        cockpit={isCockpit}
        neonGrade={fx.neonGrade}
        candidates={candidates}
        onSelectCandidate={(c) => {
          setOrigin({ lat: c.lat, lon: c.lon });
          setLocationLabel(c.name);
          setActiveTimezone(approxTimezoneFromLon(c.lon));
        }}
        onVirtualMove={(x, z, y) => controllerRef.current?.setVirtualMove(x, z, y)}
      />

      {/* Brief Reel 1 RGB-split glitch pulse when diving into SUB-SURFACE or DRIVE */}
      {glitchFlash && (
        <div
          className="pointer-events-none fixed inset-0 z-[2009] opacity-45 mix-blend-screen"
          style={{
            background:
              "linear-gradient(90deg, rgba(239,68,68,0.45) 0%, rgba(56,189,248,0.2) 50%, rgba(34,211,238,0.45) 100%)",
          }}
        />
      )}

      {/* Interactive Split-Screen Shader Compare Wipe Divider (Reel 2 LAYER 08 / 10) */}
      {fx.compareWipe && mode !== "subsurface" && (
        <div
          className="fixed inset-0 z-[2006] pointer-events-none"
          onPointerMove={(e) => {
            if (!draggingWipe) return;
            setFx((prev) => ({
              ...prev,
              wipePosition: Math.max(0.05, Math.min(0.95, e.clientX / Math.max(1, window.innerWidth))),
            }));
          }}
          onPointerUp={() => setDraggingWipe(false)}
          style={{ pointerEvents: draggingWipe ? "auto" : "none" }}
        >
          <div
            style={{ left: `${fx.wipePosition * 100}%` }}
            className="pointer-events-auto fixed top-0 bottom-0 -ml-2 flex w-4 cursor-ew-resize items-center justify-center"
            onPointerDown={() => setDraggingWipe(true)}
          >
            <div className="h-full w-0.5 bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]" />
            <span className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-amber-300 bg-zinc-950/90 px-2.5 py-0.5 font-mono text-[8px] font-bold text-amber-200 shadow-lg">
              ◀ RAW | FX ▶
            </span>
          </div>
        </div>
      )}

      {/* Top Bar Controls */}
      <div className="pointer-events-none fixed inset-x-3 top-3 z-[2010] flex flex-wrap items-start justify-between gap-1.5 lg:flex-nowrap">
        {/* Top-Left: Location + Source Badge */}
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-cyan-400/25 bg-zinc-950/80 px-3 py-2 backdrop-blur-md">
          <Compass className="h-4 w-4 text-cyan-400" />
          <div className="leading-tight">
            <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan-300">
              <span>TRAVELLER</span>
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] text-cyan-200">
                {telemetry.linkState}
              </span>
            </div>
            <div className="text-xs font-medium text-zinc-100">{locationLabel}</div>
          </div>
          <button
            type="button"
            onClick={() => setShowDestinations((v) => !v)}
            className="ml-2 flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-200 transition hover:border-cyan-400/40 hover:bg-cyan-500/15 hover:text-cyan-200"
          >
            <MapPin className="h-3 w-3" />
            Jump
          </button>
          <button
            type="button"
            onClick={() => setShowTilesPanel((v) => !v)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] uppercase tracking-wider transition ${
              activeTiles3dCount > 0 || showTilesPanel
                ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                : "border-white/10 bg-white/5 text-zinc-300 hover:border-amber-400/40 hover:text-amber-200"
            }`}
          >
            <Layers className="h-3 w-3" />
            Tiles{activeTiles3dCount > 0 ? ` ${activeTiles3dCount}` : ""}
          </button>
        </div>

        {/* Top-Center: Mode + Visual Style Switchers */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-950/80 p-1 backdrop-blur-md">
          {(
            [
              { id: "drone", label: "Drone", Icon: Navigation },
              { id: "walk", label: "Walk", Icon: Footprints },
              { id: "rail", label: "Rail", Icon: TrainFront },
              { id: "drive", label: "Drive", Icon: CarFront },
              { id: "subsurface", label: "Sub", Icon: ArrowDownToLine },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`flex items-center gap-1 rounded-lg px-2 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
                mode === id
                  ? id === "subsurface"
                    ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50"
                    : "bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-400/50"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowFxPanel((v) => !v)}
            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
              showFxPanel || fx.compareWipe
                ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50"
                : "text-zinc-300 hover:bg-amber-500/15 hover:text-amber-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            FX
          </button>
          <button
            type="button"
            onClick={() => {
              const ctrl = controllerRef.current;
              const geo = ctrl
                ? enuToLatLon(ctrl.position.x, ctrl.position.z, originRef.current)
                : originRef.current;
              setStreetAnchor({
                lat: geo.lat,
                lon: geo.lon,
                headingDeg: ctrl?.getHeadingDeg() ?? 0,
              });
              setViewMode("streetview");
            }}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
              viewMode === "streetview"
                ? "bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-400/50"
                : "text-zinc-300 hover:bg-emerald-500/15 hover:text-emerald-200"
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            360°
          </button>
          <span className="mx-0.5 h-4 w-px bg-white/10" aria-hidden="true" />
          <Layers className="ml-1 h-3 w-3 text-zinc-500" />
          {STYLE_LABELS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setVisualStyle(s.id)}
              className={`rounded-md px-2 py-1 font-mono text-[9px] uppercase tracking-wider transition ${
                visualStyle === s.id
                  ? "bg-white/15 text-white ring-1 ring-white/30"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Top-Right: Clock + Bandwidth + Exit */}
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/10 bg-zinc-950/80 px-2.5 py-1.5 font-mono text-[10px] backdrop-blur-md">
          <span className="text-zinc-300">{clockText}</span>
          <span className="h-3 w-px bg-white/10" />
          <span className="flex items-center gap-1 text-emerald-300">
            <Wifi className="h-3 w-3" />
            {telemetry.fps} FPS
          </span>
          <span className="h-3 w-px bg-white/10" />
          <button
            type="button"
            onClick={handleExit}
            aria-label="Exit Traveller 3D View"
            className="flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-rose-200 transition hover:bg-rose-500/30"
          >
            <X className="h-3.5 w-3.5" />
            Exit
          </button>
        </div>
      </div>

      {/* Live FX Stack Popover (Reel 2 & 3 instant toggles without reloading!) */}
      {showFxPanel && (
        <div className="fixed left-1/2 top-[104px] z-[2022] w-72 -translate-x-1/2 rounded-xl border border-amber-400/30 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.2em] text-amber-300">
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-3 w-3" />
              Live Graphics Stack
            </span>
            <button
              type="button"
              onClick={() => setShowFxPanel(false)}
              aria-label="Close FX panel"
              className="text-zinc-400 hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[9px]">
            {(
              [
                ["bloom", "HDR Bloom"],
                ["shadows", "Soft Shadows"],
                ["wetRoads", "Wet Roads"],
                ["rain", "Rain"],
                ["reflections", "Reflections"],
                ["godRays", "God Rays"],
                ["lightTrails", "Light Trails"],
                ["steam", "Steam / Exhaust"],
                ["neonGrade", "Neon Grade"],
                ["scanlines", "CRT Scanlines"],
                ["compareWipe", "Compare Wipe"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFx((prev) => ({ ...prev, [key]: !prev[key] }))}
                className={`rounded-lg border px-2 py-1.5 text-left uppercase tracking-wider transition ${
                  fx[key]
                    ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                    : "border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {fx[key] ? "● " : "○ "}
                {label}
              </button>
            ))}
          </div>
          <div className="mt-2 border-t border-white/10 pt-1.5 font-mono text-[8px] text-zinc-400">
            Auto-tuned for <span className="uppercase text-emerald-300">{effectiveTier}</span> tier · Toggle live while moving.
          </div>
        </div>
      )}

      {/* Quick Destination Jump Popover */}
      {showDestinations && (
        <div className="fixed left-3 top-[68px] z-[2020] max-h-[75vh] w-76 overflow-y-auto rounded-xl border border-cyan-400/25 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-md">
          <div className="mb-1 px-2 font-mono text-[9px] uppercase tracking-[0.2em] text-amber-300">
            Tokyo · 10 Districts
          </div>
          <div className="mb-2 space-y-0.5">
            {TOKYO_DISTRICTS.map((dest) => (
              <button
                key={dest.id}
                type="button"
                onClick={() => handleSelectDestination(dest)}
                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                  activeTokyoPreset?.id === dest.id
                    ? "border-amber-400/45 bg-amber-500/15"
                    : "border-transparent hover:border-cyan-400/30 hover:bg-cyan-500/10"
                }`}
              >
                <div>
                  <div className="text-xs font-medium text-zinc-100">{dest.label}</div>
                  <div className="text-[10px] text-zinc-400">{dest.subtitle}</div>
                </div>
                <span className="font-mono text-[9px] text-amber-300">{dest.code}</span>
              </button>
            ))}
          </div>
          <div className="mb-1 border-t border-white/10 px-2 pt-2 font-mono text-[9px] uppercase tracking-[0.2em] text-zinc-400">
            World Cities
          </div>
          <div className="space-y-0.5">
            {TRAVELLER_DESTINATIONS.filter((d) => d.cityGroup === "world").map((dest) => (
              <button
                key={dest.id}
                type="button"
                onClick={() => handleSelectDestination(dest)}
                className="flex w-full items-center justify-between rounded-lg border border-transparent px-2.5 py-1.5 text-left transition hover:border-cyan-400/30 hover:bg-cyan-500/10"
              >
                <div>
                  <div className="text-xs font-medium text-zinc-100">{dest.label}</div>
                  <div className="text-[10px] text-zinc-400">{dest.subtitle}</div>
                </div>
                <span className="font-mono text-[9px] text-cyan-300">{dest.code}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Optional Progressive 3D Tiles Streamer Popover (PLATEAU / Custom / Env-Gated Google) */}
      {showTilesPanel && (
        <div className="fixed left-3 top-[68px] z-[2021] w-80 rounded-xl border border-amber-400/25 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur-md">
          <div className="mb-1.5 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.2em] text-amber-300">
            <span>3D Tiles Streamer</span>
            <button
              type="button"
              onClick={() => setShowTilesPanel(false)}
              className="text-zinc-400 hover:text-zinc-100"
              aria-label="Close 3D Tiles panel"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mb-2 text-[10px] leading-relaxed text-zinc-400">
            Stream an optional OGC 3D Tiles root (<code className="text-zinc-200">tileset.json</code>) such as Japan PLATEAU LOD2 or your own Google Maps Tiles endpoint. Concurrency is capped for smooth low-end playback.
          </p>
          {activeTokyoPreset?.plateauTilesetUrl && (
            <div className="mb-2 flex gap-1.5">
              <button
                type="button"
                onClick={() => setTilesUrlInput(activeTokyoPreset.plateauTilesetUrl || "")}
                className="flex-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-left font-mono text-[8.5px] uppercase tracking-wider text-cyan-200 transition hover:bg-cyan-500/20"
              >
                PLATEAU LOD2 ({activeTokyoPreset.wardCode})
              </button>
              <button
                type="button"
                onClick={() =>
                  setTilesUrlInput(
                    (activeTokyoPreset.plateauTilesetUrl || "").replace(
                      "lod2-notexture-latest",
                      "lod2-texture-latest"
                    )
                  )
                }
                className="flex-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2 py-1 text-left font-mono text-[8.5px] uppercase tracking-wider text-amber-200 transition hover:bg-amber-500/20"
              >
                Textured (Full)
              </button>
            </div>
          )}
          <input
            type="url"
            value={tilesUrlInput}
            onChange={(e) => setTilesUrlInput(e.target.value)}
            placeholder="https://.../tileset.json"
            className="mb-2 w-full rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1.5 font-mono text-[10px] text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/50 focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleLoadTiles3d}
              className="flex-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-200 transition hover:bg-amber-500/30"
            >
              Stream Tiles
            </button>
            <button
              type="button"
              onClick={handleClearTiles3d}
              className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-300 hover:bg-white/10"
            >
              Clear
            </button>
          </div>
          {tiles3dStatus && (
            <div className="mt-2 font-mono text-[9px] text-zinc-300">{tiles3dStatus}</div>
          )}
        </div>
      )}

      {/* Right Compact Telemetry Readout */}
      <div className="pointer-events-none fixed right-3 top-28 z-[2005] hidden w-44 space-y-1 rounded-xl border border-cyan-400/20 bg-zinc-950/65 p-2.5 font-mono text-[10px] backdrop-blur-sm sm:block">
        <div className="flex justify-between text-cyan-300">
          <span>ALT</span>
          <span>{telemetry.aglM.toFixed(1)} M</span>
        </div>
        <div className="flex justify-between text-zinc-200">
          <span>HDG</span>
          <span>{telemetry.headingDeg.toFixed(0).padStart(3, "0")}°</span>
        </div>
        <div className="flex justify-between text-zinc-200">
          <span>PITCH</span>
          <span>{telemetry.pitchDeg.toFixed(1)}°</span>
        </div>
        <div className="flex justify-between text-zinc-200">
          <span>SPD</span>
          <span>{(telemetry.speedMs * 3.6).toFixed(0)} KM/H</span>
        </div>
        <div className="my-1 h-px bg-white/10" />
        <div className="text-[9px] text-zinc-400">
          {formatCoord(telemetry.lat, "N", "S")}
        </div>
        <div className="text-[9px] text-zinc-400">
          {formatCoord(telemetry.lon, "E", "W")}
        </div>
        <div className="my-1 h-px bg-white/10" />
        <div className="flex justify-between text-[9px] text-zinc-400">
          <span>BLDGS</span>
          <span className="text-zinc-200">{telemetry.buildingCount}</span>
        </div>
        <div className="flex justify-between text-[9px] text-zinc-400">
          <span>ROADS</span>
          <span className="text-zinc-200">{telemetry.roadCount}</span>
        </div>
        <div className="flex justify-between text-[9px] text-zinc-400">
          <span>RAILS</span>
          <span className="text-amber-300">{telemetry.railCount}</span>
        </div>
        {inTokyo && (
          <div className="flex justify-between text-[9px] text-zinc-400">
            <span>TRAFFIC</span>
            <span className="text-cyan-300">
              {trafficSource === "live-odpt"
                ? `ODPT ${liveTrainCount}`
                : trafficSource === "live-jartic"
                  ? "JARTIC"
                  : "JST SIM"}
            </span>
          </div>
        )}
        <div className="flex justify-between text-[9px] text-zinc-400">
          <span>TIER</span>
          <span className="uppercase text-emerald-300">{effectiveTier}</span>
        </div>
        <div className="flex justify-between text-[9px] text-zinc-400">
          <span>NET</span>
          <span className="text-emerald-300">
            {(telemetry.bytesDownloaded / 1024).toFixed(0)} KB
          </span>
        </div>
      </div>

      {/* Compact Tokyo Districts Quick-Switch Strip (positioned cleanly below header row with zero overlap) */}
      {inTokyo && (
        <div className="pointer-events-none fixed inset-x-0 top-[106px] z-[2008] flex justify-center px-3 xl:top-[62px]">
          <div className="pointer-events-auto flex max-w-[68vw] items-center gap-0.5 overflow-x-auto rounded-xl border border-amber-400/20 bg-zinc-950/75 px-1.5 py-0.5 backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TOKYO_DISTRICTS.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => handleSelectDestination(d)}
                className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider transition ${
                  activeTokyoPreset?.id === d.id
                    ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/50"
                    : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
                }`}
              >
                {d.label.replace(" Scramble", "").replace(" Station", "").replace(" Crossing", "").replace(" Bayfront", "")}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Controls & Lighting + Bandwidth Profile Bar */}
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[2010] flex flex-wrap items-end justify-between gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-950/75 px-2.5 py-1 font-mono text-[9px] text-zinc-300 backdrop-blur-md">
          <span>WASD</span>
          <span className="text-zinc-600">·</span>
          <span>Q/E Alt</span>
          <span className="text-zinc-600">·</span>
          <span>Drag</span>
          <button
            type="button"
            onClick={() => controllerRef.current?.requestPointerLock()}
            className="ml-0.5 flex items-center gap-1 rounded-md border border-cyan-400/30 bg-cyan-500/15 px-2 py-0.5 text-[9px] uppercase tracking-wider text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <MousePointerClick className="h-3 w-3" />
            {isPointerLocked ? "Locked" : "Look"}
          </button>
          <span className="mx-0.5 h-3 w-px bg-white/10" aria-hidden="true" />
          {(
            [
              { id: "live", label: "Live", Icon: Clock },
              { id: "day", label: "Day", Icon: Sun },
              { id: "dusk", label: "Dusk", Icon: Sunset },
              { id: "night", label: "Night", Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTimeMode(id)}
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 uppercase tracking-wider transition ${
                timeMode === id
                  ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Icon className="h-2.5 w-2.5" />
              {label}
            </button>
          ))}
          <input
            type="range"
            min={0}
            max={24}
            step={0.25}
            aria-label="Time of day hour"
            value={timeMode === "custom" ? customHour : resolveHourJst(timeMode, customHour, activeTimezone)}
            onChange={(e) => {
              setTimeMode("custom");
              setCustomHour(parseFloat(e.target.value));
            }}
            className="hidden h-1 w-16 accent-amber-400 sm:block"
          />
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-white/10 bg-zinc-950/75 p-1 font-mono text-[9px] backdrop-blur-md">
          <Gauge className="mx-1 h-3 w-3 text-emerald-400" />
          {BANDWIDTH_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setBandwidthProfile(opt.id)}
              className={`rounded-md px-1.5 py-1 uppercase tracking-wider transition ${
                bandwidthProfile === opt.id
                  ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
