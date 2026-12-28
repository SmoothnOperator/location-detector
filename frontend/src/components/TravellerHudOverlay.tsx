"use client";

import React from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import type {
  TravellerPresetCandidate,
  TravellerTelemetry,
  TravellerVisualStyle,
} from "@/lib/traveller/types";

interface TravellerHudOverlayProps {
  telemetry: TravellerTelemetry;
  visualStyle: TravellerVisualStyle;
  candidates: TravellerPresetCandidate[];
  onSelectCandidate: (c: TravellerPresetCandidate) => void;
  onVirtualMove?: (x: number, z: number, y?: number) => void;
}

const ALT_TICKS = [400, 300, 200, 100, 50, 0];

export default function TravellerHudOverlay({
  telemetry,
  visualStyle,
  candidates,
  onSelectCandidate,
  onVirtualMove,
}: TravellerHudOverlayProps) {
  const accent =
    visualStyle === "thermal"
      ? "border-amber-400/35 text-amber-300"
      : visualStyle === "real"
        ? "border-sky-300/25 text-sky-200"
        : "border-cyan-400/35 text-cyan-300";

  const clampedAltPct = Math.max(0, Math.min(100, (telemetry.aglM / 400) * 100));
  const headingLabels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const cardinalIdx = Math.round(telemetry.headingDeg / 45) % 8;

  return (
    <div className="pointer-events-none fixed inset-0 z-[2004] overflow-hidden font-mono">
      {/* Subtle tactical corner brackets */}
      <div className={`absolute left-2.5 top-[64px] h-5 w-5 border-l border-t ${accent} opacity-60`} />
      <div className={`absolute right-2.5 top-[64px] h-5 w-5 border-r border-t ${accent} opacity-60`} />
      <div className={`absolute bottom-[56px] left-2.5 h-5 w-5 border-b border-l ${accent} opacity-60`} />
      <div className={`absolute bottom-[56px] right-2.5 h-5 w-5 border-b border-r ${accent} opacity-60`} />

      {/* Center subtle horizon reticle */}
      {visualStyle !== "real" && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-35">
          <div className={`relative h-9 w-9 rounded-full border ${accent}`}>
            <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300" />
          </div>
        </div>
      )}

      {/* Top Compass Strip */}
      <div className="hidden lg:flex absolute left-1/2 top-[60px] -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-zinc-950/55 px-3 py-0.5 text-[9px] tracking-[0.2em] text-zinc-300 backdrop-blur-sm">
        <span className={visualStyle === "thermal" ? "text-amber-300" : "text-cyan-300"}>
          {headingLabels[cardinalIdx]}
        </span>
        <span className="text-zinc-500">·</span>
        <span>{telemetry.headingDeg.toFixed(0).padStart(3, "0")}°</span>
        <span className="text-zinc-500">·</span>
        <span>ALT {telemetry.aglM.toFixed(1)}M</span>
      </div>

      {/* Right Edge Altitude Ladder (matches briefing HUD style) */}
      <div className="hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 flex-col items-end gap-0">
        <div className="relative h-44 w-10 border-r border-white/15 pr-1.5">
          {ALT_TICKS.map((tick) => {
            const bottomPct = (tick / 400) * 100;
            return (
              <div
                key={tick}
                style={{ bottom: `${bottomPct}%` }}
                className="absolute right-1.5 flex translate-y-1/2 items-center gap-1 text-[8px] text-zinc-400"
              >
                <span>{tick === 0 ? "GL" : `+${tick}`}</span>
                <span className="h-px w-1.5 bg-white/30" />
              </div>
            );
          })}
          {/* Active Altitude Marker */}
          <div
            style={{ bottom: `${clampedAltPct}%` }}
            className={`absolute right-0 translate-y-1/2 rounded-sm px-1 py-0.5 text-[8px] font-bold ${
              visualStyle === "thermal"
                ? "bg-amber-500/30 text-amber-200 ring-1 ring-amber-400/50"
                : "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50"
            }`}
          >
            {Math.round(telemetry.aglM)}
          </div>
        </div>
      </div>

      {/* Bottom-Left CANDIDATES Radar List (stations, landmarks & sectors) */}
      {candidates.length > 0 && (
        <div className="pointer-events-auto hidden md:block fixed bottom-[58px] left-3 w-56 rounded-xl border border-white/10 bg-zinc-950/65 p-2 backdrop-blur-sm">
          <div className="mb-1 flex items-center justify-between text-[8px] uppercase tracking-[0.22em] text-zinc-400">
            <span>Candidates</span>
            <span className="text-cyan-300">{candidates.length}</span>
          </div>
          <div className="space-y-0.5">
            {candidates.slice(0, 4).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectCandidate(c)}
                className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-[9px] transition hover:bg-white/10"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <span className="text-zinc-500">{c.code}</span>
                  <span className="truncate text-zinc-100">{c.name}</span>
                </span>
                <span
                  className={`ml-2 shrink-0 rounded px-1 py-0.5 text-[8px] font-semibold ${
                    c.status === "SCAN"
                      ? "bg-cyan-500/20 text-cyan-300"
                      : c.status === "LOCK"
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  {c.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mobile / Touch Friendly Movement Pad */}
      {onVirtualMove && (
        <div className="pointer-events-auto fixed bottom-[58px] right-3 grid grid-cols-3 gap-1 md:hidden">
          <div />
          <button
            type="button"
            aria-label="Move Forward"
            onPointerDown={() => onVirtualMove(0, 1, 0)}
            onPointerUp={() => onVirtualMove(0, 0, 0)}
            onPointerLeave={() => onVirtualMove(0, 0, 0)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-zinc-950/75 text-cyan-200 active:bg-cyan-500/30"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <div />
          <button
            type="button"
            aria-label="Move Left"
            onPointerDown={() => onVirtualMove(-1, 0, 0)}
            onPointerUp={() => onVirtualMove(0, 0, 0)}
            onPointerLeave={() => onVirtualMove(0, 0, 0)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-zinc-950/75 text-cyan-200 active:bg-cyan-500/30"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Move Backward"
            onPointerDown={() => onVirtualMove(0, -1, 0)}
            onPointerUp={() => onVirtualMove(0, 0, 0)}
            onPointerLeave={() => onVirtualMove(0, 0, 0)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-zinc-950/75 text-cyan-200 active:bg-cyan-500/30"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Move Right"
            onPointerDown={() => onVirtualMove(1, 0, 0)}
            onPointerUp={() => onVirtualMove(0, 0, 0)}
            onPointerLeave={() => onVirtualMove(0, 0, 0)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-zinc-950/75 text-cyan-200 active:bg-cyan-500/30"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
