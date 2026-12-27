"use client";

import React, { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  Anchor,
  Building2,
  Cable,
  Camera,
  Check,
  Cloud,
  CloudRain,
  Compass,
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
  RefreshCw,
  Satellite,
  Share2,
  Ship,
  Sun,
  Video,
  Wind,
  X,
} from "lucide-react";
import AnimatedList from "./reactbits/AnimatedList.jsx";
import { FLIGHT_CATEGORY_META, FLIGHT_STATUS_META, iso2ToFlag } from "./AircraftIntelModal";
import type {
  ActiveLayersMap,
  FlightCategory,
  FlightCountryStat,
  FlightStatus,
  GlobeTheme,
  LayerDataMap,
  LayerKey,
} from "@/types/osint";

const STATUS_FILTER_PILLS: { id: "all" | FlightStatus; label: string }[] = [
  { id: "all", label: "ALL" },
  { id: "cruising", label: "CRUZ" },
  { id: "climbing", label: "CLMB" },
  { id: "takeoff", label: "TKOF" },
  { id: "descending", label: "DESC" },
  { id: "approach", label: "APPR" },
  { id: "holding", label: "HOVR" },
  { id: "taxi", label: "TAXI" },
  { id: "ground", label: "GND" },
  { id: "emergency", label: "EMRG" },
];

const AVIATION_ITEMS: { id: LayerKey; category: FlightCategory; title: string; description: string }[] = [
  { id: "flights", category: "commercial", title: "Commercial Airliners", description: "Airlines · OpenSky + ADS-B" },
  { id: "private", category: "private", title: "Private / GA", description: "Light props & civil" },
  { id: "jets", category: "jets", title: "Business Jets", description: "Executive & LADD/PIA" },
  { id: "military", category: "military", title: "Military Aircraft", description: "Tactical · adsb.lol /mil" },
  { id: "cargo", category: "cargo", title: "Cargo Freighters", description: "FedEx · UPS · DHL · Atlas" },
  { id: "helicopters", category: "helicopters", title: "Helicopters", description: "Rotorcraft & MEDEVAC" },
];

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

type PanelKey = "presets" | "aviation" | "events" | "infra" | "overlays";

interface RightLayersDeckProps {
  activeLayers: ActiveLayersMap;
  layerData: LayerDataMap;
  layerLoading: Partial<Record<LayerKey, boolean>>;
  onToggleLayer: (id: LayerKey) => void;
  onSetAviationLayers?: (enableAll: boolean) => void;
  onRefreshFlights?: () => void;
  flightsUpdatedAt?: string | null;
  flightsError?: string | null;
  selectedFlightCountry?: string | null;
  onSelectFlightCountry?: (countryIsoOrName: string | null) => void;
  selectedFlightStatus?: "all" | FlightStatus;
  onSelectFlightStatus?: (status: "all" | FlightStatus) => void;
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
  onOpenTraveller?: () => void;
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
  onSetAviationLayers,
  onRefreshFlights,
  flightsUpdatedAt = null,
  flightsError = null,
  selectedFlightCountry = null,
  onSelectFlightCountry,
  selectedFlightStatus = "all",
  onSelectFlightStatus,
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
  onOpenTraveller,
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
    setOpenPanel((prev) => {
      const next = prev === key ? null : key;
      if (next === "aviation" && layerData.flights.length === 0 && !layerLoading.flights) {
        onRefreshFlights?.();
      }
      return next;
    });
  };

  const formatMeta = (id: LayerKey, count: number | string) => {
    if (layerLoading[id]) return "...";
    return activeLayers[id] ? String(count) : "OFF";
  };

  const aviationStats = useMemo(() => {
    const statusCounts: Record<FlightStatus, number> = {
      emergency: 0,
      takeoff: 0,
      climbing: 0,
      cruising: 0,
      descending: 0,
      approach: 0,
      holding: 0,
      taxi: 0,
      ground: 0,
    };
    const countryMap = new Map<string, FlightCountryStat>();
    const counts: Record<FlightCategory, number> = {
      commercial: 0,
      private: 0,
      jets: 0,
      military: 0,
      cargo: 0,
      helicopters: 0,
    };
    let emergency = 0;
    const countryKey = selectedFlightCountry?.toLowerCase() || "";

    for (const f of layerData.flights) {
      const st = (f.emergency ? "emergency" : f.status || (f.on_ground ? "ground" : "cruising")) as FlightStatus;
      if (st in statusCounts) statusCounts[st] += 1;
      else statusCounts.cruising += 1;
      if (f.emergency) emergency += 1;

      const cName = (f.country || "").trim();
      const cIso = (f.country_iso || "").trim().toUpperCase();
      if (cName) {
        const key = cIso || cName;
        const prev = countryMap.get(key);
        if (prev) prev.count += 1;
        else countryMap.set(key, { country: cName, iso2: cIso, flag: iso2ToFlag(cIso), count: 1 });
      }

      if (countryKey) {
        const matchCountry =
          cIso.toLowerCase() === countryKey || cName.toLowerCase() === countryKey;
        if (!matchCountry) continue;
      }
      if (selectedFlightStatus !== "all" && st !== selectedFlightStatus) continue;

      const cat = (f.category || "commercial") as FlightCategory;
      if (cat in counts) counts[cat] += 1;
      else counts.commercial += 1;
    }

    const countries = Array.from(countryMap.values()).sort((a, b) => b.count - a.count);
    const filteredTotal =
      counts.commercial +
      counts.private +
      counts.jets +
      counts.military +
      counts.cargo +
      counts.helicopters;
    return {
      counts,
      statusCounts,
      countries,
      countriesActive: countries.length,
      emergency,
      filteredTotal,
      total: layerData.flights.length,
    };
  }, [layerData.flights, selectedFlightCountry, selectedFlightStatus]);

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
      key: "aviation",
      title: "Aviation",
      dotColor: "bg-sky-400",
      accentColor: "#38bdf8",
      railIcon: Plane,
      maxHeight: 360,
      items: AVIATION_ITEMS.map((item) => {
        const meta = FLIGHT_CATEGORY_META[item.category];
        return {
          id: item.id,
          title: item.title,
          description: item.description,
          icon: (
            <span className="flex h-3.5 w-3.5 items-center justify-center">
              <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
            </span>
          ),
          count: layerLoading.flights
            ? "..."
            : aviationStats.counts[item.category].toLocaleString(),
        };
      }),
    },
    {
      key: "events",
      title: "Live Events",
      dotColor: "bg-red-400",
      accentColor: "#f87171",
      railIcon: Radio,
      maxHeight: 320,
      items: [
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
          description: "25k+ Global · HLS/MP4/Live",
          icon: <Video className="h-3.5 w-3.5 text-emerald-400" />,
          count: layerData.cctv.length,
        },
        {
          id: "cctv_previews",
          title: "Live Previews",
          description: "City-zoom floating feeds",
          icon: <Camera className="h-3.5 w-3.5 text-amber-300" />,
          count: activeLayers.cctv_previews ? "LIVE" : "OFF",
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
    count: number | string;
    activeClass: string;
  }[] = [
    {
      id: "cctv",
      label: "Live CCTV Cameras",
      icon: Video,
      count: layerData.cctv.length,
      activeClass: "border-emerald-400/60 bg-emerald-500/20 text-emerald-300",
    },
    {
      id: "cctv_previews",
      label: "CCTV Live Previews",
      icon: Camera,
      count: activeLayers.cctv_previews ? "LIVE" : "OFF",
      activeClass: "border-amber-400/60 bg-amber-500/20 text-amber-300",
    },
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

        {onOpenTraveller && (
          <div className="group relative">
            <button
              type="button"
              onClick={onOpenTraveller}
              aria-label="Open Traveller 3D Game View"
              title="Traveller — Explore streets, buildings & railways in 3D"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/15 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.2)] transition hover:border-cyan-300 hover:bg-cyan-500/30 hover:text-cyan-100"
            >
              <Compass className="h-4 w-4" />
            </button>
            <RailTooltip label="Traveller" meta="3D GAME" />
          </div>
        )}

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
                {activeGroup.key === "aviation" && aviationStats.emergency > 0 && (
                  <span
                    className="flex items-center gap-0.5 rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-red-300 ring-1 ring-red-500/40"
                    title="Active emergency squawks (7500/7600/7700)"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                    {aviationStats.emergency}
                  </span>
                )}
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

            {activeGroup.key === "aviation" && (
              <div className="space-y-1.5 border-b border-zinc-800/70 bg-zinc-900/40 px-3 py-2 font-mono text-[10px]">
                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-zinc-200">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          layerLoading.flights
                            ? "animate-ping bg-amber-400"
                            : aviationStats.total === 0
                              ? "animate-pulse bg-amber-400"
                              : "animate-pulse bg-emerald-400"
                        }`}
                      />
                      <span className="truncate font-semibold">
                        {layerLoading.flights
                          ? "Syncing airspace…"
                          : `${aviationStats.filteredTotal.toLocaleString()} / ${aviationStats.total.toLocaleString()}`}
                      </span>
                    </div>
                    <div className={`truncate text-[8.5px] ${flightsError && aviationStats.total === 0 ? "text-amber-300" : "text-zinc-500"}`}>
                      {flightsError && aviationStats.total === 0
                        ? flightsError
                        : `${aviationStats.countriesActive} countries${
                            flightsUpdatedAt
                              ? ` · ${flightsUpdatedAt.slice(11, 19)} UTC`
                              : " · live 30s"
                          }`}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {onRefreshFlights && (
                      <button
                        type="button"
                        onClick={onRefreshFlights}
                        disabled={Boolean(layerLoading.flights)}
                        className="rounded border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
                        title="Refresh live aircraft feeds now"
                      >
                        <RefreshCw className={`h-2.5 w-2.5 ${layerLoading.flights ? "animate-spin" : ""}`} />
                      </button>
                    )}
                    {onSetAviationLayers && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSetAviationLayers(true)}
                          className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300 hover:border-sky-500/50 hover:text-white"
                        >
                          ALL
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetAviationLayers(false)}
                          className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                        >
                          NONE
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Live Country Filter */}
                {onSelectFlightCountry && (
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Filter aircraft by country"
                      value={selectedFlightCountry || ""}
                      onChange={(e) => onSelectFlightCountry(e.target.value || null)}
                      className="w-full rounded border border-zinc-800 bg-zinc-950/90 px-2 py-1 font-mono text-[9.5px] text-zinc-200 focus:border-sky-500/60 focus:outline-none"
                    >
                      <option value="">
                        🌍 All Countries ({aviationStats.countriesActive})
                      </option>
                      {aviationStats.countries.map((c) => (
                        <option key={c.iso2 || c.country} value={c.iso2 || c.country}>
                          {c.flag ? `${c.flag} ` : ""}
                          {c.country} ({c.count.toLocaleString()})
                        </option>
                      ))}
                    </select>
                    {selectedFlightCountry && (
                      <button
                        type="button"
                        onClick={() => onSelectFlightCountry(null)}
                        className="shrink-0 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-[9px] text-zinc-400 hover:text-white"
                        title="Clear country filter"
                      >
                        ×
                      </button>
                    )}
                  </div>
                )}

                {/* Live Running Status Filter Pills */}
                {onSelectFlightStatus && (
                  <div className="flex flex-wrap gap-1">
                    {STATUS_FILTER_PILLS.map((pill) => {
                      const active = selectedFlightStatus === pill.id;
                      const cnt =
                        pill.id === "all"
                          ? aviationStats.total
                          : aviationStats.statusCounts[pill.id] || 0;
                      if (pill.id !== "all" && pill.id !== "emergency" && cnt === 0 && !active) {
                        return null;
                      }
                      const meta =
                        pill.id === "all" ? null : FLIGHT_STATUS_META[pill.id];
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => onSelectFlightStatus(pill.id)}
                          className={`rounded border px-1.5 py-0.5 text-[8.5px] font-semibold transition ${
                            active
                              ? meta
                                ? meta.activeClass
                                : "border-sky-400/70 bg-sky-500/20 text-sky-100"
                              : "border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                          }`}
                        >
                          {pill.label}{" "}
                          <span className="opacity-75">
                            {cnt > 999 ? `${(cnt / 1000).toFixed(1)}k` : cnt}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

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
