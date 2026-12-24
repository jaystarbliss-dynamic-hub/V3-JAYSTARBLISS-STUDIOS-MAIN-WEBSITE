import { resolveCurrentAdventureLevel } from '../../api/_lib/coding-lab-game/curriculum.ts';
import type { CodingLabLevelDefinition } from '../../api/_lib/coding-lab-game/types.ts';

export type LauncherEdge = 'left' | 'right';
export type LauncherPanelSide = 'left' | 'right';

export interface SkybirdSavedPosition {
  edge: LauncherEdge;
  /** Normalized vertical ratio [0..1] across the current safe vertical band. */
  yRatio: number;
  updatedAt: string;
}

export interface ViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface SkybirdRoutePolicyConfig {
  /** Routes that explicitly opt out of showing Skybird. */
  excludedPrefixes: string[];
  excludedExactPaths: string[];
}

export const SKYBIRD_DEFAULT_ROUTE_POLICY: SkybirdRoutePolicyConfig = {
  excludedExactPaths: ['/portal', '/login', '/register', '/admin/login'],
  excludedPrefixes: [
    '/coding-lab',
    '/coding-game',
    '/admin',
    '/sso',
    '/auth',
    '/portal/student/exams',
    '/portal/student/assessments',
  ],
};

export interface RouteEligibilityInput {
  pathname: string;
  codingLabActive?: boolean;
  assessmentActive?: boolean;
  modalBlocking?: boolean;
  policy?: SkybirdRoutePolicyConfig;
}

export function normalizeLauncherPathname(pathname: string): string {
  const cleaned = String(pathname || '/').split('?')[0].split('#')[0].trim().toLowerCase();
  if (!cleaned || cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '') || '/';
}

/**
 * Determines whether the Skybird Quick Launcher is allowed on the active route/context.
 * Keeps active coding workspaces, live assessments, login/registration screens, and admin dashboards unobstructed.
 */
export function evaluateSkybirdRouteEligibility(input: RouteEligibilityInput): {
  eligible: boolean;
  reason: string;
} {
  if (input.codingLabActive) {
    return { eligible: false, reason: 'coding_lab_active' };
  }
  if (input.assessmentActive) {
    return { eligible: false, reason: 'assessment_active' };
  }
  if (input.modalBlocking) {
    return { eligible: false, reason: 'blocking_modal_open' };
  }

  const normalized = normalizeLauncherPathname(input.pathname);
  const policy = input.policy || SKYBIRD_DEFAULT_ROUTE_POLICY;

  if (policy.excludedExactPaths.includes(normalized)) {
    return { eligible: false, reason: `excluded_exact:${normalized}` };
  }

  for (const prefix of policy.excludedPrefixes) {
    const cleanPrefix = prefix.replace(/\/+$/, '').toLowerCase();
    if (normalized === cleanPrefix || normalized.startsWith(`${cleanPrefix}/`)) {
      return { eligible: false, reason: `excluded_prefix:${cleanPrefix}` };
    }
  }

  return { eligible: true, reason: 'eligible' };
}

export interface CodingLabActiveSessionDraft {
  uid: string;
  levelId: string;
  levelNumber: number;
  globalLevelNumber: number;
  worldNumber: number;
  levelTitle: string;
  programmingMode?: string;
  workspaceJson?: Record<string, unknown>;
  textCode?: string;
  hasEdits: boolean;
  hasFailedRun?: boolean;
  updatedAt: string;
}

export type SkybirdLauncherScenario =
  | 'guest'
  | 'next_challenge'
  | 'resumable_session'
  | 'all_completed';

export interface SkybirdLauncherActionState {
  scenario: SkybirdLauncherScenario;
  headline: string;
  supportingLine: string;
  ctaLabel: string;
  targetUrl: string;
  targetLevelId?: string;
  requiresAuth: boolean;
  isResumable: boolean;
}

export interface ResolveLauncherActionInput {
  uid?: string | null;
  isAuthenticated: boolean;
  userRole?: string | null;
  allLevels: CodingLabLevelDefinition[];
  completedLevelIds: string[];
  unlockedWorlds?: number[];
  activeSession?: CodingLabActiveSessionDraft | null;
  /** Optional override requiring sign-in even for guests. */
  requireAuthForGuests?: boolean;
  guestTrialLimit?: number;
  nowMs?: number;
}

const MAX_RESUMABLE_SESSION_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export function buildCodingLabSignInUrl(intendedPath: string = '/coding-lab'): string {
  const safeDest = intendedPath.startsWith('/') ? intendedPath : '/coding-lab';
  const params = new URLSearchParams({
    role: 'student',
    returnTo: safeDest,
  });
  return `/portal?${params.toString()}`;
}

/**
 * Validates that a saved Coding Lab session draft represents a genuine, uncompleted, non-stale mission.
 */
export function isGenuineResumableSession(
  draft: CodingLabActiveSessionDraft | null | undefined,
  completedLevelIds: string[],
  allLevels: CodingLabLevelDefinition[],
  nowMs: number = Date.now()
): draft is CodingLabActiveSessionDraft {
  if (!draft || !draft.levelId) return false;
  if (!draft.hasEdits && !draft.hasFailedRun) return false;

  const doneSet = new Set(completedLevelIds);
  if (doneSet.has(draft.levelId)) {
    return false;
  }

  const levelExists = allLevels.some(
    (l) => l.id === draft.levelId && l.published !== false && l.publicationStatus !== 'archived'
  );
  if (!levelExists) {
    return false;
  }

  if (draft.updatedAt) {
    const parsedMs = new Date(draft.updatedAt).getTime();
    if (Number.isFinite(parsedMs) && nowMs - parsedMs > MAX_RESUMABLE_SESSION_AGE_MS) {
      return false;
    }
  }

  return true;
}

/**
 * Computes real progress-driven prompt copy, primary button text, and target destination.
 * Never hardcodes "Resume Coding Game" — only returns it when a genuine unfinished session exists.
 */
export function resolveSkybirdLauncherAction(
  input: ResolveLauncherActionInput
): SkybirdLauncherActionState {
  const {
    isAuthenticated,
    allLevels,
    completedLevelIds,
    unlockedWorlds = [1],
    activeSession,
    requireAuthForGuests = false,
    guestTrialLimit = 20,
    nowMs = Date.now(),
  } = input;

  const doneSet = new Set(completedLevelIds);

  if (!isAuthenticated) {
    const guestTrialCount = completedLevelIds.length;
    const mustAuthenticate = requireAuthForGuests || guestTrialCount >= guestTrialLimit;
    if (mustAuthenticate) {
      return {
        scenario: 'guest',
        headline: 'Ready for an adventure?',
        supportingLine: 'Sign in to unlock all worlds and save your Coding Lab journey.',
        ctaLabel: 'Play Coding Game Now',
        targetUrl: buildCodingLabSignInUrl('/coding-lab'),
        requiresAuth: true,
        isResumable: false,
      };
    }

    const validGuestDraft = isGenuineResumableSession(activeSession, completedLevelIds, allLevels, nowMs)
      ? activeSession
      : null;

    if (validGuestDraft) {
      const matchedLevel = allLevels.find((l) => l.id === validGuestDraft.levelId);
      if (matchedLevel && matchedLevel.globalLevelNumber <= guestTrialLimit) {
        return {
          scenario: 'resumable_session',
          headline: 'Welcome back! Ready to continue?',
          supportingLine: `Continue Level ${matchedLevel.globalLevelNumber}: ${matchedLevel.title}.`,
          ctaLabel: 'Resume Coding Game',
          targetUrl: `/coding-lab?challengeId=${encodeURIComponent(matchedLevel.id)}&resume=1`,
          targetLevelId: matchedLevel.id,
          requiresAuth: false,
          isResumable: true,
        };
      }
    }

    return {
      scenario: 'guest',
      headline: 'Ready for an adventure?',
      supportingLine: 'Your next coding challenge is waiting.',
      ctaLabel: 'Play Coding Game Now',
      targetUrl: '/coding-lab',
      requiresAuth: false,
      isResumable: false,
    };
  }

  // Authenticated visitor / student:
  // 1. Check genuine unfinished resumable session (must NOT be completed).
  if (isGenuineResumableSession(activeSession, completedLevelIds, allLevels, nowMs)) {
    const level = allLevels.find((l) => l.id === activeSession.levelId);
    if (level) {
      return {
        scenario: 'resumable_session',
        headline: 'Welcome back! Ready to continue?',
        supportingLine: `Pick up Level ${level.globalLevelNumber}: ${level.title} where you left off.`,
        ctaLabel: 'Resume Coding Game',
        targetUrl: `/coding-lab?challengeId=${encodeURIComponent(level.id)}&resume=1`,
        targetLevelId: level.id,
        requiresAuth: false,
        isResumable: true,
      };
    }
  }

  // 2. Otherwise determine their actual next uncompleted coding level.
  const nextLevel = resolveCurrentAdventureLevel({
    allLevels,
    completedLevelIds,
    unlockedWorlds,
  });

  if (nextLevel && !doneSet.has(nextLevel.id)) {
    return {
      scenario: 'next_challenge',
      headline: completedLevelIds.length > 0 ? 'Ready for another adventure?' : 'Your next challenge is waiting!',
      supportingLine: `Level ${nextLevel.globalLevelNumber}: ${nextLevel.title} is ready to play.`,
      ctaLabel: 'Play Coding Game Now',
      targetUrl: `/coding-lab?challengeId=${encodeURIComponent(nextLevel.id)}`,
      targetLevelId: nextLevel.id,
      requiresAuth: false,
      isResumable: false,
    };
  }

  // 3. All published challenges completed -> route to Arcade / Creator mode cleanly (never a completed level lock-in).
  return {
    scenario: 'all_completed',
    headline: 'Every world unlocked!',
    supportingLine: 'Build original games in Creator Studio or test Arcade challenges.',
    ctaLabel: 'Play Coding Game Now',
    targetUrl: '/coding-lab?view=arcade',
    requiresAuth: false,
    isResumable: false,
  };
}

export function rectsOverlap(a: ViewportRect, b: ViewportRect, padding: number = 8): boolean {
  return !(
    a.right + padding <= b.left ||
    a.left - padding >= b.right ||
    a.bottom + padding <= b.top ||
    a.top - padding >= b.bottom
  );
}

export interface SnapLauncherParams {
  x?: number;
  y?: number;
  savedPosition?: SkybirdSavedPosition | null;
  viewportWidth: number;
  viewportHeight: number;
  iconSize: number;
  edgeMargin?: number;
  topSafeMargin?: number;
  bottomSafeMargin?: number;
  safeInsets?: Partial<SafeAreaInsets>;
  forbiddenRects?: ViewportRect[];
}

export interface ResolvedLauncherGeometry {
  x: number;
  y: number;
  edge: LauncherEdge;
  panelSide: LauncherPanelSide;
  yRatio: number;
  minY: number;
  maxY: number;
}

export const DEFAULT_LAUNCHER_POSITION: SkybirdSavedPosition = {
  edge: 'right',
  yRatio: 0.82,
  updatedAt: '1970-01-01T00:00:00.000Z',
};

/**
 * Resolves viewport-safe, collision-free coordinates snapped to left/right edges.
 * Supports both live drag coordinates (`x, y`) and normalized responsive positioning (`savedPosition`).
 */
export function resolveSnappedLauncherGeometry(
  params: SnapLauncherParams
): ResolvedLauncherGeometry {
  const {
    viewportWidth,
    viewportHeight,
    iconSize,
    edgeMargin = 16,
    topSafeMargin = 84,
    bottomSafeMargin = 20,
    safeInsets = {},
    forbiddenRects = [],
  } = params;

  const insetTop = Math.max(0, Number(safeInsets.top || 0));
  const insetRight = Math.max(0, Number(safeInsets.right || 0));
  const insetBottom = Math.max(0, Number(safeInsets.bottom || 0));
  const insetLeft = Math.max(0, Number(safeInsets.left || 0));

  const leftEdgeX = Math.max(edgeMargin, insetLeft + edgeMargin);
  const rightEdgeX = Math.max(leftEdgeX, viewportWidth - iconSize - edgeMargin - insetRight);

  const minY = Math.min(viewportHeight - iconSize - bottomSafeMargin, topSafeMargin + insetTop);
  const maxY = Math.max(minY, viewportHeight - iconSize - bottomSafeMargin - insetBottom);
  const bandHeight = Math.max(1, maxY - minY);

  let edge: LauncherEdge = params.savedPosition?.edge || 'right';
  if (typeof params.x === 'number' && Number.isFinite(params.x)) {
    const center = params.x + iconSize / 2;
    edge = center < viewportWidth / 2 ? 'left' : 'right';
  }

  let targetY: number;
  if (typeof params.y === 'number' && Number.isFinite(params.y)) {
    targetY = Math.min(maxY, Math.max(minY, params.y));
  } else {
    const ratio =
      typeof params.savedPosition?.yRatio === 'number'
        ? Math.min(1, Math.max(0, params.savedPosition.yRatio))
        : DEFAULT_LAUNCHER_POSITION.yRatio;
    targetY = minY + ratio * bandHeight;
  }

  const snapX = edge === 'left' ? leftEdgeX : rightEdgeX;

  // Collision resolution against forbidden UI controls (e.g., WhatsApp button, mobile nav, bottom banners)
  const makeCandidateRect = (candidateY: number): ViewportRect => ({
    left: snapX,
    top: candidateY,
    right: snapX + iconSize,
    bottom: candidateY + iconSize,
    width: iconSize,
    height: iconSize,
  });

  const collides = (candidateY: number): boolean => {
    const rect = makeCandidateRect(candidateY);
    return forbiddenRects.some((obst) => rectsOverlap(rect, obst, 12));
  };

  let resolvedY = Math.min(maxY, Math.max(minY, targetY));
  if (forbiddenRects.length > 0 && collides(resolvedY)) {
    const step = 12;
    for (let offset = step; offset <= bandHeight + step; offset += step) {
      const upY = resolvedY - offset;
      if (upY >= minY && !collides(upY)) {
        resolvedY = upY;
        break;
      }
      const downY = resolvedY + offset;
      if (downY <= maxY && !collides(downY)) {
        resolvedY = downY;
        break;
      }
    }
  }

  resolvedY = Math.round(Math.min(maxY, Math.max(minY, resolvedY)));
  const yRatio = bandHeight > 0 ? Math.min(1, Math.max(0, (resolvedY - minY) / bandHeight)) : 0.8;

  return {
    x: Math.round(snapX),
    y: resolvedY,
    edge,
    panelSide: edge === 'right' ? 'left' : 'right',
    yRatio,
    minY,
    maxY,
  };
}

/**
 * Computes free-drag clamped coordinates while the pointer is actively dragging before release snap.
 */
export function clampDraggingPosition(params: {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  iconSize: number;
  margin?: number;
  safeInsets?: Partial<SafeAreaInsets>;
}): { x: number; y: number } {
  const margin = params.margin ?? 8;
  const insetTop = Math.max(0, Number(params.safeInsets?.top || 0));
  const insetRight = Math.max(0, Number(params.safeInsets?.right || 0));
  const insetBottom = Math.max(0, Number(params.safeInsets?.bottom || 0));
  const insetLeft = Math.max(0, Number(params.safeInsets?.left || 0));

  const minX = margin + insetLeft;
  const maxX = Math.max(minX, params.viewportWidth - params.iconSize - margin - insetRight);
  const minY = margin + insetTop;
  const maxY = Math.max(minY, params.viewportHeight - params.iconSize - margin - insetBottom);

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, params.x))),
    y: Math.round(Math.min(maxY, Math.max(minY, params.y))),
  };
}
