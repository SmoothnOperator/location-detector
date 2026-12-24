import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  Anchor,
  Building2,
  Cable,
  ChevronDown,
  CloudSun,
  Flame,
  GitBranch,
  Moon,
  Newspaper,
  Plane,
  Radar,
  Satellite,
  Sun,
} from "lucide-react";

const springSnappy = { type: "spring", stiffness: 360, damping: 32 };

export default function RightLayersDeck({
  activeLayers,
  layerData,
  layerLoading,
  onToggleLayer,
  heatmapCount,
  confidenceArcCount,
  globeSkin,
  onChangeGlobeSkin,
}) {
  const [openGroups, setOpenGroups] = useState({
    events: true,
    infra: true,
    overlays: true,
  });

  const toggleGroup = (key) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const groups = [
    {
      key: "events",
      title: "Live Events",
      dotColor: "bg-red-400",
      items: [
        {
          id: "flights",
          label: "Live Flights",
          sub: "OpenSky",
          icon: Plane,
          count: layerData.flights.length,
          accent: "text-sky-300",
        },
        {
          id: "wildfires",
          label: "Wildfires & Events",
          sub: "NASA EONET",
          icon: Flame,
          count: layerData.wildfires.length,
          accent: "text-red-400",
        },
        {
          id: "earthquakes",
          label: "Earthquakes (M4.5+)",
          sub: "USGS 24h",
          icon: Activity,
          count: layerData.earthquakes.length,
          accent: "text-amber-400",
        },
        {
          id: "news",
          label: "Global Incidents",
          sub: "GDELT / USGS",
          icon: Newspaper,
          count: layerData.news.length,
          accent: "text-purple-400",
        },
      ],
    },
    {
      key: "infra",
      title: "Space & Infra",
      dotColor: "bg-sky-400",
      items: [
        {
          id: "satellites",
          label: "Satellites",
          sub: "ISS + 6 orbits",
          icon: Satellite,
          count: layerData.satellites.length,
          accent: "text-sky-400",
        },
        {
          id: "cables",
          label: "Submarine Cables",
          sub: "TeleGeography",
          icon: Cable,
          count: layerData.cables.length,
          accent: "text-cyan-400",
        },
        {
          id: "hubs",
          label: "Airports & Ports",
          sub: "Global hubs",
          icon: Anchor,
          count: layerData.hubs.length,
          accent: "text-teal-400",
        },
        {
          id: "capitals",
          label: "World Capitals",
          sub: "Capitals & TZ",
          icon: Building2,
          count: layerData.capitals.length,
          accent: "text-zinc-200",
        },
      ],
    },
    {
      key: "overlays",
      title: "Overlays & View",
      dotColor: "bg-emerald-400",
      items: [
        {
          id: "solarTerminator",
          label: "Solar Shadow",
          sub: "UTC terminator",
          icon: CloudSun,
          count: "LIVE",
          accent: "text-amber-300",
        },
        {
          id: "heatmap",
          label: "Scan Heatmap",
          sub: "Saved scans",
          icon: Radar,
          count: heatmapCount,
          accent: "text-emerald-400",
        },
        {
          id: "confidenceArcs",
          label: "Confidence Arcs",
          sub: "#1 → #K links",
          icon: GitBranch,
          count: confidenceArcCount,
          accent: "text-sky-400",
        },
      ],
    },
  ];

  return (
    <div className="slim-scroll fixed right-3 top-14 bottom-44 z-[1000] flex w-[252px] flex-col gap-2.5 overflow-y-auto pr-0.5">
      {groups.map((group) => {
        const isOpen = openGroups[group.key];
        const activeCount = group.items.filter((i) => activeLayers[i.id]).length;

        return (
          <motion.section
            key={group.key}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={springSnappy}
            className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/92 shadow-xl"
          >
            {/* Split card header */}
            <button
              type="button"
              onClick={() => toggleGroup(group.key)}
              className="flex w-full items-center justify-between px-3 py-2 text-left transition hover:bg-zinc-900/70"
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
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden border-t border-zinc-800/80"
                >
                  <div className="space-y-1.5 p-2">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = Boolean(activeLayers[item.id]);
                      const isBusy = Boolean(layerLoading[item.id]);
                      return (
                        <motion.button
                          key={item.id}
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.98 }}
                          type="button"
                          onClick={() => onToggleLayer(item.id)}
                          className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                            active
                              ? "border-sky-500/45 bg-sky-500/10"
                              : "border-zinc-800/90 bg-zinc-900/50 hover:border-zinc-700"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Icon className={`h-3.5 w-3.5 shrink-0 ${item.accent}`} />
                            <div className="min-w-0">
                              <div className="truncate text-[11px] font-medium text-zinc-100">
                                {item.label}
                              </div>
                              <div className="truncate text-[9px] text-zinc-500">
                                {item.sub}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`ml-2 shrink-0 font-mono text-[9px] font-semibold ${
                              active ? "text-sky-300" : "text-zinc-500"
                            }`}
                          >
                            {isBusy ? "..." : active ? item.count : "OFF"}
                          </span>
                        </motion.button>
                      );
                    })}

                    {group.key === "overlays" && (
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        {[
                          { id: "day", label: "Day", icon: Sun },
                          { id: "night", label: "Night", icon: Moon },
                        ].map((s) => {
                          const Icon = s.icon;
                          const active = globeSkin === s.id;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => onChangeGlobeSkin(s.id)}
                              className={`flex items-center justify-center gap-1 rounded-md border py-1 text-[10px] font-medium transition ${
                                active
                                  ? "border-zinc-600 bg-zinc-800 text-zinc-50"
                                  : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                              {s.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        );
      })}
    </div>
  );
}
