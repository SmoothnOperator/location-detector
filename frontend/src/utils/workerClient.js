/**
 * Singleton promise wrapper around geoWorker.js for offloading CPU-heavy tasks:
 * satellite propagation, GeoJSON border simplification, grid clustering, and
 * nearby event correlation. Automatically cleans up idle handlers on terminate.
 */

let _worker = null;
let _msgId = 0;
const _pending = new Map();

function getWorker() {
  if (typeof window === "undefined" || typeof Worker === "undefined") return null;
  if (_worker) return _worker;
  try {
    _worker = new Worker(new URL("../workers/geoWorker.js", import.meta.url), {
      type: "module",
    });
    _worker.onmessage = (ev) => {
      const { id, ok, result, error } = ev.data || {};
      const entry = _pending.get(id);
      if (!entry) return;
      _pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || "Worker task failed"));
    };
    _worker.onerror = () => {
      for (const entry of _pending.values()) {
        entry.reject(new Error("Web Worker crashed"));
      }
      _pending.clear();
      _worker?.terminate();
      _worker = null;
    };
    return _worker;
  } catch {
    return null;
  }
}

export function runGeoTask(type, payload, timeoutMs = 4000) {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error("Web Worker unavailable"));
  }
  const id = ++_msgId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (_pending.has(id)) {
        _pending.delete(id);
        reject(new Error(`Worker timeout (${type})`));
      }
    }, timeoutMs);
    _pending.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    worker.postMessage({ id, type, payload });
  });
}

export function disposeGeoWorker() {
  for (const entry of _pending.values()) {
    entry.reject(new Error("Worker disposed"));
  }
  _pending.clear();
  if (_worker) {
    _worker.terminate();
    _worker = null;
  }
}
