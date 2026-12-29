"use client";

import React from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import type {
  TravellerMode,
  TravellerPresetCandidate,
  TravellerTelemetry,
  TravellerVisualStyle,
} from "@/lib/traveller/types";

interface TravellerHudOverlayProps {
  telemetry: TravellerTelemetry;
  visualStyle: TravellerVisualStyle;
  mode: TravellerMode;
  candidates: TravellerPresetCandidate[];
  scanlines?: boolean;
  cockpit?: boolean;
  neonGrade?: boolean;
  onSelectCandidate: (c: TravellerPresetCandidate) => void;
  onVirtualMove?: (x: number, z: number, y?: number) => void;
}

const ALT_TICKS = [400, 300, 200, 100, 50, 0];
const DEPTH_TICKS = [0, -6, -12, -18, -24, -30];

export default function TravellerHudOverlay({
  telemetry,
  visualStyle,
  mode,
  candidates,
  scanlines = false,
  cockpit = false,
  neonGrade = false,
  onSelectCandidate,
  onVirtualMove,
}: TravellerHudOverlayProps) {
  const isSubSurface = mode === "subsurface";
  const isDrive = mode === "drive";
  const speedKmh = telemetry.speedMs * 3.6;

  const accent = isSubSurface
    ? "border-amber-400/45 text-amber-300"
    : visualStyle === "thermal"
      ? "border-amber-400/35 text-amber-300"
      : visualStyle === "real"
        ? "border-sky-300/25 text-sky-200"
        : "border-cyan-400/35 text-cyan-300";

  const clampedAltPct = Math.max(0, Math.min(100, (telemetry.aglM / 400) * 100));
  const depthVal = Math.max(-30, Math.min(0, telemetry.depthM ?? -18));
  const clampedDepthPct = ((depthVal + 30) / 30) * 100;
  const headingLabels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const cardinalIdx = Math.round(telemetry.headingDeg / 45) % 8;
  const modeTag = isSubSurface
    ? "SUB-SURFACE"
    : isDrive
      ? "DRIVE"
      : visualStyle === "scan" || visualStyle === "pointcloud"
        ? "TRACE"
        : "SWEEP";

  const showSpeedStreaks = isDrive && speedKmh > 78;

  return (
    <div className="pointer-events-none fixed inset-0 z-[2004] overflow-hidden font-mono">
      {/* Subtle cinematic teal/amber color grade veil (Reel 2) */}
      {neonGrade && !isSubSurface && (
        <div
          className="absolute inset-0 opacity-20 mix-blend-screen"
          style={{
            background:
              "radial-gradient(circle at 75% 25%, rgba(251,146,60,0.22), transparent 55%), linear-gradient(180deg, rgba(6,182,212,0.14) 0%, transparent 45%, rgba(15,23,42,0.28) 100%)",
          }}
        />
      )}

      {/* Optional Reel 1 CRT Scanline texture */}
      {scanlines && (
        <div
          className="absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage:
              "repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0px, rgba(255,255,255,0.22) 1px, transparent 1px, transparent 3px)",
          }}
        />
      )}

      {/* High-speed radial motion streaks during Drive turbo (Reel 3 lightweight equivalent) */}
      {showSpeedStreaks && (
        <div
          className="absolute inset-0 opacity-35 transition-opacity"
          style={{
            background:
              "repeating-conic-gradient(from 0deg at 50% 50%, rgba(186,230,253,0.45) 0deg 0.8deg, transparent 0.8deg 14deg)",
            maskImage: "radial-gradient(circle at 50% 50%, transparent 42%, black 92%)",
            WebkitMaskImage: "radial-gradient(circle at 50% 50%, transparent 42%, black 92%)",
          }}
        />
      )}

      {/* Subtle tactical corner brackets */}
      <div className={`absolute left-2.5 top-[64px] h-5 w-5 border-l border-t ${accent} opacity-60`} />
      <div className={`absolute right-2.5 top-[64px] h-5 w-5 border-r border-t ${accent} opacity-60`} />
      <div className={`absolute bottom-[56px] left-2.5 h-5 w-5 border-b border-l ${accent} opacity-60`} />
      <div className={`absolute bottom-[56px] right-2.5 h-5 w-5 border-b border-r ${accent} opacity-60`} />

      {/* Center subtle horizon reticle */}
      {(visualStyle !== "real" || isSubSurface) && !cockpit && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-35">
          <div className={`relative h-9 w-9 rounded-full border ${accent}`}>
            <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300" />
          </div>
        </div>
      )}

      {/* Top Tactical Mode / FOV / ROLL / HDG Strip (Reel 1) */}
      <div className="hidden lg:flex absolute left-1/2 bottom-[58px] -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-zinc-950/60 px-3 py-0.5 text-[9px] tracking-[0.18em] text-zinc-300 backdrop-blur-sm">
        <span className={isSubSurface ? "text-amber-300" : "text-cyan-300"}>{modeTag}</span>
        <span className="text-zinc-600">·</span>
        <span>FOV {(telemetry.fovDeg ?? 60).toFixed(1)}</span>
        <span className="text-zinc-600">·</span>
        <span>ROLL {(telemetry.rollDeg ?? 0).toFixed(1)}</span>
        <span className="text-zinc-600">·</span>
        <span>
          {headingLabels[cardinalIdx]} {telemetry.headingDeg.toFixed(0).padStart(3, "0")}°
        </span>
      </div>

      {/* Right Edge Altitude OR Sub-Surface Depth Ladder */}
      <div className="hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 flex-col items-end gap-0">
        <div className="mb-1 text-[8px] uppercase tracking-widest text-zinc-400">
          {isSubSurface ? "DEPTH" : "ALT"}
        </div>
        <div className="relative h-44 w-10 border-r border-white/15 pr-1.5">
          {(isSubSurface ? DEPTH_TICKS : ALT_TICKS).map((tick) => {
            const bottomPct = isSubSurface ? ((tick + 30) / 30) * 100 : (tick / 400) * 100;
            return (
              <div
                key={tick}
                style={{ bottom: `${bottomPct}%` }}
                className="absolute right-1.5 flex translate-y-1/2 items-center gap-1 text-[8px] text-zinc-400"
              >
                <span>{tick === 0 ? "GL" : isSubSurface ? `${tick}M` : `+${tick}`}</span>
                <span className="h-px w-1.5 bg-white/30" />
              </div>
            );
          })}
          <div
            style={{ bottom: `${isSubSurface ? clampedDepthPct : clampedAltPct}%` }}
            className={`absolute right-0 translate-y-1/2 rounded-sm px-1 py-0.5 text-[8px] font-bold ${
              isSubSurface || visualStyle === "thermal"
                ? "bg-amber-500/30 text-amber-200 ring-1 ring-amber-400/50"
                : "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50"
            }`}
          >
            {isSubSurface ? `${Math.round(depthVal)}M` : Math.round(telemetry.aglM)}
          </div>
        </div>
      </div>

      {/* Drive Mode 1st-Person Cockpit Steering Wheel & Tachometer Overlay (Reel 2) */}
      {isDrive && cockpit && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 flex items-end justify-center pb-12">
          <div className="relative flex w-full max-w-xl items-end justify-between rounded-t-3xl border-t border-cyan-400/25 bg-gradient-to-t from-zinc-950/95 via-zinc-950/75 to-transparent px-8 pt-6 pb-3 backdrop-blur-[2px]">
            {/* Steering Wheel */}
            <div
              className="relative flex h-28 w-28 items-center justify-center rounded-full border-[6px] border-zinc-800 shadow-[0_0_24px_rgba(0,0,0,0.9)] transition-transform duration-75"
              style={{ transform: `rotate(${(telemetry.steeringDeg ?? 0).toFixed(1)}deg)` }}
            >
              <div className="absolute inset-x-3 h-2.5 bg-zinc-800/95" />
              <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full border border-rose-500/70 bg-zinc-900 text-[9px] font-bold tracking-widest text-rose-400">
                TYO
              </div>
            </div>

            {/* Digital Cluster */}
            <div className="flex items-center gap-5 rounded-2xl border border-cyan-400/30 bg-zinc-950/90 px-5 py-2.5 shadow-2xl">
              <div className="text-center">
                <div className="text-[8px] tracking-widest text-zinc-400">GEAR</div>
                <div className="text-2xl font-bold text-amber-300">{telemetry.driveGear ?? "N"}</div>
              </div>
              <div className="h-9 w-px bg-white/10" />
              <div className="text-right">
                <div className="text-3xl font-bold tabular-nums text-cyan-200">
                  {Math.round(speedKmh).toString().padStart(3, "0")}
                </div>
                <div className="text-[8px] tracking-widest text-zinc-400">KM/H</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drive Chase Speed Pill */}
      {isDrive && !cockpit && (
        <div className="fixed bottom-[82px] left-1/2 -translate-x-1/2 flex items-center gap-3 rounded-xl border border-cyan-400/30 bg-zinc-950/80 px-4 py-1.5 backdrop-blur-md">
          <span className="text-lg font-bold text-amber-300">{telemetry.driveGear ?? "N"}</span>
          <span className="h-5 w-px bg-white/10" />
          <span className="text-xl font-bold tabular-nums text-cyan-200">
            {Math.round(speedKmh)} <span className="text-[9px] text-zinc-400">KM/H</span>
          </span>
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[8px] text-zinc-300">
            C: Cockpit
          </span>
        </div>
      )}

      {/* Bottom-Left CANDIDATES Radar List (stations, landmarks & sectors) */}
      {candidates.length > 0 && !(isDrive && cockpit) && (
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
