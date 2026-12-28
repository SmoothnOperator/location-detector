export interface Prediction {
  rank: number;
  lat: number;
  lon: number;
  probability: number;
  place_name?: string | null;
  google_maps_url: string;
}

export interface ActualPoint {
  lat: number;
  lon: number;
  source?: string;
}

export interface ExifInfo {
  resolution?: string | null;
  camera?: string | null;
  datetime?: string | null;
}

export interface LandmarkItem {
  name: string;
  kind: string;
  lat: number;
  lon: number;
}

export interface WeatherInfo {
  temp_c?: number | null;
  wind_kmh?: number | null;
  wind_dir_deg?: number | null;
  precip_mm?: number | null;
  weather_code?: number | null;
  timezone?: string | null;
}

export interface PointIntel {
  lat: number;
  lon: number;
  capital?: {
    nearest_capital: string;
    country: string;
    distance_km: number;
    approx_utc_offset: string;
    approx_local_time: string;
  };
  weather?: WeatherInfo | null;
  place_name?: string | null;
  nearest_cctv?: CctvFeed | null;
}

export interface EarthquakeItem {
  id?: string;
  lat: number;
  lon: number;
  mag?: number;
  place: string;
}

export interface SatelliteItem {
  id?: string;
  name: string;
  lat: number;
  lon: number;
  altitude_km: number;
  velocity_kmh?: number;
  source?: string;
}

export type FlightCategory =
  | "commercial"
  | "private"
  | "jets"
  | "military"
  | "cargo"
  | "helicopters";

export type FlightStatus =
  | "emergency"
  | "takeoff"
  | "climbing"
  | "cruising"
  | "descending"
  | "approach"
  | "holding"
  | "taxi"
  | "ground";

export interface FlightCountryStat {
  country: string;
  iso2: string;
  flag: string;
  count: number;
}

export interface FlightFeedMeta {
  updatedAt: string | null;
  countriesActive: number;
  statusCounts: Partial<Record<FlightStatus, number>>;
  countries: FlightCountryStat[];
  sources: string[];
}

export interface FlightItem {
  id?: string;
  callsign: string;
  country?: string;
  country_iso?: string;
  lat: number;
  lon: number;
  altitude_m: number;
  velocity_ms?: number;
  track?: number;
  vertical_rate_ms?: number | null;
  squawk?: string | null;
  registration?: string | null;
  aircraft_type?: string | null;
  aircraft_desc?: string | null;
  adsb_category?: string | null;
  category?: FlightCategory;
  status?: FlightStatus;
  status_label?: string;
  signal_age_s?: number;
  last_seen_ts?: number;
  privacy?: "ladd" | "pia" | null;
  emergency?: boolean;
  on_ground?: boolean;
  source?: string;
}

export interface AirportRef {
  icao?: string | null;
  iata?: string | null;
  name?: string | null;
  municipality?: string | null;
  country?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export interface AircraftIntel {
  icao24: string;
  callsign?: string | null;
  aircraft: {
    type?: string | null;
    icao_type?: string | null;
    manufacturer?: string | null;
    registration?: string | null;
    owner?: string | null;
    country?: string | null;
    country_iso?: string | null;
    operator_code?: string | null;
    photo_url?: string | null;
  };
  live?: FlightItem | null;
  route?: {
    callsign_iata?: string | null;
    airline?: string | null;
    origin: AirportRef;
    destination: AirportRef;
    distance_km?: number | null;
  } | null;
  links?: {
    flightaware?: string | null;
    adsbexchange?: string | null;
    radarbox?: string | null;
  };
  sources?: string[];
}

export interface WildfireItem {
  id?: string;
  title: string;
  category: string;
  lat: number;
  lon: number;
  date?: string;
}

export interface NewsIncidentItem {
  name: string;
  count: number;
  lat: number;
  lon: number;
  source?: string;
}

export interface LiveNewsItem {
  id?: string;
  title: string;
  summary?: string;
  link?: string;
  published?: string;
  source: string;
  location?: string | null;
  lat?: number | null;
  lon?: number | null;
  geocoded?: boolean;
}

export interface CableItem {
  id?: string;
  name: string;
  color?: string;
  coords: [number, number][];
}

export interface HubItem {
  name: string;
  kind: "airport" | "port" | string;
  lat: number;
  lon: number;
}

export interface CapitalItem {
  city: string;
  country: string;
  lat: number;
  lon: number;
  tz_offset?: number;
}

export interface MaritimeItem {
  id?: string;
  name: string;
  lat: number;
  lon: number;
  kind: string;
  source?: string;
}

export interface CctvFeed {
  id?: string;
  name: string;
  city?: string;
  country?: string;
  region?: string;
  lat: number;
  lon: number;
  url: string;
  stream_url?: string | null;
  preview_url?: string | null;
  media_type?: "mp4" | "hls" | "mjpeg" | "jpg" | "link";
  source?: string;
  distance_km?: number;
}

export interface WeatherGridItem {
  city: string;
  lat: number;
  lon: number;
  temp_c?: number | null;
  wind_kmh?: number | null;
  wind_dir_deg?: number | null;
  precip_mm?: number | null;
  source?: string;
}

export interface CountryItem {
  iso2: string;
  iso3: string;
  name: string;
  capital?: string;
  lat: number;
  lon: number;
  population?: number | null;
  region?: string;
  flag_emoji?: string;
  flag_url?: string;
  source?: string;
}

export interface CountryIntel extends CountryItem {
  official_name?: string;
  area_km2?: number | null;
  subregion?: string;
  un_member?: boolean;
  currencies?: string[];
  languages?: string[];
  borders?: string[];
  indicators?: {
    gdp_usd?: number | null;
    gdp_year?: string | null;
    internet_pct?: number | null;
    internet_year?: string | null;
    pop_density?: number | null;
    density_year?: string | null;
    source?: string;
  };
  weather?: WeatherInfo | null;
  activity?: {
    news: LiveNewsItem[];
    news_count: number;
    earthquakes: (EarthquakeItem & { distance_km?: number })[];
    earthquakes_count: number;
    wildfires: (WildfireItem & { distance_km?: number })[];
    wildfires_count: number;
    flights_count: number;
    hubs: (HubItem & { distance_km?: number })[];
    hubs_count: number;
    cctv: CctvFeed[];
    cctv_count: number;
  };
}

export interface RainFrame {
  time: number;
  path: string;
  host: string;
  kind: "past" | "nowcast";
}

export interface FlyTarget {
  lat: number;
  lng: number;
  zoom?: number;
  altitude?: number;
  ts: number;
}

export interface HistoryEntry {
  id: number;
  label: string;
  predictions: Prediction[];
  errorKm: number | null;
  reasoning?: ReasoningInfo | null;
  ts: string;
}

export interface EnvironmentSignals {
  architecture?: string;
  vegetation_terrain?: string;
  road_and_traffic?: string;
  signage_and_language?: string;
  utilities_and_plates?: string;
  climate_and_lighting?: string;
}

export interface ReasoningInfo {
  selected_rank?: number;
  refined_lat?: number;
  refined_lon?: number;
  country_guess?: string;
  region_guess?: string;
  confidence_tier?: string;
  environment_signals?: EnvironmentSignals | null;
  ocr_match_summary?: string;
  evidence_clues?: string[];
  provider?: string;
  model?: string;
  mode?: string;
}

export interface StreamStage {
  step: string;
  status: "done" | "skipped" | "running" | string;
  ms?: number;
}

export interface VerifyImageryData {
  lat: number;
  lon: number;
  esri_tile?: { z: number; x: number; y: number; url: string };
  mapillary_configured?: boolean;
  mapillary_images?: {
    id: string;
    thumb_1024_url: string;
    compass_angle?: number | null;
  }[];
}

export interface AssistantAction {
  type: "fly_to" | "set_layers" | "query_scans" | "open_country_intel" | string;
  lat?: number;
  lon?: number;
  altitude?: number;
  enable?: string[];
  disable?: string[];
  country?: string;
  max_error_km?: number;
  iso2?: string;
}

export interface AssistantResponse {
  summary: string;
  actions: AssistantAction[];
  provider?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scans?: any[];
}

export interface SweepCircle {
  lat: number;
  lon: number;
  radiusKm: number;
}

export interface SweepItem {
  layer: string;
  title: string;
  lat: number;
  lon: number;
  distance_km: number;
  source?: string;
  url?: string | null;
}

export interface SweepResult {
  center?: { lat: number; lon: number };
  radius_km?: number;
  count: number;
  counts_by_layer?: Record<string, number>;
  items: SweepItem[];
  type?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  features?: any[];
}

export interface ReconData {
  target: string;
  resolved_ip?: string | null;
  lat?: number | null;
  lon?: number | null;
  geo?: {
    city?: string;
    region?: string;
    country?: string;
    asn?: string;
    isp?: string;
  } | null;
  whois?: {
    registrar?: string;
    creation_date?: string;
  } | null;
  dns_records?: Record<string, string[]>;
  threat_intel?: {
    listed?: boolean;
    url_count?: number;
    status?: string;
  } | null;
}

export interface ReconArc {
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  label?: string;
}

export interface ViewportBounds {
  lat: number;
  lng: number;
  altitude: number;
  bbox: [number, number, number, number];
}

export interface PlaceSearchResult {
  label: string;
  lat: number;
  lon: number;
}

export type GlobeTheme = "obsidian" | "earth" | "tactical" | "thermal";

export type LayerKey =
  | "earthquakes"
  | "satellites"
  | "flights"
  | "private"
  | "jets"
  | "military"
  | "cargo"
  | "helicopters"
  | "wildfires"
  | "news"
  | "cctv"
  | "cctv_previews"
  | "countries"
  | "maritime"
  | "cables"
  | "hubs"
  | "capitals"
  | "weather_grid"
  | "rainRadar"
  | "clouds"
  | "heatmap"
  | "confidenceArcs";

export type ActiveLayersMap = Record<LayerKey, boolean>;

export interface LayerDataMap {
  earthquakes: EarthquakeItem[];
  satellites: SatelliteItem[];
  flights: FlightItem[];
  wildfires: WildfireItem[];
  news: NewsIncidentItem[];
  cctv: CctvFeed[];
  countries: CountryItem[];
  maritime: MaritimeItem[];
  cables: CableItem[];
  hubs: HubItem[];
  capitals: CapitalItem[];
  weather_grid: WeatherGridItem[];
  live_news: LiveNewsItem[];
}
