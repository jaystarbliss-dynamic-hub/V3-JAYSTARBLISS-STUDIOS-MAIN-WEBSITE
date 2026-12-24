import { doc, getDoc, getDocs, collection, limit, query, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { ALL_BUILTIN_CODING_LAB_LEVELS } from '../../api/_lib/coding-lab-game/curriculum';
import type { CodingLabLevelDefinition, StudentCodingLabProgressSummary } from '../../api/_lib/coding-lab-game/types';
import {
  DEFAULT_LAUNCHER_POSITION,
  type CodingLabActiveSessionDraft,
  type SkybirdSavedPosition,
  type ViewportRect,
} from './skybirdLauncherCore';

const POSITION_STORAGE_KEY_PREFIX = 'jdi_skybird_pos_v1_';
const ACTIVE_SESSION_KEY_PREFIX = 'jdi_coding_lab_active_session_v1_';
const DISMISSED_SESSION_KEY = 'jdi_skybird_dismissed_session_v1';
const AUTO_EXPANDED_SESSION_KEY = 'jdi_skybird_auto_expanded_v1';

function getUidScope(uid?: string | null): string {
  const clean = String(uid || '').trim();
  return clean && clean !== 'guest_trial' ? clean : 'guest_trial';
}

export function readLocalSkybirdPosition(uid?: string | null): SkybirdSavedPosition | null {
  if (typeof window === 'undefined') return null;
  const scope = getUidScope(uid);
  const keysToCheck = [
    `${POSITION_STORAGE_KEY_PREFIX}${scope}`,
    `${POSITION_STORAGE_KEY_PREFIX}guest_trial`,
  ];
  for (const key of keysToCheck) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<SkybirdSavedPosition>;
      if (
        (parsed.edge === 'left' || parsed.edge === 'right') &&
        typeof parsed.yRatio === 'number' &&
        Number.isFinite(parsed.yRatio)
      ) {
        return {
          edge: parsed.edge,
          yRatio: Math.min(1, Math.max(0, parsed.yRatio)),
          updatedAt: String(parsed.updatedAt || new Date().toISOString()),
        };
      }
    } catch {
      // ignore invalid JSON / restricted storage
    }
  }
  return null;
}

export function writeLocalSkybirdPosition(
  pos: SkybirdSavedPosition,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  const scope = getUidScope(uid);
  try {
    window.localStorage.setItem(`${POSITION_STORAGE_KEY_PREFIX}${scope}`, JSON.stringify(pos));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadRemoteSkybirdPosition(uid: string): Promise<SkybirdSavedPosition | null> {
  if (!uid || uid === 'guest_trial') return null;
  try {
    const snap = await getDoc(doc(db, 'codingLabProgress', uid));
    if (!snap.exists()) return null;
    const raw = snap.data()?.skybirdLauncherPosition as Partial<SkybirdSavedPosition> | undefined;
    if (
      raw &&
      (raw.edge === 'left' || raw.edge === 'right') &&
      typeof raw.yRatio === 'number' &&
      Number.isFinite(raw.yRatio)
    ) {
      return {
        edge: raw.edge,
        yRatio: Math.min(1, Math.max(0, raw.yRatio)),
        updatedAt: String(raw.updatedAt || new Date().toISOString()),
      };
    }
  } catch {
    // ignore offline / rule read failures cleanly
  }
  return null;
}

export async function persistSkybirdPosition(
  pos: SkybirdSavedPosition,
  uid?: string | null
): Promise<void> {
  writeLocalSkybirdPosition(pos, uid);
  const currentUid = uid && uid !== 'guest_trial' ? uid : auth.currentUser?.uid || null;
  if (!currentUid) return;

  try {
    await setDoc(
      doc(db, 'codingLabProgress', currentUid),
      {
        studentUid: currentUid,
        skybirdLauncherPosition: pos,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch {
    // Local cache already saved; ignore remote write failure when offline or restricted
  }
}

export function resolveInitialSkybirdPosition(uid?: string | null): SkybirdSavedPosition {
  return readLocalSkybirdPosition(uid) || DEFAULT_LAUNCHER_POSITION;
}

export function readSkybirdDismissedForSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(DISMISSED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSkybirdDismissedForSession(dismissed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (dismissed) {
      window.sessionStorage.setItem(DISMISSED_SESSION_KEY, '1');
    } else {
      window.sessionStorage.removeItem(DISMISSED_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

export function hasSkybirdAutoExpandedThisSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(AUTO_EXPANDED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSkybirdAutoExpandedThisSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(AUTO_EXPANDED_SESSION_KEY, '1');
  } catch {
    // ignore
  }
}

export function readCodingLabActiveSessionDraft(
  uid?: string | null
): CodingLabActiveSessionDraft | null {
  if (typeof window === 'undefined') return null;
  const scope = getUidScope(uid);
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_SESSION_KEY_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CodingLabActiveSessionDraft>;
    if (!parsed || typeof parsed.levelId !== 'string' || !parsed.levelId) {
      return null;
    }
    return {
      uid: scope,
      levelId: parsed.levelId,
      levelNumber: Number(parsed.levelNumber || 1),
      globalLevelNumber: Number(parsed.globalLevelNumber || 1),
      worldNumber: Number(parsed.worldNumber || 1),
      levelTitle: String(parsed.levelTitle || 'Coding Mission'),
      programmingMode: parsed.programmingMode,
      workspaceJson:
        parsed.workspaceJson && typeof parsed.workspaceJson === 'object'
          ? parsed.workspaceJson
          : undefined,
      textCode: typeof parsed.textCode === 'string' ? parsed.textCode : undefined,
      hasEdits: Boolean(parsed.hasEdits),
      hasFailedRun: Boolean(parsed.hasFailedRun),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function writeCodingLabActiveSessionDraft(
  draft: CodingLabActiveSessionDraft,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  const scope = getUidScope(uid || draft.uid);
  const payload: CodingLabActiveSessionDraft = {
    ...draft,
    uid: scope,
    updatedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(`${ACTIVE_SESSION_KEY_PREFIX}${scope}`, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function clearCodingLabActiveSessionDraft(
  uid?: string | null,
  onlyIfLevelId?: string
): void {
  if (typeof window === 'undefined') return;
  const scope = getUidScope(uid);
  try {
    if (onlyIfLevelId) {
      const existing = readCodingLabActiveSessionDraft(scope);
      if (existing && existing.levelId !== onlyIfLevelId) {
        return;
      }
    }
    window.localStorage.removeItem(`${ACTIVE_SESSION_KEY_PREFIX}${scope}`);
  } catch {
    // ignore
  }
}

export interface SkybirdProgressSnapshot {
  completedLevelIds: string[];
  unlockedWorlds: number[];
  activeSession: CodingLabActiveSessionDraft | null;
  allLevels: CodingLabLevelDefinition[];
}

/**
 * Loads lightweight student Coding Lab progression + resumable session state
 * from local backup cache and Firestore summary docs without redundant collection scans.
 */
export async function fetchSkybirdLauncherProgressSnapshot(
  uid: string
): Promise<SkybirdProgressSnapshot> {
  const cleanUid = getUidScope(uid);
  let completedIds: string[] = [];
  let unlockedWorlds: number[] = [1];

  if (typeof window !== 'undefined') {
    try {
      const rawBackup = window.localStorage.getItem(`jdi_coding_lab_progress_${cleanUid}`);
      if (rawBackup) {
        const parsed = JSON.parse(rawBackup) as {
          progress?: Partial<StudentCodingLabProgressSummary>;
          completedMap?: Record<string, { completed?: boolean }>;
        };
        const idsFromProgress = Array.isArray(parsed?.progress?.completedLevelIds)
          ? parsed.progress!.completedLevelIds!
          : [];
        const idsFromMap = parsed?.completedMap
          ? Object.entries(parsed.completedMap)
              .filter(([, rec]) => Boolean(rec?.completed))
              .map(([id]) => id)
          : [];
        completedIds = Array.from(new Set([...idsFromProgress, ...idsFromMap]));
        if (Array.isArray(parsed?.progress?.unlockedWorlds) && parsed.progress!.unlockedWorlds!.length > 0) {
          unlockedWorlds = parsed.progress!.unlockedWorlds!;
        }
      }
    } catch {
      // ignore local storage errors
    }
  }

  const localDraft = readCodingLabActiveSessionDraft(cleanUid);

  if (cleanUid !== 'guest_trial') {
    try {
      const [progressSnap, completedSnap] = await Promise.all([
        getDoc(doc(db, 'codingLabProgress', cleanUid)).catch(() => null),
        getDocs(query(collection(db, 'codingLabProgress', cleanUid, 'completedLevels'), limit(250))).catch(
          () => null
        ),
      ]);

      const remoteIds = new Set<string>(completedIds);
      if (progressSnap?.exists()) {
        const data = progressSnap.data() as Partial<StudentCodingLabProgressSummary>;
        if (Array.isArray(data.completedLevelIds)) {
          data.completedLevelIds.forEach((id) => {
            if (id) remoteIds.add(id);
          });
        }
        if (Array.isArray(data.unlockedWorlds) && data.unlockedWorlds.length > 0) {
          unlockedWorlds = data.unlockedWorlds;
        }
      }
      if (completedSnap && !completedSnap.empty) {
        completedSnap.docs.forEach((d) => {
          if (d.data()?.completed) {
            remoteIds.add(d.id);
          }
        });
      }
      completedIds = Array.from(remoteIds);
    } catch {
      // Fallback cleanly to local cache when offline
    }
  }

  // If the stored active session's level has since been completed, purge it cleanly.
  if (localDraft && completedIds.includes(localDraft.levelId)) {
    clearCodingLabActiveSessionDraft(cleanUid, localDraft.levelId);
  }

  const verifiedDraft =
    localDraft && !completedIds.includes(localDraft.levelId) ? localDraft : null;

  return {
    completedLevelIds: completedIds,
    unlockedWorlds,
    activeSession: verifiedDraft,
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
  };
}

/**
 * Inspects visible fixed/sticky obstacles in the DOM (e.g. WhatsApp FAB, Atmosphere controls,
 * cookie banners, announcements, mobile bottom bars) so Skybird never overlaps existing controls.
 */
export function collectLauncherObstacleRects(): ViewportRect[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];

  const rects: ViewportRect[] = [];
  const selectors = [
    '[data-skybird-obstacle="true"]',
    'a[href*="wa.me"]',
    'button[aria-label*="WhatsApp" i]',
    '[data-atmosphere-layer="true"]',
  ];

  const seen = new Set<Element>();
  for (const selector of selectors) {
    document.querySelectorAll(selector).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) {
        rects.push({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
    });
  }

  // Synthetic fallback reservation for FloatingWhatsApp (bottom-right ~78px area on eligible pages)
  const w = window.innerWidth;
  const h = window.innerHeight;
  rects.push({
    left: Math.max(0, w - 92),
    top: Math.max(0, h - 94),
    right: w,
    bottom: h,
    width: 92,
    height: 94,
  });

  // Synthetic fallback reservation for bottom-left Atmosphere controls when present
  if (document.querySelector('[data-atmosphere-layer="true"]')) {
    rects.push({
      left: 0,
      top: Math.max(0, h - 72),
      right: 170,
      bottom: h,
      width: 170,
      height: 72,
    });
  }

  return rects;
}
