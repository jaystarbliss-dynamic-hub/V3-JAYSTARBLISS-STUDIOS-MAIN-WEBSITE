import { getActiveDatabaseId, READ_CACHE_PREFIX, subscribeDatabaseChanges } from './firebase.ts';

interface CacheEntry<T> {
  ts: number;
  data: T;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();

subscribeDatabaseChanges(() => {
  memoryCache.clear();
  inFlightRequests.clear();
});

function buildScopedKey(key: string, dbId?: string): string {
  const active = dbId || getActiveDatabaseId();
  return `${READ_CACHE_PREFIX}${active}::${key}`;
}

export async function cachedRead<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: {
    dbId?: string;
    persistSession?: boolean;
    forceRefresh?: boolean;
    shouldCache?: (value: T) => boolean;
  }
): Promise<T> {
  const scopedKey = buildScopedKey(key, options?.dbId);
  const now = Date.now();
  const forceRefresh = options?.forceRefresh === true;
  const persistSession = options?.persistSession !== false;

  if (!forceRefresh) {
    const mem = memoryCache.get(scopedKey);
    if (mem && now - mem.ts < ttlMs) {
      return mem.data as T;
    }

    if (persistSession) {
      try {
        const win = (globalThis as any).window;
        if (win?.sessionStorage) {
          const raw = win.sessionStorage.getItem(scopedKey);
          if (raw) {
            const parsed = JSON.parse(raw) as CacheEntry<T>;
            if (parsed && typeof parsed.ts === 'number' && now - parsed.ts < ttlMs) {
              memoryCache.set(scopedKey, parsed);
              return parsed.data;
            }
          }
        }
      } catch {
        // Ignore sessionStorage parsing/quota errors
      }
    }

    const pending = inFlightRequests.get(scopedKey);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const promise = (async () => {
    try {
      const data = await fetcher();
      const shouldStore = options?.shouldCache ? options.shouldCache(data) : true;
      if (shouldStore) {
        const entry: CacheEntry<T> = { ts: Date.now(), data };
        memoryCache.set(scopedKey, entry);
        if (persistSession) {
          try {
            const win = (globalThis as any).window;
            if (win?.sessionStorage) {
              win.sessionStorage.setItem(scopedKey, JSON.stringify(entry));
            }
          } catch {
            // Ignore storage quota errors
          }
        }
      }
      return data;
    } finally {
      inFlightRequests.delete(scopedKey);
    }
  })();

  inFlightRequests.set(scopedKey, promise);
  return promise;
}

export function invalidateReadCache(keyPrefix?: string, dbId?: string): void {
  const scopedPrefix = keyPrefix ? buildScopedKey(keyPrefix, dbId) : READ_CACHE_PREFIX;
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(scopedPrefix)) {
      memoryCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightRequests.keys())) {
    if (key.startsWith(scopedPrefix)) {
      inFlightRequests.delete(key);
    }
  }
  try {
    const win = (globalThis as any).window;
    if (win?.sessionStorage) {
      const toRemove: string[] = [];
      for (let i = 0; i < win.sessionStorage.length; i++) {
        const k = win.sessionStorage.key(i);
        if (k && k.startsWith(scopedPrefix)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => win.sessionStorage.removeItem(k));
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearAllReadCaches(): void {
  memoryCache.clear();
  inFlightRequests.clear();
  invalidateReadCache();
}
