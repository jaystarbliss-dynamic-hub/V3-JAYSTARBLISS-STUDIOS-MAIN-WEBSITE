/**
 * Jaystarbliss Studios — Consolidated Branded Password Reset Service
 *
 * Single canonical server implementation used by both `auth-password-reset.ts`
 * and `send-client-email.ts` (`action === "password_reset"`).
 *
 * Security & Reliability Guarantees:
 *  - Rejects synthetic student auth accounts (`*.firebaseapp.com`, `.local`) without emailing them
 *  - Non-enumerating public responses (never leaks whether a real email exists)
 *  - Sliding-window per-email and per-IP rate limiting via `emailRateLimits`
 *  - Generates real Firebase Auth reset link and rewrites it onto branded `/reset-password?mode=resetPassword&oobCode=...`
 *  - Sends branded email via Resend FIRST (Priority P0)
 *  - Returns `fallback: true` ONLY on genuine Resend/config delivery failure so clients NEVER double-send
 *  - NEVER logs or persists `oobCode` or `resetLink`
 */

import { createHash } from "node:crypto";
import { adminAuth, adminDb, hasAdminDb } from "./firebase-admin.ts";
import {
  buildBrandedPasswordResetUrl,
  RESEND_CONFIG,
  sendPasswordResetEmailResend,
  type EmailDeliveryDbLike,
} from "./email.ts";
import {
  isSyntheticOrPlaceholderEmail,
  validateDeliverableRecipientEmail,
} from "./email-recipient-resolver.ts";
import { checkEmailRateLimit } from "./email-quota.ts";

export interface PasswordResetRequestInput {
  email: string;
  requesterIp?: string | null;
  publicAppUrl?: string;
  /** Testing/dependency injection overrides */
  adminAuthOverride?: {
    getUserByEmail: (email: string) => Promise<{ uid: string; displayName?: string | null; email?: string | null }>;
    generatePasswordResetLink: (email: string, actionCodeSettings?: { url: string; handleCodeInApp?: boolean }) => Promise<string>;
  } | null;
  dbOverride?: EmailDeliveryDbLike | null;
  fetchImpl?: typeof fetch;
}

export interface PasswordResetRequestResult {
  httpStatus: number;
  ok: boolean;
  accepted: boolean;
  /**
   * True ONLY when Resend could not deliver for an existing real account
   * (e.g. RESEND_API_KEY missing or Resend rejected). Frontend must ONLY
   * fall back to Firebase's client `sendPasswordResetEmail()` when `fallback === true`.
   */
  fallback: boolean;
  rateLimited?: boolean;
  retryAfterSeconds?: number;
  message: string;
}

const GENERIC_SUCCESS_MESSAGE =
  "If an account with that email exists, a branded password reset link has been sent to your inbox.";

function sha256Short(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 24);
}

export async function requestBrandedPasswordReset(
  input: PasswordResetRequestInput
): Promise<PasswordResetRequestResult> {
  const rawEmail = String(input.email || "").trim().toLowerCase();
  if (!rawEmail) {
    return {
      httpStatus: 400,
      ok: false,
      accepted: false,
      fallback: false,
      message: "Please enter a valid email address.",
    };
  }

  // Explicitly block synthetic student login accounts without triggering Firebase/Resend mail
  if (isSyntheticOrPlaceholderEmail(rawEmail)) {
    return {
      httpStatus: 200,
      ok: true,
      accepted: false,
      fallback: false,
      message:
        "This looks like a portal student login ID rather than a personal email address. Please ask your parent/guardian, school administrator, or Jaystarbliss support to reset your portal password.",
    };
  }

  const emailCheck = validateDeliverableRecipientEmail(rawEmail);
  if (!emailCheck.valid || !emailCheck.normalized) {
    return {
      httpStatus: 400,
      ok: false,
      accepted: false,
      fallback: false,
      message: "Please enter a valid email address.",
    };
  }

  const normalizedEmail = emailCheck.normalized;
  const db =
    input.dbOverride !== undefined
      ? input.dbOverride
      : hasAdminDb()
      ? (adminDb as unknown as EmailDeliveryDbLike)
      : null;

  // Enforce per-email and per-IP sliding-window rate limits (3 requests per 15 min per email, 10 per IP)
  if (db) {
    const emailRate = await checkEmailRateLimit(
      db,
      `pw_reset_email_${sha256Short(normalizedEmail)}`,
      {
        windowSeconds: 900,
        maxRequests: 3,
      }
    );
    if (!emailRate.allowed) {
      return {
        httpStatus: 429,
        ok: false,
        accepted: false,
        fallback: false,
        rateLimited: true,
        retryAfterSeconds: emailRate.retryAfterSeconds,
        message: "Too many password reset requests for this email. Please wait a few minutes and check your inbox or spam folder.",
      };
    }

    const cleanIp = String(input.requesterIp || "").split(",")[0]?.trim();
    if (cleanIp && cleanIp !== "unknown") {
      const ipRate = await checkEmailRateLimit(
        db,
        `pw_reset_ip_${sha256Short(cleanIp)}`,
        {
          windowSeconds: 900,
          maxRequests: 10,
        }
      );
      if (!ipRate.allowed) {
        return {
          httpStatus: 429,
          ok: false,
          accepted: false,
          fallback: false,
          rateLimited: true,
          retryAfterSeconds: ipRate.retryAfterSeconds,
          message: "Too many password reset attempts from this network. Please try again in a few minutes.",
        };
      }
    }
  }

  const authService = input.adminAuthOverride !== undefined ? input.adminAuthOverride : adminAuth;
  if (!authService) {
    return {
      httpStatus: 503,
      ok: false,
      accepted: false,
      fallback: true,
      message: "Password reset service is temporarily unavailable.",
    };
  }

  // Look up user in Firebase Auth without revealing non-existence to callers
  let userRecord: { uid: string; displayName?: string | null; email?: string | null } | null = null;
  try {
    userRecord = await authService.getUserByEmail(normalizedEmail);
  } catch (err: any) {
    const code = String(err?.code || "");
    if (code === "auth/user-not-found" || code === "auth/invalid-email") {
      // Non-enumerating response; NEVER tell client to fallback when user doesn't exist
      return {
        httpStatus: 200,
        ok: true,
        accepted: false,
        fallback: false,
        message: GENERIC_SUCCESS_MESSAGE,
      };
    }
    return {
      httpStatus: 503,
      ok: false,
      accepted: false,
      fallback: true,
      message: "Unable to verify password reset eligibility right now.",
    };
  }

  // Resolve display name from Firestore profile if missing on Auth record
  let recipientName = String(userRecord.displayName || "").trim();
  if (!recipientName && db) {
    try {
      const userDoc = await db.collection("users").doc(userRecord.uid).get();
      if (userDoc?.exists) {
        const d = userDoc.data() || {};
        recipientName = String(d.name || d.fullName || d.displayName || "").trim();
      }
    } catch {
      // Non-critical lookup
    }
  }

  // Generate real Firebase Auth password reset link and convert to branded `/reset-password` URL
  const appBase = String(input.publicAppUrl || RESEND_CONFIG.publicAppUrl).replace(/\/+$/, "");
  let brandedResetLink: string;
  try {
    const firebaseLink = await authService.generatePasswordResetLink(normalizedEmail, {
      url: `${appBase}/reset-password`,
      handleCodeInApp: false,
    });
    brandedResetLink = buildBrandedPasswordResetUrl(firebaseLink, appBase);
  } catch (err: any) {
    console.error("[PasswordReset] Failed to generate Firebase reset link:", err?.code || err?.message);
    return {
      httpStatus: 503,
      ok: false,
      accepted: false,
      fallback: true,
      message: "Could not generate a password reset link at this moment.",
    };
  }

  // Send branded email via Resend FIRST (never logging resetLink or oobCode)
  const emailRes = await sendPasswordResetEmailResend({
    to: normalizedEmail,
    resetLink: brandedResetLink,
    recipientName: recipientName || undefined,
    recipientUid: userRecord.uid,
    fetchImpl: input.fetchImpl,
    dbOverride: db,
  });

  if (emailRes.accepted) {
    return {
      httpStatus: 200,
      ok: true,
      accepted: true,
      fallback: false,
      message: GENERIC_SUCCESS_MESSAGE,
    };
  }

  // Resend failed/unconfigured — instruct frontend explicitly to fall back to Firebase's native reset email
  return {
    httpStatus: 503,
    ok: false,
    accepted: false,
    fallback: true,
    message: emailRes.error || "Branded email delivery is temporarily unavailable.",
  };
}
