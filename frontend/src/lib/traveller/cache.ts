/**
 * Two-tier client cache (in-memory LRU + IndexedDB) for Traveller OSM chunks
 * and compact district metadata. Makes revisits instant with 0 network bytes
 * and dramatically reduces repeat downloads on 5-15 Mbps connections.
 */

const DB_NAME = "geodetector_traveller_v1";
const DB_VERSION = 1;
const STORE_NAME = "chunks";
const MAX_MEMORY_ENTRIES = 24;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface CacheRecord<T> {
  key: string;
  savedAt: number;
  value: T;
}

const memoryCache = new Map<string, CacheRecord<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function setMemory<T>(key: string, record: CacheRecord<T>): void {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, record);
  while (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryCache.delete(oldestKey);
  }
}

export async function cacheGet<T>(key: string, ttlMs = DEFAULT_TTL_MS): Promise<T | null> {
  const now = Date.now();
  const mem = memoryCache.get(key) as CacheRecord<T> | undefined;
  if (mem) {
    if (now - mem.savedAt <= ttlMs) {
      // Refresh LRU order
      setMemory(key, mem);
      return mem.value;
    }
    memoryCache.delete(key);
  }

  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const rec = req.result as CacheRecord<T> | undefined;
        if (!rec || now - rec.savedAt > ttlMs) {
          resolve(null);
          return;
        }
        setMemory(key, rec);
        resolve(rec.value);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheSet<T>(key: string, value: T): Promise<void> {
  const record: CacheRecord<T> = {
    key,
    savedAt: Date.now(),
    value,
  };
  setMemory(key, record);

  const db = await openDb();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    // Prune lazily if store grows large
    const countReq = tx.objectStore(STORE_NAME).count();
    countReq.onsuccess = () => {
      if (countReq.result > 48) {
        const cursorReq = tx.objectStore(STORE_NAME).openCursor();
        let removed = 0;
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor && removed < 12) {
            cursor.delete();
            removed++;
            cursor.continue();
          }
        };
      }
    };
  } catch {
    // Ignore quota / private-browsing failures silently
  }
}
