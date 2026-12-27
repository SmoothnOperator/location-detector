"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Navigation,
  Plane,
  Search,
  X,
} from "lucide-react";
import { fetchAircraftIntelLive } from "@/lib/liveFeeds";
import { safeHttpUrl, sanitizeText } from "@/lib/security";
import type { AircraftIntel, FlightCategory, FlightItem, FlightStatus } from "@/types/osint";

export const FLIGHT_STATUS_META: Record<
  FlightStatus,
  { label: string; short: string; pillClass: string; activeClass: string }
> = {
  emergency: {
    label: "EMERGENCY",
    short: "EMRG",
    pillClass: "border-red-500 bg-red-600/30 text-red-100",
    activeClass: "border-red-400 bg-red-500/25 text-red-100",
  },
  takeoff: {
    label: "TAKEOFF",
    short: "TKOF",
    pillClass: "border-lime-500/40 bg-lime-500/15 text-lime-200",
    activeClass: "border-lime-400/70 bg-lime-500/25 text-lime-100",
  },
  climbing: {
    label: "CLIMBING",
    short: "CLMB",
    pillClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
    activeClass: "border-emerald-400/70 bg-emerald-500/25 text-emerald-100",
  },
  cruising: {
    label: "CRUISING",
    short: "CRUZ",
    pillClass: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    activeClass: "border-sky-400/70 bg-sky-500/25 text-sky-100",
  },
  descending: {
    label: "DESCENDING",
    short: "DESC",
    pillClass: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    activeClass: "border-amber-400/70 bg-amber-500/25 text-amber-100",
  },
  approach: {
    label: "APPROACH",
    short: "APPR",
    pillClass: "border-orange-500/40 bg-orange-500/15 text-orange-200",
    activeClass: "border-orange-400/70 bg-orange-500/25 text-orange-100",
  },
  holding: {
    label: "HOVERING",
    short: "HOVR",
    pillClass: "border-teal-500/40 bg-teal-500/15 text-teal-200",
    activeClass: "border-teal-400/70 bg-teal-500/25 text-teal-100",
  },
  taxi: {
    label: "TAXIING",
    short: "TAXI",
    pillClass: "border-zinc-500/40 bg-zinc-500/20 text-zinc-200",
    activeClass: "border-zinc-400/70 bg-zinc-600/35 text-zinc-100",
  },
  ground: {
    label: "ON GROUND",
    short: "GND",
    pillClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    activeClass: "border-zinc-400 bg-zinc-700 text-zinc-100",
  },
};

export function iso2ToFlag(iso2?: string | null): string {
  const code = (iso2 || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    0x1f1e6 + code.charCodeAt(0) - 65,
    0x1f1e6 + code.charCodeAt(1) - 65
  );
}

export const FLIGHT_CATEGORY_META: Record<
  FlightCategory,
  { label: string; color: string; badgeClass: string; dotClass: string }
> = {
  commercial: {
    label: "Commercial",
    color: "#38bdf8",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    dotClass: "bg-sky-400",
  },
  private: {
    label: "Private / GA",
    color: "#facc15",
    badgeClass: "border-yellow-500/40 bg-yellow-500/15 text-yellow-200",
    dotClass: "bg-yellow-400",
  },
  jets: {
    label: "Business Jet",
    color: "#fb923c",
    badgeClass: "border-orange-500/40 bg-orange-500/15 text-orange-200",
    dotClass: "bg-orange-400",
  },
  military: {
    label: "Military",
    color: "#ef4444",
    badgeClass: "border-red-500/50 bg-red-500/20 text-red-200",
    dotClass: "bg-red-500",
  },
  cargo: {
    label: "Cargo",
    color: "#a78bfa",
    badgeClass: "border-violet-500/40 bg-violet-500/15 text-violet-200",
    dotClass: "bg-violet-400",
  },
  helicopters: {
    label: "Helicopter",
    color: "#34d399",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
    dotClass: "bg-emerald-400",
  },
};

function degToCardinal(deg?: number): string {
  if (deg == null || !Number.isFinite(deg)) return "—";
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return `${Math.round(((deg % 360) + 360) % 360)}° ${dirs[idx]}`;
}

function latLonToEsriTile(lat: number, lon: number, zoom = 11): string {
  const latClamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const lonClamped = Math.max(-180, Math.min(180, lon));
  const n = 1 << zoom;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lonClamped + 180) / 360) * n)));
  const rad = (latClamped * Math.PI) / 180;
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
    )
  );
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`;
}

interface AircraftIntelModalProps {
  flight: FlightItem | null;
  allFlights: FlightItem[];
  onClose: () => void;
  onSelectFlight: (flight: FlightItem) => void;
}

export default function AircraftIntelModal({
  flight,
  allFlights,
  onClose,
  onSelectFlight,
}: AircraftIntelModalProps) {
  const [intel, setIntel] = useState<AircraftIntel | null>(null);
  const [loading, setLoading] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!flight) {
      setIntel(null);
      setPhotoFailed(false);
      return;
    }
    let cancelled = false;
    setIntel(null);
    setPhotoFailed(false);
    setLoading(true);
    fetchAircraftIntelLive(flight)
      .then((res) => {
        if (!cancelled) setIntel(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [flight?.id, flight?.callsign]);

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (q.length < 2) return [];
    const out: FlightItem[] = [];
    for (const f of allFlights) {
      const hay = `${f.callsign || ""} ${f.id || ""} ${f.registration || ""} ${f.aircraft_type || ""} ${f.country || ""}`.toUpperCase();
      if (hay.includes(q)) {
        out.push(f);
        if (out.length >= 6) break;
      }
    }
    return out;
  }, [query, allFlights]);

  if (!flight) return null;

  const live = intel?.live || flight;
  const cat: FlightCategory = (live.category || flight.category || "commercial") as FlightCategory;
  const meta = FLIGHT_CATEGORY_META[cat] || FLIGHT_CATEGORY_META.commercial;
  const isEmergency = Boolean(live.emergency || flight.emergency);
  const statusKey: FlightStatus = isEmergency
    ? "emergency"
    : ((live.status || flight.status || (live.on_ground ? "ground" : "cruising")) as FlightStatus);
  const statusMeta = FLIGHT_STATUS_META[statusKey] || FLIGHT_STATUS_META.cruising;
  const statusLabel = sanitizeText(live.status_label || flight.status_label || statusMeta.label, 24);
  const countryName = sanitizeText(
    intel?.aircraft?.country || flight.country || live.country || "",
    80
  );
  const countryIso = sanitizeText(
    intel?.aircraft?.country_iso || flight.country_iso || live.country_iso || "",
    4
  );
  const countryFlag = iso2ToFlag(countryIso);
  const signalAge = Number.isFinite(Number(flight.signal_age_s))
    ? Math.max(0, Math.round(Number(flight.signal_age_s)))
    : null;
  const altM = Math.round(Number(live.altitude_m ?? flight.altitude_m ?? 0));
  const altFt = Math.round(altM * 3.28084);
  const velMs = Number(live.velocity_ms ?? flight.velocity_ms ?? 0);
  const speedKt = Math.round(velMs * 1.94384);
  const speedKmh = Math.round(velMs * 3.6);
  const vrateMs = live.vertical_rate_ms ?? flight.vertical_rate_ms;
  const vrateFpm = vrateMs != null ? Math.round(Number(vrateMs) * 196.85) : null;
  const vrateLabel =
    vrateFpm == null
      ? "—"
      : Math.abs(vrateFpm) < 100
        ? "Level"
        : `${vrateFpm > 0 ? "↑ +" : "↓ "}${vrateFpm.toLocaleString()} fpm`;

  const displayCallsign = sanitizeText(flight.callsign || flight.id || "FLIGHT", 32);
  const hexUpper = sanitizeText((flight.id || "").toUpperCase(), 12);
  const reg = sanitizeText(intel?.aircraft?.registration || live.registration || flight.registration || "—", 24);
  const icaoType = sanitizeText(intel?.aircraft?.icao_type || live.aircraft_type || flight.aircraft_type || "—", 20);
  const modelLine = sanitizeText(
    [
      intel?.aircraft?.manufacturer,
      intel?.aircraft?.type || live.aircraft_desc || flight.aircraft_desc,
    ]
      .filter(Boolean)
      .join(" "),
    120
  );
  const ownerLine = sanitizeText(
    intel?.route?.airline || intel?.aircraft?.owner || flight.country || "",
    120
  );
  const squawk = sanitizeText(live.squawk || flight.squawk || "—", 8);
  const photoUrl = photoFailed ? null : safeHttpUrl(intel?.aircraft?.photo_url);
  const tileUrl = latLonToEsriTile(flight.lat, flight.lon, 10);
  const displayImgUrl = photoUrl || tileUrl;

  const faUrl = safeHttpUrl(
    intel?.links?.flightaware ||
      (displayCallsign ? `https://www.flightaware.com/live/flight/${encodeURIComponent(displayCallsign)}` : "")
  );
  const adsbUrl = safeHttpUrl(
    intel?.links?.adsbexchange ||
      (hexUpper ? `https://globe.adsbexchange.com/?icao=${encodeURIComponent(hexUpper.toLowerCase())}` : "")
  );
  const rbUrl = safeHttpUrl(
    intel?.links?.radarbox ||
      (displayCallsign ? `https://www.airnavradar.com/data/flights/${encodeURIComponent(displayCallsign)}` : "")
  );

  return (
    <div
      role="dialog"
      aria-label={`Aircraft ${displayCallsign}`}
      style={{ borderColor: isEmergency ? "rgba(239,68,68,0.75)" : `${meta.color}55` }}
      className="fixed bottom-16 left-3 z-[1040] w-[316px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border bg-zinc-950/95 shadow-2xl backdrop-blur-xl sm:bottom-5 sm:left-16"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-white/10 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Plane className="h-3.5 w-3.5 shrink-0" style={{ color: meta.color }} />
            <span className="truncate font-mono text-sm font-bold tracking-wide text-white">
              {displayCallsign}
            </span>
            <span className="ml-auto flex items-center gap-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-emerald-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {live.on_ground ? "GND" : "LIVE"}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${meta.badgeClass}`}>
              {meta.label}
            </span>
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${statusMeta.pillClass}`}>
              {statusLabel}
            </span>
            {flight.privacy && (
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] uppercase text-amber-200">
                {flight.privacy}
              </span>
            )}
            {isEmergency && (
              <span className="flex items-center gap-0.5 rounded border border-red-500 bg-red-600/30 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-red-100">
                <AlertTriangle className="h-2.5 w-2.5" />
                SQK {squawk}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-zinc-300">
            <span className="truncate">
              {loading && !modelLine
                ? "Identifying airframe…"
                : [modelLine || icaoType !== "—" ? modelLine || icaoType : "Unknown Airframe", ownerLine]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
          </div>
          {(countryName || signalAge !== null) && (
            <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[9px] text-zinc-400">
              <span className="truncate">
                {countryFlag ? `${countryFlag} ` : ""}
                {countryName || "International"}
              </span>
              {signalAge !== null && (
                <span className="shrink-0 text-emerald-400/90">
                  {signalAge === 0 ? "live now" : `${signalAge}s ago`}
                </span>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-100"
          title="Close aircraft panel"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Quick Aircraft Search */}
      <div className="relative border-b border-white/10 px-2.5 py-1.5">
        <div className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-1">
          <Search className="h-3 w-3 text-zinc-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${allFlights.length.toLocaleString()} aircraft…`}
            className="w-full bg-transparent font-mono text-[10px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
        </div>
        {matches.length > 0 && (
          <div className="absolute left-2.5 right-2.5 top-full z-20 mt-1 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 shadow-xl">
            {matches.map((m) => {
              const mm = FLIGHT_CATEGORY_META[(m.category || "commercial") as FlightCategory] || FLIGHT_CATEGORY_META.commercial;
              return (
                <button
                  key={`${m.id}-${m.callsign}`}
                  type="button"
                  onClick={() => {
                    onSelectFlight(m);
                    setQuery("");
                  }}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left font-mono text-[10px] hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-1.5 text-zinc-100">
                    <span className={`h-1.5 w-1.5 rounded-full ${mm.dotClass}`} />
                    {sanitizeText(m.callsign, 24)}
                  </span>
                  <span className="truncate text-zinc-500">
                    {[m.aircraft_type, m.registration || m.country].filter(Boolean).join(" · ")}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Satellite View Below / Aircraft Photo */}
      <div className="relative h-24 w-full overflow-hidden border-b border-white/10 bg-zinc-900">
        <img
          key={displayImgUrl}
          src={displayImgUrl}
          alt={photoUrl ? `Aircraft ${displayCallsign}` : "Satellite view below aircraft"}
          loading="eager"
          referrerPolicy="no-referrer"
          onError={() => {
            if (photoUrl) setPhotoFailed(true);
          }}
          className="h-full w-full object-cover opacity-90"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-950/90 via-transparent to-transparent" />
        <div className="pointer-events-none absolute bottom-1.5 left-2.5 right-2.5 flex items-center justify-between font-mono text-[9px] text-zinc-200">
          <span>{photoUrl ? "AIRFRAME PHOTO" : "SAT VIEW BELOW · Z10"}</span>
          <span className="flex items-center gap-1">
            <Navigation
              className="h-2.5 w-2.5"
              style={{
                color: meta.color,
                transform: `rotate(${Number(live.track ?? flight.track ?? 0)}deg)`,
              }}
            />
            {degToCardinal(live.track ?? flight.track)}
          </span>
        </div>
      </div>

      {/* Route Strip */}
      {intel?.route && (
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-zinc-900/50 px-3 py-2 font-mono">
          <div className="min-w-0">
            <div className="text-[8px] uppercase text-zinc-500">FROM</div>
            <div className="text-xs font-bold text-white">
              {sanitizeText(intel.route.origin.iata || intel.route.origin.icao || "—", 6)}
            </div>
            <div className="truncate text-[9px] text-zinc-400">
              {sanitizeText(intel.route.origin.municipality || intel.route.origin.name || "", 24)}
            </div>
          </div>
          <div className="flex flex-col items-center text-[9px] text-zinc-500">
            <span style={{ color: meta.color }}>──────✈</span>
            {intel.route.distance_km != null && (
              <span>{Number(intel.route.distance_km).toLocaleString()} km</span>
            )}
          </div>
          <div className="min-w-0 text-right">
            <div className="text-[8px] uppercase text-zinc-500">TO</div>
            <div className="text-xs font-bold text-white">
              {sanitizeText(intel.route.destination.iata || intel.route.destination.icao || "—", 6)}
            </div>
            <div className="truncate text-[9px] text-zinc-400">
              {sanitizeText(intel.route.destination.municipality || intel.route.destination.name || "", 24)}
            </div>
          </div>
        </div>
      )}

      {/* Telemetry & Airframe Grid */}
      <div className="grid grid-cols-2 gap-1.5 p-2.5 font-mono text-[10px]">
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">ALTITUDE</div>
          <div className="text-zinc-100">{live.on_ground ? "GND" : `${altFt.toLocaleString()} ft`}</div>
          <div className="text-[8.5px] text-zinc-500">{altM.toLocaleString()} m</div>
        </div>
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">SPEED</div>
          <div className="text-zinc-100">{speedKt} kt</div>
          <div className="text-[8.5px] text-zinc-500">{speedKmh} km/h</div>
        </div>
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">HEADING</div>
          <div className="text-zinc-100">{degToCardinal(live.track ?? flight.track)}</div>
        </div>
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">VERTICAL</div>
          <div className="text-zinc-100">{vrateLabel}</div>
        </div>
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">TYPE / REG</div>
          <div className="truncate text-zinc-100">
            {icaoType} · {reg}
          </div>
        </div>
        <div className="rounded-md bg-zinc-900/75 px-2 py-1">
          <div className="text-[8px] text-zinc-500">SQUAWK / HEX</div>
          <div className="truncate text-zinc-100">
            {squawk} · {hexUpper || "—"}
          </div>
        </div>
        <div className="col-span-2 flex items-center justify-between rounded-md bg-zinc-900/75 px-2 py-1 text-[9px] text-zinc-300">
          <span>
            {Number(flight.lat).toFixed(3)}°{flight.lat >= 0 ? "N" : "S"} ·{" "}
            {Math.abs(Number(flight.lon)).toFixed(3)}°{flight.lon >= 0 ? "E" : "W"}
          </span>
          <span className="truncate text-zinc-500">
            {sanitizeText((intel?.sources || [flight.source || "adsb"]).join(" + "), 30)}
          </span>
        </div>
      </div>

      {/* External Tracking Links */}
      <div className="flex items-center gap-1 border-t border-white/10 bg-zinc-950/90 px-2.5 py-2">
        {faUrl && (
          <a
            href={faUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-1 items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-900/80 py-1 font-mono text-[9px] uppercase text-zinc-300 transition hover:border-zinc-600 hover:text-white"
          >
            FlightAware <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
        {adsbUrl && (
          <a
            href={adsbUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-1 items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-900/80 py-1 font-mono text-[9px] uppercase text-zinc-300 transition hover:border-zinc-600 hover:text-white"
          >
            ADS-B <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
        {rbUrl && (
          <a
            href={rbUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-1 items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-900/80 py-1 font-mono text-[9px] uppercase text-zinc-300 transition hover:border-zinc-600 hover:text-white"
          >
            Radar <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
      </div>
    </div>
  );
}
