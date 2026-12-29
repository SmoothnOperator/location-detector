/**
 * Bandwidth-aware OpenStreetMap district loader (buildings, roads, railways,
 * stations, landmarks, water) with multi-mirror fallback, IndexedDB caching,
 * and an instant deterministic procedural district generator so the 3D world
 * is playable at 60 FPS on frame 1 even on slow 5 Mbps connections or offline.
 */

import { sanitizeText } from "@/lib/security";
import { cacheGet, cacheSet } from "./cache";
import {
  BandwidthTracker,
  isTokyoBbox,
  latLonToEnu,
  makeChunkKey,
  mulberry32,
  polygonCentroidAndRadius,
  seedFromLatLon,
} from "./geo";
import type {
  BandwidthProfile,
  DistrictChunkData,
  GeoPoint,
  TravellerBuilding,
  TravellerPoi,
  TravellerRail,
  TravellerRoad,
  TravellerWater,
  Vec2,
} from "./types";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

export function radiusForProfile(profile: "low" | "balanced" | "high"): number {
  if (profile === "low") return 340;
  if (profile === "high") return 620;
  return 460;
}

function classifyRoad(tags: Record<string, string>): {
  kind: TravellerRoad["kind"];
  width: number;
} | null {
  const hw = tags.highway;
  if (!hw) return null;
  if (hw === "crossing" || tags.crossing === "zebra" || tags.crossing === "traffic_signals") {
    return { kind: "crossing", width: 5 };
  }
  if (hw === "motorway" || hw === "trunk" || hw === "motorway_link") {
    return { kind: "motorway", width: 16 };
  }
  if (hw === "primary" || hw === "primary_link") {
    return { kind: "primary", width: 13 };
  }
  if (hw === "secondary" || hw === "tertiary" || hw === "secondary_link" || hw === "tertiary_link") {
    return { kind: "secondary", width: 9.5 };
  }
  if (hw === "pedestrian" || hw === "footway" || hw === "steps" || hw === "path") {
    return { kind: "pedestrian", width: 3.2 };
  }
  if (hw === "service" || hw === "living_street") {
    return { kind: "service", width: 4.5 };
  }
  if (hw === "residential" || hw === "unclassified" || hw === "road") {
    return { kind: "residential", width: 6.8 };
  }
  return null;
}

function classifyRail(tags: Record<string, string>): TravellerRail["kind"] | null {
  const r = tags.railway;
  if (!r) return null;
  if (r === "rail") return "rail";
  if (r === "light_rail") return "light_rail";
  if (r === "tram") return "tram";
  if (r === "subway") return "subway";
  if (r === "monorail") return "monorail";
  return null;
}

function parseBuildingHeight(tags: Record<string, string>, seedKey: string): {
  height: number;
  minHeight: number;
  levels?: number;
} {
  const rawH = tags.height || tags["building:height"];
  const rawMinH = tags.min_height || tags["building:min_height"];
  const rawLevels = tags["building:levels"];
  const levels = rawLevels ? parseFloat(rawLevels) : undefined;
  let height = NaN;
  if (rawH) {
    const m = String(rawH).match(/[\d.]+/);
    if (m) {
      height = parseFloat(m[0]);
      if (/ft|feet|'/i.test(rawH)) height *= 0.3048;
    }
  }
  if (!Number.isFinite(height) || height <= 0) {
    if (levels && Number.isFinite(levels) && levels > 0) {
      height = levels * 3.6 + 1.5;
    } else {
      // Deterministic varied urban fallback height
      let h = 0;
      for (let i = 0; i < seedKey.length; i++) h = (h * 31 + seedKey.charCodeAt(i)) >>> 0;
      const bType = tags.building || "yes";
      if (bType === "commercial" || bType === "office" || bType === "hotel") {
        height = 24 + (h % 48);
      } else if (bType === "apartments" || bType === "residential") {
        height = 12 + (h % 22);
      } else if (bType === "house" || bType === "hut" || bType === "garage") {
        height = 5 + (h % 5);
      } else {
        height = 9 + (h % 26);
      }
    }
  }
  let minHeight = 0;
  if (rawMinH) {
    const mm = String(rawMinH).match(/[\d.]+/);
    if (mm) minHeight = Math.max(0, Math.min(height - 2, parseFloat(mm[0])));
  }
  height = Math.max(3.5, Math.min(340, height));
  return { height, minHeight, levels: Number.isFinite(levels) ? levels : undefined };
}

interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

/** Maps Tokyo railway / metro / Shinkansen OSM tags to accurate line IDs and official livery colors. */
export function classifyTokyoRailLine(tags: Record<string, string>): {
  lineId?: string;
  lineColor: string;
  isShinkansen?: boolean;
  operator?: string;
} {
  const hay = `${tags.name || ""} ${tags["name:en"] || ""} ${tags.ref || ""} ${tags.operator || ""}`.toLowerCase();
  const explicitColor = tags.colour && /^#[0-9a-f]{6}$/i.test(tags.colour) ? tags.colour : undefined;

  if (hay.includes("shinkansen") || hay.includes("新幹線")) {
    return { lineId: "shinkansen", lineColor: "#e0f2fe", isShinkansen: true, operator: "JR" };
  }
  if (hay.includes("yamanote") || hay.includes("山手")) {
    return { lineId: "yamanote", lineColor: "#80c342", operator: "JR East" };
  }
  if (hay.includes("chuo") && (hay.includes("sobu") || hay.includes("総武") || hay.includes("local"))) {
    return { lineId: "chuo_sobu", lineColor: "#ffd400", operator: "JR East" };
  }
  if (hay.includes("chuo") || hay.includes("中央")) {
    return { lineId: "chuo", lineColor: "#f15a22", operator: "JR East" };
  }
  if (hay.includes("keihin") || hay.includes("京浜東北")) {
    return { lineId: "keihin_tohoku", lineColor: "#00b2e5", operator: "JR East" };
  }
  if (hay.includes("saikyo") || hay.includes("埼京")) {
    return { lineId: "saikyo", lineColor: "#00ac9a", operator: "JR East" };
  }
  if (hay.includes("shonan") || hay.includes("湘南新宿")) {
    return { lineId: "shonan_shinjuku", lineColor: "#e21f26", operator: "JR East" };
  }
  if (hay.includes("ginza") || hay.includes("銀座")) {
    return { lineId: "ginza", lineColor: "#ff9500", operator: "Tokyo Metro" };
  }
  if (hay.includes("marunouchi") || hay.includes("丸ノ内")) {
    return { lineId: "marunouchi", lineColor: "#f62e36", operator: "Tokyo Metro" };
  }
  if (hay.includes("fukutoshin") || hay.includes("副都心")) {
    return { lineId: "fukutoshin", lineColor: "#9c5e31", operator: "Tokyo Metro" };
  }
  if (hay.includes("hanzomon") || hay.includes("半蔵門")) {
    return { lineId: "hanzomon", lineColor: "#8f76d6", operator: "Tokyo Metro" };
  }
  if (hay.includes("hibiya") || hay.includes("日比谷")) {
    return { lineId: "hibiya", lineColor: "#b5b5ac", operator: "Tokyo Metro" };
  }
  if (hay.includes("tozai") || hay.includes("東西")) {
    return { lineId: "tozai", lineColor: "#009bbf", operator: "Tokyo Metro" };
  }
  if (hay.includes("chiyoda") || hay.includes("千代田")) {
    return { lineId: "chiyoda", lineColor: "#00bb85", operator: "Tokyo Metro" };
  }
  if (hay.includes("yurakucho") || hay.includes("有楽町")) {
    return { lineId: "yurakucho", lineColor: "#c1a470", operator: "Tokyo Metro" };
  }
  if (hay.includes("oedo") || hay.includes("大江戸")) {
    return { lineId: "oedo", lineColor: "#b6007a", operator: "Toei" };
  }
  if (hay.includes("yurikamome") || hay.includes("ゆりかもめ")) {
    return { lineId: "yurikamome", lineColor: "#00a6d6", operator: "Yurikamome" };
  }
  if (hay.includes("rinkai") || hay.includes("りんかい")) {
    return { lineId: "rinkai", lineColor: "#004b93", operator: "TWR" };
  }
  if (hay.includes("tokyu") || hay.includes("東急") || hay.includes("toyoko")) {
    return { lineId: "tokyu", lineColor: "#da0442", operator: "Tokyu" };
  }
  if (hay.includes("odakyu") || hay.includes("小田急")) {
    return { lineId: "odakyu", lineColor: "#0080c6", operator: "Odakyu" };
  }
  if (hay.includes("keio") || hay.includes("京王")) {
    return { lineId: "keio", lineColor: "#dd0077", operator: "Keio" };
  }
  if (hay.includes("monorail")) {
    return { lineId: "monorail", lineColor: "#00a6d6", operator: "Monorail" };
  }
  return {
    lineColor: explicitColor || (tags.railway === "subway" ? "#38bdf8" : "#80c342"),
    operator: tags.operator ? sanitizeText(tags.operator, 24) : undefined,
  };
}

function buildOverpassQuery(origin: GeoPoint, radiusM: number): string {
  const cosLat = Math.max(0.1, Math.cos((origin.lat * Math.PI) / 180));
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * cosLat);
  const s = (origin.lat - dLat).toFixed(5);
  const w = (origin.lon - dLon).toFixed(5);
  const n = (origin.lat + dLat).toFixed(5);
  const e = (origin.lon + dLon).toFixed(5);
  const bbox = `${s},${w},${n},${e}`;
  return [
    `[out:json][timeout:12][maxsize:67108864];`,
    `(`,
    `way["building"](${bbox});`,
    `way["building:part"](${bbox});`,
    `way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|pedestrian|living_street|motorway_link|primary_link|secondary_link|tertiary_link)$"](${bbox});`,
    `way["railway"~"^(rail|light_rail|tram|monorail|subway)$"](${bbox});`,
    `way["natural"="water"](${bbox});`,
    `way["leisure"="park"](${bbox});`,
    `node["railway"="station"](${bbox});`,
    `node["tourism"~"^(attraction|viewpoint|museum)$"](${bbox});`,
    `node["highway"="traffic_signals"](${bbox});`,
    `node["natural"="tree"](${bbox});`,
    `);`,
    `out geom qt;`,
  ].join("");
}

function parseOverpassResponse(
  elements: OverpassElement[],
  origin: GeoPoint,
  radiusMeters: number,
  key: string,
  byteSize: number,
  maxBuildings: number
): DistrictChunkData {
  const buildings: TravellerBuilding[] = [];
  const roads: TravellerRoad[] = [];
  const rails: TravellerRail[] = [];
  const pois: TravellerPoi[] = [];
  const waters: TravellerWater[] = [];
  const parks: TravellerWater[] = [];
  const signals: Vec2[] = [];
  const trees: Vec2[] = [];
  const inTokyo = isTokyoBbox(origin.lat, origin.lon);

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tags = el.tags || {};

    if (el.type === "node" && typeof el.lat === "number" && typeof el.lon === "number") {
      if (tags.highway === "traffic_signals") {
        if (signals.length < 180) signals.push(latLonToEnu(el.lat, el.lon, origin));
        continue;
      }
      if (tags.natural === "tree") {
        if (trees.length < 320) trees.push(latLonToEnu(el.lat, el.lon, origin));
        continue;
      }
      const name = sanitizeText(tags.name || tags["name:en"] || "", 60);
      if (name && pois.length < 48) {
        const kind: TravellerPoi["kind"] =
          tags.railway === "station" ? "station" : "landmark";
        pois.push({
          id: `n${el.id}`,
          name,
          kind,
          pos: latLonToEnu(el.lat, el.lon, origin),
          lat: el.lat,
          lon: el.lon,
        });
      }
      continue;
    }

    if (el.type !== "way" || !Array.isArray(el.geometry) || el.geometry.length < 2) {
      continue;
    }

    const pts: Vec2[] = el.geometry.map((g) => latLonToEnu(g.lat, g.lon, origin));

    if ((tags.building || tags["building:part"]) && pts.length >= 4 && buildings.length < maxBuildings) {
      const footprint =
        pts[0].x === pts[pts.length - 1].x && pts[0].z === pts[pts.length - 1].z
          ? pts.slice(0, -1)
          : pts;
      if (footprint.length >= 3) {
        const { centroid, radius } = polygonCentroidAndRadius(footprint);
        if (radius >= 1.5 && radius <= 240) {
          const { height, minHeight, levels } = parseBuildingHeight(tags, String(el.id));
          const bName = tags.name ? sanitizeText(tags.name, 60) : undefined;
          const rawKind = tags.building || tags["building:part"] || "yes";
          const bColor =
            tags["building:colour"] && /^#[0-9a-f]{6}$/i.test(tags["building:colour"])
              ? tags["building:colour"]
              : undefined;
          buildings.push({
            id: `${tags["building:part"] ? "bp" : "b"}${el.id}`,
            name: bName,
            height,
            minHeight,
            kind: sanitizeText(rawKind, 24) || "yes",
            footprint,
            centroid,
            radius,
            levels,
            isPart: Boolean(tags["building:part"]),
            roofShape: tags["roof:shape"] ? sanitizeText(tags["roof:shape"], 16) : undefined,
            color: bColor,
            material: tags["building:material"]
              ? sanitizeText(tags["building:material"], 20)
              : undefined,
            hasSignage:
              inTokyo &&
              height >= 16 &&
              height <= 110 &&
              (rawKind === "commercial" || rawKind === "retail" || rawKind === "yes") &&
              el.id % 5 === 0,
          });
        }
      }
      continue;
    }

    const roadMeta = classifyRoad(tags);
    if (roadMeta && roads.length < 560) {
      const parsedLanes = tags.lanes ? parseInt(tags.lanes, 10) : undefined;
      const parsedLayer = tags.layer ? parseInt(tags.layer, 10) : 0;
      const isBridge = tags.bridge === "yes" || (Number.isFinite(parsedLayer) && parsedLayer >= 1);
      const isTunnel = tags.tunnel === "yes" || (Number.isFinite(parsedLayer) && parsedLayer < 0);
      const laneWidthBoost =
        parsedLanes && Number.isFinite(parsedLanes) && parsedLanes >= 2
          ? Math.max(roadMeta.width, Math.min(26, parsedLanes * 3.3))
          : roadMeta.width;
      roads.push({
        id: `r${el.id}`,
        name: tags.name ? sanitizeText(tags.name, 60) : undefined,
        kind: roadMeta.kind,
        width: laneWidthBoost,
        points: pts,
        oneway: tags.oneway === "yes",
        lanes: Number.isFinite(parsedLanes) ? parsedLanes : undefined,
        bridge: isBridge,
        layer: Number.isFinite(parsedLayer) ? parsedLayer : 0,
        tunnel: isTunnel,
      });
      continue;
    }

    const railKind = classifyRail(tags);
    if (railKind && rails.length < 180) {
      const lineMeta = inTokyo
        ? classifyTokyoRailLine(tags)
        : { lineColor: railKind === "subway" ? "#38bdf8" : "#f59e0b" };
      const parsedLayer = tags.layer ? parseInt(tags.layer, 10) : 0;
      const elevated =
        tags.bridge === "yes" || (Number.isFinite(parsedLayer) && parsedLayer >= 1);
      rails.push({
        id: `t${el.id}`,
        name: tags.name ? sanitizeText(tags.name, 60) : undefined,
        kind: railKind,
        points: pts,
        elevated,
        lineId: lineMeta.lineId,
        lineColor: lineMeta.lineColor,
        operator: lineMeta.operator,
        isShinkansen: lineMeta.isShinkansen,
      });
      continue;
    }

    if (tags.natural === "water" && pts.length >= 4 && waters.length < 36) {
      waters.push({ id: `w${el.id}`, polygon: pts.slice(0, -1) });
      continue;
    }

    if (tags.leisure === "park" && pts.length >= 4 && parks.length < 32) {
      parks.push({ id: `pk${el.id}`, polygon: pts.slice(0, -1) });
    }
  }

  return {
    key,
    origin,
    radiusMeters,
    source: "osm",
    fetchedAt: Date.now(),
    buildings,
    roads,
    rails,
    pois,
    waters,
    parks,
    signals,
    trees,
    byteSize,
  };
}

/**
 * Generates a rich deterministic urban grid district instantly (0 ms network)
 * featuring main boulevards, a diagonal scramble crossing, railway corridor,
 * station plaza, and varied mid/high-rise buildings.
 */
export function generateProceduralDistrict(
  origin: GeoPoint,
  radiusMeters: number
): DistrictChunkData {
  const rng = mulberry32(seedFromLatLon(origin.lat, origin.lon));
  const buildings: TravellerBuilding[] = [];
  const roads: TravellerRoad[] = [];
  const rails: TravellerRail[] = [];
  const pois: TravellerPoi[] = [];

  const gridStep = 78;
  const extent = Math.min(480, Math.max(300, radiusMeters));
  const lines = Math.floor(extent / gridStep);

  // Avenue grid
  for (let i = -lines; i <= lines; i++) {
    const pos = i * gridStep;
    const isMain = i === 0 || Math.abs(i) === 2;
    roads.push({
      id: `proc_rx_${i}`,
      name: isMain ? "Central Avenue" : "Cross Street",
      kind: isMain ? "primary" : "residential",
      width: isMain ? 14 : 7.5,
      points: [
        { x: -extent, z: pos },
        { x: extent, z: pos },
      ],
    });
    roads.push({
      id: `proc_rz_${i}`,
      name: isMain ? "Station Boulevard" : "Side Lane",
      kind: isMain ? "primary" : "residential",
      width: isMain ? 14 : 7.5,
      points: [
        { x: pos, z: -extent },
        { x: pos, z: extent },
      ],
    });
  }

  // Diagonal scramble crossing near origin
  roads.push({
    id: "proc_diag_1",
    kind: "crossing",
    width: 5,
    points: [
      { x: -24, z: -24 },
      { x: 24, z: 24 },
    ],
  });
  roads.push({
    id: "proc_diag_2",
    kind: "crossing",
    width: 5,
    points: [
      { x: -24, z: 24 },
      { x: 24, z: -24 },
    ],
  });

  // Double-track elevated/surface railway corridor running slightly offset
  const inTokyo = isTokyoBbox(origin.lat, origin.lon);
  const railZ = -gridStep * 0.52;
  rails.push({
    id: "proc_rail_main_a",
    name: inTokyo ? "JR Yamanote Line" : "Metro Corridor A",
    kind: "rail",
    elevated: inTokyo,
    lineId: inTokyo ? "yamanote" : undefined,
    lineColor: inTokyo ? "#80c342" : "#f59e0b",
    operator: inTokyo ? "JR East" : undefined,
    points: [
      { x: -extent, z: railZ - 2.6 },
      { x: extent, z: railZ - 2.6 },
    ],
  });
  rails.push({
    id: "proc_rail_main_b",
    name: inTokyo ? "Tokyo Metro Ginza Line" : "Metro Corridor B",
    kind: inTokyo ? "subway" : "rail",
    elevated: inTokyo,
    lineId: inTokyo ? "ginza" : undefined,
    lineColor: inTokyo ? "#ff9500" : "#38bdf8",
    operator: inTokyo ? "Tokyo Metro" : undefined,
    points: [
      { x: -extent, z: railZ + 2.6 },
      { x: extent, z: railZ + 2.6 },
    ],
  });
  if (inTokyo) {
    rails.push({
      id: "proc_rail_chuo",
      name: "JR Chuo Rapid Line",
      kind: "rail",
      elevated: true,
      lineId: "chuo",
      lineColor: "#f15a22",
      operator: "JR East",
      points: [
        { x: -extent, z: railZ - 7.8 },
        { x: extent, z: railZ - 7.8 },
      ],
    });
  }

  // Elevated Shuto Expressway style overpass for Tokyo realism
  if (inTokyo) {
    roads.push({
      id: "proc_shuto_exp",
      name: "Shuto Expressway Route 3",
      kind: "motorway",
      width: 14,
      lanes: 4,
      bridge: true,
      layer: 1,
      points: [
        { x: -extent, z: gridStep * 1.05 },
        { x: extent, z: gridStep * 1.05 },
      ],
    });
  }

  // City blocks filled with varied towers, setbacks & low-rise structures
  let bid = 0;
  const signals: Vec2[] = [];
  const trees: Vec2[] = [];
  for (let i = -lines; i <= lines; i += 1) {
    if (Math.abs(i) <= 2) {
      signals.push({ x: i * gridStep + 9, z: 9 });
      signals.push({ x: i * gridStep - 9, z: -9 });
    }
    if (i !== 0) {
      trees.push({ x: i * gridStep + 10.5, z: gridStep * 0.5 });
      trees.push({ x: i * gridStep - 10.5, z: -gridStep * 0.9 });
    }
  }
  for (let gx = -lines; gx < lines; gx++) {
    for (let gz = -lines; gz < lines; gz++) {
      // Leave central plaza & scramble crossing clear
      if ((gx === 0 || gx === -1) && (gz === 0 || gz === -1)) {
        if (rng() > 0.65) continue;
      }
      const bx0 = gx * gridStep + 11;
      const bx1 = (gx + 1) * gridStep - 11;
      const bz0 = gz * gridStep + 11;
      const bz1 = (gz + 1) * gridStep - 11;
      const blockCz = (bz0 + bz1) / 2;
      if (Math.abs(blockCz - railZ) < 16) continue;

      const subCount = 2 + Math.floor(rng() * 2);
      const subW = (bx1 - bx0 - (subCount - 1) * 4) / subCount;
      for (let s = 0; s < subCount; s++) {
        const x0 = bx0 + s * (subW + 4);
        const x1 = x0 + subW - rng() * 3;
        const z0 = bz0 + rng() * 4;
        const z1 = bz1 - rng() * 4;
        const cx = (x0 + x1) / 2;
        const cz = (z0 + z1) / 2;
        const dist = Math.hypot(cx, cz);
        const coreBoost = Math.max(0, 1 - dist / extent);
        const height = 10 + rng() * 28 + coreBoost * (28 + rng() * 58);
        const footprint: Vec2[] = [
          { x: x0, z: z0 },
          { x: x1, z: z0 },
          { x: x1, z: z1 },
          { x: x0, z: z1 },
        ];
        const kind = height > 44 ? "commercial" : height > 26 ? "office" : "apartments";
        buildings.push({
          id: `pb_${bid++}`,
          height,
          minHeight: 0,
          kind,
          footprint,
          centroid: { x: cx, z: cz },
          radius: Math.hypot(x1 - x0, z1 - z0) * 0.5,
          hasSignage: inTokyo && height >= 18 && height <= 95 && rng() > 0.72,
        });
      }
    }
  }

  pois.push(
    { id: "pp_station", name: inTokyo ? "Shibuya Station" : "Central Rail Hub", kind: "station", pos: { x: 0, z: railZ }, lat: origin.lat, lon: origin.lon },
    { id: "pp_xing", name: inTokyo ? "Shibuya Scramble" : "Main Scramble", kind: "crossing", pos: { x: 0, z: 0 }, lat: origin.lat, lon: origin.lon }
  );

  return {
    key: `proc_${origin.lat.toFixed(4)}_${origin.lon.toFixed(4)}`,
    origin,
    radiusMeters: extent,
    source: "procedural",
    fetchedAt: Date.now(),
    buildings,
    roads,
    rails,
    pois,
    waters: [],
    parks: [],
    signals,
    trees,
    byteSize: 0,
  };
}

export async function loadDistrictChunk(
  origin: GeoPoint,
  profile: Exclude<BandwidthProfile, "auto">,
  bandwidth: BandwidthTracker,
  signal?: AbortSignal
): Promise<DistrictChunkData> {
  const radiusM = radiusForProfile(profile);
  const key = `${makeChunkKey(origin.lat, origin.lon, radiusM)}_v2`;
  const maxBuildings = profile === "low" ? 420 : profile === "high" ? 1250 : 780;

  // 1. Instant hit from memory or IndexedDB (0 network bytes!)
  const cached = await cacheGet<DistrictChunkData>(key);
  if (cached && cached.buildings.length > 0) {
    return { ...cached, source: "cache" };
  }

  // 2. Try Overpass mirrors sequentially with short timeout so slow mirrors never stall
  const query = buildOverpassQuery(origin, radiusM);
  const timeoutMs = profile === "low" ? 6500 : 9000;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) break;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const text = await res.text();
      const byteSize = text.length;
      bandwidth.record(byteSize);
      const json = JSON.parse(text) as { elements?: OverpassElement[] };
      if (!Array.isArray(json.elements) || json.elements.length === 0) continue;

      const chunk = parseOverpassResponse(
        json.elements,
        origin,
        radiusM,
        key,
        byteSize,
        maxBuildings
      );
      if (chunk.buildings.length > 0 || chunk.roads.length > 0) {
        // Persist compact OSM chunk to IndexedDB for instant revisits
        void cacheSet(key, chunk);
        return chunk;
      }
    } catch {
      // Try next mirror transparently
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onParentAbort);
    }
  }

  // 3. Offline / timeout fallback — still fully playable with smooth 60fps geometry
  return generateProceduralDistrict(origin, radiusM);
}
