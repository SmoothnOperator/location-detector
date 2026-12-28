/* Dedicated Web Worker for zero-lag global aircraft filtering,
 * sphere/viewport culling, sanitization, and GeoJSON feature generation.
 * Keeps the main UI thread free for 60 FPS globe rotation on i3 laptops.
 */

const CATEGORY_LABELS = {
  commercial: "Commercial",
  private: "Private / GA",
  jets: "Business Jet",
  military: "Military",
  cargo: "Cargo",
  helicopters: "Helicopter",
};

const CATEGORY_ICONS = {
  commercial: "plane-commercial",
  private: "plane-private",
  jets: "plane-jets",
  military: "plane-military",
  cargo: "plane-cargo",
  helicopters: "plane-helicopters",
};

const DEG_TO_RAD = Math.PI / 180;

function sanitizeText(value, maxLen) {
  if (value == null) return "";
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLen || 120);
}

function iso2ToFlag(iso2) {
  const code = String(iso2 || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    0x1f1e6 + code.charCodeAt(0) - 65,
    0x1f1e6 + code.charCodeAt(1) - 65
  );
}

function flightKey(f) {
  return (
    f.id ||
    `${String(f.callsign || "unk").trim()}-${Number(f.lat).toFixed(3)}-${Number(f.lon).toFixed(3)}`
  );
}

function isInViewport(lat, lon, view) {
  if (!view) return true;

  // 3D Globe at low zoom: cull strictly to visible front hemisphere (+generous limb margin)
  if (view.isGlobe && view.zoom < 3.6 && Array.isArray(view.center)) {
    const cLat = view.center[1] * DEG_TO_RAD;
    const cLon = view.center[0] * DEG_TO_RAD;
    const pLat = lat * DEG_TO_RAD;
    const pLon = lon * DEG_TO_RAD;
    const dot =
      Math.sin(cLat) * Math.sin(pLat) +
      Math.cos(cLat) * Math.cos(pLat) * Math.cos(pLon - cLon);
    // -0.10 allows ~5.7 deg past the horizon limb so aircraft never pop while rotating
    return dot >= -0.10;
  }

  // Regional zoom or 2D map: padded bounding box check (handles antimeridian crossing)
  const b = view.bounds;
  if (!Array.isArray(b) || b.length !== 4) return true;
  const [west, south, east, north] = b;
  const latSpan = Math.max(4, north - south);
  const padLat = latSpan * 0.14;
  if (lat < south - padLat || lat > north + padLat) return false;

  if (east - west >= 350) return true;
  const lonSpan = east >= west ? east - west : 360 - (west - east);
  const padLon = Math.max(4, lonSpan * 0.14);
  if (east >= west) {
    return lon >= west - padLon && lon <= east + padLon;
  }
  return lon >= west - padLon || lon <= east + padLon;
}

function prioritize(list, maxTotal) {
  if (!Number.isFinite(maxTotal) || maxTotal <= 0 || list.length <= maxTotal) {
    return list;
  }
  const priority = [];
  const jetsAndGa = [];
  const commercial = [];

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const cat = f.category || "commercial";
    if (f.emergency || cat === "military" || cat === "helicopters" || cat === "cargo") {
      priority.push(f);
    } else if (cat === "jets" || cat === "private") {
      jetsAndGa.push(f);
    } else {
      commercial.push(f);
    }
  }

  if (priority.length >= maxTotal) {
    return priority.slice(0, maxTotal);
  }

  const out = priority.slice();
  let remaining = maxTotal - out.length;

  const gaBudget = Math.min(jetsAndGa.length, Math.max(200, Math.floor(remaining * 0.35)));
  if (jetsAndGa.length <= gaBudget) {
    for (let i = 0; i < jetsAndGa.length; i++) out.push(jetsAndGa[i]);
  } else {
    const step = jetsAndGa.length / gaBudget;
    for (let i = 0; i < gaBudget; i++) out.push(jetsAndGa[Math.floor(i * step)]);
  }

  remaining = maxTotal - out.length;
  if (remaining > 0 && commercial.length > 0) {
    if (commercial.length <= remaining) {
      for (let i = 0; i < commercial.length; i++) out.push(commercial[i]);
    } else {
      const step = commercial.length / remaining;
      for (let i = 0; i < remaining; i++) out.push(commercial[Math.floor(i * step)]);
    }
  }

  return out;
}

let cachedFlights = [];

self.onmessage = function (ev) {
  const msg = ev.data || {};
  if (msg.type === "setFlights") {
    cachedFlights = Array.isArray(msg.flights) ? msg.flights : [];
  }

  const requestId = msg.requestId || 0;
  const view = msg.view || null;
  const maxGlobal = typeof msg.maxGlobal === "number" ? msg.maxGlobal : Infinity;
  const isRegionalZoom = view && view.zoom >= 4.2;

  const inView = [];
  for (let i = 0; i < cachedFlights.length; i++) {
    const f = cachedFlights[i];
    const lat = Number(f.lat);
    const lon = Number(f.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (isInViewport(lat, lon, view)) {
      inView.push(f);
    }
  }

  // Zero-downgrade rule: when zoomed into a country/region, show 100% of every real
  // aircraft inside the viewport without dropping any planes.
  const selected = isRegionalZoom ? inView : prioritize(inView, maxGlobal);

  const features = new Array(selected.length);
  for (let i = 0; i < selected.length; i++) {
    const f = selected[i];
    const cat = CATEGORY_ICONS[f.category] ? f.category : "commercial";
    const track = Number.isFinite(Number(f.track)) ? Number(f.track) : 0;
    const altFt = Math.round((Number(f.altitude_m) || 0) * 3.28084);
    const spdKt = Math.round((Number(f.velocity_ms) || 0) * 1.94384);
    const typeStr = f.aircraft_type ? ` · ${sanitizeText(f.aircraft_type, 12)}` : "";
    const flag = iso2ToFlag(f.country_iso);
    const countryStr = f.country
      ? ` · ${flag ? `${flag} ` : ""}${sanitizeText(f.country, 40)}`
      : "";
    const statusStr = f.status_label
      ? ` · ${sanitizeText(f.status_label, 18)}`
      : f.on_ground
        ? " · ON GROUND"
        : " · CRUISING";
    const sqkStr = f.emergency && f.squawk ? ` · SQK ${sanitizeText(f.squawk, 6)}` : "";
    const altLabel = f.on_ground ? "GND" : `${altFt.toLocaleString()} ft`;

    features[i] = {
      type: "Feature",
      properties: {
        id: flightKey(f),
        icon: CATEGORY_ICONS[cat] || "plane-commercial",
        track,
        emergency: Boolean(f.emergency),
        label: sanitizeText(
          `✈ ${sanitizeText(f.callsign || f.id || "FLIGHT", 28)} [${CATEGORY_LABELS[cat] || "Commercial"}${typeStr}]${countryStr}${statusStr} · ${altLabel} · ${spdKt} kt · ${Math.round(track)}°${sqkStr}`,
          240
        ),
      },
      geometry: { type: "Point", coordinates: [Number(f.lon), Number(f.lat)] },
    };
  }

  self.postMessage({
    requestId,
    totalCount: cachedFlights.length,
    inViewCount: inView.length,
    renderedCount: features.length,
    fc: { type: "FeatureCollection", features },
  });
};
