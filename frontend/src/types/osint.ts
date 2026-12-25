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

export interface FlightItem {
  id?: string;
  callsign: string;
  country?: string;
  lat: number;
  lon: number;
  altitude_m: number;
  velocity_ms?: number;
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
  lat: number;
  lon: number;
  url: string;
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
  ts: string;
}

export interface PlaceSearchResult {
  label: string;
  lat: number;
  lon: number;
}

export type LayerKey =
  | "earthquakes"
  | "satellites"
  | "flights"
  | "wildfires"
  | "news"
  | "cctv"
  | "countries"
  | "maritime"
  | "cables"
  | "hubs"
  | "capitals"
  | "weather_grid"
  | "rainRadar"
  | "solarTerminator"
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
