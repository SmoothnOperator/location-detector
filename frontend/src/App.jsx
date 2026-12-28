import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check,
  Compass,
  Crosshair,
  Database,
  Gauge,
  Globe,
  History,
  Layers,
  Loader2,
  Map as MapIcon,
  Moon,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Ruler,
  Satellite,
  Search,
  Settings,
  Share2,
  Sun,
  Terminal,
  Video,
  X,
  ExternalLink,
} from "lucide-react";
import MapView from "./components/MapView.jsx";
import Map2DView from "./components/Map2DView.jsx";
import IntroSplash from "./components/IntroSplash.jsx";
import RightLayersDeck from "./components/RightLayersDeck.jsx";
import SpaceBackdrop from "./components/SpaceBackdrop.jsx";
import LocatePanel from "./components/LocatePanel.jsx";
import { BUILTIN_SAMPLES, extractBrowserExif } from "./utils/exifReader.js";
import { disposeGeoWorker, runGeoTask } from "./utils/workerClient.js";
import {
  fetchCountryBorder,
  fetchCountryIntelLive,
  fetchDatasetsCatalog,
  fetchLayerLive,
  fetchPointIntelLive,
  fetchRainRadarFrames,
  getApiBase,
  getNearestCctv,
  searchPlaceLive,
  setApiBase,
  syncGeoDatasets,
} from "./utils/liveFeeds.js";

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function formatUtc(date) {
  return date.toISOString().slice(11, 19) + " UTC";
}

const HISTORY_KEY = "geo_detector_history_v1";

/** Exact visible data/overlay layer IDs (excludes basemap earthLabels & confidenceArcs) */
const DATA_LAYER_IDS = [
  "flights",
  "mil_flights",
  "metar",
  "wildfires",
  "disasters",
  "earthquakes",
  "news",
  "outages",
  "cctv",
  "countries",
  "cities",
  "satellites",
  "space_weather",
  "maritime",
  "cables",
  "landing_points",
  "ixps",
  "power_plants",
  "hubs",
  "capitals",
  "nasa_gibs",
  "rainRadar",
  "weather_grid",
  "air_quality",
  "solarTerminator",
  "heatmap",
];

const VALID_URL_LAYERS = [...DATA_LAYER_IDS, "earthLabels", "confidenceArcs"];

const LOCAL_ONLY_LAYERS = new Set([
  "earthLabels",
  "solarTerminator",
  "heatmap",
  "confidenceArcs",
  "nasa_gibs",
]);

const LAYER_LEGEND_META = {
  flights: { title: "Live Flights", color: "#7dd3fc", attribution: "OpenSky (proxied) / adsb.lol" },
  mil_flights: { title: "Military ADS-B", color: "#fbbf24", attribution: "adsb.lol Open ADS-B" },
  metar: { title: "Airport METAR", color: "#10b981", attribution: "OurAirports + AviationWeather.gov" },
  wildfires: { title: "Wildfires & Events", color: "#ef4444", attribution: "NASA EONET + FIRMS" },
  disasters: { title: "Global Disasters", color: "#fb7185", attribution: "UN GDACS + ReliefWeb v2" },
  earthquakes: { title: "Earthquakes M4.5+", color: "#f59e0b", attribution: "USGS Hazards" },
  news: { title: "Global Event Spikes", color: "#c084fc", attribution: "GDELT 2.0 GEO API" },
  outages: { title: "Internet Outages", color: "#f43f5e", attribution: "Georgia Tech IODA + Cloudflare Radar" },
  cctv: { title: "CCTV Webcams", color: "#10b981", attribution: "Public Webcam Directory" },
  countries: { title: "Countries", color: "#a78bfa", attribution: "World Bank + mledoze" },
  cities: { title: "World Cities", color: "#bae6fd", attribution: "GeoNames / Natural Earth" },
  satellites: { title: "Satellites (SGP4)", color: "#38bdf8", attribution: "CelesTrak OMM + WhereTheISS" },
  space_weather: { title: "Aurora Oval", color: "#34d399", attribution: "NOAA SWPC OVATION" },
  maritime: { title: "Maritime Lanes", color: "#14b8a6", attribution: "UN/LOCODE & Chokepoints" },
  cables: { title: "Submarine Cables", color: "#38bdf8", attribution: "TeleGeography (CC BY-NC-SA 3.0)" },
  landing_points: { title: "Cable Landings", color: "#22d3ee", attribution: "TeleGeography (CC BY-NC-SA 3.0)" },
  ixps: { title: "IXP Facilities", color: "#a855f7", attribution: "PeeringDB" },
  power_plants: { title: "Power Plants", color: "#facc15", attribution: "WRI Global GPPD (CC BY 4.0)" },
  hubs: { title: "Airports & Ports", color: "#38bdf8", attribution: "OurAirports + UN/LOCODE" },
  capitals: { title: "World Capitals", color: "#f8fafc", attribution: "GeoNames / ZoneInfo" },
  nasa_gibs: { title: "Daily Satellite (GIBS)", color: "#fbbf24", attribution: "NASA EOSDIS GIBS WMTS" },
  rainRadar: { title: "Rain Radar (Past 2h)", color: "#60a5fa", attribution: "RainViewer (Personal / Educational)" },
  weather_grid: { title: "Wind Vectors", color: "#38bdf8", attribution: "Open-Meteo Live" },
  air_quality: { title: "Air Quality", color: "#84cc16", attribution: "Open-Meteo Air Quality" },
  solarTerminator: { title: "Solar Terminator", color: "#fcd34d", attribution: "UTC Astronomy" },
  heatmap: { title: "Scan Heatmap", color: "#10b981", attribution: "Local SQLite Scans" },
};

const PRESET_MAP = {
  disasters: ["earthquakes", "wildfires", "disasters", "news", "rainRadar", "earthLabels"],
  airsea: ["flights", "mil_flights", "metar", "maritime", "satellites", "weather_grid", "earthLabels"],
  infra: ["cables", "landing_points", "ixps", "power_plants", "outages", "earthLabels"],
  full: [
    "flights",
    "mil_flights",
    "metar",
    "wildfires",
    "disasters",
    "earthquakes",
    "news",
    "outages",
    "cctv",
    "countries",
    "satellites",
    "space_weather",
    "maritime",
    "cables",
    "landing_points",
    "ixps",
    "power_plants",
    "hubs",
    "capitals",
    "earthLabels",
    "weather_grid",
    "air_quality",
    "rainRadar",
    "solarTerminator",
    "confidenceArcs",
  ],
  clear: ["earthLabels", "confidenceArcs"],
};

const springSnappy = { type: "spring", stiffness: 360, damping: 30 };

function detectLowPowerDevice() {
  if (typeof window === "undefined") return false;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const smallScreen = window.innerWidth < 768;
  const lowCores =
    typeof navigator.hardwareConcurrency === "number" &&
    navigator.hardwareConcurrency <= 4;
  const lowRam =
    typeof navigator.deviceMemory === "number" && navigator.deviceMemory <= 4;
  return Boolean(reduced || smallScreen || (coarse && lowCores) || lowRam);
}

export default function App() {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const isCompact = viewportWidth < 1024;
  const autoLowPower = useMemo(() => detectLowPowerDevice(), []);
  const [qualityMode, setQualityMode] = useState("auto"); // 'auto' | 'performance' | 'high'
  const effectiveLowPower =
    qualityMode === "performance" || (qualityMode === "auto" && autoLowPower);

  const [viewMode, setViewMode] = useState("3d"); // '3d' | '2d'
  const sharedPovRef = useRef({ lat: 20.0, lng: 20.0, altitude: 2.15 });

  const [showIntro, setShowIntro] = useState(false);
  const [activeTab, setActiveTab] = useState("locate");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showRightDeck, setShowRightDeck] = useState(true);
  const [globeSkin, setGlobeSkin] = useState("hybrid");
  const [autoRotate, setAutoRotate] = useState(false);
  const [clock, setClock] = useState(() => formatUtc(new Date()));

  const [file, setFile] = useState(null);
  const [imageUrl, setImageUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState(null);
  const [region] = useState("world");
  const [topK, setTopK] = useState(5);

  const [predictions, setPredictions] = useState([]);
  const [placeName, setPlaceName] = useState("");
  const [landmarks, setLandmarks] = useState([]);
  const [activeLayers, setActiveLayers] = useState({
    earthquakes: false,
    satellites: false,
    space_weather: false,
    flights: false,
    mil_flights: false,
    metar: false,
    wildfires: false,
    disasters: false,
    news: false,
    outages: false,
    cctv: false,
    countries: false,
    cities: false,
    maritime: false,
    cables: false,
    landing_points: false,
    ixps: false,
    power_plants: false,
    hubs: false,
    capitals: false,
    nasa_gibs: false,
    earthLabels: true,
    weather_grid: false,
    air_quality: false,
    rainRadar: false,
    solarTerminator: false,
    heatmap: false,
    confidenceArcs: true,
  });
  const [layerData, setLayerData] = useState({
    earthquakes: [],
    satellites: [],
    space_weather: [],
    flights: [],
    mil_flights: [],
    metar: [],
    wildfires: [],
    disasters: [],
    news: [],
    outages: [],
    cctv: [],
    countries: [],
    cities: [],
    maritime: [],
    cables: [],
    landing_points: [],
    ixps: [],
    power_plants: [],
    hubs: [],
    capitals: [],
    weather_grid: [],
    air_quality: [],
    live_news: [],
  });
  const [layerMeta, setLayerMeta] = useState({});
  const [layerLoading, setLayerLoading] = useState({});
  const [layerOpacities, setLayerOpacities] = useState({
    nasa_gibs: 0.85,
    rainRadar: 0.72,
    cables: 0.75,
  });

  const [gibsProduct, setGibsProduct] = useState(
    "MODIS_Terra_CorrectedReflectance_TrueColor"
  );
  const [gibsDate, setGibsDate] = useState("latest");
  const [gdeltFilter, setGdeltFilter] = useState({ theme: "all", minCount: 1 });

  const [aisConfigured, setAisConfigured] = useState(false);
  const [rainFrames, setRainFrames] = useState([]);
  const [rainIndex, setRainIndex] = useState(0);
  const [rainPlaying, setRainPlaying] = useState(true);
  const [selectedCctv, setSelectedCctv] = useState(null);
  const [liveNewsSource, setLiveNewsSource] = useState("");
  const [liveNewsLoading, setLiveNewsLoading] = useState(false);
  const [urlHydrated, setUrlHydrated] = useState(false);
  const [pointIntel, setPointIntel] = useState(null);
  const [countryIntel, setCountryIntel] = useState(null);
  const [countryIntelLoading, setCountryIntelLoading] = useState(false);
  const [ocrText, setOcrText] = useState([]);
  const [ocrMatches, setOcrMatches] = useState([]);
  const [streetImagery, setStreetImagery] = useState([]);
  const [datasetsInfo, setDatasetsInfo] = useState(null);
  const [datasetsSyncing, setDatasetsSyncing] = useState(false);
  const [datasetsStatusMsg, setDatasetsStatusMsg] = useState("");
  const [flyTarget, setFlyTarget] = useState(null);
  const [highlightCountry, setHighlightCountry] = useState(null);

  const [rulerMode, setRulerMode] = useState(false);
  const [rulerPoints, setRulerPoints] = useState([]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const [shareCopied, setShareCopied] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getApiBase());
  const [apiTestStatus, setApiTestStatus] = useState("");

  const [browserExif, setBrowserExif] = useState(null);
  const [exifInfo, setExifInfo] = useState(null);
  const [exifGps, setExifGps] = useState(null);
  const [actual, setActual] = useState(null);
  const [errorKm, setErrorKm] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [device, setDevice] = useState("");
  const [gpuName, setGpuName] = useState("");
  const [copiedRank, setCopiedRank] = useState(null);
  const [selectedRank, setSelectedRank] = useState(null);
  const [correlatedEvents, setCorrelatedEvents] = useState([]);

  const [history, setHistory] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    } catch {
      return [];
    }
  });
  const [logs, setLogs] = useState([
    "GeoDetector workspace initialized",
    "Global coordinate grid ready",
  ]);

  const pushLog = useCallback((line) => {
    const ts = new Date().toISOString().slice(11, 19);
    setLogs((prev) => [...prev.slice(-19), `[${ts}] ${line}`]);
  }, []);

  useEffect(() => {
    return () => {
      disposeGeoWorker();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setClock(formatUtc(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const applyLayerResult = useCallback((id, res) => {
    if (!res) return;
    setLayerData((prev) => ({ ...prev, [id]: res.items || [] }));
    setLayerMeta((prev) => ({
      ...prev,
      [id]: {
        source: res.source,
        status: res.status || "live",
        cached: Boolean(res.cached),
        rateLimited: Boolean(res.rateLimited),
        attribution: res.attribution || "",
        fetchedAt: res.fetchedAt || Date.now(),
        notice: res.notice || null,
      },
    }));
    if (id === "maritime" && typeof res.aisConfigured === "boolean") {
      setAisConfigured(res.aisConfigured);
    }
  }, []);

  // Hydrate shareable URL query parameters (?lat=...&lng=...&layers=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lat = Number(params.get("lat"));
    const lng = Number(params.get("lng"));
    const z = Number(params.get("z"));
    const layersParam = params.get("layers");
    const skinParam = params.get("skin");
    if (["hybrid", "satellite", "streets", "day", "night"].includes(skinParam)) {
      setGlobeSkin(skinParam);
    }

    if (
      params.has("lat") &&
      params.has("lng") &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
    ) {
      setShowIntro(false);
      setFlyTarget({
        lat,
        lng,
        altitude: Number.isFinite(z) && z > 0 ? z : 0.48,
        ts: Date.now(),
      });
      setActual({ lat, lon: lng, source: "shared-link" });
      fetchPointIntelLive(lat, lng)
        .then((info) => {
          if (info) setPointIntel(info);
        })
        .catch(() => {});
    }

    if (layersParam !== null) {
      const requested = layersParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => VALID_URL_LAYERS.includes(s));
      if (requested.length > 0) {
        setShowIntro(false);
        setActiveLayers((prev) => {
          const next = { ...prev };
          for (const id of VALID_URL_LAYERS) next[id] = requested.includes(id);
          return next;
        });
        requested.forEach((id) => {
          if (id === "rainRadar") {
            fetchRainRadarFrames()
              .then((res) => {
                setRainFrames(res.frames || []);
                setRainIndex(Math.max(0, (res.frames || []).length - 1));
                setLayerMeta((prev) => ({
                  ...prev,
                  rainRadar: {
                    source: "rainviewer-past",
                    status: res.status || "live",
                    attribution: res.attribution,
                    fetchedAt: res.fetchedAt,
                    notice: res.notice,
                  },
                }));
              })
              .catch(() => {});
          } else if (!LOCAL_ONLY_LAYERS.has(id)) {
            setLayerLoading((prev) => ({ ...prev, [id]: true }));
            fetchLayerLive(id, {
              onRevalidated: (fresh) => applyLayerResult(id, fresh),
            })
              .then((res) => applyLayerResult(id, res))
              .catch(() => {})
              .finally(() => {
                setLayerLoading((prev) => ({ ...prev, [id]: false }));
              });
          }
        });
      }
    }
    setUrlHydrated(true);
  }, [applyLayerResult]);

  // Sync active layers to URL cleanly
  useEffect(() => {
    if (!urlHydrated) return;
    const url = new URL(window.location.href);
    const activeDataIds = DATA_LAYER_IDS.filter((id) => activeLayers[id]);
    if (activeDataIds.length === 0) {
      url.searchParams.delete("layers");
    } else {
      url.searchParams.set("layers", activeDataIds.join(","));
    }
    window.history.replaceState({}, "", url.toString());
  }, [activeLayers, urlHydrated]);

  useEffect(() => {
    const country = pointIntel?.capital?.country;
    if (!country) return;
    fetchCountryBorder(country)
      .then((feat) => {
        if (feat) setHighlightCountry(feat);
      })
      .catch(() => {});
  }, [pointIntel?.capital?.country]);

  useEffect(() => {
    const base = getApiBase();
    fetch(`${base}/api/health`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        const dev = (data.device || "cpu").toUpperCase();
        setDevice(dev);
        if (typeof data.ais_configured === "boolean") setAisConfigured(data.ais_configured);
        if (data.gpu_name) {
          setGpuName(data.gpu_name.replace("NVIDIA GeForce ", ""));
          pushLog(
            `Inference online (${dev} · ${data.gpu_name}${data.vram_gb ? ` ${data.vram_gb}GB` : ""})`
          );
        } else {
          pushLog(`Inference online (${dev})`);
        }
      })
      .catch(() => {
        setDevice("LIVE WEB");
        pushLog("Direct 24/7 OSINT feeds active");
      });
  }, [pushLog]);

  const onFileSelected = useCallback(
    (selected) => {
      if (!selected) return;
      const objUrl = URL.createObjectURL(selected);
      setFile(selected);
      setImageUrl("");
      setPreviewUrl(objUrl);
      setErrorMsg("");
      setExifInfo(null);
      setExifGps(null);
      setActiveTab("locate");
      setDrawerOpen(true);
      if (window.innerWidth < 1024) setShowRightDeck(false);
      pushLog(`Loaded image: ${selected.name || "clipboard.png"}`);

      extractBrowserExif(selected, objUrl)
        .then((meta) => {
          setBrowserExif(meta);
          if (meta?.gps) {
            setExifGps(meta.gps);
            setActual({ lat: meta.gps.lat, lon: meta.gps.lon, source: "exif" });
          }
        })
        .catch(() => {});
    },
    [pushLog]
  );

  const onSelectSample = useCallback(
    async (sample) => {
      setErrorMsg("");
      setImageUrl("");
      setPreviewUrl(sample.url);
      setPredictions([]);
      setPlaceName("");
      setLandmarks([]);
      setActual({ lat: sample.trueLat, lon: sample.trueLon, source: "sample-landmark" });
      setFlyTarget({ lat: sample.trueLat, lng: sample.trueLon, altitude: 0.6, ts: Date.now() });
      pushLog(`Loaded sample: ${sample.title}`);
      try {
        const resp = await fetch(sample.url);
        const blob = await resp.blob();
        const sampleFile = new File([blob], sample.filename, { type: "image/jpeg" });
        setFile(sampleFile);
        const meta = await extractBrowserExif(sampleFile, sample.url);
        setBrowserExif(meta);
      } catch {
        setFile(null);
        setImageUrl(sample.url);
      }
    },
    [pushLog]
  );

  useEffect(() => {
    const handlePaste = (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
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

  const handleMapClick = useCallback(
    (lat, lon) => {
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
        pushLog(`Pin set: ${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      }
      fetchPointIntelLive(lat, lon)
        .then((info) => {
          if (info) {
            setPointIntel(info);
            pushLog(
              `Intel: ${info.capital?.nearest_capital || "Pin"} (${info.capital?.approx_local_time || ""})`
            );
          }
        })
        .catch(() => {});
    },
    [predictions, pushLog, rulerMode]
  );

  // Offload nearby active event correlation to Web Worker when target or layers change
  useEffect(() => {
    const focused =
      (selectedRank && predictions.find((p) => p.rank === selectedRank)) ||
      predictions[0] ||
      null;
    const target = focused
      ? { lat: focused.lat, lon: focused.lon }
      : actual
      ? { lat: actual.lat, lon: actual.lon }
      : null;

    if (!target) {
      setCorrelatedEvents([]);
      return;
    }

    const activeSubset = {
      earthquakes: activeLayers.earthquakes ? layerData.earthquakes : [],
      wildfires: activeLayers.wildfires ? layerData.wildfires : [],
      disasters: activeLayers.disasters ? layerData.disasters : [],
      metar: activeLayers.metar ? layerData.metar : [],
      flights: activeLayers.flights ? layerData.flights : [],
      mil_flights: activeLayers.mil_flights ? layerData.mil_flights : [],
      hubs: activeLayers.hubs ? layerData.hubs : [],
      outages: activeLayers.outages ? layerData.outages : [],
    };
    runGeoTask("CORRELATE_EVENTS", {
      target,
      radiusKm: 450,
      layers: activeSubset,
    })
      .then((res) => setCorrelatedEvents(res || []))
      .catch(() => setCorrelatedEvents([]));
  }, [
    predictions,
    selectedRank,
    actual,
    activeLayers.earthquakes,
    activeLayers.wildfires,
    activeLayers.disasters,
    activeLayers.metar,
    activeLayers.flights,
    activeLayers.mil_flights,
    activeLayers.hubs,
    activeLayers.outages,
    layerData.earthquakes,
    layerData.wildfires,
    layerData.disasters,
    layerData.metar,
    layerData.flights,
    layerData.mil_flights,
    layerData.hubs,
    layerData.outages,
  ]);

  const inspectCountry = useCallback(
    async (codeOrName) => {
      if (!codeOrName) return;
      setCountryIntelLoading(true);
      setActiveTab("locate");
      setDrawerOpen(true);
      if (window.innerWidth < 1024) setShowRightDeck(false);
      try {
        const info = await fetchCountryIntelLive(codeOrName, layerData);
        if (info) {
          setCountryIntel(info);
          setFlyTarget({ lat: info.lat, lng: info.lon, altitude: 0.92, ts: Date.now() });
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

  const handleSearchSubmit = async (e) => {
    e?.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const results = await searchPlaceLive(searchQuery);
      setSearchResults(results);
      if (results.length === 1) jumpToPlace(results[0]);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const jumpToPlace = (place) => {
    const segs = String(place.label || "").split(",").length;
    const alt = segs >= 3 ? 0.0035 : 0.015;
    setFlyTarget({ lat: place.lat, lng: place.lon, altitude: alt, ts: Date.now() });
    setActual({ lat: place.lat, lon: place.lon, source: "search" });
    setSearchOpen(false);
    pushLog(`Flew to: ${place.label.split(",")[0]}`);
    fetchPointIntelLive(place.lat, place.lon)
      .then((info) => {
        if (info) setPointIntel(info);
      })
      .catch(() => {});
  };

  const copySharePinUrl = (lat, lon) => {
    const url = new URL(window.location.href);
    url.searchParams.set("lat", lat.toFixed(5));
    url.searchParams.set("lng", lon.toFixed(5));
    url.searchParams.set("z", "0.45");
    navigator.clipboard.writeText(url.toString());
    setShareCopied(true);
    pushLog("Copied shareable pin link");
    setTimeout(() => setShareCopied(false), 1600);
  };

  const copyShareWorkspaceUrl = () => {
    const url = new URL(window.location.href);
    const activeDataIds = DATA_LAYER_IDS.filter((id) => activeLayers[id]);
    if (activeDataIds.length > 0) url.searchParams.set("layers", activeDataIds.join(","));
    else url.searchParams.delete("layers");
    if (globeSkin && globeSkin !== "hybrid") url.searchParams.set("skin", globeSkin);
    else url.searchParams.delete("skin");
    if (actual) {
      url.searchParams.set("lat", actual.lat.toFixed(5));
      url.searchParams.set("lng", actual.lon.toFixed(5));
    } else if (sharedPovRef.current) {
      url.searchParams.set("lat", sharedPovRef.current.lat.toFixed(3));
      url.searchParams.set("lng", sharedPovRef.current.lng.toFixed(3));
      url.searchParams.set("z", sharedPovRef.current.altitude.toFixed(2));
    }
    navigator.clipboard.writeText(url.toString());
    setShareCopied(true);
    pushLog(`Copied share URL (${activeDataIds.length} layers)`);
    setTimeout(() => setShareCopied(false), 1600);
  };

  const loadLiveNews = useCallback(async () => {
    setLiveNewsLoading(true);
    try {
      const res = await fetchLayerLive("live_news");
      setLayerData((prev) => ({ ...prev, live_news: res.items || [] }));
      setLiveNewsSource(res.source === "backend" ? "BBC & Al Jazeera RSS" : "USGS Significant");
      pushLog(`Live News updated (${(res.items || []).length})`);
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
    const cleaned = apiUrlInput.trim().replace(/\/+$/, "");
    setApiBase(cleaned);
    setApiTestStatus("Testing...");
    try {
      const res = await fetch(`${cleaned}/api/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const dev = (data.device || "cpu").toUpperCase();
      setDevice(dev);
      setGpuName(data.gpu_name ? data.gpu_name.replace("NVIDIA GeForce ", "") : "");
      setApiTestStatus(`Connected (${dev})`);
      pushLog(`Backend connected: ${cleaned || "local"} (${dev})`);
    } catch {
      setApiTestStatus("Unreachable — using 24/7 direct web feeds");
    }
  };

  const handlePredict = async () => {
    if (!file && !imageUrl.trim()) {
      setErrorMsg("Upload a photo, select a sample, or paste an image URL.");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setSelectedRank(null);
    pushLog(`Scanning image (Top-${topK}, world)...`);

    const formData = new FormData();
    if (file) formData.append("file", file);
    else formData.append("image_url", imageUrl.trim());
    formData.append("region", region);
    formData.append("top_k", String(topK));
    if (actual) {
      formData.append("true_lat", String(actual.lat));
      formData.append("true_lon", String(actual.lon));
    }

    try {
      const base = getApiBase();
      const res = await fetch(`${base}/api/predict`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        if (res.status === 404 || res.status === 405) {
          throw new Error(
            "Photo AI requires the FastAPI server (`python server.py` locally or set Cloud AI URL in Settings). All OSINT layers & 3D/2D maps run 24/7!"
          );
        }
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${res.status})`);
      }
      const data = await res.json();
      const preds = data.predictions || [];
      setPredictions(preds);
      setPlaceName(data.place_name || "");
      setLandmarks(data.nearby_landmarks || []);
      setExifInfo(data.exif_info || null);
      setExifGps(data.exif_gps || null);
      setOcrText(data.ocr_text || []);
      setOcrMatches(data.ocr_matches || []);
      setStreetImagery(data.street_imagery || []);
      if (data.device) setDevice(data.device.toUpperCase());
      if (data.actual) setActual(data.actual);
      setErrorKm(typeof data.error_km === "number" ? data.error_km : null);

      if (preds[0]) {
        const top = preds[0];
        pushLog(
          `Locked #1: ${top.lat.toFixed(4)}, ${top.lon.toFixed(4)} (${(
            top.probability * 100
          ).toFixed(1)}%)`
        );
        const entry = {
          id: Date.now(),
          label: data.place_name || `${top.lat.toFixed(3)}, ${top.lon.toFixed(3)}`,
          predictions: preds,
          errorKm: typeof data.error_km === "number" ? data.error_km : null,
          ts: new Date().toLocaleTimeString(),
        };
        const nextHistory = [entry, ...history].slice(0, 12);
        setHistory(nextHistory);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
      }
    } catch (err) {
      setErrorMsg(err.message || "Backend connection failed.");
      pushLog(`Error: ${err.message || "request failed"}`);
    } finally {
      setLoading(false);
    }
  };

  const copyCoords = (p) => {
    navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`);
    setCopiedRank(p.rank);
    pushLog(`Copied #${p.rank} coordinates`);
    setTimeout(() => setCopiedRank(null), 1400);
  };

  const exportReport = (format) => {
    if (predictions.length === 0) return;
    let blob;
    let filename;
    if (format === "json") {
      blob = new Blob(
        [
          JSON.stringify(
            {
              place_name: placeName || null,
              error_km: errorKm,
              exif_info: exifInfo || browserExif,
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
        "rank,lat,lon,probability,error_radius_km,google_maps_url",
        ...predictions.map(
          (p) =>
            `${p.rank},${p.lat},${p.lon},${p.probability},${p.error_radius_km || ""},${p.google_maps_url}`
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

  const loadRainRadar = useCallback(
    async (force = false) => {
      setLayerLoading((prev) => ({ ...prev, rainRadar: true }));
      try {
        const res = await fetchRainRadarFrames(force);
        setRainFrames(res.frames || []);
        setRainIndex(Math.max(0, (res.frames || []).length - 1));
        setRainPlaying(true);
        setLayerMeta((prev) => ({
          ...prev,
          rainRadar: {
            source: "rainviewer-past",
            status: res.status || "live",
            attribution: res.attribution,
            fetchedAt: res.fetchedAt,
            notice: res.notice,
          },
        }));
        pushLog(`Rain radar loaded (${(res.frames || []).length} past frames, scheme 2)`);
      } catch {
        pushLog("Warning: failed to load RainViewer radar");
      } finally {
        setLayerLoading((prev) => ({ ...prev, rainRadar: false }));
      }
    },
    [pushLog]
  );

  const loadSpecificLayer = useCallback(
    async (layerId, extraOpts = {}) => {
      setLayerLoading((prev) => ({ ...prev, [layerId]: true }));
      try {
        const opts =
          layerId === "news"
            ? {
                theme: extraOpts.theme ?? gdeltFilter.theme,
                minCount: extraOpts.minCount ?? gdeltFilter.minCount,
                force: Boolean(extraOpts.force),
                onRevalidated: (fresh) => applyLayerResult(layerId, fresh),
              }
            : {
                force: Boolean(extraOpts.force),
                onRevalidated: (fresh) => applyLayerResult(layerId, fresh),
              };
        const res = await fetchLayerLive(layerId, opts);
        applyLayerResult(layerId, res);
        pushLog(`Layer loaded: ${layerId} (${(res.items || []).length} · ${res.source})`);
      } catch {
        setLayerMeta((prev) => ({
          ...prev,
          [layerId]: {
            source: "error",
            status: "degraded",
            notice: "Feed temporarily unavailable",
            fetchedAt: Date.now(),
          },
        }));
        pushLog(`Warning: failed to load ${layerId}`);
      } finally {
        setLayerLoading((prev) => ({ ...prev, [layerId]: false }));
      }
    },
    [applyLayerResult, gdeltFilter.minCount, gdeltFilter.theme, pushLog]
  );

  const handleToggleLayer = async (layerId) => {
    const nextState = !activeLayers[layerId];
    setActiveLayers((prev) => ({ ...prev, [layerId]: nextState }));
    if (!nextState) {
      pushLog(`Layer disabled: ${layerId}`);
      return;
    }
    if (layerId === "rainRadar") {
      await loadRainRadar();
      return;
    }
    if (layerId === "nasa_gibs") {
      setLayerMeta((prev) => ({
        ...prev,
        nasa_gibs: {
          source: "nasa-gibs",
          status: "live",
          attribution: "NASA EOSDIS GIBS WMTS",
          fetchedAt: Date.now(),
          notice: null,
        },
      }));
      pushLog(`NASA GIBS overlay enabled (${gibsProduct})`);
      return;
    }
    if (LOCAL_ONLY_LAYERS.has(layerId)) {
      pushLog(`Layer enabled: ${layerId}`);
      return;
    }
    await loadSpecificLayer(layerId);
  };

  const handleApplyPreset = async (presetId) => {
    const targetIds = PRESET_MAP[presetId] || [];
    const targetSet = new Set(targetIds);
    setActiveLayers((prev) => {
      const next = { ...prev };
      for (const id of VALID_URL_LAYERS) next[id] = targetSet.has(id);
      return next;
    });
    if (presetId === "clear") {
      pushLog("Cleared all active OSINT data layers");
      return;
    }
    pushLog(`Preset active: ${presetId}`);
    for (const id of targetIds) {
      if (id === "rainRadar") void loadRainRadar();
      else if (!LOCAL_ONLY_LAYERS.has(id)) void loadSpecificLayer(id);
    }
  };

  // Advance RainViewer timeline scrubber when playing
  useEffect(() => {
    if (!activeLayers.rainRadar || !rainPlaying || rainFrames.length < 2) return;
    const id = setInterval(() => {
      setRainIndex((prev) => (prev + 1) % rainFrames.length);
    }, 750);
    return () => clearInterval(id);
  }, [activeLayers.rainRadar, rainPlaying, rainFrames.length]);

  // Worker SGP4/orbital tick every 15s when satellites layer is active (no unnecessary network calls)
  useEffect(() => {
    if (!activeLayers.satellites || layerData.satellites.length === 0) return;
    const id = setInterval(() => {
      runGeoTask("PROPAGATE_SATELLITES", {
        records: layerData.satellites,
        nowMs: Date.now(),
      })
        .then((nextSats) => {
          if (Array.isArray(nextSats) && nextSats.length > 0) {
            setLayerData((prev) => ({ ...prev, satellites: nextSats }));
          }
        })
        .catch(() => {});
    }, 15000);
    return () => clearInterval(id);
  }, [activeLayers.satellites, layerData.satellites.length]);

  // Throttled live auto-refresh only for toggled-ON dynamic feeds
  useEffect(() => {
    const refreshIds = [
      "satellites",
      "space_weather",
      "mil_flights",
      "metar",
      "earthquakes",
      "wildfires",
      "disasters",
      "news",
      "outages",
      "weather_grid",
      "air_quality",
    ].filter((id) => activeLayers[id]);
    // OpenSky flights only polled softly every 3 minutes via SWR backend cache
    const pollFlights = activeLayers.flights;
    if (refreshIds.length === 0 && !pollFlights && !activeLayers.rainRadar) return;

    const timer = setInterval(() => {
      if (document.hidden) return;
      refreshIds.forEach((id) => void loadSpecificLayer(id, { force: true }));
    }, 120000);

    const flightsTimer = pollFlights
      ? setInterval(() => {
          if (!document.hidden) void loadSpecificLayer("flights", { force: true });
        }, 180000)
      : null;

    const radarTimer = activeLayers.rainRadar
      ? setInterval(() => {
          if (!document.hidden) void loadRainRadar(true);
        }, 300000)
      : null;

    return () => {
      clearInterval(timer);
      if (flightsTimer) clearInterval(flightsTimer);
      if (radarTimer) clearInterval(radarTimer);
    };
  }, [activeLayers, loadRainRadar, loadSpecificLayer]);

  useEffect(() => {
    if (activeTab === "settings" && !datasetsInfo) {
      fetchDatasetsCatalog()
        .then((d) => setDatasetsInfo(d))
        .catch(() => {});
    }
  }, [activeTab, datasetsInfo]);

  const handleSyncGeoDatasets = async () => {
    setDatasetsSyncing(true);
    setDatasetsStatusMsg(
      "Downloading & indexing GeoNames, OurAirports, UN/LOCODE, Power Plants & India PIN/RTO..."
    );
    try {
      const res = await syncGeoDatasets(false);
      const catalog = await fetchDatasetsCatalog().catch(() => null);
      if (catalog) setDatasetsInfo(catalog);
      const c = res?.counts || {};
      setDatasetsStatusMsg(
        `Synced: ${c.geonames_cities ?? 0} cities, ${c.airports ?? 0} airports, ${c.ports ?? 0} ports, ${c.power_plants ?? 0} plants, ${c.india_pincodes ?? 0} PINs, ${c.india_rto ?? 0} RTOs`
      );
      pushLog("Geo datasets synced to SQLite");
    } catch (err) {
      setDatasetsStatusMsg(err.message || "Sync requires local/cloud FastAPI backend.");
    } finally {
      setDatasetsSyncing(false);
    }
  };

  const heatmapPoints = history
    .map((h) => h?.predictions?.[0])
    .filter((p) => p && typeof p.lat === "number" && typeof p.lon === "number");

  // Exact badge count strictly matching enabled visible data layers!
  const activeLayerCount = useMemo(
    () => DATA_LAYER_IDS.filter((id) => Boolean(activeLayers[id])).length,
    [activeLayers]
  );

  const activeLegendItems = useMemo(
    () =>
      DATA_LAYER_IDS.filter((id) => activeLayers[id]).map((id) => {
        const lm = LAYER_LEGEND_META[id] || { title: id, color: "#38bdf8", attribution: "" };
        const liveMeta = layerMeta[id] || {};
        const arr = layerData[id];
        return {
          id,
          title: lm.title,
          color: lm.color,
          attribution: liveMeta.attribution || lm.attribution,
          count: Array.isArray(arr) ? arr.length : null,
        };
      }),
    [activeLayers, layerMeta, layerData]
  );

  const selectTab = (id) => {
    if (drawerOpen && activeTab === id) {
      setDrawerOpen(false);
    } else {
      setActiveTab(id);
      setDrawerOpen(true);
      if (isCompact) setShowRightDeck(false);
    }
  };

  const toggleRightDeck = () => {
    setShowRightDeck((v) => !v);
  };

  const railTabs = [
    { id: "locate", icon: Crosshair, label: "Locate Photo" },
    {
      id: "news",
      icon: Newspaper,
      label: "Live News Feed",
      badge: layerData.live_news.length > 0 ? layerData.live_news.length : null,
    },
    {
      id: "history",
      icon: History,
      label: "Scan History",
      badge: history.length > 0 ? history.length : null,
    },
    { id: "log", icon: Terminal, label: "Activity Log" },
    { id: "settings", icon: Settings, label: "Quality & Settings" },
  ];

  const tabTitles = {
    locate: "Locate Photo",
    news: "Live News Feed",
    history: "Scan History",
    log: "Activity Log",
    settings: "Quality & Backend",
  };

  const activeRainFrame =
    activeLayers.rainRadar && rainFrames.length > 0
      ? rainFrames[Math.min(rainIndex, rainFrames.length - 1)]
      : null;

  const dockLeft = isCompact ? 56 : drawerOpen ? 410 : 60;
  const dockRight = isCompact ? 0 : showRightDeck ? 60 : 0;

  const cycleQuality = () => {
    setQualityMode((prev) =>
      prev === "auto" ? "performance" : prev === "performance" ? "high" : "auto"
    );
  };

  const qualityLabel =
    qualityMode === "performance" ? "Perf" : qualityMode === "high" ? "High" : "Auto";

  const combinedExifMeta = exifInfo || browserExif;

  const sharedMapProps = {
    predictions,
    actual,
    onMapClick: handleMapClick,
    selectedRank,
    globeSkin,
    showEarthLabels: activeLayers.earthLabels,
    layerOpacities,
    gibsEnabled: activeLayers.nasa_gibs,
    gibsProduct,
    gibsDate,
    earthquakes: activeLayers.earthquakes ? layerData.earthquakes : [],
    satellites: activeLayers.satellites ? layerData.satellites : [],
    spaceWeather: activeLayers.space_weather ? layerData.space_weather : [],
    flights: activeLayers.flights ? layerData.flights : [],
    milFlights: activeLayers.mil_flights ? layerData.mil_flights : [],
    metar: activeLayers.metar ? layerData.metar : [],
    wildfires: activeLayers.wildfires ? layerData.wildfires : [],
    disasters: activeLayers.disasters ? layerData.disasters : [],
    news: activeLayers.news ? layerData.news : [],
    outages: activeLayers.outages ? layerData.outages : [],
    cables: activeLayers.cables ? layerData.cables : [],
    landingPoints: activeLayers.landing_points ? layerData.landing_points : [],
    ixps: activeLayers.ixps ? layerData.ixps : [],
    powerPlants: activeLayers.power_plants ? layerData.power_plants : [],
    hubs: activeLayers.hubs ? layerData.hubs : [],
    capitals: activeLayers.capitals ? layerData.capitals : [],
    cities: activeLayers.cities ? layerData.cities : [],
    countries: activeLayers.countries ? layerData.countries : [],
    onSelectCountry: inspectCountry,
    maritime: activeLayers.maritime ? layerData.maritime : [],
    cctv: activeLayers.cctv ? layerData.cctv : [],
    weatherGrid: activeLayers.weather_grid ? layerData.weather_grid : [],
    airQuality: activeLayers.air_quality ? layerData.air_quality : [],
    rainFrame: activeRainFrame,
    onSelectCctv: (cam) => setSelectedCctv(cam),
    heatmapPoints: activeLayers.heatmap ? heatmapPoints : [],
    flyTarget,
    rulerMode,
    onToggleRuler: () => {
      setRulerMode((v) => !v);
      setRulerPoints([]);
    },
    rulerPoints,
    highlightCountry,
    viewMode,
    onToggleViewMode: () => setViewMode((v) => (v === "3d" ? "2d" : "3d")),
    initialPov: sharedPovRef.current,
    onPovSync: (pov) => {
      sharedPovRef.current = pov;
    },
    dockLeftOffset: dockLeft,
    dockRightOffset: dockRight,
    activeLegendItems,
  };

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#070b13] text-slate-100">
      <AnimatePresence>
        {showIntro && <IntroSplash key="intro" onFinish={() => setShowIntro(false)} />}
      </AnimatePresence>

      <SpaceBackdrop />

      {/* 3D WebGL Globe OR Lightweight 2D Canvas Map */}
      <div className="relative z-10 h-full w-full">
        {viewMode === "3d" ? (
          <MapView
            {...sharedMapProps}
            qualityMode={qualityMode}
            effectiveLowPower={effectiveLowPower}
            loading={loading}
            rainPlaying={rainPlaying}
            showSolarTerminator={activeLayers.solarTerminator}
            showConfidenceArcs={activeLayers.confidenceArcs}
            autoRotate={autoRotate}
            onToggleAutoRotate={() => setAutoRotate((v) => !v)}
          />
        ) : (
          <Map2DView {...sharedMapProps} />
        )}
      </div>

      {/* Centered overlays for Ruler, Wind Legend, & Rain Radar Scrubber */}
      <div
        style={{ left: dockLeft, right: dockRight }}
        className="pointer-events-none fixed bottom-16 z-[1000] flex flex-col items-center gap-2 px-2 transition-[left,right] duration-300"
      >
        {(rulerMode || rulerPoints.length === 2) && (
          <div className="slate-glass-panel pointer-events-auto flex items-center gap-2 rounded-lg border-amber-400/35 px-3 py-1.5 font-mono text-[11px] text-amber-200">
            <Ruler className="h-3.5 w-3.5 text-amber-400" />
            {rulerPoints.length === 0 && "Click point A on the map"}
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
                    <span className="text-slate-500">·</span>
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
              className="ml-1 rounded px-1 text-slate-300 hover:bg-white/10 hover:text-white"
              title="Close ruler"
            >
              ×
            </button>
          </div>
        )}

        {activeLayers.weather_grid && (
          <div className="slate-glass-panel pointer-events-auto flex items-center gap-2.5 rounded-lg px-2.5 py-1 font-mono text-[10px] text-slate-200">
            <span className="text-slate-400">WIND</span>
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
          </div>
        )}

        {activeLayers.rainRadar && rainFrames.length > 0 && (
          <div className="slate-glass-panel pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border-blue-400/35 px-2.5 py-1.5">
            <button
              type="button"
              onClick={() => setRainPlaying((v) => !v)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/5 text-sky-300 transition hover:bg-white/10 hover:text-white"
              title={rainPlaying ? "Pause radar timeline" : "Play radar timeline"}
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
            <span className="whitespace-nowrap font-mono text-[10px] text-slate-200">
              {activeRainFrame?.time
                ? new Date(activeRainFrame.time * 1000).toISOString().slice(11, 16) + " UTC"
                : "--:-- UTC"}
            </span>
            <span className="whitespace-nowrap rounded bg-blue-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-blue-300">
              PAST 2H
            </span>
          </div>
        )}
      </div>

      {/* Global Search Modal (Ctrl+K) */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSearchOpen(false)}
            className="fixed inset-0 z-[1500] flex items-start justify-center bg-black/60 px-4 pt-24 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, y: -10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              onClick={(e) => e.stopPropagation()}
              className="slate-glass-panel w-full max-w-md overflow-hidden rounded-2xl"
            >
              <form
                onSubmit={handleSearchSubmit}
                className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5"
              >
                <Search className="h-4 w-4 text-sky-400" />
                <input
                  autoFocus
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search city, landmark, or lat, lon..."
                  className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-400 outline-none"
                />
                {searching && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
              </form>
              {searchResults.length > 0 && (
                <div className="max-h-64 divide-y divide-white/[0.06] overflow-y-auto">
                  {searchResults.map((r, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => jumpToPlace(r)}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-slate-100 transition hover:bg-white/[0.06]"
                    >
                      <span className="truncate">{r.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {r.lat.toFixed(2)}, {r.lon.toFixed(2)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between px-3.5 py-1.5 font-mono text-[10px] text-slate-400">
                <span>Enter to fly · Esc to close</span>
                <span>OpenStreetMap Nominatim</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Right-Side OSIRIS Icon Pill Rail + Flyouts */}
      {showRightDeck && (
        <RightLayersDeck
          activeLayers={activeLayers}
          layerData={layerData}
          layerMeta={layerMeta}
          layerLoading={layerLoading}
          layerOpacities={layerOpacities}
          onChangeOpacity={(id, val) =>
            setLayerOpacities((prev) => ({ ...prev, [id]: val }))
          }
          onToggleLayer={handleToggleLayer}
          onApplyPreset={handleApplyPreset}
          aisConfigured={aisConfigured}
          heatmapCount={heatmapPoints.length}
          confidenceArcCount={Math.max(0, predictions.length - 1)}
          globeSkin={globeSkin}
          onChangeGlobeSkin={setGlobeSkin}
          mapMode={viewMode}
          onChangeMapMode={setViewMode}
          onCopyShareUrl={copyShareWorkspaceUrl}
          shareCopied={shareCopied}
          rainFrameCount={rainFrames.length}
          gibsProduct={gibsProduct}
          gibsDate={gibsDate}
          onChangeGibsProduct={setGibsProduct}
          onChangeGibsDate={setGibsDate}
          gdeltTheme={gdeltFilter.theme}
          gdeltMinCount={gdeltFilter.minCount}
          onChangeGdeltFilter={(next) => {
            setGdeltFilter(next);
            if (activeLayers.news) void loadSpecificLayer("news", next);
          }}
        />
      )}

      {/* CCTV Modal */}
      <AnimatePresence>
        {selectedCctv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedCctv(null)}
            className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/55 px-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="slate-glass-panel w-full max-w-sm rounded-2xl border-emerald-400/35 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-300">
                    <Video className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-100">
                      {selectedCctv.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-300">
                      {selectedCctv.city || "Public Webcam"} ·{" "}
                      {Number(selectedCctv.lat).toFixed(4)},{" "}
                      {Number(selectedCctv.lon).toFixed(4)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCctv(null)}
                  className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-[11px] leading-relaxed text-slate-300">
                Public webcam link (<code>{selectedCctv.source || "public-directory"}</code>). Opens live stream on the provider&apos;s site.
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlyTarget({
                      lat: selectedCctv.lat,
                      lng: selectedCctv.lon,
                      altitude: 0.25,
                      ts: Date.now(),
                    });
                    setSelectedCctv(null);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] py-2 text-xs font-medium text-slate-100 hover:border-sky-400/50 hover:text-sky-300"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  Fly to Cam
                </button>
                <a
                  href={selectedCctv.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-400 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Live Stream
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Left Floating OSIRIS-style Icon Pill Rail anchored at top-[58px] */}
      <nav
        aria-label="Workspace navigation"
        className="fixed left-2.5 top-[58px] z-[1020] flex flex-col items-center gap-1 overflow-visible rounded-full border border-white/10 bg-[#0b0f17]/85 p-1 shadow-2xl backdrop-blur-md"
      >
        <div className="group relative">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-sky-400"
            title="GeoDetector OSINT Workspace"
          >
            <Compass className="h-4 w-4" />
          </div>
          <span className="pointer-events-none absolute left-11 top-1/2 z-[1200] flex -translate-y-1/2 items-center whitespace-nowrap rounded border border-white/10 bg-[#0b0f17]/95 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-slate-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100">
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
                    : "border-transparent text-slate-400 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.badge !== null && t.badge !== undefined && (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[8px] font-bold leading-none text-slate-950 shadow">
                    {t.badge}
                  </span>
                )}
                {isActive && (
                  <span className="absolute -left-[5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
                )}
              </button>
              <span className="pointer-events-none absolute left-11 top-1/2 z-[1200] flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded border border-white/10 bg-[#0b0f17]/95 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-slate-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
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
            onClick={() => setShowIntro(true)}
            aria-label="Replay intro animation"
            title="Replay intro"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-slate-400 transition hover:bg-white/10 hover:text-emerald-300"
          >
            <Play className="h-4 w-4" />
          </button>
          <span className="pointer-events-none absolute left-11 top-1/2 z-[1200] flex -translate-y-1/2 items-center whitespace-nowrap rounded border border-white/10 bg-[#0b0f17]/95 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-slate-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            Replay Intro
          </span>
        </div>

        <div className="group relative">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label={drawerOpen ? "Collapse drawer" : "Expand drawer"}
            title={drawerOpen ? "Collapse drawer" : "Expand drawer"}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            {drawerOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </button>
          <span className="pointer-events-none absolute left-11 top-1/2 z-[1200] flex -translate-y-1/2 items-center whitespace-nowrap rounded border border-white/10 bg-[#0b0f17]/95 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-slate-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            {drawerOpen ? "Hide Panel" : "Show Panel"}
          </span>
        </div>
      </nav>

      {/* Floating Glassmorphic Left Drawer (closed on initial load per 6975037) */}
      <AnimatePresence initial={false}>
        {drawerOpen && (
          <motion.aside
            key="side-drawer"
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="slate-glass-panel fixed left-[58px] top-[58px] bottom-4 z-[1010] flex w-[340px] max-w-[calc(100vw-72px)] flex-col overflow-hidden rounded-2xl"
          >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-slate-100">
              {tabTitles[activeTab]}
            </span>
            {activeTab === "locate" && (
              <span className="rounded border border-white/15 bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-200">
                WORLD
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
            title="Collapse drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="slim-scroll flex-1 overflow-y-auto p-4">
          {activeTab === "locate" && (
            <LocatePanel
              file={file}
              imageUrl={imageUrl}
              previewUrl={previewUrl}
              onFileSelected={onFileSelected}
              onSelectSample={onSelectSample}
              onUrlChange={(val) => {
                setImageUrl(val);
                if (val.trim()) {
                  setFile(null);
                  setPreviewUrl(val.trim());
                  extractBrowserExif(val.trim(), val.trim())
                    .then((m) => setBrowserExif(m))
                    .catch(() => {});
                }
              }}
              onClearMedia={() => {
                setFile(null);
                setPreviewUrl(null);
                setImageUrl("");
                setPredictions([]);
                setPlaceName("");
                setLandmarks([]);
                setBrowserExif(null);
                setExifInfo(null);
                setExifGps(null);
                setActual(null);
                setErrorKm(null);
              }}
              topK={topK}
              onChangeTopK={setTopK}
              onPredict={handlePredict}
              loading={loading}
              errorMsg={errorMsg}
              predictions={predictions}
              selectedRank={selectedRank}
              onSelectRank={setSelectedRank}
              placeName={placeName}
              errorKm={errorKm}
              device={device}
              gpuName={gpuName}
              copiedRank={copiedRank}
              onCopyCoords={copyCoords}
              onExportReport={exportReport}
              landmarks={landmarks}
              pointIntel={pointIntel}
              countryIntel={countryIntel}
              countryIntelLoading={countryIntelLoading}
              onClearCountryIntel={() => setCountryIntel(null)}
              onInspectCountry={inspectCountry}
              onFlyTo={setFlyTarget}
              onSetSelectedCctv={setSelectedCctv}
              onCopyShareUrl={copySharePinUrl}
              shareCopied={shareCopied}
              getNearestCctv={getNearestCctv}
              ocrText={ocrText}
              ocrMatches={ocrMatches}
              streetImagery={streetImagery}
              exifMeta={combinedExifMeta}
              exifGps={exifGps}
              correlatedEvents={correlatedEvents}
              hasTargetPin={Boolean(actual)}
            />
          )}

          {activeTab === "news" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[10px] text-slate-300">
                  {liveNewsSource || "BBC & Al Jazeera / USGS"}
                </span>
                <button
                  type="button"
                  onClick={loadLiveNews}
                  disabled={liveNewsLoading}
                  className="flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-2 py-1 font-mono text-[10px] text-slate-200 hover:border-sky-400/50 hover:text-sky-300 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${liveNewsLoading ? "animate-spin text-sky-400" : ""}`} />
                  Refresh
                </button>
              </div>
              {liveNewsLoading && layerData.live_news.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-8 text-xs text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                  Loading live headlines...
                </div>
              ) : layerData.live_news.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-xs text-slate-400">
                  No headlines loaded yet. Click Refresh.
                </div>
              ) : (
                <div className="space-y-2">
                  {layerData.live_news.map((item, idx) => (
                    <div
                      key={item.id || idx}
                      onClick={() => {
                        if (item.geocoded && item.lat != null && item.lon != null) {
                          setFlyTarget({ lat: item.lat, lng: item.lon, altitude: 0.55, ts: Date.now() });
                          setActual({ lat: item.lat, lon: item.lon, source: "news" });
                          fetchPointIntelLive(item.lat, item.lon)
                            .then((info) => info && setPointIntel(info))
                            .catch(() => {});
                        }
                      }}
                      className={`rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5 transition ${
                        item.geocoded ? "cursor-pointer hover:border-purple-400/45 hover:bg-white/[0.06]" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-medium leading-snug text-slate-100">
                          {item.title}
                        </div>
                        {item.link && (
                          <a
                            href={item.link}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      {item.summary && (
                        <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-slate-400">
                          {item.summary}
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[9px]">
                        <span className="text-slate-400">{item.source}</span>
                        {item.geocoded ? (
                          <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-200">
                            {item.location || "Fly to"}
                          </span>
                        ) : (
                          <span className="text-slate-500">Global</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "history" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-300">
                  Saved Scans ({history.length})
                </span>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      localStorage.removeItem(HISTORY_KEY);
                      pushLog("Cleared scan history");
                    }}
                    className="text-[11px] text-slate-400 hover:text-rose-300"
                  >
                    Clear all
                  </button>
                )}
              </div>
              {history.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-xs text-slate-400">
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
                      className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-left transition hover:border-white/20 hover:bg-white/[0.06]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-slate-100">
                          {item.label}
                        </div>
                        {item.errorKm !== null && (
                          <div className="font-mono text-[10px] text-emerald-300">
                            Error: {item.errorKm} km
                          </div>
                        )}
                      </div>
                      <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-400">
                        {item.ts}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "log" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-300">Session Events</span>
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#070b13]/80 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                {logs.length === 0 ? (
                  <span className="text-slate-400">No events logged.</span>
                ) : (
                  logs.map((line, i) => (
                    <div key={`${i}-${line}`} className="break-words">
                      {line}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "settings" && (
            <div className="space-y-4">
              {/* Quality Mode Selector */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
                  <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                  Rendering Quality &amp; Frame Budget
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: "auto", label: "Auto" },
                    { id: "performance", label: "Performance" },
                    { id: "high", label: "High" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQualityMode(opt.id)}
                      className={`rounded-lg border py-1.5 font-mono text-[10px] font-semibold transition ${
                        qualityMode === opt.id
                          ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                          : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Auto caps pixel ratio and pauses idle rendering cleanly. Performance disables 3D cloud/normal passes for 4 GB integrated GPUs; High unlocks max tile resolution and 1.5× DPR.
                </p>
              </div>

              {/* Cloud Backend URL */}
              <div className="space-y-2 border-t border-white/10 pt-3">
                <div className="text-[11px] font-medium text-slate-200">Cloud AI Backend URL</div>
                <input
                  type="url"
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                  placeholder="https://location-detector-api.onrender.com"
                  className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/60"
                />
                <button
                  type="button"
                  onClick={testAndSaveApiBase}
                  className="w-full rounded-lg bg-slate-100 py-2 text-xs font-semibold text-slate-950 transition hover:bg-white"
                >
                  Save &amp; Test Connection
                </button>
                {apiTestStatus && (
                  <div className="font-mono text-[10px] text-sky-300">{apiTestStatus}</div>
                )}
              </div>

              {/* Geospatial SQLite Datasets */}
              <div className="space-y-2 border-t border-white/10 pt-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
                    <Database className="h-3.5 w-3.5 text-sky-400" />
                    SQLite Geo Datasets
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncGeoDatasets}
                    disabled={datasetsSyncing}
                    className="flex items-center gap-1 rounded border border-sky-400/40 bg-sky-500/15 px-2 py-1 font-mono text-[10px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${datasetsSyncing ? "animate-spin" : ""}`} />
                    {datasetsSyncing ? "Syncing..." : "Sync All"}
                  </button>
                </div>
                {datasetsInfo?.geo_stats?.counts && (
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                    {Object.entries(datasetsInfo.geo_stats.counts).map(([k, v]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between rounded bg-white/[0.04] px-2 py-1"
                      >
                        <span className="truncate text-slate-400">{k}</span>
                        <span className="text-slate-100">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
                {datasetsStatusMsg && (
                  <div className="font-mono text-[10px] text-emerald-300">{datasetsStatusMsg}</div>
                )}
              </div>
            </div>
          )}
        </div>
      </motion.aside>
        )}
      </AnimatePresence>

      {/* Top Floating Slate-Glass Status Bar (matching 6975037 left-2.5 right-2.5 top-3 positioning) */}
      <header
        className="pointer-events-none fixed left-2.5 right-2.5 top-3 z-[1000] flex items-center gap-1.5 sm:gap-2"
      >
        <div className="slate-glass-panel pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs sm:gap-2 sm:px-3">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="font-semibold text-slate-100">GeoDetector</span>
          {device && (
            <span className="hidden rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-slate-200 md:inline-block">
              {gpuName ? `${device} · ${gpuName}` : device}
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            title="Search any city, landmark, or coordinate (Ctrl+K)"
            className="slate-glass-panel pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] text-slate-200 transition hover:border-white/25 hover:text-white"
          >
            <Search className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">Search</span>
            <span className="hidden rounded bg-white/10 px-1 font-mono text-[9px] text-slate-300 md:inline">
              Ctrl+K
            </span>
          </button>

          <button
            type="button"
            onClick={copyShareWorkspaceUrl}
            title="Copy shareable URL with view & active layers"
            className="slate-glass-panel pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] text-slate-200 transition hover:border-sky-400/50 hover:text-sky-200"
          >
            {shareCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden text-emerald-300 sm:inline">Copied</span>
              </>
            ) : (
              <>
                <Share2 className="h-3.5 w-3.5 text-sky-400" />
                <span className="hidden sm:inline">Share</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={cycleQuality}
            title={`Graphics Quality: ${qualityMode.toUpperCase()} (click to cycle)`}
            className={`slate-glass-panel pointer-events-auto flex items-center gap-1 rounded-xl px-2 py-1.5 font-mono text-[10px] font-semibold transition ${
              qualityMode === "performance"
                ? "border-emerald-400/40 text-emerald-300"
                : qualityMode === "high"
                ? "border-sky-400/40 text-sky-300"
                : "text-slate-200 hover:border-white/25"
            }`}
          >
            <Gauge className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{qualityLabel}</span>
          </button>

          <div className="slate-glass-panel pointer-events-auto hidden items-center rounded-xl p-0.5 lg:flex">
            {[
              { id: "hybrid", label: "Hybrid", icon: Globe },
              { id: "satellite", label: "Sat", icon: Satellite },
              { id: "streets", label: "Streets", icon: MapIcon },
              { id: "day", label: "Relief", icon: Sun },
              { id: "night", label: "Night", icon: Moon },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setGlobeSkin(s.id)}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    globeSkin === s.id
                      ? "bg-white/15 text-white"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {s.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={toggleRightDeck}
            title="Toggle OSINT layers rail"
            className={`slate-glass-panel pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition ${
              showRightDeck
                ? "border-sky-400/45 text-sky-200"
                : "text-slate-200 hover:border-white/25 hover:text-white"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Layers</span>
            {activeLayerCount > 0 && (
              <span className="rounded bg-sky-400/25 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-200">
                {activeLayerCount}
              </span>
            )}
          </button>

          <div className="slate-glass-panel pointer-events-auto hidden shrink-0 whitespace-nowrap rounded-xl px-2.5 py-1.5 font-mono text-[11px] text-slate-300 sm:block">
            {clock}
          </div>
        </div>
      </header>

      {/* Accessible Bottom-Left Hint */}
      <div
        style={{ left: drawerOpen ? 410 : 60 }}
        className="slate-glass-panel pointer-events-none fixed bottom-4 z-[1000] hidden whitespace-nowrap rounded-lg px-2.5 py-1 font-mono text-[10px] text-slate-300 transition-[left] duration-250 2xl:block"
      >
        Click map to pin target · Ctrl+V to paste photo · Ctrl+K to search
      </div>
    </div>
  );
}
