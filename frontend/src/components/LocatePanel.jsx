import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Camera,
  Check,
  CloudSun,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  Globe,
  Landmark,
  Link2,
  Loader2,
  MapPin,
  Radar,
  ScanText,
  Share2,
  Sparkles,
  Upload,
  Video,
  X,
} from "lucide-react";
import DecryptedText from "./reactbits/DecryptedText.jsx";
import CountUp from "./reactbits/CountUp.jsx";
import { BUILTIN_SAMPLES } from "../utils/exifReader.js";

const springSnappy = { type: "spring", stiffness: 360, damping: 30 };

function getTier(km) {
  if (km <= 1) return "Street";
  if (km <= 25) return "City";
  if (km <= 100) return "District";
  if (km <= 300) return "State";
  return "Regional";
}

function formatCompact(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

export default function LocatePanel({
  file,
  imageUrl,
  previewUrl,
  onFileSelected,
  onSelectSample,
  onUrlChange,
  onClearMedia,
  topK,
  onChangeTopK,
  onPredict,
  loading,
  errorMsg,
  predictions,
  selectedRank,
  onSelectRank,
  placeName,
  errorKm,
  device,
  gpuName,
  copiedRank,
  onCopyCoords,
  onExportReport,
  landmarks,
  pointIntel,
  countryIntel,
  countryIntelLoading,
  onClearCountryIntel,
  onInspectCountry,
  onFlyTo,
  onSetSelectedCctv,
  onCopyShareUrl,
  shareCopied,
  getNearestCctv,
  ocrText,
  ocrMatches,
  streetImagery,
  exifMeta,
  exifGps,
  correlatedEvents = [],
  hasTargetPin = false,
}) {
  const hasInput = Boolean(file || imageUrl.trim());
  const focusedRank = selectedRank || (predictions[0]?.rank ?? null);

  return (
    <div className="space-y-4">
      {/* Upload Dropzone */}
      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = e.dataTransfer.files?.[0];
          if (dropped && dropped.type.startsWith("image/")) {
            onFileSelected(dropped);
          }
        }}
        className="group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/15 bg-white/[0.03] transition hover:border-sky-400/50 hover:bg-white/[0.05]"
      >
        <input
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => onFileSelected(e.target.files?.[0])}
        />
        {previewUrl ? (
          <div className="relative h-40 w-full overflow-hidden">
            <img
              src={previewUrl}
              alt="Target preview"
              className="h-full w-full object-cover"
            />
            {loading && (
              <div className="pointer-events-none absolute inset-0 bg-[#070b13]/40">
                <div className="scan-laser-line" />
              </div>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onClearMedia();
              }}
              className="absolute right-2 top-2 rounded-md border border-white/15 bg-[#0b0f17]/90 p-1 text-slate-200 transition hover:border-rose-400/60 hover:text-rose-300"
              title="Remove image"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center">
            <Upload className="h-5 w-5 text-slate-300 transition group-hover:text-sky-400" />
            <div className="text-xs font-medium text-slate-100">
              Drop image or click to upload
            </div>
            <div className="font-mono text-[10px] text-slate-400">
              JPG · PNG · WEBP · Ctrl+V to paste
            </div>
          </div>
        )}
      </label>

      {/* URL Input */}
      <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 transition focus-within:border-sky-400/60">
        <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <input
          type="url"
          value={imageUrl}
          onChange={(e) => onUrlChange(e.target.value)}
          placeholder="Or paste an image URL"
          className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-400 outline-none"
        />
      </div>

      {/* Top-K Slider */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-300">Candidate predictions</span>
          <span className="font-mono text-xs font-semibold text-slate-100">{topK}</span>
        </div>
        <input
          type="range"
          min="1"
          max="10"
          value={topK}
          onChange={(e) => onChangeTopK(Number(e.target.value))}
          className="w-full accent-sky-400"
        />
      </div>

      {/* High-Contrast Primary Locate CTA */}
      <button
        type="button"
        onClick={onPredict}
        disabled={loading}
        className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
          hasInput
            ? "bg-sky-400 text-slate-950 shadow-lg shadow-sky-500/20 hover:bg-sky-300"
            : "border border-white/15 bg-white/[0.06] text-slate-200 hover:border-sky-400/50 hover:bg-white/10"
        } disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {loading ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Analyzing GeoCLIP embeddings...</span>
          </>
        ) : (
          <>
            <Crosshair className="h-3.5 w-3.5" />
            <span>Locate Photo</span>
          </>
        )}
      </button>

      {/* Loading Skeleton State */}
      {loading && (
        <div className="space-y-2 rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-3">
          <div className="flex items-center justify-between font-mono text-[10px] text-sky-300">
            <span>Scanning visual landmarks &amp; OCR</span>
            <span className="animate-pulse">LIVE</span>
          </div>
          <div className="space-y-1.5">
            <div className="h-3 w-4/5 animate-pulse rounded bg-white/10" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-white/10" />
            <div className="h-8 w-full animate-pulse rounded-lg bg-white/[0.07]" />
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2">
          <div className="text-[10px] text-slate-400">Top Conf</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-100">
            {predictions[0] ? (
              <CountUp to={predictions[0].probability * 100} decimals={1} suffix="%" />
            ) : (
              "—"
            )}
          </div>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2">
          <div className="text-[10px] text-slate-400">Error (km)</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-100">
            {errorKm !== null ? <CountUp to={errorKm} decimals={1} /> : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2">
          <div className="text-[10px] text-slate-400">Engine</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-100">
            {gpuName || device || "WEB"}
          </div>
        </div>
      </div>

      {/* Inline Error Message */}
      <AnimatePresence>
        {errorMsg && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {errorMsg}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Instant Image EXIF Inspector (Camera, Focal Length, Resolution, Date, GPS Flag) */}
      {exifMeta && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-slate-300">
            <span className="flex items-center gap-1.5">
              <Camera className="h-3.5 w-3.5 text-sky-400" />
              Photo EXIF Metadata
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                exifGps || exifMeta.has_gps
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-white/[0.07] text-slate-300"
              }`}
            >
              {exifGps || exifMeta.has_gps ? "GPS Tag" : "No GPS"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 font-mono text-[10px] text-slate-200">
            <div className="truncate">
              <span className="text-slate-400">RES </span>
              {exifMeta.resolution || "—"}
            </div>
            <div className="truncate">
              <span className="text-slate-400">FOCAL </span>
              {exifMeta.focal_length || "—"}
            </div>
            <div className="col-span-2 truncate">
              <span className="text-slate-400">CAM </span>
              {exifMeta.camera || "Stripped / Unknown"}
            </div>
            {(exifMeta.exposure || exifMeta.iso) && (
              <div className="col-span-2 truncate">
                <span className="text-slate-400">EXP </span>
                {exifMeta.exposure || "—"}
                {exifMeta.iso ? ` · ISO ${exifMeta.iso}` : ""}
              </div>
            )}
            <div className="col-span-2 truncate">
              <span className="text-slate-400">DATE </span>
              {exifMeta.datetime || "—"}
            </div>
          </div>
        </div>
      )}

      {/* Estimated Location & Distance Error */}
      {placeName && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5">
          <div className="text-[10px] font-medium uppercase tracking-wider text-slate-300">
            Estimated Location
          </div>
          <div className="mt-1 text-sm font-medium text-emerald-300">
            <DecryptedText text={placeName} speed={26} maxIterations={10} />
          </div>
        </div>
      )}

      {errorKm !== null && (
        <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Distance Error
            </div>
            <div className="font-mono text-lg font-semibold text-slate-100">
              <CountUp to={errorKm} decimals={2} />{" "}
              <span className="text-xs font-normal text-slate-400">km</span>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
            {getTier(errorKm)}
          </span>
        </div>
      )}

      {/* Ranked Candidate Predictions with Error Radius & Click-to-Fly */}
      {predictions.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <MapPin className="h-3.5 w-3.5 text-sky-400" />
              Ranked Candidates
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onExportReport("json")}
                className="flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300 transition hover:border-white/25 hover:text-white"
              >
                <Download className="h-2.5 w-2.5" />
                JSON
              </button>
              <button
                type="button"
                onClick={() => onExportReport("csv")}
                className="flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300 transition hover:border-white/25 hover:text-white"
              >
                <Download className="h-2.5 w-2.5" />
                CSV
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {predictions.map((p) => {
              const pct = p.probability * 100;
              const isSelected = p.rank === focusedRank;
              const radiusKm = p.error_radius_km || 45;
              return (
                <div
                  key={`${p.rank}-${p.lat}`}
                  onClick={() => {
                    onSelectRank(p.rank);
                    onFlyTo({ lat: p.lat, lng: p.lon, altitude: 0.36, ts: Date.now() });
                  }}
                  className={`cursor-pointer rounded-xl border p-2.5 transition ${
                    isSelected
                      ? "border-sky-400/50 bg-sky-500/10"
                      : "border-white/[0.08] bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold ${
                          isSelected
                            ? "bg-sky-400 text-slate-950"
                            : "bg-white/10 text-slate-200"
                        }`}
                      >
                        {p.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs text-slate-100">
                          {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
                        </div>
                        {p.place_name && (
                          <div className="truncate text-[10px] text-slate-300">
                            {p.place_name}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCopyCoords(p);
                        }}
                        className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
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
                        className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                        title="Open in Google Maps"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(4, Math.min(100, pct))}%`,
                          backgroundColor: p.rank === 1 ? "#38bdf8" : "#10b981",
                        }}
                      />
                    </div>
                    <span className="font-mono text-[10px] text-slate-300">
                      {pct.toFixed(1)}% · ±{radiusKm}km
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Nearby Active Events Correlation (around active pin or #1 prediction) */}
      {(hasTargetPin || predictions.length > 0) && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <Radar className="h-3.5 w-3.5 text-amber-400" />
              Nearby Active Events (450 km)
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {correlatedEvents.length}
            </span>
          </div>
          {correlatedEvents.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              Enable Earthquakes, Wildfires, METAR, Flights, or Hubs on the right panel to correlate nearby activity around the target pin.
            </p>
          ) : (
            <div className="space-y-1">
              {correlatedEvents.slice(0, 5).map((ev, i) => (
                <button
                  key={`${ev.layer}-${i}`}
                  type="button"
                  onClick={() =>
                    onFlyTo({ lat: ev.lat, lng: ev.lon, altitude: 0.28, ts: Date.now() })
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1 text-left transition hover:bg-white/[0.08]"
                >
                  <span className="truncate text-[11px] text-slate-200">
                    <span className="mr-1.5 font-mono text-[9px] uppercase text-sky-300">
                      {ev.badge}
                    </span>
                    {ev.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {ev.distance_km} km
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Nearby Landmarks */}
      {landmarks.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <Landmark className="h-3.5 w-3.5 text-slate-400" />
            Nearby Landmarks (10 km)
          </div>
          <div className="space-y-1">
            {landmarks.map((lm, i) => (
              <div key={i} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-slate-200">{lm.name}</span>
                <span className="shrink-0 font-mono text-[9px] uppercase text-slate-400">
                  {lm.kind}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Point Intelligence */}
      {pointIntel && (
        <div className="rounded-xl border border-sky-500/25 bg-white/[0.04] p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-sky-300">
            <span className="flex items-center gap-1.5">
              <CloudSun className="h-3.5 w-3.5" />
              Point Intelligence
            </span>
            <span className="font-mono text-[10px] text-slate-300">
              {pointIntel.capital?.approx_local_time} {pointIntel.capital?.approx_utc_offset}
            </span>
          </div>
          <div className="space-y-1 font-mono text-[11px] text-slate-200">
            {pointIntel.dms && (
              <div className="text-[10px] text-sky-300">
                {pointIntel.dms}
                {pointIntel.capital?.timezone ? ` · ${pointIntel.capital.timezone}` : ""}
              </div>
            )}
            {pointIntel.place_name && (
              <div className="truncate text-slate-100">{pointIntel.place_name}</div>
            )}
            {pointIntel.capital && (
              <div className="text-slate-300">
                Capital: {pointIntel.capital.nearest_capital}, {pointIntel.capital.country} (
                {pointIntel.capital.distance_km} km)
              </div>
            )}
            {pointIntel.weather && (
              <div className="grid grid-cols-4 gap-1 pt-1 text-[10px]">
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">TEMP </span>
                  {pointIntel.weather.temp_c}°C
                </div>
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">WIND </span>
                  {pointIntel.weather.wind_kmh}
                </div>
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">RAIN </span>
                  {pointIntel.weather.precip_mm}mm
                </div>
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">ELEV </span>
                  {pointIntel.weather.elevation_m != null
                    ? `${Math.round(pointIntel.weather.elevation_m)}m`
                    : "—"}
                </div>
              </div>
            )}
            {pointIntel.air_quality && (
              <div className="grid grid-cols-3 gap-1 pt-1 text-[10px]">
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">EU AQI </span>
                  {pointIntel.air_quality.european_aqi ?? "—"}
                </div>
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">US AQI </span>
                  {pointIntel.air_quality.us_aqi ?? "—"}
                </div>
                <div className="rounded bg-[#070b13]/70 px-1.5 py-1 text-center">
                  <span className="text-slate-400">PM2.5 </span>
                  {pointIntel.air_quality.pm2_5 ?? "—"}
                </div>
              </div>
            )}
            {pointIntel.street_imagery?.length > 0 && (
              <div className="pt-1.5">
                <div className="mb-1 text-[9px] uppercase tracking-wider text-slate-400">
                  Panoramax Street Photos
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {pointIntel.street_imagery.slice(0, 3).map((img, i) => (
                    <a
                      key={img.id || i}
                      href={img.hd_url || img.thumb_url}
                      target="_blank"
                      rel="noreferrer"
                      className="block overflow-hidden rounded border border-white/10 transition hover:border-sky-400/60"
                    >
                      <img src={img.thumb_url} alt="Street view" className="h-12 w-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5 pt-2">
              <a
                href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${pointIntel.lat},${pointIntel.lon}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1 rounded border border-white/10 bg-[#070b13]/75 py-1 text-[10px] text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300"
              >
                <ExternalLink className="h-3 w-3" />
                Street View
              </a>
              <a
                href={`https://earth.google.com/web/@${pointIntel.lat},${pointIntel.lon},1200a,4000d,35y,0h,0t,0r`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1 rounded border border-white/10 bg-[#070b13]/75 py-1 text-[10px] text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300"
              >
                <Globe className="h-3 w-3" />
                Google Earth
              </a>
              <button
                type="button"
                onClick={() => onSetSelectedCctv(getNearestCctv(pointIntel.lat, pointIntel.lon))}
                className="flex items-center justify-center gap-1 rounded border border-white/10 bg-[#070b13]/75 py-1 text-[10px] text-slate-200 transition hover:border-emerald-400/50 hover:text-emerald-300"
              >
                <Video className="h-3 w-3" />
                Nearby Cam
              </button>
              <button
                type="button"
                onClick={() => onCopyShareUrl(pointIntel.lat, pointIntel.lon)}
                className="flex items-center justify-center gap-1 rounded border border-white/10 bg-[#070b13]/75 py-1 text-[10px] text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300"
              >
                {shareCopied ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Share2 className="h-3 w-3" />
                )}
                {shareCopied ? "Copied!" : "Share Pin"}
              </button>
            </div>
            {pointIntel.capital?.country && (
              <button
                type="button"
                onClick={() => onInspectCountry(pointIntel.capital.country)}
                className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-violet-400/40 bg-violet-500/15 py-1.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25"
              >
                <Globe className="h-3 w-3" />
                Inspect {pointIntel.capital.country} Intel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Country Intel */}
      {(countryIntelLoading || countryIntel) && (
        <div className="rounded-xl border border-violet-500/35 bg-white/[0.04] p-3">
          {countryIntelLoading && !countryIntel ? (
            <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
              Loading country profile...
            </div>
          ) : (
            countryIntel && (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {countryIntel.flag_url ? (
                      <img
                        src={countryIntel.flag_url}
                        alt={countryIntel.name}
                        className="h-6 w-9 shrink-0 rounded border border-white/15 object-cover"
                      />
                    ) : (
                      <span className="text-xl">{countryIntel.flag_emoji}</span>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-100">
                        {countryIntel.name}
                      </div>
                      <div className="truncate font-mono text-[10px] text-slate-300">
                        {countryIntel.subregion || countryIntel.region} · {countryIntel.iso2}/{countryIntel.iso3}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClearCountryIntel}
                    className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                  <div className="rounded bg-[#070b13]/75 px-2 py-1">
                    <span className="text-slate-400">CAP </span>
                    <span className="text-slate-100">{countryIntel.capital || "—"}</span>
                  </div>
                  <div className="rounded bg-[#070b13]/75 px-2 py-1">
                    <span className="text-slate-400">POP </span>
                    <span className="text-slate-100">{formatCompact(countryIntel.population)}</span>
                  </div>
                  <div className="rounded bg-[#070b13]/75 px-2 py-1">
                    <span className="text-slate-400">GDP </span>
                    <span className="text-emerald-300">
                      {countryIntel.indicators?.gdp_usd
                        ? `$${formatCompact(countryIntel.indicators.gdp_usd)}`
                        : "—"}
                    </span>
                  </div>
                  <div className="rounded bg-[#070b13]/75 px-2 py-1">
                    <span className="text-slate-400">NET </span>
                    <span className="text-sky-300">
                      {countryIntel.indicators?.internet_pct != null
                        ? `${countryIntel.indicators.internet_pct}%`
                        : "—"}
                    </span>
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* OCR & Street Photos */}
      {(ocrText.length > 0 || ocrMatches.length > 0) && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <ScanText className="h-3.5 w-3.5 text-sky-400" />
            Detected Text &amp; Gazetteer Clues
          </div>
          {ocrText.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {ocrText.map((txt, i) => (
                <span
                  key={i}
                  className="rounded border border-white/10 bg-[#070b13] px-2 py-0.5 font-mono text-[10px] text-slate-200"
                >
                  {txt}
                </span>
              ))}
            </div>
          )}
          {ocrMatches.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-white/10 pt-2">
              {ocrMatches.map((m, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onFlyTo({ lat: m.lat, lng: m.lon, altitude: 0.35, ts: Date.now() })}
                  className="flex w-full items-center justify-between gap-2 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-left font-mono text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                >
                  <span className="truncate">{m.label}</span>
                  <span className="shrink-0 text-[9px] text-emerald-300">
                    {Math.round((m.confidence || 0) * 100)}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {streetImagery.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <Camera className="h-3.5 w-3.5 text-emerald-400" />
            Nearby Street View (Panoramax)
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {streetImagery.slice(0, 3).map((img, i) => (
              <a
                key={img.id || i}
                href={img.hd_url || img.thumb_url}
                target="_blank"
                rel="noreferrer"
                className="overflow-hidden rounded border border-white/10 hover:border-sky-400/60"
              >
                <img src={img.thumb_url} alt="Panoramax street view" className="h-14 w-full object-cover" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Instant Clickable Sample Photos for Immediate Testing */}
      <div className="space-y-2 border-t border-white/10 pt-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            Quick Sample Photos
          </span>
          <span className="font-mono text-[9px] text-slate-400">1-Click Test</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {BUILTIN_SAMPLES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectSample(s)}
              className="group overflow-hidden rounded-lg border border-white/10 bg-white/[0.03] text-left transition hover:border-sky-400/50 hover:bg-white/[0.06]"
              title={`Load ${s.title}`}
            >
              <div className="h-14 w-full overflow-hidden">
                <img
                  src={s.url}
                  alt={s.title}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
              </div>
              <div className="truncate px-1.5 py-1 text-[10px] font-medium text-slate-200">
                {s.title.split(",")[0]}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
