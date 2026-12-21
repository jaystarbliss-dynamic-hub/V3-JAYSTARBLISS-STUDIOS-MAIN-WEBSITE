import { initializeApp, getApps, getApp } from "firebase/app";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  setLogLevel,
} from "firebase/firestore";
import {
  getAuth,
  initializeAuth,
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
} from "firebase/auth";
import { getStorage } from "firebase/storage";

// Silence internal @firebase/firestore transport/offline timeout console.error logs
// while Firestore transparently operates from persistent local cache and long-polling fallback.
try {
  setLogLevel("silent");
} catch {
  // ignore if unsupported in test environment
}

const envDbId = typeof import.meta !== "undefined" ? (import.meta as any).env?.VITE_FIREBASE_DATABASE_ID : "";
const envPrimaryDbId =
  typeof import.meta !== "undefined" ? (import.meta as any).env?.VITE_FIREBASE_PRIMARY_DATABASE_ID : "";

export const DEFAULT_DATABASE_ID = "(default)";
export const LEGACY_NAMED_DATABASE_ID = "ai-studio-jaystarblissdyna-085e16ac-52ee-43ae-9c0c-52f6db7f8f7c";
export const CONFIGURED_DATABASE_IDS = [DEFAULT_DATABASE_ID, LEGACY_NAMED_DATABASE_ID] as const;
export const ACTIVE_DB_STORAGE_KEY = "jaystar_active_database_id";
export const READ_CACHE_PREFIX = "jaystar_fs_cache_";
export const DATABASE_CHANGED_EVENT = "jaystar:database-changed";

export function isValidDatabaseId(raw?: string | null): boolean {
  const cleaned = String(raw || "").trim();
  return cleaned === DEFAULT_DATABASE_ID || cleaned === LEGACY_NAMED_DATABASE_ID;
}

export function normalizeClientDatabaseId(raw?: string | null): string {
  const cleaned = String(raw || "").trim();
  if (cleaned === LEGACY_NAMED_DATABASE_ID) return LEGACY_NAMED_DATABASE_ID;
  return DEFAULT_DATABASE_ID;
}

/**
 * Authoritative primary database for writes. Fixed by platform configuration
 * and NEVER altered by switching the active browser session database.
 */
export const AUTHORITATIVE_PRIMARY_DATABASE_ID: string = isValidDatabaseId(envPrimaryDbId)
  ? String(envPrimaryDbId).trim()
  : DEFAULT_DATABASE_ID;

export const SECONDARY_REPLICA_DATABASE_ID: string =
  AUTHORITATIVE_PRIMARY_DATABASE_ID === DEFAULT_DATABASE_ID
    ? LEGACY_NAMED_DATABASE_ID
    : DEFAULT_DATABASE_ID;

export function getAuthoritativePrimaryDatabaseId(): string {
  return AUTHORITATIVE_PRIMARY_DATABASE_ID;
}

export function getSecondaryReplicaDatabaseId(): string {
  return SECONDARY_REPLICA_DATABASE_ID;
}

function resolveInitialDatabaseId(): string {
  try {
    const win = (globalThis as any).window;
    if (win && win.localStorage) {
      const saved = win.localStorage.getItem(ACTIVE_DB_STORAGE_KEY)?.trim();
      if (isValidDatabaseId(saved)) {
        return saved as string;
      }
    }
  } catch {
    // ignore storage access errors
  }
  if (isValidDatabaseId(envDbId)) {
    return String(envDbId).trim();
  }
  return AUTHORITATIVE_PRIMARY_DATABASE_ID;
}

let activeDatabaseId = resolveInitialDatabaseId();
export const ACTIVE_DATABASE_ID = activeDatabaseId;
export const STANDBY_DATABASE_ID =
  ACTIVE_DATABASE_ID === DEFAULT_DATABASE_ID ? LEGACY_NAMED_DATABASE_ID : DEFAULT_DATABASE_ID;

const databaseChangeListeners = new Set<(nextDbId: string) => void>();

export function subscribeDatabaseChanges(listener: (nextDbId: string) => void): () => void {
  databaseChangeListeners.add(listener);
  return () => {
    databaseChangeListeners.delete(listener);
  };
}

export function getActiveDatabaseId(): string {
  return activeDatabaseId;
}

export function getStandbyDatabaseId(): string {
  return activeDatabaseId === DEFAULT_DATABASE_ID
    ? LEGACY_NAMED_DATABASE_ID
    : DEFAULT_DATABASE_ID;
}

export function isUsingFailoverStandbyDatabase(): boolean {
  return activeDatabaseId !== AUTHORITATIVE_PRIMARY_DATABASE_ID;
}

export function getDatabaseHeaders(): Record<string, string> {
  return { "X-Firebase-Database-Id": getActiveDatabaseId() };
}

export function withDatabaseHeaders(
  headers?:
    | Record<string, string>
    | Array<[string, string]>
    | { forEach: (cb: (value: string, key: string) => void) => void }
): Record<string, string> {
  const out: Record<string, string> = {};
  if (headers) {
    if (typeof (headers as { forEach?: unknown }).forEach === "function" && !Array.isArray(headers)) {
      (headers as { forEach: (cb: (value: string, key: string) => void) => void }).forEach((v, k) => {
        out[k] = v;
      });
    } else if (Array.isArray(headers)) {
      headers.forEach(([k, v]) => {
        out[k] = v;
      });
    } else {
      Object.assign(out, headers);
    }
  }
  out["X-Firebase-Database-Id"] = getActiveDatabaseId();
  return out;
}

export function clearDatabaseSessionCaches(): void {
  const win = (globalThis as any).window;
  try {
    if (win && win.sessionStorage) {
      win.sessionStorage.removeItem("jaystar_banner_cache_v1");
      win.sessionStorage.removeItem("jaystar_marquee_banner_v1");
      const toRemove: string[] = [];
      for (let i = 0; i < win.sessionStorage.length; i++) {
        const key = win.sessionStorage.key(i);
        if (key && key.startsWith(READ_CACHE_PREFIX)) {
          toRemove.push(key);
        }
      }
      toRemove.forEach((key) => win.sessionStorage.removeItem(key));
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Switches the active client session database without changing authoritative primary
 * ownership and without triggering any bulk/mass database sync.
 */
export function setActiveDatabaseId(nextDbId: string, reload = true): void {
  const normalized = normalizeClientDatabaseId(nextDbId);
  activeDatabaseId = normalized;
  const win = (globalThis as any).window;
  try {
    if (win && win.localStorage) {
      win.localStorage.setItem(ACTIVE_DB_STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage errors
  }
  clearDatabaseSessionCaches();
  for (const listener of databaseChangeListeners) {
    try {
      listener(normalized);
    } catch {
      // ignore listener errors
    }
  }
  try {
    if (win && typeof win.dispatchEvent === "function" && typeof CustomEvent === "function") {
      win.dispatchEvent(new CustomEvent(DATABASE_CHANGED_EVENT, { detail: { databaseId: normalized } }));
    }
  } catch {
    // ignore in non-DOM test environments
  }
  if (reload && win && win.location && typeof win.location.reload === "function") {
    win.location.reload();
  }
}

// Note: Do not overwrite window.fetch, as window.fetch is a getter-only property in the preview runtime.

export const DEFAULT_FIREBASE_AUTH_DOMAIN = "jaystarbliss-studios.firebaseapp.com";

export function resolveFirebaseAuthDomain(rawAuthDomain?: string | null): string {
  const cleaned = String(rawAuthDomain || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "");
  return cleaned || DEFAULT_FIREBASE_AUTH_DOMAIN;
}

const envAuthDomain =
  typeof import.meta !== "undefined"
    ? (import.meta as any).env?.VITE_FIREBASE_AUTH_DOMAIN
    : "";

const firebaseConfig = {
  apiKey: "AIzaSyD_lq2Z4qBrZZkzYmEMPPMtCKQmfSx2rkY",
  authDomain: resolveFirebaseAuthDomain(envAuthDomain),
  projectId: "jaystarbliss-studios",
  storageBucket: "jaystarbliss-studios.firebasestorage.app",
  messagingSenderId: "885364100276",
  appId: "1:885364100276:web:1159c4cbd9159aaa0e1be1",
  firestoreDatabaseId: ACTIVE_DATABASE_ID,
};

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

function createFirestoreInstance(
  databaseId: string,
  preferMemoryCache = false
): ReturnType<typeof getFirestore> {
  const targetId = databaseId === DEFAULT_DATABASE_ID ? undefined : databaseId;
  if (!preferMemoryCache) {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        },
        targetId
      );
    } catch {
      // Fall through to memory cache
    }
  }
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      targetId
    );
  } catch {
    return targetId ? getFirestore(app, targetId) : getFirestore(app);
  }
}

// Initialize active session Firestore handle with persistent IndexedDB cache
const firestoreInstances = new Map<string, ReturnType<typeof getFirestore>>();
const db: ReturnType<typeof getFirestore> = createFirestoreInstance(ACTIVE_DATABASE_ID, false);
firestoreInstances.set(ACTIVE_DATABASE_ID, db);

// Keep defaultDb aliased to the active database so existing imports target the selected database
const defaultDb = db;

export function getFirestoreById(databaseId: string): ReturnType<typeof getFirestore> {
  const cleaned = String(databaseId || "").trim();
  if (!isValidDatabaseId(cleaned)) {
    throw new Error(`Unsupported Firebase database ID: "${cleaned}".`);
  }
  const existing = firestoreInstances.get(cleaned);
  if (existing) return existing;
  // Secondary/standby handle uses memoryLocalCache so IndexedDB persistent stores never collide
  const created = createFirestoreInstance(cleaned, true);
  firestoreInstances.set(cleaned, created);
  return created;
}

export function getAuthoritativePrimaryFirestore(): ReturnType<typeof getFirestore> {
  return getFirestoreById(AUTHORITATIVE_PRIMARY_DATABASE_ID);
}

export function getStandbyFirestore(): ReturnType<typeof getFirestore> {
  return getFirestoreById(getStandbyDatabaseId());
}

// Keep normal multi-read helpers scoped to the single active database to preserve daily quota
export const getClientDatabases = () => [db];

export const getAllClientDatabases = () => [db];

// Initialize Auth with multi-tier persistence (localStorage -> indexedDB -> sessionStorage -> memory)
let auth: ReturnType<typeof getAuth>;
try {
  const win = (globalThis as any).window;
  auth = initializeAuth(app, {
    persistence: [
      browserLocalPersistence,
      indexedDBLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence,
    ],
    ...(win ? { popupRedirectResolver: browserPopupRedirectResolver } : {}),
  });
} catch {
  auth = getAuth(app);
}

const storage = getStorage(app);

export { app, db, defaultDb, auth, storage, firebaseConfig, browserPopupRedirectResolver };
