import React, { useState } from "react";
import { Layers, Activity, Satellite, ChevronRight, ChevronLeft } from "lucide-react";

export default function LayerPanel({
  activeLayers,
  onToggleLayer,
  layerCounts,
  globeSkin,
  onChangeGlobeSkin,
}) {
  const [open, setOpen] = useState(false);

  const items = [
    {
      id: "earthquakes",
      label: "USGS Earthquakes (M4.5+)",
      icon: Activity,
      count: layerCounts.earthquakes || 0,
      color: "text-amber-400",
    },
    {
      id: "satellites",
      label: "ISS Live Satellite",
      icon: Satellite,
      count: layerCounts.satellites || 0,
      color: "text-[#00f0ff]",
    },
  ];

  return (
    <div className="fixed right-4 top-12 z-[1000] flex flex-col items-end font-mono">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="cyber-panel flex items-center gap-2 rounded-lg px-3 py-1.5 text-[11px] font-bold tracking-wider text-slate-100 transition hover:brightness-125"
      >
        <Layers className="cyber-accent h-3.5 w-3.5" />
        OSINT LAYERS
        {open ? (
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
        ) : (
          <ChevronLeft className="h-3.5 w-3.5 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="cyber-panel mt-2 w-[250px] space-y-2.5 rounded-xl p-3 text-[11px]">
          <div className="text-[9px] uppercase tracking-wider text-slate-500">
            LIVE DATA FEEDS (FREE)
          </div>

          {items.map((item) => {
            const Icon = item.icon;
            const active = Boolean(activeLayers[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onToggleLayer(item.id)}
                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 transition ${
                  active
                    ? "cyber-accent-bg"
                    : "border-slate-800 bg-[#050912]/70 text-slate-300 hover:border-slate-600"
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${item.color}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="ml-2 text-[9px] font-bold">
                  {active ? `${item.count}` : "OFF"}
                </span>
              </button>
            );
          })}

          <div className="border-t border-slate-800 pt-2">
            <div className="mb-1.5 text-[9px] uppercase tracking-wider text-slate-500">
              GLOBE SURFACE
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {["day", "night"].map((skin) => (
                <button
                  key={skin}
                  type="button"
                  onClick={() => onChangeGlobeSkin(skin)}
                  className={`rounded border py-1 text-[10px] font-bold uppercase transition ${
                    globeSkin === skin
                      ? "cyber-accent-bg"
                      : "border-slate-800 text-slate-400 hover:border-slate-600"
                  }`}
                >
                  {skin}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
