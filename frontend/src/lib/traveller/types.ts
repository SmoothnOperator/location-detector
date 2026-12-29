export type TravellerMode = "drone" | "walk" | "rail" | "drive" | "subsurface";

export interface TokyoFxSettings {
  bloom: boolean;
  wetRoads: boolean;
  rain: boolean;
  reflections: boolean;
  godRays: boolean;
  lightTrails: boolean;
  steam: boolean;
  shadows: boolean;
  neonGrade: boolean;
  scanlines: boolean;
  compareWipe: boolean;
  wipePosition: number; // 0..1 vertical divider position
}

export function defaultFxForTier(tier: "low" | "balanced" | "high"): TokyoFxSettings {
  if (tier === "low") {
    return {
      bloom: false,
      wetRoads: false,
      rain: false,
      reflections: false,
      godRays: false,
      lightTrails: true,
      steam: false,
      shadows: false,
      neonGrade: false,
      scanlines: false,
      compareWipe: false,
      wipePosition: 0.5,
    };
  }
  if (tier === "high") {
    return {
      bloom: true,
      wetRoads: true,
      rain: true,
      reflections: true,
      godRays: true,
      lightTrails: true,
      steam: true,
      shadows: true,
      neonGrade: true,
      scanlines: false,
      compareWipe: false,
      wipePosition: 0.5,
    };
  }
  return {
    bloom: true,
    wetRoads: true,
    rain: false,
    reflections: true,
    godRays: true,
    lightTrails: true,
    steam: true,
    shadows: false,
    neonGrade: true,
    scanlines: false,
    compareWipe: false,
    wipePosition: 0.5,
  };
}

export type TravellerVisualStyle = "real" | "scan" | "pointcloud" | "thermal";

export type BandwidthProfile = "auto" | "low" | "balanced" | "high";

export type TravellerViewMode = "3d" | "streetview";

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface TravellerBuilding {
  id: string;
  name?: string;
  height: number;
  minHeight: number;
  kind: string;
  footprint: Vec2[];
  centroid: Vec2;
  radius: number;
  levels?: number;
  isPart?: boolean;
  roofShape?: string;
  color?: string;
  material?: string;
  hasSignage?: boolean;
}

export interface TravellerRoad {
  id: string;
  name?: string;
  kind: "motorway" | "primary" | "secondary" | "residential" | "service" | "pedestrian" | "crossing";
  width: number;
  points: Vec2[];
  oneway?: boolean;
  lanes?: number;
  bridge?: boolean;
  layer?: number;
  tunnel?: boolean;
}

export interface TravellerRail {
  id: string;
  name?: string;
  kind: "rail" | "subway" | "tram" | "light_rail" | "monorail";
  points: Vec2[];
  elevated?: boolean;
  lineId?: string;
  lineColor?: string;
  operator?: string;
  isShinkansen?: boolean;
}

export interface TravellerPoi {
  id: string;
  name: string;
  kind: "station" | "landmark" | "crossing" | "park" | "plaza";
  pos: Vec2;
  lat: number;
  lon: number;
}

export interface TravellerWater {
  id: string;
  polygon: Vec2[];
}

export interface DistrictChunkData {
  key: string;
  origin: GeoPoint;
  radiusMeters: number;
  source: "osm" | "cache" | "procedural";
  fetchedAt: number;
  buildings: TravellerBuilding[];
  roads: TravellerRoad[];
  rails: TravellerRail[];
  pois: TravellerPoi[];
  waters: TravellerWater[];
  parks?: TravellerWater[];
  signals?: Vec2[];
  trees?: Vec2[];
  byteSize: number;
}

export type TokyoTrafficSource = "live-odpt" | "live-jartic" | "jst-sim";

export interface TravellerDestination {
  id: string;
  code: string;
  label: string;
  subtitle: string;
  lat: number;
  lon: number;
  headingDeg: number;
  altitudeM: number;
  pitchDeg: number;
  timezone: string;
  wardCode?: string;
  cityGroup?: "tokyo" | "world";
  plateauTilesetUrl?: string;
}

export interface TravellerTelemetry {
  lat: number;
  lon: number;
  altM: number;
  aglM: number;
  headingDeg: number;
  pitchDeg: number;
  speedMs: number;
  fps: number;
  dataSource: "osm" | "cache" | "procedural" | "loading";
  bandwidthKbps: number;
  bytesDownloaded: number;
  tilesLoaded: number;
  buildingCount: number;
  roadCount: number;
  railCount: number;
  activeTiles3d: number;
  linkState: "4/4 LIVE" | "3/4 CACHE" | "2/4 LOCAL" | "SYNCING";
  trafficSource?: TokyoTrafficSource;
  liveTrainCount?: number;
  timeOfDayLabel?: string;
  depthM?: number;
  fovDeg?: number;
  rollDeg?: number;
  steeringDeg?: number;
  driveGear?: string;
}

export interface StreetPanoramaItem {
  id: string;
  provider: "panoramax" | "mapillary";
  lat: number;
  lon: number;
  headingDeg: number;
  thumbUrl: string;
  fullUrl: string;
  capturedAt?: string;
  sequenceId?: string;
  nextId?: string;
  prevId?: string;
}

export interface TravellerPresetCandidate {
  id: string;
  code: string;
  name: string;
  status: "SCAN" | "LOCK" | "CLEAR" | "LIVE";
  lat: number;
  lon: number;
  distM?: number;
}

export const TOKYO_DISTRICTS: TravellerDestination[] = [
  {
    id: "shibuya",
    code: "TYO-1",
    label: "Shibuya Scramble",
    subtitle: "Tokyo · Crossing, LED billboards & JR hub",
    lat: 35.6595,
    lon: 139.7006,
    headingDeg: 32,
    altitudeM: 76,
    pitchDeg: -34,
    timezone: "Asia/Tokyo",
    wardCode: "13113",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13113-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "shinjuku",
    code: "TYO-2",
    label: "Shinjuku Station",
    subtitle: "Tokyo · Skyscraper corridor & Cocoon Tower",
    lat: 35.6896,
    lon: 139.7006,
    headingDeg: 252,
    altitudeM: 108,
    pitchDeg: -32,
    timezone: "Asia/Tokyo",
    wardCode: "13104",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13104-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "tokyo-station",
    code: "TYO-3",
    label: "Tokyo Station",
    subtitle: "Tokyo · Marunouchi domes & Shinkansen",
    lat: 35.6812,
    lon: 139.7671,
    headingDeg: 270,
    altitudeM: 94,
    pitchDeg: -34,
    timezone: "Asia/Tokyo",
    wardCode: "13101",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13101-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "ginza",
    code: "TYO-4",
    label: "Ginza Crossing",
    subtitle: "Tokyo · Luxury avenue & Ginza Line",
    lat: 35.6717,
    lon: 139.7649,
    headingDeg: 40,
    altitudeM: 74,
    pitchDeg: -32,
    timezone: "Asia/Tokyo",
    wardCode: "13102",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13102-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "akihabara",
    code: "TYO-5",
    label: "Akihabara",
    subtitle: "Tokyo · Electric Town viaducts & neon",
    lat: 35.6984,
    lon: 139.7731,
    headingDeg: 185,
    altitudeM: 78,
    pitchDeg: -32,
    timezone: "Asia/Tokyo",
    wardCode: "13101",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13101-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "skytree",
    code: "TYO-6",
    label: "Tokyo Skytree",
    subtitle: "Tokyo · 634 m tower & Sumida riverfront",
    lat: 35.7101,
    lon: 139.8107,
    headingDeg: 215,
    altitudeM: 180,
    pitchDeg: -26,
    timezone: "Asia/Tokyo",
    wardCode: "13107",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13107-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "tokyo-tower",
    code: "TYO-7",
    label: "Roppongi & Tower",
    subtitle: "Tokyo · Tokyo Tower 333 m & Minato skyline",
    lat: 35.6586,
    lon: 139.7454,
    headingDeg: 42,
    altitudeM: 145,
    pitchDeg: -28,
    timezone: "Asia/Tokyo",
    wardCode: "13103",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13103-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "odaiba",
    code: "TYO-8",
    label: "Odaiba Bayfront",
    subtitle: "Tokyo · Yurikamome viaduct & bay skyline",
    lat: 35.6272,
    lon: 139.7755,
    headingDeg: 330,
    altitudeM: 120,
    pitchDeg: -28,
    timezone: "Asia/Tokyo",
    wardCode: "13103",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13103-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "asakusa",
    code: "TYO-9",
    label: "Asakusa Gate",
    subtitle: "Tokyo · Kaminarimon Thunder Gate & lantern",
    lat: 35.7111,
    lon: 139.7963,
    headingDeg: 0,
    altitudeM: 28,
    pitchDeg: -8,
    timezone: "Asia/Tokyo",
    wardCode: "13106",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13106-bldg-lod2-notexture-latest/tileset.json",
  },
  {
    id: "kabukicho",
    code: "TYO-10",
    label: "Kabukicho",
    subtitle: "Tokyo · Neon nightlife grid & vertical signs",
    lat: 35.6947,
    lon: 139.7026,
    headingDeg: 25,
    altitudeM: 64,
    pitchDeg: -28,
    timezone: "Asia/Tokyo",
    wardCode: "13104",
    cityGroup: "tokyo",
    plateauTilesetUrl:
      "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13104-bldg-lod2-notexture-latest/tileset.json",
  },
];

export const TRAVELLER_DESTINATIONS: TravellerDestination[] = [
  ...TOKYO_DISTRICTS,
  {
    id: "times-square",
    code: "US04",
    label: "Times Square",
    subtitle: "New York, USA · Midtown grid",
    lat: 40.758,
    lon: -73.9855,
    headingDeg: 205,
    altitudeM: 84,
    pitchDeg: -32,
    timezone: "America/New_York",
    cityGroup: "world",
  },
  {
    id: "london-eye",
    code: "UK11",
    label: "Waterloo & Thames",
    subtitle: "London, UK · Rail hub & riverfront",
    lat: 51.5033,
    lon: -0.1195,
    headingDeg: 120,
    altitudeM: 78,
    pitchDeg: -32,
    timezone: "Europe/London",
    cityGroup: "world",
  },
  {
    id: "paris-chatelet",
    code: "FR08",
    label: "Chatelet & Seine",
    subtitle: "Paris, France · Boulevards & transit",
    lat: 48.8584,
    lon: 2.3469,
    headingDeg: 265,
    altitudeM: 72,
    pitchDeg: -34,
    timezone: "Europe/Paris",
    cityGroup: "world",
  },
  {
    id: "connaught-place",
    code: "IN02",
    label: "Connaught Place",
    subtitle: "New Delhi, India · Radial urban ring",
    lat: 28.6315,
    lon: 77.2167,
    headingDeg: 45,
    altitudeM: 68,
    pitchDeg: -36,
    timezone: "Asia/Kolkata",
    cityGroup: "world",
  },
];
