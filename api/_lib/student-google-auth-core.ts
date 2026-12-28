/**
 * Pure domain logic for Student Google Sign-In & Account Linking.
 * Zero Firebase Runtime / DOM dependencies so every security invariant can be
 * shared between backend verification functions, UI components, and unit tests.
 */

export const STUDENT_GOOGLE_ERROR_MESSAGES = {
  NOT_CONNECTED:
    "This Google account has not been connected to an existing student account yet. Please sign in using your current login details and connect your Google account from your profile first.",
  EMAIL_MISMATCH:
    "The Google email you selected does not match the verified email on your student profile.",
  UNVERIFIED_GOOGLE_EMAIL:
    "Your Google account email is not verified. Please use a verified Google account.",
  PROFILE_EMAIL_UNVERIFIED:
    "Please add and verify your email address on your student profile before connecting Google.",
  ALREADY_LINKED_TO_SELF:
    "This Google account is already connected to your student account.",
  ALREADY_LINKED_TO_OTHER:
    "This Google account is already linked to another account. Please use a different Google account or contact support.",
  NOT_A_STUDENT_ACCOUNT:
    "This Google account is not connected to a student account. Please sign in using your assigned portal tab.",
  ACCOUNT_RESTRICTED:
    "Your account is currently unavailable. Please contact the platform administrator.",
  CONNECTION_UNAVAILABLE:
    "We couldn't connect your Google account. Please try again or contact support.",
  ONLY_SIGN_IN_METHOD:
    "Google is currently your only sign-in method. Please set a password or confirm your student access credentials before disconnecting Google.",
  RECENT_AUTH_REQUIRED:
    "For your security, please sign in again before disconnecting your Google account.",
  DUPLICATE_EMAIL:
    "This email address is already registered to another account. Please use a different email address.",
} as const;

export const ALLOWED_STUDENT_ROLES = new Set([
  "STUDENT",
  "INDIVIDUAL_STUDENT",
  "INDIVIDUALSTUDENT",
  "SCHOLAR",
  "CADET",
]);

export const BLOCKED_ACCOUNT_STATUSES = new Set([
  "SUSPENDED",
  "BANNED",
  "DISABLED",
  "DEACTIVATED",
  "DELETED",
  "REJECTED",
]);

export function normalizeStudentEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function isSyntheticLocalEmail(raw: unknown): boolean {
  const clean = normalizeStudentEmail(raw);
  if (!clean) return false;
  return (
    clean.endsWith(".local") ||
    clean.endsWith("@jbs-portal.local") ||
    clean.endsWith("@jaystarbliss.local") ||
    clean.endsWith("@student.jaystarbliss.local")
  );
}

export function isValidRealStudentEmail(raw: unknown): boolean {
  const clean = normalizeStudentEmail(raw);
  if (!clean || clean.length > 160) return false;
  if (isSyntheticLocalEmail(clean)) return false;
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(clean);
}

export function isCanonicalStudentRole(role: unknown): boolean {
  const upper = String(role ?? "").trim().toUpperCase();
  if (!upper) return false;
  if (
    upper.includes("ADMIN") ||
    upper === "PARENT" ||
    upper === "SCHOOL" ||
    upper === "SCHOOL_ADMIN" ||
    upper === "STAFF" ||
    upper === "TUTOR" ||
    upper === "INSTRUCTOR" ||
    upper === "FACULTY"
  ) {
    return false;
  }
  return ALLOWED_STUDENT_ROLES.has(upper);
}

export function isAccountBlockedOrDisabled(
  records: Array<Record<string, any> | null | undefined>,
  authDisabled = false
): boolean {
  if (authDisabled) return true;
  for (const rec of records) {
    if (!rec || typeof rec !== "object") continue;
    const status = String(rec.accountStatus || rec.status || "").trim().toUpperCase();
    if (status && BLOCKED_ACCOUNT_STATUSES.has(status)) {
      return true;
    }
    if (rec.disabled === true || rec.suspended === true || rec.banned === true) {
      return true;
    }
  }
  return false;
}

export interface ProviderInfoLike {
  providerId?: string | null;
  email?: string | null;
  uid?: string | null;
}

export interface StudentLinkEvaluationInput {
  authUid: string;
  authEmail?: string | null;
  authEmailVerified?: boolean;
  authDisabled?: boolean;
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
}

export interface StudentEmailState {
  profileEmail: string;
  isVerified: boolean;
  verificationSource: "firebase_auth" | "profile_otp" | "none";
  pendingEmail: string | null;
}

/**
 * Resolves the canonical real (non-.local) student email and whether ownership
 * of that email has been verified.
 */
export function resolveCanonicalStudentEmailState(input: {
  authEmail?: string | null;
  authEmailVerified?: boolean;
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
}): StudentEmailState {
  const userDoc = input.userDoc || {};
  const studentDoc = input.studentDoc || {};

  const candidates = [
    userDoc.verifiedProfileEmail,
    studentDoc.verifiedProfileEmail,
    userDoc.email,
    studentDoc.email,
    input.authEmail,
  ]
    .map((v) => normalizeStudentEmail(v))
    .filter((v) => isValidRealStudentEmail(v));

  const profileEmail = candidates[0] || "";
  const pendingEmailRaw = normalizeStudentEmail(
    userDoc.emailVerificationPending || studentDoc.emailVerificationPending || ""
  );
  const pendingEmail = isValidRealStudentEmail(pendingEmailRaw) ? pendingEmailRaw : null;

  if (!profileEmail) {
    return {
      profileEmail: "",
      isVerified: false,
      verificationSource: "none",
      pendingEmail,
    };
  }

  const normalizedAuthEmail = normalizeStudentEmail(input.authEmail);
  if (
    input.authEmailVerified === true &&
    normalizedAuthEmail &&
    normalizedAuthEmail === profileEmail
  ) {
    return {
      profileEmail,
      isVerified: true,
      verificationSource: "firebase_auth",
      pendingEmail: pendingEmail && pendingEmail !== profileEmail ? pendingEmail : null,
    };
  }

  const verifiedUserEmail = normalizeStudentEmail(userDoc.verifiedProfileEmail);
  const verifiedStudentEmail = normalizeStudentEmail(studentDoc.verifiedProfileEmail);
  if (
    (userDoc.profileEmailVerified === true && verifiedUserEmail === profileEmail) ||
    (studentDoc.profileEmailVerified === true && verifiedStudentEmail === profileEmail)
  ) {
    return {
      profileEmail,
      isVerified: true,
      verificationSource: "profile_otp",
      pendingEmail: pendingEmail && pendingEmail !== profileEmail ? pendingEmail : null,
    };
  }

  return {
    profileEmail,
    isVerified: false,
    verificationSource: "none",
    pendingEmail,
  };
}

/**
 * Determines whether a student has at least one usable non-Google sign-in method
 * (email/password provider OR username + issued access code / password hash) so
 * disconnecting Google can never lock the student out of their account.
 */
export function studentHasAlternativeSignInMethod(input: {
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
}): boolean {
  const providers = Array.isArray(input.providerData) ? input.providerData : [];
  if (providers.some((p) => String(p?.providerId || "") === "password")) {
    return true;
  }

  const docs = [input.studentDoc, input.userDoc].filter(Boolean) as Array<Record<string, any>>;
  for (const d of docs) {
    const hasUsername = Boolean(
      String(d.username || d.studentUsername || d.loginUsername || "").trim()
    );
    const hasCredential = Boolean(
      String(
        d.accessCodeHash ||
          d.accessCode ||
          d.passcode ||
          d.code ||
          d.passwordHash ||
          d.customPasswordHash ||
          ""
      ).trim()
    );
    if (hasUsername && hasCredential) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a newly linked Google provider on an authenticated student account
 * satisfies all identity checks before persisting connection metadata.
 */
export function validateGoogleLinkIdentity(input: {
  verifiedProfileEmail: string;
  profileEmailIsVerified: boolean;
  googleProviderEmail: string;
  googleEmailVerified: boolean;
}): { ok: true; googleEmail: string } | { ok: false; code: string; error: string } {
  const expectedEmail = normalizeStudentEmail(input.verifiedProfileEmail);
  const googleEmail = normalizeStudentEmail(input.googleProviderEmail);

  if (!input.profileEmailIsVerified || !isValidRealStudentEmail(expectedEmail)) {
    return {
      ok: false,
      code: "PROFILE_EMAIL_UNVERIFIED",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.PROFILE_EMAIL_UNVERIFIED,
    };
  }

  if (!input.googleEmailVerified || !isValidRealStudentEmail(googleEmail)) {
    return {
      ok: false,
      code: "UNVERIFIED_GOOGLE_EMAIL",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.UNVERIFIED_GOOGLE_EMAIL,
    };
  }

  if (googleEmail !== expectedEmail) {
    return {
      ok: false,
      code: "EMAIL_MISMATCH",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.EMAIL_MISMATCH,
    };
  }

  return { ok: true, googleEmail };
}

/**
 * Evaluates a Google sign-in attempt on the Student login tab.
 * Enforces:
 *   1. Verified Google email.
 *   2. Existing authoritative student account (never creates new profiles or auto-links by email).
 *   3. Explicit prior Google connection (`googleAuthLinked === true`) so Firebase default email-matching
 *      cannot silently bypass the profile-linking requirement.
 *   4. Strict student role check (parents, tutors, staff, schools, admins are denied student portal access).
 *   5. Account status / restriction enforcement.
 *   6. Safe orphan-user cleanup instruction when Firebase Auth created a brand-new unlinked Auth user.
 */
export function evaluateStudentGoogleLogin(input: {
  uid: string;
  tokenEmail?: string | null;
  tokenEmailVerified?: boolean;
  authDisabled?: boolean;
  authCreationTime?: string | null;
  authLastSignInTime?: string | null;
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  nowMs?: number;
}):
  | {
      allowed: true;
      studentDocId: string;
      googleEmail: string;
    }
  | {
      allowed: false;
      code:
        | "UNVERIFIED_GOOGLE_EMAIL"
        | "GOOGLE_NOT_CONNECTED"
        | "NOT_A_STUDENT_ACCOUNT"
        | "ACCOUNT_RESTRICTED";
      error: string;
      shouldDeleteOrphanAuthUser: boolean;
      shouldUnlinkSilentGoogleProvider: boolean;
    } {
  const providers = Array.isArray(input.providerData) ? input.providerData : [];
  const googleEntry = providers.find((p) => String(p?.providerId || "") === "google.com");
  const hasOnlyGoogleProvider =
    providers.length > 0 && providers.every((p) => String(p?.providerId || "") === "google.com");
  const googleEmail = normalizeStudentEmail(googleEntry?.email || input.tokenEmail);

  const hasUserDoc = Boolean(input.userDoc && Object.keys(input.userDoc).length > 0);
  const hasStudentDoc = Boolean(input.studentDoc && Object.keys(input.studentDoc).length > 0);

  // Case 1: Completely unrecognised Firebase Auth user (no users/{uid} and no linked student doc)
  if (!hasUserDoc && !hasStudentDoc) {
    const createdMs = input.authCreationTime ? Date.parse(input.authCreationTime) : NaN;
    const nowMs = typeof input.nowMs === "number" ? input.nowMs : Date.now();
    const isFreshlyCreated = Number.isFinite(createdMs) && Math.abs(nowMs - createdMs) <= 5 * 60 * 1000;
    const creationMatchesSignIn =
      Boolean(input.authCreationTime) &&
      Boolean(input.authLastSignInTime) &&
      input.authCreationTime === input.authLastSignInTime;

    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.NOT_CONNECTED,
      // Delete ONLY when confirmed to be a freshly created Google-only orphan with zero Firestore profile
      shouldDeleteOrphanAuthUser: hasOnlyGoogleProvider && (isFreshlyCreated || creationMatchesSignIn),
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case 2: Existing account exists, check authoritative role strictly
  const rawRole = String(input.userDoc?.role || (hasStudentDoc ? "STUDENT" : "")).trim().toUpperCase();
  if (!isCanonicalStudentRole(rawRole)) {
    return {
      allowed: false,
      code: "NOT_A_STUDENT_ACCOUNT",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.NOT_A_STUDENT_ACCOUNT,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case 3: Account status check (suspended / banned / disabled)
  if (isAccountBlockedOrDisabled([input.userDoc, input.studentDoc], Boolean(input.authDisabled))) {
    return {
      allowed: false,
      code: "ACCOUNT_RESTRICTED",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.ACCOUNT_RESTRICTED,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case 4: Verify Google email is verified
  if (!input.tokenEmailVerified || !isValidRealStudentEmail(googleEmail)) {
    return {
      allowed: false,
      code: "UNVERIFIED_GOOGLE_EMAIL",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.UNVERIFIED_GOOGLE_EMAIL,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case 5: Confirm Google was explicitly linked to this student account (prevent silent auto-merge)
  const explicitlyLinked =
    input.userDoc?.googleAuthLinked === true || input.studentDoc?.googleAuthLinked === true;
  if (!explicitlyLinked || !googleEntry) {
    const hasPasswordProvider = providers.some((p) => String(p?.providerId || "") === "password");
    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.NOT_CONNECTED,
      shouldDeleteOrphanAuthUser: false,
      // If Firebase's "one account per email" silently attached Google onto a password account that never opted in, unlink Google cleanly
      shouldUnlinkSilentGoogleProvider: Boolean(googleEntry) && hasPasswordProvider,
    };
  }

  // Case 6: Confirm linked Google email matches stored verified Google email if recorded
  const recordedGoogleEmail = normalizeStudentEmail(
    input.userDoc?.googleEmail || input.studentDoc?.googleEmail || ""
  );
  if (recordedGoogleEmail && recordedGoogleEmail !== googleEmail) {
    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.NOT_CONNECTED,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  const studentDocId = String(
    input.studentDoc?.id || input.userDoc?.studentDocId || input.uid
  ).trim();

  return {
    allowed: true,
    studentDocId,
    googleEmail,
  };
}

/**
 * Checks whether an authenticated student can safely disconnect Google.
 */
export function evaluateGoogleDisconnect(input: {
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  authTimeSeconds?: number | null;
  nowSeconds?: number;
  maxRecentAuthSeconds?: number;
}): { allowed: true } | { allowed: false; code: string; error: string } {
  const providers = Array.isArray(input.providerData) ? input.providerData : [];
  const hasGoogle = providers.some((p) => String(p?.providerId || "") === "google.com");

  if (!hasGoogle && input.userDoc?.googleAuthLinked !== true && input.studentDoc?.googleAuthLinked !== true) {
    return {
      allowed: false,
      code: "NOT_CONNECTED",
      error: "No Google account is currently connected to your profile.",
    };
  }

  // Require recent authentication (default: within last 15 minutes)
  const maxAge = input.maxRecentAuthSeconds ?? 15 * 60;
  const nowSec = typeof input.nowSeconds === "number" ? input.nowSeconds : Math.floor(Date.now() / 1000);
  if (typeof input.authTimeSeconds === "number" && Number.isFinite(input.authTimeSeconds)) {
    if (nowSec - input.authTimeSeconds > maxAge) {
      return {
        allowed: false,
        code: "RECENT_AUTH_REQUIRED",
        error: STUDENT_GOOGLE_ERROR_MESSAGES.RECENT_AUTH_REQUIRED,
      };
    }
  }

  const hasAlternative = studentHasAlternativeSignInMethod({
    providerData: providers,
    userDoc: input.userDoc,
    studentDoc: input.studentDoc,
  });

  if (!hasAlternative) {
    return {
      allowed: false,
      code: "ONLY_SIGN_IN_METHOD",
      error: STUDENT_GOOGLE_ERROR_MESSAGES.ONLY_SIGN_IN_METHOD,
    };
  }

  return { allowed: true };
}
