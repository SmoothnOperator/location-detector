/**
 * Lightweight Tokyo Zoomed-In Landmark Extrusions & Rail Corridors for MapLibre GL.
 *
 * Mounted on the main globe cleanly at zoom >= 11.5 (rail lines) and zoom >= 13.5
 * (3D landmark extrusions, automatically disabled on `Lite` hardware tier).
 */

import type maplibregl from "maplibre-gl";

const RAIL_SOURCE_ID = "tokyo-rail-corridors-src";
const RAIL_LAYER_ID = "tokyo-rail-corridors-layer";
const LANDMARK_SOURCE_ID = "tokyo-landmarks-3d-src";
const LANDMARK_LAYER_ID = "tokyo-landmarks-3d-layer";

function makeBoxPolygon(lat: number, lon: number, halfW_m: number, halfD_m: number): number[][][] {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLat = halfD_m / 111320;
  const dLon = halfW_m / (111320 * cosLat);
  return [
    [
      [lon - dLon, lat - dLat],
      [lon + dLon, lat - dLat],
      [lon + dLon, lat + dLat],
      [lon - dLon, lat + dLat],
      [lon - dLon, lat - dLat],
    ],
  ];
}

export const TOKYO_LANDMARKS_GEOJSON: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Tokyo Skytree", height: 634, min_height: 0, color: "#38bdf8" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.7101, 139.8107, 26, 26) },
    },
    {
      type: "Feature",
      properties: { name: "Tokyo Tower", height: 333, min_height: 0, color: "#f97316" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6586, 139.7454, 28, 28) },
    },
    {
      type: "Feature",
      properties: { name: "Tokyo Midtown", height: 248, min_height: 0, color: "#94a3b8" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6657, 139.7311, 24, 30) },
    },
    {
      type: "Feature",
      properties: { name: "Tokyo Metropolitan Gov", height: 243, min_height: 0, color: "#64748b" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6896, 139.6917, 36, 22) },
    },
    {
      type: "Feature",
      properties: { name: "Roppongi Hills Mori Tower", height: 238, min_height: 0, color: "#cbd5e1" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6605, 139.7292, 26, 26) },
    },
    {
      type: "Feature",
      properties: { name: "Shibuya Scramble Square", height: 230, min_height: 0, color: "#38bdf8" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6585, 139.7022, 22, 26) },
    },
    {
      type: "Feature",
      properties: { name: "Mode Gakuen Cocoon Tower", height: 204, min_height: 0, color: "#e2e8f0" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6916, 139.6969, 18, 20) },
    },
    {
      type: "Feature",
      properties: { name: "Tokyo Station Marunouchi", height: 48, min_height: 0, color: "#c2410c" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6812, 139.7662, 18, 95) },
    },
    {
      type: "Feature",
      properties: { name: "Odaiba Fuji TV", height: 123, min_height: 0, color: "#60a5fa" },
      geometry: { type: "Polygon", coordinates: makeBoxPolygon(35.6272, 139.7745, 34, 24) },
    },
  ],
};

export const TOKYO_RAIL_CORRIDORS_GEOJSON: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    // JR Yamanote Loop (lime green)
    {
      type: "Feature",
      properties: { name: "JR Yamanote Line", color: "#80c342" },
      geometry: {
        type: "LineString",
        coordinates: [
          [139.7016, 35.658], // Shibuya
          [139.7026, 35.6702], // Harajuku
          [139.7006, 35.6896], // Shinjuku
          [139.7109, 35.7295], // Ikebukuro
          [139.777, 35.7138], // Ueno
          [139.7731, 35.6984], // Akihabara
          [139.7671, 35.6812], // Tokyo
          [139.758, 35.6664], // Shimbashi
          [139.7388, 35.6285], // Shinagawa
          [139.7158, 35.634], // Meguro
          [139.7016, 35.658], // Close loop at Shibuya
        ],
      },
    },
    // JR Chuo Rapid Line (orange-red)
    {
      type: "Feature",
      properties: { name: "JR Chuo Rapid", color: "#f15a22" },
      geometry: {
        type: "LineString",
        coordinates: [
          [139.7671, 35.6812], // Tokyo
          [139.7709, 35.6917], // Kanda
          [139.7649, 35.6996], // Ochanomizu
          [139.7302, 35.686], // Yotsuya
          [139.7006, 35.6896], // Shinjuku
          [139.6657, 35.7058], // Nakano
        ],
      },
    },
    // Tokyo Metro Ginza Line (orange)
    {
      type: "Feature",
      properties: { name: "Ginza Line", color: "#ff9500" },
      geometry: {
        type: "LineString",
        coordinates: [
          [139.7016, 35.658], // Shibuya
          [139.7124, 35.6652], // Omotesando
          [139.7369, 35.6768], // Akasaka-mitsuke
          [139.7649, 35.6717], // Ginza
          [139.7745, 35.6815], // Nihombashi
          [139.777, 35.7138], // Ueno
          [139.7977, 35.7119], // Asakusa
        ],
      },
    },
    // Yurikamome Odaiba Line (cyan)
    {
      type: "Feature",
      properties: { name: "Yurikamome", color: "#00a6d6" },
      geometry: {
        type: "LineString",
        coordinates: [
          [139.758, 35.6664], // Shimbashi
          [139.7605, 35.6552], // Takeshiba
          [139.7712, 35.6368], // Rainbow Bridge approach
          [139.7755, 35.6272], // Odaiba
          [139.7845, 35.6263], // Ariake
        ],
      },
    },
  ],
};

export function syncTokyoMapLibreLayers(
  map: maplibregl.Map,
  showExtrusions: boolean
): void {
  if (!map || !map.isStyleLoaded()) return;

  if (!map.getSource(RAIL_SOURCE_ID)) {
    map.addSource(RAIL_SOURCE_ID, {
      type: "geojson",
      data: TOKYO_RAIL_CORRIDORS_GEOJSON,
    });
  }
  if (!map.getLayer(RAIL_LAYER_ID)) {
    map.addLayer({
      id: RAIL_LAYER_ID,
      type: "line",
      source: RAIL_SOURCE_ID,
      minzoom: 11,
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2, 15, 5],
        "line-opacity": 0.86,
      },
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
    });
  }

  if (!map.getSource(LANDMARK_SOURCE_ID)) {
    map.addSource(LANDMARK_SOURCE_ID, {
      type: "geojson",
      data: TOKYO_LANDMARKS_GEOJSON,
    });
  }
  if (!map.getLayer(LANDMARK_LAYER_ID)) {
    map.addLayer({
      id: LANDMARK_LAYER_ID,
      type: "fill-extrusion",
      source: LANDMARK_SOURCE_ID,
      minzoom: 12.2,
      layout: {
        visibility: showExtrusions ? "visible" : "none",
      },
      paint: {
        "fill-extrusion-color": ["get", "color"],
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-base": ["get", "min_height"],
        "fill-extrusion-opacity": 0.9,
        "fill-extrusion-vertical-gradient": true,
      },
    });
  } else {
    map.setLayoutProperty(
      LANDMARK_LAYER_ID,
      "visibility",
      showExtrusions ? "visible" : "none"
    );
  }
}
