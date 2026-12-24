import React, { useEffect, useRef } from "react";
import Globe from "globe.gl";
import { Plus, Minus, RotateCcw } from "lucide-react";

const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.25 };

export default function MapView({
  predictions,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "day",
  loading = false,
  earthquakes = [],
  satellites = [],
}) {
  const containerRef = useRef(null);
  const globeRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);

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
      .backgroundColor("#09090b")
      .globeImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
      )
      .showAtmosphere(true)
      .atmosphereColor("#38bdf8")
      .atmosphereAltitude(0.13)
      .showGraticules(false)
      .onGlobeClick(({ lat, lng }) => {
        if (onMapClickRef.current) {
          onMapClickRef.current(lat, lng);
        }
      })
      .pointLat("lat")
      .pointLng("lng")
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      .pointsTransitionDuration(280)
      .arcStartLat("startLat")
      .arcStartLng("startLng")
      .arcEndLat("endLat")
      .arcEndLng("endLng")
      .arcColor("color")
      .arcAltitude(0.14)
      .arcStroke(0.55)
      .arcDashLength(0.45)
      .arcDashGap(0.3)
      .arcDashAnimateTime(1600)
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
        } else if (d.type === "quake") {
          el.innerHTML = `<div style="width:9px;height:9px;border-radius:9999px;background:#f59e0b;border:1px solid #09090b;box-shadow:0 0 8px rgba(245,158,11,0.8);" title="${d.label}"></div>`;
        } else if (d.type === "sat") {
          el.innerHTML = `<div style="padding:2px 6px;border-radius:4px;background:#09090b;border:1px solid #38bdf8;color:#e4e4e7;font-family:ui-monospace,monospace;font-size:9px;font-weight:600;white-space:nowrap;" title="${d.label}">ISS</div>`;
        } else if (d.rank === 1) {
          el.innerHTML = `<div class="pulse-pin" title="#1 Prediction (${d.pct}%)"><div class="ring"></div><div class="core"></div></div>`;
        } else {
          el.innerHTML = `<div class="rank-pin" title="#${d.rank} Prediction (${d.pct}%)">${d.rank}</div>`;
        }
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        return el;
      });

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

  // Switch Day / Night Earth texture
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    const imgUrl =
      globeSkin === "night"
        ? "https://unpkg.com/three-globe/example/img/earth-night.jpg"
        : "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg";

    globe.globeImageUrl(imgUrl);
  }, [globeSkin]);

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
        label: `M${eq.mag ?? "?"} — ${eq.place}`,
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
      altitude: p.rank === 1 ? 0.24 : 0.06,
      radius: p.rank === 1 ? 0.28 : 0.15,
      color: p.rank === 1 ? "#38bdf8" : "#10b981",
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
              color: ["#38bdf8", "#10b981"],
            },
          ]
        : [];
    globe.arcsData(arcs);

    if (predictions.length > 0 && !loading) {
      globe.pointOfView(
        {
          lat: predictions[0].lat,
          lng: predictions[0].lon,
          altitude: 0.72,
        },
        1200
      );
    }
  }, [predictions, actual, loading, earthquakes, satellites]);

  // Fly to a specific selected prediction
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !selectedRank) return;
    const target = predictions.find((p) => p.rank === selectedRank);
    if (target) {
      globe.pointOfView(
        { lat: target.lat, lng: target.lon, altitude: 0.36 },
        950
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

      <div className="orbital-reticle">
        <div className="orbital-reticle-ring" />
      </div>

      {/* Minimal matte-dark zoom controls */}
      <div className="fixed bottom-4 right-4 z-[1000] flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/90 shadow-lg">
        <button
          type="button"
          onClick={() => zoomBy(0.65)}
          className="flex h-9 w-9 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom in"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.45)}
          className="flex h-9 w-9 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom out"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => globeRef.current?.pointOfView(WORLD_POV, 900)}
          className="flex h-9 w-9 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Reset view"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
