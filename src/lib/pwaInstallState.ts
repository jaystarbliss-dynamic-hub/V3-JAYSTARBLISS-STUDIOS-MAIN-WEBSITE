export const PORTAL_INSTALL_REMINDER_STORAGE_KEY = 'jaystar_portal_install_reminder_v1';
export const MAYBE_LATER_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type PortalInstallDismissAction = 'maybe_later' | 'close' | 'dont_show_again';

export interface PortalInstallReminderState {
  permanentDismissed: boolean;
  dismissedUntilMs: number | null;
  installed: boolean;
  updatedAt: string;
}

export const DEFAULT_INSTALL_REMINDER_STATE: PortalInstallReminderState = {
  permanentDismissed: false,
  dismissedUntilMs: null,
  installed: false,
  updatedAt: '',
};

const SUPPRESSED_ROUTE_PREFIXES = [
  '/portal/student/exam/',
  '/portal/student/exams/',
  '/coding-lab/assessment',
];

const SUPPRESSED_EXACT_ROUTES = ['/portal', '/login', '/register'];

export function isInstallReminderSuppressedRoute(pathname: string): boolean {
  const clean = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '') || '/';
  if (SUPPRESSED_EXACT_ROUTES.includes(clean)) return true;
  if (clean.startsWith('/register/')) return true;
  return SUPPRESSED_ROUTE_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function isIosSafariUserAgent(userAgent: string): boolean {
  const ua = String(userAgent || '');
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  if (!isIos) return false;
  // Exclude third-party iOS browsers that use their own chrome wrappers if needed;
  // Safari on iOS includes Safari and excludes CriOS/FxiOS/EdgiOS/OPiOS.
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return !isOtherIosBrowser && /Safari/i.test(ua);
}

/**
 * Pure state transition for install reminder dismissal actions.
 * CRITICAL RULE: Closing via the X button ('close') MUST behave identically to
 * 'maybe_later' (temporary cooldown) and NEVER permanently suppress the prompt.
 */
export function applyInstallDismissAction(
  current: PortalInstallReminderState,
  action: PortalInstallDismissAction,
  nowMs: number = Date.now(),
  cooldownMs: number = MAYBE_LATER_COOLDOWN_MS
): PortalInstallReminderState {
  const iso = new Date(nowMs).toISOString();
  if (action === 'dont_show_again') {
    return {
      ...current,
      permanentDismissed: true,
      dismissedUntilMs: null,
      updatedAt: iso,
    };
  }

  // Both 'maybe_later' and 'close' apply the exact same temporary cooldown
  return {
    ...current,
    permanentDismissed: false,
    dismissedUntilMs: nowMs + cooldownMs,
    updatedAt: iso,
  };
}

export function markInstallStateInstalled(
  current: PortalInstallReminderState,
  nowMs: number = Date.now()
): PortalInstallReminderState {
  return {
    ...current,
    installed: true,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function shouldShowInstallReminder(params: {
  isInstalled: boolean;
  canNativePrompt: boolean;
  isIosSafari: boolean;
  pathname: string;
  state: PortalInstallReminderState;
  nowMs?: number;
}): boolean {
  const { isInstalled, canNativePrompt, isIosSafari, pathname, state } = params;
  const nowMs = typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();

  if (isInstalled || state.installed) return false;
  if (state.permanentDismissed) return false;
  if (typeof state.dismissedUntilMs === 'number' && nowMs < state.dismissedUntilMs) {
    return false;
  }
  if (isInstallReminderSuppressedRoute(pathname)) return false;
  if (!canNativePrompt && !isIosSafari) return false;

  return true;
}

export function readInstallReminderState(): PortalInstallReminderState {
  if (typeof window === 'undefined') return { ...DEFAULT_INSTALL_REMINDER_STATE };
  try {
    const raw = window.localStorage.getItem(PORTAL_INSTALL_REMINDER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INSTALL_REMINDER_STATE };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_INSTALL_REMINDER_STATE };
    return {
      permanentDismissed: Boolean(parsed.permanentDismissed),
      dismissedUntilMs:
        typeof parsed.dismissedUntilMs === 'number' && Number.isFinite(parsed.dismissedUntilMs)
          ? parsed.dismissedUntilMs
          : null,
      installed: Boolean(parsed.installed),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return { ...DEFAULT_INSTALL_REMINDER_STATE };
  }
}

export function writeInstallReminderState(next: PortalInstallReminderState): PortalInstallReminderState {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PORTAL_INSTALL_REMINDER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }
  return next;
}

export function dismissInstallReminder(
  action: PortalInstallDismissAction,
  nowMs: number = Date.now()
): PortalInstallReminderState {
  const current = readInstallReminderState();
  const next = applyInstallDismissAction(current, action, nowMs);
  return writeInstallReminderState(next);
}

export function markPortalInstalledPersist(nowMs: number = Date.now()): PortalInstallReminderState {
  const current = readInstallReminderState();
  const next = markInstallStateInstalled(current, nowMs);
  return writeInstallReminderState(next);
}
