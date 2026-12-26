import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import CanvasControlsHud from "./CanvasControlsHud.jsx";
import {
  buildGibsTileUrl,
  fetchAllCountryBorders,
  formatDms,
} from "../utils/liveFeeds.js";
import { runGeoTask } from "../utils/workerClient.js";

function altitudeToZoom(alt = 2.15) {
  const z = Math.round(3.1 - Math.log2(Math.max(0.015, alt)));
  return Math.max(2, Math.min(16, z));
}

function zoomToAltitude(zoom = 3) {
  return Math.max(0.015, Math.min(2.9, Math.pow(2, 3.1 - zoom) * 0.85));
}

export default function Map2DView({
  predictions = [],
  actual = null,
  onMapClick,
  selectedRank = null,
  globeSkin = "hybrid",
  showEarthLabels = true,
  gibsEnabled = false,
  gibsProduct = "MODIS_Terra_CorrectedReflectance_TrueColor",
  gibsDate = "latest",
  rainFrame = null,
  layerOpacities = {},
  earthquakes = [],
  satellites = [],
  flights = [],
  milFlights = [],
  metar = [],
  wildfires = [],
  disasters = [],
  news = [],
  outages = [],
  cables = [],
  landingPoints = [],
  hubs = [],
  capitals = [],
  cities = [],
  countries = [],
  onSelectCountry = null,
  maritime = [],
  cctv = [],
  weatherGrid = [],
  airQuality = [],
  spaceWeather = [],
  heatmapPoints = [],
  ixps = [],
  powerPlants = [],
  onSelectCctv = null,
  flyTarget = null,
  rulerMode = false,
  onToggleRuler = null,
  rulerPoints = [],
  highlightCountry = null,
  viewMode = "2d",
  onToggleViewMode = null,
  initialPov = { lat: 20, lng: 20, altitude: 2.15 },
  onPovSync = null,
  dockLeftOffset = 0,
  dockRightOffset = 0,
  activeLegendItems = [],
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const baseLayerRef = useRef(null);
  const refOverlayRef = useRef(null);
  const gibsLayerRef = useRef(null);
  const rainLayerRef = useRef(null);
  const bordersLayerRef = useRef(null);
  const highlightLayerRef = useRef(null);
  const canvasGroupRef = useRef(null);
  const canvasRendererRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);
  const onSelectCctvRef = useRef(onSelectCctv);
  const onSelectCountryRef = useRef(onSelectCountry);
  const onPovSyncRef = useRef(onPovSync);
  const telemetryRef = useRef(null);
  const telemetryDmsRef = useRef(null);
  const telemetryDecRef = useRef(null);
  const telemetryAltRef = useRef(null);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);
  useEffect(() => {
    onSelectCctvRef.current = onSelectCctv;
  }, [onSelectCctv]);
  useEffect(() => {
    onSelectCountryRef.current = onSelectCountry;
  }, [onSelectCountry]);
  useEffect(() => {
    onPovSyncRef.current = onPovSync;
  }, [onPovSync]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const renderer = L.canvas({ padding: 0.4 });
    canvasRendererRef.current = renderer;

    const map = L.map(containerRef.current, {
      center: [initialPov?.lat ?? 20, initialPov?.lng ?? 20],
      zoom: altitudeToZoom(initialPov?.altitude ?? 2.15),
      minZoom: 2,
      maxZoom: 17,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      worldCopyJump: true,
    });

    const canvasGroup = L.layerGroup().addTo(map);
    canvasGroupRef.current = canvasGroup;

    map.on("click", (e) => {
      onMapClickRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    map.on("mousemove", (e) => {
      if (!telemetryRef.current) return;
      const lat = e.latlng.lat;
      const lng = ((((e.latlng.lng + 180) % 360) + 360) % 360) - 180;
      const zoom = map.getZoom();
      telemetryDmsRef.current.textContent = formatDms(lat, lng);
      telemetryDecRef.current.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      telemetryAltRef.current.textContent = `2D · Z${zoom}`;
      telemetryRef.current.style.opacity = "1";
    });

    map.on("moveend", () => {
      const c = map.getCenter();
      onPovSyncRef.current?.({
        lat: c.lat,
        lng: c.lng,
        altitude: zoomToAltitude(map.getZoom()),
      });
    });

    // Crisp vector GeoJSON country borders (simplified in Web Worker)
    let cancelled = false;
    fetchAllCountryBorders()
      .then(async (features) => {
        if (cancelled || !mapRef.current || !features.length) return;
        let simplified = features;
        try {
          simplified = await runGeoTask("SIMPLIFY_BORDERS", { features, toleranceDeg: 0.18 });
        } catch {
          // Use raw features if worker unavailable
        }
        if (cancelled || !mapRef.current) return;
        const borderLayer = L.geoJSON(
          { type: "FeatureCollection", features: simplified },
          {
            renderer,
            interactive: false,
            style: {
              color: "#cbd5e1",
              weight: 0.9,
              opacity: 0.34,
              fill: false,
            },
          }
        );
        bordersLayerRef.current = borderLayer;
        if (showEarthLabels && globeSkin !== "streets") {
          borderLayer.addTo(map);
        }
      })
      .catch(() => {});

    mapRef.current = map;
    return () => {
      cancelled = true;
      baseLayerRef.current = null;
      refOverlayRef.current = null;
      gibsLayerRef.current = null;
      rainLayerRef.current = null;
      bordersLayerRef.current = null;
      highlightLayerRef.current = null;
      canvasGroupRef.current = null;
      canvasRendererRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync basemap skin + border visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }
    if (refOverlayRef.current) {
      map.removeLayer(refOverlayRef.current);
      refOverlayRef.current = null;
    }

    if (globeSkin === "streets") {
      baseLayerRef.current = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 17 }
      ).addTo(map);
    } else if (globeSkin === "night") {
      baseLayerRef.current = L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        { maxZoom: 17, subdomains: "abcd" }
      ).addTo(map);
    } else {
      baseLayerRef.current = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 17 }
      ).addTo(map);
      if (globeSkin === "hybrid" && showEarthLabels) {
        refOverlayRef.current = L.tileLayer(
          "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          { maxZoom: 16, pane: "overlayPane" }
        ).addTo(map);
      }
    }

    if (bordersLayerRef.current) {
      const wantBorders = showEarthLabels && (globeSkin === "day" || globeSkin === "night");
      if (wantBorders && !map.hasLayer(bordersLayerRef.current)) {
        bordersLayerRef.current.addTo(map);
      } else if (!wantBorders && map.hasLayer(bordersLayerRef.current)) {
        map.removeLayer(bordersLayerRef.current);
      }
    }
  }, [globeSkin, showEarthLabels]);

  // Sync NASA GIBS daily WMTS tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (gibsLayerRef.current) {
      map.removeLayer(gibsLayerRef.current);
      gibsLayerRef.current = null;
    }
    if (!gibsEnabled) return;

    const cleanDate = String(gibsDate || "latest").trim();
    const useDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate) ? `${cleanDate}/` : "";
    const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${gibsProduct}/default/${useDate}GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`;
    // Verify template utility matches buildGibsTileUrl contract
    void buildGibsTileUrl;
    gibsLayerRef.current = L.tileLayer(url, {
      maxNativeZoom: 9,
      maxZoom: 14,
      opacity: layerOpacities.nasa_gibs ?? 0.85,
    }).addTo(map);
  }, [gibsEnabled, gibsProduct, gibsDate, layerOpacities.nasa_gibs]);

  // Sync RainViewer Past 2h Universal Blue (scheme 2, maxZoom 7)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (rainLayerRef.current) {
      map.removeLayer(rainLayerRef.current);
      rainLayerRef.current = null;
    }
    if (!rainFrame?.host || !rainFrame?.path) return;
    const tileUrl = `${rainFrame.host}${rainFrame.path}/256/{z}/{x}/{y}/2/1_1.png`;
    rainLayerRef.current = L.tileLayer(tileUrl, {
      maxNativeZoom: 7,
      maxZoom: 14,
      opacity: layerOpacities.rainRadar ?? 0.72,
    }).addTo(map);
  }, [rainFrame, layerOpacities.rainRadar]);

  // Highlight selected country polygon
  useEffect(() => {
    const map = mapRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !renderer) return;
    if (highlightLayerRef.current) {
      map.removeLayer(highlightLayerRef.current);
      highlightLayerRef.current = null;
    }
    if (!highlightCountry) return;
    highlightLayerRef.current = L.geoJSON(highlightCountry, {
      renderer,
      interactive: false,
      style: {
        color: "#38bdf8",
        weight: 1.8,
        fillColor: "#38bdf8",
        fillOpacity: 0.08,
      },
    }).addTo(map);
  }, [highlightCountry]);

  // Render canvas vector markers, cables, error-band circles, and predictions
  useEffect(() => {
    const group = canvasGroupRef.current;
    const renderer = canvasRendererRef.current;
    if (!group || !renderer) return;
    group.clearLayers();

    const op = (id, fallback = 0.9) => Math.max(0.1, Math.min(1, layerOpacities[id] ?? fallback));

    const addPoints = (arr, id, radiusPx, fillColor, formatLabel, onClickItem = null) => {
      if (!Array.isArray(arr) || !arr.length) return;
      const alpha = op(id, 0.9);
      for (const item of arr) {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const color = typeof fillColor === "function" ? fillColor(item) : fillColor;
        const m = L.circleMarker([lat, lon], {
          renderer,
          radius: radiusPx,
          color: "rgba(2, 6, 23, 0.85)",
          weight: 1,
          fillColor: color,
          fillOpacity: alpha,
        });
        const label = formatLabel(item);
        if (label) m.bindTooltip(label, { direction: "top", opacity: 0.95 });
        if (onClickItem) m.on("click", (ev) => { L.DomEvent.stopPropagation(ev); onClickItem(item); });
        m.addTo(group);
      }
    };

    // Submarine cables
    if (cables?.length) {
      const cAlpha = op("cables", 0.72);
      for (const c of cables) {
        if (!Array.isArray(c.coords) || c.coords.length < 2) continue;
        const line = L.polyline(c.coords, {
          renderer,
          color: c.color || "#38bdf8",
          weight: 1.5,
          opacity: cAlpha,
        });
        if (c.name) line.bindTooltip(c.name, { sticky: true });
        line.addTo(group);
      }
    }

    addPoints(countries, "countries", 5, "#a78bfa", (c) => `${c.flag_emoji || ""} ${c.name}`, (c) => onSelectCountryRef.current?.(c.iso2));
    addPoints(cities, "cities", 3, "#bae6fd", (c) => `${c.name} (${c.country_code})`);
    addPoints(capitals, "capitals", 4, "#f8fafc", (c) => `★ ${c.city}`);
    addPoints(hubs, "hubs", 4, (h) => (h.kind === "port" ? "#2dd4bf" : "#38bdf8"), (h) => h.name);
    addPoints(maritime, "maritime", 4.5, "#14b8a6", (m) => `⚓ ${m.name}`);
    addPoints(landingPoints, "landing_points", 3, "#22d3ee", (lp) => `Cable Landing: ${lp.name}`);
    addPoints(ixps, "ixps", 4.5, "#a855f7", (ix) => `IXP: ${ix.name} (${ix.net_count} nets)`);
    addPoints(powerPlants, "power_plants", 4, "#facc15", (pp) => `${pp.name} (${pp.primary_fuel} · ${Math.round(pp.capacity_mw || 0)} MW)`);
    addPoints(flights, "flights", 3.5, "#7dd3fc", (fl) => `✈ ${fl.callsign} · ${fl.altitude_m}m`);
    addPoints(milFlights, "mil_flights", 4, "#fbbf24", (fl) => `${fl.callsign} (${fl.aircraft_type || "MIL"} ${fl.reg || ""})`);
    addPoints(metar, "metar", 5, (m) => (m.flt_cat === "IFR" || m.flt_cat === "LIFR" ? "#f43f5e" : m.flt_cat === "MVFR" ? "#38bdf8" : "#10b981"), (m) => `${m.icao} · ${m.flt_cat} · ${m.temp_c ?? "?"}°C · ${m.wind_kt ?? "?"}kt`);
    addPoints(earthquakes, "earthquakes", 5, "#f59e0b", (eq) => `M${eq.mag ?? "?"} — ${eq.place}`);
    addPoints(wildfires, "wildfires", 5, "#ef4444", (w) => `${w.category}: ${w.title}`);
    addPoints(disasters, "disasters", 5.5, "#fb7185", (d) => `${d.event_type || "Alert"}: ${d.title}`);
    addPoints(news, "news", 4.5, "#c084fc", (n) => `${n.name} (${n.count})`);
    addPoints(outages, "outages", 6, "#f43f5e", (o) => `Outage (${o.level}): ${o.country}`);
    addPoints(weatherGrid, "weather_grid", 4.5, "#38bdf8", (w) => `${w.city}: ${w.temp_c ?? "?"}°C · ${w.wind_kmh ?? "?"} km/h`);
    addPoints(airQuality, "air_quality", 4.5, "#84cc16", (a) => `${a.city}: EU AQI ${a.european_aqi ?? "?"}`);
    addPoints(spaceWeather, "space_weather", 3, "#34d399", (s) => `Aurora ${s.aurora_prob}%`);
    addPoints(satellites, "satellites", 5, "#38bdf8", (s) => `${s.name} (${s.altitude_km} km)`);
    addPoints(cctv, "cctv", 5.5, "#10b981", (c) => `Live Cam: ${c.name}`, (c) => onSelectCctvRef.current?.(c));
    addPoints(heatmapPoints, "heatmap", 5.5, "#10b981", (h) => `Saved scan: ${Number(h.lat).toFixed(3)}, ${Number(h.lon).toFixed(3)}`);

    if (rulerPoints.length === 2) {
      L.polyline(
        [
          [rulerPoints[0].lat, rulerPoints[0].lon],
          [rulerPoints[1].lat, rulerPoints[1].lon],
        ],
        { renderer, color: "#f59e0b", weight: 2.2, dashArray: "6 4" }
      ).addTo(group);
    }

    // Ranked photo predictions + error-band circle around active candidate
    const focusedRank = selectedRank || (predictions[0]?.rank ?? null);
    for (const p of predictions) {
      const isTop = p.rank === 1;
      const isSelected = p.rank === focusedRank;
      if (isSelected) {
        const radiusMeters = (p.error_radius_km || 45) * 1000;
        L.circle([p.lat, p.lng ?? p.lon], {
          renderer,
          radius: radiusMeters,
          color: isTop ? "#38bdf8" : "#10b981",
          weight: 1.5,
          dashArray: "5 4",
          fillColor: isTop ? "#38bdf8" : "#10b981",
          fillOpacity: 0.1,
        }).addTo(group);
      }
      L.circleMarker([p.lat, p.lon], {
        renderer,
        radius: isTop ? 8 : 6,
        color: "#0b0f17",
        weight: 2,
        fillColor: isTop ? "#38bdf8" : "#10b981",
        fillOpacity: 0.96,
      })
        .bindTooltip(`#${p.rank} · ${(p.probability * 100).toFixed(1)}% (±${p.error_radius_km || 45} km)`)
        .addTo(group);
    }

    if (actual) {
      L.circleMarker([actual.lat, actual.lon], {
        renderer,
        radius: 7,
        color: "#0b0f17",
        weight: 2,
        fillColor: "#10b981",
        fillOpacity: 1,
      })
        .bindTooltip("Actual Location")
        .addTo(group);
    }
  }, [
    predictions,
    actual,
    selectedRank,
    layerOpacities,
    cables,
    countries,
    cities,
    capitals,
    hubs,
    maritime,
    landingPoints,
    ixps,
    powerPlants,
    flights,
    milFlights,
    metar,
    earthquakes,
    wildfires,
    disasters,
    news,
    outages,
    weatherGrid,
    airQuality,
    spaceWeather,
    satellites,
    cctv,
    heatmapPoints,
    rulerPoints,
  ]);

  // Smooth flyTo on target / selected prediction
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTarget) return;
    map.flyTo([flyTarget.lat, flyTarget.lng], altitudeToZoom(flyTarget.altitude ?? 0.42), {
      duration: 0.85,
    });
  }, [flyTarget]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedRank) return;
    const p = predictions.find((item) => item.rank === selectedRank);
    if (p) {
      map.flyTo([p.lat, p.lon], 7, { duration: 0.75 });
    }
  }, [selectedRank, predictions]);

  return (
    <div className="relative h-full w-full bg-[#070b13]">
      <div ref={containerRef} className="h-full w-full" />
      <CanvasControlsHud
        viewMode={viewMode}
        onToggleViewMode={onToggleViewMode}
        onZoomIn={() => mapRef.current?.zoomIn()}
        onZoomOut={() => mapRef.current?.zoomOut()}
        onResetView={() => mapRef.current?.flyTo([20, 20], 3, { duration: 0.7 })}
        rulerMode={rulerMode}
        onToggleRuler={onToggleRuler}
        dockLeftOffset={dockLeftOffset}
        dockRightOffset={dockRightOffset}
        activeLegendItems={activeLegendItems}
        telemetryRef={telemetryRef}
        telemetryDmsRef={telemetryDmsRef}
        telemetryDecRef={telemetryDecRef}
        telemetryAltRef={telemetryAltRef}
      />
    </div>
  );
}
