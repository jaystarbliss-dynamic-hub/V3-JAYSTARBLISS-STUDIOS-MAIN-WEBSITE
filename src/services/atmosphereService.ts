import { doc, getDoc, onSnapshot, setDoc, type Unsubscribe } from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../lib/firebase';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
} from '../../api/_lib/atmosphere';

const LOCAL_CACHE_KEY = 'jdi_atmosphere_config_cache_v1';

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

export function getInitialAtmosphereConfig(): AtmosphereConfig {
  return readCachedAtmosphere() || DEFAULT_ATMOSPHERE_CONFIG;
}

export async function fetchAtmosphereConfig(): Promise<AtmosphereConfig> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'atmosphere'));
    if (snap.exists()) {
      const cfg = sanitizeAtmosphereConfig(snap.data());
      writeCachedAtmosphere(cfg);
      return cfg;
    }
  } catch {
    // Failure-safe fallback: never break core site if settings read fails
  }
  return readCachedAtmosphere() || DEFAULT_ATMOSPHERE_CONFIG;
}

export function subscribeAtmosphereConfig(
  onUpdate: (config: AtmosphereConfig) => void
): Unsubscribe {
  try {
    return onSnapshot(
      doc(db, 'settings', 'atmosphere'),
      (snap) => {
        if (snap.exists()) {
          const cfg = sanitizeAtmosphereConfig(snap.data());
          writeCachedAtmosphere(cfg);
          onUpdate(cfg);
        } else {
          onUpdate(DEFAULT_ATMOSPHERE_CONFIG);
        }
      },
      () => {
        // Silent failure-safe fallback
        onUpdate(readCachedAtmosphere() || DEFAULT_ATMOSPHERE_CONFIG);
      }
    );
  } catch {
    return () => {};
  }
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

  await setDoc(doc(db, 'settings', 'atmosphere'), sanitized, { merge: false });
  writeCachedAtmosphere(sanitized);
  return { config: sanitized, viaServer: false };
}
