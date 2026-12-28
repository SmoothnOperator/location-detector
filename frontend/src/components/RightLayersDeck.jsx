import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Anchor,
  Building2,
  Cable,
  Calendar,
  Check,
  CloudRain,
  CloudSun,
  Flame,
  GitBranch,
  Globe,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  Moon,
  Newspaper,
  Orbit,
  Plane,
  Radar,
  Radio,
  Satellite,
  Search,
  Server,
  Share2,
  ShieldAlert,
  Ship,
  Sparkles,
  Sun,
  Video,
  WifiOff,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { formatFreshness, GIBS_PRODUCTS } from "../utils/liveFeeds.js";

const LAYER_PRESETS = [
  { id: "disasters", label: "Disasters" },
  { id: "airsea", label: "Air & Sea" },
  { id: "infra", label: "Infra & Net" },
  { id: "full", label: "Full OSINT" },
  { id: "clear", label: "Clear" },
];

const BASEMAP_SKINS = [
  { id: "hybrid", label: "Hybrid", fullLabel: "Google Earth Hybrid", icon: Globe },
  { id: "satellite", label: "Sat", fullLabel: "Google Satellite", icon: Satellite },
  { id: "streets", label: "Streets", fullLabel: "Google Maps Streets", icon: MapIcon },
  { id: "day", label: "Relief", fullLabel: "3D Relief Day", icon: Sun },
  { id: "night", label: "Night", fullLabel: "Night Lights", icon: Moon },
];

function RailTooltip({ label, meta }) {
  return (
    <span className="pointer-events-none absolute right-11 top-1/2 z-[1200] flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded border border-white/10 bg-[#0b0f17]/95 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-slate-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
      <span>{label}</span>
      {meta != null && meta !== "" && <span className="text-sky-300">{meta}</span>}
    </span>
  );
}

export default function RightLayersDeck({
  activeLayers,
  layerData,
  layerMeta = {},
  layerLoading,
  layerOpacities = {},
  onChangeOpacity,
  onToggleLayer,
  onApplyPreset,
  aisConfigured = false,
  heatmapCount,
  confidenceArcCount,
  globeSkin,
  onChangeGlobeSkin,
  mapMode = "3d",
  onChangeMapMode = null,
  onCopyShareUrl = null,
  shareCopied = false,
  rainFrameCount = 0,
  gibsProduct,
  gibsDate,
  onChangeGibsProduct,
  onChangeGibsDate,
  gdeltTheme = "all",
  gdeltMinCount = 1,
  onChangeGdeltFilter,
}) {
  const [openPanel, setOpenPanel] = useState(null);
  const [filterText, setFilterText] = useState("");

  useEffect(() => {
    if (!openPanel) return;
    const onKey = (e) => {
      if (e.key === "Escape") setOpenPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPanel]);

  const togglePanel = (key) => {
    setOpenPanel((prev) => (prev === key ? null : key));
  };

  const groups = useMemo(
    () => [
      {
        key: "events",
        title: "Live Events & Weather",
        dotColor: "bg-red-400",
        railIcon: Radio,
        items: [
          {
            id: "flights",
            title: "Live Flights",
            description: "Server OpenSky + adsb.lol",
            icon: <Plane className="h-3.5 w-3.5 text-sky-300" />,
            count: (layerData.flights || []).length,
            hasOpacity: true,
          },
          {
            id: "mil_flights",
            title: "Military ADS-B",
            description: "adsb.lol reg & aircraft type",
            icon: <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />,
            count: (layerData.mil_flights || []).length,
            hasOpacity: true,
          },
          {
            id: "metar",
            title: "Airport METAR",
            description: "OurAirports + AviationWeather",
            icon: <Wind className="h-3.5 w-3.5 text-emerald-300" />,
            count: (layerData.metar || []).length,
            hasOpacity: true,
          },
          {
            id: "wildfires",
            title: "Wildfires & Events",
            description: "NASA EONET + FIRMS",
            icon: <Flame className="h-3.5 w-3.5 text-red-400" />,
            count: (layerData.wildfires || []).length,
            hasOpacity: true,
          },
          {
            id: "disasters",
            title: "Global Disasters",
            description: "GDACS + ReliefWeb API v2",
            icon: <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />,
            count: (layerData.disasters || []).length,
            hasOpacity: true,
          },
          {
            id: "earthquakes",
            title: "Earthquakes (M4.5+)",
            description: "USGS 24h",
            icon: <Activity className="h-3.5 w-3.5 text-amber-400" />,
            count: (layerData.earthquakes || []).length,
            hasOpacity: true,
          },
          {
            id: "news",
            title: "Global Event Spikes",
            description: "GDELT 2.0 GEO (deduped)",
            icon: <Newspaper className="h-3.5 w-3.5 text-purple-400" />,
            count: (layerData.news || []).length,
            hasOpacity: true,
          },
          {
            id: "outages",
            title: "Internet Outages",
            description: "Cloudflare Radar + IODA",
            icon: <WifiOff className="h-3.5 w-3.5 text-rose-400" />,
            count: (layerData.outages || []).length,
            hasOpacity: true,
          },
          {
            id: "cctv",
            title: "CCTV Cams",
            description: "Public webcam directory",
            icon: <Video className="h-3.5 w-3.5 text-emerald-400" />,
            count: (layerData.cctv || []).length,
          },
        ],
      },
      {
        key: "infra",
        title: "Space, Sea & Infra",
        dotColor: "bg-sky-400",
        railIcon: Orbit,
        items: [
          {
            id: "countries",
            title: "Countries (250)",
            description: "World Bank + stats",
            icon: <Globe className="h-3.5 w-3.5 text-violet-400" />,
            count: (layerData.countries || []).length,
          },
          {
            id: "cities",
            title: "World Cities",
            description: "GeoNames / Natural Earth",
            icon: <Building2 className="h-3.5 w-3.5 text-sky-200" />,
            count: (layerData.cities || []).length,
          },
          {
            id: "satellites",
            title: "Satellites (SGP4)",
            description: "ISS + Worker orbital track",
            icon: <Satellite className="h-3.5 w-3.5 text-sky-400" />,
            count: (layerData.satellites || []).length,
          },
          {
            id: "space_weather",
            title: "Aurora & Space Wx",
            description: "NOAA SWPC OVATION",
            icon: <Sparkles className="h-3.5 w-3.5 text-emerald-300" />,
            count: (layerData.space_weather || []).length,
            hasOpacity: true,
          },
          {
            id: "maritime",
            title: "Maritime Lanes",
            description: aisConfigured ? "AIS ready · Chokepoints" : "Chokepoints + LOCODE",
            icon: <Ship className="h-3.5 w-3.5 text-teal-300" />,
            count: (layerData.maritime || []).length,
          },
          {
            id: "cables",
            title: "Submarine Cables",
            description: "TeleGeography (CC BY-NC-SA)",
            icon: <Cable className="h-3.5 w-3.5 text-cyan-400" />,
            count: (layerData.cables || []).length,
            hasOpacity: true,
          },
          {
            id: "landing_points",
            title: "Cable Landings",
            description: "TeleGeography stations",
            icon: <Radio className="h-3.5 w-3.5 text-cyan-300" />,
            count: (layerData.landing_points || []).length,
          },
          {
            id: "ixps",
            title: "IXPs & Facilities",
            description: "PeeringDB global",
            icon: <Server className="h-3.5 w-3.5 text-violet-300" />,
            count: (layerData.ixps || []).length,
          },
          {
            id: "power_plants",
            title: "Power Plants",
            description: "WRI Global GPPD",
            icon: <Zap className="h-3.5 w-3.5 text-yellow-300" />,
            count: (layerData.power_plants || []).length,
          },
          {
            id: "hubs",
            title: "Airports & Ports",
            description: "OurAirports + UN/LOCODE",
            icon: <Anchor className="h-3.5 w-3.5 text-teal-400" />,
            count: (layerData.hubs || []).length,
          },
          {
            id: "capitals",
            title: "World Capitals",
            description: "Capitals & IANA TZ",
            icon: <Building2 className="h-3.5 w-3.5 text-slate-200" />,
            count: (layerData.capitals || []).length,
          },
        ],
      },
      {
        key: "overlays",
        title: "Earth Obs & Overlays",
        dotColor: "bg-emerald-400",
        railIcon: Layers,
        items: [
          {
            id: "nasa_gibs",
            title: "Daily Satellite (GIBS)",
            description: "NASA EOSDIS WMTS tiles",
            icon: <Satellite className="h-3.5 w-3.5 text-amber-300" />,
            staticMeta: gibsDate === "latest" ? "LATEST" : gibsDate,
            hasOpacity: true,
          },
          {
            id: "rainRadar",
            title: "Rain Radar (Past 2h)",
            description: "RainViewer Univ. Blue (Z≤7)",
            icon: <CloudRain className="h-3.5 w-3.5 text-blue-400" />,
            staticMeta: rainFrameCount > 0 ? `${rainFrameCount}f` : "LIVE",
            hasOpacity: true,
          },
          {
            id: "weather_grid",
            title: "Wind Vectors",
            description: "Open-Meteo live",
            icon: <Wind className="h-3.5 w-3.5 text-sky-300" />,
            count: (layerData.weather_grid || []).length,
          },
          {
            id: "air_quality",
            title: "Air Quality (AQI)",
            description: "Open-Meteo PM2.5",
            icon: <CloudSun className="h-3.5 w-3.5 text-lime-300" />,
            count: (layerData.air_quality || []).length,
          },
          {
            id: "solarTerminator",
            title: "Solar Shadow Overlay",
            description: "UTC twilight terminator",
            icon: <CloudSun className="h-3.5 w-3.5 text-amber-300" />,
            staticMeta: "LIVE",
          },
          {
            id: "heatmap",
            title: "Scan Heatmap",
            description: "Saved scans",
            icon: <Radar className="h-3.5 w-3.5 text-emerald-400" />,
            count: heatmapCount,
          },
          {
            id: "earthLabels",
            title: "Borders & Labels",
            description: "Google Hybrid labels / Relief vectors",
            icon: <Globe className="h-3.5 w-3.5 text-sky-300" />,
            staticMeta: "BASE",
          },
          {
            id: "confidenceArcs",
            title: "Confidence Arcs",
            description: "#1 → #K candidate links",
            icon: <GitBranch className="h-3.5 w-3.5 text-sky-400" />,
            count: confidenceArcCount,
          },
        ],
      },
    ],
    [layerData, aisConfigured, gibsDate, rainFrameCount, heatmapCount, confidenceArcCount]
  );

  const quickLayerButtons = [
    {
      id: "countries",
      label: "Countries (250)",
      icon: Globe,
      count: (layerData.countries || []).length,
      activeClass: "border-violet-400/50 bg-violet-500/20 text-violet-300",
    },
    {
      id: "satellites",
      label: "Satellites",
      icon: Satellite,
      count: (layerData.satellites || []).length,
      activeClass: "border-sky-400/50 bg-sky-500/20 text-sky-300",
    },
    {
      id: "maritime",
      label: "Maritime Lanes",
      icon: Ship,
      count: (layerData.maritime || []).length,
      activeClass: "border-teal-400/50 bg-teal-500/20 text-teal-300",
    },
    {
      id: "cables",
      label: "Submarine Cables",
      icon: Cable,
      count: (layerData.cables || []).length,
      activeClass: "border-cyan-400/50 bg-cyan-500/20 text-cyan-300",
    },
    {
      id: "hubs",
      label: "Airports & Ports",
      icon: Anchor,
      count: (layerData.hubs || []).length,
      activeClass: "border-teal-400/50 bg-teal-500/20 text-teal-300",
    },
    {
      id: "capitals",
      label: "World Capitals",
      icon: Building2,
      count: (layerData.capitals || []).length,
      activeClass: "border-white/30 bg-white/15 text-slate-100",
    },
  ];

  const allItemsFlat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const activeChips = useMemo(
    () =>
      allItemsFlat.filter(
        (it) => activeLayers[it.id] && it.id !== "earthLabels" && it.id !== "confidenceArcs"
      ),
    [allItemsFlat, activeLayers]
  );

  const activeGroup = groups.find((g) => g.key === openPanel) || null;
  const needle = filterText.trim().toLowerCase();

  const currentSkinMeta =
    BASEMAP_SKINS.find((s) => s.id === globeSkin) || BASEMAP_SKINS[0];
  const CurrentSkinIcon = currentSkinMeta.icon;
  const cycleSkin = () => {
    const idx = BASEMAP_SKINS.findIndex((s) => s.id === globeSkin);
    const next = BASEMAP_SKINS[(idx + 1) % BASEMAP_SKINS.length];
    onChangeGlobeSkin?.(next.id);
  };

  const renderLayerCard = (item) => {
    const isOn = Boolean(activeLayers[item.id]);
    const isBusy = Boolean(layerLoading[item.id]);
    const meta = layerMeta[item.id] || {};
    const statusDot = isBusy
      ? "bg-sky-400 animate-pulse"
      : meta.status === "degraded" || meta.rateLimited
      ? "bg-amber-400"
      : meta.cached
      ? "bg-sky-400"
      : "bg-emerald-400";
    const freshness = isOn
      ? meta.rateLimited
        ? "Rate-limited"
        : meta.cached && meta.fetchedAt
        ? `Cached · ${formatFreshness(meta.fetchedAt)}`
        : meta.fetchedAt
        ? formatFreshness(meta.fetchedAt)
        : ""
      : "";
    const rightLabel = isBusy
      ? "..."
      : !isOn
      ? "OFF"
      : item.staticMeta
      ? item.staticMeta
      : String(item.count);

    return (
      <div
        key={item.id}
        className={`rounded-lg border transition ${
          isOn
            ? "border-sky-400/35 bg-sky-500/[0.08]"
            : "border-white/[0.05] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]"
        }`}
      >
        <button
          type="button"
          onClick={() => onToggleLayer(item.id)}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0">{item.icon}</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[11px] font-medium text-slate-100">
                  {item.title}
                </span>
                {isOn && (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot}`}
                    title={meta.status || "live"}
                  />
                )}
              </div>
              <div className="truncate text-[10px] text-slate-400">
                {freshness ? `${item.description} · ${freshness}` : item.description}
              </div>
            </div>
          </div>
          <span
            className={`shrink-0 font-mono text-[10px] font-semibold ${
              isOn ? "text-sky-200" : "text-slate-400"
            }`}
          >
            {rightLabel}
          </span>
        </button>

        {isOn && item.hasOpacity && onChangeOpacity && (
          <div className="flex items-center gap-2 border-t border-white/[0.06] px-2.5 py-1">
            <span className="font-mono text-[9px] text-slate-400">Opacity</span>
            <input
              type="range"
              min="0.15"
              max="1"
              step="0.05"
              value={layerOpacities[item.id] ?? 0.85}
              onChange={(e) => onChangeOpacity(item.id, Number(e.target.value))}
              className="h-1 flex-1 accent-sky-400"
            />
            <span className="w-7 text-right font-mono text-[9px] text-slate-300">
              {Math.round((layerOpacities[item.id] ?? 0.85) * 100)}%
            </span>
          </div>
        )}

        {isOn && item.id === "nasa_gibs" && (
          <div className="space-y-1.5 border-t border-white/[0.06] px-2.5 py-2">
            <select
              value={gibsProduct}
              onChange={(e) => onChangeGibsProduct?.(e.target.value)}
              className="w-full rounded border border-white/10 bg-[#070b13] px-1.5 py-1 text-[10px] text-slate-200 outline-none"
            >
              {GIBS_PRODUCTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              <Calendar className="h-3 w-3 shrink-0 text-amber-300" />
              <input
                type="date"
                value={gibsDate === "latest" ? "" : gibsDate}
                onChange={(e) => onChangeGibsDate?.(e.target.value || "latest")}
                className="min-w-0 flex-1 rounded border border-white/10 bg-[#070b13] px-1.5 py-0.5 font-mono text-[10px] text-slate-200 outline-none"
              />
              <button
                type="button"
                onClick={() => onChangeGibsDate?.("latest")}
                className="rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:text-white"
              >
                Latest
              </button>
            </div>
          </div>
        )}

        {isOn && item.id === "news" && (
          <div className="flex items-center gap-1.5 border-t border-white/[0.06] px-2.5 py-1.5">
            <select
              value={gdeltTheme}
              onChange={(e) =>
                onChangeGdeltFilter?.({
                  theme: e.target.value,
                  minCount: gdeltMinCount,
                })
              }
              className="min-w-0 flex-1 rounded border border-white/10 bg-[#070b13] px-1.5 py-0.5 text-[10px] text-slate-200 outline-none"
            >
              <option value="all">Theme: All Events</option>
              <option value="protest">Protests / Unrest</option>
              <option value="conflict">Conflict / Security</option>
              <option value="disaster">Natural Disasters</option>
              <option value="aviation">Aviation / Airspace</option>
            </select>
            <select
              value={gdeltMinCount}
              onChange={(e) =>
                onChangeGdeltFilter?.({
                  theme: gdeltTheme,
                  minCount: Number(e.target.value),
                })
              }
              className="rounded border border-white/10 bg-[#070b13] px-1.5 py-0.5 font-mono text-[10px] text-slate-200 outline-none"
              title="Minimum mention count (noise filter)"
            >
              <option value={1}>≥1</option>
              <option value={5}>≥5</option>
              <option value={15}>≥15</option>
            </select>
          </div>
        )}

        {isOn && meta.notice && (
          <div className="border-t border-white/[0.06] bg-amber-500/10 px-2.5 py-1 text-[9.5px] leading-snug text-amber-200">
            {meta.notice}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Floating OSIRIS-style right-side vertical pill rail anchored top-[58px] (un-transformed so flyouts/tooltips never clip) */}
      <aside
        aria-label="OSINT layer controls"
        className="fixed right-2.5 top-[58px] z-[1005] flex flex-col items-center gap-1 overflow-visible rounded-full border border-white/10 bg-[#0b0f17]/85 p-1 shadow-2xl backdrop-blur-md"
      >
        {/* Group 1: Category drawers (Presets, Live Events, Space & Infra, Overlays & View) */}
        <div className="group relative">
          <button
            type="button"
            onClick={() => togglePanel("presets")}
            aria-expanded={openPanel === "presets"}
            aria-label="Presets & Filter"
            title="Presets & Active Layers Filter"
            className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
              openPanel === "presets"
                ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                : "border-white/15 bg-white/[0.05] text-slate-200 hover:border-white/25 hover:bg-white/10 hover:text-white"
            }`}
          >
            <LayoutGrid className="h-4 w-4" />
            {activeChips.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[8px] font-bold leading-none text-slate-950 shadow">
                {activeChips.length}
              </span>
            )}
            {openPanel === "presets" && (
              <span className="absolute -right-[5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
            )}
          </button>
          <RailTooltip
            label="Presets & Search"
            meta={activeChips.length > 0 ? `${activeChips.length} ON` : undefined}
          />
        </div>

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
                    ? "border-white/15 bg-white/10 text-slate-100 hover:border-sky-400/40 hover:bg-sky-500/15"
                    : "border-transparent text-slate-400 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                {activeCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[8px] font-bold leading-none text-slate-950 shadow">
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
                    : "border-transparent text-slate-400 hover:bg-white/10 hover:text-white"
                } ${isBusy ? "animate-pulse" : ""}`}
              >
                <Icon className="h-4 w-4" />
                {isActive && (
                  <span className="absolute -right-[5px] top-1/2 h-3 w-[2px] -translate-y-1/2 rounded-full bg-sky-400" />
                )}
              </button>
              <RailTooltip
                label={btn.label}
                meta={isActive ? `${btn.count || "ON"}` : "OFF"}
              />
            </div>
          );
        })}

        <div className="my-0.5 h-px w-4 bg-white/10" aria-hidden="true" />

        {/* Group 3: Quick Share, 2D/3D Projection, Basemap cycler */}
        {onCopyShareUrl && (
          <div className="group relative">
            <button
              type="button"
              onClick={onCopyShareUrl}
              aria-label="Share active layers URL"
              title="Copy shareable URL with active layers"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-slate-400 transition hover:bg-white/10 hover:text-sky-300"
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

        {onChangeMapMode && (
          <div className="group relative">
            <button
              type="button"
              onClick={() => onChangeMapMode(mapMode === "3d" ? "2d" : "3d")}
              aria-label={`Switch to ${mapMode === "3d" ? "2D" : "3D"} view`}
              title={`Current: ${mapMode.toUpperCase()} — click to switch`}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] font-mono text-[9px] font-bold text-slate-100 transition hover:border-white/25 hover:bg-white/10"
            >
              {mapMode.toUpperCase()}
            </button>
            <RailTooltip label={mapMode === "3d" ? "3D Globe" : "2D Map"} meta="SWITCH" />
          </div>
        )}

        <div className="group relative">
          <button
            type="button"
            onClick={cycleSkin}
            aria-label={`Basemap: ${currentSkinMeta.fullLabel}`}
            title={`${currentSkinMeta.fullLabel} (click to cycle basemap)`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-sky-300 transition hover:bg-white/10 hover:text-white"
          >
            <CurrentSkinIcon className="h-4 w-4" />
          </button>
          <RailTooltip label={currentSkinMeta.fullLabel} meta="CYCLE" />
        </div>
      </aside>

      {/* Expandable Flyout Drawer anchored at top-[58px] right-[58px] */}
      <AnimatePresence mode="wait">
        {openPanel === "presets" && (
          <motion.div
            key="panel-presets"
            role="region"
            aria-label="Layer presets and search"
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.16 }}
            className="slate-glass-panel fixed right-[58px] top-[58px] z-[1006] flex max-h-[calc(100vh-76px)] w-[292px] max-w-[calc(100vw-72px)] flex-col overflow-hidden rounded-2xl p-3"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-200">
                Presets &amp; Layers
              </span>
              <button
                type="button"
                onClick={() => setOpenPanel(null)}
                className="rounded-md p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                aria-label="Close presets"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 focus-within:border-sky-400/50">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search any layer or source..."
                className="w-full bg-transparent text-[11px] text-slate-100 placeholder-slate-400 outline-none"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText("")}
                  className="text-slate-400 hover:text-white"
                  title="Clear filter"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {needle ? (
              <div className="slim-scroll max-h-[55vh] space-y-1 overflow-y-auto pr-0.5">
                {allItemsFlat
                  .filter(
                    (i) =>
                      i.title.toLowerCase().includes(needle) ||
                      i.description.toLowerCase().includes(needle)
                  )
                  .map(renderLayerCard)}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {LAYER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyPreset?.(preset.id)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        preset.id === "clear"
                          ? "border-white/10 bg-white/[0.03] text-slate-300 hover:border-rose-400/40 hover:text-rose-300"
                          : "border-white/10 bg-white/[0.05] text-slate-200 hover:border-sky-400/45 hover:bg-sky-500/10 hover:text-sky-200"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {activeChips.length > 0 && (
                  <div className="mt-2.5 space-y-1 border-t border-white/10 pt-2">
                    <div className="font-mono text-[9px] uppercase tracking-wider text-slate-400">
                      Active ({activeChips.length})
                    </div>
                    <div className="slim-scroll flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                      {activeChips.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => onToggleLayer(chip.id)}
                          title={`Click to disable ${chip.title}`}
                          className="flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] text-sky-200 transition hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-200"
                        >
                          <span className="max-w-[100px] truncate">{chip.title}</span>
                          <X className="h-2.5 w-2.5 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </motion.div>
        )}

        {activeGroup && (
          <motion.section
            key={`panel-${activeGroup.key}`}
            role="region"
            aria-label={activeGroup.title}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.16 }}
            className="slate-glass-panel fixed right-[58px] top-[58px] z-[1006] flex max-h-[calc(100vh-76px)] w-[292px] max-w-[calc(100vw-72px)] flex-col overflow-hidden rounded-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2.5">
              <span className="flex items-center gap-2">
                <span className={`h-1.5 w-1.5 rounded-full ${activeGroup.dotColor}`} />
                <span className="text-[11px] font-semibold tracking-wide text-slate-100">
                  {activeGroup.title}
                </span>
              </span>
              <div className="flex items-center gap-1.5">
                {(() => {
                  const cnt = activeGroup.items.filter((i) => activeLayers[i.id]).length;
                  return cnt > 0 ? (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300 ring-1 ring-sky-400/30">
                      {cnt} ON
                    </span>
                  ) : null;
                })()}
                <button
                  type="button"
                  onClick={() => setOpenPanel(null)}
                  className="rounded-md p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                  aria-label={`Close ${activeGroup.title}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="shrink-0 border-b border-white/[0.06] px-2.5 py-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 focus-within:border-sky-400/50">
                <Search className="h-3 w-3 shrink-0 text-slate-400" />
                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder={`Filter ${activeGroup.title.toLowerCase()}...`}
                  className="w-full bg-transparent text-[11px] text-slate-100 placeholder-slate-400 outline-none"
                />
                {filterText && (
                  <button
                    type="button"
                    onClick={() => setFilterText("")}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="slim-scroll flex-1 space-y-1 overflow-y-auto p-2.5">
              {(needle
                ? activeGroup.items.filter(
                    (i) =>
                      i.title.toLowerCase().includes(needle) ||
                      i.description.toLowerCase().includes(needle)
                  )
                : activeGroup.items
              ).map(renderLayerCard)}
            </div>

            {activeGroup.key === "overlays" && (
              <div className="shrink-0 space-y-1.5 border-t border-white/10 px-2.5 pb-2.5 pt-2">
                <div className="grid grid-cols-5 gap-1">
                  {BASEMAP_SKINS.map((s) => {
                    const Icon = s.icon;
                    const active = globeSkin === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onChangeGlobeSkin?.(s.id)}
                        title={s.fullLabel}
                        className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border py-1 text-[9px] font-medium transition ${
                          active
                            ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                            : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:text-white"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{s.label}</span>
                      </button>
                    );
                  })}
                </div>
                {onChangeMapMode && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      { id: "2d", label: "2D Map" },
                      { id: "3d", label: "3D Globe" },
                    ].map((m) => {
                      const active = mapMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onChangeMapMode(m.id)}
                          className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 font-mono text-[10px] font-semibold transition ${
                            active
                              ? "border-white/25 bg-white/15 text-white"
                              : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:text-white"
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
