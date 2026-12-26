"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  Anchor,
  Building2,
  Cable,
  Check,
  Cloud,
  CloudRain,
  CloudSun,
  Flame,
  GitBranch,
  Globe,
  Layers,
  LayoutGrid,
  Moon,
  Newspaper,
  Orbit,
  Plane,
  Radar,
  Radio,
  Satellite,
  Share2,
  Ship,
  Sun,
  Video,
  Wind,
  X,
} from "lucide-react";
import AnimatedList from "./reactbits/AnimatedList.jsx";
import type { ActiveLayersMap, GlobeTheme, LayerDataMap, LayerKey } from "@/types/osint";

const THEME_OPTIONS: { id: GlobeTheme; label: string; dot: string; activeRing: string }[] = [
  { id: "obsidian", label: "Obsidian", dot: "bg-zinc-300", activeRing: "border-zinc-400 bg-zinc-800 text-zinc-50" },
  { id: "earth", label: "Earth", dot: "bg-sky-400", activeRing: "border-sky-400/60 bg-sky-500/20 text-sky-100" },
  { id: "tactical", label: "Tactical", dot: "bg-emerald-400", activeRing: "border-emerald-400/60 bg-emerald-500/20 text-emerald-100" },
  { id: "thermal", label: "Thermal", dot: "bg-amber-400", activeRing: "border-amber-400/60 bg-amber-500/20 text-amber-100" },
];

const springSnappy = { type: "spring" as const, stiffness: 380, damping: 32 };

const LAYER_PRESETS = [
  { id: "disasters", label: "Disasters" },
  { id: "airsea", label: "Air & Sea" },
  { id: "full", label: "Full OSINT" },
  { id: "clear", label: "Clear" },
] as const;

type PanelKey = "presets" | "events" | "infra" | "overlays";

interface RightLayersDeckProps {
  activeLayers: ActiveLayersMap;
  layerData: LayerDataMap;
  layerLoading: Partial<Record<LayerKey, boolean>>;
  onToggleLayer: (id: LayerKey) => void;
  onApplyPreset?: (presetId: string) => void;
  onCopyShareUrl?: () => void;
  shareCopied?: boolean;
  aisConfigured?: boolean;
  heatmapCount: number;
  confidenceArcCount: number;
  globeSkin: "day" | "night";
  onChangeGlobeSkin: (skin: "day" | "night") => void;
  theme?: GlobeTheme;
  onChangeTheme?: (theme: GlobeTheme) => void;
  mapMode: "3d" | "2d";
  onChangeMapMode: (mode: "3d" | "2d") => void;
  rainFrameCount?: number;
}

function RailTooltip({
  label,
  meta,
}: {
  label: string;
  meta?: string;
}) {
  return (
    <span className="pointer-events-none absolute right-11 top-1/2 -translate-y-1/2 flex items-center gap-1.5 whitespace-nowrap rounded border border-white/10 bg-zinc-950/90 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
      <span>{label}</span>
      {meta && <span className="text-sky-300">{meta}</span>}
    </span>
  );
}

export default function RightLayersDeck({
  activeLayers,
  layerData,
  layerLoading,
  onToggleLayer,
  onApplyPreset,
  onCopyShareUrl,
  shareCopied = false,
  aisConfigured = false,
  heatmapCount,
  confidenceArcCount,
  globeSkin,
  onChangeGlobeSkin,
  theme,
  onChangeTheme,
  mapMode,
  onChangeMapMode,
  rainFrameCount = 0,
}: RightLayersDeckProps) {
  const resolvedTheme: GlobeTheme =
    theme ?? (globeSkin === "day" ? "earth" : "obsidian");
  const selectTheme = (next: GlobeTheme) => {
    onChangeTheme?.(next);
    onChangeGlobeSkin(next === "earth" ? "day" : "night");
  };
  const cycleTheme = () => {
    const idx = THEME_OPTIONS.findIndex((t) => t.id === resolvedTheme);
    selectTheme(THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length].id);
  };
  const activeThemeMeta =
    THEME_OPTIONS.find((t) => t.id === resolvedTheme) ?? THEME_OPTIONS[0];

  const [openPanel, setOpenPanel] = useState<PanelKey | null>(null);

  useEffect(() => {
    if (!openPanel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPanel]);

  const togglePanel = (key: PanelKey) => {
    setOpenPanel((prev) => (prev === key ? null : key));
  };

  const formatMeta = (id: LayerKey, count: number | string) => {
    if (layerLoading[id]) return "...";
    return activeLayers[id] ? String(count) : "OFF";
  };

  const groups: {
    key: Exclude<PanelKey, "presets">;
    title: string;
    dotColor: string;
    accentColor: string;
    railIcon: React.ComponentType<{ className?: string }>;
    maxHeight: number;
    items: {
      id: LayerKey;
      title: string;
      description: string;
      icon: React.ReactNode;
      count: number | string;
    }[];
  }[] = [
    {
      key: "events",
      title: "Live Events",
      dotColor: "bg-red-400",
      accentColor: "#f87171",
      railIcon: Radio,
      maxHeight: 320,
      items: [
        {
          id: "flights",
          title: "Live Flights",
          description: "OpenSky",
          icon: <Plane className="h-3.5 w-3.5 text-sky-300" />,
          count: layerData.flights.length,
        },
        {
          id: "wildfires",
          title: "Wildfires & Events",
          description: "NASA EONET",
          icon: <Flame className="h-3.5 w-3.5 text-red-400" />,
          count: layerData.wildfires.length,
        },
        {
          id: "earthquakes",
          title: "Earthquakes (M4.5+)",
          description: "USGS 24h",
          icon: <Activity className="h-3.5 w-3.5 text-amber-400" />,
          count: layerData.earthquakes.length,
        },
        {
          id: "news",
          title: "Global Incidents",
          description: "GDELT / USGS",
          icon: <Newspaper className="h-3.5 w-3.5 text-purple-400" />,
          count: layerData.news.length,
        },
        {
          id: "cctv",
          title: "CCTV Cams",
          description: "TfL · DOT · Windy",
          icon: <Video className="h-3.5 w-3.5 text-emerald-400" />,
          count: layerData.cctv.length,
        },
      ],
    },
    {
      key: "infra",
      title: "Space & Infra",
      dotColor: "bg-sky-400",
      accentColor: "#38bdf8",
      railIcon: Orbit,
      maxHeight: 340,
      items: [
        {
          id: "countries",
          title: "Countries (250)",
          description: "World Bank + profiles",
          icon: <Globe className="h-3.5 w-3.5 text-violet-400" />,
          count: layerData.countries.length,
        },
        {
          id: "satellites",
          title: "Satellites",
          description: "ISS + 6 orbits",
          icon: <Satellite className="h-3.5 w-3.5 text-sky-400" />,
          count: layerData.satellites.length,
        },
        {
          id: "maritime",
          title: "Maritime Lanes",
          description: aisConfigured ? "AIS ready · Chokepoints" : "Curated chokepoints",
          icon: <Ship className="h-3.5 w-3.5 text-teal-300" />,
          count: layerData.maritime.length,
        },
        {
          id: "cables",
          title: "Submarine Cables",
          description: "TeleGeography",
          icon: <Cable className="h-3.5 w-3.5 text-cyan-400" />,
          count: layerData.cables.length,
        },
        {
          id: "hubs",
          title: "Airports & Ports",
          description: "Global hubs",
          icon: <Anchor className="h-3.5 w-3.5 text-teal-400" />,
          count: layerData.hubs.length,
        },
        {
          id: "capitals",
          title: "World Capitals",
          description: "Capitals & TZ",
          icon: <Building2 className="h-3.5 w-3.5 text-zinc-200" />,
          count: layerData.capitals.length,
        },
      ],
    },
    {
      key: "overlays",
      title: "Overlays & View",
      dotColor: "bg-emerald-400",
      accentColor: "#10b981",
      railIcon: Layers,
      maxHeight: 280,
      items: [
        {
          id: "weather_grid",
          title: "Wind Vectors",
          description: "Open-Meteo live",
          icon: <Wind className="h-3.5 w-3.5 text-sky-300" />,
          count: layerData.weather_grid.length,
        },
        {
          id: "rainRadar",
          title: "Rain Radar",
          description: "RainViewer live",
          icon: <CloudRain className="h-3.5 w-3.5 text-blue-400" />,
          count: rainFrameCount > 0 ? `${rainFrameCount}f` : "LIVE",
        },
        {
          id: "clouds",
          title: "3D Clouds",
          description: "Three.js · Live drift",
          icon: <Cloud className="h-3.5 w-3.5 text-zinc-200" />,
          count: "3D",
        },
        {
          id: "solarTerminator",
          title: "Solar Shadow",
          description: "UTC terminator",
          icon: <CloudSun className="h-3.5 w-3.5 text-amber-300" />,
          count: "LIVE",
        },
        {
          id: "heatmap",
          title: "Scan Heatmap",
          description: "Saved scans",
          icon: <Radar className="h-3.5 w-3.5 text-emerald-400" />,
          count: heatmapCount,
        },
        {
          id: "confidenceArcs",
          title: "Confidence Arcs",
          description: "#1 → #K links",
          icon: <GitBranch className="h-3.5 w-3.5 text-sky-400" />,
          count: confidenceArcCount,
        },
      ],
    },
  ];

  const quickLayerButtons: {
    id: LayerKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count: number;
    activeClass: string;
  }[] = [
    {
      id: "countries",
      label: "Countries (250)",
      icon: Globe,
      count: layerData.countries.length,
      activeClass: "border-violet-400/50 bg-violet-500/20 text-violet-300",
    },
    {
      id: "satellites",
      label: "Satellites",
      icon: Satellite,
      count: layerData.satellites.length,
      activeClass: "border-sky-400/50 bg-sky-500/20 text-sky-300",
    },
    {
      id: "maritime",
      label: "Maritime Lanes",
      icon: Ship,
      count: layerData.maritime.length,
      activeClass: "border-teal-400/50 bg-teal-500/20 text-teal-300",
    },
    {
      id: "cables",
      label: "Submarine Cables",
      icon: Cable,
      count: layerData.cables.length,
      activeClass: "border-cyan-400/50 bg-cyan-500/20 text-cyan-300",
    },
    {
      id: "hubs",
      label: "Airports & Ports",
      icon: Anchor,
      count: layerData.hubs.length,
      activeClass: "border-teal-400/50 bg-teal-500/20 text-teal-300",
    },
    {
      id: "capitals",
      label: "World Capitals",
      icon: Building2,
      count: layerData.capitals.length,
      activeClass: "border-zinc-400/50 bg-zinc-200/15 text-zinc-100",
    },
  ];

  const activeGroup = groups.find((g) => g.key === openPanel) ?? null;

  return (
    <>
      {/* Floating OSIRIS-style right-side vertical icon rail */}
      <motion.aside
        aria-label="OSINT layer controls"
        initial={{ opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={springSnappy}
        className="gd-glass-rail fixed right-2.5 top-[58px] z-[1005] flex flex-col items-center gap-1 overflow-visible rounded-full border border-white/10 bg-zinc-950/75 p-1 backdrop-blur-md"
      >
        {/* Group 1: Category drawers (Presets, Live Events, Space & Infra, Overlays & View) */}
        {(onApplyPreset || onCopyShareUrl) && (
          <div className="group relative">
            <button
              type="button"
              onClick={() => togglePanel("presets")}
              aria-expanded={openPanel === "presets"}
              aria-label="Layer presets"
              title="Presets — Disasters, Air & Sea, Full OSINT, Clear"
              className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                openPanel === "presets"
                  ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                  : "border-zinc-700/60 bg-zinc-900/60 text-zinc-300 hover:border-white/20 hover:bg-white/10 hover:text-white"
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
              {openPanel === "presets" && (
                <span className="absolute -right-[5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
              )}
            </button>
            <RailTooltip label="Presets" />
          </div>
        )}

        {groups.map((group) => {
          const Icon = group.railIcon;
          const activeCount = group.items.filter((i) => activeLayers[i.id]).length;
          const isOpen = openPanel === group.key;
          return (
            <div key={group.key} className="group relative">
              <button
                type="button"
                onClick={() => togglePanel(group.key)}
                aria-expanded={isOpen}
                aria-label={group.title}
                title={`${group.title}${activeCount > 0 ? ` (${activeCount} ON)` : ""}`}
                className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                  isOpen
                    ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                    : activeCount > 0
                      ? "border-white/15 bg-white/10 text-zinc-100 hover:border-sky-400/40 hover:bg-sky-500/15"
                      : "border-transparent text-zinc-400 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                {activeCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[8px] font-bold leading-none text-zinc-950 shadow">
                    {activeCount}
                  </span>
                )}
                {isOpen && (
                  <span className="absolute -right-[5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
                )}
              </button>
              <RailTooltip
                label={group.title}
                meta={activeCount > 0 ? `${activeCount} ON` : undefined}
              />
            </div>
          );
        })}

        <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

        {/* Group 2: Direct 1-click icons for Space & Infra layers */}
        {quickLayerButtons.map((btn) => {
          const Icon = btn.icon;
          const isActive = Boolean(activeLayers[btn.id]);
          const isBusy = Boolean(layerLoading[btn.id]);
          return (
            <div key={btn.id} className="group relative">
              <button
                type="button"
                onClick={() => onToggleLayer(btn.id)}
                aria-pressed={isActive}
                aria-label={btn.label}
                title={`${btn.label} (${isActive ? "ON" : "OFF"})`}
                className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                  isActive
                    ? btn.activeClass
                    : "border-transparent text-zinc-400 hover:bg-white/10 hover:text-white"
                } ${isBusy ? "animate-pulse" : ""}`}
              >
                <Icon className="h-4 w-4" />
                {isActive && (
                  <span className="absolute -right-[5px] top-1/2 h-3 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
                )}
              </button>
              <RailTooltip
                label={btn.label}
                meta={formatMeta(btn.id, btn.count)}
              />
            </div>
          );
        })}

        <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

        <div className="group relative">
          <button
            type="button"
            onClick={() => onToggleLayer("clouds")}
            aria-pressed={Boolean(activeLayers.clouds)}
            aria-label="3D Clouds (Three.js)"
            title={`3D Clouds — Three.js (${activeLayers.clouds ? "ON" : "OFF"})`}
            className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
              activeLayers.clouds
                ? "border-zinc-300/60 bg-zinc-200/15 text-zinc-100"
                : "border-transparent text-zinc-400 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Cloud className="h-4 w-4" />
            {activeLayers.clouds && (
              <span className="absolute -right-[5px] top-1/2 h-3 w-[2px] -translate-y-1/2 rounded-full bg-zinc-200" />
            )}
          </button>
          <RailTooltip
            label="3D Clouds"
            meta={activeLayers.clouds ? "ON" : "OFF"}
          />
        </div>

        {/* Group 3: Quick Share, 2D/3D Projection, and Theme */}
        {onCopyShareUrl && (
          <div className="group relative">
            <button
              type="button"
              onClick={onCopyShareUrl}
              aria-label="Share active layers URL"
              title="Copy shareable URL with active layers"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-zinc-400 transition hover:bg-white/10 hover:text-sky-300"
            >
              {shareCopied ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Share2 className="h-4 w-4" />
              )}
            </button>
            <RailTooltip label={shareCopied ? "Copied" : "Share URL"} />
          </div>
        )}

        <div className="group relative">
          <button
            type="button"
            onClick={() => onChangeMapMode(mapMode === "3d" ? "2d" : "3d")}
            aria-label={`Switch to ${mapMode === "3d" ? "2D" : "3D"} view`}
            title={`Current: ${mapMode.toUpperCase()} — click to switch`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-700/70 bg-zinc-900/70 font-mono text-[9px] font-bold text-zinc-100 transition hover:border-white/25 hover:bg-zinc-800"
          >
            {mapMode.toUpperCase()}
          </button>
          <RailTooltip
            label={mapMode === "3d" ? "3D Globe" : "2D Map"}
            meta="SWITCH"
          />
        </div>

        <div className="group relative">
          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Theme: ${activeThemeMeta.label} (click to cycle)`}
            title={`Theme: ${activeThemeMeta.label} — click to cycle Obsidian / Earth / Tactical / Thermal`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            {resolvedTheme === "earth" ? (
              <Sun className="h-4 w-4 text-sky-300" />
            ) : resolvedTheme === "tactical" ? (
              <Radar className="h-4 w-4 text-emerald-400" />
            ) : resolvedTheme === "thermal" ? (
              <Flame className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-zinc-200" />
            )}
          </button>
          <RailTooltip label={activeThemeMeta.label} meta="THEME" />
        </div>
      </motion.aside>

      {/* Expandable Flyout Drawer to the left of the rail */}
      <AnimatePresence mode="wait">
        {openPanel === "presets" && (onApplyPreset || onCopyShareUrl) && (
          <motion.div
            key="panel-presets"
            role="region"
            aria-label="Layer presets"
            initial={{ opacity: 0, x: 12, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 12, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="fixed right-[58px] top-[58px] z-[1006] w-[264px] rounded-2xl border border-white/10 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur-md"
          >
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                Presets
              </span>
              <div className="flex items-center gap-1.5">
                {onCopyShareUrl && (
                  <button
                    type="button"
                    onClick={onCopyShareUrl}
                    className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/70 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 transition hover:border-sky-500/50 hover:text-sky-300"
                    title="Copy shareable URL with active layers"
                  >
                    {shareCopied ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Share2 className="h-2.5 w-2.5" />
                        Share
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpenPanel(null)}
                  className="rounded-md p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                  aria-label="Close presets"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {LAYER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset?.(preset.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                    preset.id === "clear"
                      ? "border-zinc-800 bg-zinc-900/40 text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                      : "border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-200"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </motion.div>
        )}

        {activeGroup && (
          <motion.section
            key={`panel-${activeGroup.key}`}
            role="region"
            aria-label={activeGroup.title}
            initial={{ opacity: 0, x: 12, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 12, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="slim-scroll fixed right-[58px] top-[58px] z-[1006] max-h-[calc(100vh-76px)] w-[276px] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/95 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-3.5 py-2.5">
              <span className="flex items-center gap-2">
                <span className={`h-1.5 w-1.5 rounded-full ${activeGroup.dotColor}`} />
                <span className="text-[11px] font-semibold tracking-wide text-zinc-100">
                  {activeGroup.title}
                </span>
              </span>
              <div className="flex items-center gap-1.5">
                {(() => {
                  const cnt = activeGroup.items.filter((i) => activeLayers[i.id]).length;
                  return cnt > 0 ? (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
                      {cnt} ON
                    </span>
                  ) : null;
                })()}
                <button
                  type="button"
                  onClick={() => setOpenPanel(null)}
                  className="rounded-md p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                  aria-label={`Close ${activeGroup.title}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <AnimatedList
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              items={activeGroup.items.map((item) => ({
                ...item,
                meta: formatMeta(item.id, item.count),
              })) as any}
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              onItemSelect={(item: any) => onToggleLayer(item.id)}
              animation="pop"
              animateOnce
              frame={false}
              theme="dark"
              accentColor={activeGroup.accentColor}
              radius={10}
              gap={6}
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              width={"100%" as any}
              maxHeight={activeGroup.maxHeight}
              fadeSize={28}
              enableArrowNavigation={false}
              stagger={0.04}
              renderItem={undefined}
              style={undefined}
            />

            {activeGroup.key === "overlays" && (
              <div className="space-y-1.5 border-t border-zinc-800/70 px-2.5 pb-2.5 pt-2">
                <div className="grid grid-cols-2 gap-1.5">
                  {THEME_OPTIONS.map((opt) => {
                    const active = resolvedTheme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => selectTheme(opt.id)}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-[10px] font-medium transition ${
                          active
                            ? opt.activeRing
                            : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${opt.dot}`} />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "2d", label: "2D Map" },
                      { id: "3d", label: "3D Globe" },
                    ] as const
                  ).map((m) => {
                    const active = mapMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeMapMode(m.id)}
                        className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 font-mono text-[10px] font-semibold transition ${
                          active
                            ? "border-zinc-500 bg-zinc-200 text-zinc-950"
                            : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
