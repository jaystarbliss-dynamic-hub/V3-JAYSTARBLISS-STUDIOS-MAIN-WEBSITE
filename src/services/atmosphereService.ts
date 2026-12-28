import { doc, setDoc, type Unsubscribe } from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../lib/firebase';
import {
  fetchCachedPublicSetting,
  invalidatePublicSettingsCache,
} from '../lib/publicSettingsClient';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
} from '../../api/_lib/atmosphere';

const LOCAL_CACHE_KEY = 'jdi_atmosphere_config_cache_v1';
const ATMOSPHERE_UPDATED_EVENT = 'jdi:atmosphere-config-updated';
const ATMOSPHERE_SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes per session

function readCachedAtmosphere(): AtmosphereConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return null;
    return sanitizeAtmosphereConfig(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeCachedAtmosphere(cfg: AtmosphereConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

function broadcastAtmosphereUpdate(cfg: AtmosphereConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(ATMOSPHERE_UPDATED_EVENT, { detail: cfg }));
  } catch {
    // Ignore in restricted environments
  }
}

export function getInitialAtmosphereConfig(): AtmosphereConfig {
  return readCachedAtmosphere() || DEFAULT_ATMOSPHERE_CONFIG;
}

export async function fetchAtmosphereConfig(forceRefresh = false): Promise<AtmosphereConfig> {
  try {
    if (forceRefresh) {
      invalidatePublicSettingsCache('atmosphere');
    }
    const raw = await fetchCachedPublicSetting('atmosphere', ATMOSPHERE_SESSION_TTL_MS);
    if (raw) {
      const cfg = sanitizeAtmosphereConfig(raw);
      writeCachedAtmosphere(cfg);
      return cfg;
    }
  } catch {
    // Failure-safe fallback: never break core site if settings read fails
  }
  return readCachedAtmosphere() || DEFAULT_ATMOSPHERE_CONFIG;
}

/**
 * Quota-safe atmosphere loader: performs a single deduplicated, 10-minute session-cached
 * Firestore read instead of keeping a permanent `onSnapshot` WebSocket listener open for
 * every anonymous visitor. Admin saves in the same browser propagate immediately via
 * a local browser event.
 */
export function subscribeAtmosphereConfig(
  onUpdate: (config: AtmosphereConfig) => void
): Unsubscribe {
  let active = true;

  void fetchAtmosphereConfig().then((cfg) => {
    if (active) {
      onUpdate(cfg);
    }
  });

  const handleLocalUpdate = (ev: Event) => {
    if (!active) return;
    const detail = (ev as CustomEvent<AtmosphereConfig>).detail;
    if (detail) {
      onUpdate(sanitizeAtmosphereConfig(detail));
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(ATMOSPHERE_UPDATED_EVENT, handleLocalUpdate);
  }

  return () => {
    active = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener(ATMOSPHERE_UPDATED_EVENT, handleLocalUpdate);
    }
  };
}

export async function saveAtmosphereConfigAdmin(
  nextConfig: AtmosphereConfig,
  reason = 'Admin updated Seasonal & Event Atmosphere settings'
): Promise<{ config: AtmosphereConfig; viaServer: boolean }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in as an administrator to save Atmosphere settings.');
  }

  const sanitized = sanitizeAtmosphereConfig(nextConfig, user.email || user.uid);
  const token = await user.getIdToken();

  try {
    const res = await fetch('/.netlify/functions/admin-atmosphere', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify({
        action: 'save_atmosphere_config',
        config: sanitized,
        reason,
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('application/json')) {
      const data = await res.json().catch(() => null);
      if (res.status === 401 || res.status === 403) {
        throw new Error(String(data?.error || 'Admin permission is required to save Atmosphere settings.'));
      }
      if (res.ok && data?.ok && data?.config) {
        const saved = sanitizeAtmosphereConfig(data.config);
        writeCachedAtmosphere(saved);
        invalidatePublicSettingsCache('atmosphere');
        broadcastAtmosphereUpdate(saved);
        return { config: saved, viaServer: true };
      }
    }
  } catch (err) {
    if (err instanceof Error && /permission|admin|unauthorized|forbidden/i.test(err.message)) {
      throw err;
    }
    // In local Vite preview without Netlify Functions runtime, fall back to admin-authenticated Firestore write
    // which is still strictly enforced by firestore.rules (`allow write: if isAnyAdmin()`).
  }

  const { updatedBy: _omitUpdatedBy, ...publicSanitized } = sanitized as unknown as Record<
    string,
    unknown
  >;
  await Promise.all([
    setDoc(doc(db, 'settings', 'atmosphere'), sanitized, { merge: false }),
    setDoc(doc(db, 'publicSettings', 'atmosphere'), publicSanitized, { merge: false }),
  ]);
  writeCachedAtmosphere(sanitized);
  invalidatePublicSettingsCache('atmosphere');
  broadcastAtmosphereUpdate(sanitized);
  return { config: sanitized, viaServer: false };
}
