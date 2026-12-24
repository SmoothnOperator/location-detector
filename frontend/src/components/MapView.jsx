import React, { useEffect, useRef } from "react";
import Globe from "globe.gl";

const INDIA_POV = { lat: 22.5, lng: 79.0, altitude: 1.25 };
const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.3 };

const THEME_COLORS = {
  default: { accent: "#00f0ff", green: "#00ff88" },
  amber: { accent: "#ffaa00", green: "#ffd700" },
  matrix: { accent: "#00ff66", green: "#00ff66" },
};

export default function MapView({
  region,
  predictions,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "day",
  theme = "default",
  loading = false,
  earthquakes = [],
  satellites = [],
}) {
  const containerRef = useRef(null);
  const globeRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);
  const palette = THEME_COLORS[theme] || THEME_COLORS.default;

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  // Initialize ultra-smooth lightweight 3D Globe once
  useEffect(() => {
    if (!containerRef.current || globeRef.current) return;

    const width = containerRef.current.clientWidth || window.innerWidth;
    const height = containerRef.current.clientHeight || window.innerHeight;

    const globe = Globe()(containerRef.current)
      .width(width)
      .height(height)
      .backgroundColor("#050912")
      .globeImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
      )
      .showAtmosphere(true)
      .atmosphereColor(palette.accent)
      .atmosphereAltitude(0.14)
      .showGraticules(false)
      .onGlobeClick(({ lat, lng }) => {
        if (onMapClickRef.current) {
          onMapClickRef.current(lat, lng);
        }
      })
      // Lightweight vertical target-lock beam
      .pointLat("lat")
      .pointLng("lng")
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      .pointsTransitionDuration(300)
      // Arc line between #1 prediction and actual pin
      .arcStartLat("startLat")
      .arcStartLng("startLng")
      .arcEndLat("endLat")
      .arcEndLng("endLng")
      .arcColor("color")
      .arcAltitude(0.14)
      .arcStroke(0.6)
      .arcDashLength(0.5)
      .arcDashGap(0.3)
      .arcDashAnimateTime(1500)
      // Crisp lightweight HTML markers
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
        } else if (d.type === "quake") {
          el.innerHTML = `<div style="width:10px;height:10px;border-radius:9999px;background:#f59e0b;border:1px solid #fff;box-shadow:0 0 8px #f59e0b;" title="${d.label}"></div>`;
        } else if (d.type === "sat") {
          el.innerHTML = `<div style="padding:2px 5px;border-radius:4px;background:#070b12;border:1px solid #00f0ff;color:#00f0ff;font-family:Consolas,monospace;font-size:9px;font-weight:700;white-space:nowrap;" title="${d.label}">🛰 ISS</div>`;
        } else if (d.rank === 1) {
          el.innerHTML = `<div class="pulse-pin" title="#1 Prediction (${d.pct}%)"><div class="ring"></div><div class="core"></div></div>`;
        } else {
          el.innerHTML = `<div class="rank-pin" title="#${d.rank} Prediction (${d.pct}%)">${d.rank}</div>`;
        }
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        return el;
      });

    // Lock pixel ratio at 1 for silky-smooth zero-lag rendering
    const renderer = globe.renderer();
    if (renderer) {
      renderer.setPixelRatio(1);
    }

    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.minDistance = 115;
    controls.maxDistance = 520;
    controls.autoRotate = false;

    globe.pointOfView(WORLD_POV, 900);
    globeRef.current = globe;

    const handleResize = () => {
      if (!containerRef.current || !globeRef.current) return;
      globeRef.current
        .width(containerRef.current.clientWidth || window.innerWidth)
        .height(containerRef.current.clientHeight || window.innerHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      globeRef.current = null;
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
      }
    };
  }, []);

  // Switch Day / Night Earth texture & accent color
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    const imgUrl =
      globeSkin === "night"
        ? "https://unpkg.com/three-globe/example/img/earth-night.jpg"
        : "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg";

    globe.globeImageUrl(imgUrl).atmosphereColor(palette.accent);
  }, [globeSkin, palette.accent]);

  // Re-center when switching region with no predictions
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || predictions.length > 0) return;
    globe.pointOfView(region === "india" ? INDIA_POV : WORLD_POV, 1000);
  }, [region, predictions.length]);

  // Update markers, target beam, and arc
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    const markers = predictions.map((p) => ({
      type: "pred",
      rank: p.rank,
      lat: p.lat,
      lng: p.lon,
      pct: (p.probability * 100).toFixed(1),
    }));

    if (actual) {
      markers.push({
        type: "actual",
        rank: 0,
        lat: actual.lat,
        lng: actual.lon,
        pct: "100",
      });
    }
    earthquakes.forEach((eq) => {
      markers.push({
        type: "quake",
        lat: eq.lat,
        lng: eq.lon,
        label: `M${eq.mag ?? "?"} - ${eq.place}`,
      });
    });
    satellites.forEach((sat) => {
      markers.push({
        type: "sat",
        lat: sat.lat,
        lng: sat.lon,
        label: `${sat.name} (${sat.altitude_km} km alt)`,
      });
    });
    globe.htmlElementsData(markers);

    const pillars = predictions.map((p) => ({
      lat: p.lat,
      lng: p.lon,
      altitude: p.rank === 1 ? 0.25 : 0.06,
      radius: p.rank === 1 ? 0.3 : 0.16,
      color: p.rank === 1 ? palette.accent : palette.green,
    }));
    globe.pointsData(pillars);

    const arcs =
      actual && predictions.length > 0
        ? [
            {
              startLat: predictions[0].lat,
              startLng: predictions[0].lon,
              endLat: actual.lat,
              endLng: actual.lon,
              color: [palette.accent, palette.green],
            },
          ]
        : [];
    globe.arcsData(arcs);

    if (predictions.length > 0 && !loading) {
      globe.pointOfView(
        {
          lat: predictions[0].lat,
          lng: predictions[0].lon,
          altitude: region === "india" ? 0.48 : 0.78,
        },
        1200
      );
    }
  }, [predictions, actual, region, loading, palette.accent, palette.green, earthquakes, satellites]);

  // Fly to a specific selected prediction
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !selectedRank) return;
    const target = predictions.find((p) => p.rank === selectedRank);
    if (target) {
      globe.pointOfView(
        { lat: target.lat, lng: target.lon, altitude: 0.36 },
        1000
      );
    }
  }, [selectedRank, predictions]);

  const zoomBy = (factor) => {
    const globe = globeRef.current;
    if (!globe) return;
    const pov = globe.pointOfView();
    const nextAlt = Math.max(0.16, Math.min(3.0, pov.altitude * factor));
    globe.pointOfView({ ...pov, altitude: nextAlt }, 350);
  };

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {/* Zero-lag evolving cyber circuit rings (pure CSS GPU transform) */}
      <div className="circuit-ring-wrap">
        <div className="circuit-ring" />
        <div className="circuit-ring-inner" />
      </div>

      {/* Crisp Google-Earth-style zoom controls */}
      <div className="fixed bottom-4 right-4 z-[1000] flex flex-col gap-1.5 font-mono">
        <button
          type="button"
          onClick={() => zoomBy(0.65)}
          className="cyber-panel flex h-9 w-9 items-center justify-center rounded-lg text-base font-bold text-[#00f0ff] transition hover:brightness-125"
          title="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.45)}
          className="cyber-panel flex h-9 w-9 items-center justify-center rounded-lg text-base font-bold text-[#00f0ff] transition hover:brightness-125"
          title="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => globeRef.current?.pointOfView(WORLD_POV, 900)}
          className="cyber-panel flex h-9 w-9 items-center justify-center rounded-lg text-[10px] font-bold text-[#00ff88] transition hover:brightness-125"
          title="Reset view"
        >
          RST
        </button>
      </div>
    </div>
  );
}
