"use client";

import { useCallback, useEffect, useState } from "react";
import type { FlightItem } from "@/types/osint";

export type PerfMode = "auto" | "lite" | "balanced" | "full";
export type ResolvedPerf = "lite" | "balanced" | "full";
export type GpuClass = "dedicated" | "modern-igpu" | "basic-igpu" | "software" | "unknown";

const PERF_STORAGE_KEY = "geodetector_perf_mode";

export interface TierLimits {
  tier: ResolvedPerf;
  label: string;
  shortLabel: string;
  pixelRatioCap: number;
  antialias: boolean;
  fadeDuration: number;
  maxTileCacheSize: number | undefined;
  show3dBuildings: boolean;
  skyAtmosphere: number;
  iconHaloWidth: number;
  maxFlights: number;
  maxCctvPreviews: number;
  showConstellationParticles: boolean;
  showClickSpark: boolean;
  satPollMs: number;
  milAirPollMs: number;
  flightsPollMs: number;
  layersPollMs: number;
  radarPollMs: number;
  clockMs: number;
  // Adaptive Three.js globe quality controls (single shared WebGL2 context)
  threeQuality: "minimal" | "balanced" | "high";
  cloudTexWidth: number;
  sphereSegs: [number, number];
  threeDriftIntervalMs: number;
  showCloudsDefault: boolean;
  showCloudMist: boolean;
  showCloudShadows: boolean;
  showOrbitalDust: boolean;
  showAurora: boolean;
  showOrbitalRings: boolean;
  showCometsAndGlare: boolean;
  showCityLights: boolean;
  showSunSheen: boolean;
}

export const TIER_LIMITS: Record<ResolvedPerf, TierLimits> = {
  lite: {
    tier: "lite",
    label: "Lite",
    shortLabel: "Lite",
    pixelRatioCap: 1,
    antialias: false,
    fadeDuration: 0,
    maxTileCacheSize: 80,
    show3dBuildings: false,
    skyAtmosphere: 0,
    iconHaloWidth: 0,
    maxFlights: 1500,
    maxCctvPreviews: 3,
    showConstellationParticles: false,
    showClickSpark: false,
    satPollMs: 10000,
    milAirPollMs: 60000,
    flightsPollMs: 60000,
    layersPollMs: 120000,
    radarPollMs: 600000,
    clockMs: 5000,
    threeQuality: "minimal",
    cloudTexWidth: 0,
    sphereSegs: [32, 20],
    threeDriftIntervalMs: 0,
    showCloudsDefault: false,
    showCloudMist: false,
    showCloudShadows: false,
    showOrbitalDust: false,
    showAurora: false,
    showOrbitalRings: false,
    showCometsAndGlare: false,
    showCityLights: false,
    showSunSheen: true,
  },
  balanced: {
    tier: "balanced",
    label: "Balanced",
    shortLabel: "Bal",
    pixelRatioCap: 1.25,
    antialias: true,
    fadeDuration: 120,
    maxTileCacheSize: 140,
    show3dBuildings: true, // minzoom 13.8 only
    skyAtmosphere: 0.35,
    iconHaloWidth: 0.55,
    maxFlights: 3500,
    maxCctvPreviews: 4,
    showConstellationParticles: false,
    showClickSpark: true,
    satPollMs: 6000,
    milAirPollMs: 40000,
    flightsPollMs: 45000,
    layersPollMs: 90000,
    radarPollMs: 300000,
    clockMs: 2000,
    threeQuality: "balanced",
    cloudTexWidth: 256,
    sphereSegs: [40, 24],
    threeDriftIntervalMs: 160,
    showCloudsDefault: true,
    showCloudMist: true,
    showCloudShadows: false,
    showOrbitalDust: false,
    showAurora: false,
    showOrbitalRings: true,
    showCometsAndGlare: false,
    showCityLights: true,
    showSunSheen: true,
  },
  full: {
    tier: "full",
    label: "Full",
    shortLabel: "Full",
    pixelRatioCap: 1.5,
    antialias: true,
    fadeDuration: 180,
    maxTileCacheSize: undefined,
    show3dBuildings: true,
    skyAtmosphere: 0.56,
    iconHaloWidth: 1.1,
    maxFlights: Number.POSITIVE_INFINITY,
    maxCctvPreviews: 6,
    showConstellationParticles: true,
    showClickSpark: true,
    satPollMs: 3000,
    milAirPollMs: 25000,
    flightsPollMs: 30000,
    layersPollMs: 60000,
    radarPollMs: 300000,
    clockMs: 1000,
    threeQuality: "high",
    cloudTexWidth: 512,
    sphereSegs: [56, 36],
    threeDriftIntervalMs: 75,
    showCloudsDefault: true,
    showCloudMist: true,
    showCloudShadows: true,
    showOrbitalDust: true,
    showAurora: true,
    showOrbitalRings: true,
    showCometsAndGlare: true,
    showCityLights: true,
    showSunSheen: true,
  },
};

export interface HardwareProfile {
  score: number;
  recommendedTier: ResolvedPerf;
  hardCapLite: boolean;
  gpuClass: GpuClass;
  gpuLabel: string;
  cpuThreads: number;
  memoryGb: number | null;
  saveData: boolean;
  reducedMotion: boolean;
  maxTextureSize: number;
  reasons: string[];
  summary: string;
}

export interface HardwareDetection {
  isLowEnd: boolean;
  reasons: string[];
  profile: HardwareProfile;
}

let _cachedProfile: HardwareProfile | null = null;

function cleanGpuRendererLabel(raw: string): string {
  const cleaned = raw
    .replace(/^ANGLE\s*\([^,]+,\s*/i, "")
    .replace(/\s*\(0x[0-9a-f]+\).*$/i, "")
    .replace(/\s*Direct3D.*$/i, "")
    .replace(/\s*OpenGL.*$/i, "")
    .replace(/\s*Vulkan.*$/i, "")
    .replace(/\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || raw.trim()).slice(0, 42);
}

function classifyGpu(renderer: string): { gpuClass: GpuClass; points: number } {
  if (!renderer) return { gpuClass: "unknown", points: 18 };
  const r = renderer.toLowerCase();

  if (/swiftshader|llvmpipe|software|basic render|subzero|mesa offscreen/.test(r)) {
    return { gpuClass: "software", points: -35 };
  }
  // Dedicated / Apple Silicon GPUs
  if (/rtx|gtx|geforce|radeon\s*rx|radeon\s*pro|apple\s*m[1-9]|intel.*arc|quadro|titan/.test(r)) {
    const modern = /rtx\s*[2-9]0|rx\s*[6-9]\d{3}|apple\s*m[1-9]|intel.*arc/.test(r);
    return { gpuClass: "dedicated", points: modern ? 40 : 34 };
  }
  // Apple GPU without explicit M-series label (Safari privacy-masked)
  if (/\bapple gpu\b/.test(r)) {
    return { gpuClass: "modern-igpu", points: 32 };
  }
  // Stronger modern integrated GPUs (Iris Xe / AMD 680M-890M / modern Adreno)
  if (/iris\s*xe|iris\s*plus|radeon.*(890m|880m|780m|760m|740m|680m|660m)|adreno\s*[6-8]/.test(r)) {
    return { gpuClass: "modern-igpu", points: 22 };
  }
  // Entry integrated GPUs (Intel HD / UHD, Celeron, Pentium, older Vega/Radeon)
  if (/intel.*(hd graphics|uhd graphics|celeron|pentium)|vega\s*[3-8]|mali/.test(r)) {
    return { gpuClass: "basic-igpu", points: 10 };
  }
  return { gpuClass: "unknown", points: 18 };
}

/**
 * Evaluate hardware capabilities using CPU threads, RAM, network save-data,
 * and a high-performance WebGL GPU probe (so dual-GPU Optimus laptops report
 * their real dedicated GPU rather than forcing the integrated chip).
 * Note: prefers-reduced-motion is tracked separately as an accessibility hint
 * and does NOT falsely downgrade capable hardware to Lite mode.
 */
export function detectHardwareProfile(): HardwareProfile {
  if (typeof window === "undefined") {
    return {
      score: 75,
      recommendedTier: "full",
      hardCapLite: false,
      gpuClass: "unknown",
      gpuLabel: "Pending",
      cpuThreads: 0,
      memoryGb: null,
      saveData: false,
      reducedMotion: false,
      maxTextureSize: 0,
      reasons: [],
      summary: "Detecting system capabilities…",
    };
  }
  if (_cachedProfile) return _cachedProfile;

  const reasons: string[] = [];
  let score = 0;

  let cpuThreads = 0;
  try {
    cpuThreads = Number(navigator.hardwareConcurrency || 0);
  } catch {
    cpuThreads = 0;
  }
  if (cpuThreads >= 12) {
    score += 30;
    reasons.push(`${cpuThreads} threads`);
  } else if (cpuThreads >= 8) {
    score += 24;
    reasons.push(`${cpuThreads} threads`);
  } else if (cpuThreads >= 5) {
    score += 16;
    reasons.push(`${cpuThreads} threads`);
  } else if (cpuThreads >= 3) {
    score += 8;
    reasons.push(`${cpuThreads} threads`);
  } else if (cpuThreads > 0) {
    score += 0;
    reasons.push(`${cpuThreads} threads`);
  } else {
    score += 16;
  }

  let memoryGb: number | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawMem = Number((navigator as any).deviceMemory || 0);
    if (rawMem > 0) memoryGb = rawMem;
  } catch {
    memoryGb = null;
  }
  if (memoryGb !== null) {
    if (memoryGb >= 8) {
      score += 25;
      reasons.push(`${memoryGb}+ GB RAM`);
    } else if (memoryGb >= 6) {
      score += 16;
      reasons.push(`${memoryGb} GB RAM`);
    } else if (memoryGb >= 4) {
      score += 6;
      reasons.push(`${memoryGb} GB RAM`);
    } else {
      score -= 10;
      reasons.push(`${memoryGb} GB RAM`);
    }
  } else {
    score += 16;
  }

  let saveData = false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    saveData = Boolean((navigator as any).connection?.saveData);
    if (saveData) {
      score -= 20;
      reasons.push("data saver");
    }
  } catch {
    saveData = false;
  }

  let reducedMotion = false;
  try {
    reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    reducedMotion = false;
  }

  let gpuLabel = "WebGL GPU";
  let gpuClass: GpuClass = "unknown";
  let gpuPoints = 18;
  let maxTextureSize = 0;
  let webglAvailable = false;

  // Probe with high-performance preference so dual-GPU laptops expose their real GPU
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const gl =
      (probe.getContext("webgl2", { powerPreference: "high-performance" }) as WebGL2RenderingContext | null) ||
      (probe.getContext("webgl", { powerPreference: "high-performance" }) as WebGLRenderingContext | null) ||
      (probe.getContext("webgl", { powerPreference: "default" }) as WebGLRenderingContext | null);
    if (gl) {
      webglAvailable = true;
      try {
        maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0);
      } catch {
        maxTextureSize = 0;
      }
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        const rawRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
        const parsed = classifyGpu(rawRenderer);
        gpuClass = parsed.gpuClass;
        gpuPoints = parsed.points;
        gpuLabel = cleanGpuRendererLabel(rawRenderer) || "WebGL GPU";
        reasons.push(gpuLabel);
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } else {
      gpuClass = "software";
      gpuPoints = -35;
      gpuLabel = "No WebGL";
      reasons.push("No WebGL");
    }
  } catch {
    gpuPoints = 12;
  }

  score += gpuPoints;
  if (webglAvailable && maxTextureSize > 0 && maxTextureSize < 4096) {
    score -= 12;
  }
  score = Math.max(0, Math.min(100, Math.round(score)));

  const hardCapLite =
    gpuClass === "software" ||
    (cpuThreads > 0 && cpuThreads <= 2) ||
    (memoryGb !== null && memoryGb <= 2) ||
    (cpuThreads > 0 && cpuThreads <= 4 && memoryGb !== null && memoryGb <= 4);

  let recommendedTier: ResolvedPerf;
  if (hardCapLite || score < 40) {
    recommendedTier = "lite";
  } else if (score >= 75) {
    recommendedTier = "full";
  } else {
    recommendedTier = "balanced";
  }

  const summary = `Score ${score}/100 · ${TIER_LIMITS[recommendedTier].label} recommended`;

  _cachedProfile = {
    score,
    recommendedTier,
    hardCapLite,
    gpuClass,
    gpuLabel,
    cpuThreads,
    memoryGb,
    saveData,
    reducedMotion,
    maxTextureSize,
    reasons,
    summary,
  };
  return _cachedProfile;
}

/** Backwards-compatible helper used by existing callers. */
export function detectLowEndHardware(): HardwareDetection {
  const profile = detectHardwareProfile();
  return {
    isLowEnd: profile.recommendedTier === "lite",
    reasons: profile.reasons,
    profile,
  };
}

export function readStoredPerfMode(): PerfMode {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = localStorage.getItem(PERF_STORAGE_KEY);
    if (raw === "lite" || raw === "balanced" || raw === "full" || raw === "auto") return raw;
  } catch {
    // Ignore storage privacy mode
  }
  return "auto";
}

export function resolvePerfTier(mode?: PerfMode): ResolvedPerf {
  const active = mode ?? readStoredPerfMode();
  if (active === "lite" || active === "balanced" || active === "full") return active;
  return detectHardwareProfile().recommendedTier;
}

export function isLowPowerDevice(): boolean {
  return resolvePerfTier() === "lite";
}

export function getTierLimits(tier: ResolvedPerf): TierLimits {
  return TIER_LIMITS[tier];
}

function stepDownTier(tier: ResolvedPerf, severe: boolean): ResolvedPerf {
  if (severe) return "lite";
  if (tier === "full") return "balanced";
  return "lite";
}

export function usePerfMode() {
  const [mode, setModeState] = useState<PerfMode>("auto");
  const [profile, setProfile] = useState<HardwareProfile>(() => ({
    score: 75,
    recommendedTier: "full",
    hardCapLite: false,
    gpuClass: "unknown",
    gpuLabel: "Pending",
    cpuThreads: 0,
    memoryGb: null,
    saveData: false,
    reducedMotion: false,
    maxTextureSize: 0,
    reasons: [],
    summary: "Detecting system capabilities…",
  }));
  const [autoTierOverride, setAutoTierOverride] = useState<ResolvedPerf | null>(null);
  const [measuredFps, setMeasuredFps] = useState<number | null>(null);
  const [fpsCalibrated, setFpsCalibrated] = useState(false);
  const [autoAdjustedNote, setAutoAdjustedNote] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredPerfMode();
    const hw = detectHardwareProfile();
    setModeState(stored);
    setProfile(hw);
    setHydrated(true);
  }, []);

  const resolvedMode: ResolvedPerf =
    mode === "lite" || mode === "balanced" || mode === "full"
      ? mode
      : autoTierOverride ?? profile.recommendedTier;

  const isLite = resolvedMode === "lite";
  const isBalanced = resolvedMode === "balanced";
  const isFull = resolvedMode === "full";
  const limits = TIER_LIMITS[resolvedMode];

  useEffect(() => {
    if (!hydrated || typeof document === "undefined") return;
    document.documentElement.dataset.perf = resolvedMode;
  }, [resolvedMode, hydrated]);

  // Passive finite FPS sampler (runs once ~2.5s after mount in Auto mode to detect real stutter
  // or confirm headroom without running continuously on low-end laptops)
  useEffect(() => {
    if (!hydrated || mode !== "auto" || typeof window === "undefined") return;

    let rafId = 0;
    let startTimer = 0;
    let cancelled = false;
    let adjustments = 0;

    const sampleWindow = (currentTier: ResolvedPerf, confirmSlowCount: number) => {
      if (cancelled) return;
      const deltas: number[] = [];
      let last = 0;
      const maxSamples = 36;
      const startTime = performance.now();

      const tick = (now: number) => {
        if (cancelled) return;
        // Never treat a hidden/unfocused throttled tab (1 Hz rAF clamp) as weak hardware
        if (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus())) {
          last = now;
          if (now - startTime < 3500) {
            rafId = requestAnimationFrame(tick);
          } else {
            setFpsCalibrated(true);
          }
          return;
        }
        if (last > 0) {
          const dt = now - last;
          // Ignore tab-switch, GC, and 1 Hz idle throttle clamps (>400ms)
          if (dt > 0 && dt < 400) deltas.push(dt);
        }
        last = now;

        const elapsed = now - startTime;
        if (deltas.length < maxSamples && elapsed < 3500) {
          rafId = requestAnimationFrame(tick);
          return;
        }

        setFpsCalibrated(true);
        if (deltas.length >= 12) {
          const sorted = [...deltas].sort((a, b) => a - b);
          const medianMs = sorted[Math.floor(sorted.length * 0.5)];
          const fps = Math.max(1, Math.min(240, Math.round(1000 / medianMs)));
          setMeasuredFps(fps);

          const isSevere = fps < 15;
          const isSlow =
            (currentTier === "full" && fps < 24) ||
            (currentTier === "balanced" && fps < 22);

          if (adjustments < 2 && isSlow) {
            if (confirmSlowCount < 1) {
              // Require a second consecutive slow window before downgrading
              startTimer = window.setTimeout(() => sampleWindow(currentTier, confirmSlowCount + 1), 3500);
              return;
            }
            adjustments += 1;
            const next = isSevere
              ? stepDownTier(currentTier, true)
              : currentTier === "full"
                ? "balanced"
                : "lite";
            setAutoTierOverride(next);
            setAutoAdjustedNote(
              `Stepped down to ${TIER_LIMITS[next].label} after sustained ${fps} FPS`
            );
          } else if (
            adjustments < 2 &&
            fps >= 54 &&
            currentTier === "balanced" &&
            !profile.hardCapLite &&
            profile.score >= 58
          ) {
            adjustments += 1;
            setAutoTierOverride("full");
            setAutoAdjustedNote(`Upgraded to Full after measuring smooth ${fps} FPS`);
          }
        }
      };

      rafId = requestAnimationFrame(tick);
    };

    // Wait for IntroSplash, initial globe tiles, and live flight fetch to settle first
    setFpsCalibrated(false);
    startTimer = window.setTimeout(() => sampleWindow(resolvedMode, 0), 4500);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (rafId) cancelAnimationFrame(rafId);
    };
    // Run only when entering Auto mode or after initial hydration
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, mode, profile.hardCapLite, profile.score]);

  const setMode = useCallback((next: PerfMode) => {
    setModeState(next);
    setAutoTierOverride(null);
    setAutoAdjustedNote(null);
    if (next === "auto") {
      setMeasuredFps(null);
      setFpsCalibrated(false);
    }
    try {
      if (next === "auto") localStorage.removeItem(PERF_STORAGE_KEY);
      else localStorage.setItem(PERF_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    if (typeof document !== "undefined") {
      document.documentElement.dataset.perf = resolvePerfTier(next);
    }
  }, []);

  return {
    mode,
    resolvedMode,
    isLite,
    isBalanced,
    isFull,
    limits,
    profile,
    measuredFps,
    fpsCalibrated,
    autoAdjustedNote,
    setMode,
    detectedReasons: profile.reasons,
    autoDetectedLite: profile.recommendedTier === "lite",
  };
}

/**
 * Downsample global aircraft strictly for GPU rendering in Lite/Balanced modes
 * while keeping 100% of emergencies, military, helicopters, and cargo aircraft,
 * prioritizing business jets & private/GA, and evenly sampling commercial flights.
 */
export function downsampleFlightsForLite(
  flights: FlightItem[],
  maxTotal = 1500
): FlightItem[] {
  if (!Number.isFinite(maxTotal) || flights.length <= maxTotal) return flights;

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
