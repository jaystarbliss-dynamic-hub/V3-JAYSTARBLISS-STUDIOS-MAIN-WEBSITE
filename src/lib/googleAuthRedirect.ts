import { validateSameOriginReturnPath } from './sharing';
import { getFriendlyErrorMessage } from '../utils/friendlyErrors';

export type GoogleRedirectPortalMode = 'institute' | 'client';
export type GoogleRedirectInstituteRole = 'student' | 'school' | 'staff';

export interface GoogleRedirectContext {
  portalMode: GoogleRedirectPortalMode;
  instituteTab: GoogleRedirectInstituteRole;
  returnTo: string | null;
  programId: string | null;
  programSlug: string | null;
  initiatedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const GOOGLE_REDIRECT_CONTEXT_KEY = 'jbs_google_auth_redirect_ctx_v1';
export const GOOGLE_REDIRECT_INTENT_KEY = 'jbs_unified_google_redirect_intent_v1';
export const GOOGLE_REDIRECT_CONTEXT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FUTURE_SKEW_MS = 60 * 1000;

export type GoogleRedirectIntentMode = 'signin' | 'link' | 'reauth_disconnect';

export interface GoogleRedirectIntent {
  mode: GoogleRedirectIntentMode;
  returnTo: string | null;
  programId: string | null;
  programSlug: string | null;
  expectedEmail: string | null;
  initiatedAt: number;
}

const VALID_PORTAL_MODES = new Set<GoogleRedirectPortalMode>(['institute', 'client']);
const VALID_INSTITUTE_ROLES = new Set<GoogleRedirectInstituteRole>(['student', 'school', 'staff']);
const VALID_INTENT_MODES = new Set<GoogleRedirectIntentMode>(['signin', 'link', 'reauth_disconnect']);

function resolveSessionStorage(override?: StorageLike | null): StorageLike | null {
  if (override) return override;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function sanitizeOptionalQueryParam(value: unknown, maxLength = 160): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  if (!cleaned || /[\r\n\0]/.test(cleaned)) return null;
  return cleaned.slice(0, maxLength);
}

/**
 * Temporarily persists the minimum required Google redirect context in sessionStorage
 * so portalMode, instituteTab, and validated same-origin return destinations survive
 * the full-page redirect through Firebase Auth and Google OAuth.
 */
export function saveGoogleRedirectContext(
  input: {
    portalMode?: GoogleRedirectPortalMode;
    instituteTab?: GoogleRedirectInstituteRole;
    returnTo?: string | null;
    programId?: string | null;
    programSlug?: string | null;
  },
  storageOverride?: StorageLike | null,
  nowMs: number = Date.now()
): GoogleRedirectContext | null {
  const portalMode: GoogleRedirectPortalMode =
    input.portalMode && VALID_PORTAL_MODES.has(input.portalMode)
      ? input.portalMode
      : 'institute';
  const instituteTab: GoogleRedirectInstituteRole =
    input.instituteTab && VALID_INSTITUTE_ROLES.has(input.instituteTab)
      ? input.instituteTab
      : 'student';

  const context: GoogleRedirectContext = {
    portalMode,
    instituteTab,
    returnTo: validateSameOriginReturnPath(input.returnTo),
    programId: sanitizeOptionalQueryParam(input.programId),
    programSlug: sanitizeOptionalQueryParam(input.programSlug),
    initiatedAt: Number.isFinite(nowMs) ? nowMs : Date.now(),
  };

  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return context;

  try {
    storage.setItem(GOOGLE_REDIRECT_CONTEXT_KEY, JSON.stringify(context));
  } catch {
    // Ignore restricted/private-mode storage quota errors
  }

  return context;
}

/**
 * Restores a pending Google redirect context from sessionStorage if it is valid and
 * within its TTL window. Expired or malformed contexts are automatically cleared so
 * abandoned redirect attempts cannot affect subsequent sign-ins.
 */
export function readGoogleRedirectContext(
  storageOverride?: StorageLike | null,
  nowMs: number = Date.now()
): GoogleRedirectContext | null {
  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return null;

  try {
    const raw = storage.getItem(GOOGLE_REDIRECT_CONTEXT_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      storage.removeItem(GOOGLE_REDIRECT_CONTEXT_KEY);
      return null;
    }

    const initiatedAt = Number(parsed.initiatedAt);
    const ageMs = nowMs - initiatedAt;
    if (
      !Number.isFinite(initiatedAt) ||
      ageMs > GOOGLE_REDIRECT_CONTEXT_TTL_MS ||
      ageMs < -MAX_FUTURE_SKEW_MS
    ) {
      storage.removeItem(GOOGLE_REDIRECT_CONTEXT_KEY);
      return null;
    }

    const portalMode = parsed.portalMode as GoogleRedirectPortalMode;
    const instituteTab = parsed.instituteTab as GoogleRedirectInstituteRole;
    if (!VALID_PORTAL_MODES.has(portalMode) || !VALID_INSTITUTE_ROLES.has(instituteTab)) {
      storage.removeItem(GOOGLE_REDIRECT_CONTEXT_KEY);
      return null;
    }

    return {
      portalMode,
      instituteTab,
      returnTo: validateSameOriginReturnPath(parsed.returnTo),
      programId: sanitizeOptionalQueryParam(parsed.programId),
      programSlug: sanitizeOptionalQueryParam(parsed.programSlug),
      initiatedAt,
    };
  } catch {
    try {
      storage.removeItem(GOOGLE_REDIRECT_CONTEXT_KEY);
    } catch {
      // ignore cleanup error
    }
    return null;
  }
}

export function clearGoogleRedirectContext(storageOverride?: StorageLike | null): void {
  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(GOOGLE_REDIRECT_CONTEXT_KEY);
  } catch {
    // ignore storage cleanup errors
  }
}

/**
 * Persists a lightweight same-tab Google redirect intent (`signin`, `link`, or `reauth_disconnect`)
 * so full-page `signInWithRedirect` / `linkWithRedirect` / `reauthenticateWithRedirect` returns
 * are handled cleanly once without racing AuthContext or dropping return destinations.
 */
export function saveGoogleRedirectIntent(
  input: {
    mode: GoogleRedirectIntentMode;
    returnTo?: string | null;
    programId?: string | null;
    programSlug?: string | null;
    expectedEmail?: string | null;
  },
  storageOverride?: StorageLike | null,
  nowMs: number = Date.now()
): GoogleRedirectIntent | null {
  const mode: GoogleRedirectIntentMode = VALID_INTENT_MODES.has(input.mode) ? input.mode : 'signin';
  const intent: GoogleRedirectIntent = {
    mode,
    returnTo: validateSameOriginReturnPath(input.returnTo),
    programId: sanitizeOptionalQueryParam(input.programId),
    programSlug: sanitizeOptionalQueryParam(input.programSlug),
    expectedEmail: sanitizeOptionalQueryParam(
      typeof input.expectedEmail === 'string' ? input.expectedEmail.toLowerCase() : null,
      180
    ),
    initiatedAt: Number.isFinite(nowMs) ? nowMs : Date.now(),
  };

  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return intent;

  try {
    storage.setItem(GOOGLE_REDIRECT_INTENT_KEY, JSON.stringify(intent));
  } catch {
    // ignore storage restrictions
  }
  return intent;
}

export function readGoogleRedirectIntent(
  storageOverride?: StorageLike | null,
  nowMs: number = Date.now()
): GoogleRedirectIntent | null {
  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return null;

  try {
    const raw = storage.getItem(GOOGLE_REDIRECT_INTENT_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      storage.removeItem(GOOGLE_REDIRECT_INTENT_KEY);
      return null;
    }

    const initiatedAt = Number(parsed.initiatedAt);
    const ageMs = nowMs - initiatedAt;
    if (
      !Number.isFinite(initiatedAt) ||
      ageMs > GOOGLE_REDIRECT_CONTEXT_TTL_MS ||
      ageMs < -MAX_FUTURE_SKEW_MS
    ) {
      storage.removeItem(GOOGLE_REDIRECT_INTENT_KEY);
      return null;
    }

    const mode = parsed.mode as GoogleRedirectIntentMode;
    if (!VALID_INTENT_MODES.has(mode)) {
      storage.removeItem(GOOGLE_REDIRECT_INTENT_KEY);
      return null;
    }

    return {
      mode,
      returnTo: validateSameOriginReturnPath(parsed.returnTo),
      programId: sanitizeOptionalQueryParam(parsed.programId),
      programSlug: sanitizeOptionalQueryParam(parsed.programSlug),
      expectedEmail: sanitizeOptionalQueryParam(
        typeof parsed.expectedEmail === 'string' ? parsed.expectedEmail.toLowerCase() : null,
        180
      ),
      initiatedAt,
    };
  } catch {
    try {
      storage.removeItem(GOOGLE_REDIRECT_INTENT_KEY);
    } catch {
      // ignore cleanup error
    }
    return null;
  }
}

export function clearGoogleRedirectIntent(storageOverride?: StorageLike | null): void {
  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(GOOGLE_REDIRECT_INTENT_KEY);
  } catch {
    // ignore storage cleanup errors
  }
}

const PRESERVED_PORTAL_ERROR_PATTERNS = [
  'no active portal profile was found',
  'not registered as a school administrator',
  'not registered as an affiliated school administrator',
  'not registered as staff',
  'account is currently disabled',
  'account is suspended',
  'account is banned',
  'has not been connected to an existing student account',
  'has not yet been connected to an existing jaystarbliss account',
  'not connected to a student account',
  'does not match the verified email on your student profile',
  'already linked to another account',
  'already connected to your',
  'currently unavailable. please contact the platform administrator',
  'google account email is not verified',
  'temporary activation password has expired',
];

/**
 * Translates Firebase Auth / Google OAuth redirect errors and portal verification
 * errors into clear, safe user-facing messages without exposing internal details.
 */
export function mapGoogleRedirectAuthError(error: unknown): string {
  const rawCode = String((error as any)?.code || '')
    .toLowerCase()
    .trim();
  const rawMessage = String(
    (error as any)?.message || (typeof error === 'string' ? error : '')
  ).trim();
  const lowerMessage = rawMessage.toLowerCase();

  // Preserve explicit Jaystarbliss portal authorization / account-status messages
  if (rawMessage && PRESERVED_PORTAL_ERROR_PATTERNS.some((p) => lowerMessage.includes(p))) {
    return rawMessage;
  }

  // User cancelled Google sign-in
  if (
    rawCode === 'auth/redirect-cancelled-by-user' ||
    rawCode === 'auth/popup-closed-by-user' ||
    rawCode === 'auth/cancelled-popup-request' ||
    rawCode === 'auth/user-cancelled' ||
    lowerMessage.includes('redirect-cancelled-by-user') ||
    lowerMessage.includes('user cancelled')
  ) {
    return 'Google sign-in was cancelled. You can try again whenever you are ready.';
  }

  // Domain not allowlisted in Firebase Auth
  if (
    rawCode === 'auth/unauthorized-domain' ||
    lowerMessage.includes('unauthorized-domain')
  ) {
    return 'Google sign-in is not authorized for this website domain yet. Please sign in with your email and password or contact support.';
  }

  // Misconfigured OAuth client, provider disabled, or redirect URI mismatch
  if (
    rawCode === 'auth/operation-not-allowed' ||
    rawCode === 'auth/configuration-not-found' ||
    rawCode === 'auth/invalid-oauth-client-id' ||
    rawCode === 'auth/invalid-continue-uri' ||
    rawCode === 'auth/unauthorized-continue-uri' ||
    rawCode === 'auth/operation-not-supported-in-this-environment' ||
    lowerMessage.includes('redirect_uri_mismatch') ||
    lowerMessage.includes('operation-not-allowed')
  ) {
    return 'Google sign-in is temporarily unavailable due to an authentication configuration issue. Please use your email and password or contact support.';
  }

  // Pending redirect operation collision
  if (rawCode === 'auth/redirect-operation-pending') {
    return 'A Google sign-in attempt is already in progress. Please wait a moment and try again.';
  }

  // Account exists with another sign-in provider
  if (rawCode === 'auth/account-exists-with-different-credential') {
    return 'An account already exists for this email address using a different sign-in method. Please sign in with your email and password.';
  }

  // Credential or email already linked to a different Firebase Auth UID
  if (rawCode === 'auth/credential-already-in-use' || rawCode === 'auth/email-already-in-use') {
    return 'This Google account is already linked to another existing account. Sign in with that account directly or contact an administrator if you need help.';
  }

  // Provider already linked to the current Firebase Auth UID
  if (rawCode === 'auth/provider-already-linked') {
    return 'This Google account is already connected to your account.';
  }

  // Invalid or expired OAuth credential
  if (rawCode === 'auth/invalid-credential') {
    return 'Your Google sign-in credential could not be verified or has expired. Please try again.';
  }

  // Recent authentication required for sensitive account change
  if (rawCode === 'auth/requires-recent-login') {
    return 'For your security, please sign in again before completing this Google account change.';
  }

  // Network connectivity failures
  if (rawCode === 'auth/network-request-failed') {
    return 'Unable to connect to Google sign-in. Please check your internet connection and try again.';
  }

  // Account disabled in Firebase Auth
  if (rawCode === 'auth/user-disabled') {
    return 'This account is currently disabled or suspended. Please contact your administrator.';
  }

  // Internal OAuth / redirect handler error (e.g. redirect URI mismatch or blocked storage)
  if (rawCode === 'auth/internal-error' || rawCode === 'auth/missing-initial-state') {
    return 'Google sign-in could not be completed. Ensure cookies are enabled in your browser and try again, or sign in with email and password.';
  }

  return getFriendlyErrorMessage(
    error,
    'Google sign-in could not be completed. Please try again or use your email and password.'
  );
}
