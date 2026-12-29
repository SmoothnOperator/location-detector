"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "framer-motion";
import {
  MapPin,
  Upload,
  Crosshair,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  X,
  Terminal,
  Link2,
  Download,
  History,
  Camera,
  Layers,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Compass,
  Landmark,
  Newspaper,
  CloudSun,
  Search,
  Share2,
  Settings,
  Globe,
  Video,
  ScanText,
  Ruler,
  Radar,
  Shield,
  Sparkles,
  Zap,
} from "lucide-react";
import { usePerfMode, type PerfMode } from "@/lib/perfMode";
import {
  AMBIENT_TOUR_STOPS,
  DEFAULT_AMBIENT_PREFS,
  getAmbientVibe,
  loadAmbientPrefs,
  saveAmbientPrefs,
  type AmbientPrefs,
} from "@/lib/ambientMode";
import { ambientAudio } from "@/lib/ambientAudio";
import AmbientHud from "@/components/AmbientHud";
import MapLibreGlobe from "@/components/MapLibreGlobe";
import CctvWallModal from "@/components/CctvWallModal";
import AircraftIntelModal from "@/components/AircraftIntelModal";
import IntroSplash from "@/components/IntroSplash";
import RightLayersDeck from "@/components/RightLayersDeck";
import SpaceBackdrop from "@/components/SpaceBackdrop";

const Traveller3D = dynamic(() => import("@/components/Traveller3D"), {
  ssr: false,
});

const TRAVELLER_MENU_CITIES: {
  code: string;
  city: string;
  country: string;
  spot: string;
  lat: number;
  lon: number;
}[] = [
  { code: "IN", city: "New Delhi", country: "India", spot: "Connaught Place", lat: 28.6315, lon: 77.2167 },
  { code: "JP", city: "Tokyo", country: "Japan", spot: "Shibuya · 10 Districts · Live 3D", lat: 35.6595, lon: 139.7006 },
  { code: "US", city: "New York", country: "United States", spot: "Times Square", lat: 40.758, lon: -73.9855 },
  { code: "GB", city: "London", country: "United Kingdom", spot: "Waterloo & Thames", lat: 51.5033, lon: -0.1195 },
  { code: "FR", city: "Paris", country: "France", spot: "Chatelet & Seine", lat: 48.8584, lon: 2.3469 },
  { code: "DE", city: "Berlin", country: "Germany", spot: "Alexanderplatz", lat: 52.5219, lon: 13.4132 },
  { code: "NL", city: "Amsterdam", country: "Netherlands", spot: "Dam Square", lat: 52.3731, lon: 4.8926 },
  { code: "SG", city: "Singapore", country: "Singapore", spot: "Marina Bay", lat: 1.2839, lon: 103.8515 },
  { code: "AU", city: "Sydney", country: "Australia", spot: "Circular Quay", lat: -33.8615, lon: 151.2108 },
  { code: "AE", city: "Dubai", country: "UAE", spot: "Downtown Dubai", lat: 25.1972, lon: 55.2744 },
];
import type { ThermalSource } from "@/lib/thermalLayer";
import {
  fetchAssistantCommand,
  fetchCountryBorder,
  fetchCountryIntelLive,
  fetchGlobalCctvLive,
  fetchLayerLive,
  fetchPointIntelLive,
  fetchRainRadarFrames,
  fetchReconLive,
  fetchSweepLive,
  getApiBase,
  getNearestCctv,
  haversineKm,
  searchPlaceLive,
  setApiBase,
} from "@/lib/liveFeeds";
import {
  isValidHistoryEntry,
  parseSafeGlobeParams,
  safeHttpUrl,
  safeReadStorageJson,
  safeWriteStorageJson,
  sanitizeHistoryArray,
  validateApiBaseUrl,
} from "@/lib/security";
import type {
  ActiveLayersMap,
  ActualPoint,
  AssistantAction,
  AssistantResponse,
  CctvFeed,
  CountryIntel,
  ExifInfo,
  FlightCategory,
  FlightItem,
  FlightStatus,
  FlyTarget,
  GlobeTheme,
  HistoryEntry,
  LandmarkItem,
  LayerDataMap,
  LayerKey,
  PlaceSearchResult,
  PointIntel,
  Prediction,
  RainFrame,
  ReasoningInfo,
  ReconArc,
  ReconData,
  StreamStage,
  SweepCircle,
  SweepResult,
  VerifyImageryData,
  ViewportBounds,
} from "@/types/osint";
import ClickSpark from "@/components/reactbits/ClickSpark.jsx";
import DecryptedText from "@/components/reactbits/DecryptedText.jsx";
import ShinyText from "@/components/reactbits/ShinyText.jsx";
import SpotlightCard from "@/components/reactbits/SpotlightCard.jsx";
import CountUp from "@/components/reactbits/CountUp.jsx";
import StarBorder from "@/components/reactbits/StarBorder.jsx";
import LiteParticles2D from "@/components/LiteParticles2D";

function getTier(km: number): string {
  if (km <= 1) return "Street";
  if (km <= 25) return "City";
  if (km <= 100) return "District";
  if (km <= 300) return "State";
  return "Regional";
}

function formatUtc(date: Date): string {
  return date.toISOString().slice(11, 19) + " UTC";
}

// Isolated clock component so 1-second ticks never re-render the full workspace/globe tree
const UtcClock = React.memo(function UtcClock({ intervalMs }: { intervalMs: number }) {
  const [clock, setClock] = useState(() => formatUtc(new Date()));
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) setClock(formatUtc(new Date()));
    }, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return (
    <div className="pointer-events-auto shrink-0 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/95 px-2 py-1.5 font-mono text-[10px] text-zinc-400 shadow-lg">
      {clock}
    </div>
  );
});

function formatCompact(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

const HISTORY_KEY = "geo_detector_history_v1";

function isValidHistoryArray(v: unknown): v is HistoryEntry[] {
  return Array.isArray(v) && v.every(isValidHistoryEntry);
}

function safePreviewUrl(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.startsWith("blob:")) return raw;
  return safeHttpUrl(raw);
}

const AVIATION_LAYER_KEYS: LayerKey[] = [
  "flights",
  "private",
  "jets",
  "military",
  "cargo",
  "helicopters",
];

const LAYER_TO_FLIGHT_CATEGORY: Record<string, FlightCategory> = {
  flights: "commercial",
  private: "private",
  jets: "jets",
  military: "military",
  cargo: "cargo",
  helicopters: "helicopters",
};

const VALID_URL_LAYERS: LayerKey[] = [
  "flights",
  "private",
  "jets",
  "military",
  "cargo",
  "helicopters",
  "wildfires",
  "earthquakes",
  "news",
  "cctv",
  "cctv_previews",
  "countries",
  "satellites",
  "maritime",
  "cables",
  "hubs",
  "capitals",
  "weather_grid",
  "rainRadar",
  "clouds",
  "heatmap",
  "confidenceArcs",
];

const LOCAL_ONLY_LAYERS = new Set<LayerKey>([
  "private",
  "jets",
  "military",
  "cargo",
  "helicopters",
  "cctv_previews",
  "clouds",
  "heatmap",
  "confidenceArcs",
]);

const PRESET_MAP: Record<string, LayerKey[]> = {
  disasters: ["earthquakes", "wildfires", "news", "rainRadar"],
  airsea: [
    "flights",
    "private",
    "jets",
    "military",
    "cargo",
    "helicopters",
    "maritime",
    "satellites",
    "weather_grid",
  ],
  full: [
    "flights",
    "private",
    "jets",
    "military",
    "cargo",
    "helicopters",
    "wildfires",
    "earthquakes",
    "news",
    "cctv",
    "cctv_previews",
    "countries",
    "satellites",
    "maritime",
    "cables",
    "hubs",
    "capitals",
    "weather_grid",
    "rainRadar",
    "confidenceArcs",
  ],
  clear: [],
};

const springSnappy = { type: "spring" as const, stiffness: 360, damping: 30 };

const PIPELINE_STEPS = [
  { id: "exif", label: "EXIF" },
  { id: "geoclip", label: "GeoCLIP" },
  { id: "ocr", label: "OCR" },
  { id: "geocode", label: "Geocode" },
  { id: "landmarks", label: "Landmarks" },
  { id: "vlm", label: "VLM" },
];

const ALLOWED_ASSISTANT_ACTIONS = new Set([
  "fly_to",
  "set_layers",
  "query_scans",
  "open_country_intel",
]);

function isAssistantQuery(raw: string): boolean {
  const q = raw.trim();
  if (!q) return false;
  if (/^\/ai\b/i.test(q)) return true;
  if (/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.test(q)) return false;
  return (
    q.includes("?") ||
    /\b(show|hide|enable|disable|turn\s+on|turn\s+off|fly|zoom|find|filter|inspect|open|compare|scans|history|error|what|where|which|list)\b/i.test(
      q
    )
  );
}

function latLonToTile(lat: number, lon: number, zoom = 17) {
  const latClamped = Math.max(-85.05112878, Math.min(85.05112878, Number(lat)));
  const lonClamped = Math.max(-180, Math.min(180, Number(lon)));
  const n = 1 << zoom;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lonClamped + 180) / 360) * n)));
  const latRad = (latClamped * Math.PI) / 180;
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
    )
  );
  return {
    z: zoom,
    x,
    y,
    url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`,
  };
}

const ENVIRONMENT_SIGNAL_LABELS: Array<{
  key: keyof NonNullable<ReasoningInfo["environment_signals"]>;
  label: string;
}> = [
  { key: "architecture", label: "Architecture" },
  { key: "vegetation_terrain", label: "Terrain / Flora" },
  { key: "road_and_traffic", label: "Roads & Traffic" },
  { key: "signage_and_language", label: "Signage / Script" },
  { key: "utilities_and_plates", label: "Utilities / Plates" },
  { key: "climate_and_lighting", label: "Climate / Light" },
];

type TabId = "locate" | "news" | "recon" | "history" | "log" | "settings";

export interface OsirisWorkspaceProps {
  skipIntro?: boolean;
}

export default function OsirisWorkspace({ skipIntro = false }: OsirisWorkspaceProps = {}) {
  const [showIntro, setShowIntro] = useState(!skipIntro);
  const [activeTab, setActiveTab] = useState<TabId>("locate");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showRightDeck, setShowRightDeck] = useState(true);
  const [globeSkin, setGlobeSkin] = useState<"day" | "night">("night");
  const [theme, setTheme] = useState<GlobeTheme>("obsidian");
  const [thermalSource, setThermalSource] = useState<ThermalSource>("open-meteo");
  const [mapMode, setMapMode] = useState<"3d" | "2d">("3d");

  const handleSelectTheme = (next: GlobeTheme) => {
    setTheme(next);
    setGlobeSkin(next === "earth" ? "day" : "night");
    // Always default to live Open-Meteo data when entering Thermal mode
    if (next === "thermal") {
      setThermalSource("open-meteo");
    }
  };
  const {
    mode: perfMode,
    resolvedMode: resolvedPerf,
    isLite,
    limits: perfLimits,
    profile: perfProfile,
    measuredFps,
    fpsCalibrated,
    autoAdjustedNote,
    setMode: setPerfMode,
  } = usePerfMode();

  const [file, setFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [topK, setTopK] = useState(5);
  const [region, setRegion] = useState<"world" | "india">("world");
  const [stripExif, setStripExif] = useState(false);
  const [backendCaps, setBackendCaps] = useState<{
    checked: boolean;
    online: boolean;
    vlm: boolean;
    geoclip: boolean;
    ocr: boolean;
    mode: string;
  }>({
    checked: false,
    online: false,
    vlm: false,
    geoclip: false,
    ocr: false,
    mode: "auto",
  });

  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [landmarks, setLandmarks] = useState<LandmarkItem[]>([]);
  const [activeLayers, setActiveLayers] = useState<ActiveLayersMap>({
    earthquakes: false,
    satellites: false,
    flights: false,
    private: false,
    jets: false,
    military: false,
    cargo: false,
    helicopters: false,
    wildfires: false,
    news: false,
    cctv: false,
    cctv_previews: false,
    countries: false,
    maritime: false,
    cables: false,
    hubs: false,
    capitals: false,
    weather_grid: false,
    rainRadar: false,
    clouds: true,
    heatmap: false,
    confidenceArcs: true,
  });
  const [layerData, setLayerData] = useState<LayerDataMap>({
    earthquakes: [],
    satellites: [],
    flights: [],
    wildfires: [],
    news: [],
    cctv: [],
    countries: [],
    maritime: [],
    cables: [],
    hubs: [],
    capitals: [],
    weather_grid: [],
    live_news: [],
  });
  const [layerLoading, setLayerLoading] = useState<Partial<Record<LayerKey, boolean>>>({});
  const [aisConfigured, setAisConfigured] = useState(false);
  const [rainFrames, setRainFrames] = useState<RainFrame[]>([]);
  const [rainIndex, setRainIndex] = useState(0);
  const [rainPlaying, setRainPlaying] = useState(false);
  const [cameraWall, setCameraWall] = useState<CctvFeed[]>([]);
  const [selectedFlight, setSelectedFlight] = useState<FlightItem | null>(null);
  const [flightsUpdatedAt, setFlightsUpdatedAt] = useState<string | null>(null);
  const [flightsIsSnapshot, setFlightsIsSnapshot] = useState(false);
  const [flightsError, setFlightsError] = useState<string | null>(null);
  const [selectedFlightCountry, setSelectedFlightCountry] = useState<string | null>(null);
  const [selectedFlightStatus, setSelectedFlightStatus] = useState<"all" | FlightStatus>("all");
  const [liveNewsSource, setLiveNewsSource] = useState("");
  const [liveNewsLoading, setLiveNewsLoading] = useState(false);
  const [urlHydrated, setUrlHydrated] = useState(false);
  const [pointIntel, setPointIntel] = useState<PointIntel | null>(null);
  const [countryIntel, setCountryIntel] = useState<CountryIntel | null>(null);
  const [countryIntelLoading, setCountryIntelLoading] = useState(false);
  const [ocrText, setOcrText] = useState<string[]>([]);
  const [reasoning, setReasoning] = useState<ReasoningInfo | null>(null);
  const [streamStages, setStreamStages] = useState<StreamStage[]>([]);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyData, setVerifyData] = useState<VerifyImageryData | null>(null);
  const [verifyMode, setVerifyMode] = useState<"satellite" | "mapillary">("satellite");
  const [verifyIdx, setVerifyIdx] = useState(0);
  const [flyTarget, setFlyTarget] = useState<FlyTarget | null>(null);
  const [travellerOpen, setTravellerOpen] = useState(false);
  const [travellerMenuOpen, setTravellerMenuOpen] = useState(false);
  const travellerMenuRef = useRef<HTMLDivElement | null>(null);
  const travellerPopoverRef = useRef<HTMLDivElement | null>(null);
  const [travellerOrigin, setTravellerOrigin] = useState<{
    lat: number;
    lon: number;
    label: string;
  }>({ lat: 35.6595, lon: 139.7006, label: "Shibuya Scramble" });
  const lastViewportCenterRef = useRef<{ lat: number; lon: number; zoomedIn: boolean }>({
    lat: 35.6595,
    lon: 139.7006,
    zoomedIn: false,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [highlightCountry, setHighlightCountry] = useState<any>(null);

  const [rulerMode, setRulerMode] = useState(false);
  const [rulerPoints, setRulerPoints] = useState<{ lat: number; lon: number }[]>([]);

  useEffect(() => {
    if (!travellerMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTravellerMenuOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      const inBtn = travellerMenuRef.current?.contains(e.target) ?? false;
      const inPop = travellerPopoverRef.current?.contains(e.target) ?? false;
      if (!inBtn && !inPop) {
        setTravellerMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClickOutside);
    };
  }, [travellerMenuOpen]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [assistantResult, setAssistantResult] = useState<AssistantResponse | null>(null);

  const [sweepCircle, setSweepCircle] = useState<SweepCircle | null>(null);
  const [sweepResult, setSweepResult] = useState<SweepResult | null>(null);
  const [sweepLoading, setSweepLoading] = useState(false);
  const [sweepOpen, setSweepOpen] = useState(false);

  const [scanFilterLabel, setScanFilterLabel] = useState("");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [filteredScans, setFilteredScans] = useState<any[] | null>(null);

  const [reconTarget, setReconTarget] = useState("");
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState("");
  const [reconData, setReconData] = useState<ReconData | null>(null);
  const [reconArc, setReconArc] = useState<ReconArc | null>(null);

  const [shareCopied, setShareCopied] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getApiBase());
  const [apiTestStatus, setApiTestStatus] = useState("");

  const [exifInfo, setExifInfo] = useState<ExifInfo | null>(null);
  const [exifGps, setExifGps] = useState<{ lat: number; lon: number } | null>(null);
  const [actual, setActual] = useState<ActualPoint | null>(null);
  const [errorKm, setErrorKm] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [device, setDevice] = useState("");
  const [gpuName, setGpuName] = useState("");
  const [copiedRank, setCopiedRank] = useState<number | null>(null);
  const [selectedRank, setSelectedRank] = useState<number | null>(null);

  const [history, setHistory] = useState<HistoryEntry[]>(() =>
    sanitizeHistoryArray(
      safeReadStorageJson(HISTORY_KEY, isValidHistoryArray, []),
      12
    )
  );
  const [logs, setLogs] = useState<string[]>([
    "GeoDetector Next.js + MapLibre workspace initialized",
    "OSIRIS global coordinate grid ready",
  ]);

  const pushLog = useCallback((line: string) => {
    const ts = new Date().toISOString().slice(11, 19);
    setLogs((prev) => [...prev.slice(-19), `[${ts}] ${line}`]);
  }, []);

  const [ambientActive, setAmbientActive] = useState(false);
  const [ambientPrefs, setAmbientPrefs] = useState<AmbientPrefs>(() => ({ ...DEFAULT_AMBIENT_PREFS }));
  const [ambientTourIdx, setAmbientTourIdx] = useState(0);
  const preAmbientRef = useRef<{
    theme: GlobeTheme;
    clouds: boolean;
    mapMode: "3d" | "2d";
    drawerOpen: boolean;
    showRightDeck: boolean;
  } | null>(null);

  useEffect(() => {
    setAmbientPrefs(loadAmbientPrefs());
  }, []);

  const updateAmbientPrefs = useCallback((patch: Partial<AmbientPrefs>) => {
    setAmbientPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveAmbientPrefs(next);
      return next;
    });
  }, []);

  const ambientCountryCount = useMemo(() => {
    const s = new Set<string>();
    for (const f of layerData.flights) {
      const key = f.country_iso || f.country;
      if (key) s.add(key);
    }
    return s.size;
  }, [layerData.flights]);

  const enterAmbientMode = useCallback(() => {
    if (ambientActive) return;
    preAmbientRef.current = {
      theme,
      clouds: activeLayers.clouds,
      mapMode,
      drawerOpen,
      showRightDeck,
    };
    const vibe = getAmbientVibe(ambientPrefs.vibe);
    setDrawerOpen(false);
    setShowRightDeck(false);
    setTravellerMenuOpen(false);
    setSearchOpen(false);
    if (mapMode !== "3d") setMapMode("3d");
    setTheme(vibe.theme);
    setGlobeSkin(vibe.theme === "earth" ? "day" : "night");
    setActiveLayers((prev) => ({ ...prev, clouds: vibe.clouds }));
    setAmbientActive(true);
    pushLog(`Ambient Mode ON (${vibe.label}) — press Esc to exit`);
  }, [ambientActive, ambientPrefs.vibe, activeLayers.clouds, drawerOpen, mapMode, pushLog, showRightDeck, theme]);

  const exitAmbientMode = useCallback(() => {
    ambientAudio.stop();
    setAmbientPrefs((prev) => (prev.audioEnabled ? { ...prev, audioEnabled: false } : prev));
    const snap = preAmbientRef.current;
    preAmbientRef.current = null;
    if (snap) {
      setTheme(snap.theme);
      setGlobeSkin(snap.theme === "earth" ? "day" : "night");
      setActiveLayers((prev) => ({ ...prev, clouds: snap.clouds }));
      setMapMode(snap.mapMode);
      setDrawerOpen(snap.drawerOpen);
      setShowRightDeck(snap.showRightDeck);
    }
    setAmbientActive(false);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    pushLog("Ambient Mode OFF — workspace restored");
  }, [pushLog]);

  // Apply selected Ambient vibe live while already in Ambient Mode
  useEffect(() => {
    if (!ambientActive) return;
    const vibe = getAmbientVibe(ambientPrefs.vibe);
    setTheme(vibe.theme);
    setGlobeSkin(vibe.theme === "earth" ? "day" : "night");
    setActiveLayers((prev) => (prev.clouds === vibe.clouds ? prev : { ...prev, clouds: vibe.clouds }));
  }, [ambientActive, ambientPrefs.vibe]);

  // Sync optional procedural Web Audio pad (strictly OFF unless explicitly toggled)
  useEffect(() => {
    if (ambientActive && ambientPrefs.audioEnabled) {
      ambientAudio.start(ambientPrefs.audioVolume);
    } else {
      ambientAudio.stop();
    }
    return () => {
      ambientAudio.stop();
    };
  }, [ambientActive, ambientPrefs.audioEnabled, ambientPrefs.audioVolume]);

  // Optional 10-city guided world tour while Ambient Mode is active
  useEffect(() => {
    if (!ambientActive || !ambientPrefs.tourEnabled) return;
    const flyToStop = (idx: number) => {
      const stop = AMBIENT_TOUR_STOPS[idx % AMBIENT_TOUR_STOPS.length];
      setFlyTarget({
        lat: stop.lat,
        lng: stop.lon,
        zoom: stop.zoom,
        ts: Date.now(),
      });
    };
    flyToStop(ambientTourIdx);
    const id = setInterval(() => {
      if (document.hidden) return;
      setAmbientTourIdx((prev) => {
        const next = (prev + 1) % AMBIENT_TOUR_STOPS.length;
        flyToStop(next);
        return next;
      });
    }, 20000);
    return () => clearInterval(id);
    // Intentionally reset timer only when toggling Ambient or Tour
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambientActive, ambientPrefs.tourEnabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        if (ambientActive) exitAmbientMode();
      } else if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "a") {
          if (ambientActive) exitAmbientMode();
          else enterAmbientMode();
        } else if (k === "f" && ambientActive) {
          if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
          } else {
            document.exitFullscreen().catch(() => {});
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ambientActive, enterAmbientMode, exitAmbientMode]);

  // Read shareable URL params (?lat=&lng=&z=&layers=) on load
  useEffect(() => {
    const safeParams = parseSafeGlobeParams(
      window.location.search,
      VALID_URL_LAYERS
    );
    if (safeParams.mode) {
      setMapMode(safeParams.mode);
    }
    if (safeParams.theme) {
      handleSelectTheme(safeParams.theme);
    }

    if (
      safeParams.hasCoords &&
      safeParams.lat !== null &&
      safeParams.lng !== null
    ) {
      const { lat, lng, z } = safeParams;
      setShowIntro(false);
      setFlyTarget({
        lat,
        lng,
        altitude: z !== null ? z : 0.48,
        ts: Date.now(),
      });
      setActual({ lat, lon: lng, source: "shared-link" });
      fetchPointIntelLive(lat, lng)
        .then((info) => setPointIntel(info))
        .catch(() => {});
    }

    if (safeParams.layers !== null) {
      const requested = [...safeParams.layers];
      if (requested.includes("cctv_previews") && !requested.includes("cctv")) {
        requested.push("cctv");
      }
      if (requested.length > 0) {
        setShowIntro(false);
        setActiveLayers((prev) => {
          const next = { ...prev };
          for (const id of VALID_URL_LAYERS) {
            next[id] = requested.includes(id);
          }
          return next;
        });
        if (
          requested.some((id) => AVIATION_LAYER_KEYS.includes(id)) &&
          !requested.includes("flights")
        ) {
          requested.push("flights");
        }
        requested.forEach((id) => {
          if (id === "rainRadar") {
            fetchRainRadarFrames()
              .then(({ frames }) => {
                setRainFrames(frames);
                setRainIndex(Math.max(0, frames.length - 1));
              })
              .catch(() => {});
          } else if (id === "cctv") {
            setLayerLoading((prev) => ({ ...prev, cctv: true }));
            fetchGlobalCctvLive((partial) => {
              setLayerData((prev) => ({ ...prev, cctv: partial }));
            })
              .then(({ items }) => {
                setLayerData((prev) => ({ ...prev, cctv: items }));
              })
              .catch(() => {})
              .finally(() => {
                setLayerLoading((prev) => ({ ...prev, cctv: false }));
              });
          } else if (!LOCAL_ONLY_LAYERS.has(id)) {
            setLayerLoading((prev) => ({ ...prev, [id]: true }));
            fetchLayerLive(id)
              .then(({ items, aisConfigured: aisOk, flightMeta }) => {
                if (id === "flights") {
                  if (items.length > 0) {
                    setLayerData((prev) => ({ ...prev, flights: items }));
                    setFlightsError(null);
                  }
                  if (flightMeta?.updatedAt) {
                    setFlightsUpdatedAt(flightMeta.updatedAt);
                  }
                } else {
                  setLayerData((prev) => ({ ...prev, [id]: items }));
                }
                if (id === "maritime" && typeof aisOk === "boolean") {
                  setAisConfigured(aisOk);
                }
              })
              .catch(() => {
                if (id === "flights") {
                  setFlightsError("Retrying live feed…");
                }
              })
              .finally(() => {
                setLayerLoading((prev) => ({ ...prev, [id]: false }));
              });
          }
        });
      }
    } else {
      // Flights start OFF on bare "/" (loaded on demand via Aviation drawer, presets, or ?layers=)
      pushLog("Aviation ready (enable flights in the right rail)");
    }
    setUrlHydrated(true);
  }, []);

  // Sync active layers into URL query string (?layers=...)
  useEffect(() => {
    if (!urlHydrated) return;
    const url = new URL(window.location.href);
    const activeIds = VALID_URL_LAYERS.filter((id) => activeLayers[id]);
    const defaultSet = new Set<LayerKey>(["confidenceArcs", "clouds"]);
    const isDefaultOnly =
      activeIds.length === defaultSet.size && activeIds.every((id) => defaultSet.has(id));
    if (activeIds.length === 0 || isDefaultOnly) {
      url.searchParams.delete("layers");
    } else {
      url.searchParams.set("layers", activeIds.join(","));
    }
    if (mapMode === "2d") {
      url.searchParams.set("mode", "2d");
    } else {
      url.searchParams.delete("mode");
    }
    if (theme !== "obsidian") {
      url.searchParams.set("theme", theme);
    } else {
      url.searchParams.delete("theme");
    }
    window.history.replaceState({}, "", url.toString());
  }, [activeLayers, mapMode, theme, urlHydrated]);

  useEffect(() => {
    const base = getApiBase();
    const isStaticPages =
      typeof window !== "undefined" &&
      window.location.hostname.endsWith(".github.io") &&
      !base;
    if (isStaticPages) {
      setDevice("LIVE WEB");
      pushLog("Static web mode active — connect Cloud Backend in Settings for live AI/flights");
      return;
    }
    fetch(`${base}/api/health`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        const dev = String(data.device || "cpu").toUpperCase();
        setDevice(dev);
        setBackendCaps({
          checked: true,
          online: true,
          vlm: Boolean(data.vlm_available),
          geoclip: Boolean(data.geoclip_available),
          ocr: Boolean(data.ocr_available),
          mode: String(data.geoloc_mode || "auto"),
        });
        if (typeof data.ais_configured === "boolean") {
          setAisConfigured(data.ais_configured);
        }
        if (data.gpu_name) {
          setGpuName(String(data.gpu_name).replace("NVIDIA GeForce ", ""));
          pushLog(
            `Inference engine online (${dev} · ${data.gpu_name}${
              data.vram_gb ? ` ${data.vram_gb}GB` : ""
            })`
          );
        } else {
          pushLog(`Inference engine online (${dev})`);
        }
      })
      .catch(() => {
        setDevice("LIVE WEB");
        setBackendCaps({
          checked: true,
          online: false,
          vlm: false,
          geoclip: false,
          ocr: false,
          mode: "offline",
        });
        pushLog("Live OSINT feeds active (24/7 direct mode)");
      });
  }, [pushLog]);

  const onFileSelected = useCallback(
    (selected?: File) => {
      if (!selected) return;
      setFile(selected);
      setImageUrl("");
      setPreviewUrl(URL.createObjectURL(selected));
      setErrorMsg("");
      setActiveTab("locate");
      setDrawerOpen(true);
      pushLog(`Loaded image: ${selected.name || "clipboard.png"}`);
    },
    [pushLog]
  );

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items || [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            onFileSelected(blob);
            pushLog("Image pasted from clipboard");
          }
          break;
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [onFileSelected, pushLog]);

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && dropped.type.startsWith("image/")) {
      onFileSelected(dropped);
    }
  };

  const handleMapClick = useCallback(
    (lat: number, lon: number) => {
      if (rulerMode) {
        setRulerPoints((prev) => {
          const next = prev.length >= 2 ? [{ lat, lon }] : [...prev, { lat, lon }];
          if (next.length === 2) {
            const km = haversineKm(next[0].lat, next[0].lon, next[1].lat, next[1].lon);
            pushLog(`Ruler: ${km.toFixed(1)} km (${(km * 0.621371).toFixed(1)} mi)`);
          } else {
            pushLog(`Ruler A set: ${lat.toFixed(3)}, ${lon.toFixed(3)}`);
          }
          return next;
        });
        return;
      }
      setActual({ lat, lon, source: "map-click" });
      if (predictions.length > 0) {
        const km = haversineKm(predictions[0].lat, predictions[0].lon, lat, lon);
        setErrorKm(Number(km.toFixed(2)));
        pushLog(`Distance error updated: ${km.toFixed(2)} km`);
      } else {
        pushLog(`Actual pin set: ${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      }
      fetchPointIntelLive(lat, lon)
        .then((info) => {
          setPointIntel(info);
          pushLog(
            `Intel: ${info.capital?.nearest_capital || "Pin"} (${info.capital?.approx_local_time || ""})`
          );
        })
        .catch(() => {});
    },
    [predictions, pushLog, rulerMode]
  );

  const inspectCountry = useCallback(
    async (codeOrName: string) => {
      if (!codeOrName) return;
      setCountryIntelLoading(true);
      setActiveTab("locate");
      setDrawerOpen(true);
      try {
        const info = await fetchCountryIntelLive(codeOrName, layerData);
        if (info) {
          setCountryIntel(info);
          setFlyTarget({ lat: info.lat, lng: info.lon, zoom: 4, ts: Date.now() });
          pushLog(`Country Intel: ${info.name} (${info.iso2})`);
          fetchCountryBorder(info.name)
            .then((feat) => {
              if (feat) setHighlightCountry(feat);
            })
            .catch(() => {});
        }
      } catch {
        pushLog(`Warning: could not load country '${codeOrName}'`);
      } finally {
        setCountryIntelLoading(false);
      }
    },
    [layerData, pushLog]
  );

  const jumpToPlace = (place: PlaceSearchResult) => {
    setFlyTarget({ lat: place.lat, lng: place.lon, zoom: 6, ts: Date.now() });
    setActual({ lat: place.lat, lon: place.lon, source: "search" });
    setSearchOpen(false);
    pushLog(`Flew to: ${place.label.split(",")[0]}`);
    fetchPointIntelLive(place.lat, place.lon)
      .then((info) => setPointIntel(info))
      .catch(() => {});
  };

  const runGeofenceSweep = useCallback(
    async (lat: number, lon: number, radiusKm = 50) => {
      setSweepCircle({ lat, lon, radiusKm });
      setSweepOpen(true);
      setSweepLoading(true);
      setFlyTarget({ lat, lng: lon, zoom: 9, ts: Date.now() });
      pushLog(`Running ${radiusKm} km geofence sweep at ${lat.toFixed(3)}, ${lon.toFixed(3)}...`);
      try {
        const res: SweepResult = await fetchSweepLive(lat, lon, radiusKm, "json", layerData);
        setSweepResult(res);
        pushLog(`Sweep found ${res.count || 0} nearby OSINT signals`);
      } catch {
        setSweepResult({ center: { lat, lon }, radius_km: radiusKm, count: 0, counts_by_layer: {}, items: [] });
        pushLog("Warning: geofence sweep failed");
      } finally {
        setSweepLoading(false);
      }
    },
    [layerData, pushLog]
  );

  const exportSweepGeoJson = useCallback(async () => {
    if (!sweepCircle) return;
    const fc = await fetchSweepLive(
      sweepCircle.lat,
      sweepCircle.lon,
      sweepCircle.radiusKm || 50,
      "geojson",
      layerData
    );
    const blob = new Blob([JSON.stringify(fc, null, 2)], { type: "application/geo+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `geodetector_sweep_${sweepCircle.radiusKm || 50}km.geojson`;
    a.click();
    URL.revokeObjectURL(url);
    pushLog(`Exported GeoJSON (${fc.features?.length || 0} features)`);
  }, [layerData, pushLog, sweepCircle]);

  const handleReconSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = reconTarget.trim();
    if (!t) return;
    setReconLoading(true);
    setReconError("");
    setReconData(null);
    pushLog(`Running Cyber-OSINT recon: ${t}...`);
    try {
      const data: ReconData = await fetchReconLive(t);
      setReconData(data);
      if (typeof data.lat === "number" && typeof data.lon === "number") {
        const refLat = actual?.lat ?? predictions[0]?.lat ?? 28.6139;
        const refLon = actual?.lon ?? predictions[0]?.lon ?? 77.209;
        setReconArc({
          startLat: refLat,
          startLng: refLon,
          endLat: data.lat,
          endLng: data.lon,
          label: `${data.target} (${data.resolved_ip || "host"})`,
        });
        setFlyTarget({ lat: data.lat, lng: data.lon, zoom: 4.5, ts: Date.now() });
        pushLog(`Recon mapped ${data.target} -> ${data.resolved_ip || "?"}`);
      } else {
        setReconArc(null);
        pushLog(`Recon complete for ${data.target} (no geo coordinates)`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Recon lookup failed";
      setReconError(msg);
      pushLog(`Recon error: ${msg}`);
    } finally {
      setReconLoading(false);
    }
  };

  const handleViewportChange = useCallback(
    ({ altitude, bbox }: ViewportBounds) => {
      if (Array.isArray(bbox) && bbox.length === 4) {
        const [west, south, east, north] = bbox;
        if (
          Number.isFinite(west) &&
          Number.isFinite(south) &&
          Number.isFinite(east) &&
          Number.isFinite(north)
        ) {
          lastViewportCenterRef.current = {
            lat: (south + north) / 2,
            lon: (west + east) / 2,
            zoomedIn: altitude < 0.85,
          };
        }
      }
      if (altitude >= 1.2 || !Array.isArray(bbox)) return;
      // Keep global 12k+ flights pool intact (do not overwrite with regional bbox slice)
      const dynamicIds: LayerKey[] = (["earthquakes", "wildfires", "news"] as LayerKey[]).filter(
        (id) => activeLayers[id]
      );
      if (dynamicIds.length === 0) return;
      dynamicIds.forEach((id) => {
        fetchLayerLive(id, bbox)
          .then(({ items }) => {
            if (Array.isArray(items)) {
              setLayerData((prev) => ({ ...prev, [id]: items }));
            }
          })
          .catch(() => {});
      });
    },
    [activeLayers]
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dispatchAssistantActions = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async (actions: AssistantAction[] = [], scans: any[] = []) => {
      for (const act of actions) {
        if (!act || !ALLOWED_ASSISTANT_ACTIONS.has(act.type)) continue;
        if (act.type === "fly_to" && typeof act.lat === "number" && typeof act.lon === "number") {
          setFlyTarget({
            lat: act.lat,
            lng: act.lon,
            altitude: typeof act.altitude === "number" ? act.altitude : 0.75,
            ts: Date.now(),
          });
          pushLog(`OI Assist: fly_to(${act.lat.toFixed(2)}, ${act.lon.toFixed(2)})`);
        } else if (act.type === "set_layers") {
          const toEnable = (act.enable || []).filter((k): k is LayerKey =>
            VALID_URL_LAYERS.includes(k as LayerKey)
          );
          const toDisable = (act.disable || []).filter((k): k is LayerKey =>
            VALID_URL_LAYERS.includes(k as LayerKey)
          );
          if (toEnable.length || toDisable.length) {
            setActiveLayers((prev) => {
              const next = { ...prev };
              for (const k of toEnable) next[k] = true;
              for (const k of toDisable) next[k] = false;
              return next;
            });
            toEnable.forEach((id) => {
              if (id === "rainRadar") {
                fetchRainRadarFrames()
                  .then(({ frames }) => {
                    setRainFrames(frames);
                    setRainIndex(Math.max(0, frames.length - 1));
                  })
                  .catch(() => {});
              } else if (!LOCAL_ONLY_LAYERS.has(id)) {
                setLayerLoading((prev) => ({ ...prev, [id]: true }));
                fetchLayerLive(id)
                  .then(({ items }) => setLayerData((prev) => ({ ...prev, [id]: items })))
                  .catch(() => {})
                  .finally(() => setLayerLoading((prev) => ({ ...prev, [id]: false })));
              }
            });
            pushLog(`OI Assist: layers +[${toEnable.join(",")}] -[${toDisable.join(",")}]`);
          }
        } else if (act.type === "query_scans") {
          const labelParts: string[] = [];
          if (act.country) labelParts.push(act.country);
          if (typeof act.max_error_km === "number") labelParts.push(`<= ${act.max_error_km} km`);
          setScanFilterLabel(labelParts.join(" · ") || "All scans");
          setFilteredScans(Array.isArray(scans) ? scans : []);
          setActiveTab("history");
          setDrawerOpen(true);
          pushLog(`OI Assist: filtered scans (${(scans || []).length})`);
        } else if (act.type === "open_country_intel" && act.iso2) {
          inspectCountry(act.iso2);
        }
      }
    },
    [inspectCountry, pushLog]
  );

  const openVisualVerify = useCallback(async (lat: number, lon: number) => {
    setVerifyOpen(true);
    setVerifyLoading(true);
    setVerifyIdx(0);
    setVerifyData({
      lat,
      lon,
      esri_tile: latLonToTile(lat, lon, 17),
      mapillary_configured: false,
      mapillary_images: [],
    });
    setVerifyMode("satellite");
    try {
      const base = getApiBase();
      const res = await fetch(
        `${base}/api/verify-imagery?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`
      );
      if (res.ok) {
        const data: VerifyImageryData = await res.json();
        setVerifyData(data);
        if (data.mapillary_images && data.mapillary_images.length > 0) {
          setVerifyMode("mapillary");
        }
      }
    } catch {
      // Keep client-computed Esri zoom-17 tile
    } finally {
      setVerifyLoading(false);
    }
  }, []);

  const handleSearchSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setAssistantResult(null);
    try {
      if (isAssistantQuery(q)) {
        const resp: AssistantResponse = await fetchAssistantCommand(q);
        setSearchResults([]);
        setAssistantResult(resp);
        await dispatchAssistantActions(resp.actions || [], resp.scans || []);
        return;
      }
      const results = await searchPlaceLive(q);
      setSearchResults(results);
      if (results.length === 1) jumpToPlace(results[0]);
    } catch {
      setSearchResults([]);
      if (isAssistantQuery(q)) {
        setAssistantResult({
          summary: "Assistant endpoint unreachable. Connect the FastAPI backend or try a city name / lat, lon.",
          actions: [],
          provider: "offline",
        });
      }
    } finally {
      setSearching(false);
    }
  };

  const copyShareUrl = (lat: number, lon: number) => {
    const url = new URL(window.location.href);
    url.searchParams.set("lat", lat.toFixed(5));
    url.searchParams.set("lng", lon.toFixed(5));
    url.searchParams.set("z", "0.45");
    navigator.clipboard.writeText(url.toString());
    setShareCopied(true);
    pushLog("Copied shareable globe link");
    setTimeout(() => setShareCopied(false), 1600);
  };

  const copyShareLayersUrl = () => {
    const url = new URL(window.location.href);
    const activeIds = VALID_URL_LAYERS.filter((id) => activeLayers[id]);
    if (activeIds.length > 0) url.searchParams.set("layers", activeIds.join(","));
    else url.searchParams.delete("layers");
    navigator.clipboard.writeText(url.toString());
    setShareCopied(true);
    pushLog(`Copied ?layers= URL (${activeIds.length} active)`);
    setTimeout(() => setShareCopied(false), 1600);
  };

  const loadLiveNews = useCallback(async () => {
    setLiveNewsLoading(true);
    try {
      const { items, source } = await fetchLayerLive("live_news");
      setLayerData((prev) => ({ ...prev, live_news: items }));
      setLiveNewsSource(source === "backend" ? "BBC & Al Jazeera RSS" : "USGS Significant");
      pushLog(`Live News updated (${items.length} · ${source})`);
    } catch {
      pushLog("Warning: failed to load live news");
    } finally {
      setLiveNewsLoading(false);
    }
  }, [pushLog]);

  useEffect(() => {
    if (activeTab === "news" && layerData.live_news.length === 0 && !liveNewsLoading) {
      loadLiveNews();
    }
  }, [activeTab, layerData.live_news.length, liveNewsLoading, loadLiveNews]);

  const testAndSaveApiBase = async () => {
    const raw = apiUrlInput.trim();
    const cleaned = validateApiBaseUrl(raw);
    if (raw && !cleaned) {
      setApiTestStatus(
        "Invalid backend URL — use https:// (or http://localhost for local dev) without credentials."
      );
      pushLog("Rejected invalid backend URL in Settings");
      return;
    }
    const saved = setApiBase(cleaned);
    setApiUrlInput(saved);
    setApiTestStatus("Testing...");
    try {
      const res = await fetch(`${saved}/api/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const dev = String(data.device || "cpu").toUpperCase();
      setDevice(dev);
      setBackendCaps({
        checked: true,
        online: true,
        vlm: Boolean(data.vlm_available),
        geoclip: Boolean(data.geoclip_available),
        ocr: Boolean(data.ocr_available),
        mode: String(data.geoloc_mode || "auto"),
      });
      setGpuName(data.gpu_name ? String(data.gpu_name).replace("NVIDIA GeForce ", "") : "");
      setApiTestStatus(`Connected (${dev})`);
      pushLog(`Backend connected: ${saved || "local"} (${dev})`);
    } catch {
      setBackendCaps({
        checked: true,
        online: false,
        vlm: false,
        geoclip: false,
        ocr: false,
        mode: "offline",
      });
      setApiTestStatus("Unreachable — using 24/7 live web feeds");
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyPredictionPayload = useCallback((data: any) => {
    const preds: Prediction[] = data.predictions || [];
    setPredictions(preds);
    setPlaceName(data.place_name || "");
    setLandmarks(data.nearby_landmarks || []);
    setExifInfo(data.exif_info || null);
    setExifGps(data.exif_gps || null);
    setOcrText(data.ocr_text || []);
    const nextReasoning: ReasoningInfo | null = data.reasoning || null;
    setReasoning(nextReasoning);
    if (data.device) setDevice(String(data.device).toUpperCase());
    if (data.actual) setActual(data.actual);
    setErrorKm(typeof data.error_km === "number" ? data.error_km : null);

    if (
      nextReasoning &&
      typeof nextReasoning.refined_lat === "number" &&
      Number.isFinite(nextReasoning.refined_lat) &&
      typeof nextReasoning.refined_lon === "number" &&
      Number.isFinite(nextReasoning.refined_lon)
    ) {
      setFlyTarget({
        lat: nextReasoning.refined_lat,
        lng: nextReasoning.refined_lon,
        zoom: 7,
        ts: Date.now(),
      });
    } else if (preds[0]) {
      setFlyTarget({
        lat: preds[0].lat,
        lng: preds[0].lon,
        zoom: 6,
        ts: Date.now(),
      });
    }

    if (preds[0]) {
      const top = preds[0];
      pushLog(
        `Locked #1: ${top.lat.toFixed(4)}, ${top.lon.toFixed(4)} (${(
          top.probability * 100
        ).toFixed(1)}%)`
      );
      const entry: HistoryEntry = {
        id: Date.now(),
        label: data.place_name || `${top.lat.toFixed(3)}, ${top.lon.toFixed(3)}`,
        predictions: preds,
        errorKm: typeof data.error_km === "number" ? data.error_km : null,
        reasoning: data.reasoning || null,
        ts: new Date().toLocaleTimeString(),
      };
      setHistory((prev) => {
        const nextHistory = sanitizeHistoryArray([entry, ...prev], 12);
        safeWriteStorageJson(HISTORY_KEY, nextHistory);
        return nextHistory;
      });
    }
  }, [pushLog]);

  const handlePredict = async () => {
    if (!file && !imageUrl.trim()) {
      setErrorMsg("Upload a photo, paste with Ctrl+V, or enter an image URL.");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setSelectedRank(null);
    setReasoning(null);
    setStreamStages([]);
    pushLog(`Scanning image (Top-${topK}, ${region})...`);

    const formData = new FormData();
    if (file) formData.append("file", file);
    else formData.append("image_url", imageUrl.trim());
    formData.append("region", region);
    formData.append("top_k", String(topK));
    if (stripExif) formData.append("strip_exif", "true");
    if (actual) {
      formData.append("true_lat", String(actual.lat));
      formData.append("true_lon", String(actual.lon));
    }

    try {
      const base = getApiBase();
      const streamRes = await fetch(`${base}/api/predict/stream`, {
        method: "POST",
        body: formData,
      });
      const contentType = streamRes.headers.get("content-type") || "";
      if (streamRes.ok && contentType.includes("text/event-stream") && streamRes.body) {
        const reader = streamRes.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let finalPayload: any = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() || "";
          for (const chunk of chunks) {
            let evName = "message";
            const dataLines: string[] = [];
            for (const line of chunk.split("\n")) {
              if (line.startsWith("event:")) evName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            if (!dataLines.length) continue;
            const parsed = JSON.parse(dataLines.join("\n"));
            if (evName === "stage") {
              setStreamStages((prev) => [
                ...prev.filter((s) => s.step !== parsed.step),
                parsed,
              ]);
            } else if (evName === "result") {
              finalPayload = parsed;
            } else if (evName === "error") {
              throw new Error(parsed.detail || "Prediction stream failed");
            }
          }
        }
        if (!finalPayload) throw new Error("Stream ended before returning prediction results.");
        applyPredictionPayload(finalPayload);
        return;
      }

      if (streamRes.status !== 404 && streamRes.status !== 405 && !streamRes.ok) {
        const err = await streamRes.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${streamRes.status})`);
      }

      const res = await fetch(`${base}/api/predict`, { method: "POST", body: formData });
      if (!res.ok) {
        if (res.status === 404 || res.status === 405) {
          throw new Error(
            "Photo AI requires the Python backend (run `python server.py` locally or connect a Cloud AI URL in Settings). All MapLibre OSINT layers work 24/7!"
          );
        }
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${res.status})`);
      }
      applyPredictionPayload(await res.json());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Backend connection failed.";
      setErrorMsg(msg);
      pushLog(`Error: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  const copyCoords = (p: Prediction) => {
    navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`);
    setCopiedRank(p.rank);
    pushLog(`Copied #${p.rank} coordinates`);
    setTimeout(() => setCopiedRank(null), 1400);
  };

  const exportReport = (format: "json" | "csv") => {
    if (predictions.length === 0) return;
    let blob: Blob;
    let filename: string;
    if (format === "json") {
      blob = new Blob(
        [
          JSON.stringify(
            {
              place_name: placeName || null,
              error_km: errorKm,
              exif_info: exifInfo,
              exif_gps: exifGps,
              nearby_landmarks: landmarks,
              predictions,
            },
            null,
            2
          ),
        ],
        { type: "application/json" }
      );
      filename = "geodetector_report.json";
    } else {
      const rows = [
        "rank,lat,lon,probability,google_maps_url",
        ...predictions.map(
          (p) => `${p.rank},${p.lat},${p.lon},${p.probability},${p.google_maps_url}`
        ),
      ];
      blob = new Blob([rows.join("\n")], { type: "text/csv" });
      filename = "geodetector_report.csv";
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    pushLog(`Exported ${filename}`);
  };

  const loadRainRadar = useCallback(async () => {
    setLayerLoading((prev) => ({ ...prev, rainRadar: true }));
    try {
      const { frames } = await fetchRainRadarFrames();
      setRainFrames(frames);
      setRainIndex(Math.max(0, frames.length - 1));
      setRainPlaying(false);
      pushLog(`Rain radar loaded (${frames.length} RainViewer frames)`);
    } catch {
      pushLog("Warning: failed to load RainViewer radar");
    } finally {
      setLayerLoading((prev) => ({ ...prev, rainRadar: false }));
    }
  }, [pushLog]);

  const openCameraInWall = useCallback(
    (cam: CctvFeed) => {
      const cid = cam.id || `${cam.lat.toFixed(4)}-${cam.lon.toFixed(4)}`;
      const normalized: CctvFeed = { ...cam, id: cid };
      setCameraWall((prev) => {
        if (prev.some((c) => (c.id || `${c.lat.toFixed(4)}-${c.lon.toFixed(4)}`) === cid)) {
          return prev;
        }
        return prev.length >= 8 ? [...prev.slice(1), normalized] : [...prev, normalized];
      });
      pushLog(`Camera Wall: ${cam.name} (${cam.source || "public"})`);
    },
    [pushLog]
  );

  const handleToggleLayer = async (layerId: LayerKey) => {
    const nextState = !activeLayers[layerId];
    setActiveLayers((prev) => {
      const next = { ...prev, [layerId]: nextState };
      if (layerId === "cctv_previews" && nextState) {
        next.cctv = true;
      } else if (layerId === "cctv" && !nextState) {
        next.cctv_previews = false;
      }
      return next;
    });
    if (!nextState) {
      pushLog(`Layer disabled: ${layerId}`);
      return;
    }
    if (layerId === "cctv") {
      setLayerLoading((prev) => ({ ...prev, cctv: true }));
      try {
        const { items, source } = await fetchGlobalCctvLive((partial) => {
          setLayerData((prev) => ({ ...prev, cctv: partial }));
        });
        setLayerData((prev) => ({ ...prev, cctv: items }));
        pushLog(`Layer loaded: cctv (${items.length.toLocaleString()} · ${source})`);
      } catch {
        pushLog("Warning: failed to load global CCTV");
      } finally {
        setLayerLoading((prev) => ({ ...prev, cctv: false }));
      }
      return;
    }
    if (layerId === "cctv_previews") {
      if (layerData.cctv.length === 0) {
        setLayerLoading((prev) => ({ ...prev, cctv: true }));
        fetchGlobalCctvLive((partial) => {
          setLayerData((prev) => ({ ...prev, cctv: partial }));
        })
          .then(({ items, source }) => {
            setLayerData((prev) => ({ ...prev, cctv: items }));
            pushLog(`Layer loaded: cctv (${items.length.toLocaleString()} · ${source})`);
          })
          .catch(() => {})
          .finally(() => setLayerLoading((prev) => ({ ...prev, cctv: false })));
      }
      pushLog("Live CCTV preview bubbles enabled (visible at city zoom Z11.2+)");
      return;
    }
    if (layerId === "rainRadar") {
      await loadRainRadar();
      return;
    }
    if (LOCAL_ONLY_LAYERS.has(layerId)) {
      if (AVIATION_LAYER_KEYS.includes(layerId) && layerData.flights.length === 0) {
        setLayerLoading((prev) => ({ ...prev, flights: true }));
        fetchLayerLive("flights")
          .then(({ items, source, flightMeta }) => {
            setFlightsIsSnapshot(source === "snapshot");
            if (items.length > 0) {
              setLayerData((prev) => ({ ...prev, flights: items }));
              setFlightsError(null);
            } else if (source === "snapshot-unavailable") {
              setFlightsError("Connect Cloud Backend in Settings for live flights");
            }
            if (flightMeta?.updatedAt) setFlightsUpdatedAt(flightMeta.updatedAt);
            pushLog(`Layer loaded: flights (${items.length.toLocaleString()} · ${flightMeta?.countriesActive || 0} countries · ${source})`);
          })
          .catch(() => {
            setFlightsError("Retrying live feed…");
            pushLog("Warning: failed to load global flights");
          })
          .finally(() => setLayerLoading((prev) => ({ ...prev, flights: false })));
      }
      pushLog(`Layer enabled: ${layerId}`);
      return;
    }
    setLayerLoading((prev) => ({ ...prev, [layerId]: true }));
    try {
      const { items, source, aisConfigured: aisOk, flightMeta } = await fetchLayerLive(layerId);
      if (layerId === "flights") {
        if (items.length > 0) {
          setLayerData((prev) => ({ ...prev, flights: items }));
          setFlightsError(null);
        }
        if (flightMeta?.updatedAt) setFlightsUpdatedAt(flightMeta.updatedAt);
      } else {
        setLayerData((prev) => ({ ...prev, [layerId]: items }));
      }
      if (layerId === "maritime" && typeof aisOk === "boolean") {
        setAisConfigured(aisOk);
      }
      pushLog(`Layer loaded: ${layerId} (${items.length} · ${source})`);
    } catch {
      if (layerId === "flights") setFlightsError("Retrying live feed…");
      pushLog(`Warning: failed to load ${layerId}`);
    } finally {
      setLayerLoading((prev) => ({ ...prev, [layerId]: false }));
    }
  };

  const handleRefreshFlights = useCallback(() => {
    setLayerLoading((prev) => ({ ...prev, flights: true }));
    fetchLayerLive("flights")
      .then(({ items, source, flightMeta }) => {
        setFlightsIsSnapshot(source === "snapshot");
        if (items.length > 0) {
          setLayerData((prev) => ({ ...prev, flights: items }));
          setFlightsError(null);
        } else if (source === "snapshot-unavailable") {
          setFlightsError("Connect Cloud Backend in Settings for live flights");
        } else {
          setFlightsError("No aircraft returned — retrying…");
        }
        if (flightMeta?.updatedAt) setFlightsUpdatedAt(flightMeta.updatedAt);
        pushLog(
          `Aviation live sync: ${items.length.toLocaleString()} aircraft across ${flightMeta?.countriesActive || 0} countries (${source})`
        );
      })
      .catch(() => {
        setFlightsError("Backend unreachable — check Settings URL");
        pushLog("Warning: live aviation refresh failed");
      })
      .finally(() => setLayerLoading((prev) => ({ ...prev, flights: false })));
  }, [pushLog]);

  const handleSetAviationLayers = useCallback(
    (enableAll: boolean) => {
      setActiveLayers((prev) => {
        const next = { ...prev };
        for (const k of AVIATION_LAYER_KEYS) next[k] = enableAll;
        return next;
      });
      pushLog(enableAll ? "Enabled all 6 aviation categories" : "Hidden all aviation layers");
      if (enableAll && layerData.flights.length === 0) {
        handleRefreshFlights();
      }
    },
    [handleRefreshFlights, layerData.flights.length, pushLog]
  );

  const handleApplyPreset = async (presetId: string) => {
    const targetIds = PRESET_MAP[presetId] || [];
    const targetSet = new Set(targetIds);
    setActiveLayers((prev) => {
      const next = { ...prev };
      for (const id of VALID_URL_LAYERS) {
        next[id] = targetSet.has(id);
      }
      return next;
    });
    if (targetIds.length === 0) {
      pushLog("Cleared all OSINT layers");
      return;
    }
    pushLog(`Preset active: ${presetId} (${targetIds.length} layers)`);
    const toFetch = [...targetIds];
    if (
      toFetch.some((id) => AVIATION_LAYER_KEYS.includes(id)) &&
      !targetSet.has("flights")
    ) {
      toFetch.push("flights");
    }
    for (const id of toFetch) {
      if (id === "rainRadar") {
        loadRainRadar();
      } else if (id === "cctv") {
        setLayerLoading((prev) => ({ ...prev, cctv: true }));
        fetchGlobalCctvLive((partial) => {
          setLayerData((prev) => ({ ...prev, cctv: partial }));
        })
          .then(({ items }) => {
            setLayerData((prev) => ({ ...prev, cctv: items }));
          })
          .catch(() => {})
          .finally(() => {
            setLayerLoading((prev) => ({ ...prev, cctv: false }));
          });
      } else if (!LOCAL_ONLY_LAYERS.has(id)) {
        setLayerLoading((prev) => ({ ...prev, [id]: true }));
        fetchLayerLive(id)
          .then(({ items, aisConfigured: aisOk, flightMeta }) => {
            if (id === "flights") {
              if (items.length > 0) {
                setLayerData((prev) => ({ ...prev, flights: items }));
                setFlightsError(null);
              }
              if (flightMeta?.updatedAt) setFlightsUpdatedAt(flightMeta.updatedAt);
            } else {
              setLayerData((prev) => ({ ...prev, [id]: items }));
            }
            if (id === "maritime" && typeof aisOk === "boolean") {
              setAisConfigured(aisOk);
            }
          })
          .catch(() => {
            if (id === "flights") setFlightsError("Retrying live feed…");
          })
          .finally(() => {
            setLayerLoading((prev) => ({ ...prev, [id]: false }));
          });
      }
    }
  };

  useEffect(() => {
    if (!activeLayers.rainRadar || !rainPlaying || rainFrames.length < 2) return;
    const id = setInterval(() => {
      setRainIndex((prev) => (prev + 1) % rainFrames.length);
    }, 2200);
    return () => clearInterval(id);
  }, [activeLayers.rainRadar, rainPlaying, rainFrames.length]);

  const flightsEmpty = layerData.flights.length === 0;

  useEffect(() => {
    const anyAviation = AVIATION_LAYER_KEYS.some((k) => activeLayers[k]);
    const refreshIds: LayerKey[] = (
      ["satellites", "earthquakes", "wildfires", "news", "weather_grid"] as LayerKey[]
    ).filter((id) => activeLayers[id]);
    if (refreshIds.length === 0 && !anyAviation && !activeLayers.rainRadar) return;

    const isStaticNoBackend =
      typeof window !== "undefined" &&
      window.location.hostname.endsWith(".github.io") &&
      !getApiBase();

    const flightsTimer = anyAviation && !isStaticNoBackend
      ? setInterval(() => {
          if (document.hidden) return;
          fetchLayerLive("flights")
            .then(({ items, source, flightMeta }) => {
              setFlightsIsSnapshot(source === "snapshot");
              if (items.length > 0) {
                setLayerData((prev) => ({ ...prev, flights: items }));
                setFlightsError(null);
              }
              if (flightMeta?.updatedAt) setFlightsUpdatedAt(flightMeta.updatedAt);
            })
            .catch(() => {
              setFlightsError("Retrying live feed…");
            });
        }, flightsEmpty ? 4000 : perfLimits.flightsPollMs)
      : null;

    const timer = refreshIds.length
      ? setInterval(() => {
          if (document.hidden) return;
          refreshIds.forEach((id) => {
            fetchLayerLive(id)
              .then(({ items }) => {
                if (items.length > 0) setLayerData((prev) => ({ ...prev, [id]: items }));
              })
              .catch(() => {});
          });
        }, perfLimits.layersPollMs)
      : null;

    const radarTimer = activeLayers.rainRadar
      ? setInterval(() => {
          if (document.hidden) return;
          fetchRainRadarFrames()
            .then(({ frames }) => {
              if (frames.length > 0) {
                setRainFrames(frames);
                setRainIndex((prev) => Math.min(prev, frames.length - 1));
              }
            })
            .catch(() => {});
        }, perfLimits.radarPollMs)
      : null;

    return () => {
      if (flightsTimer) clearInterval(flightsTimer);
      if (timer) clearInterval(timer);
      if (radarTimer) clearInterval(radarTimer);
    };
  }, [activeLayers, flightsEmpty, perfLimits.flightsPollMs, perfLimits.layersPollMs, perfLimits.radarPollMs]);

  const visibleFlights = useMemo(() => {
    const enabled = new Set<FlightCategory>();
    for (const k of AVIATION_LAYER_KEYS) {
      if (activeLayers[k]) enabled.add(LAYER_TO_FLIGHT_CATEGORY[k]);
    }
    if (enabled.size === 0) return [];
    const countryKey = selectedFlightCountry?.toLowerCase() || "";
    return layerData.flights.filter((f) => {
      if (!enabled.has((f.category || "commercial") as FlightCategory)) return false;
      if (countryKey) {
        const cIso = (f.country_iso || "").toLowerCase();
        const cName = (f.country || "").toLowerCase();
        if (cIso !== countryKey && cName !== countryKey) return false;
      }
      if (selectedFlightStatus !== "all") {
        const st = f.emergency
          ? "emergency"
          : f.status || (f.on_ground ? "ground" : "cruising");
        if (st !== selectedFlightStatus) return false;
      }
      return true;
    });
  }, [activeLayers, layerData.flights, selectedFlightCountry, selectedFlightStatus]);

  const selectedFlightId = selectedFlight
    ? selectedFlight.id ||
      `${(selectedFlight.callsign || "unk").trim()}-${Number(selectedFlight.lat).toFixed(3)}-${Number(selectedFlight.lon).toFixed(3)}`
    : null;

  const heatmapPoints = history
    .map((h) => h?.predictions?.[0])
    .filter((p): p is Prediction => Boolean(p && typeof p.lat === "number" && typeof p.lon === "number"))
    .map((p) => ({ lat: p.lat, lon: p.lon }));

  const selectTab = (id: TabId) => {
    if (drawerOpen && activeTab === id) setDrawerOpen(false);
    else {
      setActiveTab(id);
      setDrawerOpen(true);
    }
  };

  const activeLayerCount = Object.values(activeLayers).filter(Boolean).length;
  const activeRainFrame =
    activeLayers.rainRadar && rainFrames.length > 0
      ? rainFrames[Math.min(rainIndex, rainFrames.length - 1)]
      : null;

  const railTabs: {
    id: TabId;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    badge?: number | null;
  }[] = [
    { id: "locate", icon: Crosshair, label: "Locate" },
    {
      id: "news",
      icon: Newspaper,
      label: "Live News",
      badge: layerData.live_news.length > 0 ? layerData.live_news.length : null,
    },
    { id: "recon", icon: Shield, label: "Cyber Recon" },
    {
      id: "history",
      icon: History,
      label: "History",
      badge: history.length > 0 ? history.length : null,
    },
    { id: "log", icon: Terminal, label: "Activity Log" },
    { id: "settings", icon: Settings, label: "Settings" },
  ];

  const tabTitles: Record<TabId, string> = {
    locate: "Locate Photo",
    news: "Live News Feed",
    recon: "Cyber-OSINT Recon",
    history: "Scan History",
    log: "Activity Log",
    settings: "Backend & Settings",
  };

  return (
    <ClickSpark
      sparkColor={
        theme === "tactical" ? "#10b981" : theme === "thermal" ? "#f59e0b" : "#38bdf8"
      }
      sparkSize={8}
      sparkRadius={18}
      sparkCount={perfLimits.showClickSpark ? 8 : 0}
    >
      <div
        data-theme={theme}
        className="relative h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100"
      >
        <AnimatePresence>
          {showIntro && <IntroSplash key="intro" onFinish={() => setShowIntro(false)} />}
        </AnimatePresence>

        <SpaceBackdrop lowPower={isLite} perfTier={resolvedPerf} />

        <div className="relative z-10 h-full w-full">
          <MapLibreGlobe
            lowPower={isLite}
            perfTier={resolvedPerf}
            showClouds={activeLayers.clouds && perfLimits.cloudTexWidth > 0}
            ambientActive={ambientActive}
            ambientRotate={!ambientPrefs.rotatePaused && !ambientPrefs.tourEnabled}
            ambientSpeed={ambientPrefs.rotateSpeed}
            predictions={predictions}
            refinedPin={
              reasoning &&
              typeof reasoning.refined_lat === "number" &&
              Number.isFinite(reasoning.refined_lat) &&
              typeof reasoning.refined_lon === "number" &&
              Number.isFinite(reasoning.refined_lon) &&
              (!predictions[0] ||
                haversineKm(
                  predictions[0].lat,
                  predictions[0].lon,
                  reasoning.refined_lat,
                  reasoning.refined_lon
                ) > 1.0)
                ? {
                    lat: reasoning.refined_lat,
                    lon: reasoning.refined_lon,
                    label: [reasoning.region_guess, reasoning.country_guess]
                      .filter(Boolean)
                      .join(", ") || "Vision API refined location",
                  }
                : null
            }
            actual={actual}
            onMapClick={handleMapClick}
            selectedRank={selectedRank}
            globeSkin={globeSkin}
            theme={theme}
            thermalSource={thermalSource}
            onChangeThermalSource={setThermalSource}
            mapMode={mapMode}
            loading={loading}
            earthquakes={activeLayers.earthquakes ? layerData.earthquakes : []}
            satellites={activeLayers.satellites ? layerData.satellites : []}
            flights={visibleFlights}
            selectedFlightId={selectedFlightId}
            onSelectFlight={(flight) => {
              setSelectedFlight(flight);
              pushLog(`Selected aircraft: ${flight.callsign || flight.id || "FLIGHT"} (${flight.category || "commercial"})`);
            }}
            wildfires={activeLayers.wildfires ? layerData.wildfires : []}
            news={activeLayers.news ? layerData.news : []}
            cables={activeLayers.cables ? layerData.cables : []}
            hubs={activeLayers.hubs ? layerData.hubs : []}
            capitals={activeLayers.capitals ? layerData.capitals : []}
            countries={activeLayers.countries ? layerData.countries : []}
            onSelectCountry={(iso2) => inspectCountry(iso2)}
            maritime={activeLayers.maritime ? layerData.maritime : []}
            cctv={activeLayers.cctv ? layerData.cctv : []}
            showCctvPreviews={activeLayers.cctv_previews}
            selectedCctvIds={cameraWall.map(
              (c) => c.id || `${c.lat.toFixed(4)}-${c.lon.toFixed(4)}`
            )}
            weatherGrid={activeLayers.weather_grid ? layerData.weather_grid : []}
            rainFrame={activeRainFrame}
            onSelectCctv={openCameraInWall}
            heatmapPoints={activeLayers.heatmap ? heatmapPoints : []}
            showConfidenceArcs={activeLayers.confidenceArcs}
            flyTarget={flyTarget}
            rulerMode={rulerMode}
            onToggleRuler={() => {
              setRulerMode((v) => !v);
              setRulerPoints([]);
            }}
            rulerPoints={rulerPoints}
            highlightCountry={highlightCountry}
            sweepCircle={sweepCircle}
            reconArc={reconArc}
            onViewportChange={handleViewportChange}
            dockLeftOffset={drawerOpen ? 410 : 60}
            dockRightOffset={showRightDeck ? 60 : 0}
          />
        </div>

        <AmbientHud
          active={ambientActive}
          prefs={ambientPrefs}
          onChangePrefs={updateAmbientPrefs}
          onExit={exitAmbientMode}
          flightCount={layerData.flights.length}
          countryCount={ambientCountryCount}
          tourStop={AMBIENT_TOUR_STOPS[ambientTourIdx] ?? null}
          perfLabel={perfLimits.label}
        />

        {/* Centered bottom stack for Ruler, Wind Legend, and Rain Radar scrubber */}
        {!ambientActive && (
        <div
          style={{
            left: drawerOpen ? 410 : 60,
            right: showRightDeck ? 60 : 0,
          }}
          className="pointer-events-none fixed bottom-16 z-[1000] flex flex-col items-center gap-2 px-2 transition-[left,right] duration-300"
        >
          <AnimatePresence>
            {(rulerMode || rulerPoints.length === 2) && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="pointer-events-auto flex items-center gap-2 rounded-lg border border-amber-500/40 bg-zinc-950/95 px-3 py-1.5 font-mono text-[11px] text-amber-200 shadow-xl"
              >
                <Ruler className="h-3.5 w-3.5 text-amber-400" />
                {rulerPoints.length === 0 && "Click point A on the globe"}
                {rulerPoints.length === 1 && "Now click point B to measure"}
                {rulerPoints.length === 2 &&
                  (() => {
                    const km = haversineKm(
                      rulerPoints[0].lat,
                      rulerPoints[0].lon,
                      rulerPoints[1].lat,
                      rulerPoints[1].lon
                    );
                    return (
                      <>
                        <strong>{km.toFixed(1)} km</strong>
                        <span className="text-zinc-500">·</span>
                        <span>{(km * 0.621371).toFixed(1)} mi</span>
                      </>
                    );
                  })()}
                <button
                  type="button"
                  onClick={() => {
                    setRulerPoints([]);
                    setRulerMode(false);
                  }}
                  className="ml-1 rounded px-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  ×
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {activeLayers.weather_grid && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-950/95 px-2.5 py-1 font-mono text-[10px] text-zinc-300 shadow-lg"
              >
                <span className="text-zinc-500">WIND</span>
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <span className="h-1.5 w-2.5 rounded-full bg-sky-400" />
                  &lt;15
                </span>
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <span className="h-1.5 w-2.5 rounded-full bg-emerald-400" />
                  15–30
                </span>
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <span className="h-1.5 w-2.5 rounded-full bg-amber-400" />
                  &gt;30 km/h
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {activeLayers.rainRadar && rainFrames.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-blue-500/35 bg-zinc-950/95 px-2.5 py-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  onClick={() => setRainPlaying((v) => !v)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-sky-300 transition hover:border-sky-500/60 hover:text-white"
                  title={rainPlaying ? "Pause radar loop" : "Play radar loop"}
                >
                  {rainPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
                <input
                  type="range"
                  min="0"
                  max={Math.max(0, rainFrames.length - 1)}
                  value={Math.min(rainIndex, Math.max(0, rainFrames.length - 1))}
                  onChange={(e) => {
                    setRainPlaying(false);
                    setRainIndex(Number(e.target.value));
                  }}
                  className="w-24 accent-blue-400 sm:w-32"
                />
                <span className="whitespace-nowrap font-mono text-[10px] text-zinc-200">
                  {activeRainFrame?.time
                    ? new Date(activeRainFrame.time * 1000).toISOString().slice(11, 16) + " UTC"
                    : "--:-- UTC"}
                </span>
                <span className="whitespace-nowrap rounded bg-blue-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-blue-300">
                  RAIN
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        )}

        {/* Global Search Modal (Ctrl+K) */}
        <AnimatePresence>
          {searchOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSearchOpen(false)}
              className="fixed inset-0 z-[1500] flex items-start justify-center bg-black/60 px-4 pt-24"
            >
              <motion.div
                initial={{ opacity: 0, y: -12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950/95 shadow-2xl"
              >
                <form
                  onSubmit={handleSearchSubmit}
                  className="flex items-center gap-2 border-b border-zinc-800 px-3.5 py-2.5"
                >
                  <Search className="h-4 w-4 text-zinc-400" />
                  <input
                    autoFocus
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search city, lat, lon, or /ai show earthquakes..."
                    className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-500 outline-none"
                  />
                  {searching && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
                </form>
                {assistantResult && (
                  <div className="border-b border-zinc-800 bg-sky-500/5 px-3.5 py-2.5">
                    <div className="mb-1 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-sky-300">
                      <span>OI Assist</span>
                      <span>{assistantResult.provider || "ai"}</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-200">
                      {assistantResult.summary}
                    </p>
                    {Array.isArray(assistantResult.actions) && assistantResult.actions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {assistantResult.actions.map((a, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[9px] text-sky-200"
                          >
                            {a.type}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {searchResults.length > 0 && (
                  <div className="max-h-64 divide-y divide-zinc-800/70 overflow-y-auto">
                    {searchResults.map((r, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => jumpToPlace(r)}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-zinc-200 transition hover:bg-zinc-900"
                      >
                        <span className="truncate">{r.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                          {r.lat.toFixed(2)}, {r.lon.toFixed(2)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between px-3.5 py-1.5 font-mono text-[10px] text-zinc-500">
                  <span>Enter to search or run /ai command · Esc to close</span>
                  <span>Nominatim + OI Assist</span>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Area Dossier / 50 km Geofence Sweep Drawer */}
        <AnimatePresence>
          {sweepOpen && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              className="fixed bottom-4 right-4 z-[1350] w-[320px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-emerald-500/40 bg-zinc-950/95 p-3.5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <Radar className="h-3.5 w-3.5" />
                    Area Dossier ({sweepCircle?.radiusKm || 50} km Sweep)
                  </div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {sweepCircle
                      ? `${sweepCircle.lat.toFixed(4)}, ${sweepCircle.lon.toFixed(4)}`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSweepOpen(false);
                    setSweepCircle(null);
                  }}
                  className="rounded p-1 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {sweepLoading ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Sweeping nearby OSINT snapshots...
                </div>
              ) : sweepResult ? (
                <div className="mt-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-zinc-300">
                      {sweepResult.count} signals found
                    </span>
                    <button
                      type="button"
                      onClick={exportSweepGeoJson}
                      className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] text-emerald-200 transition hover:bg-emerald-500/20"
                    >
                      <Download className="h-3 w-3" />
                      Export GeoJSON
                    </button>
                  </div>
                  {sweepResult.counts_by_layer && Object.keys(sweepResult.counts_by_layer).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(sweepResult.counts_by_layer).map(([lname, cnt]) => (
                        <span
                          key={lname}
                          className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300"
                        >
                          {lname}: {cnt}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="slim-scroll max-h-48 space-y-1 overflow-y-auto pr-0.5">
                    {(sweepResult.items || []).length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-[11px] text-zinc-500">
                        No cached OSINT signals within {sweepCircle?.radiusKm || 50} km.
                      </div>
                    ) : (
                      sweepResult.items.slice(0, 30).map((it, idx) => (
                        <button
                          key={`${it.layer}-${idx}`}
                          type="button"
                          onClick={() =>
                            setFlyTarget({ lat: it.lat, lng: it.lon, zoom: 10, ts: Date.now() })
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/60 px-2.5 py-1.5 text-left text-[10px] transition hover:border-emerald-500/40"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-zinc-200">{it.title}</div>
                            <div className="font-mono text-[9px] uppercase text-zinc-500">{it.layer}</div>
                          </div>
                          <span className="shrink-0 font-mono text-[9px] text-emerald-300">
                            {it.distance_km} km
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Visual Verification Split-View Modal */}
        <AnimatePresence>
          {verifyOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setVerifyOpen(false)}
              className="fixed inset-0 z-[1500] flex items-center justify-center bg-black/70 px-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 8 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-3xl overflow-hidden rounded-2xl border border-sky-500/35 bg-zinc-950/95 p-4 shadow-2xl"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-zinc-100">
                      Visual Verification Split-View
                    </div>
                    <div className="font-mono text-[10px] text-zinc-400">
                      {verifyData
                        ? `${verifyData.lat.toFixed(5)}, ${verifyData.lon.toFixed(5)} · Esri Z${verifyData.esri_tile?.z ?? 17}`
                        : "Loading reference imagery..."}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setVerifyMode("satellite")}
                        className={`rounded-md px-2 py-1 font-medium transition ${
                          verifyMode === "satellite"
                            ? "bg-sky-500/20 text-sky-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Esri Satellite (Z17)
                      </button>
                      <button
                        type="button"
                        onClick={() => setVerifyMode("mapillary")}
                        disabled={!verifyData?.mapillary_images?.length}
                        className={`rounded-md px-2 py-1 font-medium transition disabled:opacity-40 ${
                          verifyMode === "mapillary"
                            ? "bg-emerald-500/20 text-emerald-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Mapillary ({verifyData?.mapillary_images?.length || 0})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVerifyOpen(false)}
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60">
                    <div className="border-b border-zinc-800 px-3 py-1.5 font-mono text-[10px] text-zinc-400">
                      Uploaded Photo
                    </div>
                    <div className="flex h-72 items-center justify-center bg-zinc-950">
                      {safePreviewUrl(previewUrl) ? (
                        <img
                          src={safePreviewUrl(previewUrl)!}
                          alt="Uploaded target"
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <span className="text-xs text-zinc-500">No photo loaded</span>
                      )}
                    </div>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60">
                    <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 font-mono text-[10px] text-zinc-400">
                      <span>
                        {verifyMode === "mapillary" ? "Mapillary Street-Level" : "Esri World Imagery (Z17)"}
                      </span>
                      {verifyMode === "mapillary" && verifyData?.mapillary_images?.[verifyIdx]?.compass_angle != null && (
                        <span className="text-emerald-300">
                          HDG {Math.round(verifyData.mapillary_images[verifyIdx].compass_angle!)}°
                        </span>
                      )}
                    </div>
                    <div className="flex h-72 items-center justify-center bg-zinc-950">
                      {(() => {
                        const mapillaryUrl =
                          verifyMode === "mapillary" && verifyData?.mapillary_images?.[verifyIdx]
                            ? safeHttpUrl(verifyData.mapillary_images[verifyIdx].thumb_1024_url)
                            : null;
                        const esriUrl = verifyData?.esri_tile?.url
                          ? safeHttpUrl(verifyData.esri_tile.url)
                          : null;
                        if (verifyLoading && !esriUrl) {
                          return <Loader2 className="h-5 w-5 animate-spin text-sky-400" />;
                        }
                        if (mapillaryUrl) {
                          return (
                            <img
                              src={mapillaryUrl}
                              alt="Mapillary street view"
                              className="h-full w-full object-cover"
                            />
                          );
                        }
                        if (esriUrl) {
                          return (
                            <img
                              src={esriUrl}
                              alt="Esri World Imagery satellite crop"
                              className="h-full w-full object-cover"
                            />
                          );
                        }
                        return <span className="text-xs text-zinc-500">No imagery available</span>;
                      })()}
                    </div>
                  </div>
                </div>

                {!verifyData?.mapillary_configured && (
                  <div className="mt-2 font-mono text-[10px] text-zinc-500">
                    Tip: Set <code className="text-zinc-300">MAPILLARY_TOKEN</code> on the backend for street-level photos within 250 m.
                  </div>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Docked OSIRIS-style Global CCTV Camera Wall (up to 8 live feeds) */}
        <CctvWallModal
          cameras={cameraWall}
          onRemove={(camId) =>
            setCameraWall((prev) =>
              prev.filter((c) => (c.id || `${c.lat.toFixed(4)}-${c.lon.toFixed(4)}`) !== camId)
            )
          }
          onClear={() => setCameraWall([])}
          onFlyTo={(cam) =>
            setFlyTarget({ lat: cam.lat, lng: cam.lon, zoom: 14, ts: Date.now() })
          }
        />

        {/* OSIRIS-style Aircraft Telemetry & Route Intel Dialog */}
        <AircraftIntelModal
          flight={selectedFlight}
          allFlights={layerData.flights}
          onClose={() => setSelectedFlight(null)}
          onSelectFlight={(flight) => {
            setSelectedFlight(flight);
            setFlyTarget({ lat: flight.lat, lng: flight.lon, zoom: 7, ts: Date.now() });
          }}
        />

        {/* Right OSINT Layers Deck */}
        <AnimatePresence>
          {!ambientActive && showRightDeck && (
            <RightLayersDeck
              activeLayers={activeLayers}
              layerData={layerData}
              layerLoading={layerLoading}
              onToggleLayer={handleToggleLayer}
              onSetAviationLayers={handleSetAviationLayers}
              onRefreshFlights={handleRefreshFlights}
              flightsUpdatedAt={flightsUpdatedAt}
              flightsIsSnapshot={flightsIsSnapshot}
              flightsError={flightsError}
              selectedFlightCountry={selectedFlightCountry}
              onSelectFlightCountry={setSelectedFlightCountry}
              selectedFlightStatus={selectedFlightStatus}
              onSelectFlightStatus={setSelectedFlightStatus}
              onApplyPreset={handleApplyPreset}
              onCopyShareUrl={copyShareLayersUrl}
              shareCopied={shareCopied}
              aisConfigured={aisConfigured}
              heatmapCount={heatmapPoints.length}
              confidenceArcCount={Math.max(0, predictions.length - 1)}
              globeSkin={globeSkin}
              onChangeGlobeSkin={(skin) => handleSelectTheme(skin === "day" ? "earth" : "obsidian")}
              theme={theme}
              onChangeTheme={handleSelectTheme}
              mapMode={mapMode}
              onChangeMapMode={setMapMode}
              rainFrameCount={rainFrames.length}
              lowPower={isLite}
              onOpenTraveller={() => {
                const activePred =
                  selectedRank !== null
                    ? predictions.find((p) => p.rank === selectedRank)
                    : predictions[0];
                if (activePred && Number.isFinite(activePred.lat) && Number.isFinite(activePred.lon)) {
                  setTravellerOrigin({
                    lat: activePred.lat,
                    lon: activePred.lon,
                    label: activePred.place_name || `Prediction #${activePred.rank}`,
                  });
                } else if (lastViewportCenterRef.current.zoomedIn) {
                  setTravellerOrigin({
                    lat: lastViewportCenterRef.current.lat,
                    lon: lastViewportCenterRef.current.lon,
                    label: "Current Map Sector",
                  });
                } else {
                  setTravellerOrigin({
                    lat: 35.6595,
                    lon: 139.7006,
                    label: "Shibuya Scramble",
                  });
                }
                setTravellerOpen(true);
              }}
            />
          )}
        </AnimatePresence>

        {/* Left Floating OSIRIS-style Icon Pill Rail */}
        {!ambientActive && (
        <motion.nav
          aria-label="Workspace navigation"
          initial={{ opacity: 0, x: -14 }}
          animate={{ opacity: 1, x: 0 }}
          transition={springSnappy}
          className="gd-glass-rail fixed left-2.5 top-[58px] z-[1020] flex flex-col items-center gap-1 overflow-visible rounded-full border border-white/10 bg-zinc-950/75 p-1 backdrop-blur-md"
        >
          <div className="group relative">
            <motion.div
              whileHover={{ rotate: 90 }}
              transition={{ type: "spring", stiffness: 260, damping: 18 }}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-700/70 bg-zinc-900/70 text-sky-400"
              title="GeoDetector"
            >
              <Compass className="h-4 w-4" />
            </motion.div>
            <span className="pointer-events-none absolute left-11 top-1/2 flex -translate-y-1/2 items-center whitespace-nowrap rounded border border-white/10 bg-zinc-950/90 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100">
              GeoDetector
            </span>
          </div>

          <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

          {railTabs.map((t) => {
            const Icon = t.icon;
            const isActive = drawerOpen && activeTab === t.id;
            return (
              <div key={t.id} className="group relative">
                <button
                  type="button"
                  onClick={() => selectTab(t.id)}
                  aria-pressed={isActive}
                  aria-label={t.label}
                  title={t.label}
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                    isActive
                      ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                      : "border-transparent text-zinc-400 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {t.badge != null && (
                    <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[8px] font-bold leading-none text-zinc-950 shadow">
                      {t.badge}
                    </span>
                  )}
                  {isActive && (
                    <span className="absolute -left-[5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
                  )}
                </button>
                <span className="pointer-events-none absolute left-11 top-1/2 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded border border-white/10 bg-zinc-950/90 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                  <span>{t.label}</span>
                  {t.badge != null && <span className="text-sky-300">{t.badge}</span>}
                </span>
              </div>
            );
          })}

          <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

          <div className="group relative">
            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label={drawerOpen ? "Collapse drawer" : "Expand drawer"}
              title={drawerOpen ? "Collapse drawer" : "Expand drawer"}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              {drawerOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
            <span className="pointer-events-none absolute left-11 top-1/2 flex -translate-y-1/2 items-center whitespace-nowrap rounded border border-white/10 bg-zinc-950/90 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
              {drawerOpen ? "Hide Panel" : "Show Panel"}
            </span>
          </div>

          <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

          <div ref={travellerMenuRef} className="group relative">
            <button
              type="button"
              onClick={() => setTravellerMenuOpen((v) => !v)}
              aria-expanded={travellerMenuOpen}
              aria-label="3D Traveller — 10 Cities"
              title="3D Traveller — Explore 10 cities in 3D"
              className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                travellerMenuOpen
                  ? "border-cyan-300 bg-cyan-500/30 text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.4)]"
                  : "border-cyan-400/45 bg-cyan-500/15 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.2)] hover:border-cyan-300 hover:bg-cyan-500/30 hover:text-cyan-100"
              }`}
            >
              <Globe className="h-4 w-4" />
              <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-cyan-400 px-1 py-[1px] font-mono text-[6px] font-bold leading-none text-zinc-950 shadow">
                3D
              </span>
            </button>
            {!travellerMenuOpen && (
              <span className="pointer-events-none absolute left-11 top-1/2 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded border border-white/10 bg-zinc-950/90 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <span>3D Traveller</span>
                <span className="text-cyan-300">10 CITIES</span>
              </span>
            )}
          </div>
        </motion.nav>
        )}

        <AnimatePresence>
          {travellerMenuOpen && (
            <motion.div
              ref={travellerPopoverRef}
              key="traveller-cities-menu"
              role="menu"
              aria-label="3D Traveller 10 Cities"
              initial={{ opacity: 0, x: -8, scale: 0.97 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -8, scale: 0.97 }}
              transition={{ duration: 0.14 }}
              className="slim-scroll fixed left-[58px] top-[58px] z-[1030] max-h-[calc(100vh-88px)] w-64 overflow-y-auto rounded-2xl border border-cyan-400/25 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-md"
            >
              <div className="mb-1.5 flex items-center justify-between border-b border-white/10 px-2 pb-1.5">
                <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-300">
                  <MapPin className="h-3 w-3" />
                  3D Traveller · 10 Cities
                </span>
                <button
                  type="button"
                  onClick={() => setTravellerMenuOpen(false)}
                  aria-label="Close 3D Traveller menu"
                  className="rounded-md p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-0.5">
                {TRAVELLER_MENU_CITIES.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setTravellerOrigin({
                        lat: c.lat,
                        lon: c.lon,
                        label: `${c.city}, ${c.country} · ${c.spot}`,
                      });
                      setTravellerMenuOpen(false);
                      setTravellerOpen(true);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-transparent px-2.5 py-1.5 text-left transition hover:border-cyan-400/35 hover:bg-cyan-500/15"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-zinc-100">
                        {c.city}, <span className="text-zinc-300">{c.country}</span>
                      </div>
                      <div className="truncate text-[10px] text-zinc-400">{c.spot}</div>
                    </div>
                    <span className="ml-2 shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-cyan-300">
                      {c.code}
                    </span>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Glassmorphic Side Drawer */}
        <AnimatePresence initial={false}>
          {drawerOpen && (
            <motion.aside
              key="side-drawer"
              initial={{ x: -24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed left-[58px] top-[58px] bottom-4 z-[1010] flex w-[340px] max-w-[calc(100vw-72px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/95 shadow-2xl"
            >
              {perfLimits.showConstellationParticles && (
                <div className="pointer-events-none absolute inset-0 z-0 opacity-40">
                  <LiteParticles2D
                    colors={["#ffffff", "#38bdf8", "#10b981"]}
                    count={42}
                    speed={0.18}
                    connections
                    connectionDistance={85}
                    driftUp
                    parallax
                  />
                </div>
              )}

              <div className="relative z-10 flex h-12 shrink-0 items-center justify-between border-b border-zinc-800 px-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tracking-wide text-zinc-100">
                    {tabTitles[activeTab]}
                  </span>
                  {activeTab === "locate" && (
                    <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 ring-1 ring-zinc-800">
                      WORLD
                    </span>
                  )}
                </div>
                <motion.button
                  whileTap={{ scale: 0.88 }}
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded p-1 text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </motion.button>
              </div>

              <div className="slim-scroll relative z-10 flex-1 overflow-y-auto p-4">
                <AnimatePresence mode="wait">
                  {activeTab === "locate" && (
                    <motion.div
                      key="tab-locate"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-4"
                    >
                      <label
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                        className="group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed border-zinc-700 bg-zinc-900/50 transition hover:border-zinc-500 hover:bg-zinc-900"
                      >
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => onFileSelected(e.target.files?.[0])}
                        />
                        {safePreviewUrl(previewUrl) ? (
                          <div className="relative h-40 w-full overflow-hidden">
                            <motion.img
                              initial={{ scale: 1.05, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={{ duration: 0.3 }}
                              src={safePreviewUrl(previewUrl)!}
                              alt="Target preview"
                              className="h-full w-full object-cover"
                            />
                            {loading && (
                              <div className="pointer-events-none absolute inset-0 bg-zinc-950/35">
                                <div className="scan-laser-line" />
                              </div>
                            )}
                            <motion.button
                              whileTap={{ scale: 0.88 }}
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                setFile(null);
                                setPreviewUrl(null);
                                setImageUrl("");
                                setPredictions([]);
                                setPlaceName("");
                                setLandmarks([]);
                                setExifInfo(null);
                                setExifGps(null);
                                setActual(null);
                                setErrorKm(null);
                              }}
                              className="absolute right-2 top-2 rounded-md border border-zinc-700 bg-zinc-950/90 p-1 text-zinc-300 transition hover:border-rose-500/70 hover:text-rose-400"
                              title="Remove image"
                            >
                              <X className="h-3.5 w-3.5" />
                            </motion.button>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
                            <Upload className="h-5 w-5 text-zinc-400 transition group-hover:text-sky-400" />
                            <div className="text-xs font-medium text-zinc-200">
                              Drop image or click to upload
                            </div>
                            <div className="font-mono text-[10px] text-zinc-500">
                              JPG · PNG · WEBP · Ctrl+V
                            </div>
                          </div>
                        )}
                      </label>

                      <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 focus-within:border-zinc-600">
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        <input
                          type="url"
                          value={imageUrl}
                          onChange={(e) => {
                            const val = e.target.value;
                            setImageUrl(val);
                            const trimmed = val.trim();
                            if (trimmed) {
                              setFile(null);
                              setPreviewUrl(safeHttpUrl(trimmed));
                            } else {
                              setPreviewUrl(null);
                            }
                          }}
                          placeholder="Or paste an image URL"
                          className="w-full bg-transparent text-xs text-zinc-200 placeholder-zinc-500 outline-none"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-zinc-400">Candidate predictions</span>
                          <span className="font-mono text-xs font-medium text-zinc-200">
                            {topK}
                          </span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="10"
                          value={topK}
                          onChange={(e) => setTopK(Number(e.target.value))}
                          className="w-full accent-sky-400"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-0.5">
                          {(["world", "india"] as const).map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setRegion(r)}
                              className={`rounded-md px-2 py-1 font-mono text-[10px] uppercase transition ${
                                region === r
                                  ? "bg-sky-500/20 text-sky-300"
                                  : "text-zinc-500 hover:text-zinc-200"
                              }`}
                            >
                              {r}
                            </button>
                          ))}
                        </div>
                        <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                          <input
                            type="checkbox"
                            checked={stripExif}
                            onChange={(e) => setStripExif(e.target.checked)}
                            className="accent-emerald-400"
                          />
                          Scrub EXIF GPS
                        </label>
                      </div>

                      {backendCaps.checked && (
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9px]">
                          {backendCaps.online ? (
                            <>
                              <span
                                className={`rounded border px-1.5 py-0.5 ${
                                  backendCaps.vlm
                                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                    : "border-zinc-800 bg-zinc-900 text-zinc-500"
                                }`}
                              >
                                VLM {backendCaps.vlm ? "ON" : "OFF"}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 ${
                                  backendCaps.geoclip
                                    ? "border-sky-500/35 bg-sky-500/10 text-sky-300"
                                    : "border-zinc-800 bg-zinc-900 text-zinc-500"
                                }`}
                              >
                                GeoCLIP {backendCaps.geoclip ? "ON" : "SKIP"}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 ${
                                  backendCaps.ocr
                                    ? "border-sky-500/35 bg-sky-500/10 text-sky-300"
                                    : "border-zinc-800 bg-zinc-900 text-zinc-500"
                                }`}
                              >
                                OCR {backendCaps.ocr ? "ON" : "SKIP"}
                              </span>
                              <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 uppercase text-zinc-400">
                                {backendCaps.mode}
                              </span>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setActiveTab("settings")}
                              className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-300 transition hover:bg-amber-500/20"
                            >
                              Connect backend in Settings for photo AI
                            </button>
                          )}
                        </div>
                      )}

                      <StarBorder color="#38bdf8" speed="4.5s">
                        <motion.button
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.98 }}
                          type="button"
                          onClick={handlePredict}
                          disabled={loading}
                          className="flex w-full items-center justify-center gap-2 rounded-[7px] bg-zinc-950 py-2.5 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {loading ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                              <ShinyText text="Analyzing image..." speed={2.2} />
                            </>
                          ) : (
                            <>
                              <Crosshair className="h-3.5 w-3.5 text-sky-400" />
                              <ShinyText text="Locate Photo" speed={3.8} />
                            </>
                          )}
                        </motion.button>
                      </StarBorder>

                      <p className="text-[10px] leading-relaxed text-zinc-500">
                        Locations are probabilistic estimates from visual and environmental cues.
                        When a Vision API is enabled, a resized copy of the photo is sent to the configured provider.
                      </p>

                      {(loading || streamStages.length > 0) && (
                        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2">
                          <div className="mb-1.5 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                            <span>Pipeline Telemetry</span>
                            <span>{loading ? "Streaming..." : "Complete"}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {PIPELINE_STEPS.map((step) => {
                              const hit = streamStages.find((s) => s.step === step.id);
                              const done = hit?.status === "done";
                              const skipped = hit?.status === "skipped";
                              return (
                                <div
                                  key={step.id}
                                  className={`flex items-center justify-between rounded border px-1.5 py-1 font-mono text-[9px] ${
                                    done
                                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                      : skipped
                                      ? "border-zinc-800 bg-zinc-950/60 text-zinc-500"
                                      : "border-zinc-800 bg-zinc-950/60 text-zinc-400"
                                  }`}
                                >
                                  <span className="truncate">{step.label}</span>
                                  <span className="ml-1 shrink-0 text-[8px] opacity-80">
                                    {done ? `${Math.round(hit?.ms || 0)}ms` : skipped ? "skip" : loading ? "…" : "—"}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        <SpotlightCard onClick={undefined} className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
                          <div className="text-[10px] text-zinc-500">Top Conf</div>
                          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-zinc-100">
                            {predictions[0] ? (
                              <CountUp
                                to={predictions[0].probability * 100}
                                decimals={1}
                                suffix="%"
                              />
                            ) : (
                              "—"
                            )}
                          </div>
                        </SpotlightCard>
                        <SpotlightCard onClick={undefined} className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
                          <div className="text-[10px] text-zinc-500">Error (km)</div>
                          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-zinc-100">
                            {errorKm !== null ? <CountUp to={errorKm} decimals={1} /> : "—"}
                          </div>
                        </SpotlightCard>
                        <SpotlightCard onClick={undefined} className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
                          <div className="text-[10px] text-zinc-500">Device</div>
                          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-zinc-100">
                            {gpuName || device || "—"}
                          </div>
                        </SpotlightCard>
                      </div>

                      <AnimatePresence>
                        {errorMsg && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                          >
                            {errorMsg}
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {placeName && (
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5">
                          <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                            Estimated Location
                          </div>
                          <div className="mt-1 text-sm font-medium text-emerald-300">
                            <DecryptedText text={placeName} speed={26} maxIterations={12} />
                          </div>
                        </div>
                      )}

                      {errorKm !== null && (
                        <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2.5">
                          <div>
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                              Distance Error
                            </div>
                            <div className="font-mono text-lg font-semibold text-zinc-100">
                              <CountUp to={errorKm} decimals={2} />{" "}
                              <span className="text-xs font-normal text-zinc-400">km</span>
                            </div>
                          </div>
                          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            {getTier(errorKm)}
                          </span>
                        </div>
                      )}

                      {predictions.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                              <MapPin className="h-3.5 w-3.5 text-sky-400" />
                              Predictions
                            </span>
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {predictions[0] && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => runGeofenceSweep(predictions[0].lat, predictions[0].lon, 50)}
                                    className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300 transition hover:bg-emerald-500/20"
                                  >
                                    <Radar className="h-2.5 w-2.5" />
                                    50 km
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openVisualVerify(predictions[0].lat, predictions[0].lon)}
                                    className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300 transition hover:bg-sky-500/20"
                                  >
                                    <Camera className="h-2.5 w-2.5" />
                                    Verify
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => exportReport("json")}
                                className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:text-zinc-100"
                              >
                                <Download className="h-2.5 w-2.5" />
                                JSON
                              </button>
                              <button
                                type="button"
                                onClick={() => exportReport("csv")}
                                className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:text-zinc-100"
                              >
                                <Download className="h-2.5 w-2.5" />
                                CSV
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {predictions.map((p) => {
                              const pct = p.probability * 100;
                              const isTop = p.rank === 1;
                              return (
                                <div
                                  key={`${p.rank}-${p.lat}`}
                                  onClick={() => setSelectedRank(p.rank)}
                                  className={`cursor-pointer rounded-lg border p-2.5 transition ${
                                    isTop
                                      ? "border-sky-500/40 bg-sky-500/5"
                                      : "border-zinc-800/90 bg-zinc-900/50 hover:border-zinc-700"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span
                                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold ${
                                          isTop
                                            ? "bg-sky-400 text-zinc-950"
                                            : "bg-zinc-800 text-zinc-300"
                                        }`}
                                      >
                                        {p.rank}
                                      </span>
                                      <span className="truncate font-mono text-xs text-zinc-200">
                                        {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-0.5">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          copyCoords(p);
                                        }}
                                        className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                                      >
                                        {copiedRank === p.rank ? (
                                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                      {(() => {
                                        const mapsHref = safeHttpUrl(p.google_maps_url);
                                        if (!mapsHref) return null;
                                        return (
                                          <a
                                            href={mapsHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                                          >
                                            <ExternalLink className="h-3.5 w-3.5" />
                                          </a>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                  <div className="mt-2 flex items-center gap-2">
                                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800">
                                      <div
                                        className="h-full rounded-full"
                                        style={{
                                          width: `${Math.max(4, Math.min(100, pct))}%`,
                                          backgroundColor: isTop ? "#38bdf8" : "#10b981",
                                        }}
                                      />
                                    </div>
                                    <span className="font-mono text-[10px] text-zinc-400">
                                      {pct.toFixed(1)}%
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {reasoning && (
                        <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11px] font-medium text-sky-300">
                              <ScanText className="h-3.5 w-3.5" />
                              AI Evidence Breakdown
                            </span>
                            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[9px] text-sky-200">
                              {reasoning.confidence_tier || "Medium"}
                              {reasoning.selected_rank ? ` · #${reasoning.selected_rank}` : ""}
                            </span>
                          </div>

                          {(reasoning.region_guess || reasoning.country_guess) && (
                            <div className="mb-2 text-xs font-medium text-emerald-300">
                              {[reasoning.region_guess, reasoning.country_guess]
                                .filter(Boolean)
                                .join(", ")}
                            </div>
                          )}

                          {typeof reasoning.refined_lat === "number" &&
                            Number.isFinite(reasoning.refined_lat) &&
                            typeof reasoning.refined_lon === "number" &&
                            Number.isFinite(reasoning.refined_lon) && (() => {
                              const rLat = reasoning.refined_lat as number;
                              const rLon = reasoning.refined_lon as number;
                              const deltaKm = predictions[0]
                                ? haversineKm(predictions[0].lat, predictions[0].lon, rLat, rLon)
                                : null;
                              const mapsHref = safeHttpUrl(
                                `https://www.google.com/maps?q=${rLat.toFixed(6)},${rLon.toFixed(6)}`
                              );
                              return (
                                <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setFlyTarget({ lat: rLat, lng: rLon, zoom: 11, ts: Date.now() })
                                    }
                                    className="min-w-0 truncate text-left font-mono text-[10px] text-emerald-200 hover:underline"
                                    title="Focus Vision API refined location"
                                  >
                                    VLM {rLat.toFixed(4)}, {rLon.toFixed(4)}
                                    {deltaKm !== null && deltaKm > 1.0
                                      ? ` (${deltaKm.toFixed(0)} km shift)`
                                      : ""}
                                  </button>
                                  {mapsHref && (
                                    <a
                                      href={mapsHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="shrink-0 rounded p-0.5 text-emerald-300 hover:bg-emerald-500/20"
                                      title="Open refined coordinates in Google Maps"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </div>
                              );
                            })()}

                          {reasoning.environment_signals && (() => {
                            const entries = ENVIRONMENT_SIGNAL_LABELS.map(({ key, label }) => ({
                              key,
                              label,
                              value: reasoning.environment_signals?.[key],
                            })).filter((item) => Boolean(item.value));
                            if (entries.length === 0) return null;
                            return (
                              <div className="mb-2 grid grid-cols-1 gap-1.5">
                                {entries.map((item) => (
                                  <div
                                    key={item.key}
                                    className="rounded border border-zinc-800/90 bg-zinc-950/60 px-2 py-1.5"
                                  >
                                    <div className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                                      {item.label}
                                    </div>
                                    <div className="mt-0.5 text-[11px] leading-snug text-zinc-200">
                                      {item.value}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}

                          {reasoning.ocr_match_summary && (
                            <p className="mb-2 text-[11px] leading-relaxed text-zinc-300">
                              {reasoning.ocr_match_summary}
                            </p>
                          )}
                          {Array.isArray(reasoning.evidence_clues) && reasoning.evidence_clues.length > 0 && (
                            <ul className="space-y-1">
                              {reasoning.evidence_clues.map((clue, idx) => (
                                <li key={idx} className="flex items-start gap-1.5 text-[11px] text-zinc-200">
                                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                                  <span>{clue}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {reasoning.provider && (
                            <div className="mt-2 font-mono text-[9px] text-zinc-500">
                              {reasoning.mode === "vlm_only" ? "Located via" : "Fused via"}{" "}
                              {reasoning.provider} · {reasoning.model}
                            </div>
                          )}
                        </div>
                      )}

                      {landmarks.length > 0 && (
                        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3">
                          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                            <Landmark className="h-3.5 w-3.5 text-zinc-500" />
                            Nearby Landmarks (10 km)
                          </div>
                          <div className="space-y-1">
                            {landmarks.map((lm, i) => (
                              <div
                                key={i}
                                className="flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="truncate text-zinc-200">{lm.name}</span>
                                <span className="shrink-0 font-mono text-[9px] uppercase text-zinc-500">
                                  {lm.kind}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {pointIntel && (
                        <div className="rounded-lg border border-sky-500/25 bg-zinc-900/60 p-3">
                          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-sky-300">
                            <span className="flex items-center gap-1.5">
                              <CloudSun className="h-3.5 w-3.5" />
                              Point Intelligence
                            </span>
                            <span className="font-mono text-[10px] text-zinc-400">
                              {pointIntel.capital?.approx_local_time}{" "}
                              {pointIntel.capital?.approx_utc_offset}
                            </span>
                          </div>
                          <div className="space-y-1 font-mono text-[11px] text-zinc-300">
                            {pointIntel.place_name && (
                              <div className="truncate text-zinc-100">
                                {pointIntel.place_name}
                              </div>
                            )}
                            {pointIntel.capital && (
                              <div className="text-zinc-400">
                                Capital: {pointIntel.capital.nearest_capital},{" "}
                                {pointIntel.capital.country} ({pointIntel.capital.distance_km} km)
                              </div>
                            )}
                            {pointIntel.weather && (
                              <div className="grid grid-cols-3 gap-1 pt-1 text-[10px]">
                                <div className="rounded bg-zinc-950/70 px-1.5 py-1 text-center">
                                  <span className="text-zinc-500">TEMP </span>
                                  {pointIntel.weather.temp_c}°C
                                </div>
                                <div className="rounded bg-zinc-950/70 px-1.5 py-1 text-center">
                                  <span className="text-zinc-500">WIND </span>
                                  {pointIntel.weather.wind_kmh}
                                </div>
                                <div className="rounded bg-zinc-950/70 px-1.5 py-1 text-center">
                                  <span className="text-zinc-500">RAIN </span>
                                  {pointIntel.weather.precip_mm}mm
                                </div>
                              </div>
                            )}
                            <div className="grid grid-cols-2 gap-1.5 pt-2">
                              <a
                                href={
                                  safeHttpUrl(
                                    `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(
                                      String(pointIntel.lat)
                                    )},${encodeURIComponent(String(pointIntel.lon))}`
                                  ) || undefined
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Street View
                              </a>
                              <a
                                href={
                                  safeHttpUrl(
                                    `https://earth.google.com/web/@${encodeURIComponent(
                                      String(pointIntel.lat)
                                    )},${encodeURIComponent(
                                      String(pointIntel.lon)
                                    )},1200a,4000d,35y,0h,0t,0r`
                                  ) || undefined
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                              >
                                <Globe className="h-3 w-3" />
                                Google Earth
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  openCameraInWall(
                                    pointIntel.nearest_cctv ||
                                      getNearestCctv(pointIntel.lat, pointIntel.lon, layerData.cctv)
                                  )
                                }
                                className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
                              >
                                <Video className="h-3 w-3" />
                                {pointIntel.nearest_cctv
                                  ? `Cam (${pointIntel.nearest_cctv.distance_km}km)`
                                  : "Nearby Cam"}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyShareUrl(pointIntel.lat, pointIntel.lon)}
                                className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                              >
                                {shareCopied ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Share2 className="h-3 w-3" />
                                )}
                                {shareCopied ? "Copied!" : "Share Pin"}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => runGeofenceSweep(pointIntel.lat, pointIntel.lon, 50)}
                              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 py-1.5 text-[10px] font-medium text-emerald-200 transition hover:bg-emerald-500/20"
                            >
                              <Radar className="h-3 w-3" />
                              50 km Sweep
                            </button>
                            {pointIntel.capital?.country && (
                              <button
                                type="button"
                                onClick={() => inspectCountry(pointIntel.capital!.country)}
                                className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-violet-500/40 bg-violet-500/10 py-1.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/20"
                              >
                                <Globe className="h-3 w-3" />
                                Inspect {pointIntel.capital.country} Intel
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {(countryIntelLoading || countryIntel) && (
                        <div className="rounded-xl border border-violet-500/35 bg-zinc-900/70 p-3">
                          {countryIntelLoading && !countryIntel ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-xs text-zinc-400">
                              <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                              Loading country profile &amp; World Bank stats...
                            </div>
                          ) : (
                            countryIntel && (
                              <div className="space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    {safeHttpUrl(countryIntel.flag_url) ? (
                                      <img
                                        src={safeHttpUrl(countryIntel.flag_url)!}
                                        alt={countryIntel.name}
                                        className="h-6 w-9 shrink-0 rounded border border-zinc-700 object-cover"
                                      />
                                    ) : (
                                      <span className="text-xl">{countryIntel.flag_emoji}</span>
                                    )}
                                    <div className="min-w-0">
                                      <div className="truncate text-sm font-semibold text-zinc-100">
                                        {countryIntel.name}
                                      </div>
                                      <div className="truncate font-mono text-[10px] text-zinc-400">
                                        {countryIntel.subregion || countryIntel.region} ·{" "}
                                        {countryIntel.iso2}/{countryIntel.iso3}
                                      </div>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCountryIntel(null);
                                      setHighlightCountry(null);
                                    }}
                                    className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">CAP </span>
                                    <span className="text-zinc-200">
                                      {countryIntel.capital || "—"}
                                    </span>
                                  </div>
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">POP </span>
                                    <span className="text-zinc-200">
                                      {formatCompact(countryIntel.population)}
                                    </span>
                                  </div>
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">GDP </span>
                                    <span className="text-emerald-300">
                                      {countryIntel.indicators?.gdp_usd
                                        ? `$${formatCompact(countryIntel.indicators.gdp_usd)}`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">NET </span>
                                    <span className="text-sky-300">
                                      {countryIntel.indicators?.internet_pct != null
                                        ? `${countryIntel.indicators.internet_pct}%`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">AREA </span>
                                    <span className="text-zinc-200">
                                      {countryIntel.area_km2
                                        ? `${Math.round(countryIntel.area_km2).toLocaleString()} km²`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div className="rounded bg-zinc-950/75 px-2 py-1">
                                    <span className="text-zinc-500">DENS </span>
                                    <span className="text-zinc-200">
                                      {countryIntel.indicators?.pop_density != null
                                        ? `${Number(countryIntel.indicators.pop_density).toFixed(1)}/km²`
                                        : "—"}
                                    </span>
                                  </div>
                                </div>

                                {countryIntel.currencies && countryIntel.currencies.length > 0 && (
                                  <div className="truncate font-mono text-[10px] text-zinc-400">
                                    <span className="text-zinc-500">CUR </span>
                                    {countryIntel.currencies.slice(0, 2).join(", ")}
                                  </div>
                                )}
                                {countryIntel.languages && countryIntel.languages.length > 0 && (
                                  <div className="truncate font-mono text-[10px] text-zinc-400">
                                    <span className="text-zinc-500">LANG </span>
                                    {countryIntel.languages.slice(0, 4).join(", ")}
                                  </div>
                                )}

                                {countryIntel.weather && (
                                  <div className="grid grid-cols-3 gap-1 font-mono text-[10px]">
                                    <div className="rounded bg-zinc-950/75 px-1.5 py-1 text-center">
                                      <span className="text-zinc-500">TEMP </span>
                                      {countryIntel.weather.temp_c}°C
                                    </div>
                                    <div className="rounded bg-zinc-950/75 px-1.5 py-1 text-center">
                                      <span className="text-zinc-500">WIND </span>
                                      {countryIntel.weather.wind_kmh}
                                    </div>
                                    <div className="rounded bg-zinc-950/75 px-1.5 py-1 text-center">
                                      <span className="text-zinc-500">RAIN </span>
                                      {countryIntel.weather.precip_mm}mm
                                    </div>
                                  </div>
                                )}

                                {countryIntel.activity && (
                                  <div className="space-y-1.5 border-t border-zinc-800/80 pt-2">
                                    <div className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                                      Nearby Live Activity
                                    </div>
                                    <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
                                      <div className="rounded bg-zinc-950/75 py-1 text-amber-300">
                                        {countryIntel.activity.earthquakes_count ?? 0}
                                        <div className="text-[8px] text-zinc-500">QUAKES</div>
                                      </div>
                                      <div className="rounded bg-zinc-950/75 py-1 text-red-400">
                                        {countryIntel.activity.wildfires_count ?? 0}
                                        <div className="text-[8px] text-zinc-500">EVENTS</div>
                                      </div>
                                      <div className="rounded bg-zinc-950/75 py-1 text-sky-300">
                                        {countryIntel.activity.flights_count ?? 0}
                                        <div className="text-[8px] text-zinc-500">FLIGHTS</div>
                                      </div>
                                      <div className="rounded bg-zinc-950/75 py-1 text-purple-300">
                                        {countryIntel.activity.news_count ?? 0}
                                        <div className="text-[8px] text-zinc-500">NEWS</div>
                                      </div>
                                    </div>
                                    {countryIntel.activity.cctv?.[0] && (
                                      <button
                                        type="button"
                                        onClick={() => openCameraInWall(countryIntel.activity!.cctv[0])}
                                        className="flex w-full items-center justify-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 py-1 text-[10px] text-emerald-300 transition hover:bg-emerald-500/20"
                                      >
                                        <Video className="h-3 w-3" />
                                        Cam: {countryIntel.activity.cctv[0].name}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      )}

                      {ocrText.length > 0 && (
                        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3">
                          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                            <ScanText className="h-3.5 w-3.5 text-sky-400" />
                            Detected Text / Signs (OCR)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {ocrText.map((txt, i) => (
                              <span
                                key={i}
                                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-200"
                              >
                                {txt}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {exifInfo && (
                        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3">
                          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                            <Camera className="h-3.5 w-3.5 text-zinc-500" />
                            Image Metadata
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-zinc-300">
                            <div>
                              <span className="text-zinc-500">RES </span>
                              {exifInfo.resolution || "N/A"}
                            </div>
                            <div>
                              <span className="text-zinc-500">GPS </span>
                              {exifGps ? "Embedded" : "None"}
                            </div>
                            {exifInfo.camera && (
                              <div className="col-span-2 truncate">
                                <span className="text-zinc-500">CAM </span>
                                {exifInfo.camera}
                              </div>
                            )}
                            {exifInfo.datetime && (
                              <div className="col-span-2 truncate">
                                <span className="text-zinc-500">DATE </span>
                                {exifInfo.datetime}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "recon" && (
                    <motion.div
                      key="tab-recon"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-3"
                    >
                      <form onSubmit={handleReconSubmit} className="space-y-2">
                        <div className="text-[11px] text-zinc-400">
                          DNS, WHOIS, IP/ASN geolocation &amp; URLhaus threat lookup. Private/loopback IPs are blocked.
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={reconTarget}
                            onChange={(e) => setReconTarget(e.target.value)}
                            placeholder="example.com or 1.1.1.1"
                            className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-violet-500/60"
                          />
                          <button
                            type="submit"
                            disabled={reconLoading}
                            className="shrink-0 rounded-lg border border-violet-500/45 bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
                          >
                            {reconLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Scan"}
                          </button>
                        </div>
                      </form>
                      {reconError && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                          {reconError}
                        </div>
                      )}
                      {reconData && (
                        <div className="space-y-2.5">
                          <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 font-mono text-[10px]">
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="text-xs font-semibold text-violet-200">{reconData.target}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${
                                  reconData.threat_intel?.listed
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-emerald-500/15 text-emerald-300"
                                }`}
                              >
                                {reconData.threat_intel?.listed
                                  ? `URLhaus (${reconData.threat_intel.url_count})`
                                  : reconData.threat_intel?.status === "unavailable"
                                  ? "Threat N/A"
                                  : "Clean"}
                              </span>
                            </div>
                            <div className="space-y-1 text-zinc-300">
                              <div>
                                <span className="text-zinc-500">IP </span>
                                {reconData.resolved_ip || "—"}
                              </div>
                              {reconData.geo && (
                                <>
                                  <div>
                                    <span className="text-zinc-500">LOC </span>
                                    {[reconData.geo.city, reconData.geo.region, reconData.geo.country]
                                      .filter(Boolean)
                                      .join(", ") || "—"}
                                  </div>
                                  <div>
                                    <span className="text-zinc-500">ASN </span>
                                    {reconData.geo.asn || reconData.geo.isp || "—"}
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                          {reconData.whois && (
                            <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 font-mono text-[10px] text-zinc-300">
                              <div className="mb-1 text-[9px] uppercase tracking-wider text-zinc-500">WHOIS</div>
                              <div><span className="text-zinc-500">Registrar </span>{reconData.whois.registrar || "—"}</div>
                              <div><span className="text-zinc-500">Created </span>{reconData.whois.creation_date || "—"}</div>
                            </div>
                          )}
                          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 font-mono text-[10px]">
                            <div className="mb-1.5 text-[9px] uppercase tracking-wider text-zinc-500">DNS Records</div>
                            <div className="space-y-1">
                              {Object.entries(reconData.dns_records || {}).map(([rtype, vals]) => (
                                <div key={rtype} className="grid grid-cols-[44px_1fr] gap-2 border-b border-zinc-800/60 pb-1 last:border-b-0 last:pb-0">
                                  <span className="font-semibold text-sky-300">{rtype}</span>
                                  <span className="break-all text-zinc-300">
                                    {Array.isArray(vals) && vals.length > 0 ? vals.join(", ") : "—"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                          {reconArc && (
                            <button
                              type="button"
                              onClick={() => setReconArc(null)}
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-900/60 py-1.5 text-[10px] text-zinc-400 hover:text-zinc-200"
                            >
                              Clear Globe Arc
                            </button>
                          )}
                        </div>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "news" && (
                    <motion.div
                      key="tab-news"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[10px] text-zinc-400">
                          {liveNewsSource || "BBC & Al Jazeera / USGS"}
                        </span>
                        <button
                          type="button"
                          onClick={loadLiveNews}
                          disabled={liveNewsLoading}
                          className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[10px] text-zinc-300 transition hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              liveNewsLoading ? "animate-spin text-sky-400" : ""
                            }`}
                          />
                          Refresh
                        </button>
                      </div>

                      {liveNewsLoading && layerData.live_news.length === 0 ? (
                        <div className="flex items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/50 px-4 py-8 text-xs text-zinc-400">
                          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                          Loading live headlines...
                        </div>
                      ) : layerData.live_news.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-center text-xs text-zinc-500">
                          No headlines loaded yet. Click Refresh.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {layerData.live_news.map((item, idx) => (
                            <div
                              key={item.id || idx}
                              onClick={() => {
                                if (item.geocoded && item.lat != null && item.lon != null) {
                                  setFlyTarget({
                                    lat: item.lat,
                                    lng: item.lon,
                                    zoom: 5,
                                    ts: Date.now(),
                                  });
                                  setActual({ lat: item.lat, lon: item.lon, source: "news" });
                                  pushLog(
                                    `Flew to news: ${item.location || item.title.slice(0, 28)}`
                                  );
                                  fetchPointIntelLive(item.lat, item.lon)
                                    .then((info) => setPointIntel(info))
                                    .catch(() => {});
                                }
                              }}
                              className={`rounded-lg border border-zinc-800/90 bg-zinc-900/55 p-2.5 transition ${
                                item.geocoded
                                  ? "cursor-pointer hover:border-purple-500/40 hover:bg-zinc-900"
                                  : ""
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="text-xs font-medium leading-snug text-zinc-100">
                                  {item.title}
                                </div>
                                {(() => {
                                  const safeLink = safeHttpUrl(item.link);
                                  if (!safeLink) return null;
                                  return (
                                    <a
                                      href={safeLink}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  );
                                })()}
                              </div>
                              {item.summary && (
                                <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-zinc-400">
                                  {item.summary}
                                </div>
                              )}
                              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[9px]">
                                <span className="text-zinc-500">{item.source}</span>
                                {item.geocoded ? (
                                  <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-purple-300 ring-1 ring-purple-500/25">
                                    {item.location || "Fly to"}
                                  </span>
                                ) : (
                                  <span className="text-zinc-600">Global</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "history" && (
                    <motion.div
                      key="tab-history"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-zinc-400">
                          Saved Scans ({history.length})
                        </span>
                        {history.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setHistory([]);
                              try {
                                localStorage.removeItem(HISTORY_KEY);
                              } catch {
                                // Ignore storage errors
                              }
                              pushLog("Cleared scan history");
                            }}
                            className="text-[11px] text-zinc-500 hover:text-rose-400"
                          >
                            Clear all
                          </button>
                        )}
                      </div>
                      {filteredScans !== null && (
                        <div className="mb-2 flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 font-mono text-[10px] text-sky-200">
                          <span className="truncate">
                            Filter: {scanFilterLabel} ({filteredScans.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setFilteredScans(null);
                              setScanFilterLabel("");
                            }}
                            className="ml-2 text-zinc-400 hover:text-white"
                          >
                            Clear
                          </button>
                        </div>
                      )}
                      {filteredScans !== null ? (
                        filteredScans.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-center text-xs text-zinc-500">
                            No saved scans matched filter.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {filteredScans.map((row, idx) => (
                              <button
                                key={row.id ?? idx}
                                type="button"
                                onClick={() => {
                                  setPredictions(row.predictions || []);
                                  setPlaceName(row.place_name || `${row.top_lat}, ${row.top_lon}`);
                                  setErrorKm(row.error_km ?? null);
                                  setReasoning(row.reasoning || null);
                                  setActiveTab("locate");
                                }}
                                className="flex w-full items-center justify-between rounded-lg border border-sky-500/25 bg-zinc-900/50 px-3 py-2 text-left transition hover:border-sky-400/50 hover:bg-zinc-900"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium text-zinc-200">
                                    {row.place_name || row.source_name || "Scan"}
                                  </div>
                                  {row.error_km != null && (
                                    <div className="font-mono text-[10px] text-emerald-400">
                                      Error: {row.error_km} km
                                    </div>
                                  )}
                                </div>
                                <span className="ml-2 shrink-0 font-mono text-[10px] text-zinc-500">
                                  {(row.created_at || "").slice(0, 10)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )
                      ) : history.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-center text-xs text-zinc-500">
                          No scans yet. Locate a photo to save it here.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {history.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setPredictions(item.predictions);
                                setPlaceName(item.label);
                                setErrorKm(item.errorKm ?? null);
                                setActiveTab("locate");
                              }}
                              className="flex w-full items-center justify-between rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-3 py-2 text-left transition hover:border-zinc-700 hover:bg-zinc-900"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-zinc-200">
                                  {item.label}
                                </div>
                                {item.errorKm !== null && (
                                  <div className="font-mono text-[10px] text-emerald-400">
                                    Error: {item.errorKm} km
                                  </div>
                                )}
                              </div>
                              <span className="ml-2 shrink-0 font-mono text-[10px] text-zinc-500">
                                {item.ts}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "log" && (
                    <motion.div
                      key="tab-log"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-zinc-400">
                          Session Events
                        </span>
                        <button
                          type="button"
                          onClick={() => setLogs([])}
                          className="text-[11px] text-zinc-500 hover:text-zinc-200"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                        {logs.length === 0 ? (
                          <span className="text-zinc-500">No events logged.</span>
                        ) : (
                          logs.map((line, i) => (
                            <div key={`${i}-${line}`} className="break-words">
                              {line}
                            </div>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}

                  {activeTab === "settings" && (
                    <motion.div
                      key="tab-settings"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-4"
                    >
                      <div className="space-y-2">
                        <div className="text-[11px] font-medium text-zinc-300">
                          Cloud AI Backend URL
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-500">
                          Paste your hosted FastAPI URL (Render, Railway, or Hugging Face Spaces) to enable 24/7 Photo AI directly on GitHub Pages. Leave empty for same-origin local server.
                        </p>
                        <input
                          type="url"
                          value={apiUrlInput}
                          onChange={(e) => setApiUrlInput(e.target.value)}
                          placeholder="https://location-detector-api.onrender.com"
                          className="w-full rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500/60"
                        />
                        <button
                          type="button"
                          onClick={testAndSaveApiBase}
                          className="w-full rounded-lg bg-zinc-100 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white"
                        >
                          Save &amp; Test Connection
                        </button>
                        {apiTestStatus && (
                          <div className="font-mono text-[10px] text-sky-300">
                            {apiTestStatus}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 border-t border-zinc-800 pt-3">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                            <Zap
                              className={`h-3.5 w-3.5 ${
                                resolvedPerf === "lite"
                                  ? "text-amber-400"
                                  : resolvedPerf === "balanced"
                                    ? "text-sky-400"
                                    : "text-emerald-400"
                              }`}
                            />
                            Performance Mode
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ring-1 ${
                              resolvedPerf === "lite"
                                ? "bg-amber-500/15 text-amber-200 ring-amber-400/40"
                                : resolvedPerf === "balanced"
                                  ? "bg-sky-500/15 text-sky-200 ring-sky-400/40"
                                  : "bg-emerald-500/15 text-emerald-200 ring-emerald-400/40"
                            }`}
                          >
                            {perfMode === "auto" ? `AUTO · ${perfLimits.label}` : perfLimits.label}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-500">
                          Runs on <strong className="font-medium text-zinc-300">1 WebGL context</strong> with a <strong className="font-medium text-zinc-300">Web Worker</strong> for flights — zoomed regions always show 100% of real aircraft. <strong className="font-medium text-zinc-300">Auto</strong> benchmarks CPU, RAM, GPU, and FPS to pick <span className="text-amber-300/90">Lite</span>, <span className="text-sky-300/90">Balanced</span>, or <span className="text-emerald-300/90">Full</span>.
                        </p>

                        {/* Hardware Capability Score Bar */}
                        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 font-mono text-[9.5px]">
                          <div className="mb-1 flex items-center justify-between text-zinc-300">
                            <span>Capability Score</span>
                            <span>
                              {perfProfile.score}/100
                              {measuredFps !== null ? ` · ${measuredFps} FPS` : ""}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                perfProfile.score < 40
                                  ? "bg-amber-400"
                                  : perfProfile.score < 75
                                    ? "bg-sky-400"
                                    : "bg-emerald-400"
                              }`}
                              style={{ width: `${Math.max(4, perfProfile.score)}%` }}
                            />
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1 text-[8.5px] text-zinc-400">
                            {perfProfile.cpuThreads > 0 && (
                              <span className="rounded bg-zinc-950 px-1.5 py-0.5 ring-1 ring-zinc-800">
                                {perfProfile.cpuThreads} threads
                              </span>
                            )}
                            {perfProfile.memoryGb !== null && (
                              <span className="rounded bg-zinc-950 px-1.5 py-0.5 ring-1 ring-zinc-800">
                                {perfProfile.memoryGb >= 8 ? "8+ GB" : `${perfProfile.memoryGb} GB`} RAM
                              </span>
                            )}
                            <span className="max-w-full truncate rounded bg-zinc-950 px-1.5 py-0.5 ring-1 ring-zinc-800">
                              {perfProfile.gpuLabel}
                            </span>
                            <span className="rounded bg-zinc-950 px-1.5 py-0.5 ring-1 ring-zinc-800">
                              {Number.isFinite(perfLimits.maxFlights)
                                ? `${perfLimits.maxFlights.toLocaleString()} flights cap`
                                : "All flights"}
                            </span>
                            <span className="rounded bg-zinc-950 px-1.5 py-0.5 ring-1 ring-zinc-800">
                              Three.js: {perfLimits.threeQuality === "high"
                                ? "Clouds·Aurora·Glare"
                                : perfLimits.threeQuality === "balanced"
                                  ? "Clouds·Mist·Orbits"
                                  : "Rim only"}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-1">
                          {(
                            [
                              { id: "auto", label: "Auto" },
                              { id: "lite", label: "Lite" },
                              { id: "balanced", label: "Bal" },
                              { id: "full", label: "Full" },
                            ] as { id: PerfMode; label: string }[]
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setPerfMode(opt.id);
                                pushLog(`Performance mode set to: ${opt.id.toUpperCase()}`);
                              }}
                              className={`rounded-lg border py-1.5 font-mono text-[10px] font-semibold transition ${
                                perfMode === opt.id
                                  ? opt.id === "lite"
                                    ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                                    : opt.id === "balanced"
                                      ? "border-sky-400/60 bg-sky-500/20 text-sky-200"
                                      : opt.id === "full"
                                        ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                                        : "border-zinc-400/60 bg-zinc-200/15 text-zinc-100"
                                  : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        {autoAdjustedNote ? (
                          <div className="font-mono text-[9.5px] text-sky-300/90">
                            {autoAdjustedNote}
                          </div>
                        ) : perfMode === "auto" ? (
                          <div className="font-mono text-[9.5px] text-zinc-400">
                            {perfProfile.hardCapLite
                              ? `Hardware limit detected → locked to Lite (${perfProfile.reasons.join(" · ")})`
                              : `${perfProfile.summary}${
                                  measuredFps !== null
                                    ? ` · live ${measuredFps} FPS`
                                    : fpsCalibrated
                                      ? " · hardware-scored"
                                      : " · calibrating FPS…"
                                }`}
                          </div>
                        ) : null}
                      </div>

                      <div className="space-y-2 border-t border-zinc-800 pt-3">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                            Ambient Mode
                          </span>
                          <button
                            type="button"
                            onClick={() => (ambientActive ? exitAmbientMode() : enterAmbientMode())}
                            className="rounded border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase text-sky-200 transition hover:bg-sky-500/25"
                          >
                            {ambientActive ? "Exit" : "Launch (A)"}
                          </button>
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-500">
                          Hides panels for a calm, slowly rotating display with optional 10-city tour, dimming, and synthesized space audio. Adapts to <span className="text-zinc-300">{perfLimits.label}</span> mode automatically.
                        </p>
                        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                          <span>Orbit Speed</span>
                          <span>{ambientPrefs.rotateSpeed.toFixed(1)}°/s</span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={3.0}
                          step={0.1}
                          value={ambientPrefs.rotateSpeed}
                          onChange={(e) =>
                            updateAmbientPrefs({ rotateSpeed: Number(e.target.value) })
                          }
                          className="h-1.5 w-full cursor-pointer accent-sky-400"
                        />
                        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                          <span>Dim Level</span>
                          <span>{ambientPrefs.dimPercent}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={50}
                          step={5}
                          value={ambientPrefs.dimPercent}
                          onChange={(e) =>
                            updateAmbientPrefs({ dimPercent: Number(e.target.value) })
                          }
                          className="h-1.5 w-full cursor-pointer accent-amber-400"
                        />
                      </div>

                      <div className="space-y-1.5 border-t border-zinc-800 pt-3 text-[11px] text-zinc-500">
                        <div className="font-medium text-zinc-300">Frontend Stack</div>
                        <p className="font-mono text-[10px] text-zinc-400">
                          Next.js 16 (App Router + Turbopack) · TypeScript · MapLibre GL JS 5 (Globe) · Framer Motion · Lucide
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Top Floating Status Bar */}
        {!ambientActive && (
        <div className="pointer-events-none fixed left-2.5 right-2.5 top-3 z-[1000] flex items-center gap-1.5 overflow-hidden">
          <div className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/95 px-2.5 py-1.5 text-xs shadow-lg">
            <motion.span
              animate={{ opacity: [1, 0.35, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="h-1.5 w-1.5 rounded-full bg-emerald-400"
            />
            <span className="font-semibold text-zinc-100">
              <ShinyText text="GeoDetector" speed={3.6} />
            </span>
            {device && (
              <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 ring-1 ring-zinc-800">
                {gpuName ? `${device} · ${gpuName}` : device}
              </span>
            )}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="pointer-events-auto flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/95 px-2 py-1.5 text-[11px] text-zinc-300 shadow-lg transition hover:border-zinc-600 hover:text-white"
            >
              <Search className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden lg:inline">Search</span>
              <span className="hidden rounded bg-zinc-900 px-1 font-mono text-[9px] text-zinc-500 xl:inline">
                Ctrl+K
              </span>
            </button>

            <div className="pointer-events-auto hidden items-center rounded-lg border border-zinc-800 bg-zinc-950/95 p-0.5 shadow-lg sm:flex">
              {(
                [
                  { id: "2d", label: "2D" },
                  { id: "3d", label: "3D" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMapMode(m.id)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition ${
                    mapMode === m.id
                      ? "bg-zinc-200 text-zinc-950"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                  title={m.id === "2d" ? "Switch to flat 2D map" : "Switch to 3D globe"}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="pointer-events-auto hidden items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-950/95 p-0.5 shadow-lg sm:flex">
              {(
                [
                  { id: "obsidian", label: "Obsidian", dot: "bg-zinc-300", active: "bg-zinc-800 text-zinc-100" },
                  { id: "earth", label: "Earth", dot: "bg-sky-400", active: "bg-sky-500/20 text-sky-100 ring-1 ring-sky-400/40" },
                  { id: "tactical", label: "Tac", dot: "bg-emerald-400", active: "bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40" },
                  { id: "thermal", label: "Therm", dot: "bg-amber-400", active: "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/40" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTheme(t.id)}
                  title={`${t.label} theme`}
                  className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium transition ${
                    theme === t.id ? t.active : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />
                  <span className={theme === t.id ? "inline" : "hidden xl:inline"}>
                    {t.label}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                const order: PerfMode[] = ["auto", "lite", "balanced", "full"];
                const next = order[(order.indexOf(perfMode) + 1) % order.length];
                setPerfMode(next);
                pushLog(`Performance mode: ${next.toUpperCase()}`);
              }}
              title={`${perfMode === "auto" ? "Auto" : "Manual"}: ${perfLimits.label} (score ${perfProfile.score}/100${measuredFps !== null ? `, ${measuredFps} FPS` : ""}) — ${perfProfile.gpuLabel}. Click to cycle Auto / Lite / Balanced / Full.`}
              className={`pointer-events-auto flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1.5 font-mono text-[10px] font-semibold shadow-lg transition ${
                resolvedPerf === "lite"
                  ? "border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                  : resolvedPerf === "balanced"
                    ? "border-sky-400/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                    : "border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
              }`}
            >
              <Zap className="h-3 w-3" />
              <span className="hidden sm:inline">
                {perfMode === "auto" ? `Auto·${perfLimits.shortLabel}` : perfLimits.shortLabel}
              </span>
            </button>

            <button
              type="button"
              onClick={() => enterAmbientMode()}
              title="Enter Ambient Mode (A) — Zen full-globe screensaver"
              className="pointer-events-auto flex items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/95 px-2 py-1.5 font-mono text-[10px] font-semibold text-zinc-300 shadow-lg transition hover:border-sky-400/50 hover:text-sky-200"
            >
              <Sparkles className="h-3 w-3 text-sky-400" />
              <span className="hidden lg:inline">Ambient</span>
            </button>

            <button
              type="button"
              onClick={() => setShowRightDeck((v) => !v)}
              className={`pointer-events-auto flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1.5 text-[11px] font-medium shadow-lg transition ${
                showRightDeck
                  ? "border-sky-500/40 bg-zinc-950/95 text-sky-300"
                  : "border-zinc-800 bg-zinc-950/95 text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Layers
              {activeLayerCount > 0 && (
                <span className="rounded bg-sky-500/20 px-1 font-mono text-[9px] text-sky-300">
                  {activeLayerCount}
                </span>
              )}
            </button>

            <UtcClock intervalMs={perfLimits.clockMs} />
          </div>
        </div>
        )}

        {!ambientActive && (
        <motion.div
          animate={{ left: drawerOpen ? 410 : 60 }}
          transition={{ type: "spring", stiffness: 320, damping: 32 }}
          className="pointer-events-none fixed bottom-4 z-[1000] hidden whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-950/90 px-2.5 py-1 font-mono text-[10px] text-zinc-500 2xl:block"
        >
          Click globe to drop actual pin · Ctrl+V to paste image
        </motion.div>
        )}

        {travellerOpen && (
          <Traveller3D
            open={travellerOpen}
            initialLat={travellerOrigin.lat}
            initialLon={travellerOrigin.lon}
            initialLabel={travellerOrigin.label}
            onClose={() => setTravellerOpen(false)}
            onSyncGlobe={(lat, lon) =>
              setFlyTarget({ lat, lng: lon, zoom: 14, ts: Date.now() })
            }
          />
        )}
      </div>
    </ClickSpark>
  );
}
