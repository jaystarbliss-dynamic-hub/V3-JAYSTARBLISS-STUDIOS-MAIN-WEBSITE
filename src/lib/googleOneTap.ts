/**
 * Official Google Identity Services (Google One Tap) client loader & lifecycle manager.
 *
 * Security & UX guarantees:
 * - Loads `https://accounts.google.com/gsi/client` lazily only when `VITE_GOOGLE_CLIENT_ID` is set.
 * - Uses FedCM (`use_fedcm_for_prompt: true`) and cryptographic per-prompt nonces.
 * - Explicitly calls `disableAutoSelect()` + `cancel()` on logout so signed-out users never hit
 *   an auto-login loop and are NEVER signed out of their Google / Gmail session.
 * - Respects user dismissal cooldown during the active browser session.
 */

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: Record<string, unknown>) => void;
          prompt: (listener?: (notification: GoogleOneTapNotification) => void) => void;
          cancel: () => void;
          disableAutoSelect: () => void;
          revoke?: (hint: string, callback: () => void) => void;
        };
      };
    };
  }
}

export interface GoogleOneTapNotification {
  isDisplayMoment?: () => boolean;
  isDisplayed?: () => boolean;
  isNotDisplayed?: () => boolean;
  getNotDisplayedReason?: () => string;
  isSkippedMoment?: () => boolean;
  getSkippedReason?: () => string;
  isDismissedMoment?: () => boolean;
  getDismissedReason?: () => string;
}

const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const SUPPRESS_AUTO_SELECT_KEY = "jbs_google_onetap_suppressed_until";
const DISMISSED_SESSION_KEY = "jbs_google_onetap_dismissed_session";
const LOGOUT_SUPPRESS_WINDOW_MS = 10 * 60 * 1000; // 10 minutes after explicit logout

let gsiScriptPromise: Promise<boolean> | null = null;

export function getGoogleOneTapClientId(): string {
  try {
    const raw =
      typeof import.meta !== "undefined"
        ? (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID
        : "";
    return String(raw || "").trim();
  } catch {
    return "";
  }
}

export function isGoogleOneTapConfigured(): boolean {
  return Boolean(getGoogleOneTapClientId());
}

function generateCryptoNonce(): string {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function isAutoSelectSuppressed(): boolean {
  try {
    const raw = localStorage.getItem(SUPPRESS_AUTO_SELECT_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (Number.isFinite(until) && Date.now() < until) {
      return true;
    }
    localStorage.removeItem(SUPPRESS_AUTO_SELECT_KEY);
  } catch {
    // ignore storage restrictions
  }
  return false;
}

function wasDismissedThisSession(): boolean {
  try {
    return sessionStorage.getItem(DISMISSED_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function markDismissedThisSession(): void {
  try {
    sessionStorage.setItem(DISMISSED_SESSION_KEY, "1");
  } catch {
    // ignore storage restrictions
  }
}

export function clearOneTapSuppressionOnLogin(): void {
  try {
    localStorage.removeItem(SUPPRESS_AUTO_SELECT_KEY);
    sessionStorage.removeItem(DISMISSED_SESSION_KEY);
  } catch {
    // ignore storage restrictions
  }
}

/**
 * Called on explicit logout (and inactivity timeout) to prevent Google One Tap
 * from immediately auto-signing the user back in, without signing them out of Google/Gmail.
 */
export function suppressGoogleOneTapAutoSelect(): void {
  try {
    localStorage.setItem(
      SUPPRESS_AUTO_SELECT_KEY,
      String(Date.now() + LOGOUT_SUPPRESS_WINDOW_MS)
    );
  } catch {
    // ignore storage restrictions
  }
  try {
    window.google?.accounts?.id?.disableAutoSelect?.();
    window.google?.accounts?.id?.cancel?.();
  } catch {
    // ignore if GSI script is not loaded
  }
}

export function cancelGoogleOneTap(): void {
  try {
    window.google?.accounts?.id?.cancel?.();
  } catch {
    // ignore
  }
}

function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(true);
  }
  if (gsiScriptPromise) {
    return gsiScriptPromise;
  }

  gsiScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GSI_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (window.google?.accounts?.id) {
        resolve(true);
        return;
      }
      existing.addEventListener("load", () => resolve(Boolean(window.google?.accounts?.id)), {
        once: true,
      });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => {
      gsiScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gsiScriptPromise;
}

export interface GoogleOneTapInitOptions {
  onCredential: (credential: string, nonce: string) => Promise<void> | void;
  onPromptUnavailable?: (reason: string) => void;
  allowAutoSelect?: boolean;
}

/**
 * Initializes and prompts Google One Tap cleanly on the unified login page.
 * Returns a cleanup callback that cancels the prompt on unmount or manual sign-in.
 */
export async function initializeAndPromptGoogleOneTap(
  options: GoogleOneTapInitOptions
): Promise<() => void> {
  const clientId = getGoogleOneTapClientId();
  if (!clientId) {
    options.onPromptUnavailable?.("not_configured");
    return () => undefined;
  }

  if (wasDismissedThisSession()) {
    options.onPromptUnavailable?.("dismissed_this_session");
    return () => undefined;
  }

  const loaded = await loadGoogleIdentityScript();
  if (!loaded || !window.google?.accounts?.id) {
    options.onPromptUnavailable?.("script_unavailable");
    return () => undefined;
  }

  let cancelled = false;
  const nonce = generateCryptoNonce();
  const suppressed = isAutoSelectSuppressed();
  const effectiveAutoSelect = Boolean(options.allowAutoSelect) && !suppressed;

  try {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (response: { credential?: string }) => {
        if (cancelled) return;
        const credential = String(response?.credential || "").trim();
        if (credential) {
          void options.onCredential(credential, nonce);
        }
      },
      nonce,
      auto_select: effectiveAutoSelect,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      itp_support: true,
      context: "signin",
    });

    if (suppressed) {
      window.google.accounts.id.disableAutoSelect();
    }

    window.google.accounts.id.prompt((notification) => {
      if (cancelled) return;
      if (notification?.isDismissedMoment?.()) {
        const reason = notification.getDismissedReason?.() || "dismissed";
        if (reason !== "credential_returned") {
          markDismissedThisSession();
        }
      } else if (notification?.isNotDisplayed?.()) {
        options.onPromptUnavailable?.(notification.getNotDisplayedReason?.() || "not_displayed");
      } else if (notification?.isSkippedMoment?.()) {
        options.onPromptUnavailable?.(notification.getSkippedReason?.() || "skipped");
      }
    });
  } catch {
    options.onPromptUnavailable?.("init_failed");
  }

  return () => {
    cancelled = true;
    cancelGoogleOneTap();
  };
}
