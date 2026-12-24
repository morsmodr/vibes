// Deterministic IndexedDB cache for heavy per-seed valley geometry (survey, outer ranges,
// and Meshopt LOD + SVT tile tables). Uses separate metadata and payload object stores so
// LRU eviction inspects only tiny metadata records (< 2 KB) instead of deserializing
// tens of megabytes of cached TypedArrays. Bounded with strict version keying, fast read
// timeouts, version-change cleanup, quota recovery, and silent fallback in private browsing.

const DB_NAME = "watershed-valley-cache";
const STORE_DATA = "entries";
const STORE_META = "meta";
const DB_VERSION = 2;
export const CACHE_VERSION = "v9-painterly-1";
const MAX_ENTRIES = 16; // 2 seeds x (survey + ranges + tiles + scene) across WebGPU / WebGL2

interface CacheMeta {
  key: string;
  version: string;
  ts: number;
}

interface CacheEntry {
  key: string;
  version: string;
  payload: unknown;
}

let dbPromise: Promise<IDBDatabase | null> | undefined;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return false;
      settled = true;
      resolve(db);
      return true;
    };
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DATA)) {
          db.createObjectStore(STORE_DATA, { keyPath: "key" });
        } else if (event.oldVersion < 2) {
          // Clear v1 entries without corresponding metadata so eviction stays exact.
          req.transaction?.objectStore(STORE_DATA).clear();
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // If onblocked already settled this open attempt, close the late handle to avoid leaks.
        if (!finish(db)) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          if (dbPromise === p) dbPromise = undefined;
        };
        db.onclose = () => {
          if (dbPromise === p) dbPromise = undefined;
        };
      };
      req.onerror = () => {
        if (dbPromise === p) dbPromise = undefined;
        finish(null);
      };
      req.onblocked = () => {
        if (dbPromise === p) dbPromise = undefined;
        finish(null);
      };
    } catch {
      if (dbPromise === p) dbPromise = undefined;
      finish(null);
    }
  });
  dbPromise = p;
  return p;
}

const pendingTouches = new Set<string>();

/** Record a cache key read in a short-lived worker so the main thread flushes its LRU touch post-landing. */
export function recordCacheTouch(key: string): void {
  pendingTouches.add(key);
}

function flushTouchesOn(db: IDBDatabase): Promise<void> {
  if (!pendingTouches.size) return Promise.resolve();
  const keys = [...pendingTouches];
  pendingTouches.clear();
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => {
        e.preventDefault();
        e.stopPropagation();
        resolve();
      };
      tx.onabort = (e) => {
        e.stopPropagation();
        resolve();
      };
      const store = tx.objectStore(STORE_META);
      const ts = Date.now();
      for (const key of keys) {
        const req = store.put({ key, version: CACHE_VERSION, ts } satisfies CacheMeta);
        req.onerror = (e) => {
          e.preventDefault();
          e.stopPropagation();
        };
      }
    } catch {
      resolve();
    }
  });
}

/** Flush deferred LRU meta touches once cold-load IDB reads are done (post-landing idle). */
export async function flushCacheTouches(): Promise<void> {
  if (!pendingTouches.size || typeof indexedDB === "undefined") return;
  const db = await openDb();
  if (db) await flushTouchesOn(db);
}

export async function readCache<T>(key: string, timeoutMs = 150): Promise<T | null> {
  if (typeof indexedDB === "undefined") return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = (async () => {
      const db = await openDb();
      if (!db) return null;
      return await new Promise<T | null>((resolve) => {
        try {
          const tx = db.transaction(STORE_DATA, "readonly");
          tx.onerror = (e) => {
            e.stopPropagation();
            resolve(null);
          };
          tx.onabort = (e) => {
            e.stopPropagation();
            resolve(null);
          };
          const req = tx.objectStore(STORE_DATA).get(key);
          req.onsuccess = () => {
            const entry = req.result as CacheEntry | undefined;
            if (!entry || entry.version !== CACHE_VERSION) return resolve(null);
            // Defer readwrite LRU meta touch until post-landing idle so concurrent
            // cold-load IDB reads never serialize behind a write lock.
            pendingTouches.add(key);
            resolve(entry.payload as T);
          };
          req.onerror = (e) => {
            e.stopPropagation();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      });
    })();
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([read, timeout]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function putWithEviction(db: IDBDatabase, key: string, payload: unknown, clearAllFirst: boolean): Promise<"ok" | "quota" | "err"> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_DATA], "readwrite");
      const metaStore = tx.objectStore(STORE_META);
      const dataStore = tx.objectStore(STORE_DATA);
      const writeNow = () => {
        dataStore.put({ key, version: CACHE_VERSION, payload } satisfies CacheEntry);
        metaStore.put({ key, version: CACHE_VERSION, ts: Date.now() } satisfies CacheMeta);
      };
      if (clearAllFirst) {
        metaStore.clear();
        dataStore.clear();
        writeNow();
      } else {
        // Inspect only tiny metadata rows (no TypedArray payloads deserialized).
        const allReq = metaStore.getAll();
        allReq.onsuccess = () => {
          const entries = (allReq.result as CacheMeta[] | undefined) ?? [];
          for (const e of entries) {
            if (e.version !== CACHE_VERSION) {
              metaStore.delete(e.key);
              dataStore.delete(e.key);
            }
          }
          const others = entries
            .filter((e) => e.version === CACHE_VERSION && e.key !== key)
            .sort((a, b) => b.ts - a.ts);
          // Evict LRU overflow BEFORE putting the new entry so storage headroom frees up first.
          for (let i = MAX_ENTRIES - 1; i < others.length; i++) {
            metaStore.delete(others[i].key);
            dataStore.delete(others[i].key);
          }
          writeNow();
        };
      }
      let reqErrorName: string | undefined;
      tx.oncomplete = () => resolve("ok");
      // Request-level QuotaExceededError bubbles to tx.onerror before tx.error is populated;
      // capture it here and let the unprevented error abort the transaction so tx.onabort resolves.
      tx.onerror = (e) => {
        reqErrorName = (e.target as IDBRequest | null)?.error?.name ?? tx.error?.name;
        e.stopPropagation();
      };
      tx.onabort = (e) => {
        e.stopPropagation();
        const name = tx.error?.name ?? reqErrorName;
        resolve(name === "QuotaExceededError" ? "quota" : "err");
      };
    } catch (error) {
      resolve(error instanceof DOMException && error.name === "QuotaExceededError" ? "quota" : "err");
    }
  });
}

export async function writeCache(key: string, payload: unknown): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    if (!db) return;
    const status = await putWithEviction(db, key, payload, false);
    if (status === "quota") {
      // Recover from tight quota by clearing stale/old valleys and retrying once.
      await putWithEviction(db, key, payload, true);
    }
  } catch {
    /* Private browsing / quota denied — degrade silently. */
  }
}
