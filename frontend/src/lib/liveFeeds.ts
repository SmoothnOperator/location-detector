/**
 * 24/7 Live OSINT data adapter for GeoDetector (Next.js + TypeScript).
 * Tries the local/configured FastAPI backend (/api/...) first, and falls back
 * directly to CORS-enabled public APIs when hosted statically on GitHub Pages.
 */

import { safeHttpUrl, sanitizeText, validateApiBaseUrl } from "@/lib/security";
import type {
  AircraftIntel,
  CableItem,
  CapitalItem,
  CctvFeed,
  CountryIntel,
  CountryItem,
  EarthquakeItem,
  FlightCategory,
  FlightFeedMeta,
  FlightItem,
  FlightStatus,
  HubItem,
  LayerDataMap,
  LayerKey,
  LiveNewsItem,
  MaritimeItem,
  NewsIncidentItem,
  PlaceSearchResult,
  PointIntel,
  RainFrame,
  SatelliteItem,
  WeatherGridItem,
  WildfireItem,
} from "@/types/osint";

export const MAJOR_HUBS: HubItem[] = [
  { name: "DEL — Indira Gandhi Intl", kind: "airport", lat: 28.5562, lon: 77.1 },
  { name: "BOM — Chhatrapati Shivaji Intl", kind: "airport", lat: 19.0896, lon: 72.8656 },
  { name: "BLR — Kempegowda Intl", kind: "airport", lat: 13.1986, lon: 77.7066 },
  { name: "DXB — Dubai Intl", kind: "airport", lat: 25.2532, lon: 55.3657 },
  { name: "SIN — Singapore Changi", kind: "airport", lat: 1.3644, lon: 103.9915 },
  { name: "LHR — London Heathrow", kind: "airport", lat: 51.47, lon: -0.4543 },
  { name: "CDG — Paris Charles de Gaulle", kind: "airport", lat: 49.0097, lon: 2.5479 },
  { name: "FRA — Frankfurt", kind: "airport", lat: 50.0379, lon: 8.5622 },
  { name: "AMS — Amsterdam Schiphol", kind: "airport", lat: 52.3105, lon: 4.7683 },
  { name: "IST — Istanbul Airport", kind: "airport", lat: 41.2753, lon: 28.7519 },
  { name: "HND — Tokyo Haneda", kind: "airport", lat: 35.5494, lon: 139.7798 },
  { name: "ICN — Seoul Incheon", kind: "airport", lat: 37.4602, lon: 126.4407 },
  { name: "HKG — Hong Kong Intl", kind: "airport", lat: 22.308, lon: 113.9185 },
  { name: "PEK — Beijing Capital", kind: "airport", lat: 40.0799, lon: 116.6031 },
  { name: "BKK — Bangkok Suvarnabhumi", kind: "airport", lat: 13.69, lon: 100.7501 },
  { name: "JFK — New York JFK", kind: "airport", lat: 40.6413, lon: -73.7781 },
  { name: "ATL — Atlanta Hartsfield", kind: "airport", lat: 33.6407, lon: -84.4277 },
  { name: "ORD — Chicago O'Hare", kind: "airport", lat: 41.9742, lon: -87.9073 },
  { name: "LAX — Los Angeles Intl", kind: "airport", lat: 33.9416, lon: -118.4085 },
  { name: "GRU — São Paulo Guarulhos", kind: "airport", lat: -23.4356, lon: -46.4731 },
  { name: "JNB — Johannesburg O.R. Tambo", kind: "airport", lat: -26.1367, lon: 28.2411 },
  { name: "CAI — Cairo Intl", kind: "airport", lat: 30.1219, lon: 31.4056 },
  { name: "SYD — Sydney Kingsford Smith", kind: "airport", lat: -33.9399, lon: 151.1753 },
  { name: "Port of Singapore", kind: "port", lat: 1.2644, lon: 103.822 },
  { name: "Port of Shanghai", kind: "port", lat: 31.2304, lon: 121.4737 },
  { name: "Port of Rotterdam", kind: "port", lat: 51.9244, lon: 4.4777 },
  { name: "Port of Busan", kind: "port", lat: 35.1028, lon: 129.0403 },
  { name: "Jebel Ali Port (Dubai)", kind: "port", lat: 24.9857, lon: 55.0273 },
  { name: "Nhava Sheva / JNPT (Mumbai)", kind: "port", lat: 18.9499, lon: 72.9502 },
  { name: "Port of Chennai", kind: "port", lat: 13.0844, lon: 80.2921 },
  { name: "Port of Los Angeles", kind: "port", lat: 33.7406, lon: -118.272 },
  { name: "Port of New York & NJ", kind: "port", lat: 40.6697, lon: -74.1422 },
  { name: "Port of Suez", kind: "port", lat: 29.9668, lon: 32.5498 },
  { name: "Port of Santos (Brazil)", kind: "port", lat: -23.9608, lon: -46.3336 },
  { name: "Port of Durban", kind: "port", lat: -29.8723, lon: 31.0292 },
];

export const WORLD_CAPITALS: CapitalItem[] = [
  { city: "New Delhi", country: "India", lat: 28.6139, lon: 77.209 },
  { city: "Beijing", country: "China", lat: 39.9042, lon: 116.4074 },
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503 },
  { city: "Seoul", country: "South Korea", lat: 37.5665, lon: 126.978 },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Bangkok", country: "Thailand", lat: 13.7563, lon: 100.5018 },
  { city: "Jakarta", country: "Indonesia", lat: -6.2088, lon: 106.8456 },
  { city: "Dubai", country: "UAE", lat: 25.2048, lon: 55.2708 },
  { city: "Riyadh", country: "Saudi Arabia", lat: 24.7136, lon: 46.6753 },
  { city: "Ankara", country: "Turkey", lat: 39.9334, lon: 32.8597 },
  { city: "Moscow", country: "Russia", lat: 55.7558, lon: 37.6173 },
  { city: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278 },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522 },
  { city: "Berlin", country: "Germany", lat: 52.52, lon: 13.405 },
  { city: "Rome", country: "Italy", lat: 41.9028, lon: 12.4964 },
  { city: "Madrid", country: "Spain", lat: 40.4168, lon: -3.7038 },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357 },
  { city: "Nairobi", country: "Kenya", lat: -1.2921, lon: 36.8219 },
  { city: "Pretoria", country: "South Africa", lat: -25.7479, lon: 28.2293 },
  { city: "Abuja", country: "Nigeria", lat: 9.0765, lon: 7.3986 },
  { city: "Washington, D.C.", country: "United States", lat: 38.9072, lon: -77.0369 },
  { city: "Ottawa", country: "Canada", lat: 45.4215, lon: -75.6972 },
  { city: "Mexico City", country: "Mexico", lat: 19.4326, lon: -99.1332 },
  { city: "Brasília", country: "Brazil", lat: -15.7975, lon: -47.8919 },
  { city: "Buenos Aires", country: "Argentina", lat: -34.6037, lon: -58.3816 },
  { city: "Canberra", country: "Australia", lat: -35.2809, lon: 149.13 },
  { city: "Wellington", country: "New Zealand", lat: -41.2865, lon: 174.7762 },
  { city: "Islamabad", country: "Pakistan", lat: 33.6844, lon: 73.0479 },
  { city: "Dhaka", country: "Bangladesh", lat: 23.8103, lon: 90.4125 },
  { city: "Colombo", country: "Sri Lanka", lat: 6.9271, lon: 79.8612 },
  { city: "Kathmandu", country: "Nepal", lat: 27.7172, lon: 85.324 },
];

export const MARITIME_CHOKEPOINTS: MaritimeItem[] = [
  { id: "malacca", name: "Strait of Malacca", lat: 2.5, lon: 101.2, kind: "strait", source: "curated-chokepoints" },
  { id: "suez", name: "Suez Canal", lat: 30.5852, lon: 32.2654, kind: "canal", source: "curated-chokepoints" },
  { id: "hormuz", name: "Strait of Hormuz", lat: 26.5667, lon: 56.25, kind: "strait", source: "curated-chokepoints" },
  { id: "bab-el-mandeb", name: "Bab el-Mandeb", lat: 12.58, lon: 43.33, kind: "strait", source: "curated-chokepoints" },
  { id: "panama", name: "Panama Canal", lat: 9.1012, lon: -79.6967, kind: "canal", source: "curated-chokepoints" },
  { id: "english-channel", name: "English Channel", lat: 50.85, lon: 1.35, kind: "lane", source: "curated-chokepoints" },
  { id: "gibraltar", name: "Strait of Gibraltar", lat: 35.98, lon: -5.45, kind: "strait", source: "curated-chokepoints" },
  { id: "bosphorus", name: "Bosphorus Strait", lat: 41.12, lon: 29.08, kind: "strait", source: "curated-chokepoints" },
  { id: "south-china-sea", name: "South China Sea Lane", lat: 14.5, lon: 114.5, kind: "lane", source: "curated-chokepoints" },
  { id: "cape-good-hope", name: "Cape of Good Hope", lat: -34.35, lon: 18.47, kind: "cape", source: "curated-chokepoints" },
];

export const WEATHER_STATIONS = [
  { city: "New Delhi", lat: 28.61, lon: 77.21 },
  { city: "Mumbai", lat: 19.08, lon: 72.88 },
  { city: "London", lat: 51.51, lon: -0.13 },
  { city: "Paris", lat: 48.86, lon: 2.35 },
  { city: "New York", lat: 40.71, lon: -74.01 },
  { city: "Los Angeles", lat: 34.05, lon: -118.24 },
  { city: "Tokyo", lat: 35.68, lon: 139.65 },
  { city: "Singapore", lat: 1.35, lon: 103.82 },
  { city: "Sydney", lat: -33.87, lon: 151.21 },
  { city: "Cairo", lat: 30.04, lon: 31.24 },
  { city: "Johannesburg", lat: -26.2, lon: 28.04 },
  { city: "São Paulo", lat: -23.55, lon: -46.63 },
];

export const PUBLIC_CCTV_FEEDS: CctvFeed[] = [
  // North America
  { id: "nyc-times-sq", name: "Times Square Live (NYC)", city: "New York", country: "US", lat: 40.758, lon: -73.9855, url: "https://www.earthcam.com/usa/newyork/timessquare/", media_type: "link", source: "EarthCam" },
  { id: "us-las-vegas", name: "Las Vegas Strip Live", city: "Las Vegas", country: "US", lat: 36.1147, lon: -115.1728, url: "https://www.earthcam.com/usa/nevada/lasvegas/thestrip/", media_type: "link", source: "EarthCam" },
  { id: "us-chicago", name: "Chicago Skyline Live", city: "Chicago", country: "US", lat: 41.8827, lon: -87.6233, url: "https://www.earthcam.com/usa/illinois/chicago/", media_type: "link", source: "EarthCam" },
  { id: "mx-cdmx-zocalo", name: "Zócalo Plaza (Mexico City)", city: "Mexico City", country: "MX", lat: 19.4326, lon: -99.1332, url: "https://www.skylinewebcams.com/en/webcam/mexico/distrito-federal/mexico-city/zocalo.html", media_type: "link", source: "SkylineWebcams" },
  // South America
  { id: "br-rio-copacabana", name: "Copacabana Beach (Rio)", city: "Rio de Janeiro", country: "BR", lat: -22.9711, lon: -43.1822, url: "https://www.skylinewebcams.com/en/webcam/brasil/rio-de-janeiro/rio-de-janeiro/copacabana.html", media_type: "link", source: "SkylineWebcams" },
  { id: "br-sp-paulista", name: "Av. Paulista (São Paulo)", city: "São Paulo", country: "BR", lat: -23.5614, lon: -46.6559, url: "https://www.skylinewebcams.com/en/webcam/brasil/sao-paulo/sao-paulo/avenida-paulista.html", media_type: "link", source: "SkylineWebcams" },
  { id: "ar-buenos-aires", name: "Obelisco (Buenos Aires)", city: "Buenos Aires", country: "AR", lat: -34.6037, lon: -58.3816, url: "https://www.skylinewebcams.com/en/webcam/argentina/buenos-aires/buenos-aires/obelisco.html", media_type: "link", source: "SkylineWebcams" },
  // Europe
  { id: "london-abbey", name: "Abbey Road Crossing (London)", city: "London", country: "UK", lat: 51.532, lon: -0.1773, url: "https://www.earthcam.com/world/england/london/abbeyroad/", media_type: "link", source: "EarthCam" },
  { id: "paris-eiffel", name: "Eiffel Tower Cam (Paris)", city: "Paris", country: "FR", lat: 48.8584, lon: 2.2945, url: "https://www.earthcam.com/world/france/paris/", media_type: "link", source: "EarthCam" },
  { id: "venice-canal", name: "Grand Canal (Venice)", city: "Venice", country: "IT", lat: 45.438, lon: 12.3359, url: "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/canal-grande.html", media_type: "link", source: "SkylineWebcams" },
  { id: "rome-trevi", name: "Trevi Fountain (Rome)", city: "Rome", country: "IT", lat: 41.9009, lon: 12.4833, url: "https://www.skylinewebcams.com/en/webcam/italia/lazio/roma/fontana-di-trevi.html", media_type: "link", source: "SkylineWebcams" },
  { id: "es-madrid-sol", name: "Puerta del Sol (Madrid)", city: "Madrid", country: "ES", lat: 40.4169, lon: -3.7035, url: "https://www.skylinewebcams.com/en/webcam/espana/comunidad-de-madrid/madrid/puerta-del-sol.html", media_type: "link", source: "SkylineWebcams" },
  { id: "nl-amsterdam-dam", name: "Dam Square (Amsterdam)", city: "Amsterdam", country: "NL", lat: 52.3731, lon: 4.8927, url: "https://www.skylinewebcams.com/en/webcam/netherlands/north-holland/amsterdam/dam-square.html", media_type: "link", source: "SkylineWebcams" },
  { id: "gr-athens-acropolis", name: "Acropolis (Athens)", city: "Athens", country: "GR", lat: 37.9715, lon: 23.7257, url: "https://www.skylinewebcams.com/en/webcam/ellada/atiki/athina/acropolis.html", media_type: "link", source: "SkylineWebcams" },
  { id: "is-reykjavik", name: "Hallgrímskirkja (Reykjavik)", city: "Reykjavik", country: "IS", lat: 64.1417, lon: -21.9266, url: "https://www.skylinewebcams.com/en/webcam/iceland/capital-region/reykjavik/reykjavik.html", media_type: "link", source: "SkylineWebcams" },
  // Middle East & Africa
  { id: "dubai-marina", name: "Dubai Marina Live", city: "Dubai", country: "AE", lat: 25.0805, lon: 55.1403, url: "https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai-marina.html", media_type: "link", source: "SkylineWebcams" },
  { id: "tr-istanbul-galata", name: "Galata & Bosphorus (Istanbul)", city: "Istanbul", country: "TR", lat: 41.0256, lon: 28.9744, url: "https://www.skylinewebcams.com/en/webcam/turkey/marmara/istanbul/bosphorus.html", media_type: "link", source: "SkylineWebcams" },
  { id: "eg-giza-pyramids", name: "Great Pyramids (Giza)", city: "Cairo", country: "EG", lat: 29.9792, lon: 31.1342, url: "https://www.skylinewebcams.com/en/webcam/egypt/cairo/cairo/pyramids.html", media_type: "link", source: "SkylineWebcams" },
  { id: "ke-nairobi", name: "Kenya Live Wildlife & City", city: "Nairobi", country: "KE", lat: -1.2921, lon: 36.8219, url: "https://www.skylinewebcams.com/en/webcam/kenya.html", media_type: "link", source: "SkylineWebcams" },
  // South, East & SE Asia + Oceania
  { id: "in-delhi-live", name: "New Delhi Live Cams", city: "New Delhi", country: "IN", lat: 28.6139, lon: 77.209, url: "https://www.earthcam.com/world/india/", media_type: "link", source: "EarthCam" },
  { id: "in-mumbai-marine", name: "Mumbai Skyline & Coast", city: "Mumbai", country: "IN", lat: 18.9438, lon: 72.8232, url: "https://www.skylinewebcams.com/en/webcam/india.html", media_type: "link", source: "SkylineWebcams" },
  { id: "pk-islamabad", name: "Pakistan Live Webcams", city: "Islamabad", country: "PK", lat: 33.6844, lon: 73.0479, url: "https://www.windy.com/-Webcams/Pakistan/webcams", media_type: "link", source: "Windy" },
  { id: "bd-dhaka", name: "Bangladesh Live Webcams", city: "Dhaka", country: "BD", lat: 23.8103, lon: 90.4125, url: "https://www.windy.com/-Webcams/Bangladesh/webcams", media_type: "link", source: "Windy" },
  { id: "lk-colombo", name: "Sri Lanka Live Webcams", city: "Colombo", country: "LK", lat: 6.9271, lon: 79.8612, url: "https://www.windy.com/-Webcams/Sri-Lanka/webcams", media_type: "link", source: "Windy" },
  { id: "np-kathmandu", name: "Nepal & Himalaya Webcams", city: "Kathmandu", country: "NP", lat: 27.7172, lon: 85.324, url: "https://www.windy.com/-Webcams/Nepal/webcams", media_type: "link", source: "Windy" },
  { id: "cn-beijing", name: "China Live Webcams", city: "Beijing", country: "CN", lat: 39.9042, lon: 116.4074, url: "https://www.windy.com/-Webcams/China/webcams", media_type: "link", source: "Windy" },
  { id: "tw-taipei", name: "Taiwan Live Webcams", city: "Taipei", country: "TW", lat: 25.033, lon: 121.5654, url: "https://www.windy.com/-Webcams/Taiwan/webcams", media_type: "link", source: "Windy" },
  { id: "my-kuala-lumpur", name: "Malaysia Live Webcams", city: "Kuala Lumpur", country: "MY", lat: 3.139, lon: 101.6869, url: "https://www.windy.com/-Webcams/Malaysia/webcams", media_type: "link", source: "Windy" },
  { id: "id-jakarta", name: "Indonesia Live Webcams", city: "Jakarta", country: "ID", lat: -6.2088, lon: 106.8456, url: "https://www.windy.com/-Webcams/Indonesia/webcams", media_type: "link", source: "Windy" },
  { id: "vn-hanoi", name: "Vietnam Live Webcams", city: "Hanoi", country: "VN", lat: 21.0278, lon: 105.8342, url: "https://www.windy.com/-Webcams/Vietnam/webcams", media_type: "link", source: "Windy" },
  { id: "ph-manila", name: "Philippines Live Webcams", city: "Manila", country: "PH", lat: 14.5995, lon: 120.9842, url: "https://www.windy.com/-Webcams/Philippines/webcams", media_type: "link", source: "Windy" },
  { id: "fj-suva", name: "Fiji Live Webcams", city: "Suva", country: "FJ", lat: -18.1248, lon: 178.4501, url: "https://www.windy.com/-Webcams/Fiji/webcams", media_type: "link", source: "Windy" },
  // Europe additional countries
  { id: "de-berlin", name: "Germany Live Webcams", city: "Berlin", country: "DE", lat: 52.52, lon: 13.405, url: "https://www.windy.com/-Webcams/Germany/webcams", media_type: "link", source: "Windy" },
  { id: "pt-lisbon", name: "Portugal Live Webcams", city: "Lisbon", country: "PT", lat: 38.7223, lon: -9.1393, url: "https://www.windy.com/-Webcams/Portugal/webcams", media_type: "link", source: "Windy" },
  { id: "be-brussels", name: "Belgium Live Webcams", city: "Brussels", country: "BE", lat: 50.8503, lon: 4.3517, url: "https://www.windy.com/-Webcams/Belgium/webcams", media_type: "link", source: "Windy" },
  { id: "ch-zurich", name: "Switzerland Live Webcams", city: "Zurich", country: "CH", lat: 47.3769, lon: 8.5417, url: "https://www.windy.com/-Webcams/Switzerland/webcams", media_type: "link", source: "Windy" },
  { id: "at-vienna", name: "Austria Live Webcams", city: "Vienna", country: "AT", lat: 48.2082, lon: 16.3738, url: "https://www.windy.com/-Webcams/Austria/webcams", media_type: "link", source: "Windy" },
  { id: "ie-dublin", name: "Ireland Live Webcams", city: "Dublin", country: "IE", lat: 53.3498, lon: -6.2603, url: "https://www.windy.com/-Webcams/Ireland/webcams", media_type: "link", source: "Windy" },
  { id: "dk-copenhagen", name: "Denmark Live Webcams", city: "Copenhagen", country: "DK", lat: 55.6761, lon: 12.5683, url: "https://www.windy.com/-Webcams/Denmark/webcams", media_type: "link", source: "Windy" },
  { id: "se-stockholm", name: "Sweden Live Webcams", city: "Stockholm", country: "SE", lat: 59.3293, lon: 18.0686, url: "https://www.windy.com/-Webcams/Sweden/webcams", media_type: "link", source: "Windy" },
  { id: "pl-warsaw", name: "Poland Live Webcams", city: "Warsaw", country: "PL", lat: 52.2297, lon: 21.0122, url: "https://www.windy.com/-Webcams/Poland/webcams", media_type: "link", source: "Windy" },
  { id: "cz-prague", name: "Czechia Live Webcams", city: "Prague", country: "CZ", lat: 50.0755, lon: 14.4378, url: "https://www.windy.com/-Webcams/Czechia/webcams", media_type: "link", source: "Windy" },
  { id: "sk-bratislava", name: "Slovakia Live Webcams", city: "Bratislava", country: "SK", lat: 48.1486, lon: 17.1077, url: "https://www.windy.com/-Webcams/Slovakia/webcams", media_type: "link", source: "Windy" },
  { id: "hu-budapest", name: "Hungary Live Webcams", city: "Budapest", country: "HU", lat: 47.4979, lon: 19.0402, url: "https://www.windy.com/-Webcams/Hungary/webcams", media_type: "link", source: "Windy" },
  { id: "ro-bucharest", name: "Romania Live Webcams", city: "Bucharest", country: "RO", lat: 44.4268, lon: 26.1025, url: "https://www.windy.com/-Webcams/Romania/webcams", media_type: "link", source: "Windy" },
  { id: "bg-sofia", name: "Bulgaria Live Webcams", city: "Sofia", country: "BG", lat: 42.6977, lon: 23.3219, url: "https://www.windy.com/-Webcams/Bulgaria/webcams", media_type: "link", source: "Windy" },
  { id: "hr-zagreb", name: "Croatia Live Webcams", city: "Zagreb", country: "HR", lat: 45.815, lon: 15.9819, url: "https://www.windy.com/-Webcams/Croatia/webcams", media_type: "link", source: "Windy" },
  { id: "si-ljubljana", name: "Slovenia Live Webcams", city: "Ljubljana", country: "SI", lat: 46.0569, lon: 14.5058, url: "https://www.windy.com/-Webcams/Slovenia/webcams", media_type: "link", source: "Windy" },
  { id: "ua-kyiv", name: "Ukraine Live Webcams", city: "Kyiv", country: "UA", lat: 50.4501, lon: 30.5234, url: "https://www.windy.com/-Webcams/Ukraine/webcams", media_type: "link", source: "Windy" },
  { id: "ee-tallinn", name: "Estonia Live Webcams", city: "Tallinn", country: "EE", lat: 59.437, lon: 24.7536, url: "https://www.windy.com/-Webcams/Estonia/webcams", media_type: "link", source: "Windy" },
  { id: "lv-riga", name: "Latvia Live Webcams", city: "Riga", country: "LV", lat: 56.9496, lon: 24.1052, url: "https://www.windy.com/-Webcams/Latvia/webcams", media_type: "link", source: "Windy" },
  { id: "lt-vilnius", name: "Lithuania Live Webcams", city: "Vilnius", country: "LT", lat: 54.6872, lon: 25.2797, url: "https://www.windy.com/-Webcams/Lithuania/webcams", media_type: "link", source: "Windy" },
  // Middle East additional countries
  { id: "sa-riyadh", name: "Saudi Arabia Live Webcams", city: "Riyadh", country: "SA", lat: 24.7136, lon: 46.6753, url: "https://www.windy.com/-Webcams/Saudi-Arabia/webcams", media_type: "link", source: "Windy" },
  { id: "qa-doha", name: "Qatar Live Webcams", city: "Doha", country: "QA", lat: 25.2854, lon: 51.531, url: "https://www.windy.com/-Webcams/Qatar/webcams", media_type: "link", source: "Windy" },
  { id: "kw-kuwait", name: "Kuwait Live Webcams", city: "Kuwait City", country: "KW", lat: 29.3759, lon: 47.9774, url: "https://www.windy.com/-Webcams/Kuwait/webcams", media_type: "link", source: "Windy" },
  { id: "om-muscat", name: "Oman Live Webcams", city: "Muscat", country: "OM", lat: 23.588, lon: 58.3829, url: "https://www.windy.com/-Webcams/Oman/webcams", media_type: "link", source: "Windy" },
  { id: "jo-amman", name: "Jordan Live Webcams", city: "Amman", country: "JO", lat: 31.9454, lon: 35.9284, url: "https://www.windy.com/-Webcams/Jordan/webcams", media_type: "link", source: "Windy" },
  { id: "il-tel-aviv", name: "Israel Live Webcams", city: "Tel Aviv", country: "IL", lat: 32.0853, lon: 34.7818, url: "https://www.windy.com/-Webcams/Israel/webcams", media_type: "link", source: "Windy" },
  { id: "bh-manama", name: "Bahrain Live Webcams", city: "Manama", country: "BH", lat: 26.2285, lon: 50.586, url: "https://www.windy.com/-Webcams/Bahrain/webcams", media_type: "link", source: "Windy" },
  // Africa additional countries
  { id: "ma-casablanca", name: "Morocco Live Webcams", city: "Casablanca", country: "MA", lat: 33.5731, lon: -7.5898, url: "https://www.windy.com/-Webcams/Morocco/webcams", media_type: "link", source: "Windy" },
  { id: "tn-tunis", name: "Tunisia Live Webcams", city: "Tunis", country: "TN", lat: 36.8065, lon: 10.1815, url: "https://www.windy.com/-Webcams/Tunisia/webcams", media_type: "link", source: "Windy" },
  { id: "dz-algiers", name: "Algeria Live Webcams", city: "Algiers", country: "DZ", lat: 36.7538, lon: 3.0588, url: "https://www.windy.com/-Webcams/Algeria/webcams", media_type: "link", source: "Windy" },
  { id: "ng-lagos", name: "Nigeria Live Webcams", city: "Lagos", country: "NG", lat: 6.5244, lon: 3.3792, url: "https://www.windy.com/-Webcams/Nigeria/webcams", media_type: "link", source: "Windy" },
  { id: "gh-accra", name: "Ghana Live Webcams", city: "Accra", country: "GH", lat: 5.6037, lon: -0.187, url: "https://www.windy.com/-Webcams/Ghana/webcams", media_type: "link", source: "Windy" },
  { id: "et-addis", name: "Ethiopia Live Webcams", city: "Addis Ababa", country: "ET", lat: 9.032, lon: 38.7469, url: "https://www.windy.com/-Webcams/Ethiopia/webcams", media_type: "link", source: "Windy" },
  { id: "tz-dar", name: "Tanzania Live Webcams", city: "Dar es Salaam", country: "TZ", lat: -6.7924, lon: 39.2083, url: "https://www.windy.com/-Webcams/Tanzania/webcams", media_type: "link", source: "Windy" },
  { id: "sn-dakar", name: "Senegal Live Webcams", city: "Dakar", country: "SN", lat: 14.7167, lon: -17.4677, url: "https://www.windy.com/-Webcams/Senegal/webcams", media_type: "link", source: "Windy" },
  { id: "mu-port-louis", name: "Mauritius Live Webcams", city: "Port Louis", country: "MU", lat: -20.1609, lon: 57.5012, url: "https://www.windy.com/-Webcams/Mauritius/webcams", media_type: "link", source: "Windy" },
  { id: "na-windhoek", name: "Namibia Live Webcams", city: "Windhoek", country: "NA", lat: -22.5609, lon: 17.0658, url: "https://www.windy.com/-Webcams/Namibia/webcams", media_type: "link", source: "Windy" },
  // Latin America additional countries
  { id: "cl-santiago", name: "Chile Live Webcams", city: "Santiago", country: "CL", lat: -33.4489, lon: -70.6693, url: "https://www.windy.com/-Webcams/Chile/webcams", media_type: "link", source: "Windy" },
  { id: "co-bogota", name: "Colombia Live Webcams", city: "Bogotá", country: "CO", lat: 4.711, lon: -74.0721, url: "https://www.windy.com/-Webcams/Colombia/webcams", media_type: "link", source: "Windy" },
  { id: "pe-lima", name: "Peru Live Webcams", city: "Lima", country: "PE", lat: -12.0464, lon: -77.0428, url: "https://www.windy.com/-Webcams/Peru/webcams", media_type: "link", source: "Windy" },
  { id: "ec-quito", name: "Ecuador Live Webcams", city: "Quito", country: "EC", lat: -0.1807, lon: -78.4678, url: "https://www.windy.com/-Webcams/Ecuador/webcams", media_type: "link", source: "Windy" },
  { id: "uy-montevideo", name: "Uruguay Live Webcams", city: "Montevideo", country: "UY", lat: -34.9011, lon: -56.1645, url: "https://www.windy.com/-Webcams/Uruguay/webcams", media_type: "link", source: "Windy" },
  { id: "cr-san-jose", name: "Costa Rica Live Webcams", city: "San José", country: "CR", lat: 9.9281, lon: -84.0907, url: "https://www.windy.com/-Webcams/Costa-Rica/webcams", media_type: "link", source: "Windy" },
  { id: "pa-panama", name: "Panama Live Webcams", city: "Panama City", country: "PA", lat: 8.9824, lon: -79.5199, url: "https://www.windy.com/-Webcams/Panama/webcams", media_type: "link", source: "Windy" },
  { id: "do-santo-domingo", name: "Dominican Republic Webcams", city: "Santo Domingo", country: "DO", lat: 18.4861, lon: -69.9312, url: "https://www.windy.com/-Webcams/Dominican-Republic/webcams", media_type: "link", source: "Windy" },
  { id: "tokyo-shibuya", name: "Shibuya Crossing (Tokyo)", city: "Tokyo", country: "JP", lat: 35.6595, lon: 139.7005, url: "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shibuya-crossing.html", media_type: "link", source: "SkylineWebcams" },
  { id: "kr-seoul-han", name: "Seoul Skyline Live", city: "Seoul", country: "KR", lat: 37.5665, lon: 126.978, url: "https://www.skylinewebcams.com/en/webcam/south-korea.html", media_type: "link", source: "SkylineWebcams" },
  { id: "th-bangkok-live", name: "Bangkok Live Cams", city: "Bangkok", country: "TH", lat: 13.7563, lon: 100.5018, url: "https://www.skylinewebcams.com/en/webcam/thailand.html", media_type: "link", source: "SkylineWebcams" },
  { id: "singapore-bay", name: "Marina Bay (Singapore)", city: "Singapore", country: "SG", lat: 1.2834, lon: 103.8607, url: "https://www.earthcam.com/world/singapore/", media_type: "link", source: "EarthCam" },
  { id: "sydney-harbour", name: "Sydney Harbour Live", city: "Sydney", country: "AU", lat: -33.8568, lon: 151.2153, url: "https://www.earthcam.com/world/australia/sydney/", media_type: "link", source: "EarthCam" },
];

// Only include Live-Environment-Streams (CC-BY-4.0) source families verified live (HTTP 200 + ACAO=*)
const VERIFIED_LES_FAMILIES = new Set([
  "caltrans",
  "vdot",
  "mndot",
  "mdsha",
  "seattle_sdot",
  "ladotd_511",
  "deldot",
  "vegvesen_video",
  "cctv-jogjakota",
  "atcs-cianjur",
  "cctv-kebumen",
  "atcs-tasikmalaya",
  "cctv-padang",
  "tdx_city_cctv",
  "hessen_mobil",
]);

let _cctvCache: { items: CctvFeed[]; source: string; ts: number } | null = null;
const CCTV_CACHE_MS = 5 * 60 * 1000;

function getStaticAssetPrefix(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.startsWith("/location-detector")
    ? "/location-detector"
    : "";
}

/**
 * Progressive global CCTV loader aggregating 25,000+ REAL, verified live public cameras:
 *   1. Static verified open-gov snapshot bundle (`global_cameras.json`):
 *      US (FL/GA/PA/ID) · Canada (ON/AB/SK/NS/NB) · South Africa (i-Traffic)
 *      Norway (Statens vegvesen, NLOD) · New Zealand (NZTA, CC BY 4.0) · Spain (Catalonia)
 *   2. Direct CORS-enabled (200 ACAO=*) live APIs:
 *      UK (TfL JamCam MP4+JPG) · US CA (Caltrans D2/D3/D4/D9/D11) · US TX (Austin)
 *      Canada (Ottawa, Calgary) · Finland (Digitraffic) · Hong Kong (TD) · Singapore (LTA)
 *   3. CC-BY-4.0 Live-Environment-Streams (verified 200 ACAO=* HLS/MP4/MJPEG):
 *      Germany (Hessen MP4) · Taiwan (Keelung MJPEG) · Norway (HLS)
 *      Indonesia (Jogja/Cianjur/Kebumen/Tasikmalaya HLS) · US (CA/VA/MN/MD/WA/LA HLS)
 */
export async function fetchGlobalCctvLive(
  onProgress?: (items: CctvFeed[], source: string) => void
): Promise<{ items: CctvFeed[]; source: string }> {
  if (_cctvCache && Date.now() - _cctvCache.ts < CCTV_CACHE_MS) {
    onProgress?.(_cctvCache.items, _cctvCache.source);
    return { items: _cctvCache.items, source: _cctvCache.source };
  }

  const seen = new Set<string>();
  const merged: CctvFeed[] = [];
  let liveNetworks = 0;
  let lastEmitTs = 0;
  let pendingEmitTimer: ReturnType<typeof setTimeout> | null = null;
  let emittedFirst = false;

  const flushEmit = () => {
    if (pendingEmitTimer) {
      clearTimeout(pendingEmitTimer);
      pendingEmitTimer = null;
    }
    lastEmitTs = Date.now();
    emittedFirst = true;
    onProgress?.([...merged], `global-${liveNetworks}-networks`);
  };

  const ingestBatch = (batch: CctvFeed[], emit = true) => {
    if (!batch.length) return;
    liveNetworks += 1;
    let added = 0;
    for (const cam of batch) {
      const cid = cam.id || `${cam.lat.toFixed(4)}-${cam.lon.toFixed(4)}`;
      if (seen.has(cid)) continue;
      seen.add(cid);
      merged.push(cam);
      added += 1;
    }
    if (emit && added > 0 && onProgress) {
      const elapsed = Date.now() - lastEmitTs;
      if (!emittedFirst || elapsed >= 450) {
        flushEmit();
      } else if (!pendingEmitTimer) {
        pendingEmitTimer = setTimeout(flushEmit, 450 - elapsed);
      }
    }
  };

  // Seed landmark directory links immediately only if nothing loaded yet after bundle
  const prefix = getStaticAssetPrefix();
  const apiBase = getApiBase();
  const isStaticPagesHost =
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".github.io") &&
    !apiBase;
  const tasks: Promise<void>[] = [
    // 0. Optional backend Windy Webcams API v3 (fills Africa/Middle East/India/LatAm/Japan/EU)
    ...(!isStaticPagesHost
      ? [
          fetchJsonSafe(`${apiBase}/api/layers/cctv/windy`, 9000)
            .then((payload) => {
              if (!payload?.configured || !Array.isArray(payload.items)) return;
              ingestBatch(sanitizeLayerItems("cctv", payload.items));
            })
            .catch(() => {}),
        ]
      : []),
    // A. Pre-synced verified open-gov snapshot bundle (FL, GA, PA, ON, AB, ID, SK, NS, NB, ZA, NO, NZ, ES)
    fetchJsonSafe(`${prefix}/data/global_cameras.json`, 12000)
      .then((payload) => {
        const rows = payload?.cams;
        if (!Array.isArray(rows)) return;
        const out: CctvFeed[] = [];
        for (const r of rows) {
          if (!Array.isArray(r) || r.length < 8) continue;
          const lat = Number(r[2]);
          const lon = Number(r[3]);
          const img = safeHttpUrl(r[4]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || !img) continue;
          out.push({
            id: sanitizeText(r[0], 120),
            name: sanitizeText(r[1] || "Live Cam", 140),
            lat,
            lon,
            url: img,
            preview_url: img,
            city: sanitizeText(r[5] || "", 80),
            country: sanitizeText(r[6] || "", 20),
            source: sanitizeText(r[7] || "Open Gov", 80),
            media_type: r[8] === "mp4" || r[8] === "hls" || r[8] === "mjpeg" ? r[8] : "jpg",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // B. CC-BY-4.0 Live-Environment-Streams: load compact pre-bundled `les_verified.json` (~30-50 KB gz)
    //    instead of downloading the full 5.76 MB remote GeoJSON; fall back to remote only if missing.
    (async () => {
      try {
        const payload = await fetchJsonSafe(`${prefix}/data/les_verified.json`, 8000);
        const rows = payload?.cams;
        if (Array.isArray(rows) && rows.length > 0) {
          const out: CctvFeed[] = [];
          for (const r of rows) {
            if (!Array.isArray(r) || r.length < 9) continue;
            const lat = Number(r[2]);
            const lon = Number(r[3]);
            const url = safeHttpUrl(r[4]);
            if (!Number.isFinite(lat) || !Number.isFinite(lon) || !url) continue;
            const media_type: CctvFeed["media_type"] =
              r[8] === "hls" || r[8] === "mp4" || r[8] === "mjpeg" ? r[8] : "link";
            out.push({
              id: sanitizeText(r[0], 120),
              name: sanitizeText(r[1] || "Live Stream", 90),
              lat,
              lon,
              url,
              stream_url: url,
              preview_url: media_type === "mjpeg" ? url : null,
              city: sanitizeText(r[5] || "", 80),
              country: sanitizeText(r[6] || "", 20),
              source: sanitizeText(r[7] || "LES CC-BY-4.0", 80),
              media_type,
            });
          }
          ingestBatch(out);
          return;
        }
      } catch {
        // Fall through to remote GeoJSON only if local compact bundle is unavailable
      }
      try {
        const fc = await fetchJsonSafe(
          "https://raw.githubusercontent.com/william-ricchiuti/Live-Environment-Streams/main/streams.geojson",
          15000
        );
        const features = fc?.features;
        if (!Array.isArray(features)) return;
        const out: CctvFeed[] = [];
        for (let i = 0; i < features.length; i++) {
          const f = features[i];
          const p = f?.properties;
          const coords = f?.geometry?.coordinates;
          if (!p || !Array.isArray(coords) || coords.length < 2) continue;
          if (!VERIFIED_LES_FAMILIES.has(String(p.source_family || ""))) continue;
          const url = safeHttpUrl(p.url);
          if (!url) continue;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const rawType = String(p.url_type || "").toLowerCase();
          const media_type: CctvFeed["media_type"] =
            rawType === "hls" || url.includes(".m3u8")
              ? "hls"
              : rawType === "mp4" || url.includes(".mp4")
                ? "mp4"
                : rawType === "mjpeg"
                  ? "mjpeg"
                  : "link";
          out.push({
            id: `les-${sanitizeText(p.source_family || "cam", 40)}-${i}`,
            name: sanitizeText(p.name || p.display_name || "Live Stream", 90),
            city: sanitizeText(p.display_name || p.country_code || "", 80),
            country: sanitizeText(p.country_code || "", 20),
            lat,
            lon,
            url,
            stream_url: url,
            preview_url: media_type === "mjpeg" ? url : null,
            media_type,
            source: sanitizeText(p.attribution || p.source_family || "LES CC-BY-4.0", 80),
          });
        }
        ingestBatch(out);
      } catch {
        // Ignore remote fallback failure
      }
    })(),

    // C. London TfL JamCams (~889 live MP4 + JPG)
    fetchJsonSafe("https://api.tfl.gov.uk/Place/Type/JamCam", 8000)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        const out: CctvFeed[] = [];
        for (const item of rows) {
          const lat = Number(item?.lat);
          const lon = Number(item?.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const props: Record<string, string> = {};
          for (const p of item?.additionalProperties || []) {
            if (p?.key && typeof p.value === "string") props[p.key] = p.value;
          }
          const img = safeHttpUrl(props.imageUrl);
          const vid = safeHttpUrl(props.videoUrl);
          out.push({
            id: `tfl-${sanitizeText(item.id, 80)}`,
            name: sanitizeText(item.commonName || "TfL JamCam", 120),
            city: "London",
            country: "UK",
            region: "uk-london",
            lat,
            lon,
            url: vid || img || "https://tfl.gov.uk/traffic/status/",
            stream_url: vid,
            preview_url: img,
            media_type: vid ? "mp4" : img ? "jpg" : "link",
            source: "TfL JamCam",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // D–H. Caltrans California Districts (D2, D3, D4, D9, D11)
    ...(
      [
        ["d4", "cctvStatusD04.json", "SF Bay Area", "Caltrans D4"],
        ["d11", "cctvStatusD11.json", "San Diego", "Caltrans D11"],
        ["d3", "cctvStatusD03.json", "Sacramento", "Caltrans D3"],
        ["d2", "cctvStatusD02.json", "Redding CA", "Caltrans D2"],
        ["d9", "cctvStatusD09.json", "Bishop CA", "Caltrans D9"],
      ] as const
    ).map(([dist, file, city, label]) =>
      fetchJsonSafe(`https://cwwp2.dot.ca.gov/data/${dist}/cctv/${file}`, 9000)
        .then((json) => {
          const rows = json?.data;
          if (!Array.isArray(rows)) return;
          const out: CctvFeed[] = [];
          for (let i = 0; i < rows.length; i++) {
            const c = rows[i]?.cctv;
            if (!c || String(c.inService).toLowerCase() === "false") continue;
            const lat = Number(c?.location?.latitude);
            const lon = Number(c?.location?.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
            const img = safeHttpUrl(c?.imageData?.static?.currentImageURL);
            const stream = safeHttpUrl(c?.imageData?.streamingVideoURL);
            out.push({
              id: `ct-${dist}-${sanitizeText(c.index || i, 40)}`,
              name: sanitizeText(c?.location?.locationName || label, 120),
              city: sanitizeText(c?.location?.nearbyPlace || city, 80),
              country: "US",
              region: `us-ca-${dist}`,
              lat,
              lon,
              url: stream || img || "https://cwwp2.dot.ca.gov/",
              stream_url: stream,
              preview_url: img,
              media_type: stream && stream.includes(".m3u8") ? "hls" : img ? "jpg" : "link",
              source: label,
            });
          }
          ingestBatch(out);
        })
        .catch(() => {})
    ),

    // I. Austin, TX (~1,000 live DOT snapshots)
    fetchJsonSafe("https://data.austintexas.gov/resource/b4k4-adkb.json", 8000)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        const out: CctvFeed[] = [];
        for (const r of rows) {
          const coords = r?.location?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const img = safeHttpUrl(r?.screenshot_address);
          out.push({
            id: `austin-${sanitizeText(r.camera_id || r.id, 60)}`,
            name: sanitizeText(r.location_name || "Austin DOT Cam", 120),
            city: "Austin",
            country: "US",
            region: "us-tx",
            lat,
            lon,
            url: img || "https://cctv.austinmobility.io/",
            preview_url: img,
            media_type: img ? "jpg" : "link",
            source: "Austin DOT",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // J. Ottawa, Canada (432 live traffic cameras)
    fetchJsonSafe("https://traffic.ottawa.ca/map/service/camera", 8000)
      .then((json) => {
        const rows = json?.cameras;
        if (!Array.isArray(rows)) return;
        const out: CctvFeed[] = [];
        for (const c of rows) {
          const lat = Number(c?.latitude);
          const lon = Number(c?.longitude);
          const num = c?.camera_number ?? c?.id;
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || num == null) continue;
          const img = safeHttpUrl(`https://traffic.ottawa.ca/map/camera?id=${encodeURIComponent(String(num))}`);
          if (!img) continue;
          out.push({
            id: `ottawa-${sanitizeText(num, 40)}`,
            name: sanitizeText(c?.name || `Ottawa Cam ${num}`, 120),
            city: "Ottawa",
            country: "CA",
            region: "ca-on",
            lat,
            lon,
            url: img,
            preview_url: img,
            media_type: "jpg",
            source: "Ottawa Traffic",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // K. Calgary, Canada (~216 live traffic cams)
    fetchJsonSafe("https://data.calgary.ca/resource/k7p9-kppz.json", 8000)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        const out: CctvFeed[] = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const coords = r?.point?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const img = safeHttpUrl(r?.camera_url?.url);
          out.push({
            id: `calgary-${i}`,
            name: sanitizeText(r.camera_location || "Calgary Traffic Cam", 120),
            city: "Calgary",
            country: "CA",
            region: "ca-ab",
            lat,
            lon,
            url: img || "https://trafficcam.calgary.ca/",
            preview_url: img,
            media_type: img ? "jpg" : "link",
            source: "Calgary Traffic",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // L. Finland Nationwide Digitraffic WeatherCams (~811 live stations)
    fetchJsonSafe("https://tie.digitraffic.fi/api/weathercam/v1/stations", 8000)
      .then((fc) => {
        const features = fc?.features;
        if (!Array.isArray(features)) return;
        const out: CctvFeed[] = [];
        for (const f of features) {
          const coords = f?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const preset = (f?.properties?.presets || []).find(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (p: any) => p?.id && p?.inCollection !== false
          );
          const img = preset?.id
            ? safeHttpUrl(`https://weathercam.digitraffic.fi/${encodeURIComponent(String(preset.id))}.jpg`)
            : null;
          out.push({
            id: `fi-${sanitizeText(f.id || f?.properties?.id, 60)}`,
            name: sanitizeText(String(f?.properties?.name || "Finland WeatherCam").replace(/_/g, " "), 120),
            city: "Finland",
            country: "FI",
            region: "eu-fi",
            lat,
            lon,
            url: img || "https://liikennetilanne.fintraffic.fi/",
            preview_url: img,
            media_type: img ? "jpg" : "link",
            source: "Digitraffic FI",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // M. Singapore data.gov.sg Live 1080p Traffic Cameras
    fetchJsonSafe("https://api.data.gov.sg/v1/transport/traffic-images", 8000)
      .then((json) => {
        const cams = json?.items?.[0]?.cameras;
        if (!Array.isArray(cams)) return;
        const out: CctvFeed[] = [];
        for (const c of cams) {
          const lat = Number(c?.location?.latitude);
          const lon = Number(c?.location?.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const img = safeHttpUrl(c?.image);
          out.push({
            id: `sg-${sanitizeText(c.camera_id, 40)}`,
            name: sanitizeText(`Singapore Cam ${c.camera_id}`, 100),
            city: "Singapore",
            country: "SG",
            region: "asia-sg",
            lat,
            lon,
            url: img || "https://data.gov.sg/",
            preview_url: img,
            media_type: img ? "jpg" : "link",
            source: "Singapore LTA",
          });
        }
        ingestBatch(out);
      })
      .catch(() => {}),

    // N. Hong Kong Transport Dept Traffic Snapshots XML (~1,000 live cams)
    (async () => {
      const ctrl = new AbortController();
      const id = setTimeout(() => ctrl.abort(), 9000);
      try {
        const res = await fetch(
          "https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml",
          { signal: ctrl.signal }
        );
        if (!res.ok) return;
        const text = await res.text();
        const doc = new DOMParser().parseFromString(text, "application/xml");
        const nodes = Array.from(doc.querySelectorAll("image"));
        const out: CctvFeed[] = [];
        for (const node of nodes) {
          const key = node.querySelector("key")?.textContent?.trim();
          const lat = Number(node.querySelector("latitude")?.textContent);
          const lon = Number(node.querySelector("longitude")?.textContent);
          const img = safeHttpUrl(node.querySelector("url")?.textContent?.trim());
          if (!key || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          out.push({
            id: `hk-${sanitizeText(key, 60)}`,
            name: sanitizeText(node.querySelector("description")?.textContent?.trim() || `HK Cam ${key}`, 120),
            city: sanitizeText(node.querySelector("district")?.textContent?.trim() || "Hong Kong", 80),
            country: "HK",
            region: "asia-hk",
            lat,
            lon,
            url: img || "https://data.gov.hk/",
            preview_url: img,
            media_type: img ? "jpg" : "link",
            source: "HK Transport Dept",
          });
        }
        ingestBatch(out);
      } catch {
        // Skip silently
      } finally {
        clearTimeout(id);
      }
    })(),
  ];

  await Promise.allSettled(tasks);
  if (pendingEmitTimer) {
    clearTimeout(pendingEmitTimer);
    pendingEmitTimer = null;
  }

  for (const fallback of PUBLIC_CCTV_FEEDS) {
    if (fallback.id && !seen.has(fallback.id)) {
      seen.add(fallback.id);
      merged.push(fallback);
    }
  }

  const source = liveNetworks > 0 ? `global-${liveNetworks}-networks` : "public-directory";
  if (liveNetworks > 0) {
    _cctvCache = { items: merged, source, ts: Date.now() };
  }
  onProgress?.(merged, source);
  return { items: merged, source };
}

const ORBITAL_CATALOG = [
  { id: "CSS-48274", name: "TIANGONG", periodMin: 91.5, inc: 41.5, phase: 1.1, altKm: 390 },
  { id: "HST-20580", name: "HUBBLE", periodMin: 95.4, inc: 28.5, phase: 2.4, altKm: 535 },
  { id: "NOAA20-43013", name: "NOAA-20", periodMin: 101.4, inc: 98.7, phase: 0.6, altKm: 824 },
  { id: "GPS-39741", name: "GPS-IIF-6", periodMin: 718.0, inc: 55.0, phase: 3.8, altKm: 20200 },
  { id: "STARLINK-1", name: "STARLINK-A", periodMin: 95.2, inc: 53.2, phase: 4.7, altKm: 550 },
  { id: "STARLINK-2", name: "STARLINK-B", periodMin: 95.2, inc: 53.2, phase: 1.9, altKm: 550 },
];

const FALLBACK_CABLES: CableItem[] = [
  { name: "TAT-14 (Transatlantic)", color: "#38bdf8", coords: [[40.7, -74.0], [45.0, -45.0], [50.8, -1.0]] },
  { name: "SEA-ME-WE 5", color: "#10b981", coords: [[43.3, 5.4], [31.2, 30.0], [12.8, 45.0], [19.0, 72.8], [1.3, 103.8]] },
  { name: "FASTER (Transpacific)", color: "#c084fc", coords: [[35.5, 140.0], [38.0, 175.0], [44.0, -124.0]] },
  { name: "SAFE (Africa-India)", color: "#f59e0b", coords: [[-33.9, 18.4], [-20.2, 57.5], [10.0, 76.2]] },
];

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0088;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function approxOrbit(
  sat: (typeof ORBITAL_CATALOG)[number],
  nowSec: number
): SatelliteItem {
  const omega = (2 * Math.PI) / (sat.periodMin * 60);
  const theta = omega * nowSec + sat.phase;
  const inc = (sat.inc * Math.PI) / 180;
  const lat = (Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(theta)))) * 180) / Math.PI;
  const earthRot = (nowSec / 86400) * 360;
  const lonRaw = (Math.atan2(Math.cos(inc) * Math.sin(theta), Math.cos(theta)) * 180) / Math.PI - earthRot;
  const lon = ((((lonRaw + 180) % 360) + 360) % 360) - 180;
  return {
    id: sat.id,
    name: sat.name,
    lat: Number(lat.toFixed(3)),
    lon: Number(lon.toFixed(3)),
    altitude_km: sat.altKm,
    source: "propagated",
  };
}

export function getApiBase(): string {
  if (typeof window === "undefined") return "";
  try {
    const saved = localStorage.getItem("geodetector_api_base");
    return validateApiBaseUrl(saved || process.env.NEXT_PUBLIC_API_BASE || "");
  } catch {
    return validateApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE || "");
  }
}

export function setApiBase(url: string): string {
  if (typeof window === "undefined") return "";
  const cleaned = validateApiBaseUrl(url);
  try {
    if (cleaned) {
      localStorage.setItem("geodetector_api_base", cleaned);
    } else {
      localStorage.removeItem("geodetector_api_base");
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  return cleaned;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanitizeLayerItems(layerId: LayerKey | "live_news", items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  if (layerId === "live_news") {
    return items.map((it) => ({
      ...it,
      title: sanitizeText(it?.title || "Global event", 240),
      summary: sanitizeText(it?.summary || "", 400),
      source: sanitizeText(it?.source || "news", 80),
      location: sanitizeText(it?.location || "", 120),
      published: sanitizeText(it?.published || "", 80),
      link: safeHttpUrl(it?.link) || "",
    }));
  }
  if (layerId === "news") {
    return items.map((it) => ({
      ...it,
      name: sanitizeText(it?.name || it?.title || "Event", 220),
      source: sanitizeText(it?.source || "gdelt", 80),
    }));
  }
  if (layerId === "earthquakes") {
    return items.map((it) => ({
      ...it,
      place: sanitizeText(it?.place || "Unknown", 200),
    }));
  }
  if (layerId === "wildfires") {
    return items.map((it) => ({
      ...it,
      title: sanitizeText(it?.title || "Natural event", 200),
      category: sanitizeText(it?.category || "Event", 80),
    }));
  }
  if (layerId === "cctv") {
    return items.map((it) => {
      const url = safeHttpUrl(it?.url);
      const preview_url = safeHttpUrl(it?.preview_url);
      const stream_url = safeHttpUrl(it?.stream_url);
      return {
        ...it,
        name: sanitizeText(it?.name || "Live Cam", 140),
        city: sanitizeText(it?.city || "", 80),
        country: sanitizeText(it?.country || "", 20),
        source: sanitizeText(it?.source || "public", 80),
        url: url || preview_url || stream_url || "",
        preview_url,
        stream_url,
      };
    });
  }
  if (layerId === "flights") {
    const validCats = new Set<FlightCategory>([
      "commercial",
      "private",
      "jets",
      "military",
      "cargo",
      "helicopters",
    ]);
    const validStatuses = new Set<FlightStatus>([
      "emergency",
      "takeoff",
      "climbing",
      "cruising",
      "descending",
      "approach",
      "holding",
      "taxi",
      "ground",
    ]);
    return items.map((it) => {
      const catRaw = String(it?.category || "commercial").toLowerCase() as FlightCategory;
      const category: FlightCategory = validCats.has(catRaw) ? catRaw : "commercial";
      const stRaw = String(
        it?.status || (it?.emergency ? "emergency" : it?.on_ground ? "ground" : "cruising")
      ).toLowerCase() as FlightStatus;
      const status: FlightStatus = validStatuses.has(stRaw) ? stRaw : "cruising";
      return {
        ...it,
        id: it?.id ? sanitizeText(it.id, 24) : undefined,
        callsign: sanitizeText(it?.callsign || "FLIGHT", 40),
        country: sanitizeText(it?.country || "", 80),
        country_iso: it?.country_iso ? sanitizeText(String(it.country_iso).toUpperCase(), 4) : "",
        registration: it?.registration ? sanitizeText(it.registration, 24) : null,
        aircraft_type: it?.aircraft_type ? sanitizeText(it.aircraft_type, 20) : null,
        aircraft_desc: it?.aircraft_desc ? sanitizeText(it.aircraft_desc, 120) : null,
        squawk: it?.squawk ? sanitizeText(it.squawk, 8) : null,
        category,
        status,
        status_label: it?.status_label ? sanitizeText(it.status_label, 24) : status.toUpperCase(),
        signal_age_s: Number.isFinite(Number(it?.signal_age_s)) ? Math.max(0, Math.round(Number(it.signal_age_s))) : 0,
        last_seen_ts: Number.isFinite(Number(it?.last_seen_ts)) ? Number(it.last_seen_ts) : undefined,
        track: Number.isFinite(Number(it?.track)) ? Number(it.track) : 0,
        altitude_m: Number.isFinite(Number(it?.altitude_m)) ? Number(it.altitude_m) : 0,
        velocity_ms: Number.isFinite(Number(it?.velocity_ms)) ? Number(it.velocity_ms) : 0,
        emergency: Boolean(it?.emergency),
        on_ground: Boolean(it?.on_ground),
        source: it?.source ? sanitizeText(it.source, 60) : undefined,
      };
    });
  }
  if (layerId === "satellites") {
    return items.map((it) => ({
      ...it,
      name: sanitizeText(it?.name || "SAT", 80),
      source: sanitizeText(it?.source || "orbital", 60),
    }));
  }
  return items;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchJsonSafe(url: string, timeoutMs = 7000): Promise<any> {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _countriesMetaCache: any[] | null = null;
let _wbPopCache: Record<string, number> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _neBordersCache: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _countriesGeoCache: any[] | null = null;

const REF_DB_NAME = "geodetector_ref_cache_v1";
const REF_STORE = "docs";
const REF_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let _refDbPromise: Promise<IDBDatabase | null> | null = null;
function openRefDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (_refDbPromise) return _refDbPromise;
  _refDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(REF_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(REF_STORE)) {
          req.result.createObjectStore(REF_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return _refDbPromise;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readRefCache(key: string): Promise<any | null> {
  const db = await openRefDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REF_STORE, "readonly");
      const req = tx.objectStore(REF_STORE).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec || Date.now() > rec.expiresAt) resolve(null);
        else resolve(rec.data);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function writeRefCache(key: string, data: any): void {
  const save = () => {
    void openRefDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(REF_STORE, "readwrite");
        tx.objectStore(REF_STORE).put({ data, expiresAt: Date.now() + REF_TTL_MS }, key);
      } catch {
        // Ignore quota / private browsing errors
      }
    });
  };
  if (typeof window !== "undefined" && typeof (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback === "function") {
    (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(save);
  } else {
    setTimeout(save, 120);
  }
}

export async function fetchNeCountryBordersCached(): Promise<GeoJSON.FeatureCollection | null> {
  if (_neBordersCache) return _neBordersCache;
  const cached = await readRefCache("ne_110m_admin_0_countries");
  if (cached && Array.isArray(cached.features)) {
    _neBordersCache = cached;
    return cached;
  }
  try {
    const data = await fetchJsonSafe(
      "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson",
      10000
    );
    if (data && Array.isArray(data.features)) {
      _neBordersCache = data;
      writeRefCache("ne_110m_admin_0_countries", data);
      return data;
    }
  } catch {
    // Graceful fallback handled by caller
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchCountriesRaw(): Promise<any[]> {
  if (_countriesMetaCache) return _countriesMetaCache;
  const cached = await readRefCache("mledoze_countries");
  if (Array.isArray(cached) && cached.length > 0) {
    _countriesMetaCache = cached;
    return cached;
  }
  const data = await fetchJsonSafe(
    "https://raw.githubusercontent.com/mledoze/countries/master/countries.json",
    12000
  );
  _countriesMetaCache = Array.isArray(data) ? data : [];
  if (_countriesMetaCache.length > 0) writeRefCache("mledoze_countries", _countriesMetaCache);
  return _countriesMetaCache;
}

async function fetchWbBulkPopulation(): Promise<Record<string, number>> {
  if (_wbPopCache) return _wbPopCache;
  try {
    const payload = await fetchJsonSafe(
      "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=350",
      8000
    );
    const rows = Array.isArray(payload) && payload[1] ? payload[1] : [];
    const map: Record<string, number> = {};
    for (const row of rows) {
      const code = String(row?.countryiso3code || "").toUpperCase();
      if (code && typeof row?.value === "number") map[code] = Math.round(row.value);
    }
    _wbPopCache = map;
    return map;
  } catch {
    return {};
  }
}

async function fetchWbIndicator(
  iso3: string,
  indicator: string
): Promise<{ value: number | null; year: string | null }> {
  if (!iso3) return { value: null, year: null };
  try {
    const payload = await fetchJsonSafe(
      `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${indicator}?format=json&mrnev=1`,
      6000
    );
    const rows = Array.isArray(payload) && payload[1] ? payload[1] : [];
    if (rows[0] && rows[0].value !== null && rows[0].value !== undefined) {
      return { value: Number(rows[0].value), year: String(rows[0].date || "") };
    }
  } catch {
    // Graceful null fallback
  }
  return { value: null, year: null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _inflightFlightsPromise: Promise<{ items: any[]; source: string; aisConfigured?: boolean; flightMeta?: FlightFeedMeta }> | null = null;

export async function fetchLayerLive(
  layerId: LayerKey | "live_news",
  bbox: [number, number, number, number] | null = null
): Promise<{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  items: any[];
  source: string;
  aisConfigured?: boolean;
  flightMeta?: FlightFeedMeta;
}> {
  const base = getApiBase();
  const isStaticPages =
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".github.io") &&
    !base;
  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost");
  const bboxQuery =
    Array.isArray(bbox) && bbox.length === 4
      ? `?bbox=${bbox.map((v) => Number(v).toFixed(4)).join(",")}`
      : "";

  const loadFromBackend = async (origin: string) => {
    const timeoutMs = layerId === "flights" ? 20000 : 4500;
    const data = await fetchJsonSafe(`${origin}/api/layers/${layerId}${bboxQuery}`, timeoutMs);
    if (data && Array.isArray(data.items) && (data.items.length > 0 || bboxQuery)) {
      const flightMeta: FlightFeedMeta | undefined =
        layerId === "flights"
          ? {
              updatedAt: typeof data.updated_at === "string" ? data.updated_at : null,
              countriesActive: Number(data.countries_active) || 0,
              statusCounts: data.status_counts || {},
              countries: Array.isArray(data.countries) ? data.countries : [],
              sources: Array.isArray(data.sources) ? data.sources : [],
            }
          : undefined;
      return {
        items: sanitizeLayerItems(layerId, data.items),
        source: bboxQuery ? "backend-bbox" : origin === "" && base ? "backend-local" : "backend",
        aisConfigured: Boolean(data.ais_configured),
        flightMeta,
      };
    }
    return null;
  };

  if (!isStaticPages && layerId !== "cctv") {
    if (layerId === "flights" && !bboxQuery && _inflightFlightsPromise) {
      return _inflightFlightsPromise;
    }
    const run = async () => {
      try {
        const primary = await loadFromBackend(base);
        if (primary) return primary;
      } catch {
        // On localhost, recover automatically if a stale Cloud URL is saved in Settings
        if (isLocalHost && base) {
          try {
            const local = await loadFromBackend("");
            if (local) return local;
          } catch {
            // Fall through below
          }
        }
      }
      return null;
    };

    if (layerId === "flights" && !bboxQuery) {
      const p = run()
        .then(async (res) => {
          if (res) return res;
          // Final fallback to direct OpenSky if backend unreachable
          const raw = await fetchJsonSafe("https://opensky-network.org/api/states/all", 9000);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const valid = (raw.states || []).filter((s: any[]) => s.length >= 8 && s[5] !== null && s[6] !== null);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const items: FlightItem[] = valid.map((s: any[]) => ({
            id: sanitizeText(s[0], 40),
            callsign: sanitizeText(s[1] || s[0] || "FLIGHT", 40),
            country: sanitizeText(s[2] || "", 80),
            lon: Number(s[5]),
            lat: Number(s[6]),
            altitude_m: Math.round(Number(s[7] || 0)),
            velocity_ms: s[9] != null ? Math.round(Number(s[9]) * 10) / 10 : 0,
            track: s[10] != null ? Math.round(Number(s[10]) * 10) / 10 : 0,
            vertical_rate_ms: s[11] != null ? Number(s[11]) : null,
            squawk: s[14] != null ? sanitizeText(s[14], 8) : null,
            category: "commercial" as FlightCategory,
            status: Boolean(s[8]) ? "ground" : "cruising",
            status_label: Boolean(s[8]) ? "ON GROUND" : "CRUISING",
            on_ground: Boolean(s[8]),
            emergency: s[14] === "7500" || s[14] === "7600" || s[14] === "7700",
            source: "opensky-direct",
          }));
          return { items, source: "opensky-direct" };
        })
        .finally(() => {
          _inflightFlightsPromise = null;
        });
      _inflightFlightsPromise = p;
      return p;
    }

    const res = await run();
    if (res) return res;
  }

  if (layerId === "hubs") return { items: MAJOR_HUBS, source: "builtin" };
  if (layerId === "capitals") return { items: WORLD_CAPITALS, source: "builtin" };
  if (layerId === "maritime") {
    return { items: MARITIME_CHOKEPOINTS, source: "curated-chokepoints", aisConfigured: false };
  }
  if (layerId === "cctv") {
    if (!isStaticPages) {
      try {
        const data = await fetchJsonSafe(`${base}/api/layers/cctv${bboxQuery}`, 4500);
        if (data && Array.isArray(data.items) && data.items.length > 100) {
          return {
            items: sanitizeLayerItems("cctv", data.items),
            source: bboxQuery ? "backend-bbox" : "backend",
          };
        }
      } catch {
        // Fall through to direct browser global CCTV networks
      }
    }
    return fetchGlobalCctvLive();
  }

  if (layerId === "countries") {
    const raw = await fetchCountriesRaw();
    const pops = await fetchWbBulkPopulation();
    const items: CountryItem[] = raw
      .filter((c) => c.cca2 && c.name?.common && Array.isArray(c.latlng) && c.latlng.length >= 2)
      .map((c) => ({
        iso2: String(c.cca2).toUpperCase(),
        iso3: String(c.cca3 || "").toUpperCase(),
        name: sanitizeText(c.name.common, 100),
        capital: Array.isArray(c.capital) && c.capital[0] ? sanitizeText(c.capital[0], 100) : "",
        lat: Number(c.latlng[0]),
        lon: Number(c.latlng[1]),
        population: pops[String(c.cca3 || "").toUpperCase()] ?? null,
        region: String(c.region || ""),
        flag_emoji: String(c.flag || ""),
        flag_url: `https://flagcdn.com/w80/${String(c.cca2).toLowerCase()}.png`,
        source: "mledoze+worldbank-direct",
      }))
      .sort((a, b) => (b.population || -1) - (a.population || -1));
    return { items, source: "mledoze-direct" };
  }

  if (layerId === "weather_grid") {
    const lats = WEATHER_STATIONS.map((s) => s.lat).join(",");
    const lons = WEATHER_STATIONS.map((s) => s.lon).join(",");
    const raw = await fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation`,
      8000
    );
    const rows = Array.isArray(raw) ? raw : [raw];
    const items: WeatherGridItem[] = WEATHER_STATIONS.map((st, idx) => {
      const cur = rows[idx]?.current || {};
      return {
        city: st.city,
        lat: st.lat,
        lon: st.lon,
        temp_c: cur.temperature_2m,
        wind_kmh: cur.wind_speed_10m,
        wind_dir_deg: cur.wind_direction_10m,
        precip_mm: cur.precipitation,
        source: "open-meteo-direct",
      };
    });
    return { items, source: "open-meteo-direct" };
  }

  if (layerId === "live_news") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson",
      7000
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items: LiveNewsItem[] = (raw.features || []).slice(0, 20).map((f: any) => ({
      id: sanitizeText(f.id, 80),
      title: sanitizeText(f.properties?.title || f.properties?.place || "Significant global event", 240),
      summary: sanitizeText(`Magnitude ${f.properties?.mag ?? "?"} event reported via USGS.`, 400),
      link: safeHttpUrl(f.properties?.url) || "",
      published: f.properties?.time ? sanitizeText(new Date(f.properties.time).toUTCString(), 80) : "",
      source: "usgs-significant",
      location: sanitizeText(f.properties?.place || "Global", 120),
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      geocoded: true,
    }));
    return { items, source: "usgs-significant" };
  }

  if (layerId === "earthquakes") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items: EarthquakeItem[] = (raw.features || []).slice(0, 50).map((f: any) => ({
      id: sanitizeText(f.id, 80),
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      mag: f.properties?.mag,
      place: sanitizeText(f.properties?.place || "Unknown", 200),
    }));
    return { items, source: "usgs-direct" };
  }

  if (layerId === "news") {
    const raw = await fetchJsonSafe(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson"
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items: NewsIncidentItem[] = (raw.features || []).slice(0, 30).map((f: any) => ({
      name: sanitizeText(f.properties?.title || f.properties?.place || "Significant event", 220),
      count: f.properties?.felt || 1,
      lat: Number(f.geometry.coordinates[1]),
      lon: Number(f.geometry.coordinates[0]),
      source: "usgs-significant",
    }));
    return { items, source: "usgs-direct" };
  }

  if (layerId === "wildfires") {
    const raw = await fetchJsonSafe(
      "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=60"
    );
    const items: WildfireItem[] = [];
    for (const ev of raw.events || []) {
      const latest = ev.geometry?.[ev.geometry.length - 1];
      if (latest?.type === "Point" && latest.coordinates?.length >= 2) {
        items.push({
          id: sanitizeText(ev.id, 80),
          title: sanitizeText(ev.title || "Natural event", 200),
          category: sanitizeText(ev.categories?.[0]?.title || "Event", 80),
          lon: Number(latest.coordinates[0]),
          lat: Number(latest.coordinates[1]),
        });
      }
    }
    return { items, source: "nasa-direct" };
  }

  if (layerId === "satellites") {
    const items: SatelliteItem[] = [];
    try {
      const raw = await fetchJsonSafe("https://api.wheretheiss.at/v1/satellites/25544", 5000);
      items.push({
        id: "ISS-25544",
        name: "ISS (ZARYA)",
        lat: Number(raw.latitude),
        lon: Number(raw.longitude),
        altitude_km: Math.round(Number(raw.altitude || 408) * 10) / 10,
        source: "live",
      });
    } catch {
      // Keep propagated constellation
    }
    const nowSec = Date.now() / 1000;
    for (const sat of ORBITAL_CATALOG) items.push(approxOrbit(sat, nowSec));
    return { items, source: "direct" };
  }

  if (layerId === "flights") {
    // On static hosts without a Cloud Backend, OpenSky / adsb.lol / adsb.fi block browser
    // CORS or return HTTP 429. Load the same-origin snapshot baked during Pages deploy instead
    // (clearly tagged source="snapshot" so the UI never disguises a snapshot as live 30s).
    const basePrefix =
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/location-detector")
        ? "/location-detector"
        : "";
    try {
      const snap = await fetchJsonSafe(`${basePrefix}/data/flights_snapshot.json`, 12000);
      if (snap && Array.isArray(snap.items) && snap.items.length > 0) {
        const flightMeta: FlightFeedMeta = {
          updatedAt: typeof snap.updated_at === "string" ? snap.updated_at : null,
          countriesActive: Number(snap.countries_active) || 0,
          statusCounts: snap.status_counts || {},
          countries: Array.isArray(snap.countries) ? snap.countries : [],
          sources: Array.isArray(snap.sources) ? snap.sources : ["snapshot"],
        };
        return {
          items: sanitizeLayerItems("flights", snap.items),
          source: "snapshot",
          flightMeta,
        };
      }
    } catch {
      // Snapshot unavailable (e.g. first deploy or upstream timeout during build)
    }
    return { items: [], source: "snapshot-unavailable" };
  }

  if (layerId === "cables") {
    try {
      const raw = await fetchJsonSafe(
        "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json",
        9000
      );
      const items: CableItem[] = [];
      for (const feat of raw.features || []) {
        if (feat.geometry?.type !== "MultiLineString") continue;
        const lines: [number, number][][] = feat.geometry.coordinates || [];
        if (!lines.length) continue;
        const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), lines[0]);
        if (longest.length < 4) continue;
        const step = Math.max(1, Math.floor(longest.length / 24));
        const coords: [number, number][] = longest
          .filter((_, i) => i % step === 0)
          .map((pt) => [pt[1], pt[0]]);
        items.push({
          id: sanitizeText(feat.properties?.id || feat.properties?.name, 80),
          name: sanitizeText(feat.properties?.name || "Submarine Cable", 120),
          color: feat.properties?.color || "#38bdf8",
          coords,
        });
        if (items.length >= 45) break;
      }
      if (items.length > 0) return { items, source: "telegeography-direct" };
    } catch {
      // Fallback curated cables
    }
    return { items: FALLBACK_CABLES, source: "fallback" };
  }

  return { items: [], source: "empty" };
}

export async function fetchAircraftIntelLive(
  flight: FlightItem
): Promise<AircraftIntel | null> {
  const hex = String(flight.id || "").trim().toLowerCase();
  const cs = String(flight.callsign || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[0-9a-f]{6}$/.test(hex)) return null;

  const base = getApiBase();
  const isStaticPages =
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".github.io") &&
    !base;

  if (!isStaticPages) {
    try {
      const qs = new URLSearchParams({ icao24: hex });
      if (cs && /^[A-Z0-9\-]{1,12}$/.test(cs)) qs.set("callsign", cs);
      const data = await fetchJsonSafe(`${base}/api/aircraft?${qs.toString()}`, 9000);
      if (data && data.icao24) return data as AircraftIntel;
    } catch {
      // Fall through to CORS-enabled adsbdb direct lookup
    }
  }

  try {
    const qs = cs && /^[A-Z0-9\-]{1,12}$/.test(cs) ? `?callsign=${encodeURIComponent(cs)}` : "";
    const raw = await fetchJsonSafe(`https://api.adsbdb.com/v0/aircraft/${hex}${qs}`, 8000);
    const ac = raw?.response?.aircraft || {};
    const rt = raw?.response?.flightroute || null;
    const photoUrl = safeHttpUrl(ac.url_photo_thumbnail || ac.url_photo);
    return {
      icao24: hex,
      callsign: cs || null,
      aircraft: {
        type: sanitizeText(ac.type || flight.aircraft_desc || "", 120) || null,
        icao_type: sanitizeText(ac.icao_type || flight.aircraft_type || "", 20) || null,
        manufacturer: sanitizeText(ac.manufacturer || "", 80) || null,
        registration: sanitizeText(ac.registration || flight.registration || "", 24) || null,
        owner: sanitizeText(ac.registered_owner || "", 120) || null,
        country: sanitizeText(ac.registered_owner_country_name || flight.country || "", 80) || null,
        country_iso: sanitizeText(ac.registered_owner_country_iso_name || "", 8) || null,
        operator_code: sanitizeText(ac.registered_owner_operator_flag_code || "", 12) || null,
        photo_url: photoUrl,
      },
      live: flight,
      route:
        rt?.origin && rt?.destination
          ? {
              callsign_iata: sanitizeText(rt.callsign_iata || "", 16) || null,
              airline: sanitizeText(rt.airline?.name || "", 80) || null,
              origin: {
                icao: sanitizeText(rt.origin.icao_code || "", 8) || null,
                iata: sanitizeText(rt.origin.iata_code || "", 8) || null,
                name: sanitizeText(rt.origin.name || "", 100) || null,
                municipality: sanitizeText(rt.origin.municipality || "", 80) || null,
                country: sanitizeText(rt.origin.country_name || "", 80) || null,
                lat: Number.isFinite(Number(rt.origin.latitude)) ? Number(rt.origin.latitude) : null,
                lon: Number.isFinite(Number(rt.origin.longitude)) ? Number(rt.origin.longitude) : null,
              },
              destination: {
                icao: sanitizeText(rt.destination.icao_code || "", 8) || null,
                iata: sanitizeText(rt.destination.iata_code || "", 8) || null,
                name: sanitizeText(rt.destination.name || "", 100) || null,
                municipality: sanitizeText(rt.destination.municipality || "", 80) || null,
                country: sanitizeText(rt.destination.country_name || "", 80) || null,
                lat: Number.isFinite(Number(rt.destination.latitude)) ? Number(rt.destination.latitude) : null,
                lon: Number.isFinite(Number(rt.destination.longitude)) ? Number(rt.destination.longitude) : null,
              },
            }
          : null,
      links: {
        flightaware: cs ? safeHttpUrl(`https://www.flightaware.com/live/flight/${encodeURIComponent(cs)}`) : null,
        adsbexchange: safeHttpUrl(`https://globe.adsbexchange.com/?icao=${encodeURIComponent(hex)}`),
        radarbox: cs ? safeHttpUrl(`https://www.airnavradar.com/data/flights/${encodeURIComponent(cs)}`) : null,
      },
      sources: ["adsbdb"],
    };
  } catch {
    return null;
  }
}

export async function fetchPointIntelLive(lat: number, lon: number): Promise<PointIntel> {
  const base = getApiBase();
  const isStaticPages =
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".github.io") &&
    !base;

  if (!isStaticPages) {
    try {
      const info = await fetchJsonSafe(
        `${base}/api/point-intel?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`,
        4000
      );
      if (info && info.capital) return info as PointIntel;
    } catch {
      // Fallback to direct CORS-enabled APIs
    }
  }

  const [weatherData, geoData] = await Promise.all([
    fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_speed_10m,precipitation&timezone=auto`,
      5000
    ).catch(() => null),
    fetchJsonSafe(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&format=json&zoom=10`,
      5000
    ).catch(() => null),
  ]);

  const weather = weatherData?.current
    ? {
        temp_c: weatherData.current.temperature_2m,
        wind_kmh: weatherData.current.wind_speed_10m,
        precip_mm: weatherData.current.precipitation,
      }
    : null;

  const addr = geoData?.address || {};
  const placeName =
    [addr.city || addr.town || addr.village || addr.county, addr.state, addr.country]
      .filter(Boolean)
      .join(", ") ||
    geoData?.display_name ||
    null;

  // Prefer the capital of the actual reverse-geocoded country (e.g., Bengaluru -> New Delhi, India),
  // falling back to the nearest capital by geodesic distance when over oceans/unmapped areas.
  const actualCountry = String(addr.country || "").trim().toLowerCase();
  let best = actualCountry
    ? WORLD_CAPITALS.find((c) => {
        const cc = c.country.toLowerCase();
        return cc === actualCountry || actualCountry.includes(cc) || cc.includes(actualCountry);
      })
    : undefined;
  let bestDist = best ? haversineKm(lat, lon, best.lat, best.lon) : Infinity;

  if (!best) {
    best = WORLD_CAPITALS[0];
    bestDist = Infinity;
    for (const c of WORLD_CAPITALS) {
      const d = haversineKm(lat, lon, c.lat, c.lon);
      if (d < bestDist) {
        best = c;
        bestDist = d;
      }
    }
  }

  const offsetSeconds =
    typeof weatherData?.utc_offset_seconds === "number"
      ? weatherData.utc_offset_seconds
      : Math.round(lon / 15) * 3600;
  const now = new Date();
  const local = new Date(now.getTime() + offsetSeconds * 1000);
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  const absOff = Math.abs(offsetSeconds);
  const offH = Math.floor(absOff / 3600);
  const offM = Math.floor((absOff % 3600) / 60);
  const sign = offsetSeconds >= 0 ? "+" : "-";
  const tzLabel = offM > 0 ? `UTC${sign}${offH}:${String(offM).padStart(2, "0")}` : `UTC${sign}${offH}`;

  return {
    lat: Number(lat.toFixed(5)),
    lon: Number(lon.toFixed(5)),
    capital: {
      nearest_capital: best.city,
      country: actualCountry ? String(addr.country) : best.country,
      distance_km: Number(bestDist.toFixed(1)),
      approx_utc_offset: tzLabel,
      approx_local_time: `${hh}:${mm}`,
    },
    weather,
    place_name: placeName,
  };
}

export async function fetchCountryIntelLive(
  codeOrName: string,
  contextData: Partial<LayerDataMap> = {}
): Promise<CountryIntel | null> {
  const query = codeOrName.trim();
  if (!query) return null;
  const base = getApiBase();

  try {
    const data = await fetchJsonSafe(
      `${base}/api/country/${encodeURIComponent(query)}`,
      6000
    );
    if (data && data.iso2) return data as CountryIntel;
  } catch {
    // Direct browser fallback
  }

  const all = await fetchCountriesRaw();
  const upper = query.toUpperCase();
  const lower = query.toLowerCase();
  const match =
    all.find(
      (c) =>
        String(c.cca2 || "").toUpperCase() === upper ||
        String(c.cca3 || "").toUpperCase() === upper ||
        String(c.name?.common || "").toLowerCase() === lower
    ) || all.find((c) => String(c.name?.common || "").toLowerCase().includes(lower));
  if (!match) return null;

  const iso2 = String(match.cca2 || "").toUpperCase();
  const iso3 = String(match.cca3 || "").toUpperCase();
  const lat = Number(match.latlng?.[0] ?? 0);
  const lon = Number(match.latlng?.[1] ?? 0);
  const name = String(match.name?.common || query);
  const capital = Array.isArray(match.capital) && match.capital[0] ? String(match.capital[0]) : "";

  const [pops, gdp, net, den, weather] = await Promise.all([
    fetchWbBulkPopulation(),
    fetchWbIndicator(iso3, "NY.GDP.MKTP.CD"),
    fetchWbIndicator(iso3, "IT.NET.USER.ZS"),
    fetchWbIndicator(iso3, "EN.POP.DNST"),
    fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_speed_10m,precipitation`,
      5000
    )
      .then((d) =>
        d?.current
          ? {
              temp_c: d.current.temperature_2m,
              wind_kmh: d.current.wind_speed_10m,
              precip_mm: d.current.precipitation,
            }
          : null
      )
      .catch(() => null),
  ]);

  const within = <T extends { lat: number; lon: number }>(
    items: T[] = [],
    kmLimit = 1800
  ): (T & { distance_km: number })[] =>
    items
      .filter((it) => typeof it.lat === "number" && typeof it.lon === "number")
      .map((it) => ({ ...it, distance_km: Number(haversineKm(lat, lon, it.lat, it.lon).toFixed(1)) }))
      .filter((it) => it.distance_km <= kmLimit)
      .sort((a, b) => a.distance_km - b.distance_km);

  const cname = name.toLowerCase();
  const ccap = capital.toLowerCase();
  const newsHits = (contextData.live_news || []).filter((n) => {
    const loc = String(n.location || "").toLowerCase();
    const title = String(n.title || "").toLowerCase();
    return (
      (cname && (loc.includes(cname) || title.includes(cname))) ||
      (ccap && (loc.includes(ccap) || title.includes(ccap)))
    );
  });
  const hubsNear = within(contextData.hubs?.length ? contextData.hubs : MAJOR_HUBS, 1500);
  const cctvNear = within(contextData.cctv?.length ? contextData.cctv : PUBLIC_CCTV_FEEDS, 2200);
  const quakesNear = within(contextData.earthquakes || [], 1800);
  const firesNear = within(contextData.wildfires || [], 1800);
  const flightsNear = within(contextData.flights || [], 1200);

  return {
    iso2,
    iso3,
    name,
    official_name: match.name?.official || name,
    capital,
    lat,
    lon,
    population: pops[iso3] ?? null,
    area_km2: typeof match.area === "number" ? match.area : null,
    region: match.region || "",
    subregion: match.subregion || "",
    un_member: Boolean(match.unMember),
    currencies: Object.entries(match.currencies || {}).map(([code, meta]) => {
      const m = meta as { name?: string; symbol?: string };
      return `${code} (${m?.name || code}${m?.symbol ? " " + m.symbol : ""})`;
    }),
    languages: Object.values(match.languages || {}).map(String),
    borders: Array.isArray(match.borders) ? match.borders : [],
    flag_emoji: match.flag || "",
    flag_url: `https://flagcdn.com/w80/${iso2.toLowerCase()}.png`,
    source: "mledoze+worldbank-direct",
    indicators: {
      gdp_usd: gdp.value,
      gdp_year: gdp.year,
      internet_pct: net.value !== null ? Number(net.value.toFixed(1)) : null,
      internet_year: net.year,
      pop_density: den.value !== null ? Number(den.value.toFixed(1)) : null,
      density_year: den.year,
      source: "worldbank-direct",
    },
    weather,
    activity: {
      news: newsHits.slice(0, 5),
      news_count: newsHits.length,
      earthquakes: quakesNear.slice(0, 5),
      earthquakes_count: quakesNear.length,
      wildfires: firesNear.slice(0, 5),
      wildfires_count: firesNear.length,
      flights_count: flightsNear.length,
      hubs: hubsNear.slice(0, 5),
      hubs_count: hubsNear.length,
      cctv: cctvNear.slice(0, 3),
      cctv_count: cctvNear.length,
    },
  };
}

export async function fetchRainRadarFrames(): Promise<{
  host: string;
  frames: RainFrame[];
}> {
  const data = await fetchJsonSafe("https://api.rainviewer.com/public/weather-maps.json", 8000);
  const host = safeHttpUrl(data?.host)?.replace(/\/+$/, "") || "https://tilecache.rainviewer.com";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const past: RainFrame[] = (data?.radar?.past || []).map((f: any) => ({
    time: f.time,
    path: f.path,
    host,
    kind: "past",
  }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const nowcast: RainFrame[] = (data?.radar?.nowcast || []).map((f: any) => ({
    time: f.time,
    path: f.path,
    host,
    kind: "nowcast",
  }));
  return { host, frames: [...past, ...nowcast] };
}

export function getNearestCctv(
  lat: number,
  lon: number,
  pool: CctvFeed[] = PUBLIC_CCTV_FEEDS
): CctvFeed {
  const list = pool.length > 0 ? pool : PUBLIC_CCTV_FEEDS;
  let best = list[0];
  let bestDist = Infinity;
  for (const cam of list) {
    const d = haversineKm(lat, lon, cam.lat, cam.lon);
    if (d < bestDist) {
      best = cam;
      bestDist = d;
    }
  }
  return { ...best, distance_km: Number(bestDist.toFixed(1)) };
}

export async function searchPlaceLive(query: string): Promise<PlaceSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return [{ label: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon }];
    }
  }
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5`;
  const rows = await fetchJsonSafe(url, 6000);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (rows || []).map((r: any) => ({
    label: String(r.display_name),
    lat: Number(r.lat),
    lon: Number(r.lon),
  }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchCountryBorder(countryName: string): Promise<any | null> {
  const target = countryName.trim().toLowerCase();
  if (!target) return null;
  if (!_countriesGeoCache) {
    const cached = await readRefCache("geo_countries_geojson");
    if (Array.isArray(cached) && cached.length > 0) {
      _countriesGeoCache = cached;
    } else {
      try {
        const data = await fetchJsonSafe(
          "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson",
          10000
        );
        _countriesGeoCache = data?.features || [];
        if (_countriesGeoCache && _countriesGeoCache.length > 0) {
          writeRefCache("geo_countries_geojson", _countriesGeoCache);
        }
      } catch {
        _countriesGeoCache = [];
      }
    }
  }
  const aliases: Record<string, string> = {
    usa: "united states of america",
    "united states": "united states of america",
    uk: "united kingdom",
    uae: "united arab emirates",
  };
  const norm = aliases[target] || target;
  return (
    _countriesGeoCache.find((f) => {
      const name = String(f.properties?.name || f.properties?.ADMIN || "").toLowerCase();
      return name === norm || name.includes(norm) || norm.includes(name);
    }) || null
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAssistantCommand(query: string): Promise<any> {
  const base = getApiBase();
  const res = await fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    throw new Error(`Assistant HTTP ${res.status}`);
  }
  return await res.json();
}

export async function fetchSweepLive(
  lat: number,
  lon: number,
  radiusKm = 50,
  format: "json" | "geojson" = "json",
  fallbackLayers: Partial<LayerDataMap> = {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const base = getApiBase();
  try {
    const data = await fetchJsonSafe(
      `${base}/api/sweep?lat=${Number(lat).toFixed(5)}&lon=${Number(lon).toFixed(5)}&radius_km=${Number(radiusKm)}&format=${format}`,
      6000
    );
    if (data && (format === "geojson" ? data.type === "FeatureCollection" : Array.isArray(data.items))) {
      return data;
    }
  } catch {
    // Fall through to client-side sweep over loaded layers
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hits: any[] = [];
  for (const [layerName, items] of Object.entries(fallbackLayers || {})) {
    if (!Array.isArray(items) || layerName === "cables" || layerName === "countries") continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const it of items as any[]) {
      if (typeof it?.lat !== "number" || typeof it?.lon !== "number") continue;
      const dist = haversineKm(lat, lon, it.lat, it.lon);
      if (dist <= radiusKm) {
        hits.push({
          layer: layerName,
          title: sanitizeText(it.title || it.name || it.place || it.callsign || it.city || layerName, 200),
          lat: Number(it.lat.toFixed(6)),
          lon: Number(it.lon.toFixed(6)),
          distance_km: Number(dist.toFixed(2)),
          source: sanitizeText(it.source || layerName, 80),
          url: safeHttpUrl(it.url || it.link),
        });
      }
    }
  }
  hits.sort((a, b) => a.distance_km - b.distance_km);

  if (format === "geojson") {
    return {
      type: "FeatureCollection",
      properties: {
        center: [Number(lon.toFixed(6)), Number(lat.toFixed(6))],
        radius_km: Number(radiusKm),
        count: hits.length,
      },
      features: hits.map((h) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [h.lon, h.lat] },
        properties: { layer: h.layer, title: h.title, distance_km: h.distance_km, source: h.source },
      })),
    };
  }

  const counts_by_layer: Record<string, number> = {};
  for (const h of hits) {
    counts_by_layer[h.layer] = (counts_by_layer[h.layer] || 0) + 1;
  }
  return {
    center: { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) },
    radius_km: Number(radiusKm),
    count: hits.length,
    counts_by_layer,
    items: hits,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchReconLive(target: string): Promise<any> {
  const base = getApiBase();
  const res = await fetch(`${base}/api/recon?target=${encodeURIComponent(target.trim())}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Recon failed (HTTP ${res.status})`);
  }
  return await res.json();
}
