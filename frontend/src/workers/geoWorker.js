/**
 * Dedicated Web Worker for heavy GeoDetector client computations:
 * - Orbital satellite propagation (Keplerian/SGP4-style between API polls)
 * - GeoJSON border simplification (Douglas-Peucker per zoom level)
 * - Spatial grid marker clustering for flights/earthquakes/cities/METAR
 * - Nearby OSINT event correlation around predicted or pinned coordinates
 */

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function propagateSatellites(records, nowMs) {
  const nowSec = (nowMs || Date.now()) / 1000;
  return (records || []).map((sat) => {
    // Live ISS or already freshly fetched SGP4 point with no orbital elements advances along inclination/motion
    const periodMin =
      sat.period_min ||
      (sat.mean_motion ? 1440 / Number(sat.mean_motion) : sat.altitude_km > 15000 ? 718 : 94);
    const incDeg = Number(sat.inclination_deg ?? sat.inclination ?? sat.inc ?? 51.6);
    if (sat._t0 && sat.period_min == null && !sat.mean_motion) {
      return sat;
    }
    const baseTs = Number(sat._epoch_ts || nowSec);
    const dt = nowSec - baseTs;
    const omega = (2 * Math.PI) / Math.max(60, periodMin * 60);
    const basePhase = Number(sat._phase_rad ?? sat.phase ?? 0);
    const theta = basePhase + omega * dt;
    const inc = toRad(incDeg);
    const lat =
      (Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(theta)))) * 180) /
      Math.PI;
    const earthRot = (dt / 86400) * 360;
    const rawLon =
      Number(sat._base_lon ?? sat.lon ?? 0) +
      ((Math.atan2(Math.cos(inc) * Math.sin(theta), Math.cos(theta)) * 180) / Math.PI -
        (Math.atan2(Math.cos(inc) * Math.sin(basePhase), Math.cos(basePhase)) * 180) /
          Math.PI) -
      earthRot;
    const lon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
    return {
      ...sat,
      lat: Number(lat.toFixed(4)),
      lon: Number(lon.toFixed(4)),
    };
  });
}

function perpDistSq(p, a, b) {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function simplifyRing(ring, sqTol) {
  if (!Array.isArray(ring) || ring.length <= 5 || sqTol <= 0) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxDist = 0;
    let index = 0;
    for (let i = first + 1; i < last; i++) {
      const d = perpDistSq(ring[i], ring[first], ring[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > sqTol) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    if (keep[i]) out.push(ring[i]);
  }
  return out.length >= 4 ? out : ring;
}

function simplifyFeatures(features, toleranceDeg) {
  const sqTol = toleranceDeg * toleranceDeg;
  return (features || []).map((feat) => {
    const g = feat?.geometry;
    if (!g) return feat;
    let coords = g.coordinates;
    if (g.type === "Polygon") {
      coords = coords.map((ring) => simplifyRing(ring, sqTol));
    } else if (g.type === "MultiPolygon") {
      coords = coords.map((poly) => poly.map((ring) => simplifyRing(ring, sqTol)));
    } else if (g.type === "LineString") {
      coords = simplifyRing(coords, sqTol);
    } else if (g.type === "MultiLineString") {
      coords = coords.map((line) => simplifyRing(line, sqTol));
    }
    return {
      ...feat,
      geometry: { ...g, coordinates: coords },
    };
  });
}

function clusterPoints(points, cellDeg = 0, maxPoints = 600) {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (!cellDeg || cellDeg <= 0 || points.length <= 80) {
    return points.slice(0, maxPoints);
  }
  const buckets = new Map();
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
    const key = `${pt.layer || "pt"}:${Math.round(pt.lat / cellDeg)}:${Math.round(pt.lng / cellDeg)}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        ...pt,
        clusterCount: 1,
        sumLat: pt.lat,
        sumLng: pt.lng,
      };
      buckets.set(key, b);
    } else {
      b.clusterCount += 1;
      b.sumLat += pt.lat;
      b.sumLng += pt.lng;
      if ((pt.priority || 0) > (b.priority || 0)) {
        b.label = pt.label;
        b.color = pt.color;
        b.altitude = Math.max(b.altitude || 0.02, pt.altitude || 0.02);
        b.countryIso2 = pt.countryIso2 || b.countryIso2;
      }
    }
  }
  const out = [];
  for (const b of buckets.values()) {
    const n = b.clusterCount;
    out.push({
      ...b,
      lat: b.sumLat / n,
      lng: b.sumLng / n,
      radius: n > 1 ? Math.min(0.42, (b.radius || 0.16) * (1 + Math.log10(n) * 0.45)) : b.radius,
      label: n > 1 ? `${b.label} (+${n - 1} clustered)` : b.label,
    });
    if (out.length >= maxPoints) break;
  }
  return out;
}

function correlateEvents({ target, radiusKm = 450, layers = {} }) {
  if (!target || !Number.isFinite(target.lat) || !Number.isFinite(target.lon)) {
    return [];
  }
  const findings = [];
  const specs = [
    ["earthquakes", "Earthquake", (d) => `M${d.mag ?? "?"} ${d.place || ""}`],
    ["wildfires", "Hazard", (d) => `${d.category || "Event"}: ${d.title || ""}`],
    ["disasters", "Disaster", (d) => `${d.event_type || "Alert"}: ${d.title || ""}`],
    ["metar", "METAR", (d) => `${d.icao} (${d.flt_cat || "VFR"} · ${d.temp_c ?? "?"}°C)`],
    ["flights", "Flight", (d) => `${d.callsign || "Aircraft"} (${d.altitude_m ?? 0}m)`],
    ["mil_flights", "Mil ADS-B", (d) => `${d.callsign || d.reg || "MIL"} ${d.aircraft_type || ""}`],
    ["hubs", "Airport/Port", (d) => d.name || "Hub"],
    ["outages", "Net Outage", (d) => `${d.country || "Country"} (${d.level || "alert"})`],
  ];

  for (const [key, badge, formatTitle] of specs) {
    const arr = layers[key];
    if (!Array.isArray(arr) || arr.length === 0) continue;
    for (const item of arr) {
      const ilat = Number(item.lat);
      const ilon = Number(item.lon);
      if (!Number.isFinite(ilat) || !Number.isFinite(ilon)) continue;
      const dist = haversineKm(target.lat, target.lon, ilat, ilon);
      if (dist <= radiusKm) {
        findings.push({
          layer: key,
          badge,
          title: formatTitle(item).trim(),
          distance_km: Number(dist.toFixed(1)),
          lat: ilat,
          lon: ilon,
        });
      }
    }
  }
  findings.sort((a, b) => a.distance_km - b.distance_km);
  return findings.slice(0, 14);
}

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};
  try {
    let result = null;
    if (type === "PROPAGATE_SATELLITES") {
      result = propagateSatellites(payload?.records, payload?.nowMs);
    } else if (type === "SIMPLIFY_BORDERS") {
      result = simplifyFeatures(payload?.features, payload?.toleranceDeg ?? 0.25);
    } else if (type === "CLUSTER_POINTS") {
      result = clusterPoints(payload?.points, payload?.cellDeg ?? 0, payload?.maxPoints ?? 650);
    } else if (type === "CORRELATE_EVENTS") {
      result = correlateEvents(payload || {});
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || "Worker error" });
  }
};
