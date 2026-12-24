import React, { useCallback, useEffect, useState } from "react";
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
  Play,
  Compass,
  Landmark,
} from "lucide-react";
import MapView from "./components/MapView.jsx";
import IntroSplash from "./components/IntroSplash.jsx";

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

const HISTORY_KEY = "geo_detector_history_v1";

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
  });
  const [layerData, setLayerData] = useState({
    earthquakes: [],
    satellites: [],
  });
  const [layerLoading, setLayerLoading] = useState({});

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

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((data) => {
        const dev = (data.device || "cpu").toUpperCase();
        setDevice(dev);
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
        pushLog("Warning: backend API unreachable");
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
      setActual({ lat, lon, source: "map-click" });
      if (predictions.length > 0) {
        const km = haversineKm(predictions[0].lat, predictions[0].lon, lat, lon);
        setErrorKm(Number(km.toFixed(2)));
        pushLog(`Distance error updated: ${km.toFixed(2)} km`);
      } else {
        pushLog(`Actual pin set: ${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      }
    },
    [predictions, pushLog]
  );

  const handlePredict = async () => {
    if (!file && !imageUrl.trim()) {
      setErrorMsg("Upload a photo, paste with Ctrl+V, or enter an image URL.");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setSelectedRank(null);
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
      const res = await fetch("/api/predict", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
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

  const handleToggleLayer = async (layerId) => {
    const nextState = !activeLayers[layerId];
    setActiveLayers((prev) => ({ ...prev, [layerId]: nextState }));
    if (!nextState) {
      pushLog(`Layer disabled: ${layerId}`);
      return;
    }
    setLayerLoading((prev) => ({ ...prev, [layerId]: true }));
    try {
      const res = await fetch(`/api/layers/${layerId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setLayerData((prev) => ({ ...prev, [layerId]: data.items || [] }));
      pushLog(`Layer loaded: ${layerId} (${data.count || 0})`);
    } catch {
      pushLog(`Warning: failed to load ${layerId}`);
    } finally {
      setLayerLoading((prev) => ({ ...prev, [layerId]: false }));
    }
  };

  const selectTab = (id) => {
    if (drawerOpen && activeTab === id) {
      setDrawerOpen(false);
    } else {
      setActiveTab(id);
      setDrawerOpen(true);
    }
  };

  const activeLayerCount = Object.values(activeLayers).filter(Boolean).length;
  const topConf = predictions[0]
    ? `${(predictions[0].probability * 100).toFixed(1)}%`
    : "—";

  const railTabs = [
    { id: "locate", icon: Crosshair, label: "Locate" },
    {
      id: "layers",
      icon: Layers,
      label: "Layers",
      badge: activeLayerCount > 0 ? activeLayerCount : null,
    },
    {
      id: "history",
      icon: History,
      label: "History",
      badge: history.length > 0 ? history.length : null,
    },
    { id: "log", icon: Terminal, label: "Activity Log" },
  ];

  const tabTitles = {
    locate: "Locate Photo",
    layers: "OSINT Layers",
    history: "Scan History",
    log: "Activity Log",
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {showIntro && <IntroSplash onFinish={() => setShowIntro(false)} />}

      {/* Full-viewport 3D Globe */}
      <MapView
        predictions={predictions}
        actual={actual}
        onMapClick={handleMapClick}
        selectedRank={selectedRank}
        globeSkin={globeSkin}
        loading={loading}
        earthquakes={activeLayers.earthquakes ? layerData.earthquakes : []}
        satellites={activeLayers.satellites ? layerData.satellites : []}
      />

      {/* Left Slim Icon Rail */}
      <nav
        aria-label="Workspace navigation"
        className="fixed left-0 top-0 bottom-0 z-[1020] flex w-[52px] flex-col items-center justify-between border-r border-zinc-800 bg-zinc-950/95 py-3"
      >
        <div className="flex flex-col items-center gap-2">
          {/* Brand emblem */}
          <div
            className="mb-2 flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-sky-400"
            title="GeoDetector"
          >
            <Compass className="h-4 w-4" />
          </div>

          {railTabs.map((t) => {
            const Icon = t.icon;
            const isActive = drawerOpen && activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                title={t.label}
                className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition ${
                  isActive
                    ? "bg-zinc-800 text-zinc-50 ring-1 ring-zinc-700"
                    : "text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.badge !== null && t.badge !== undefined && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-semibold text-zinc-950">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setShowIntro(true)}
            title="Replay intro"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-900 hover:text-emerald-400"
          >
            <Play className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            title={drawerOpen ? "Collapse drawer" : "Expand drawer"}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
          >
            {drawerOpen ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </nav>

      {/* Collapsible Side Drawer */}
      {drawerOpen && (
        <aside className="fixed left-[52px] top-0 bottom-0 z-[1010] flex w-[340px] max-w-[calc(100vw-52px)] flex-col border-r border-zinc-800 bg-zinc-950/95">
          {/* Drawer Header */}
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800 px-4">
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
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded p-1 text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200"
              title="Close drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Drawer Content */}
          <div className="slim-scroll flex-1 space-y-4 overflow-y-auto p-4">
            {activeTab === "locate" && (
              <>
                {/* Upload zone */}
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
                    <div className="relative w-full">
                      <img
                        src={previewUrl}
                        alt="Target preview"
                        className="h-40 w-full object-cover"
                      />
                      <button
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
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
                      <Upload className="h-5 w-5 text-zinc-400 transition group-hover:text-zinc-200" />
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
                <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 focus-within:border-zinc-600">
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

                {/* Primary CTA */}
                <button
                  type="button"
                  onClick={handlePredict}
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analyzing image...
                    </>
                  ) : (
                    <>
                      <Crosshair className="h-3.5 w-3.5" />
                      Locate Photo
                    </>
                  )}
                </button>

                {/* Minimal KPI strip */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "Top Conf", value: topConf },
                    {
                      label: "Error (km)",
                      value: errorKm !== null ? errorKm : "—",
                    },
                    { label: "Device", value: device || "—" },
                  ].map((k) => (
                    <div
                      key={k.label}
                      className="rounded-lg border border-zinc-800/90 bg-zinc-900/50 px-2.5 py-2"
                    >
                      <div className="text-[10px] text-zinc-500">{k.label}</div>
                      <div className="mt-0.5 truncate font-mono text-xs font-semibold text-zinc-100">
                        {k.value}
                      </div>
                    </div>
                  ))}
                </div>

                {errorMsg && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {errorMsg}
                  </div>
                )}

                {/* Detected location */}
                {placeName && (
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      Estimated Location
                    </div>
                    <div className="mt-1 text-sm font-medium text-emerald-300">
                      {placeName}
                    </div>
                  </div>
                )}

                {/* Distance error card */}
                {errorKm !== null && (
                  <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2.5">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Distance Error
                      </div>
                      <div className="font-mono text-lg font-semibold text-zinc-100">
                        {errorKm.toLocaleString()}{" "}
                        <span className="text-xs font-normal text-zinc-400">
                          km
                        </span>
                      </div>
                    </div>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      {getTier(errorKm)}
                    </span>
                  </div>
                )}

                {/* Ranked results */}
                {predictions.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                        <MapPin className="h-3.5 w-3.5 text-sky-400" />
                        Predictions
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => exportReport("json")}
                          className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100"
                        >
                          <Download className="h-2.5 w-2.5" />
                          JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => exportReport("csv")}
                          className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100"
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
                            key={p.rank}
                            onClick={() => setSelectedRank(p.rank)}
                            className={`cursor-pointer rounded-lg border p-2.5 transition ${
                              isTop
                                ? "border-sky-500/40 bg-sky-500/5"
                                : "border-zinc-800/90 bg-zinc-900/50 hover:border-zinc-700"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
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
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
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
                                </button>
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
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${Math.max(4, Math.min(100, pct))}%`,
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
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Nearby Landmarks */}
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
                          <span className="truncate text-zinc-200">
                            {lm.name}
                          </span>
                          <span className="shrink-0 font-mono text-[9px] uppercase text-zinc-500">
                            {lm.kind}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* EXIF Metadata */}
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
              </>
            )}

            {activeTab === "layers" && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-zinc-400">
                    Live Data Feeds
                  </div>
                  {[
                    {
                      id: "earthquakes",
                      label: "USGS Earthquakes (M4.5+)",
                      desc: "Past 24h seismic events",
                      icon: Activity,
                      count: layerData.earthquakes.length,
                      accent: "text-amber-400",
                    },
                    {
                      id: "satellites",
                      label: "ISS Live Position",
                      desc: "Real-time orbital telemetry",
                      icon: Satellite,
                      count: layerData.satellites.length,
                      accent: "text-sky-400",
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = Boolean(activeLayers[item.id]);
                    const isBusy = Boolean(layerLoading[item.id]);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleToggleLayer(item.id)}
                        className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition ${
                          active
                            ? "border-sky-500/40 bg-sky-500/10"
                            : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className={`h-4 w-4 shrink-0 ${item.accent}`} />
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
                      </button>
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
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setGlobeSkin(s.id)}
                          className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium transition ${
                            active
                              ? "border-zinc-600 bg-zinc-800 text-zinc-50"
                              : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "history" && (
              <div className="space-y-3">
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

                {history.length === 0 ? (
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
              </div>
            )}

            {activeTab === "log" && (
              <div className="space-y-2">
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
                      <div key={i} className="break-words">
                        {line}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Minimal Top Floating Status Bar */}
      <div
        className={`pointer-events-none fixed top-3 right-3 z-[1000] flex items-center gap-2 transition-all ${
          drawerOpen ? "left-[404px]" : "left-[64px]"
        }`}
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
          <div className="pointer-events-auto hidden items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5 shadow-lg sm:flex">
            {[
              { id: "day", label: "Day", icon: Sun },
              { id: "night", label: "Night", icon: Moon },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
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
                </button>
              );
            })}
          </div>

          <div className="pointer-events-auto rounded-lg border border-zinc-800 bg-zinc-950/90 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 shadow-lg">
            {clock}
          </div>
        </div>
      </div>

      {/* Subtle bottom-left interaction hint */}
      <div
        className={`pointer-events-none fixed bottom-4 z-[1000] hidden rounded-md border border-zinc-800 bg-zinc-950/85 px-2.5 py-1 font-mono text-[10px] text-zinc-500 transition-all md:block ${
          drawerOpen ? "left-[408px]" : "left-[68px]"
        }`}
      >
        Click globe to drop actual pin · Ctrl+V to paste image
      </div>
    </div>
  );
}
