import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  resolveCurrentAdventureLevel,
} from '../../api/_lib/coding-lab-game/curriculum';
import {
  clampNormalizedPosition,
  DEFAULT_SKYBIRD_POSITION,
  resolveSkybirdPromptState,
  type NormalizedLauncherPosition,
  type SkybirdPromptResolution,
} from './skybirdLauncherCore';

const POSITION_STORAGE_KEY_PREFIX = 'jdi_skybird_pos_v1_';
const ACTIVE_SESSION_KEY_PREFIX = 'jdi_coding_lab_active_session_';
const SESSION_DISMISSED_KEY = 'jdi_skybird_dismissed_session_v1';
const SESSION_AUTO_EXPANDED_KEY = 'jdi_skybird_auto_expanded_session_v1';

export interface ActiveCodingLabSessionRecord {
  levelId: string;
  levelTitle: string;
  worldNumber: number;
  levelNumber: number;
  globalLevelNumber: number;
  updatedAt: string;
}

const SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export function writeActiveCodingLabSession(uid: string, record: ActiveCodingLabSessionRecord): void {
  if (typeof window === 'undefined' || !uid || !record?.levelId) return;
  try {
    window.localStorage.setItem(`${ACTIVE_SESSION_KEY_PREFIX}${uid}`, JSON.stringify(record));
  } catch {
    // Ignore quota errors
  }
}

export function readActiveCodingLabSession(uid: string): ActiveCodingLabSessionRecord | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_SESSION_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveCodingLabSessionRecord>;
    if (!parsed || typeof parsed.levelId !== 'string' || !parsed.levelId) return null;
    if (parsed.updatedAt) {
      const age = Date.now() - Date.parse(parsed.updatedAt);
      if (Number.isFinite(age) && age > SESSION_MAX_AGE_MS) {
        return null;
      }
    }
    return {
      levelId: parsed.levelId,
      levelTitle: String(parsed.levelTitle || ''),
      worldNumber: Number(parsed.worldNumber || 1),
      levelNumber: Number(parsed.levelNumber || 1),
      globalLevelNumber: Number(parsed.globalLevelNumber || 1),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function clearActiveCodingLabSession(uid: string, onlyIfLevelId?: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    if (onlyIfLevelId) {
      const current = readActiveCodingLabSession(uid);
      if (current && current.levelId !== onlyIfLevelId) return;
    }
    window.localStorage.removeItem(`${ACTIVE_SESSION_KEY_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function isSkybirdSessionDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(SESSION_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissSkybirdForSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SESSION_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

export function hasSkybirdAutoExpandedInSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(SESSION_AUTO_EXPANDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSkybirdAutoExpandedInSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SESSION_AUTO_EXPANDED_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

function getLocalPositionKey(uid?: string | null): string {
  return `${POSITION_STORAGE_KEY_PREFIX}${uid ? uid : 'guest'}`;
}

export function loadLocalSkybirdPosition(uid?: string | null): NormalizedLauncherPosition {
  if (typeof window === 'undefined') return DEFAULT_SKYBIRD_POSITION;
  try {
    const raw =
      window.localStorage.getItem(getLocalPositionKey(uid)) ||
      window.localStorage.getItem(getLocalPositionKey(null));
    if (!raw) return DEFAULT_SKYBIRD_POSITION;
    return clampNormalizedPosition(JSON.parse(raw));
  } catch {
    return DEFAULT_SKYBIRD_POSITION;
  }
}

export async function loadSkybirdPositionPreference(uid?: string | null): Promise<NormalizedLauncherPosition> {
  const localPos = loadLocalSkybirdPosition(uid);
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    return localPos;
  }
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const data = userSnap.data() as Record<string, any>;
      if (data?.skybirdLauncherPosition && typeof data.skybirdLauncherPosition === 'object') {
        const remote = clampNormalizedPosition(data.skybirdLauncherPosition);
        try {
          window.localStorage.setItem(getLocalPositionKey(uid), JSON.stringify(remote));
        } catch {
          // Ignore storage quota errors
        }
        return remote;
      }
    }
  } catch {
    // Silent fallback to local preference
  }
  return localPos;
}

let remoteSaveTimer: number | null = null;

export function saveSkybirdPositionPreference(
  position: NormalizedLauncherPosition,
  uid?: string | null
): void {
  const normalized = clampNormalizedPosition(position);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getLocalPositionKey(uid), JSON.stringify(normalized));
    } catch {
      // Ignore storage errors
    }
  }

  if (uid && auth.currentUser && auth.currentUser.uid === uid) {
    if (remoteSaveTimer !== null) {
      window.clearTimeout(remoteSaveTimer);
    }
    remoteSaveTimer = window.setTimeout(() => {
      remoteSaveTimer = null;
      void updateDoc(doc(db, 'users', uid), {
        skybirdLauncherPosition: normalized,
      }).catch(() => {
        // Non-blocking preference sync
      });
    }, 600);
  }
}

function readLocalCompletedIds(uid: string): { completedLevelIds: string[]; unlockedWorlds: number[] } {
  if (typeof window === 'undefined' || !uid) {
    return { completedLevelIds: [], unlockedWorlds: [1] };
  }
  try {
    const raw = window.localStorage.getItem(`jdi_coding_lab_progress_${uid}`);
    if (!raw) return { completedLevelIds: [], unlockedWorlds: [1] };
    const parsed = JSON.parse(raw) as Record<string, any>;
    const progress = parsed?.progress || {};
    const completedMap = parsed?.completedMap || {};
    const ids = new Set<string>([
      ...(Array.isArray(progress.completedLevelIds) ? progress.completedLevelIds : []),
      ...Object.keys(completedMap).filter((k) => completedMap[k]?.completed),
    ]);
    const worlds = Array.isArray(progress.unlockedWorlds) && progress.unlockedWorlds.length > 0
      ? progress.unlockedWorlds.map(Number).filter(Number.isFinite)
      : [1];
    return { completedLevelIds: Array.from(ids), unlockedWorlds: worlds };
  } catch {
    return { completedLevelIds: [], unlockedWorlds: [1] };
  }
}

/**
 * Fetches real Coding Lab progress & resumable session state for the current visitor or student
 * and resolves the exact contextual Skybird Quick Launcher prompt.
 */
export async function resolveLiveSkybirdPrompt(uid?: string | null): Promise<SkybirdPromptResolution> {
  const isAuthenticated = Boolean(uid);
  const effectiveUid = uid || 'guest_trial';

  let { completedLevelIds, unlockedWorlds } = readLocalCompletedIds(effectiveUid);

  if (isAuthenticated && uid) {
    try {
      const snap = await getDoc(doc(db, 'codingLabProgress', uid));
      if (snap.exists()) {
        const data = snap.data() as Record<string, any>;
        const remoteIds = Array.isArray(data.completedLevelIds) ? data.completedLevelIds : [];
        completedLevelIds = Array.from(new Set([...completedLevelIds, ...remoteIds]));
        if (Array.isArray(data.unlockedWorlds) && data.unlockedWorlds.length > 0) {
          unlockedWorlds = Array.from(
            new Set([...unlockedWorlds, ...data.unlockedWorlds.map(Number).filter(Number.isFinite)])
          );
        }
      }
    } catch {
      // Fall back gracefully to local backup
    }
  }

  const activeSession = readActiveCodingLabSession(effectiveUid);
  const nextLevel = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds,
    unlockedWorlds,
  });

  return resolveSkybirdPromptState({
    isAuthenticated,
    hasResumableSession: Boolean(activeSession),
    resumableLevelId: activeSession?.levelId || null,
    resumableLevelTitle: activeSession?.levelTitle || null,
    resumableWorldNumber: activeSession?.worldNumber || null,
    resumableLevelNumber: activeSession?.levelNumber || null,
    completedLevelIds,
    nextLevelId: nextLevel?.id || null,
    nextLevelTitle: nextLevel?.title || null,
    nextWorldNumber: nextLevel?.worldNumber || 1,
    nextLevelNumber: nextLevel?.levelNumber || 1,
  });
}
