import { auth, subscribeDatabaseChanges } from './firebase';
import { getActiveImpersonation } from '../utils/impersonation';

/**
 * User-isolated Stale-While-Revalidate (SWR) portal cache & page-state store.
 * Strictly namespaces every cache entry by:
 *   - Authenticated Firebase UID
 *   - Effective Target UID & Role (accounting for Audited Admin Support / Impersonation Sessions)
 *   - School ID & Student Doc ID (when applicable)
 *
 * Security & privacy discipline:
 *   - Authenticated portal records default to in-memory + sessionStorage (never persisted to
 *     long-lived localStorage unless explicitly opted in for non-sensitive public catalogs).
 *   - Cached data is UI state only — never authoritative for RBAC/payment/security decisions.
 *   - Automatically purges in-memory, in-flight, and session-scoped entries on logout or
 *     impersonation/session-scope/database changes so data can never leak across users or databases.
 */

const PORTAL_CACHE_PREFIX = 'jaystar_portal_swr_v2::';
const PAGE_STATE_PREFIX = 'jaystar_portal_page_state_v1::';

export const PORTAL_CACHE_TTL = {
  PUBLIC_CATALOG_MS: 30 * 60 * 1000,
  PROFILE_MS: 15 * 60 * 1000,
  DASHBOARD_FRESH_MS: 5 * 60 * 1000,
  DASHBOARD_STALE_MS: 30 * 60 * 1000,
  OPERATIONAL_FRESH_MS: 3 * 60 * 1000,
  BILLING_FRESH_MS: 2 * 60 * 1000,
} as const;

interface StoredCacheEntry<T = any> {
  timestamp: number;
  data: T;
  tags?: string[];
}

const inMemoryPortalCache = new Map<string, StoredCacheEntry>();
const inFlightRequests = new Map<string, Promise<any>>();
const inMemoryPageState = new Map<string, any>();

function removePrefixedKeys(storage: Storage | undefined, prefixes: string[]): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && prefixes.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => storage.removeItem(k));
  } catch {
    // Ignore storage errors (private browsing / quota)
  }
}

const purgeAllPortalMemoryAndSessionCaches = () => {
  inMemoryPortalCache.clear();
  inFlightRequests.clear();
  inMemoryPageState.clear();
  if (typeof window !== 'undefined') {
    removePrefixedKeys(window.sessionStorage, [PORTAL_CACHE_PREFIX, PAGE_STATE_PREFIX]);
  }
};

subscribeDatabaseChanges(purgeAllPortalMemoryAndSessionCaches);

if (typeof window !== 'undefined') {
  window.addEventListener('jaystar:session-scope-changed', purgeAllPortalMemoryAndSessionCaches);
}

export function buildActiveSessionScopeKey(roleHint?: string): string {
  const currentUser = auth?.currentUser;
  const hasSessionStorage = typeof sessionStorage !== 'undefined';
  const hasLocalStorage = typeof localStorage !== 'undefined';
  const authUid =
    currentUser?.uid || (hasSessionStorage ? sessionStorage.getItem('userId') : null) || 'anon';
  const imp = getActiveImpersonation();

  if (imp && imp.isMasquerading) {
    const target = imp.targetUser || ({} as any);
    const targetUid = String(target.uid || target.id || 'target');
    const targetRole = String(roleHint || imp.targetRole || 'student').toLowerCase();
    const targetSchool = String(target.schoolId || '');
    const targetDocId = String(target.studentDocId || target.id || '');
    return `masq_${authUid}_${targetRole}_${targetUid}_${targetSchool}_${targetDocId}`;
  }

  const effectiveRole = String(
    roleHint ||
      (hasSessionStorage ? sessionStorage.getItem('userRole') : null) ||
      (hasLocalStorage ? localStorage.getItem('jaystar_cached_user_role') : null) ||
      'user'
  ).toLowerCase();
  const schoolId = (hasSessionStorage ? sessionStorage.getItem('schoolId') : null) || '';
  const studentDocId =
    (hasSessionStorage ? sessionStorage.getItem('studentDocId') : null) ||
    (hasLocalStorage ? localStorage.getItem('jaystar_cached_student_doc_id') : null) ||
    '';

  return `self_${authUid}_${effectiveRole}_${schoolId}_${studentDocId}`;
}

export interface PortalCacheHit<T> {
  data: T;
  timestamp: number;
  isFresh: boolean;
  ageMs: number;
}

export interface GetPortalCacheOptions {
  allowStale?: boolean;
  staleMaxAgeMs?: number;
}

export interface SetPortalCacheOptions {
  roleHint?: string;
  /** Legacy flag; authenticated portal entries already default to session-only storage. */
  sessionOnly?: boolean;
  /**
   * Storage tier:
   * - 'memory': RAM only (fastest, zero storage overhead, highest sensitivity)
   * - 'session': RAM + sessionStorage (default for authenticated portal state; cleared on tab close/logout)
   * - 'local': RAM + sessionStorage + localStorage (use ONLY for non-sensitive public catalogs)
   */
  storage?: 'memory' | 'session' | 'local';
  tags?: string[];
}

export function getPortalCache<T>(
  namespace: string,
  roleHint?: string,
  maxAgeMs: number = PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS,
  options?: GetPortalCacheOptions
): PortalCacheHit<T> | null {
  try {
    const scopeKey = buildActiveSessionScopeKey(roleHint);
    const fullKey = `${PORTAL_CACHE_PREFIX}${scopeKey}::${namespace}`;
    const allowStale = Boolean(options?.allowStale);
    const staleLimitMs = Math.max(
      maxAgeMs,
      options?.staleMaxAgeMs ?? PORTAL_CACHE_TTL.DASHBOARD_STALE_MS
    );
    const now = Date.now();

    const evaluateEntry = (entry: StoredCacheEntry | undefined | null): PortalCacheHit<T> | null => {
      if (!entry || typeof entry !== 'object' || typeof entry.timestamp !== 'number') {
        return null;
      }
      const ageMs = Math.max(0, now - entry.timestamp);
      if (ageMs <= maxAgeMs) {
        return {
          data: entry.data as T,
          timestamp: entry.timestamp,
          isFresh: true,
          ageMs,
        };
      }
      if (allowStale && ageMs <= staleLimitMs) {
        return {
          data: entry.data as T,
          timestamp: entry.timestamp,
          isFresh: false,
          ageMs,
        };
      }
      return null;
    };

    const memHit = evaluateEntry(inMemoryPortalCache.get(fullKey));
    if (memHit) return memHit;

    if (typeof window === 'undefined') return null;

    const raw =
      window.sessionStorage?.getItem(fullKey) ||
      window.localStorage?.getItem(fullKey);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as StoredCacheEntry;
    const storageHit = evaluateEntry(parsed);
    if (!storageHit) return null;

    inMemoryPortalCache.set(fullKey, parsed);
    return storageHit;
  } catch {
    return null;
  }
}

export function setPortalCache<T>(
  namespace: string,
  data: T,
  options?: SetPortalCacheOptions
): void {
  try {
    const scopeKey = buildActiveSessionScopeKey(options?.roleHint);
    const fullKey = `${PORTAL_CACHE_PREFIX}${scopeKey}::${namespace}`;
    const entry: StoredCacheEntry<T> = {
      timestamp: Date.now(),
      data,
      ...(options?.tags && options.tags.length > 0 ? { tags: options.tags } : {}),
    };

    inMemoryPortalCache.set(fullKey, entry);

    const storageTier =
      options?.storage ?? (options?.sessionOnly ? 'session' : 'session');
    if (storageTier === 'memory' || typeof window === 'undefined') return;

    const serialized = JSON.stringify(entry);
    try {
      window.sessionStorage?.setItem(fullKey, serialized);
    } catch {
      // Ignore storage quota warnings
    }

    if (storageTier === 'local' && !options?.sessionOnly) {
      try {
        window.localStorage?.setItem(fullKey, serialized);
      } catch {
        // Ignore storage quota warnings
      }
    }
  } catch {
    // Ignore serialization warnings
  }
}

/**
 * Deduplicates simultaneous identical async fetches within the active user session scope.
 * If a request for the same (scopeKey, namespace) is already in flight, callers share its Promise.
 */
export function deduplicatePendingRequest<T>(
  namespace: string,
  fetcher: () => Promise<T>,
  roleHint?: string
): Promise<T> {
  const scopeKey = buildActiveSessionScopeKey(roleHint);
  const fullKey = `${scopeKey}::${namespace}`;
  const existing = inFlightRequests.get(fullKey);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = Promise.resolve()
    .then(fetcher)
    .finally(() => {
      if (inFlightRequests.get(fullKey) === promise) {
        inFlightRequests.delete(fullKey);
      }
    });

  inFlightRequests.set(fullKey, promise);
  return promise;
}

/**
 * Removes a single cached namespace for the active user session scope.
 */
export function invalidatePortalCache(namespace: string, roleHint?: string): void {
  const scopeKey = buildActiveSessionScopeKey(roleHint);
  const fullKey = `${PORTAL_CACHE_PREFIX}${scopeKey}::${namespace}`;
  inMemoryPortalCache.delete(fullKey);
  inFlightRequests.delete(`${scopeKey}::${namespace}`);

  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(fullKey);
    window.localStorage?.removeItem(fullKey);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Invalidates all cached entries tagged with `tag` across in-memory & web storage.
 */
export function invalidatePortalCacheByTag(tag: string): void {
  if (!tag) return;
  const keysToDelete: string[] = [];

  inMemoryPortalCache.forEach((entry, key) => {
    if (Array.isArray(entry.tags) && entry.tags.includes(tag)) {
      keysToDelete.push(key);
    }
  });
  keysToDelete.forEach((key) => inMemoryPortalCache.delete(key));

  if (typeof window === 'undefined') return;
  for (const storage of [window.sessionStorage, window.localStorage]) {
    if (!storage) continue;
    try {
      const storageKeys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(PORTAL_CACHE_PREFIX)) continue;
        if (keysToDelete.includes(k)) {
          storageKeys.push(k);
          continue;
        }
        try {
          const parsed = JSON.parse(storage.getItem(k) || 'null') as StoredCacheEntry | null;
          if (parsed && Array.isArray(parsed.tags) && parsed.tags.includes(tag)) {
            storageKeys.push(k);
          }
        } catch {
          // ignore malformed entry
        }
      }
      storageKeys.forEach((k) => storage.removeItem(k));
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Optimistically updates a cached namespace in place without requiring an immediate refetch.
 */
export function updatePortalCache<T>(
  namespace: string,
  updater: (previous: T | null) => T,
  options?: SetPortalCacheOptions
): T {
  const existing = getPortalCache<T>(
    namespace,
    options?.roleHint,
    PORTAL_CACHE_TTL.DASHBOARD_STALE_MS,
    { allowStale: true }
  );
  const next = updater(existing ? existing.data : null);
  setPortalCache(namespace, next, options);
  return next;
}

// ============================================================================
// Persistent Portal Page-State Store (Tabs, Filters, Selection, Scroll)
// ============================================================================

export function getPortalPageState<T>(
  routeKey: string,
  roleHint?: string
): T | null {
  try {
    const scopeKey = buildActiveSessionScopeKey(roleHint);
    const fullKey = `${PAGE_STATE_PREFIX}${scopeKey}::${routeKey}`;
    if (inMemoryPageState.has(fullKey)) {
      return inMemoryPageState.get(fullKey) as T;
    }
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage?.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    inMemoryPageState.set(fullKey, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function setPortalPageState<T>(
  routeKey: string,
  state: T,
  roleHint?: string
): void {
  try {
    const scopeKey = buildActiveSessionScopeKey(roleHint);
    const fullKey = `${PAGE_STATE_PREFIX}${scopeKey}::${routeKey}`;
    inMemoryPageState.set(fullKey, state);
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage?.setItem(fullKey, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  } catch {
    // Ignore serialization errors
  }
}

export function clearPortalPageState(routeKey?: string, roleHint?: string): void {
  if (!routeKey) {
    inMemoryPageState.clear();
    if (typeof window !== 'undefined') {
      removePrefixedKeys(window.sessionStorage, [PAGE_STATE_PREFIX]);
    }
    return;
  }
  const scopeKey = buildActiveSessionScopeKey(roleHint);
  const fullKey = `${PAGE_STATE_PREFIX}${scopeKey}::${routeKey}`;
  inMemoryPageState.delete(fullKey);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.removeItem(fullKey);
    } catch {
      // ignore
    }
  }
}

export function clearAllPortalCaches(): void {
  inMemoryPortalCache.clear();
  inFlightRequests.clear();
  inMemoryPageState.clear();
  if (typeof window === 'undefined') return;

  const prefixes = [
    PORTAL_CACHE_PREFIX,
    PAGE_STATE_PREFIX,
    'jaystar_entitlement_v2_',
    'jaystar_auth_guard_v2_',
    'jdi_notifications_cache_',
    'jaystar_notif_cache_v1_',
    'jdi_deadline_summary_chk_',
    'jaystar_audit_session_',
  ];
  removePrefixedKeys(window.sessionStorage, prefixes);
  removePrefixedKeys(window.localStorage, prefixes);
}

export const clearUserPortalCache = clearAllPortalCaches;
