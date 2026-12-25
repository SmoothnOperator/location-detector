import React, { useCallback, useEffect, useState } from "react";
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
  Activity,
  Satellite,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Compass,
  Landmark,
  Plane,
  Flame,
  Newspaper,
  Cable,
  Anchor,
  Building2,
  CloudSun,
  GitBranch,
  Radar,
  Search,
  Share2,
  Settings,
  Globe,
  Video,
  ScanText,
  Ruler,
  Shield,
} from "lucide-react";
import MapView from "./components/MapView.jsx";
import IntroSplash from "./components/IntroSplash.jsx";
import RightLayersDeck from "./components/RightLayersDeck.jsx";
import SpaceBackdrop from "./components/SpaceBackdrop.jsx";
import {
  fetchAssistantCommand,
  fetchCountryBorder,
  fetchCountryIntelLive,
  fetchLayerLive,
  fetchPointIntelLive,
  fetchRainRadarFrames,
  fetchReconLive,
  fetchSweepLive,
  getApiBase,
  getNearestCctv,
  searchPlaceLive,
  setApiBase,
} from "./utils/liveFeeds.js";
import DecryptedText from "./components/reactbits/DecryptedText.jsx";
import SpotlightCard from "./components/reactbits/SpotlightCard.jsx";
import CountUp from "./components/reactbits/CountUp.jsx";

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

function getTier(km) {
  if (km <= 1) return "Street";
  if (km <= 25) return "City";
  if (km <= 100) return "District";
  if (km <= 300) return "State";
  return "Regional";
}

function formatUtc(date) {
  return date.toISOString().slice(11, 19) + " UTC";
}

function formatCompact(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

const HISTORY_KEY = "geo_detector_history_v1";

const VALID_URL_LAYERS = [
  "flights",
  "wildfires",
  "earthquakes",
  "news",
  "cctv",
  "countries",
  "satellites",
  "maritime",
  "cables",
  "hubs",
  "capitals",
  "weather_grid",
  "rainRadar",
  "solarTerminator",
  "heatmap",
  "confidenceArcs",
];

const PRESET_MAP = {
  disasters: ["earthquakes", "wildfires", "news", "rainRadar"],
  airsea: ["flights", "maritime", "satellites", "weather_grid"],
  full: [
    "flights",
    "wildfires",
    "earthquakes",
    "news",
    "cctv",
    "countries",
    "satellites",
    "maritime",
    "cables",
    "hubs",
    "capitals",
    "weather_grid",
    "rainRadar",
    "solarTerminator",
    "confidenceArcs",
  ],
  clear: [],
};

function latLonToTile(lat, lon, zoom = 17) {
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

function isAssistantQuery(raw) {
  const q = String(raw || "").trim();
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

const springSnappy = { type: "spring", stiffness: 360, damping: 30 };

export default function App() {
  const [showIntro, setShowIntro] = useState(true);
  const [activeTab, setActiveTab] = useState("locate");
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [globeSkin, setGlobeSkin] = useState("day");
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
    flights: false,
    wildfires: false,
    news: false,
    cctv: false,
    countries: false,
    maritime: false,
    cables: false,
    hubs: false,
    capitals: false,
    weather_grid: false,
    rainRadar: false,
    solarTerminator: false,
    heatmap: false,
    confidenceArcs: true,
  });
  const [layerData, setLayerData] = useState({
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
  const [layerLoading, setLayerLoading] = useState({});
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
  const [reasoning, setReasoning] = useState(null);
  const [streamStages, setStreamStages] = useState([]);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyData, setVerifyData] = useState(null);
  const [verifyMode, setVerifyMode] = useState("satellite");
  const [verifyIdx, setVerifyIdx] = useState(0);
  const [flyTarget, setFlyTarget] = useState(null);
  const [highlightCountry, setHighlightCountry] = useState(null);

  // Two-point distance ruler
  const [rulerMode, setRulerMode] = useState(false);
  const [rulerPoints, setRulerPoints] = useState([]);

  // Global search & natural-language assistant (Ctrl+K)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [assistantResult, setAssistantResult] = useState(null);

  // Geofence Sweep (50 km circle + Area Dossier)
  const [sweepCircle, setSweepCircle] = useState(null);
  const [sweepResult, setSweepResult] = useState(null);
  const [sweepLoading, setSweepLoading] = useState(false);
  const [sweepOpen, setSweepOpen] = useState(false);

  // Filtered scan history from OI Assist query_scans
  const [scanFilterLabel, setScanFilterLabel] = useState("");
  const [filteredScans, setFilteredScans] = useState(null);

  // Cyber-OSINT Recon tab
  const [reconTarget, setReconTarget] = useState("");
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState("");
  const [reconData, setReconData] = useState(null);
  const [reconArc, setReconArc] = useState(null);

  // Share link feedback
  const [shareCopied, setShareCopied] = useState(false);

  // Cloud backend API URL settings
  const [apiUrlInput, setApiUrlInput] = useState(() => getApiBase());
  const [apiTestStatus, setApiTestStatus] = useState("");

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
    const id = setInterval(() => setClock(formatUtc(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  // Keyboard shortcut: Ctrl+K opens global place search, Escape closes it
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

  // Read shareable URL params (?lat=...&lng=...&z=...&layers=...) on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lat = Number(params.get("lat"));
    const lng = Number(params.get("lng"));
    const z = Number(params.get("z"));
    const layersParam = params.get("layers");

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
          for (const id of VALID_URL_LAYERS) {
            next[id] = requested.includes(id);
          }
          return next;
        });
        requested.forEach((id) => {
          if (id === "rainRadar") {
            fetchRainRadarFrames()
              .then(({ frames }) => {
                setRainFrames(frames);
                setRainIndex(Math.max(0, frames.length - 1));
              })
              .catch(() => {});
          } else if (!["solarTerminator", "heatmap", "confidenceArcs"].includes(id)) {
            setLayerLoading((prev) => ({ ...prev, [id]: true }));
            fetchLayerLive(id)
              .then(({ items, aisConfigured: aisOk }) => {
                setLayerData((prev) => ({ ...prev, [id]: items }));
                if (id === "maritime" && typeof aisOk === "boolean") {
                  setAisConfigured(aisOk);
                }
              })
              .catch(() => {})
              .finally(() => {
                setLayerLoading((prev) => ({ ...prev, [id]: false }));
              });
          }
        });
      }
    }
    setUrlHydrated(true);
  }, []);

  // Sync active layers into the URL query string (?layers=...) without page reload
  useEffect(() => {
    if (!urlHydrated) return;
    const url = new URL(window.location.href);
    const activeIds = VALID_URL_LAYERS.filter((id) => activeLayers[id]);
    const isDefaultOnly = activeIds.length === 1 && activeIds[0] === "confidenceArcs";
    if (activeIds.length === 0 || isDefaultOnly) {
      url.searchParams.delete("layers");
    } else {
      url.searchParams.set("layers", activeIds.join(","));
    }
    window.history.replaceState({}, "", url.toString());
  }, [activeLayers, urlHydrated]);

  // Highlight border polygon for the single clicked or detected country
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
        if (typeof data.ais_configured === "boolean") {
          setAisConfigured(data.ais_configured);
        }
        if (data.gpu_name) {
          setGpuName(data.gpu_name.replace("NVIDIA GeForce ", ""));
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
        pushLog("Live OSINT feeds active (24/7 direct mode)");
      });
  }, [pushLog]);

  const onFileSelected = useCallback(
    (selected) => {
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

  const handleDrop = (e) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && dropped.type.startsWith("image/")) {
      onFileSelected(dropped);
    }
  };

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
        pushLog(`Actual pin set: ${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      }
      // Fetch live weather, nearest capital, and local time (backend or 24/7 direct APIs)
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

  const inspectCountry = useCallback(
    async (codeOrName) => {
      if (!codeOrName) return;
      setCountryIntelLoading(true);
      setActiveTab("locate");
      setDrawerOpen(true);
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

  const runGeofenceSweep = useCallback(
    async (lat, lon, radiusKm = 50) => {
      setSweepCircle({ lat, lon, radiusKm });
      setSweepOpen(true);
      setSweepLoading(true);
      setFlyTarget({ lat, lng: lon, altitude: 0.48, ts: Date.now() });
      pushLog(`Running ${radiusKm} km geofence sweep at ${lat.toFixed(3)}, ${lon.toFixed(3)}...`);
      try {
        const res = await fetchSweepLive(lat, lon, radiusKm, "json", layerData);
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
    const blob = new Blob([JSON.stringify(fc, null, 2)], {
      type: "application/geo+json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `geodetector_sweep_${sweepCircle.radiusKm || 50}km.geojson`;
    a.click();
    URL.revokeObjectURL(url);
    pushLog(`Exported GeoJSON (${fc.features?.length || 0} features)`);
  }, [layerData, pushLog, sweepCircle]);

  const handleReconSubmit = async (e) => {
    e?.preventDefault();
    const t = reconTarget.trim();
    if (!t) return;
    setReconLoading(true);
    setReconError("");
    setReconData(null);
    pushLog(`Running Cyber-OSINT recon: ${t}...`);
    try {
      const data = await fetchReconLive(t);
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
        setFlyTarget({ lat: data.lat, lng: data.lon, altitude: 0.72, ts: Date.now() });
        pushLog(`Recon mapped ${data.target} -> ${data.resolved_ip || "?"} (${data.geo?.country || "unknown"})`);
      } else {
        setReconArc(null);
        pushLog(`Recon complete for ${data.target} (no geo coordinates)`);
      }
    } catch (err) {
      setReconError(err.message || "Recon lookup failed");
      pushLog(`Recon error: ${err.message || "failed"}`);
    } finally {
      setReconLoading(false);
    }
  };

  const handleViewportChange = useCallback(
    ({ altitude, bbox }) => {
      if (altitude >= 1.2 || !Array.isArray(bbox)) return;
      const dynamicIds = ["flights", "earthquakes", "wildfires", "news"].filter(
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

  const dispatchAssistantActions = useCallback(
    async (actions = [], scans = []) => {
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
          const toEnable = (act.enable || []).filter((k) => VALID_URL_LAYERS.includes(k));
          const toDisable = (act.disable || []).filter((k) => VALID_URL_LAYERS.includes(k));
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
              } else if (!["solarTerminator", "heatmap", "confidenceArcs"].includes(id)) {
                setLayerLoading((prev) => ({ ...prev, [id]: true }));
                fetchLayerLive(id)
                  .then(({ items }) => {
                    setLayerData((prev) => ({ ...prev, [id]: items }));
                  })
                  .catch(() => {})
                  .finally(() => {
                    setLayerLoading((prev) => ({ ...prev, [id]: false }));
                  });
              }
            });
            pushLog(`OI Assist: layers +[${toEnable.join(",")}] -[${toDisable.join(",")}]`);
          }
        } else if (act.type === "query_scans") {
          const labelParts = [];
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

  const handleSearchSubmit = async (e) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setAssistantResult(null);
    try {
      if (isAssistantQuery(q)) {
        const resp = await fetchAssistantCommand(q);
        setSearchResults([]);
        setAssistantResult(resp);
        await dispatchAssistantActions(resp.actions || [], resp.scans || []);
        return;
      }
      const results = await searchPlaceLive(q);
      setSearchResults(results);
      if (results.length === 1) {
        jumpToPlace(results[0]);
      }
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

  const jumpToPlace = (place) => {
    setFlyTarget({ lat: place.lat, lng: place.lon, altitude: 0.42, ts: Date.now() });
    setActual({ lat: place.lat, lon: place.lon, source: "search" });
    setSearchOpen(false);
    pushLog(`Flew to: ${place.label.split(",")[0]}`);
    fetchPointIntelLive(place.lat, place.lon)
      .then((info) => {
        if (info) setPointIntel(info);
      })
      .catch(() => {});
  };

  const copyShareUrl = (lat, lon) => {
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
    if (activeIds.length > 0) {
      url.searchParams.set("layers", activeIds.join(","));
    } else {
      url.searchParams.delete("layers");
    }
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
      setApiTestStatus("Unreachable — using 24/7 live web feeds");
    }
  };

  const openVisualVerify = useCallback(async (lat, lon) => {
    setVerifyOpen(true);
    setVerifyLoading(true);
    setVerifyIdx(0);
    const fallbackTile = latLonToTile(lat, lon, 17);
    setVerifyData({
      lat,
      lon,
      esri_tile: fallbackTile,
      mapillary_configured: false,
      mapillary_images: [],
    });
    setVerifyMode("satellite");
    try {
      const base = getApiBase();
      const res = await fetch(
        `${base}/api/verify-imagery?lat=${Number(lat).toFixed(6)}&lon=${Number(lon).toFixed(6)}`
      );
      if (res.ok) {
        const data = await res.json();
        setVerifyData(data);
        if (data.mapillary_images && data.mapillary_images.length > 0) {
          setVerifyMode("mapillary");
        }
      }
    } catch {
      // Keep client-computed Esri zoom-17 satellite tile crop
    } finally {
      setVerifyLoading(false);
    }
  }, []);

  const applyPredictionPayload = useCallback(
    (data) => {
      const preds = data.predictions || [];
      setPredictions(preds);
      setPlaceName(data.place_name || "");
      setLandmarks(data.nearby_landmarks || []);
      setExifInfo(data.exif_info || null);
      setExifGps(data.exif_gps || null);
      setOcrText(data.ocr_text || []);
      setReasoning(data.reasoning || null);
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
          label:
            data.place_name ||
            `${top.lat.toFixed(3)}, ${top.lon.toFixed(3)}`,
          predictions: preds,
          errorKm: typeof data.error_km === "number" ? data.error_km : null,
          reasoning: data.reasoning || null,
          ts: new Date().toLocaleTimeString(),
        };
        setHistory((prev) => {
          const nextHistory = [entry, ...prev].slice(0, 12);
          localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
          return nextHistory;
        });
      }
    },
    [pushLog]
  );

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
    pushLog(`Scanning image (Top-${topK}, world)...`);

    const formData = new FormData();
    if (file) {
      formData.append("file", file);
    } else {
      formData.append("image_url", imageUrl.trim());
    }
    formData.append("region", region);
    formData.append("top_k", String(topK));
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
        let finalPayload = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() || "";
          for (const chunk of chunks) {
            let evName = "message";
            const dataLines = [];
            for (const line of chunk.split("\n")) {
              if (line.startsWith("event:")) {
                evName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim());
              }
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
        if (!finalPayload) {
          throw new Error("Stream ended before returning prediction results.");
        }
        applyPredictionPayload(finalPayload);
        return;
      }

      // Fallback to classic POST /api/predict if SSE endpoint is unavailable
      if (streamRes.status !== 404 && streamRes.status !== 405 && !streamRes.ok) {
        const err = await streamRes.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${streamRes.status})`);
      }

      const res = await fetch(`${base}/api/predict`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        if (res.status === 404 || res.status === 405) {
          throw new Error(
            "Photo AI requires the Python backend (run `python server.py` locally or deploy Dockerfile on Render). All globe layers & weather work 24/7!"
          );
        }
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${res.status})`);
      }
      const data = await res.json();
      applyPredictionPayload(data);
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
      const payload = {
        place_name: placeName || null,
        error_km: errorKm,
        exif_info: exifInfo,
        exif_gps: exifGps,
        nearby_landmarks: landmarks,
        predictions,
      };
      blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      filename = "geodetector_report.json";
    } else {
      const rows = [
        "rank,lat,lon,probability,google_maps_url",
        ...predictions.map(
          (p) =>
            `${p.rank},${p.lat},${p.lon},${p.probability},${p.google_maps_url}`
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

  const LOCAL_ONLY_LAYERS = new Set(["solarTerminator", "heatmap", "confidenceArcs"]);

  const loadRainRadar = useCallback(async () => {
    setLayerLoading((prev) => ({ ...prev, rainRadar: true }));
    try {
      const { frames } = await fetchRainRadarFrames();
      setRainFrames(frames);
      setRainIndex(Math.max(0, frames.length - 1));
      setRainPlaying(true);
      pushLog(`Rain radar loaded (${frames.length} RainViewer frames)`);
    } catch {
      pushLog("Warning: failed to load RainViewer radar");
    } finally {
      setLayerLoading((prev) => ({ ...prev, rainRadar: false }));
    }
  }, [pushLog]);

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
    if (LOCAL_ONLY_LAYERS.has(layerId)) {
      pushLog(`Layer enabled: ${layerId}`);
      return;
    }
    setLayerLoading((prev) => ({ ...prev, [layerId]: true }));
    try {
      const { items, source, aisConfigured: aisOk } = await fetchLayerLive(layerId);
      setLayerData((prev) => ({ ...prev, [layerId]: items }));
      if (layerId === "maritime" && typeof aisOk === "boolean") {
        setAisConfigured(aisOk);
      }
      pushLog(`Layer loaded: ${layerId} (${items.length} · ${source})`);
    } catch {
      pushLog(`Warning: failed to load ${layerId}`);
    } finally {
      setLayerLoading((prev) => ({ ...prev, [layerId]: false }));
    }
  };

  const handleApplyPreset = async (presetId) => {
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
    for (const id of targetIds) {
      if (id === "rainRadar") {
        loadRainRadar();
      } else if (!LOCAL_ONLY_LAYERS.has(id)) {
        setLayerLoading((prev) => ({ ...prev, [id]: true }));
        fetchLayerLive(id)
          .then(({ items, aisConfigured: aisOk }) => {
            setLayerData((prev) => ({ ...prev, [id]: items }));
            if (id === "maritime" && typeof aisOk === "boolean") {
              setAisConfigured(aisOk);
            }
          })
          .catch(() => {})
          .finally(() => {
            setLayerLoading((prev) => ({ ...prev, [id]: false }));
          });
      }
    }
  };

  // Advance RainViewer timeline scrubber when playing
  useEffect(() => {
    if (!activeLayers.rainRadar || !rainPlaying || rainFrames.length < 2) return;
    const id = setInterval(() => {
      setRainIndex((prev) => (prev + 1) % rainFrames.length);
    }, 700);
    return () => clearInterval(id);
  }, [activeLayers.rainRadar, rainPlaying, rainFrames.length]);

  // 24/7 live auto-refresh for any active dynamic layers
  useEffect(() => {
    const refreshIds = [
      "satellites",
      "flights",
      "earthquakes",
      "wildfires",
      "news",
      "weather_grid",
    ].filter((id) => activeLayers[id]);
    if (refreshIds.length === 0 && !activeLayers.rainRadar) return;

    const timer = setInterval(() => {
      refreshIds.forEach((id) => {
        fetchLayerLive(id)
          .then(({ items }) => {
            if (items.length > 0) {
              setLayerData((prev) => ({ ...prev, [id]: items }));
            }
          })
          .catch(() => {});
      });
    }, 60000);

    const radarTimer = activeLayers.rainRadar
      ? setInterval(() => {
          fetchRainRadarFrames()
            .then(({ frames }) => {
              if (frames.length > 0) {
                setRainFrames(frames);
                setRainIndex((prev) => Math.min(prev, frames.length - 1));
              }
            })
            .catch(() => {});
        }, 300000)
      : null;

    return () => {
      clearInterval(timer);
      if (radarTimer) clearInterval(radarTimer);
    };
  }, [activeLayers]);

  const heatmapPoints = history
    .map((h) => h?.predictions?.[0])
    .filter((p) => p && typeof p.lat === "number" && typeof p.lon === "number");

  const selectTab = (id) => {
    if (drawerOpen && activeTab === id) {
      setDrawerOpen(false);
    } else {
      setActiveTab(id);
      setDrawerOpen(true);
    }
  };

  const [showRightDeck, setShowRightDeck] = useState(true);

  const activeLayerCount = Object.values(activeLayers).filter(Boolean).length;
  const topConf = predictions[0]
    ? `${(predictions[0].probability * 100).toFixed(1)}%`
    : "—";

  const railTabs = [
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

  const tabTitles = {
    locate: "Locate Photo",
    news: "Live News Feed",
    recon: "Cyber-OSINT Recon",
    layers: "OSINT Layers",
    history: "Scan History",
    log: "Activity Log",
    settings: "Backend & Settings",
  };

  const activeRainFrame =
    activeLayers.rainRadar && rainFrames.length > 0
      ? rainFrames[Math.min(rainIndex, rainFrames.length - 1)]
      : null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <AnimatePresence>
        {showIntro && (
          <IntroSplash key="intro" onFinish={() => setShowIntro(false)} />
        )}
      </AnimatePresence>

      {/* Animated deep-space backdrop behind the transparent 3D globe */}
      <SpaceBackdrop />

      {/* Full-viewport 3D Globe */}
      <div className="relative z-10 h-full w-full">
        <MapView
        predictions={predictions}
        actual={actual}
        onMapClick={handleMapClick}
        selectedRank={selectedRank}
        globeSkin={globeSkin}
        loading={loading}
        earthquakes={activeLayers.earthquakes ? layerData.earthquakes : []}
        satellites={activeLayers.satellites ? layerData.satellites : []}
        flights={activeLayers.flights ? layerData.flights : []}
        wildfires={activeLayers.wildfires ? layerData.wildfires : []}
        news={activeLayers.news ? layerData.news : []}
        cables={activeLayers.cables ? layerData.cables : []}
        hubs={activeLayers.hubs ? layerData.hubs : []}
        capitals={activeLayers.capitals ? layerData.capitals : []}
        countries={activeLayers.countries ? layerData.countries : []}
        onSelectCountry={(iso2) => inspectCountry(iso2)}
        maritime={activeLayers.maritime ? layerData.maritime : []}
        cctv={activeLayers.cctv ? layerData.cctv : []}
        weatherGrid={activeLayers.weather_grid ? layerData.weather_grid : []}
        rainFrame={activeRainFrame}
        onSelectCctv={(cam) => setSelectedCctv(cam)}
        heatmapPoints={activeLayers.heatmap ? heatmapPoints : []}
        showSolarTerminator={activeLayers.solarTerminator}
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
        dockLeftOffset={drawerOpen ? 392 : 52}
        dockRightOffset={showRightDeck ? 284 : 0}
      />
      </div>

      {/* Centered bottom stack for Ruler, Rain Radar scrubber, and Wind Legend (stays inside open globe lane) */}
      <div
        style={{
          left: drawerOpen ? 392 : 52,
          right: showRightDeck ? 284 : 0,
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
              {rulerPoints.length === 2 && (() => {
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

      {/* Global Search Modal (Ctrl+K) */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSearchOpen(false)}
            className="fixed inset-0 z-[1500] flex items-start justify-center bg-black/60 pt-24 px-4"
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
                  placeholder="Search city, lat, lon, or ask OI Assist (/ai show earthquakes in Japan)..."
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

      {/* Right-side split floating OSINT layer cards */}
      <AnimatePresence>
        {showRightDeck && (
          <RightLayersDeck
            activeLayers={activeLayers}
            layerData={layerData}
            layerLoading={layerLoading}
            onToggleLayer={handleToggleLayer}
            onApplyPreset={handleApplyPreset}
            onCopyShareUrl={copyShareLayersUrl}
            shareCopied={shareCopied}
            aisConfigured={aisConfigured}
            heatmapCount={heatmapPoints.length}
            confidenceArcCount={Math.max(0, predictions.length - 1)}
            globeSkin={globeSkin}
            onChangeGlobeSkin={setGlobeSkin}
            rainFrameCount={rainFrames.length}
          />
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
                          setFlyTarget({
                            lat: it.lat,
                            lng: it.lon,
                            altitude: 0.28,
                            ts: Date.now(),
                          })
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

      {/* In-App Visual Verification Split-View Modal */}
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
                      ? `${Number(verifyData.lat).toFixed(5)}, ${Number(verifyData.lon).toFixed(5)} · Esri Z${verifyData.esri_tile?.z ?? 17}`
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
                    className="rounded p-1 text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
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
                    {previewUrl ? (
                      <img
                        src={previewUrl}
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
                        HDG {Math.round(verifyData.mapillary_images[verifyIdx].compass_angle)}°
                      </span>
                    )}
                  </div>
                  <div className="flex h-72 items-center justify-center bg-zinc-950">
                    {verifyLoading && !verifyData?.esri_tile?.url ? (
                      <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                    ) : verifyMode === "mapillary" && verifyData?.mapillary_images?.[verifyIdx] ? (
                      <img
                        src={verifyData.mapillary_images[verifyIdx].thumb_1024_url}
                        alt="Mapillary street view"
                        className="h-full w-full object-cover"
                      />
                    ) : verifyData?.esri_tile?.url ? (
                      <img
                        src={verifyData.esri_tile.url}
                        alt="Esri World Imagery satellite crop"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-xs text-zinc-500">No imagery available</span>
                    )}
                  </div>
                </div>
              </div>

              {verifyMode === "mapillary" && (verifyData?.mapillary_images?.length || 0) > 1 && (
                <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
                  {verifyData.mapillary_images.map((im, idx) => (
                    <button
                      key={im.id}
                      type="button"
                      onClick={() => setVerifyIdx(idx)}
                      className={`h-12 w-16 shrink-0 overflow-hidden rounded-md border transition ${
                        idx === verifyIdx
                          ? "border-emerald-400 ring-1 ring-emerald-400/50"
                          : "border-zinc-800 opacity-70 hover:opacity-100"
                      }`}
                    >
                      <img src={im.thumb_1024_url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {!verifyData?.mapillary_configured && (
                <div className="mt-2 font-mono text-[10px] text-zinc-500">
                  Tip: Set <code className="text-zinc-300">MAPILLARY_TOKEN</code> on the backend for street-level photos within 250 m.
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* CCTV Preview Modal */}
      <AnimatePresence>
        {selectedCctv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedCctv(null)}
            className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/55 px-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm overflow-hidden rounded-2xl border border-emerald-500/35 bg-zinc-950/95 p-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                    <Video className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-zinc-100">
                      {selectedCctv.name}
                    </div>
                    <div className="font-mono text-[10px] text-zinc-400">
                      {selectedCctv.city || "Public Webcam"} ·{" "}
                      {Number(selectedCctv.lat).toFixed(4)},{" "}
                      {Number(selectedCctv.lon).toFixed(4)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCctv(null)}
                  className="rounded p-1 text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-[11px] leading-relaxed text-zinc-400">
                Public webcam directory entry (<code className="text-zinc-300">{selectedCctv.source || "public-directory"}</code>). External live stream opens directly on the provider&apos;s site to respect embed restrictions.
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
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 py-2 text-xs font-medium text-zinc-100 transition hover:border-sky-500/50 hover:text-sky-300"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  Fly to Cam
                </button>
                <a
                  href={selectedCctv.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Live Stream
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Left Slim Icon Rail */}
      <nav
        aria-label="Workspace navigation"
        className="fixed left-0 top-0 bottom-0 z-[1020] flex w-[52px] flex-col items-center justify-between border-r border-zinc-800 bg-zinc-950/95 py-3"
      >
        <div className="flex flex-col items-center gap-2">
          <motion.div
            whileHover={{ rotate: 90 }}
            transition={{ type: "spring", stiffness: 260, damping: 18 }}
            className="mb-2 flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-sky-400"
            title="GeoDetector"
          >
            <Compass className="h-4 w-4" />
          </motion.div>

          {railTabs.map((t) => {
            const Icon = t.icon;
            const isActive = drawerOpen && activeTab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => selectTab(t.id)}
                title={t.label}
                className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                  isActive
                    ? "text-zinc-50"
                    : "text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="rail-active-pill"
                    transition={springSnappy}
                    className="absolute inset-0 rounded-lg bg-zinc-800 ring-1 ring-zinc-700"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4" />
                {t.badge !== null && t.badge !== undefined && (
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={springSnappy}
                    className="absolute -right-0.5 -top-0.5 z-20 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-semibold text-zinc-950"
                  >
                    {t.badge}
                  </motion.span>
                )}
              </motion.button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2">
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => setShowIntro(true)}
            title="Replay intro"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-900 hover:text-emerald-400"
          >
            <Play className="h-4 w-4" />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => setDrawerOpen((v) => !v)}
            title={drawerOpen ? "Collapse drawer" : "Expand drawer"}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
          >
            {drawerOpen ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </motion.button>
        </div>
      </nav>

      {/* Collapsible Side Drawer with slide animation */}
      <AnimatePresence initial={false}>
        {drawerOpen && (
          <motion.aside
            key="side-drawer"
            initial={{ x: -350, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -350, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="fixed left-[52px] top-0 bottom-0 z-[1010] flex w-[340px] max-w-[calc(100vw-52px)] flex-col overflow-hidden border-r border-zinc-800 bg-zinc-950/95"
          >
            {/* Drawer Header */}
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
                title="Close drawer"
              >
                <X className="h-4 w-4" />
              </motion.button>
            </div>

            {/* Animated Tab Content */}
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
                    {/* Upload zone with animated laser scan overlay */}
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
                      {previewUrl ? (
                        <div className="relative h-40 w-full overflow-hidden">
                          <motion.img
                            initial={{ scale: 1.05, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ duration: 0.3 }}
                            src={previewUrl}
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
                              setOcrText([]);
                              setReasoning(null);
                              setStreamStages([]);
                            }}
                            className="absolute right-2 top-2 rounded-md border border-zinc-700 bg-zinc-950/90 p-1 text-zinc-300 transition hover:border-rose-500/70 hover:text-rose-400"
                            title="Remove image"
                          >
                            <X className="h-3.5 w-3.5" />
                          </motion.button>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
                          <motion.div
                            animate={{ y: [0, -3, 0] }}
                            transition={{
                              duration: 2.6,
                              repeat: Infinity,
                              ease: "easeInOut",
                            }}
                          >
                            <Upload className="h-5 w-5 text-zinc-400 transition group-hover:text-sky-400" />
                          </motion.div>
                          <div className="text-xs font-medium text-zinc-200">
                            Drop image or click to upload
                          </div>
                          <div className="font-mono text-[10px] text-zinc-500">
                            JPG · PNG · WEBP · Ctrl+V
                          </div>
                        </div>
                      )}
                    </label>

                    {/* URL input */}
                    <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 transition focus-within:border-zinc-600">
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      <input
                        type="url"
                        value={imageUrl}
                        onChange={(e) => {
                          setImageUrl(e.target.value);
                          if (e.target.value.trim()) {
                            setFile(null);
                            setPreviewUrl(e.target.value.trim());
                          }
                        }}
                        placeholder="Or paste an image URL"
                        className="w-full bg-transparent text-xs text-zinc-200 placeholder-zinc-500 outline-none"
                      />
                    </div>

                    {/* Top-K */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-400">
                          Candidate predictions
                        </span>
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

                    {/* Primary Locate CTA (static border, no moving light sweep) */}
                    <motion.button
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      type="button"
                      onClick={handlePredict}
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/45 bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-100 transition hover:border-sky-400 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                          <span>Analyzing image...</span>
                        </>
                      ) : (
                        <>
                          <Crosshair className="h-3.5 w-3.5 text-sky-400" />
                          <span>Locate Photo</span>
                        </>
                      )}
                    </motion.button>

                    {/* Live SSE Pipeline Telemetry Ticker */}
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
                                  {done ? `${Math.round(hit.ms || 0)}ms` : skipped ? "skip" : loading ? "…" : "—"}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* KPI strip with SpotlightCard & CountUp */}
                    <div className="grid grid-cols-3 gap-2">
                      <SpotlightCard className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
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
                      <SpotlightCard className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
                        <div className="text-[10px] text-zinc-500">Error (km)</div>
                        <div className="mt-0.5 truncate font-mono text-xs font-semibold text-zinc-100">
                          {errorKm !== null ? (
                            <CountUp to={errorKm} decimals={1} />
                          ) : (
                            "—"
                          )}
                        </div>
                      </SpotlightCard>
                      <SpotlightCard className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2">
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

                    {/* Detected location */}
                    <AnimatePresence>
                      {placeName && (
                        <motion.div
                          key={placeName}
                          initial={{ opacity: 0, y: 10, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0 }}
                          transition={springSnappy}
                          className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5"
                        >
                          <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                            Estimated Location
                          </div>
                          <div className="mt-1 text-sm font-medium text-emerald-300">
                            <DecryptedText
                              text={placeName}
                              speed={26}
                              maxIterations={12}
                            />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Distance error card */}
                    <AnimatePresence>
                      {errorKm !== null && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.96 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0 }}
                          transition={springSnappy}
                          className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2.5"
                        >
                          <div>
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                              Distance Error
                            </div>
                            <div className="font-mono text-lg font-semibold text-zinc-100">
                              <CountUp to={errorKm} decimals={2} />{" "}
                              <span className="text-xs font-normal text-zinc-400">
                                km
                              </span>
                            </div>
                          </div>
                          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            {getTier(errorKm)}
                          </span>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Ranked results with staggered reveals & animated bars */}
                    {predictions.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                            <MapPin className="h-3.5 w-3.5 text-sky-400" />
                            Predictions
                          </span>
                          <div className="flex items-center gap-1">
                            {predictions[0] && (
                              <>
                                <motion.button
                                  whileTap={{ scale: 0.92 }}
                                  type="button"
                                  onClick={() => runGeofenceSweep(predictions[0].lat, predictions[0].lon, 50)}
                                  className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300 transition hover:border-emerald-400 hover:bg-emerald-500/20"
                                  title="Sweep all cached OSINT signals within 50 km"
                                >
                                  <Radar className="h-2.5 w-2.5" />
                                  50 km Sweep
                                </motion.button>
                                <motion.button
                                  whileTap={{ scale: 0.92 }}
                                  type="button"
                                  onClick={() => openVisualVerify(predictions[0].lat, predictions[0].lon)}
                                  className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300 transition hover:border-sky-400 hover:bg-sky-500/20"
                                  title="Side-by-side comparison with Mapillary / Esri Satellite"
                                >
                                  <Camera className="h-2.5 w-2.5" />
                                  Verify Match
                                </motion.button>
                              </>
                            )}
                            <motion.button
                              whileTap={{ scale: 0.92 }}
                              type="button"
                              onClick={() => exportReport("json")}
                              className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100"
                            >
                              <Download className="h-2.5 w-2.5" />
                              JSON
                            </motion.button>
                            <motion.button
                              whileTap={{ scale: 0.92 }}
                              type="button"
                              onClick={() => exportReport("csv")}
                              className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100"
                            >
                              <Download className="h-2.5 w-2.5" />
                              CSV
                            </motion.button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {predictions.map((p, idx) => {
                            const pct = p.probability * 100;
                            const isTop = p.rank === 1;
                            return (
                              <motion.div
                                key={`${p.rank}-${p.lat}`}
                                initial={{ opacity: 0, x: -12 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{
                                  duration: 0.25,
                                  delay: idx * 0.055,
                                }}
                                whileHover={{ x: 3 }}
                                onClick={() => setSelectedRank(p.rank)}
                                className="cursor-pointer"
                              >
                                <SpotlightCard
                                  spotlightColor={
                                    isTop
                                      ? "rgba(56, 189, 248, 0.18)"
                                      : "rgba(16, 185, 129, 0.14)"
                                  }
                                  className={`rounded-lg border p-2.5 transition-colors ${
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
                                    <motion.button
                                      whileTap={{ scale: 0.85 }}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        copyCoords(p);
                                      }}
                                      className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                                      title="Copy coordinates"
                                    >
                                      {copiedRank === p.rank ? (
                                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                    </motion.button>
                                    <a
                                      href={p.google_maps_url}
                                      target="_blank"
                                      rel="noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                                      title="Open in Google Maps"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  </div>
                                </div>
                                <div className="mt-2 flex items-center gap-2">
                                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800">
                                    <motion.div
                                      initial={{ width: 0 }}
                                      animate={{
                                        width: `${Math.max(
                                          4,
                                          Math.min(100, pct)
                                        )}%`,
                                      }}
                                      transition={{
                                        duration: 0.65,
                                        delay: 0.1 + idx * 0.06,
                                        ease: "easeOut",
                                      }}
                                      className="h-full rounded-full"
                                      style={{
                                        backgroundColor: isTop
                                          ? "#38bdf8"
                                          : "#10b981",
                                      }}
                                    />
                                  </div>
                                  <span className="font-mono text-[10px] text-zinc-400">
                                    {pct.toFixed(1)}%
                                  </span>
                                </div>
                                </SpotlightCard>
                              </motion.div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* AI Evidence Breakdown (GeoCLIP + OCR -> VLM Fusion) */}
                    {reasoning && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-sky-300">
                            <ScanText className="h-3.5 w-3.5" />
                            AI Evidence Breakdown
                          </span>
                          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[9px] text-sky-200">
                            {reasoning.confidence_tier || "Medium"} · #{reasoning.selected_rank}
                          </span>
                        </div>
                        {reasoning.ocr_match_summary && (
                          <p className="mb-2 text-[11px] leading-relaxed text-zinc-300">
                            {reasoning.ocr_match_summary}
                          </p>
                        )}
                        {Array.isArray(reasoning.evidence_clues) && reasoning.evidence_clues.length > 0 && (
                          <ul className="space-y-1">
                            {reasoning.evidence_clues.map((clue, idx) => (
                              <li
                                key={idx}
                                className="flex items-start gap-1.5 text-[11px] text-zinc-200"
                              >
                                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                                <span>{clue}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {reasoning.provider && (
                          <div className="mt-2 font-mono text-[9px] text-zinc-500">
                            Fused via {reasoning.provider} · {reasoning.model}
                          </div>
                        )}
                      </motion.div>
                    )}

                    {/* Nearby Landmarks */}
                    {landmarks.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3"
                      >
                        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                          <Landmark className="h-3.5 w-3.5 text-zinc-500" />
                          Nearby Landmarks (10 km)
                        </div>
                        <div className="space-y-1">
                          {landmarks.map((lm, i) => (
                            <motion.div
                              key={i}
                              initial={{ opacity: 0, x: -6 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: i * 0.04 }}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate text-zinc-200">
                                {lm.name}
                              </span>
                              <span className="shrink-0 font-mono text-[9px] uppercase text-zinc-500">
                                {lm.kind}
                              </span>
                            </motion.div>
                          ))}
                        </div>
                      </motion.div>
                    )}

                    {/* Pin Weather, Nearest Capital & Local Time Intel */}
                    {pointIntel && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-lg border border-sky-500/25 bg-zinc-900/60 p-3"
                      >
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
                              {pointIntel.capital.country} (
                              {pointIntel.capital.distance_km} km)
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
                          {/* Street View, Google Earth, Share Link & Nearest CCTV */}
                          <div className="grid grid-cols-2 gap-1.5 pt-2">
                            <a
                              href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${pointIntel.lat},${pointIntel.lon}`}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Street View
                            </a>
                            <a
                              href={`https://earth.google.com/web/@${pointIntel.lat},${pointIntel.lon},1200a,4000d,35y,0h,0t,0r`}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                            >
                              <Globe className="h-3 w-3" />
                              Google Earth
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedCctv(
                                  pointIntel.nearest_cctv ||
                                    getNearestCctv(pointIntel.lat, pointIntel.lon)
                                )
                              }
                              className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950/80 py-1 text-[10px] text-zinc-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
                              title={
                                pointIntel.nearest_cctv
                                  ? `Nearest live cam (${pointIntel.nearest_cctv.distance_km} km): ${pointIntel.nearest_cctv.name}`
                                  : `Nearest public cam: ${getNearestCctv(pointIntel.lat, pointIntel.lon).name}`
                              }
                            >
                              <Video className="h-3 w-3" />
                              {pointIntel.nearest_cctv ? `Cam (${pointIntel.nearest_cctv.distance_km}km)` : "Nearby Cam"}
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
                              onClick={() => inspectCountry(pointIntel.capital.country)}
                              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-violet-500/40 bg-violet-500/10 py-1.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/20"
                            >
                              <Globe className="h-3 w-3" />
                              Inspect {pointIntel.capital.country} Intel
                            </button>
                          )}
                        </div>
                      </motion.div>
                    )}

                    {/* All-Countries Intel Card (World Bank indicators + cross-filtered live activity) */}
                    {(countryIntelLoading || countryIntel) && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-xl border border-violet-500/35 bg-zinc-900/70 p-3"
                      >
                        {countryIntelLoading && !countryIntel ? (
                          <div className="flex items-center justify-center gap-2 py-4 text-xs text-zinc-400">
                            <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                            Loading country profile &amp; World Bank stats...
                          </div>
                        ) : countryIntel && (
                          <div className="space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                {countryIntel.flag_url ? (
                                  <img
                                    src={countryIntel.flag_url}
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
                                    {countryIntel.subregion || countryIntel.region} · {countryIntel.iso2}/{countryIntel.iso3}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setCountryIntel(null)}
                                className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                              <div className="rounded bg-zinc-950/75 px-2 py-1">
                                <span className="text-zinc-500">CAP </span>
                                <span className="text-zinc-200">{countryIntel.capital || "—"}</span>
                              </div>
                              <div className="rounded bg-zinc-950/75 px-2 py-1">
                                <span className="text-zinc-500">POP </span>
                                <span className="text-zinc-200">{formatCompact(countryIntel.population)}</span>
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
                                    ? `${countryIntel.indicators.pop_density}/km²`
                                    : "—"}
                                </span>
                              </div>
                            </div>

                            {countryIntel.currencies?.length > 0 && (
                              <div className="truncate font-mono text-[10px] text-zinc-400">
                                <span className="text-zinc-500">CUR </span>
                                {countryIntel.currencies.slice(0, 2).join(", ")}
                              </div>
                            )}
                            {countryIntel.languages?.length > 0 && (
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
                                {countryIntel.activity.news?.length > 0 && (
                                  <div className="space-y-1 pt-0.5">
                                    {countryIntel.activity.news.slice(0, 2).map((n, i) => (
                                      <button
                                        key={i}
                                        type="button"
                                        onClick={() => {
                                          if (n.lat != null && n.lon != null) {
                                            setFlyTarget({
                                              lat: n.lat,
                                              lng: n.lon,
                                              altitude: 0.5,
                                              ts: Date.now(),
                                            });
                                          }
                                        }}
                                        className="block w-full truncate rounded border border-zinc-800/80 bg-zinc-950/60 px-2 py-1 text-left text-[10px] text-zinc-300 transition hover:border-purple-500/40 hover:text-white"
                                        title={n.title}
                                      >
                                        {n.title}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {countryIntel.activity.cctv?.[0] && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedCctv(countryIntel.activity.cctv[0])}
                                    className="flex w-full items-center justify-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 py-1 text-[10px] text-emerald-300 transition hover:bg-emerald-500/20"
                                  >
                                    <Video className="h-3 w-3" />
                                    Cam: {countryIntel.activity.cctv[0].name}
                                  </button>
                                )}
                              </div>
                            )}

                            <div className="font-mono text-[9px] text-zinc-500">
                              Source: {countryIntel.source}
                              {countryIntel.indicators?.gdp_year ? ` · GDP ${countryIntel.indicators.gdp_year}` : ""}
                            </div>
                          </div>
                        )}
                      </motion.div>
                    )}

                    {/* OCR Sign & Plate Clues (when backend easyocr is installed) */}
                    {ocrText.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3"
                      >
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
                      </motion.div>
                    )}

                    {/* EXIF Metadata */}
                    {exifInfo && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3"
                      >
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
                      </motion.div>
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
                                {reconData.lat != null && reconData.lon != null && (
                                  <div>
                                    <span className="text-zinc-500">GPS </span>
                                    {reconData.lat.toFixed(4)}, {reconData.lon.toFixed(4)}
                                  </div>
                                )}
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
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900/60 py-1.5 text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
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
                          className={`h-3 w-3 ${liveNewsLoading ? "animate-spin text-sky-400" : ""}`}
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
                          <motion.div
                            key={item.id || idx}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: Math.min(idx * 0.025, 0.3) }}
                            onClick={() => {
                              if (item.geocoded && item.lat != null && item.lon != null) {
                                setFlyTarget({
                                  lat: item.lat,
                                  lng: item.lon,
                                  altitude: 0.55,
                                  ts: Date.now(),
                                });
                                setActual({ lat: item.lat, lon: item.lon, source: "news" });
                                pushLog(`Flew to news: ${item.location || item.title.slice(0, 28)}`);
                                fetchPointIntelLive(item.lat, item.lon)
                                  .then((info) => {
                                    if (info) setPointIntel(info);
                                  })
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
                              {item.link && (
                                <a
                                  href={item.link}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="shrink-0 rounded p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                                  title="Open article"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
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
                          </motion.div>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}

                {activeTab === "layers" && (
                  <motion.div
                    key="tab-layers"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="space-y-2">
                      <div className="text-[11px] font-medium text-zinc-400">
                        Live Tracking &amp; Events
                      </div>
                      {[
                        {
                          id: "flights",
                          label: "Live Flights (OpenSky)",
                          desc: "Global real-time aircraft",
                          icon: Plane,
                          count: layerData.flights.length,
                          accent: "text-sky-300",
                        },
                        {
                          id: "wildfires",
                          label: "Wildfires & Events (NASA)",
                          desc: "Active fires, storms, volcanoes",
                          icon: Flame,
                          count: layerData.wildfires.length,
                          accent: "text-red-400",
                        },
                        {
                          id: "earthquakes",
                          label: "USGS Earthquakes (M4.5+)",
                          desc: "Past 24h seismic events",
                          icon: Activity,
                          count: layerData.earthquakes.length,
                          accent: "text-amber-400",
                        },
                        {
                          id: "news",
                          label: "Global News (GDELT)",
                          desc: "24h georeferenced incidents",
                          icon: Newspaper,
                          count: layerData.news.length,
                          accent: "text-purple-400",
                        },
                        {
                          id: "satellites",
                          label: "Satellites (ISS + Orbit)",
                          desc: "Live ISS + 6 orbital tracks",
                          icon: Satellite,
                          count: layerData.satellites.length,
                          accent: "text-sky-400",
                        },
                        {
                          id: "cables",
                          label: "Submarine Fiber Cables",
                          desc: "Undersea internet routes",
                          icon: Cable,
                          count: layerData.cables.length,
                          accent: "text-cyan-400",
                        },
                        {
                          id: "hubs",
                          label: "Airports & Sea Ports",
                          desc: "Major global transit hubs",
                          icon: Anchor,
                          count: layerData.hubs.length,
                          accent: "text-teal-400",
                        },
                        {
                          id: "capitals",
                          label: "World Capitals & TZ",
                          desc: "Capital pins + local time",
                          icon: Building2,
                          count: layerData.capitals.length,
                          accent: "text-zinc-200",
                        },
                        {
                          id: "solarTerminator",
                          label: "Solar Day/Night Shadow",
                          desc: "Live UTC terminator overlay",
                          icon: CloudSun,
                          count: "LIVE",
                          accent: "text-amber-300",
                        },
                        {
                          id: "heatmap",
                          label: "Scan History Heatmap",
                          desc: "Pulse rings at saved scans",
                          icon: Radar,
                          count: heatmapPoints.length,
                          accent: "text-emerald-400",
                        },
                        {
                          id: "confidenceArcs",
                          label: "Confidence Arcs (#1→#K)",
                          desc: "Link candidate guesses",
                          icon: GitBranch,
                          count: Math.max(0, predictions.length - 1),
                          accent: "text-sky-400",
                        },
                      ].map((item) => {
                        const Icon = item.icon;
                        const active = Boolean(activeLayers[item.id]);
                        const isBusy = Boolean(layerLoading[item.id]);
                        return (
                          <motion.button
                            key={item.id}
                            whileHover={{ scale: 1.01 }}
                            whileTap={{ scale: 0.98 }}
                            type="button"
                            onClick={() => handleToggleLayer(item.id)}
                            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                              active
                                ? "border-sky-500/40 bg-sky-500/10"
                                : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Icon
                                className={`h-4 w-4 shrink-0 ${item.accent}`}
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-zinc-100">
                                  {item.label}
                                </div>
                                <div className="truncate text-[10px] text-zinc-500">
                                  {item.desc}
                                </div>
                              </div>
                            </div>
                            <span className="ml-2 shrink-0 font-mono text-[10px] font-semibold text-zinc-400">
                              {isBusy ? "..." : active ? item.count : "OFF"}
                            </span>
                          </motion.button>
                        );
                      })}
                    </div>

                    <div className="space-y-2 border-t border-zinc-800 pt-4">
                      <div className="text-[11px] font-medium text-zinc-400">
                        Globe Surface
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { id: "day", label: "Day", icon: Sun },
                          { id: "night", label: "Night", icon: Moon },
                        ].map((s) => {
                          const Icon = s.icon;
                          const active = globeSkin === s.id;
                          return (
                            <motion.button
                              key={s.id}
                              whileTap={{ scale: 0.96 }}
                              type="button"
                              onClick={() => setGlobeSkin(s.id)}
                              className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium transition-colors ${
                                active
                                  ? "border-zinc-600 bg-zinc-800 text-zinc-50"
                                  : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                              {s.label}
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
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
                            localStorage.removeItem(HISTORY_KEY);
                            pushLog("Cleared scan history");
                          }}
                          className="text-[11px] text-zinc-500 transition hover:text-rose-400"
                        >
                          Clear all
                        </button>
                      )}
                    </div>

                    {filteredScans !== null && (
                      <div className="mb-2 flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 font-mono text-[10px] text-sky-200">
                        <span className="truncate">Filter: {scanFilterLabel} ({filteredScans.length})</span>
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
                            <motion.button
                              key={row.id ?? idx}
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: idx * 0.04 }}
                              type="button"
                              onClick={() => {
                                setPredictions(row.predictions || []);
                                setPlaceName(row.place_name || `${row.top_lat}, ${row.top_lon}`);
                                setErrorKm(row.error_km ?? null);
                                setReasoning(row.reasoning || null);
                                setActiveTab("locate");
                              }}
                              className="flex w-full items-center justify-between rounded-lg border border-sky-500/25 bg-zinc-900/50 px-3 py-2 text-left transition-colors hover:border-sky-400/50 hover:bg-zinc-900"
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
                            </motion.button>
                          ))}
                        </div>
                      )
                    ) : history.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-center text-xs text-zinc-500">
                        No scans yet. Locate a photo to save it here.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {history.map((item, idx) => (
                          <motion.button
                            key={item.id}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.04 }}
                            whileHover={{ x: 2 }}
                            whileTap={{ scale: 0.985 }}
                            type="button"
                            onClick={() => {
                              setPredictions(item.predictions);
                              setPlaceName(item.label);
                              setErrorKm(item.errorKm ?? null);
                              setReasoning(item.reasoning || null);
                              setActiveTab("locate");
                            }}
                            className="flex w-full items-center justify-between rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-3 py-2 text-left transition-colors hover:border-zinc-700 hover:bg-zinc-900"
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
                          </motion.button>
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
                        className="text-[11px] text-zinc-500 transition hover:text-zinc-200"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                      {logs.length === 0 ? (
                        <span className="text-zinc-500">No events logged.</span>
                      ) : (
                        logs.map((line, i) => (
                          <motion.div
                            key={`${i}-${line}`}
                            initial={{ opacity: 0, x: -4 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.18 }}
                            className="break-words"
                          >
                            {line}
                          </motion.div>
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

                    <div className="space-y-1.5 border-t border-zinc-800 pt-3 text-[11px] text-zinc-500">
                      <div className="font-medium text-zinc-300">Optional OCR</div>
                      <p>
                        Run <code className="rounded bg-zinc-900 px-1 py-0.5 text-zinc-300">pip install easyocr</code> locally to automatically read street signs and plates inside uploaded photos.
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Minimal Top Floating Status Bar */}
      <motion.div
        animate={{ left: drawerOpen ? 404 : 64 }}
        transition={{ type: "spring", stiffness: 320, damping: 32 }}
        className="pointer-events-none fixed top-3 right-3 z-[1000] flex items-center gap-2"
      >
        <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/90 px-3 py-1.5 text-xs shadow-lg">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="font-semibold text-zinc-100">GeoDetector</span>
          {device && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 ring-1 ring-zinc-800">
              {gpuName ? `${device} · ${gpuName}` : device}
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.94 }}
            type="button"
            onClick={() => setSearchOpen(true)}
            className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/90 px-2.5 py-1.5 text-[11px] text-zinc-300 shadow-lg transition hover:border-zinc-600 hover:text-white"
            title="Search any city, landmark, or coordinate (Ctrl+K)"
          >
            <Search className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">Search</span>
            <span className="hidden rounded bg-zinc-900 px-1 font-mono text-[9px] text-zinc-500 md:inline">
              Ctrl+K
            </span>
          </motion.button>

          <div className="pointer-events-auto hidden items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5 shadow-lg sm:flex">
            {[
              { id: "day", label: "Day", icon: Sun },
              { id: "night", label: "Night", icon: Moon },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <motion.button
                  key={s.id}
                  whileTap={{ scale: 0.94 }}
                  type="button"
                  onClick={() => setGlobeSkin(s.id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    globeSkin === s.id
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {s.label}
                </motion.button>
              );
            })}
          </div>

          <motion.button
            whileTap={{ scale: 0.94 }}
            type="button"
            onClick={() => setShowRightDeck((v) => !v)}
            className={`pointer-events-auto flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium shadow-lg transition ${
              showRightDeck
                ? "border-sky-500/40 bg-zinc-950/95 text-sky-300"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:text-zinc-100"
            }`}
            title="Toggle right-side OSINT layer boxes"
          >
            <Layers className="h-3.5 w-3.5" />
            Layers
            {activeLayerCount > 0 && (
              <span className="rounded bg-sky-500/20 px-1 font-mono text-[9px] text-sky-300">
                {activeLayerCount}
              </span>
            )}
          </motion.button>

          <div className="pointer-events-auto shrink-0 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/95 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 shadow-lg">
            {clock}
          </div>
        </div>
      </motion.div>

      {/* Subtle bottom-left interaction hint (only on wide screens so it never crowds the zoom dock) */}
      <motion.div
        animate={{ left: drawerOpen ? 408 : 68 }}
        transition={{ type: "spring", stiffness: 320, damping: 32 }}
        className="pointer-events-none fixed bottom-4 z-[1000] hidden whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-950/90 px-2.5 py-1 font-mono text-[10px] text-zinc-500 2xl:block"
      >
        Click globe to drop actual pin · Ctrl+V to paste image
      </motion.div>
    </div>
  );
}
