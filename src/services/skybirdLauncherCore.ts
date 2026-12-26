export type LauncherEdgeSide = 'left' | 'right';

export interface NormalizedLauncherPosition {
  side: LauncherEdgeSide;
  /** Normalized vertical coordinate in [0, 1] relative to the usable vertical span */
  yRatio: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SnappedLauncherGeometry {
  side: LauncherEdgeSide;
  yRatio: number;
  x: number;
  y: number;
  expandDirection: 'left' | 'right';
}

export interface ExpandedPanelGeometry {
  x: number;
  y: number;
  width: number;
  openDirection: 'left' | 'right';
}

export type SkybirdPromptScenario = 'visitor' | 'next_challenge' | 'resume_session';

export interface SkybirdPromptResolution {
  scenario: SkybirdPromptScenario;
  headline: string;
  subtext: string;
  /** Concise single-line copy for the ultra-slim horizontal launcher bar */
  slimPrompt: string;
  /** Compact button verb for the ultra-slim horizontal launcher bar */
  slimActionLabel: string;
  buttonLabel: string;
  statusLabel: string;
  targetPath: string;
  requiresAuthRedirect: boolean;
}

export interface SkybirdPromptInput {
  isAuthenticated: boolean;
  hasResumableSession: boolean;
  resumableLevelId?: string | null;
  resumableLevelTitle?: string | null;
  resumableWorldNumber?: number | null;
  resumableLevelNumber?: number | null;
  completedLevelIds?: string[];
  nextLevelId?: string | null;
  nextLevelTitle?: string | null;
  nextWorldNumber?: number | null;
  nextLevelNumber?: number | null;
}

export const DEFAULT_SKYBIRD_POSITION: NormalizedLauncherPosition = {
  side: 'left',
  yRatio: 0.78,
};

export const SKYBIRD_DRAG_THRESHOLD_PX = 7;

const EXCLUDED_EXACT_ROUTES = new Set([
  '/portal',
  '/login',
  '/register',
  '/signin',
  '/signup',
  '/coding-lab',
  '/coding-game',
]);

const EXCLUDED_PREFIXES = [
  '/coding-lab/',
  '/coding-game/',
  '/admin',
  '/portal/admin',
  '/portal/parent',
  '/portal/school',
  '/portal/school-admin',
  '/portal/exam',
  '/exam',
  '/assessment',
  '/checkout',
  '/payment',
  '/pay/',
  '/reset-password',
];

export function normalizeSkybirdPathname(pathname: string): string {
  return String(pathname || '/').trim().toLowerCase().replace(/\/+$/, '') || '/';
}

/**
 * Returns true when the current route is the main website homepage (`/`).
 */
export function isSkybirdHomepage(pathname: string): boolean {
  return normalizeSkybirdPathname(pathname) === '/';
}

/**
 * Skybird can NEVER be canceled or dismissed on the homepage (`/`).
 * On secondary eligible pages, a discreet session-hide control is allowed.
 */
export function canDismissSkybirdOnRoute(pathname: string): boolean {
  return !isSkybirdHomepage(pathname);
}

/**
 * Determines whether Skybird Quick Launcher is eligible to display on a given route.
 * Allowed on main public website and Student / Tutor portal pages.
 * Disabled inside Coding Lab itself, login/registration pages, Parent/School/Admin consoles, exams, and payment forms.
 */
export function isSkybirdRouteEligible(pathname: string, codingLabOverlayActive = false): boolean {
  if (codingLabOverlayActive) return false;
  const normalized = normalizeSkybirdPathname(pathname);

  if (EXCLUDED_EXACT_ROUTES.has(normalized)) return false;

  for (const prefix of EXCLUDED_PREFIXES) {
    const cleanPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
    if (normalized === prefix || normalized.startsWith(cleanPrefix)) {
      return false;
    }
  }

  if (normalized.includes('/exam') || normalized.includes('/assessment') || normalized.includes('/coding-lab')) {
    return false;
  }

  return true;
}

/**
 * Combines route eligibility and session-dismissal policy:
 * On the homepage (`/`), Skybird ALWAYS remains available and cannot be removed.
 * On other eligible routes, session dismissal is respected.
 */
export function isSkybirdVisibleOnRoute(
  pathname: string,
  dismissedForSession: boolean,
  codingLabOverlayActive = false
): boolean {
  if (!isSkybirdRouteEligible(pathname, codingLabOverlayActive)) return false;
  if (isSkybirdHomepage(pathname)) return true;
  return !dismissedForSession;
}

/**
 * Resolves exact contextual invitation copy, slim horizontal bar text, button label,
 * and target destination from real user authentication and Coding Lab progression state.
 * Never fabricates resumable sessions and never sends a learner back to an already-completed level.
 */
export function resolveSkybirdPromptState(input: SkybirdPromptInput): SkybirdPromptResolution {
  const completedSet = new Set(input.completedLevelIds || []);

  // Only treat a session as resumable if it references a real level that is NOT already completed
  const genuineResumable =
    Boolean(input.hasResumableSession) &&
    Boolean(input.resumableLevelId) &&
    !completedSet.has(String(input.resumableLevelId));

  // Scenario C: Genuine unfinished resumable gameplay session
  if (genuineResumable) {
    const worldPart = input.resumableWorldNumber ? `World ${input.resumableWorldNumber}` : '';
    const levelPart = input.resumableLevelNumber ? `Level ${input.resumableLevelNumber}` : '';
    const titlePart = input.resumableLevelTitle ? ` — ${input.resumableLevelTitle}` : '';
    const detail = [worldPart, levelPart].filter(Boolean).join(' · ');
    const slimPrompt = input.resumableLevelNumber
      ? `Continue from Level ${input.resumableLevelNumber}`
      : 'Continue your coding level';

    return {
      scenario: 'resume_session',
      headline: 'Welcome back! Ready to continue?',
      subtext: detail
        ? `Pick up right where you paused: ${detail}${titlePart}.`
        : 'Pick up right where you paused in Coding Lab.',
      slimPrompt,
      slimActionLabel: 'Resume',
      buttonLabel: 'Resume Coding Game',
      statusLabel: 'Session saved',
      targetPath: input.isAuthenticated ? '/coding-lab?resume=1' : '/coding-game?resume=1',
      requiresAuthRedirect: false,
    };
  }

  // Scenario B & D: Authenticated student without an unfinished session (or who finished their previous level)
  if (input.isAuthenticated) {
    const hasCompletedAny = completedSet.size > 0;
    const hasNextDetail = Boolean(input.nextWorldNumber && input.nextLevelNumber);
    const nextDetail = hasNextDetail
      ? `World ${input.nextWorldNumber} · Level ${input.nextLevelNumber}${input.nextLevelTitle ? ` — ${input.nextLevelTitle}` : ''}`
      : 'Your next 3D coding challenge is unlocked on the map.';

    const slimPrompt = hasCompletedAny && input.nextLevelNumber
      ? `Continue from Level ${input.nextLevelNumber}`
      : input.nextLevelNumber && input.nextLevelNumber > 1
        ? `Continue from Level ${input.nextLevelNumber}`
        : 'Try the coding game now';

    return {
      scenario: 'next_challenge',
      headline: 'Your next challenge is waiting!',
      subtext: nextDetail,
      slimPrompt,
      slimActionLabel: 'Play',
      buttonLabel: 'Play Coding Game Now',
      statusLabel: 'Ready to play',
      targetPath: '/coding-lab?view=map',
      requiresAuthRedirect: false,
    };
  }

  // Scenario A: New / unauthenticated visitor
  return {
    scenario: 'visitor',
    headline: 'Ready for an adventure?',
    subtext: 'Try interactive 3D coding missions and explore the map with Skybird.',
    slimPrompt: 'Try the coding game now',
    slimActionLabel: 'Play Now',
    buttonLabel: 'Play Coding Game Now',
    statusLabel: 'Ready to play',
    targetPath: '/coding-game',
    requiresAuthRedirect: false,
  };
}

export function isIntentionalDrag(dx: number, dy: number, thresholdPx = SKYBIRD_DRAG_THRESHOLD_PX): boolean {
  return Math.hypot(dx, dy) >= thresholdPx;
}

export function clampNormalizedPosition(pos: Partial<NormalizedLauncherPosition> | null | undefined): NormalizedLauncherPosition {
  const side: LauncherEdgeSide = pos?.side === 'right' ? 'right' : 'left';
  const rawY = Number(pos?.yRatio);
  const yRatio = Number.isFinite(rawY) ? Math.max(0, Math.min(1, rawY)) : DEFAULT_SKYBIRD_POSITION.yRatio;
  return { side, yRatio };
}

function rectsOverlap(a: ViewportRect, b: ViewportRect, padding = 10): boolean {
  return !(
    a.right + padding <= b.left ||
    a.left - padding >= b.right ||
    a.bottom + padding <= b.top ||
    a.top - padding >= b.bottom
  );
}

/**
 * Clamps a dragged launcher coordinate into the safe viewport bounds, snaps it cleanly
 * to the nearest horizontal edge (left or right), and nudges vertically if it would
 * overlap a reserved floating widget (such as FloatingWhatsApp or a bottom nav bar).
 */
export function snapLauncherPosition(params: {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  launcherSize?: number;
  safeTop?: number;
  safeBottom?: number;
  safeEdge?: number;
  reservedRects?: ViewportRect[];
}): SnappedLauncherGeometry {
  const launcherSize = params.launcherSize ?? 58;
  const safeTop = params.safeTop ?? 78;
  const safeBottom = params.safeBottom ?? 22;
  const safeEdge = params.safeEdge ?? 16;
  const vw = Math.max(320, params.viewportWidth);
  const vh = Math.max(360, params.viewportHeight);

  const minY = safeTop;
  const maxY = Math.max(minY, vh - safeBottom - launcherSize);
  const centerX = params.x + launcherSize / 2;
  const side: LauncherEdgeSide = centerX >= vw / 2 ? 'right' : 'left';
  const snappedX = side === 'right' ? Math.max(safeEdge, vw - safeEdge - launcherSize) : safeEdge;

  let snappedY = Math.max(minY, Math.min(maxY, params.y));

  // Collision avoidance against reserved UI zones (e.g. FloatingWhatsApp)
  const reserved = params.reservedRects || [];
  for (let pass = 0; pass < 3; pass += 1) {
    let collided = false;
    const candidateRect: ViewportRect = {
      left: snappedX,
      top: snappedY,
      right: snappedX + launcherSize,
      bottom: snappedY + launcherSize,
    };

    for (const r of reserved) {
      if (rectsOverlap(candidateRect, r, 12)) {
        collided = true;
        const aboveY = r.top - launcherSize - 14;
        const belowY = r.bottom + 14;
        if (aboveY >= minY) {
          snappedY = aboveY;
        } else if (belowY <= maxY) {
          snappedY = belowY;
        }
        break;
      }
    }
    if (!collided) break;
  }

  const usableSpan = Math.max(1, maxY - minY);
  const yRatio = Math.max(0, Math.min(1, (snappedY - minY) / usableSpan));

  return {
    side,
    yRatio,
    x: Math.round(snappedX),
    y: Math.round(snappedY),
    expandDirection: side === 'right' ? 'left' : 'right',
  };
}

/**
 * Converts a stored normalized preference ({ side, yRatio }) back into exact viewport coordinates
 * whenever the screen mounts or resizes across desktop, tablet, or mobile breakpoints.
 */
export function resolvePositionFromNormalized(params: {
  normalized: NormalizedLauncherPosition;
  viewportWidth: number;
  viewportHeight: number;
  launcherSize?: number;
  safeTop?: number;
  safeBottom?: number;
  safeEdge?: number;
  reservedRects?: ViewportRect[];
}): SnappedLauncherGeometry {
  const launcherSize = params.launcherSize ?? 58;
  const safeTop = params.safeTop ?? 78;
  const safeBottom = params.safeBottom ?? 22;
  const safeEdge = params.safeEdge ?? 16;
  const vw = Math.max(320, params.viewportWidth);
  const vh = Math.max(360, params.viewportHeight);
  const minY = safeTop;
  const maxY = Math.max(minY, vh - safeBottom - launcherSize);

  const clamped = clampNormalizedPosition(params.normalized);
  const targetX = clamped.side === 'right' ? vw - safeEdge - launcherSize : safeEdge;
  const targetY = minY + clamped.yRatio * (maxY - minY);

  return snapLauncherPosition({
    x: targetX,
    y: targetY,
    viewportWidth: vw,
    viewportHeight: vh,
    launcherSize,
    safeTop,
    safeBottom,
    safeEdge,
    reservedRects: params.reservedRects,
  });
}

/**
 * Computes the expanded slim horizontal bar position so it always opens inward from
 * the circular Skybird icon without overflowing horizontally or vertically.
 */
export function computeExpandedPanelGeometry(params: {
  anchor: SnappedLauncherGeometry;
  viewportWidth: number;
  viewportHeight: number;
  launcherSize?: number;
  panelWidth?: number;
  panelHeight?: number;
  safeTop?: number;
  safeBottom?: number;
  safeEdge?: number;
}): ExpandedPanelGeometry {
  const vw = Math.max(320, params.viewportWidth);
  const vh = Math.max(360, params.viewportHeight);
  const safeEdge = params.safeEdge ?? 14;
  const safeTop = params.safeTop ?? 74;
  const safeBottom = params.safeBottom ?? 18;
  const launcherSize = params.launcherSize ?? 58;

  const desiredWidth = params.panelWidth ?? (vw < 480 ? Math.min(312, vw - safeEdge * 2) : 332);
  const width = Math.min(desiredWidth, vw - safeEdge * 2);
  const panelHeight = params.panelHeight ?? launcherSize;

  const openDirection: 'left' | 'right' = params.anchor.side === 'right' ? 'left' : 'right';

  let x: number;
  if (openDirection === 'left') {
    x = params.anchor.x + launcherSize - width;
  } else {
    x = params.anchor.x;
  }
  x = Math.max(safeEdge, Math.min(vw - safeEdge - width, x));

  // Center vertically with the circular Skybird icon for a seamless horizontal pill expansion
  const preferredY = params.anchor.y + (launcherSize - panelHeight) / 2;
  const y = Math.max(safeTop, Math.min(vh - safeBottom - panelHeight, preferredY));

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    openDirection,
  };
}
