"use client";

import { useCallback, useEffect, useState } from "react";
import type { FlightItem } from "@/types/osint";

export type PerfMode = "auto" | "lite" | "full";
export type ResolvedPerf = "lite" | "full";

const PERF_STORAGE_KEY = "geodetector_perf_mode";

export interface HardwareDetection {
  isLowEnd: boolean;
  reasons: string[];
}

let _cachedDetection: HardwareDetection | null = null;

/**
 * Detect low-configuration hardware (Intel Core i3 / dual-quad core CPUs,
 * <= 4 GB RAM, integrated HD/UHD 6xx or software WebGL renderers, save-data,
 * or prefers-reduced-motion). Safe to call on SSR or client; cached after first run.
 */
export function detectLowEndHardware(): HardwareDetection {
  if (typeof window === "undefined") {
    return { isLowEnd: false, reasons: [] };
  }
  if (_cachedDetection) return _cachedDetection;

  const reasons: string[] = [];

  try {
    const cores = Number(navigator.hardwareConcurrency || 0);
    if (cores > 0 && cores <= 4) {
      reasons.push(`${cores} CPU threads`);
    }
  } catch {
    // Ignore restricted navigator
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mem = Number((navigator as any).deviceMemory || 0);
    if (mem > 0 && mem <= 4) {
      reasons.push(`${mem} GB RAM`);
    }
  } catch {
    // Not supported on Safari/Firefox
  }

  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      reasons.push("reduced motion");
    }
  } catch {
    // Ignore matchMedia failure
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((navigator as any).connection?.saveData) {
      reasons.push("data saver");
    }
  } catch {
    // Ignore connection API failure
  }

  // Probe GPU renderer string gently (creates & immediately disposes a 1x1 context)
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const gl =
      (probe.getContext("webgl2", { powerPreference: "low-power" }) as WebGL2RenderingContext | null) ||
      (probe.getContext("webgl", { powerPreference: "low-power" }) as WebGLRenderingContext | null);
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
        if (
          /swiftshader|llvmpipe|software|basic render|intel.*(hd graphics|uhd graphics|celeron|pentium)/i.test(
            renderer
          )
        ) {
          const cleanLabel = renderer
            .replace(/^ANGLE\s*\([^,]+,\s*/i, "")
            .replace(/\s*\(0x[0-9a-f]+\).*$/i, "")
            .replace(/\s*Direct3D.*$/i, "")
            .replace(/\)\s*$/, "")
            .trim()
            .slice(0, 40);
          reasons.push(cleanLabel || renderer.slice(0, 40));
        }
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // Graceful skip if WebGL blocked
  }

  _cachedDetection = { isLowEnd: reasons.length > 0, reasons };
  return _cachedDetection;
}

export function readStoredPerfMode(): PerfMode {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = localStorage.getItem(PERF_STORAGE_KEY);
    if (raw === "lite" || raw === "full" || raw === "auto") return raw;
  } catch {
    // Ignore storage privacy mode
  }
  return "auto";
}

export function isLowPowerDevice(): boolean {
  const mode = readStoredPerfMode();
  if (mode === "lite") return true;
  if (mode === "full") return false;
  return detectLowEndHardware().isLowEnd;
}

export function usePerfMode() {
  const [mode, setModeState] = useState<PerfMode>("auto");
  const [detected, setDetected] = useState<HardwareDetection>({
    isLowEnd: false,
    reasons: [],
  });
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredPerfMode();
    const hw = detectLowEndHardware();
    setModeState(stored);
    setDetected(hw);
    setHydrated(true);
  }, []);

  const resolvedMode: ResolvedPerf =
    mode === "lite" ? "lite" : mode === "full" ? "full" : detected.isLowEnd ? "lite" : "full";
  const isLite = resolvedMode === "lite";

  useEffect(() => {
    if (!hydrated || typeof document === "undefined") return;
    document.documentElement.dataset.perf = resolvedMode;
  }, [resolvedMode, hydrated]);

  const setMode = useCallback((next: PerfMode) => {
    setModeState(next);
    try {
      if (next === "auto") localStorage.removeItem(PERF_STORAGE_KEY);
      else localStorage.setItem(PERF_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    if (typeof document !== "undefined") {
      const resolved: ResolvedPerf =
        next === "lite" ? "lite" : next === "full" ? "full" : detectLowEndHardware().isLowEnd ? "lite" : "full";
      document.documentElement.dataset.perf = resolved;
    }
  }, []);

  return {
    mode,
    resolvedMode,
    isLite,
    setMode,
    detectedReasons: detected.reasons,
    autoDetectedLite: detected.isLowEnd,
  };
}

/**
 * Downsample global aircraft strictly for GPU rendering in Lite Mode while
 * keeping 100% of emergencies, military, helicopters, and cargo aircraft,
 * prioritizing business jets & private/GA, and evenly sampling commercial flights.
 */
export function downsampleFlightsForLite(
  flights: FlightItem[],
  maxTotal = 1500
): FlightItem[] {
  if (flights.length <= maxTotal) return flights;

  const priority: FlightItem[] = [];
  const jetsAndGa: FlightItem[] = [];
  const commercial: FlightItem[] = [];

  for (const f of flights) {
    const cat = f.category || "commercial";
    if (f.emergency || cat === "military" || cat === "helicopters" || cat === "cargo") {
      priority.push(f);
    } else if (cat === "jets" || cat === "private") {
      jetsAndGa.push(f);
    } else {
      commercial.push(f);
    }
  }

  if (priority.length >= maxTotal) {
    return priority.slice(0, maxTotal);
  }

  const out: FlightItem[] = [...priority];
  let remaining = maxTotal - out.length;

  // Give up to 35% of remaining budget to business jets / private GA
  const gaBudget = Math.min(jetsAndGa.length, Math.max(200, Math.floor(remaining * 0.35)));
  if (jetsAndGa.length <= gaBudget) {
    out.push(...jetsAndGa);
  } else {
    const step = jetsAndGa.length / gaBudget;
    for (let i = 0; i < gaBudget; i++) {
      out.push(jetsAndGa[Math.floor(i * step)]);
    }
  }

  remaining = maxTotal - out.length;
  if (remaining > 0 && commercial.length > 0) {
    if (commercial.length <= remaining) {
      out.push(...commercial);
    } else {
      const step = commercial.length / remaining;
      for (let i = 0; i < remaining; i++) {
        out.push(commercial[Math.floor(i * step)]);
      }
    }
  }

  return out;
}
