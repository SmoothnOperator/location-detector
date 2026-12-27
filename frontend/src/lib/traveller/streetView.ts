/**
 * Open 360° street-level panorama lookup (Panoramax open API + optional Mapillary).
 *
 * Zero mandatory API keys — Panoramax provides free, open street-level imagery.
 * Returns both a lightweight thumbnail URL (renders immediately on 5-15 Mbps links)
 * and a full-resolution URL for progressive sharpening.
 */

import { safeHttpUrl, sanitizeText } from "@/lib/security";
import type { StreetPanoramaItem } from "./types";

interface PanoramaxFeature {
  id?: string;
  geometry?: { coordinates?: [number, number] };
  properties?: {
    datetime?: string;
    "view:azimuth"?: number;
    "pers:interior_orientation"?: { field_of_view?: number };
    collection?: string;
  };
  assets?: {
    thumb?: { href?: string };
    sd?: { href?: string };
    hd?: { href?: string };
  };
}

interface PanoramaxResponse {
  features?: PanoramaxFeature[];
}

export async function fetchNearbyPanoramas(
  lat: number,
  lon: number,
  distanceM = 280,
  signal?: AbortSignal
): Promise<StreetPanoramaItem[]> {
  const items: StreetPanoramaItem[] = [];

  // 1. Panoramax public open STAC endpoint (no key required)
  try {
    const url =
      `https://api.panoramax.xyz/api/search` +
      `?place_position=${encodeURIComponent(lon.toFixed(6))},${encodeURIComponent(lat.toFixed(6))}` +
      `&place_distance=0-${Math.round(distanceM)}&limit=12`;
    const res = await fetch(url, { signal });
    if (res.ok) {
      const json = (await res.json()) as PanoramaxResponse;
      const features = Array.isArray(json.features) ? json.features : [];
      for (let i = 0; i < features.length; i++) {
        const f = features[i];
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const thumbUrl = safeHttpUrl(f.assets?.thumb?.href || f.assets?.sd?.href);
        const fullUrl = safeHttpUrl(
          f.assets?.sd?.href || f.assets?.hd?.href || f.assets?.thumb?.href
        );
        if (!thumbUrl || !fullUrl) continue;
        items.push({
          id: sanitizeText(f.id || `pano_${i}`, 80),
          provider: "panoramax",
          lat: Number(coords[1]),
          lon: Number(coords[0]),
          headingDeg: Number(f.properties?.["view:azimuth"] ?? 0) || 0,
          thumbUrl,
          fullUrl,
          capturedAt: f.properties?.datetime
            ? sanitizeText(f.properties.datetime, 32)
            : undefined,
          sequenceId: f.properties?.collection
            ? sanitizeText(f.properties.collection, 64)
            : undefined,
        });
      }
    }
  } catch {
    // Graceful fallback to optional Mapillary or empty state
  }

  // 2. Optional env-gated Mapillary lookup when no Panoramax frames found
  const mapillaryToken = process.env.NEXT_PUBLIC_MAPILLARY_TOKEN;
  if (items.length === 0 && mapillaryToken && mapillaryToken.trim().length > 8) {
    try {
      const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
      const dLat = distanceM / 111320;
      const dLon = distanceM / (111320 * cosLat);
      const bbox = [
        (lon - dLon).toFixed(5),
        (lat - dLat).toFixed(5),
        (lon + dLon).toFixed(5),
        (lat + dLat).toFixed(5),
      ].join(",");
      const url =
        `https://graph.mapillary.com/images` +
        `?access_token=${encodeURIComponent(mapillaryToken.trim())}` +
        `&fields=id,geometry,compass_angle,thumb_1024_url,thumb_2048_url,captured_at` +
        `&bbox=${bbox}&limit=10`;
      const res = await fetch(url, { signal });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            id?: string;
            geometry?: { coordinates?: [number, number] };
            compass_angle?: number;
            thumb_1024_url?: string;
            thumb_2048_url?: string;
            captured_at?: string | number;
          }[];
        };
        const rows = Array.isArray(json.data) ? json.data : [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const coords = r.geometry?.coordinates;
          if (!coords || coords.length < 2) continue;
          const thumbUrl = safeHttpUrl(r.thumb_1024_url);
          const fullUrl = safeHttpUrl(r.thumb_2048_url || r.thumb_1024_url);
          if (!thumbUrl || !fullUrl) continue;
          items.push({
            id: sanitizeText(r.id || `mly_${i}`, 64),
            provider: "mapillary",
            lat: Number(coords[1]),
            lon: Number(coords[0]),
            headingDeg: Number(r.compass_angle ?? 0) || 0,
            thumbUrl,
            fullUrl,
            capturedAt: r.captured_at ? sanitizeText(String(r.captured_at), 32) : undefined,
          });
        }
      }
    } catch {
      // Ignore quietly
    }
  }

  return items;
}
