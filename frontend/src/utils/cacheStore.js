/**
 * Dual-tier IndexedDB + Memory Stale-While-Revalidate (SWR) cache for GeoDetector.
 * Avoids duplicate network polling, preserves API quotas across tab reloads,
 * and exposes exact cache status & human-readable freshness timestamps.
 */

const DB_NAME = "geodetector_cache_v1";
const STORE_NAME = "layers";

const _mem = new Map();
const _inflight = new Map();
let _dbPromise = null;

function openDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return _dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, record) {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record, key);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function clearCacheStore() {
  _mem.clear();
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
  } catch {
    // Ignore
  }
}

export function formatFreshness(fetchedAt) {
  if (!fetchedAt) return "";
  const ts = typeof fetchedAt === "number" ? fetchedAt : Date.parse(fetchedAt);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 45) return "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

/**
 * Stale-While-Revalidate fetch helper with deduplicated in-flight promises.
 */
export async function swrFetch(
  key,
  fetcher,
  { ttlMs = 120000, staleTtlMs = 900000, force = false, onRevalidated = null } = {}
) {
  const now = Date.now();
  let entry = _mem.get(key) || null;
  if (!entry) {
    entry = await idbGet(key);
    if (entry) {
      _mem.set(key, entry);
    }
  }

  const runNetwork = () => {
    if (_inflight.has(key)) return _inflight.get(key);
    const p = (async () => {
      try {
        const result = await fetcher();
        const savedAt = Date.now();
        const rec = {
          result,
          savedAt,
          expiresAt: savedAt + ttlMs,
          staleUntil: savedAt + ttlMs + staleTtlMs,
        };
        _mem.set(key, rec);
        void idbSet(key, rec);
        onRevalidated?.(result);
        return result;
      } finally {
        _inflight.delete(key);
      }
    })();
    _inflight.set(key, p);
    return p;
  };

  if (!force && entry) {
    if (now < entry.expiresAt) {
      return {
        ...entry.result,
        cached: true,
        fetchedAt: entry.result?.fetchedAt || entry.savedAt,
      };
    }
    if (now < entry.staleUntil) {
      // Return cached data immediately while revalidating silently in the background
      void runNetwork().catch(() => {});
      return {
        ...entry.result,
        cached: true,
        status: entry.result?.status || "cached",
        fetchedAt: entry.result?.fetchedAt || entry.savedAt,
      };
    }
  }

  try {
    return await runNetwork();
  } catch (err) {
    if (entry?.result) {
      return {
        ...entry.result,
        cached: true,
        status: "degraded",
        notice: entry.result?.notice || "Live refresh failed; showing cached snapshot",
        fetchedAt: entry.result?.fetchedAt || entry.savedAt,
      };
    }
    throw err;
  }
}
