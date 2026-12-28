"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Compass,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SunMedium,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  AMBIENT_VIBES,
  getAmbientVibe,
  type AmbientPrefs,
  type AmbientTourStop,
  type AmbientVibeId,
} from "@/lib/ambientMode";

interface AmbientHudProps {
  active: boolean;
  prefs: AmbientPrefs;
  onChangePrefs: (patch: Partial<AmbientPrefs>) => void;
  onExit: () => void;
  flightCount: number;
  countryCount: number;
  tourStop: AmbientTourStop | null;
  perfLabel: string;
}

export default function AmbientHud({
  active,
  prefs,
  onChangePrefs,
  onExit,
  flightCount,
  countryCount,
  tourStop,
  perfLabel,
}: AmbientHudProps) {
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // Update ambient corner clock gently (every 15s keeps CPU idle)
  useEffect(() => {
    if (!active) return;
    setNow(new Date());
    const id = setInterval(() => {
      if (!document.hidden) setNow(new Date());
    }, 15000);
    return () => clearInterval(id);
  }, [active]);

  // Auto-hide bottom control pill after 3.5s of mouse inactivity
  useEffect(() => {
    if (!active) return;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const wake = () => {
      setControlsVisible(true);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setControlsVisible(false), 3500);
    };
    wake();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("keydown", wake);
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [active]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by browser policy
    }
  };

  if (!active) return null;

  const vibe = getAmbientVibe(prefs.vibe);
  const localTime = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const utcTime = now.toISOString().slice(11, 16) + " UTC";

  return (
    <>
      {/* Optional Nightstand Dim Overlay */}
      {prefs.dimPercent > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[990] bg-black transition-opacity duration-500"
          style={{ opacity: prefs.dimPercent / 100 }}
        />
      )}

      {/* Soft Cinematic Radial Vignette */}
      {prefs.vignette && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[991]"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, transparent 56%, rgba(0, 0, 0, 0.58) 100%)",
          }}
        />
      )}

      {/* Minimal Bottom-Left Ambient Readout */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 0.88, y: 0 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.45 }}
        className="pointer-events-none fixed bottom-6 left-7 z-[1040] select-none"
      >
        <div className="font-sans text-[42px] font-light leading-none tracking-tight text-white/90 drop-shadow-[0_2px_16px_rgba(0,0,0,0.85)] sm:text-[52px]">
          {localTime}
        </div>
        <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-300/80 drop-shadow-[0_1px_8px_rgba(0,0,0,0.9)]">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/90" />
          <span>{vibe.label}</span>
          <span className="text-zinc-500">·</span>
          <span>{utcTime}</span>
          {flightCount > 0 && (
            <>
              <span className="text-zinc-500">·</span>
              <span>
                {flightCount.toLocaleString()} flights
                {countryCount > 0 ? ` (${countryCount}c)` : ""}
              </span>
            </>
          )}
        </div>
        {prefs.tourEnabled && tourStop && (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-2.5 py-1 font-mono text-[10px] tracking-wider text-sky-200 shadow-lg">
            <Compass className="h-3 w-3 text-sky-400" />
            <span>
              {tourStop.city}, {tourStop.country}
            </span>
          </div>
        )}
      </motion.div>

      {/* Subtle Top-Right Tier Tag (fades with controls) */}
      <AnimatePresence>
        {controlsVisible && (
          <motion.div
            key="ambient-hint"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none fixed right-5 top-4 z-[1040] flex items-center gap-2 rounded-full border border-white/10 bg-zinc-950/80 px-3 py-1 font-mono text-[9.5px] uppercase tracking-widest text-zinc-300 shadow-lg"
          >
            <span>Ambient · {perfLabel}</span>
            <span className="text-zinc-600">|</span>
            <span className="text-zinc-400">Esc exit · F fullscreen</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auto-Hiding Centered Ambient Control Pill */}
      <AnimatePresence>
        {controlsVisible && (
          <motion.div
            key="ambient-pill"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.28 }}
            className="fixed bottom-6 left-1/2 z-[1050] flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-full border border-white/15 bg-zinc-950/90 px-2.5 py-1.5 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => onChangePrefs({ rotatePaused: !prefs.rotatePaused })}
              className="flex h-7 items-center gap-1 rounded-full border border-white/10 bg-zinc-900/90 px-2.5 font-mono text-[10px] font-semibold text-zinc-100 transition hover:border-sky-400/50 hover:text-sky-200"
              title={prefs.rotatePaused ? "Resume slow orbit" : "Pause slow orbit"}
            >
              {prefs.rotatePaused ? (
                <Play className="h-3 w-3 text-emerald-400" />
              ) : (
                <Pause className="h-3 w-3 text-sky-400" />
              )}
              <span>{prefs.rotatePaused ? "Orbit" : "Pause"}</span>
            </button>

            <div className="mx-0.5 h-4 w-px bg-white/10" aria-hidden="true" />

            {AMBIENT_VIBES.map((v) => {
              const selected = prefs.vibe === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onChangePrefs({ vibe: v.id as AmbientVibeId })}
                  title={v.description}
                  className={`h-7 rounded-full px-2.5 font-mono text-[10px] font-medium transition ${
                    selected
                      ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50"
                      : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                  }`}
                >
                  {v.shortLabel}
                </button>
              );
            })}

            <div className="mx-0.5 h-4 w-px bg-white/10" aria-hidden="true" />

            <button
              type="button"
              onClick={() => onChangePrefs({ tourEnabled: !prefs.tourEnabled })}
              className={`flex h-7 items-center gap-1 rounded-full px-2.5 font-mono text-[10px] font-medium transition ${
                prefs.tourEnabled
                  ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/45"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
              title="Toggle 10-city world tour"
            >
              <Compass className="h-3 w-3" />
              <span>Tour</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onChangePrefs({ dimPercent: prefs.dimPercent >= 35 ? 0 : prefs.dimPercent + 18 })
              }
              className={`flex h-7 items-center gap-1 rounded-full px-2 font-mono text-[10px] transition ${
                prefs.dimPercent > 0
                  ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
              title="Cycle nightstand dim level"
            >
              <SunMedium className="h-3.5 w-3.5" />
              {prefs.dimPercent > 0 && <span>-{prefs.dimPercent}%</span>}
            </button>

            <button
              type="button"
              onClick={() => onChangePrefs({ audioEnabled: !prefs.audioEnabled })}
              className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                prefs.audioEnabled
                  ? "bg-violet-500/25 text-violet-200 ring-1 ring-violet-400/45"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
              title={prefs.audioEnabled ? "Mute ambient space audio" : "Play ambient space audio"}
              aria-label={prefs.audioEnabled ? "Mute ambient audio" : "Play ambient audio"}
            >
              {prefs.audioEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={isFullscreen ? "Exit fullscreen (F)" : "Enter fullscreen (F)"}
              aria-label="Toggle fullscreen"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onExit}
              className="ml-0.5 flex h-7 items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 font-mono text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/25"
              title="Exit Ambient Mode (Esc)"
            >
              <X className="h-3 w-3" />
              <span>Exit</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
