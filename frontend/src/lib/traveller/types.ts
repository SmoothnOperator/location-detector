export type TravellerMode = "drone" | "walk" | "rail";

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
}

export interface TravellerRoad {
  id: string;
  name?: string;
  kind: "motorway" | "primary" | "secondary" | "residential" | "service" | "pedestrian" | "crossing";
  width: number;
  points: Vec2[];
  oneway?: boolean;
}

export interface TravellerRail {
  id: string;
  name?: string;
  kind: "rail" | "subway" | "tram" | "light_rail" | "monorail";
  points: Vec2[];
  elevated?: boolean;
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
  byteSize: number;
}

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

export const TRAVELLER_DESTINATIONS: TravellerDestination[] = [
  {
    id: "shibuya",
    code: "JV20",
    label: "Shibuya Scramble",
    subtitle: "Tokyo, Japan · High-density rail & crossing",
    lat: 35.6595,
    lon: 139.7006,
    headingDeg: 32,
    altitudeM: 74.8,
    pitchDeg: -36,
    timezone: "Asia/Tokyo",
  },
  {
    id: "shinjuku",
    code: "JV17",
    label: "Shinjuku Station",
    subtitle: "Tokyo, Japan · Skyscraper corridor",
    lat: 35.6896,
    lon: 139.7006,
    headingDeg: 18,
    altitudeM: 92,
    pitchDeg: -34,
    timezone: "Asia/Tokyo",
  },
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
  },
];
