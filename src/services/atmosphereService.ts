import { addDoc, collection, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../lib/firebase';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
  type ScheduleOverlapWarning,
} from '../../api/_lib/atmosphere';

const ATMOSPHERE_CACHE_KEY = 'jdi_atmosphere_config_v1';
const USER_REDUCED_MOTION_KEY = 'jdi_atmosphere_user_reduced_motion';

export function readCachedAtmosphereConfig(): AtmosphereConfig {
  try {
    const raw = localStorage.getItem(ATMOSPHERE_CACHE_KEY);
    if (!raw) return { ...DEFAULT_ATMOSPHERE_CONFIG };
    return sanitizeAtmosphereConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ATMOSPHERE_CONFIG };
  }
}

function writeCachedAtmosphereConfig(config: AtmosphereConfig): void {
  try {
    localStorage.setItem(ATMOSPHERE_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function getUserAtmosphereReducedMotion(): boolean {
  try {
    return localStorage.getItem(USER_REDUCED_MOTION_KEY) === '1';
  } catch {
    return false;
  }
}

export function setUserAtmosphereReducedMotion(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(USER_REDUCED_MOTION_KEY, '1');
    else localStorage.removeItem(USER_REDUCED_MOTION_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Fetches the public appearance configuration safely; falls back silently to normal site appearance on any failure.
 */
export async function fetchAtmosphereConfig(): Promise<AtmosphereConfig> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'atmosphere'));
    if (snap.exists()) {
      const cfg = sanitizeAtmosphereConfig(snap.data());
      writeCachedAtmosphereConfig(cfg);
      return cfg;
    }
    return { ...DEFAULT_ATMOSPHERE_CONFIG };
  } catch (err) {
    console.warn('Atmosphere settings unavailable; continuing with standard site appearance.', err);
    return readCachedAtmosphereConfig();
  }
}

/**
 * Subscribes cleanly to live updates on `settings/atmosphere` so admin changes propagate without redeployment.
 * Fails gracefully without throwing or blocking website rendering.
 */
export function subscribeAtmosphereConfig(
  onUpdate: (config: AtmosphereConfig) => void
): () => void {
  try {
    return onSnapshot(
      doc(db, 'settings', 'atmosphere'),
      (snap) => {
        const cfg = snap.exists()
          ? sanitizeAtmosphereConfig(snap.data())
          : { ...DEFAULT_ATMOSPHERE_CONFIG };
        writeCachedAtmosphereConfig(cfg);
        onUpdate(cfg);
      },
      (err) => {
        console.warn('Atmosphere live listener notice:', err);
      }
    );
  } catch {
    return () => {};
  }
}

export interface SaveAtmosphereResponse {
  config: AtmosphereConfig;
  overlaps: ScheduleOverlapWarning[];
}

/**
 * Persists Seasonal & Event Atmosphere settings via the trusted admin backend endpoint,
 * with a Firestore-rules-enforced admin fallback for local Vite dev without Netlify CLI.
 */
export async function saveAdminAtmosphereConfig(
  action: 'save_config' | 'emergency_disable' | 'restore_normal',
  config?: AtmosphereConfig
): Promise<SaveAtmosphereResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Administrator authentication is required.');
  }

  const idToken = await user.getIdToken();

  try {
    const res = await fetch('/.netlify/functions/admin-atmosphere', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify({ action, config }),
    });

    const ct = res.headers.get('content-type') || '';
    if (ct.toLowerCase().includes('application/json')) {
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(String(data?.error || `Failed to save settings (${res.status}).`));
      }
      const saved = sanitizeAtmosphereConfig(data.config);
      writeCachedAtmosphereConfig(saved);
      return {
        config: saved,
        overlaps: Array.isArray(data.overlaps) ? data.overlaps : [],
      };
    }
  } catch (err) {
    // Only fall back when the Netlify function endpoint is unavailable in local dev (404 / non-JSON / network)
    if (err instanceof Error && !/404|Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err;
    }
  }

  // Local dev fallback: Firestore rules still strictly enforce `allow write: if isAnyAdmin()` on settings/atmosphere
  const existing = await fetchAtmosphereConfig();
  let next: AtmosphereConfig;
  if (action === 'emergency_disable') {
    next = {
      ...existing,
      atmosphereEnabled: false,
      configurationVersion: existing.configurationVersion + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: user.uid,
      updatedByEmail: user.email || '',
    };
  } else if (action === 'restore_normal') {
    next = {
      ...DEFAULT_ATMOSPHERE_CONFIG,
      pageCoverage: existing.pageCoverage,
      configurationVersion: existing.configurationVersion + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: user.uid,
      updatedByEmail: user.email || '',
    };
  } else {
    const sanitized = sanitizeAtmosphereConfig(config);
    next = {
      ...sanitized,
      configurationVersion: Math.max(existing.configurationVersion + 1, sanitized.configurationVersion),
      updatedAt: new Date().toISOString(),
      updatedBy: user.uid,
      updatedByEmail: user.email || '',
    };
  }

  await setDoc(doc(db, 'settings', 'atmosphere'), next, { merge: false });
  await addDoc(collection(db, 'activityLogs'), {
    type: 'atmosphere_settings',
    action: `atmosphere_${action}`,
    message: `Updated atmosphere: enabled=${next.atmosphereEnabled}, season=${next.activeSeason}, event=${next.activeEvent}`,
    actorId: user.uid,
    userId: user.uid,
    userEmail: user.email || '',
    route: '/admin/settings',
    timestamp: new Date(),
    source: 'admin_atmosphere_settings',
  }).catch(() => null);

  writeCachedAtmosphereConfig(next);
  return { config: next, overlaps: [] };
}
