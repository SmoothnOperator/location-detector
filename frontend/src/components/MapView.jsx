import React, { useEffect, useRef } from "react";
import Globe from "globe.gl";
import { Plus, Minus, RotateCcw, Pause, Play } from "lucide-react";

const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.25 };

const AMBIENT_ORBITS = [
  { startLat: 28.6, startLng: 77.2, endLat: 51.5, endLng: -0.1, color: ["rgba(56,189,248,0.45)", "rgba(16,185,129,0.2)"] },
  { startLat: 35.6, startLng: 139.6, endLat: 37.7, endLng: -122.4, color: ["rgba(16,185,129,0.4)", "rgba(56,189,248,0.2)"] },
];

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
  const [autoRotate, setAutoRotate] = React.useState(true);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  // Initialize high-FPS 3D Globe configured for RTX / high-performance GPU
  useEffect(() => {
    if (!containerRef.current || globeRef.current) return;

    const width = containerRef.current.clientWidth || window.innerWidth;
    const height = containerRef.current.clientHeight || window.innerHeight;

    const globe = Globe({
      rendererConfig: {
        antialias: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      },
    })(containerRef.current)
      .width(width)
      .height(height)
      .backgroundColor("#09090b")
      .globeImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
      )
      .showAtmosphere(true)
      .atmosphereColor("#38bdf8")
      .atmosphereAltitude(0.1)
      .showGraticules(false)
      .onGlobeClick(({ lat, lng }) => {
        if (onMapClickRef.current) {
          onMapClickRef.current(lat, lng);
        }
      })
      // GPU-instanced points (predictions + earthquakes = 1 draw call, zero DOM lag)
      .pointLat("lat")
      .pointLng("lng")
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      .pointLabel("label")
      .pointsTransitionDuration(0)
      .pointsMerge(false)
      // Arc line between #1 prediction and actual pin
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
      // Only a tiny handful of HTML markers (predictions + actual + ISS)
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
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
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
    }

    // Snappy zoom settings — low damping so wheel zoom responds instantaneously
    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.2;
    controls.zoomSpeed = 0.75;
    controls.rotateSpeed = 0.65;
    controls.minDistance = 132;
    controls.maxDistance = 480;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.35;

    globe.pointOfView(WORLD_POV, 0);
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

  // Toggle continuous slow globe rotation
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.controls().autoRotate = autoRotate && predictions.length === 0;
  }, [autoRotate, predictions.length]);

  // Update GPU points, minimal HTML markers, and arc
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    // Minimal DOM markers: only predictions, actual pin, and ISS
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
    satellites.forEach((sat) => {
      markers.push({
        type: "sat",
        lat: sat.lat,
        lng: sat.lon,
        label: `${sat.name} (${sat.altitude_km} km alt)`,
      });
    });
    globe.htmlElementsData(markers);

    // GPU-rendered pillars for predictions + earthquakes (no DOM thrashing on zoom!)
    const gpuPoints = predictions.map((p) => ({
      lat: p.lat,
      lng: p.lon,
      altitude: p.rank === 1 ? 0.22 : 0.06,
      radius: p.rank === 1 ? 0.28 : 0.16,
      color: p.rank === 1 ? "#38bdf8" : "#10b981",
      label: `#${p.rank} (${(p.probability * 100).toFixed(1)}%)`,
    }));

    earthquakes.forEach((eq) => {
      const mag = Number(eq.mag) || 4.5;
      gpuPoints.push({
        lat: eq.lat,
        lng: eq.lon,
        altitude: Math.min(0.18, Math.max(0.02, (mag - 4) * 0.04)),
        radius: 0.22,
        color: "#f59e0b",
        label: `M${eq.mag ?? "?"} — ${eq.place}`,
      });
    });

    globe.pointsData(gpuPoints);

    const arcs = [...AMBIENT_ORBITS];
    if (actual && predictions.length > 0) {
      arcs.push({
        startLat: predictions[0].lat,
        startLng: predictions[0].lon,
        endLat: actual.lat,
        endLng: actual.lon,
        color: ["#38bdf8", "#10b981"],
      });
    }
    globe.arcsData(arcs);

    if (predictions.length > 0 && !loading) {
      globe.pointOfView(
        {
          lat: predictions[0].lat,
          lng: predictions[0].lon,
          altitude: 0.72,
        },
        950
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
        { lat: target.lat, lng: target.lon, altitude: 0.38 },
        800
      );
    }
  }, [selectedRank, predictions]);

  const zoomBy = (factor) => {
    const globe = globeRef.current;
    if (!globe) return;
    const pov = globe.pointOfView();
    const nextAlt = Math.max(0.32, Math.min(3.0, pov.altitude * factor));
    globe.pointOfView({ ...pov, altitude: nextAlt }, 260);
  };

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {/* Minimal matte-dark zoom controls */}
      <div className="fixed bottom-4 right-4 z-[1000] flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/90 shadow-lg">
        <button
          type="button"
          onClick={() => zoomBy(0.68)}
          className="flex h-9 w-9 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom in"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.4)}
          className="flex h-9 w-9 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Zoom out"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          className="flex h-9 w-9 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title={autoRotate ? "Pause auto-rotate" : "Resume auto-rotate"}
        >
          {autoRotate ? (
            <Pause className="h-3.5 w-3.5 text-sky-400" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => globeRef.current?.pointOfView(WORLD_POV, 700)}
          className="flex h-9 w-9 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          title="Reset view"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
