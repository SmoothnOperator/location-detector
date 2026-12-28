import React, { useState } from "react";
import {
  Plus,
  Minus,
  RotateCcw,
  Pause,
  Play,
  Ruler,
  Info,
  Globe,
  Map as MapIcon,
  X,
} from "lucide-react";

/**
 * Shared floating canvas HUD for both 3D Globe and 2D Flat Map:
 * - Separated Navigation cluster (Zoom +, Zoom -, 2D/3D mode, Ruler, Reset)
 * - Separated Playback / Legend cluster (Auto-rotate Play/Pause, Active Legend & Attribution popover)
 * - Bottom-right live cursor telemetry readout (DMS | Lat, Lon | Alt/Zoom)
 */
export default function CanvasControlsHud({
  viewMode = "3d",
  onToggleViewMode,
  onZoomIn,
  onZoomOut,
  onResetView,
  autoRotate = false,
  onToggleAutoRotate = null,
  rulerMode = false,
  onToggleRuler = null,
  dockLeftOffset = 0,
  dockRightOffset = 0,
  activeLegendItems = [],
  telemetryRef = null,
  telemetryDmsRef = null,
  telemetryDecRef = null,
  telemetryAltRef = null,
  telemetryStatic = null,
}) {
  const [legendOpen, setLegendOpen] = useState(false);

  return (
    <>
      {/* Bottom-Right Live Cursor Telemetry Readout */}
      <div
        ref={telemetryRef}
        className="pointer-events-none fixed bottom-4 right-3 z-[1005] hidden items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0f17]/90 px-2.5 py-1.5 font-mono text-[10px] text-slate-200 shadow-lg backdrop-blur-md transition-[opacity] duration-150 lg:flex"
        style={{ opacity: telemetryStatic ? 1 : 0 }}
      >
        <span ref={telemetryDmsRef} className="text-sky-300">
          {telemetryStatic?.dms || ""}
        </span>
        <span className="text-slate-600">|</span>
        <span ref={telemetryDecRef} className="text-slate-200">
          {telemetryStatic?.dec || ""}
        </span>
        <span className="text-slate-600">|</span>
        <span ref={telemetryAltRef} className="text-slate-400">
          {telemetryStatic?.alt || ""}
        </span>
      </div>

      {/* Bottom Dock: Separated Navigation + Playback & Legend */}
      <div
        style={{ left: dockLeftOffset, right: dockRightOffset }}
        className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] z-[1000] flex flex-wrap items-center justify-center gap-2 px-2 transition-[left,right] duration-300"
      >
        {/* Navigation Controls Cluster */}
        <div
          role="toolbar"
          aria-label="Map navigation controls"
          className="pointer-events-auto flex items-center overflow-hidden rounded-xl border border-white/10 bg-[#0b0f17]/90 shadow-xl backdrop-blur-md"
        >
          <button
            type="button"
            onClick={onZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="flex h-9 w-9 items-center justify-center border-r border-white/10 text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="flex h-9 w-9 items-center justify-center border-r border-white/10 text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            <Minus className="h-4 w-4" />
          </button>
          {onToggleViewMode && (
            <button
              type="button"
              onClick={onToggleViewMode}
              title={viewMode === "3d" ? "Switch to 2D Flat Map (Canvas)" : "Switch to 3D Globe (WebGL)"}
              aria-label="Toggle 2D or 3D view"
              className="flex h-9 items-center gap-1 border-r border-white/10 px-2.5 font-mono text-[10px] font-semibold text-sky-300 transition hover:bg-white/10 hover:text-white"
            >
              {viewMode === "3d" ? (
                <>
                  <MapIcon className="h-3.5 w-3.5" />
                  <span>2D</span>
                </>
              ) : (
                <>
                  <Globe className="h-3.5 w-3.5" />
                  <span>3D</span>
                </>
              )}
            </button>
          )}
          {onToggleRuler && (
            <button
              type="button"
              onClick={onToggleRuler}
              title={rulerMode ? "Exit distance ruler" : "Measure geodesic distance (click 2 points)"}
              aria-label="Distance ruler"
              className={`flex h-9 w-9 items-center justify-center border-r border-white/10 transition ${
                rulerMode
                  ? "bg-amber-500/20 text-amber-300"
                  : "text-slate-200 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Ruler className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onResetView}
            title="Reset global camera view"
            aria-label="Reset camera view"
            className="flex h-9 w-9 items-center justify-center text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Separated Timeline / Auto-Rotate & Legend Attribution Cluster */}
        <div
          role="toolbar"
          aria-label="Playback and attribution controls"
          className="pointer-events-auto relative flex items-center overflow-visible rounded-xl border border-white/10 bg-[#0b0f17]/90 shadow-xl backdrop-blur-md"
        >
          {viewMode === "3d" && onToggleAutoRotate && (
            <button
              type="button"
              onClick={onToggleAutoRotate}
              title={autoRotate ? "Pause globe auto-rotation" : "Resume globe auto-rotation"}
              aria-label={autoRotate ? "Pause auto-rotate" : "Resume auto-rotate"}
              className={`flex h-9 w-9 items-center justify-center border-r border-white/10 transition rounded-l-xl ${
                autoRotate
                  ? "text-sky-300 hover:bg-white/10"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              {autoRotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            title="Active layer legend & data attributions"
            aria-label="Layer legend and attributions"
            className={`flex h-9 items-center gap-1.5 px-2.5 text-[11px] font-medium transition ${
              viewMode === "3d" && onToggleAutoRotate ? "rounded-r-xl" : "rounded-xl"
            } ${
              legendOpen
                ? "bg-sky-500/20 text-sky-200"
                : "text-slate-200 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Info className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">Legend</span>
            {activeLegendItems.length > 0 && (
              <span className="rounded bg-white/10 px-1 font-mono text-[9px] text-slate-200">
                {activeLegendItems.length}
              </span>
            )}
          </button>

          {legendOpen && (
            <div className="absolute bottom-12 right-0 w-72 max-w-[85vw] rounded-xl border border-white/10 bg-[#0b0f17]/95 p-3 text-left shadow-2xl backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                  Legend &amp; Attributions
                </span>
                <button
                  type="button"
                  onClick={() => setLegendOpen(false)}
                  className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  title="Close legend"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {activeLegendItems.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  No overlay layers enabled. Basemap credits: Google Earth / Google Maps (mt0–mt3), Natural Earth, NASA EOSDIS GIBS.
                </p>
              ) : (
                <div className="slim-scroll max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {activeLegendItems.map((it) => (
                    <div key={it.id} className="flex items-start gap-2 rounded-md bg-white/[0.03] px-2 py-1.5">
                      <span
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/20"
                        style={{ backgroundColor: it.color }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-100">
                          <span className="truncate">{it.title}</span>
                          {it.count != null && (
                            <span className="font-mono text-[9px] text-slate-400">{it.count}</span>
                          )}
                        </div>
                        {it.attribution && (
                          <div className="truncate font-mono text-[9px] text-slate-400">
                            {it.attribution}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="border-t border-white/10 pt-1.5 font-mono text-[9px] text-slate-400">
                    Basemap: Google Earth / Google Maps (mt0–mt3), Natural Earth, CARTO
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
