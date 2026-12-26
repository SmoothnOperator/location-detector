import React, { useMemo, useState } from "react";
import {
  Activity,
  Anchor,
  Building2,
  Cable,
  Calendar,
  ChevronDown,
  CloudRain,
  CloudSun,
  Flame,
  GitBranch,
  Globe,
  Map as MapIcon,
  Moon,
  Newspaper,
  Plane,
  Radar,
  Radio,
  Satellite,
  Search,
  Server,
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
  rainFrameCount = 0,
  gibsProduct,
  gibsDate,
  onChangeGibsProduct,
  onChangeGibsDate,
  gdeltTheme = "all",
  gdeltMinCount = 1,
  onChangeGdeltFilter,
  onClose = null,
}) {
  const [filterText, setFilterText] = useState("");
  const [openGroups, setOpenGroups] = useState({
    events: true,
    infra: true,
    overlays: true,
  });

  const toggleGroup = (key) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const groups = useMemo(
    () => [
      {
        key: "events",
        title: "Live Events & Weather",
        dotColor: "bg-red-400",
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
            description: "Basemap labels / vectors",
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

  const allItemsFlat = useMemo(
    () => groups.flatMap((g) => g.items),
    [groups]
  );
  const activeChips = useMemo(
    () =>
      allItemsFlat.filter(
        (it) => activeLayers[it.id] && it.id !== "earthLabels" && it.id !== "confidenceArcs"
      ),
    [allItemsFlat, activeLayers]
  );

  const needle = filterText.trim().toLowerCase();

  return (
    <aside
      aria-label="OSINT Layers Panel"
      className="slim-scroll slate-glass-panel fixed right-2 left-[60px] top-14 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[1015] flex flex-col gap-2.5 overflow-y-auto rounded-2xl p-2.5 sm:left-auto sm:right-3 sm:w-[276px]"
    >
      {/* Header + Filter + Presets */}
      <div className="shrink-0 space-y-2 border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
            OSINT Data Layers
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              title="Close layers drawer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Filter Search */}
        <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 focus-within:border-sky-400/50">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter layers or sources..."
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

        {/* Presets */}
        <div className="grid grid-cols-3 gap-1">
          {LAYER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset?.(preset.id)}
              className={`rounded-lg border px-1.5 py-1 text-[10px] font-medium transition ${
                preset.id === "clear"
                  ? "border-white/10 bg-white/[0.03] text-slate-300 hover:border-rose-400/40 hover:text-rose-300"
                  : "border-white/10 bg-white/[0.04] text-slate-200 hover:border-sky-400/45 hover:bg-sky-500/10 hover:text-sky-200"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Active Layers Chip Strip */}
        {activeChips.length > 0 && (
          <div className="space-y-1 pt-0.5">
            <div className="font-mono text-[9px] uppercase tracking-wider text-slate-400">
              Active ({activeChips.length})
            </div>
            <div className="flex flex-wrap gap-1">
              {activeChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onToggleLayer(chip.id)}
                  title={`Click to disable ${chip.title}`}
                  className="flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] text-sky-200 transition hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <span className="max-w-[96px] truncate">{chip.title}</span>
                  <X className="h-2.5 w-2.5 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Flat Groups */}
      <div className="space-y-2">
        {groups.map((group) => {
          const visibleItems = needle
            ? group.items.filter(
                (i) =>
                  i.title.toLowerCase().includes(needle) ||
                  i.description.toLowerCase().includes(needle)
              )
            : group.items;
          if (needle && visibleItems.length === 0) return null;

          const isOpen = needle ? true : openGroups[group.key];
          const activeCount = group.items.filter((i) => activeLayers[i.id]).length;

          return (
            <section key={group.key} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                className="flex w-full items-center justify-between rounded-lg px-1.5 py-1.5 text-left transition hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${group.dotColor}`} />
                  <span className="text-[11px] font-semibold tracking-wide text-slate-100">
                    {group.title}
                  </span>
                </span>
                <span className="flex items-center gap-1.5">
                  {activeCount > 0 && (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300">
                      {activeCount}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                      isOpen ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                </span>
              </button>

              {isOpen && (
                <div className="space-y-1">
                  {visibleItems.map((item) => {
                    const isOn = Boolean(activeLayers[item.id]);
                    const isBusy = Boolean(layerLoading[item.id]);
                    const meta = layerMeta[item.id] || {};
                    const statusDot =
                      isBusy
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

                        {/* Per-Layer Opacity Slider */}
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

                        {/* NASA GIBS Date & Product Controls */}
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

                        {/* GDELT 2.0 Theme & Deduplication Controls */}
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

                        {/* Graceful Inline Notice Banner (Rate-limit / Unconfigured Token / CORS Proxy) */}
                        {isOn && meta.notice && (
                          <div className="border-t border-white/[0.06] bg-amber-500/10 px-2.5 py-1 text-[9.5px] leading-snug text-amber-200">
                            {meta.notice}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {group.key === "overlays" && (
                    <div className="grid grid-cols-4 gap-1 pt-1">
                      {[
                        { id: "hybrid", label: "Earth", icon: Globe },
                        { id: "day", label: "Relief", icon: Sun },
                        { id: "streets", label: "Map", icon: MapIcon },
                        { id: "night", label: "Night", icon: Moon },
                      ].map((s) => {
                        const Icon = s.icon;
                        const active = globeSkin === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => onChangeGlobeSkin(s.id)}
                            className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10px] font-medium transition ${
                              active
                                ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                                : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white"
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
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
