"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  Anchor,
  Building2,
  Cable,
  Check,
  ChevronDown,
  CloudRain,
  CloudSun,
  Flame,
  GitBranch,
  Globe,
  Moon,
  Newspaper,
  Plane,
  Radar,
  Satellite,
  Share2,
  Ship,
  Sun,
  Video,
  Wind,
} from "lucide-react";
import AnimatedList from "./reactbits/AnimatedList.jsx";
import type { ActiveLayersMap, LayerDataMap, LayerKey } from "@/types/osint";

const springSnappy = { type: "spring" as const, stiffness: 360, damping: 32 };

const LAYER_PRESETS = [
  { id: "disasters", label: "Disasters" },
  { id: "airsea", label: "Air & Sea" },
  { id: "full", label: "Full OSINT" },
  { id: "clear", label: "Clear" },
] as const;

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
  mapMode: "3d" | "2d";
  onChangeMapMode: (mode: "3d" | "2d") => void;
  rainFrameCount?: number;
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
  mapMode,
  onChangeMapMode,
  rainFrameCount = 0,
}: RightLayersDeckProps) {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    events: true,
    infra: true,
    overlays: true,
  });

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const formatMeta = (id: LayerKey, count: number | string) => {
    if (layerLoading[id]) return "...";
    return activeLayers[id] ? String(count) : "OFF";
  };

  const groups: {
    key: string;
    title: string;
    dotColor: string;
    accentColor: string;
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
      maxHeight: 280,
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
      maxHeight: 310,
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
      maxHeight: 260,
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

  return (
    <div className="slim-scroll fixed right-3 top-14 bottom-3 z-[1005] flex w-[268px] flex-col gap-2 overflow-y-auto pr-0.5">
      {(onApplyPreset || onCopyShareUrl) && (
        <motion.div
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={springSnappy}
          className="shrink-0 rounded-2xl border border-zinc-800/90 bg-zinc-950/95 p-2 shadow-xl"
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">
              Presets
            </span>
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
          </div>
          <div className="grid grid-cols-2 gap-1">
            {LAYER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset?.(preset.id)}
                className={`rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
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

      {groups.map((group) => {
        const isOpen = openGroups[group.key];
        const activeCount = group.items.filter((i) => activeLayers[i.id]).length;
        const listItems = group.items.map((item) => ({
          ...item,
          meta: formatMeta(item.id, item.count),
        }));

        return (
          <motion.section
            key={group.key}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={springSnappy}
            className="shrink-0 overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-950/95 shadow-xl"
          >
            <button
              type="button"
              onClick={() => toggleGroup(group.key)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left transition hover:bg-zinc-900/70"
            >
              <span className="flex items-center gap-2">
                <span className={`h-1.5 w-1.5 rounded-full ${group.dotColor}`} />
                <span className="text-[11px] font-semibold tracking-wide text-zinc-100">
                  {group.title}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                {activeCount > 0 && (
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
                    {activeCount} ON
                  </span>
                )}
                <motion.span
                  animate={{ rotate: isOpen ? 0 : -90 }}
                  transition={{ duration: 0.16 }}
                  className="text-zinc-500"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </motion.span>
              </span>
            </button>

            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="border-t border-zinc-800/80"
                >
                  <AnimatedList
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    items={listItems as any}
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    onItemSelect={(item: any) => onToggleLayer(item.id)}
                    animation="pop"
                    animateOnce
                    frame={false}
                    theme="dark"
                    accentColor={group.accentColor}
                    radius={10}
                    gap={6}
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    width={"100%" as any}
                    maxHeight={group.maxHeight}
                    fadeSize={28}
                    enableArrowNavigation={false}
                    stagger={0.04}
                    renderItem={undefined}
                    style={undefined}
                  />

                  {group.key === "overlays" && (
                    <div className="space-y-1.5 px-2 pb-2.5 pt-0.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: "night", label: "Black & Grey", icon: Moon },
                            { id: "day", label: "Satellite", icon: Sun },
                          ] as const
                        ).map((s) => {
                          const Icon = s.icon;
                          const active = globeSkin === s.id;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => onChangeGlobeSkin(s.id)}
                              className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10px] font-medium transition ${
                                active
                                  ? "border-zinc-500 bg-zinc-800 text-zinc-50"
                                  : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                              {s.label}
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
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        );
      })}
    </div>
  );
}
