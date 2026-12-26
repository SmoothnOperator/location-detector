/**
 * Lightweight browser EXIF parser (no dependencies) + built-in sample landmark images
 * for instant single-click testing in the Locate Photo drawer.
 */

const BASE = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");

export const BUILTIN_SAMPLES = [
  {
    id: "taj-mahal",
    title: "Taj Mahal, Agra",
    subtitle: "India · Cultural Landmark",
    url: `${BASE}samples/taj_agra.jpg`,
    filename: "taj_agra.jpg",
    trueLat: 27.1751,
    trueLon: 78.0421,
  },
  {
    id: "eiffel-paris",
    title: "Eiffel Tower, Paris",
    subtitle: "France · Champ de Mars",
    url: `${BASE}samples/eiffel_paris.jpg`,
    filename: "eiffel_paris.jpg",
    trueLat: 48.8584,
    trueLon: 2.2945,
  },
  {
    id: "golden-gate",
    title: "Golden Gate Bridge, SF",
    subtitle: "USA · California Strait",
    url: `${BASE}samples/golden_gate.jpg`,
    filename: "golden_gate.jpg",
    trueLat: 37.8199,
    trueLon: -122.4783,
  },
];

function readAscii(view, start, length) {
  let out = "";
  const end = Math.min(view.byteLength, start + length);
  for (let i = start; i < end; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readRational(view, offset, little) {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  return den ? num / den : null;
}

function parseExifTagsFromBuffer(buf) {
  const view = new DataView(buf);
  const info = {
    camera: null,
    focal_length: null,
    exposure: null,
    iso: null,
    datetime: null,
    has_gps: false,
    gps: null,
  };

  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
    return info;
  }

  let offset = 2;
  let tiffStart = -1;
  while (offset + 4 < view.byteLength) {
    const marker = view.getUint16(offset, false);
    if (marker === 0xffe1) {
      if (readAscii(view, offset + 4, 6) === "Exif") {
        tiffStart = offset + 10;
        break;
      }
    }
    if ((marker & 0xff00) !== 0xff00) break;
    const len = view.getUint16(offset + 2, false);
    offset += 2 + len;
  }
  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return info;

  const byteOrder = view.getUint16(tiffStart, false);
  const little = byteOrder === 0x4949;
  if (!little && byteOrder !== 0x4d4d) return info;

  const ifd0Offset = view.getUint32(tiffStart + 4, little);
  let make = "";
  let model = "";
  let exifIfdPtr = null;
  let gpsIfdPtr = null;

  const readValStringOrValOffset = (type, count, valOffField) => {
    if (type === 2) {
      const valOff = count <= 4 ? valOffField : tiffStart + view.getUint32(valOffField, little);
      return readAscii(view, valOff, count);
    }
    return null;
  };

  const scanIfd = (absOffset, onTag) => {
    if (absOffset < 0 || absOffset + 2 > view.byteLength) return;
    const count = view.getUint16(absOffset, little);
    for (let i = 0; i < count; i++) {
      const entry = absOffset + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      const tag = view.getUint16(entry, little);
      const type = view.getUint16(entry + 2, little);
      const cnt = view.getUint32(entry + 4, little);
      onTag(tag, type, cnt, entry + 8);
    }
  };

  scanIfd(tiffStart + ifd0Offset, (tag, type, cnt, valOff) => {
    if (tag === 0x010f) make = readValStringOrValOffset(type, cnt, valOff) || "";
    else if (tag === 0x0110) model = readValStringOrValOffset(type, cnt, valOff) || "";
    else if (tag === 0x0132 && !info.datetime) info.datetime = readValStringOrValOffset(type, cnt, valOff);
    else if (tag === 0x8769) exifIfdPtr = tiffStart + view.getUint32(valOff, little);
    else if (tag === 0x8825) {
      info.has_gps = true;
      gpsIfdPtr = tiffStart + view.getUint32(valOff, little);
    }
  });

  if (make || model) {
    info.camera = model && model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim();
  }

  if (exifIfdPtr) {
    scanIfd(exifIfdPtr, (tag, type, cnt, valOff) => {
      if (tag === 0x9003) {
        const dt = readValStringOrValOffset(type, cnt, valOff);
        if (dt) info.datetime = dt;
      } else if (tag === 0x920a && type === 5) {
        const fl = readRational(view, tiffStart + view.getUint32(valOff, little), little);
        if (fl) info.focal_length = fl % 1 ? `${fl.toFixed(1)} mm` : `${fl} mm`;
      } else if (tag === 0x829a && type === 5) {
        const exp = readRational(view, tiffStart + view.getUint32(valOff, little), little);
        if (exp && exp > 0) info.exposure = exp < 1 ? `1/${Math.round(1 / exp)}s` : `${exp.toFixed(2)}s`;
      } else if (tag === 0x8827) {
        info.iso = String(cnt <= 2 ? view.getUint16(valOff, little) : view.getUint16(tiffStart + view.getUint32(valOff, little), little));
      }
    });
  }

  if (gpsIfdPtr) {
    let latRef = "N";
    let lonRef = "E";
    let latArr = null;
    let lonArr = null;
    scanIfd(gpsIfdPtr, (tag, type, cnt, valOff) => {
      if (tag === 1) latRef = readValStringOrValOffset(type, cnt, valOff) || "N";
      else if (tag === 3) lonRef = readValStringOrValOffset(type, cnt, valOff) || "E";
      else if (tag === 2 && cnt >= 3) {
        const base = tiffStart + view.getUint32(valOff, little);
        latArr = [0, 1, 2].map((idx) => readRational(view, base + idx * 8, little));
      } else if (tag === 4 && cnt >= 3) {
        const base = tiffStart + view.getUint32(valOff, little);
        lonArr = [0, 1, 2].map((idx) => readRational(view, base + idx * 8, little));
      }
    });
    if (latArr?.every((n) => n !== null) && lonArr?.every((n) => n !== null)) {
      let lat = latArr[0] + latArr[1] / 60 + latArr[2] / 3600;
      let lon = lonArr[0] + lonArr[1] / 60 + lonArr[2] / 3600;
      if (latRef.toUpperCase() === "S") lat = -lat;
      if (lonRef.toUpperCase() === "W") lon = -lon;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        info.gps = { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) };
      }
    }
  }

  return info;
}

export async function extractBrowserExif(blobOrUrl, objectUrl = null) {
  let meta = {
    resolution: null,
    camera: null,
    focal_length: null,
    exposure: null,
    iso: null,
    datetime: null,
    has_gps: false,
    gps: null,
  };

  try {
    if (blobOrUrl instanceof Blob) {
      const slice = blobOrUrl.slice(0, 262144);
      const buf = await slice.arrayBuffer();
      meta = { ...meta, ...parseExifTagsFromBuffer(buf) };
    }
  } catch {
    // Non-JPEG or unreadable EXIF
  }

  const imgSrc = objectUrl || (typeof blobOrUrl === "string" ? blobOrUrl : null);
  if (imgSrc) {
    try {
      const dims = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = imgSrc;
      });
      if (dims?.w && dims?.h) {
        meta.resolution = `${dims.w}x${dims.h}`;
      }
    } catch {
      // Ignore dimension read failures
    }
  }
  return meta;
}
