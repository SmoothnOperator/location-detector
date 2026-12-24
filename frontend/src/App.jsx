import React, { useCallback, useEffect, useState } from "react";
import {
  MapPin,
  Upload,
  Crosshair,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  Globe,
  Compass,
  X,
  Terminal,
  Shield,
  Link2,
  Download,
  History,
  Camera,
} from "lucide-react";
import MapView from "./components/MapView.jsx";
import LayerPanel from "./components/LayerPanel.jsx";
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
  if (km <= 1) return "STREET-LEVEL LOCK";
  if (km <= 25) return "CITY-LEVEL LOCK";
  if (km <= 100) return "DISTRICT LOCK";
  if (km <= 300) return "STATE LOCK";
  return "REGIONAL ESTIMATE";
}

function formatZuluTime(date) {
  return date.toISOString().slice(11, 19) + " UTC [ZULU]";
}

const HISTORY_KEY = "geo_detector_history_v1";

export default function App() {
  const [showIntro, setShowIntro] = useState(true);
  const [theme, setTheme] = useState("default");
  const [globeSkin, setGlobeSkin] = useState("day");
  const [clock, setClock] = useState(() => formatZuluTime(new Date()));
  const [file, setFile] = useState(null);
  const [imageUrl, setImageUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState(null);
  const [region, setRegion] = useState("world");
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
  const [exifInfo, setExifInfo] = useState(null);
  const [exifGps, setExifGps] = useState(null);
  const [actual, setActual] = useState(null);
  const [errorKm, setErrorKm] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [device, setDevice] = useState("");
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
    "> [SYS_INIT] GEO-LOCATOR COMMAND HUD v1.0 READY",
    "> [SECTOR] GLOBAL COORDINATE GRID ACTIVE [WORLD]",
  ]);

  const pushLog = useCallback((line) => {
    setLogs((prev) => [...prev.slice(-4), line]);
  }, []);

  useEffect(() => {
    const id = setInterval(() => setClock(formatZuluTime(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((data) => {
        const dev = (data.device || "cpu").toUpperCase();
        setDevice(dev);
        pushLog(`> [HW_LINK] INFERENCE ENGINE ONLINE [${dev}]`);
      })
      .catch(() => {
        pushLog("> [WARN] API OFFLINE — CHECK PYTHON SERVER.PY");
      });
  }, [pushLog]);

  const onFileSelected = useCallback(
    (selected) => {
      if (!selected) return;
      setFile(selected);
      setImageUrl("");
      setPreviewUrl(URL.createObjectURL(selected));
      setErrorMsg("");
      pushLog(`> [TARGET] LOADED IMAGE: ${selected.name || "clipboard.png"}`);
    },
    [pushLog]
  );

  // Paste screenshot from clipboard (Ctrl+V)
  useEffect(() => {
    const handlePaste = (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            onFileSelected(blob);
            pushLog("> [CLIPBOARD] SCREENSHOT CAPTURED");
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
      const nextActual = { lat, lon, source: "map-click" };
      setActual(nextActual);
      if (predictions.length > 0) {
        const km = haversineKm(predictions[0].lat, predictions[0].lon, lat, lon);
        setErrorKm(Number(km.toFixed(2)));
        pushLog(`> [VERIFY] DELTA = ${km.toFixed(2)} KM FROM ACTUAL PIN`);
      } else {
        pushLog(`> [REF_PIN] SET AT ${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      }
    },
    [predictions, pushLog]
  );

  const handlePredict = async () => {
    if (!file && !imageUrl.trim()) {
      setErrorMsg("UPLOAD A PHOTO, PASTE (CTRL+V), OR ENTER AN IMAGE URL.");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setSelectedRank(null);
    pushLog(`> [SCAN] RUNNING GEOCLIP [${region.toUpperCase()}] TOP-${topK}...`);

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
      if (typeof data.error_km === "number") {
        setErrorKm(data.error_km);
      } else {
        setErrorKm(null);
      }

      if (preds[0]) {
        const top = preds[0];
        pushLog(
          `> [LOCK_OK] #1 ${top.lat.toFixed(4)}, ${top.lon.toFixed(4)} (${(
            top.probability * 100
          ).toFixed(1)}%)`
        );
        const entry = {
          id: Date.now(),
          label:
            data.place_name ||
            `${top.lat.toFixed(3)}, ${top.lon.toFixed(3)}`,
          region: data.region || region,
          predictions: preds,
          errorKm: typeof data.error_km === "number" ? data.error_km : null,
          ts: new Date().toLocaleTimeString(),
        };
        const nextHistory = [entry, ...history].slice(0, 8);
        setHistory(nextHistory);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
      }
    } catch (err) {
      setErrorMsg(err.message || "BACKEND CONNECTION FAILED.");
      pushLog(`> [ERR] ${err.message || "REQUEST FAILED"}`);
    } finally {
      setLoading(false);
    }
  };

  const copyCoords = (p) => {
    navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`);
    setCopiedRank(p.rank);
    pushLog(`> [CLIP] COPIED #${p.rank} COORDINATES`);
    setTimeout(() => setCopiedRank(null), 1500);
  };

  const exportReport = (format) => {
    if (predictions.length === 0) return;
    let blob;
    let filename;
    if (format === "json") {
      const payload = {
        region,
        place_name: placeName || null,
        error_km: errorKm,
        exif_info: exifInfo,
        exif_gps: exifGps,
        predictions,
      };
      blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      filename = "geo_detector_report.json";
    } else {
      const rows = [
        "rank,lat,lon,probability,google_maps_url",
        ...predictions.map(
          (p) =>
            `${p.rank},${p.lat},${p.lon},${p.probability},${p.google_maps_url}`
        ),
      ];
      blob = new Blob([rows.join("\n")], { type: "text/csv" });
      filename = "geo_detector_report.csv";
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    pushLog(`> [EXPORT] SAVED ${filename.toUpperCase()}`);
  };

  const handleToggleLayer = async (layerId) => {
    const nextState = !activeLayers[layerId];
    setActiveLayers((prev) => ({ ...prev, [layerId]: nextState }));
    if (!nextState) {
      pushLog(`> [LAYER] ${layerId.toUpperCase()} DISABLED`);
      return;
    }
    try {
      const res = await fetch(`/api/layers/${layerId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setLayerData((prev) => ({ ...prev, [layerId]: data.items || [] }));
      pushLog(`> [LAYER] ${layerId.toUpperCase()} LOADED (${data.count || 0})`);
    } catch {
      pushLog(`> [WARN] FAILED TO LOAD ${layerId.toUpperCase()}`);
    }
  };

  const topConf = predictions[0]
    ? `${(predictions[0].probability * 100).toFixed(1)}%`
    : "--";

  return (
    <div
      data-theme={theme === "default" ? undefined : theme}
      className="relative h-screen w-screen overflow-hidden bg-[#070b12] text-slate-100"
    >
      {/* Cyber Intro Splash Logo */}
      {showIntro && <IntroSplash onFinish={() => setShowIntro(false)} />}

      {/* Subtle CRT scanline overlay */}
      <div className="scanline-overlay" />

      {/* Full-viewport interactive 3D globe */}
      <MapView
        region={region}
        predictions={predictions}
        actual={actual}
        onMapClick={handleMapClick}
        selectedRank={selectedRank}
        globeSkin={globeSkin}
        theme={theme}
        loading={loading}
        earthquakes={activeLayers.earthquakes ? layerData.earthquakes : []}
        satellites={activeLayers.satellites ? layerData.satellites : []}
      />

      {/* OSIRIS-style collapsible right-side layer panel */}
      <LayerPanel
        activeLayers={activeLayers}
        onToggleLayer={handleToggleLayer}
        layerCounts={{
          earthquakes: layerData.earthquakes.length,
          satellites: layerData.satellites.length,
        }}
        globeSkin={globeSkin}
        onChangeGlobeSkin={setGlobeSkin}
      />

      {/* Top Cyber Defense Command Banner */}
      <header className="cyber-banner fixed top-0 left-0 right-0 z-[1010] flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11px]">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 rounded border border-[#ff2a5f]/60 bg-[#ff2a5f]/15 px-2 py-0.5 font-bold tracking-wider text-[#ff5c85]">
            <span className="status-dot-live" />
            GEO-INT // ACTIVE
          </span>
          <span className="cyber-accent hidden font-bold tracking-wider sm:inline">
            LOCATION DETECTOR COMMAND GRID
          </span>
          <span className="hidden text-slate-600 md:inline">|</span>
          <span className="hidden text-[#00ff88] md:inline">
            ● {region.toUpperCase()} SECTOR LOCK
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-slate-400 lg:inline">
            STATION: <strong className="text-slate-200">GEO-IND-01</strong>
          </span>
          <span className="hidden text-slate-400 sm:inline">
            CLOCK: <strong className="text-slate-200">{clock}</strong>
          </span>
          {device && (
            <span className="rounded border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[10px]">
              DEV: <strong className="text-[#00ff88]">{device}</strong>
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowIntro(true)}
            className="rounded border border-[#00ff88]/50 px-2 py-0.5 text-[9px] font-bold tracking-wider text-[#00ff88] transition hover:bg-[#00ff88]/15"
            title="Replay Intro Logo"
          >
            INTRO
          </button>
          <div className="flex items-center gap-1">
            <span className="mr-1 hidden text-[9px] uppercase text-slate-500 sm:inline">
              GLOBE:
            </span>
            {["day", "night"].map((skin) => (
              <button
                key={skin}
                type="button"
                onClick={() => setGlobeSkin(skin)}
                className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase transition ${
                  globeSkin === skin
                    ? "cyber-accent-bg"
                    : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                }`}
              >
                {skin}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <span className="mr-1 hidden text-[9px] uppercase text-slate-500 sm:inline">
              PALETTE:
            </span>
            {[
              { id: "default", label: "CYAN" },
              { id: "amber", label: "AMBER" },
              { id: "matrix", label: "MATRIX" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTheme(opt.id)}
                className={`rounded border px-1.5 py-0.5 text-[9px] font-bold transition ${
                  theme === opt.id
                    ? "cyber-accent-bg"
                    : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Bottom hint pill */}
      <div className="pointer-events-none fixed bottom-4 left-[390px] z-[1000] hidden rounded border border-slate-700/70 bg-[#070b12]/85 px-3 py-1 font-mono text-[10px] text-slate-300 md:block">
        [TIP] CLICK GLOBE TO SET ACTUAL PIN • CTRL+V TO PASTE SCREENSHOT
      </div>

      {/* Left Cyber HUD Control Panel */}
      <aside className="cyber-panel glass-scroll fixed left-4 top-12 bottom-4 z-[1000] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto rounded-xl p-4">
        {/* Title Block */}
        <div className="flex items-center gap-3 border-b border-slate-800/80 pb-2.5">
          <div className="cyber-accent-bg flex h-9 w-9 items-center justify-center rounded-lg">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-mono text-sm font-bold tracking-wider text-white">
              GEO-DETECTOR HUD
            </h1>
            <p className="font-mono text-[10px] text-slate-400">
              GLOBAL VISUAL GEOLOCATION
            </p>
          </div>
        </div>

        {/* Upload Zone */}
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
          className="cyber-border group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed bg-[#050912]/70 transition hover:bg-[#081022]"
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
                alt="Target Preview"
                className="h-36 w-full object-cover"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setFile(null);
                  setPreviewUrl(null);
                  setPredictions([]);
                  setPlaceName("");
                  setExifInfo(null);
                  setExifGps(null);
                  setActual(null);
                  setErrorKm(null);
                }}
                className="absolute right-2 top-2 rounded border border-slate-700 bg-[#050912]/90 p-1 text-slate-300 hover:border-[#ff2a5f] hover:text-[#ff2a5f]"
                title="Clear target"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 px-4 py-5 text-center">
              <Upload className="cyber-accent h-5 w-5 opacity-80 transition group-hover:scale-110" />
              <div className="font-mono text-xs font-semibold text-slate-200">
                DROP TARGET PHOTO
              </div>
              <div className="font-mono text-[9px] text-slate-500">
                CLICK, DROP, OR PASTE [CTRL+V]
              </div>
            </div>
          )}
        </label>

        {/* Image URL Input */}
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#050912]/80 px-2.5 py-1.5 font-mono">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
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
            placeholder="Or paste image URL..."
            className="w-full bg-transparent text-[11px] text-slate-200 placeholder-slate-600 outline-none"
          />
        </div>

        {/* Top-K Slider */}
        <div className="space-y-1 font-mono">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">TOP-K CANDIDATES</span>
            <span className="cyber-accent font-bold">{topK}</span>
          </div>
          <input
            type="range"
            min="1"
            max="10"
            value={topK}
            onChange={(e) => setTopK(Number(e.target.value))}
            className="w-full accent-[#00f0ff]"
          />
        </div>

        {/* Primary Action */}
        <button
          type="button"
          onClick={handlePredict}
          disabled={loading}
          className="cyber-btn-primary flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-extrabold tracking-widest transition disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              SCANNING TARGET...
            </>
          ) : (
            <>
              <Crosshair className="h-4 w-4" />
              LOCATE TARGET
            </>
          )}
        </button>

        {/* HUD KPI Strip */}
        <div className="grid grid-cols-4 gap-1.5 font-mono">
          {[
            { label: "SCANS", value: history.length },
            { label: "CONF", value: topConf },
            {
              label: "ERR KM",
              value: errorKm !== null ? errorKm : "--",
            },
            { label: "DEV", value: device || "--" },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded border border-slate-800 bg-[#050912]/80 px-1.5 py-1.5 text-center"
            >
              <div className="text-[8px] text-slate-500">{k.label}</div>
              <div className="cyber-accent truncate text-[11px] font-bold">
                {k.value}
              </div>
            </div>
          ))}
        </div>

        {errorMsg && (
          <div className="rounded border border-[#ff2a5f]/60 bg-[#ff2a5f]/10 px-3 py-2 font-mono text-[11px] text-[#ff7a99]">
            [ERROR] {errorMsg}
          </div>
        )}

        {/* Reverse-Geocoded Place Name */}
        {placeName && (
          <div className="rounded-lg border border-slate-700/70 bg-[#050912]/80 px-3 py-2 font-mono">
            <div className="text-[9px] uppercase tracking-wider text-slate-500">
              DETECTED LOCATION
            </div>
            <div className="mt-0.5 text-xs font-bold text-[#00ff88]">
              {placeName}
            </div>
          </div>
        )}

        {/* Nearby Landmarks (OSM Overpass) */}
        {landmarks.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-[#050912]/70 p-2.5 font-mono text-[10px]">
            <div className="mb-1 text-[9px] uppercase tracking-wider text-slate-500">
              NEARBY LANDMARKS (OSM 10KM)
            </div>
            <div className="space-y-0.5 text-slate-300">
              {landmarks.map((lm, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="truncate">{lm.name}</span>
                  <span className="shrink-0 text-[8px] uppercase text-slate-500">
                    {lm.kind}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* EXIF Metadata Inspector */}
        {exifInfo && (
          <div className="rounded-lg border border-slate-800 bg-[#050912]/70 p-2.5 font-mono text-[10px]">
            <div className="mb-1 flex items-center gap-1.5 text-[9px] uppercase tracking-wider text-slate-500">
              <Camera className="h-3 w-3" />
              EXIF METADATA
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-slate-300">
              <span>RES: {exifInfo.resolution || "N/A"}</span>
              <span>GPS: {exifGps ? "FOUND" : "NONE"}</span>
              {exifInfo.camera && (
                <span className="col-span-2 truncate">
                  CAM: {exifInfo.camera}
                </span>
              )}
              {exifInfo.datetime && (
                <span className="col-span-2 truncate">
                  TIME: {exifInfo.datetime}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Error Delta Banner */}
        {errorKm !== null && (
          <div className="rounded-lg border border-[#00ff88]/50 bg-[#00ff88]/10 p-3 font-mono">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#00ff88]">TOP-1 DISTANCE ERROR</span>
              <span className="rounded border border-[#00ff88]/50 px-1.5 py-0.5 text-[9px] font-bold text-[#00ff88]">
                {getTier(errorKm)}
              </span>
            </div>
            <div className="mt-1 text-xl font-bold text-white">
              {errorKm.toLocaleString()}{" "}
              <span className="text-xs font-normal text-slate-300">KM</span>
            </div>
          </div>
        )}

        {/* Ranked Predictions + Export */}
        {predictions.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between font-mono text-[10px] font-bold tracking-wider text-slate-400">
              <span className="flex items-center gap-1.5">
                <MapPin className="cyber-accent h-3.5 w-3.5" />
                COORDINATE LOCKS
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => exportReport("json")}
                  className="flex items-center gap-0.5 rounded border border-slate-700 px-1.5 py-0.5 text-[9px] hover:border-slate-500 hover:text-white"
                  title="Export JSON"
                >
                  <Download className="h-2.5 w-2.5" /> JSON
                </button>
                <button
                  type="button"
                  onClick={() => exportReport("csv")}
                  className="flex items-center gap-0.5 rounded border border-slate-700 px-1.5 py-0.5 text-[9px] hover:border-slate-500 hover:text-white"
                  title="Export CSV"
                >
                  <Download className="h-2.5 w-2.5" /> CSV
                </button>
              </span>
            </div>
            {predictions.map((p) => {
              const pct = p.probability * 100;
              return (
                <div
                  key={p.rank}
                  onClick={() => setSelectedRank(p.rank)}
                  className={`cursor-pointer rounded-lg border p-2.5 transition ${
                    p.rank === 1
                      ? "cyber-accent-bg"
                      : "border-slate-800 bg-[#050912]/70 hover:border-slate-600"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded font-mono text-[10px] font-bold ${
                          p.rank === 1
                            ? "bg-white text-[#041018]"
                            : "bg-slate-800 text-slate-200"
                        }`}
                      >
                        #{p.rank}
                      </span>
                      <span className="font-mono text-xs text-slate-100">
                        {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyCoords(p);
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                        title="Copy coordinates"
                      >
                        {copiedRank === p.rank ? (
                          <Check className="h-3.5 w-3.5 text-[#00ff88]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <a
                        href={p.google_maps_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                        title="Open in Google Maps"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-slate-800/90">
                    <div
                      className="h-full rounded transition-all"
                      style={{
                        width: `${Math.max(4, Math.min(100, pct))}%`,
                        background:
                          p.rank === 1 ? "var(--accent)" : "var(--green)",
                      }}
                    />
                  </div>
                  <div className="mt-1 text-right font-mono text-[10px] text-slate-300">
                    CONF: {pct.toFixed(2)}%
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Recent Scan History */}
        {history.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-[#050912]/70 p-2.5 font-mono text-[10px]">
            <div className="mb-1.5 flex items-center justify-between text-[9px] uppercase tracking-wider text-slate-500">
              <span className="flex items-center gap-1.5">
                <History className="h-3 w-3" />
                RECENT SCANS
              </span>
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  localStorage.removeItem(HISTORY_KEY);
                }}
                className="text-slate-500 hover:text-[#ff5c85]"
              >
                CLEAR
              </button>
            </div>
            <div className="space-y-1">
              {history.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPredictions(item.predictions);
                    setPlaceName(item.label);
                    setRegion(item.region || "india");
                    setErrorKm(item.errorKm ?? null);
                  }}
                  className="flex w-full items-center justify-between rounded border border-slate-800/80 px-2 py-1 text-left text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <span className="truncate">{item.label}</span>
                  <span className="ml-2 shrink-0 text-[9px] text-slate-500">
                    {item.ts}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Live Telemetry Terminal Box */}
        <div className="mt-auto rounded-lg border border-slate-800 bg-[#04070d] p-2.5 font-mono text-[10px] text-[#00ff88]">
          <div className="mb-1 flex items-center gap-1.5 text-[9px] uppercase tracking-wider text-slate-500">
            <Terminal className="h-3 w-3" />
            TELEMETRY LOG
          </div>
          {logs.map((line, idx) => (
            <div key={idx} className="truncate leading-relaxed opacity-90">
              {line}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
