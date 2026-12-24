import React, { useEffect, useRef } from "react";
import Globe from "globe.gl";
import * as THREE from "three";

const INDIA_POV = { lat: 22.5, lng: 79.0, altitude: 1.15 };
const WORLD_POV = { lat: 20.0, lng: 20.0, altitude: 2.3 };

const INDIA_CITIES = [
  { name: "NEW DELHI", lat: 28.6139, lng: 77.209, size: 0.45 },
  { name: "MUMBAI", lat: 19.076, lng: 72.8777, size: 0.42 },
  { name: "BENGALURU", lat: 12.9716, lng: 77.5946, size: 0.4 },
  { name: "KOLKATA", lat: 22.5726, lng: 88.3639, size: 0.4 },
  { name: "CHENNAI", lat: 13.0827, lng: 80.2707, size: 0.38 },
  { name: "HYDERABAD", lat: 17.385, lng: 78.4867, size: 0.38 },
  { name: "JAIPUR", lat: 26.9124, lng: 75.7873, size: 0.32 },
  { name: "AHMEDABAD", lat: 23.0225, lng: 72.5714, size: 0.32 },
  { name: "PUNE", lat: 18.5204, lng: 73.8567, size: 0.3 },
  { name: "SRINAGAR", lat: 34.0837, lng: 74.7973, size: 0.3 },
];

const THEME_COLORS = {
  default: { accent: "#00f0ff", green: "#00ff88" },
  amber: { accent: "#ffaa00", green: "#ffd700" },
  matrix: { accent: "#00ff66", green: "#00ff66" },
};

const ORBITAL_SCAN_ARCS = [
  { startLat: 8, startLng: 68, endLat: 34, endLng: 96 },
  { startLat: 34, startLng: 70, endLat: 10, endLng: 94 },
  { startLat: 22, startLng: 65, endLat: 22, endLng: 99 },
];

export default function MapView({
  region,
  predictions,
  actual,
  onMapClick,
  selectedRank,
  globeSkin = "day",
  theme = "default",
  loading = false,
}) {
  const containerRef = useRef(null);
  const globeRef = useRef(null);
  const cloudsRef = useRef(null);
  const rafRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);
  const palette = THEME_COLORS[theme] || THEME_COLORS.default;

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  // Initialize 3D Globe once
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
      .bumpImageUrl(
        "https://unpkg.com/three-globe/example/img/earth-topology.png"
      )
      .backgroundImageUrl(
        "https://unpkg.com/three-globe/example/img/night-sky.png"
      )
      .showAtmosphere(true)
      .atmosphereColor(palette.accent)
      .atmosphereAltitude(0.2)
      .showGraticules(true)
      // Clicking the globe drops a ground-truth pin
      .onGlobeClick(({ lat, lng }) => {
        if (onMapClickRef.current) {
          onMapClickRef.current(lat, lng);
        }
      })
      // Floating 3D Indian city labels
      .labelsData(INDIA_CITIES)
      .labelLat("lat")
      .labelLng("lng")
      .labelText("name")
      .labelSize("size")
      .labelDotRadius(0.28)
      .labelColor(() => "rgba(226, 232, 240, 0.85)")
      .labelResolution(2)
      .labelAltitude(0.015)
      // Vertical 3D target-lock beam (pointsData pillar)
      .pointLat("lat")
      .pointLng("lng")
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      // Pulsing radar rings at predicted locations
      .ringLat("lat")
      .ringLng("lng")
      .ringColor("color")
      .ringMaxRadius("maxR")
      .ringPropagationSpeed("speed")
      .ringRepeatPeriod("period")
      // 3D arc lines (prediction <-> actual + orbital scan arcs)
      .arcStartLat("startLat")
      .arcStartLng("startLng")
      .arcEndLat("endLat")
      .arcEndLng("endLng")
      .arcColor("color")
      .arcAltitude(0.14)
      .arcStroke(0.65)
      .arcDashLength(0.5)
      .arcDashGap(0.3)
      .arcDashAnimateTime(1500)
      // Country border polygons (all countries, with India highlighted)
      .polygonCapColor((feat) => {
        const isIndia =
          feat?.properties?.ADMIN === "India" ||
          feat?.properties?.name === "India" ||
          feat?.properties?.ISO_A3 === "IND";
        return isIndia
          ? "rgba(0, 240, 255, 0.09)"
          : "rgba(0, 240, 255, 0.015)";
      })
      .polygonSideColor((feat) => {
        const isIndia =
          feat?.properties?.ADMIN === "India" ||
          feat?.properties?.name === "India" ||
          feat?.properties?.ISO_A3 === "IND";
        return isIndia
          ? "rgba(0, 240, 255, 0.2)"
          : "rgba(0, 240, 255, 0.04)";
      })
      .polygonStrokeColor((feat) => {
        const isIndia =
          feat?.properties?.ADMIN === "India" ||
          feat?.properties?.name === "India" ||
          feat?.properties?.ISO_A3 === "IND";
        return isIndia ? palette.accent : "rgba(0, 240, 255, 0.28)";
      })
      .polygonAltitude((feat) => {
        const isIndia =
          feat?.properties?.ADMIN === "India" ||
          feat?.properties?.name === "India" ||
          feat?.properties?.ISO_A3 === "IND";
        return isIndia ? 0.012 : 0.004;
      })
      // Crisp HTML markers on the globe surface
      .htmlElementsData([])
      .htmlLat("lat")
      .htmlLng("lng")
      .htmlElement((d) => {
        const el = document.createElement("div");
        if (d.type === "actual") {
          el.innerHTML = `<div class="actual-pin" title="Actual Location"></div>`;
        } else if (d.rank === 1) {
          el.innerHTML = `<div class="pulse-pin" title="#1 Prediction (${d.pct}%)"><div class="ring"></div><div class="core"></div></div>`;
        } else {
          el.innerHTML = `<div class="rank-pin" title="#${d.rank} Prediction (${d.pct}%)">${d.rank}</div>`;
        }
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        return el;
      });

    // Specular ocean reflection using earth-water mask
    const globeMaterial = globe.globeMaterial();
    globeMaterial.bumpScale = 6;
    new THREE.TextureLoader().load(
      "https://unpkg.com/three-globe/example/img/earth-water.png",
      (texture) => {
        globeMaterial.specularMap = texture;
        globeMaterial.specular = new THREE.Color("#2b4f7c");
        globeMaterial.shininess = 18;
      }
    );

    // Drifting 3D cloud layer above Earth
    const CLOUDS_RADIUS = globe.getGlobeRadius() * 1.012;
    new THREE.TextureLoader().load(
      "https://unpkg.com/three-globe/example/img/earth-clouds.png",
      (cloudsTexture) => {
        const clouds = new THREE.Mesh(
          new THREE.SphereGeometry(CLOUDS_RADIUS, 64, 64),
          new THREE.MeshPhongMaterial({
            map: cloudsTexture,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
          })
        );
        globe.scene().add(clouds);
        cloudsRef.current = clouds;

        const animateClouds = () => {
          if (cloudsRef.current) {
            cloudsRef.current.rotation.y += 0.00025;
          }
          rafRef.current = requestAnimationFrame(animateClouds);
        };
        animateClouds();
      }
    );

    // Fetch all countries GeoJSON borders and highlight India
    fetch(
      "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson"
    )
      .then((res) => res.json())
      .then((countries) => {
        if (countries.features?.length > 0 && globeRef.current) {
          globeRef.current.polygonsData(countries.features);
        }
      })
      .catch(() => {
        // Silently ignore if offline
      });

    // Enable smooth Google-Earth-style zoom and drag
    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 110;
    controls.maxDistance = 550;
    controls.autoRotate = false;

    globe.pointOfView(INDIA_POV, 1200);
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
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      globeRef.current = null;
      cloudsRef.current = null;
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
      }
    };
  }, []);

  // Switch Day / Night Earth texture & theme accent
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    const imgUrl =
      globeSkin === "night"
        ? "https://unpkg.com/three-globe/example/img/earth-night.jpg"
        : "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg";

    globe
      .globeImageUrl(imgUrl)
      .atmosphereColor(palette.accent)
      .polygonStrokeColor(() => palette.accent);

    if (cloudsRef.current) {
      cloudsRef.current.material.opacity = globeSkin === "night" ? 0.16 : 0.35;
    }
  }, [globeSkin, palette.accent]);

  // Re-center when switching region with no predictions
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || predictions.length > 0) return;
    globe.pointOfView(region === "india" ? INDIA_POV : WORLD_POV, 1400);
  }, [region, predictions.length]);

  // Update markers, pulsing rings, target-lock beam, and arcs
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
    globe.htmlElementsData(markers);

    // Vertical glowing 3D pillar at #1 prediction (target-lock beam)
    const pillars = predictions.map((p) => ({
      lat: p.lat,
      lng: p.lon,
      altitude: p.rank === 1 ? 0.28 : 0.06 + (1 / p.rank) * 0.06,
      radius: p.rank === 1 ? 0.32 : 0.16,
      color: p.rank === 1 ? palette.accent : palette.green,
    }));
    globe.pointsData(pillars);

    const rings = predictions.map((p) => ({
      lat: p.lat,
      lng: p.lon,
      maxR: p.rank === 1 ? 6 : 3,
      speed: p.rank === 1 ? 2.6 : 1.5,
      period: p.rank === 1 ? 850 : 1400,
      color: () => (p.rank === 1 ? palette.accent : palette.green),
    }));
    if (actual) {
      rings.push({
        lat: actual.lat,
        lng: actual.lon,
        maxR: 5,
        speed: 2,
        period: 1100,
        color: () => palette.green,
      });
    }
    globe.ringsData(rings);

    const arcs = [];
    if (loading) {
      ORBITAL_SCAN_ARCS.forEach((a) => {
        arcs.push({ ...a, color: [palette.accent, palette.green] });
      });
    }
    if (actual && predictions.length > 0) {
      arcs.push({
        startLat: predictions[0].lat,
        startLng: predictions[0].lon,
        endLat: actual.lat,
        endLng: actual.lon,
        color: [palette.accent, palette.green],
      });
    }
    globe.arcsData(arcs);

    // Smooth Google-Earth fly-in zoom to #1 prediction
    if (predictions.length > 0 && !loading) {
      globe.pointOfView(
        {
          lat: predictions[0].lat,
          lng: predictions[0].lon,
          altitude: region === "india" ? 0.42 : 0.72,
        },
        1800
      );
    }
  }, [predictions, actual, region, loading, palette.accent, palette.green]);

  // Fly to a specific selected prediction when clicked in sidebar
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !selectedRank) return;
    const target = predictions.find((p) => p.rank === selectedRank);
    if (target) {
      globe.pointOfView(
        { lat: target.lat, lng: target.lon, altitude: 0.32 },
        1400
      );
    }
  }, [selectedRank, predictions]);

  const zoomBy = (factor) => {
    const globe = globeRef.current;
    if (!globe) return;
    const pov = globe.pointOfView();
    const nextAlt = Math.max(0.14, Math.min(3.2, pov.altitude * factor));
    globe.pointOfView({ ...pov, altitude: nextAlt }, 450);
  };

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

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
          onClick={() =>
            globeRef.current?.pointOfView(
              region === "india" ? INDIA_POV : WORLD_POV,
              1200
            )
          }
          className="cyber-panel flex h-9 w-9 items-center justify-center rounded-lg text-[10px] font-bold text-[#00ff88] transition hover:brightness-125"
          title="Reset view"
        >
          IN
        </button>
      </div>
    </div>
  );
}
