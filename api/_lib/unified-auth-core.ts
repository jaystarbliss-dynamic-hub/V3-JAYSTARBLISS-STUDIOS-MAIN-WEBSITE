/**
 * Pure, framework-agnostic domain engine for Jaystarbliss Dynamic Hub
 * Unified Authentication, Role & Workspace Resolution, and Credential Routing.
 *
 * Zero Firebase Runtime / DOM dependencies so every authorization, identity,
 * and multi-workspace invariant can be shared between backend Netlify Functions,
 * the frontend AuthContext, and automated unit tests.
 */

import {
  BLOCKED_ACCOUNT_STATUSES,
  isAccountBlockedOrDisabled,
  isCanonicalStudentRole,
  isSyntheticLocalEmail,
  isValidRealStudentEmail,
  normalizeStudentEmail,
  studentHasAlternativeSignInMethod,
  type ProviderInfoLike,
} from "./student-google-auth-core";

export type WorkspaceType = "admin" | "school" | "staff" | "parent" | "student";

export interface AuthorizedWorkspace {
  id: string;
  type: WorkspaceType;
  role: string;
  label: string;
  description: string;
  route: string;
  schoolId?: string;
  schoolName?: string;
  studentDocId?: string;
  studentUsername?: string;
  studentClass?: string;
  studentRegistrationType?: "individual" | "school" | "parent";
  isRestrictedIndividual?: boolean;
}

export interface UnifiedAccountResolutionInput {
  uid: string;
  authEmail?: string | null;
  authDisplayName?: string | null;
  authDisabled?: boolean;
  providerData?: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: (Record<string, any> & { id?: string }) | null;
  parentDoc?: Record<string, any> | null;
  tutorDoc?: Record<string, any> | null;
  staffDoc?: Record<string, any> | null;
  schoolDoc?: (Record<string, any> & { id?: string }) | null;
}

export interface UnifiedAccountResolutionResult {
  ok: boolean;
  code?: "NO_ACCOUNT" | "ACCOUNT_RESTRICTED" | "NO_AUTHORIZED_WORKSPACE" | "TEMP_PASSWORD_EXPIRED";
  error?: string;
  uid: string;
  displayName: string;
  email: string;
  primaryRole: string;
  workspaces: AuthorizedWorkspace[];
  forcePasswordReset: boolean;
  tempPasswordExpiresAt: string | null;
}

export const UNIFIED_AUTH_MESSAGES = {
  GOOGLE_CONNECTED: "Your Google account has been connected successfully.",
  GOOGLE_NOT_LINKED:
    "This Google account has not yet been connected to an existing Jaystarbliss account. Sign in using your current login details first.",
  MULTIPLE_WORKSPACES: "Choose the workspace you want to continue to.",
  ACCOUNT_UNAVAILABLE:
    "Your account is currently unavailable. Please contact the platform administrator.",
  UNABLE_TO_VERIFY:
    "We could not verify your account. Please try again using another sign-in method.",
  GOOGLE_CANCELLED:
    "Google sign-in was cancelled. You can continue using your normal login details.",
  NETWORK_FAILURE:
    "Something interrupted the sign-in process. Please check your connection and try again.",
  INVALID_CREDENTIALS:
    "We could not sign you in with those details. Please check your login identifier and password or access code.",
  TEMP_PASSWORD_EXPIRED:
    "Your temporary activation password has expired. Please contact Jaystarbliss Studios administration or use Forgot password.",
} as const;

export const ADMIN_ROLE_SET = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "FINANCE_ADMIN",
  "ACADEMIC_ADMIN",
  "CONTENT_ADMIN",
  "SUPPORT_ADMIN",
  "ADMINISTRATOR",
]);

export const SCHOOL_ROLE_SET = new Set([
  "SCHOOL",
  "SCHOOL_ADMIN",
  "SCHOOLADMIN",
  "PARTNER_SCHOOL",
  "INSTITUTION",
]);

export const STAFF_ROLE_SET = new Set([
  "STAFF",
  "TUTOR",
  "INSTRUCTOR",
  "FACULTY",
  "MENTOR",
]);

export const PARENT_ROLE_SET = new Set(["PARENT", "GUARDIAN"]);

/**
 * Classifies a raw login identifier submitted on the unified login form.
 * Never determines role — only determines which credential authentication
 * mechanism should be tried first while preserving every existing credential path.
 */
export function classifyLoginIdentifier(rawIdentifier: string): {
  cleaned: string;
  isRealEmail: boolean;
  looksLikeAccessCodeCandidate: boolean;
} {
  const cleaned = String(rawIdentifier || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim();

  const lower = cleaned.toLowerCase();
  const isRealEmail = lower.includes("@") && !isSyntheticLocalEmail(lower) && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(lower);

  return {
    cleaned,
    isRealEmail,
    // Non-email identifiers (usernames, student IDs, @handles, school IDs) must go straight to access-code verification
    looksLikeAccessCodeCandidate: !isRealEmail && cleaned.length > 0,
  };
}

/**
 * Sanitizes a user-supplied post-login redirect destination against open-redirect attacks.
 * Only relative internal paths starting with a single `/` are accepted.
 */
export function sanitizeInternalReturnPath(rawPath: unknown): string | null {
  const value = String(rawPath ?? "").trim();
  if (!value) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/^\/[a-z]+:/i.test(value)) return null;
  return value;
}

/**
 * Checks whether a requested internal destination path is genuinely permitted for
 * a specific authorized workspace. Prevents a parent following a student deep link
 * from entering `/portal/student`, or an ordinary user from entering `/admin`.
 */
export function isReturnPathAllowedForWorkspace(
  returnPath: string | null | undefined,
  workspace: AuthorizedWorkspace
): boolean {
  const safe = sanitizeInternalReturnPath(returnPath);
  if (!safe) return false;
  const pathOnly = safe.split(/[?#]/)[0].toLowerCase();

  // Never bounce back onto login or register pages
  if (
    pathOnly === "/portal" ||
    pathOnly === "/login" ||
    pathOnly === "/portal/login" ||
    pathOnly === "/admin/login" ||
    pathOnly === "/register"
  ) {
    return false;
  }

  if (pathOnly.startsWith("/admin")) {
    return workspace.type === "admin";
  }
  if (pathOnly.startsWith("/portal/school")) {
    return workspace.type === "school";
  }
  if (pathOnly.startsWith("/portal/staff")) {
    return workspace.type === "staff";
  }
  if (pathOnly.startsWith("/portal/parent")) {
    return workspace.type === "parent";
  }
  if (pathOnly.startsWith("/portal/student")) {
    if (workspace.type !== "student") return false;
    if (workspace.isRestrictedIndividual && pathOnly !== "/portal/student" && !pathOnly.startsWith("/portal/student/payments") && !pathOnly.startsWith("/portal/student/billing") && !pathOnly.startsWith("/portal/student/agreements")) {
      return false;
    }
    return true;
  }
  if (pathOnly.startsWith("/coding-lab")) {
    return workspace.type === "student" && !workspace.isRestrictedIndividual;
  }
  // Allow public programme/course pages as return destinations
  if (pathOnly.startsWith("/programs") || pathOnly.startsWith("/services")) {
    return true;
  }
  return false;
}

/**
 * Collects all normalized role strings declared on a canonical user record
 * without trusting email domains or display names.
 */
function extractDeclaredRoles(userDoc?: Record<string, any> | null): string[] {
  if (!userDoc || typeof userDoc !== "object") return [];
  const roles = new Set<string>();
  const primary = String(userDoc.role || "").trim().toUpperCase();
  if (primary) roles.add(primary);

  if (Array.isArray(userDoc.roles)) {
    for (const r of userDoc.roles) {
      const upper = String(r || "").trim().toUpperCase();
      if (upper) roles.add(upper);
    }
  }
  if (Array.isArray(userDoc.additionalRoles)) {
    for (const r of userDoc.additionalRoles) {
      const upper = String(r || "").trim().toUpperCase();
      if (upper) roles.add(upper);
    }
  }
  if (userDoc.isParent === true) roles.add("PARENT");
  return Array.from(roles);
}

function isDocBlocked(doc?: Record<string, any> | null): boolean {
  if (!doc || typeof doc !== "object") return false;
  const status = String(doc.accountStatus || doc.status || "").trim().toUpperCase();
  if (status && BLOCKED_ACCOUNT_STATUSES.has(status)) return true;
  if (doc.disabled === true || doc.suspended === true || doc.banned === true) return true;
  return false;
}

/**
 * Resolves all genuinely authorized workspaces for an authenticated Firebase UID
 * strictly from authoritative Firestore records associated with that UID.
 *
 * Security guarantees:
 * - Never derives roles from email addresses or Google display names.
 * - Never grants access if the account is disabled, suspended, or banned.
 * - Preserves separation between School Administrators and School Students.
 * - Supports multi-role accounts cleanly without forcing separate accounts.
 */
export function resolveAuthorizedWorkspaces(
  input: UnifiedAccountResolutionInput
): UnifiedAccountResolutionResult {
  const userDoc = input.userDoc || null;
  const studentDoc = input.studentDoc || null;
  const parentDoc = input.parentDoc || null;
  const tutorDoc = input.tutorDoc || null;
  const staffDoc = input.staffDoc || null;
  const schoolDoc = input.schoolDoc || null;

  const hasAnyRecord = Boolean(
    (userDoc && Object.keys(userDoc).length > 0) ||
      (studentDoc && Object.keys(studentDoc).length > 0) ||
      (parentDoc && Object.keys(parentDoc).length > 0) ||
      (tutorDoc && Object.keys(tutorDoc).length > 0) ||
      (staffDoc && Object.keys(staffDoc).length > 0) ||
      (schoolDoc && Object.keys(schoolDoc).length > 0)
  );

  const resolvedEmail = (() => {
    const candidates = [
      userDoc?.verifiedProfileEmail,
      userDoc?.email,
      studentDoc?.verifiedProfileEmail,
      studentDoc?.email,
      parentDoc?.email,
      tutorDoc?.email,
      staffDoc?.email,
      schoolDoc?.contactEmail,
      schoolDoc?.email,
      input.authEmail,
    ]
      .map((v) => normalizeStudentEmail(v))
      .filter((v) => v && !isSyntheticLocalEmail(v));
    return candidates[0] || normalizeStudentEmail(input.authEmail);
  })();

  const displayName = String(
    userDoc?.fullName ||
      userDoc?.name ||
      studentDoc?.fullName ||
      studentDoc?.name ||
      parentDoc?.fullName ||
      parentDoc?.name ||
      tutorDoc?.fullName ||
      tutorDoc?.name ||
      staffDoc?.fullName ||
      staffDoc?.name ||
      schoolDoc?.contactName ||
      schoolDoc?.name ||
      input.authDisplayName ||
      (resolvedEmail && !isSyntheticLocalEmail(resolvedEmail) ? resolvedEmail.split("@")[0] : "") ||
      "Member"
  ).trim();

  if (!hasAnyRecord) {
    return {
      ok: false,
      code: "NO_ACCOUNT",
      error: UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED,
      uid: input.uid,
      displayName,
      email: resolvedEmail,
      primaryRole: "",
      workspaces: [],
      forcePasswordReset: false,
      tempPasswordExpiresAt: null,
    };
  }

  // Global account restriction check (Firebase Auth disabled OR primary users doc blocked)
  if (input.authDisabled === true || isDocBlocked(userDoc)) {
    return {
      ok: false,
      code: "ACCOUNT_RESTRICTED",
      error: UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE,
      uid: input.uid,
      displayName,
      email: resolvedEmail,
      primaryRole: String(userDoc?.role || "").toUpperCase(),
      workspaces: [],
      forcePasswordReset: false,
      tempPasswordExpiresAt: null,
    };
  }

  // Temporary activation password expiry check (e.g. newly onboarded school admins)
  const forcePasswordReset = userDoc?.forcePasswordReset === true;
  const tempPasswordExpiresAt = userDoc?.tempPasswordExpiresAt
    ? typeof userDoc.tempPasswordExpiresAt?.toDate === "function"
      ? userDoc.tempPasswordExpiresAt.toDate().toISOString()
      : String(userDoc.tempPasswordExpiresAt)
    : null;
  if (forcePasswordReset && tempPasswordExpiresAt) {
    const expMs = Date.parse(tempPasswordExpiresAt);
    if (Number.isFinite(expMs) && Date.now() > expMs) {
      return {
        ok: false,
        code: "TEMP_PASSWORD_EXPIRED",
        error: UNIFIED_AUTH_MESSAGES.TEMP_PASSWORD_EXPIRED,
        uid: input.uid,
        displayName,
        email: resolvedEmail,
        primaryRole: String(userDoc?.role || "").toUpperCase(),
        workspaces: [],
        forcePasswordReset: true,
        tempPasswordExpiresAt,
      };
    }
  }

  const declaredRoles = extractDeclaredRoles(userDoc);
  const workspaces: AuthorizedWorkspace[] = [];
  const addedTypes = new Set<WorkspaceType>();

  // 1. Platform Administrator Workspace (ONLY from authoritative users/{uid} role)
  const adminRole = declaredRoles.find((r) => ADMIN_ROLE_SET.has(r));
  if (adminRole) {
    addedTypes.add("admin");
    workspaces.push({
      id: "admin",
      type: "admin",
      role: adminRole === "ADMINISTRATOR" ? "ADMIN" : adminRole,
      label: adminRole === "SUPER_ADMIN" ? "Platform Administration" : "Admin Portal",
      description: "Manage platform operations, users, schools, programmes, and settings.",
      route: "/admin",
    });
  }

  // 2. School Administrator Workspace (strictly separated from School Students)
  const hasSchoolRole = declaredRoles.some((r) => SCHOOL_ROLE_SET.has(r));
  const schoolDocAuthorized =
    Boolean(schoolDoc && Object.keys(schoolDoc).length > 0) &&
    !isDocBlocked(schoolDoc) &&
    (String(schoolDoc?.adminUid || "") === input.uid ||
      String(schoolDoc?.userId || "") === input.uid ||
      hasSchoolRole);
  if ((hasSchoolRole || schoolDocAuthorized) && !addedTypes.has("school")) {
    const resolvedSchoolId = String(
      schoolDoc?.id || userDoc?.schoolId || ""
    ).trim();
    const resolvedSchoolName = String(
      schoolDoc?.name || schoolDoc?.schoolName || userDoc?.schoolName || "School Administration"
    ).trim();
    addedTypes.add("school");
    workspaces.push({
      id: "school",
      type: "school",
      role: "SCHOOL",
      label: "School Administration Portal",
      description: resolvedSchoolName
        ? `Manage ${resolvedSchoolName} roster, schedules, and learner insights.`
        : "Manage school students, schedules, and institutional reports.",
      route: "/portal/school",
      schoolId: resolvedSchoolId || input.uid,
      schoolName: resolvedSchoolName,
    });
  }

  // 3. Tutor / Staff Workspace
  const hasStaffRole = declaredRoles.some((r) => STAFF_ROLE_SET.has(r));
  const tutorActive = Boolean(tutorDoc && Object.keys(tutorDoc).length > 0) && !isDocBlocked(tutorDoc);
  const staffActive = Boolean(staffDoc && Object.keys(staffDoc).length > 0) && !isDocBlocked(staffDoc);
  if ((hasStaffRole || tutorActive || staffActive) && !addedTypes.has("staff")) {
    const resolvedStaffRole = declaredRoles.find((r) => STAFF_ROLE_SET.has(r)) || "STAFF";
    addedTypes.add("staff");
    workspaces.push({
      id: "staff",
      type: "staff",
      role: resolvedStaffRole === "FACULTY" || resolvedStaffRole === "MENTOR" ? "STAFF" : resolvedStaffRole,
      label: resolvedStaffRole === "TUTOR" || tutorActive ? "Tutor & Faculty Portal" : "Staff Portal",
      description: "Manage classes, assigned learners, assessments, and academic reports.",
      route: "/portal/staff",
      schoolId: String(userDoc?.schoolId || tutorDoc?.schoolId || staffDoc?.schoolId || "").trim() || undefined,
    });
  }

  // 4. Parent Workspace
  const hasParentRole = declaredRoles.some((r) => PARENT_ROLE_SET.has(r));
  const parentActive = Boolean(parentDoc && Object.keys(parentDoc).length > 0) && !isDocBlocked(parentDoc);
  if ((hasParentRole || parentActive) && !addedTypes.has("parent")) {
    addedTypes.add("parent");
    workspaces.push({
      id: "parent",
      type: "parent",
      role: "PARENT",
      label: "Parent Portal",
      description: "Track your children's learning progress, schedules, results, and billing.",
      route: "/portal/parent",
    });
  }

  // 5. Student Workspace (Individual Student, School Student, or Parent-managed Student)
  // Never assume having a student profile grants access if portalAccessEnabled === false or blocked.
  const hasStudentRole = declaredRoles.some((r) => isCanonicalStudentRole(r));
  const studentRecordValid =
    Boolean(studentDoc && Object.keys(studentDoc).length > 0) &&
    !isDocBlocked(studentDoc) &&
    studentDoc?.portalAccessEnabled !== false;
  const userStudentAllowed =
    hasStudentRole &&
    userDoc?.portalAccessEnabled !== false &&
    (!studentDoc || (!isDocBlocked(studentDoc) && studentDoc.portalAccessEnabled !== false));

  if ((userStudentAllowed || studentRecordValid) && !addedTypes.has("student")) {
    const mergedStudent = { ...(studentDoc || {}), ...(userDoc || {}) };
    const schoolId = String(
      studentDoc?.schoolId || studentDoc?.school_id || userDoc?.schoolId || ""
    ).trim();
    const hasRealSchool = Boolean(schoolId) && schoolId.toLowerCase() !== "private";
    const hasParent = Boolean(
      studentDoc?.parentId ||
        studentDoc?.parentUid ||
        userDoc?.parentId ||
        userDoc?.parentUid ||
        studentDoc?.managedByParent === true
    );
    const registrationType: "individual" | "school" | "parent" =
      mergedStudent.isIndependent === true || (!hasRealSchool && !hasParent)
        ? "individual"
        : hasParent
        ? "parent"
        : "school";

    const isRestrictedIndividual =
      registrationType === "individual" &&
      (String(mergedStudent.portalAccessStatus || "").toLowerCase() === "restricted" ||
        (mergedStudent.onboardingManaged === true &&
          String(mergedStudent.portalAccessStatus || "").toLowerCase() !== "active"));

    const label =
      registrationType === "school"
        ? "School Student Portal"
        : registrationType === "individual"
        ? "Individual Student Portal"
        : "Student Portal";

    addedTypes.add("student");
    workspaces.push({
      id: "student",
      type: "student",
      role: "STUDENT",
      label,
      description: "Access your lessons, live classrooms, coding lab, assignments, and exams.",
      route: "/portal/student",
      schoolId: hasRealSchool ? schoolId : "",
      schoolName: String(studentDoc?.schoolName || userDoc?.schoolName || "").trim(),
      studentDocId: String(studentDoc?.id || userDoc?.studentDocId || input.uid).trim(),
      studentUsername: String(studentDoc?.username || userDoc?.username || "").trim(),
      studentClass: String(
        studentDoc?.class || studentDoc?.classLevel || studentDoc?.grade || userDoc?.class || ""
      ).trim(),
      studentRegistrationType: registrationType,
      isRestrictedIndividual,
    });
  }

  if (workspaces.length === 0) {
    // Records exist, e.g. blocked child record or portalAccessEnabled === false
    const anyBlocked = isAccountBlockedOrDisabled(
      [userDoc, studentDoc, parentDoc, tutorDoc, staffDoc, schoolDoc],
      Boolean(input.authDisabled)
    ) || studentDoc?.portalAccessEnabled === false || userDoc?.portalAccessEnabled === false;

    return {
      ok: false,
      code: anyBlocked ? "ACCOUNT_RESTRICTED" : "NO_AUTHORIZED_WORKSPACE",
      error: anyBlocked
        ? UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE
        : UNIFIED_AUTH_MESSAGES.UNABLE_TO_VERIFY,
      uid: input.uid,
      displayName,
      email: resolvedEmail,
      primaryRole: String(userDoc?.role || "").toUpperCase(),
      workspaces: [],
      forcePasswordReset,
      tempPasswordExpiresAt,
    };
  }

  // Prioritize the user's primary declared role first in workspace ordering
  const primaryRoleUpper = String(userDoc?.role || workspaces[0].role || "").trim().toUpperCase();
  const primaryWorkspaceType: WorkspaceType | null = ADMIN_ROLE_SET.has(primaryRoleUpper)
    ? "admin"
    : SCHOOL_ROLE_SET.has(primaryRoleUpper)
    ? "school"
    : STAFF_ROLE_SET.has(primaryRoleUpper)
    ? "staff"
    : PARENT_ROLE_SET.has(primaryRoleUpper)
    ? "parent"
    : isCanonicalStudentRole(primaryRoleUpper)
    ? "student"
    : null;

  if (primaryWorkspaceType) {
    workspaces.sort((a, b) => {
      if (a.type === primaryWorkspaceType && b.type !== primaryWorkspaceType) return -1;
      if (b.type === primaryWorkspaceType && a.type !== primaryWorkspaceType) return 1;
      return 0;
    });
  }

  return {
    ok: true,
    uid: input.uid,
    displayName,
    email: resolvedEmail,
    primaryRole: workspaces[0].role,
    workspaces,
    forcePasswordReset,
    tempPasswordExpiresAt,
  };
}

/**
 * Evaluates a Unified Google Sign-In attempt (via Google One Tap OR standard Continue with Google)
 * across ALL platform roles while preventing duplicate accounts, orphaned Firebase Auth users,
 * and silent unlinked email auto-merging.
 */
export function evaluateUnifiedGoogleSignIn(input: {
  uid: string;
  tokenEmail?: string | null;
  tokenEmailVerified?: boolean;
  authDisabled?: boolean;
  authCreationTime?: string | null;
  authLastSignInTime?: string | null;
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: (Record<string, any> & { id?: string }) | null;
  parentDoc?: Record<string, any> | null;
  tutorDoc?: Record<string, any> | null;
  staffDoc?: Record<string, any> | null;
  schoolDoc?: (Record<string, any> & { id?: string }) | null;
  viaOneTap?: boolean;
  nowMs?: number;
}):
  | {
      allowed: true;
      resolution: UnifiedAccountResolutionResult;
      googleEmail: string;
    }
  | {
      allowed: false;
      code:
        | "UNVERIFIED_GOOGLE_EMAIL"
        | "GOOGLE_NOT_CONNECTED"
        | "ACCOUNT_RESTRICTED"
        | "TEMP_PASSWORD_EXPIRED"
        | "NO_AUTHORIZED_WORKSPACE";
      error: string;
      shouldDeleteOrphanAuthUser: boolean;
      shouldUnlinkSilentGoogleProvider: boolean;
    } {
  const providers = Array.isArray(input.providerData) ? input.providerData : [];
  const googleEntry = providers.find((p) => String(p?.providerId || "") === "google.com");
  const hasPasswordProvider = providers.some((p) => String(p?.providerId || "") === "password");
  const hasOnlyGoogleProvider =
    providers.length > 0 && providers.every((p) => String(p?.providerId || "") === "google.com");
  const googleEmail = normalizeStudentEmail(googleEntry?.email || input.tokenEmail);

  // 1. Resolve canonical account & workspaces strictly by UID
  const resolution = resolveAuthorizedWorkspaces({
    uid: input.uid,
    authEmail: input.tokenEmail,
    authDisabled: input.authDisabled,
    providerData: providers,
    userDoc: input.userDoc,
    studentDoc: input.studentDoc,
    parentDoc: input.parentDoc,
    tutorDoc: input.tutorDoc,
    staffDoc: input.staffDoc,
    schoolDoc: input.schoolDoc,
  });

  // Case A: Completely unrecognised Firebase Auth user (no canonical Firestore profile for this UID)
  if (!resolution.ok && resolution.code === "NO_ACCOUNT") {
    const createdMs = input.authCreationTime ? Date.parse(input.authCreationTime) : NaN;
    const nowMs = typeof input.nowMs === "number" ? input.nowMs : Date.now();
    const isFreshlyCreated =
      Number.isFinite(createdMs) && Math.abs(nowMs - createdMs) <= 5 * 60 * 1000;
    const creationMatchesSignIn =
      Boolean(input.authCreationTime) &&
      Boolean(input.authLastSignInTime) &&
      input.authCreationTime === input.authLastSignInTime;

    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED,
      // Only delete when confirmed to be a brand-new Google-only orphan created by popup/redirect
      shouldDeleteOrphanAuthUser:
        !input.viaOneTap && hasOnlyGoogleProvider && (isFreshlyCreated || creationMatchesSignIn),
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case B: Account is suspended / banned / disabled / expired
  if (!resolution.ok) {
    return {
      allowed: false,
      code:
        resolution.code === "TEMP_PASSWORD_EXPIRED"
          ? "TEMP_PASSWORD_EXPIRED"
          : resolution.code === "ACCOUNT_RESTRICTED"
          ? "ACCOUNT_RESTRICTED"
          : "NO_AUTHORIZED_WORKSPACE",
      error: resolution.error || UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case C: Require verified Google email
  if (!input.tokenEmailVerified || !isValidRealStudentEmail(googleEmail)) {
    return {
      allowed: false,
      code: "UNVERIFIED_GOOGLE_EMAIL",
      error: "Your Google account email is not verified. Please use a verified Google account.",
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  // Case D: Prevent silent Firebase "one account per email" auto-attachment for accounts
  // that registered with email/password and never explicitly linked Google in their profile.
  // - If the user explicitly linked Google (`googleAuthLinked === true`), ALLOW.
  // - If the account is a legacy Google-only user (created before this upgrade, has NO password
  //   provider and NO student access-code-only origin, and has an existing canonical Firestore record),
  //   ALLOW so we never lock out existing Google-registered parents/tutors/admins!
  // - If the user ALSO has a `password` provider OR is a student account without `googleAuthLinked === true`,
  //   REQUIRE explicit `googleAuthLinked === true` so unlinked email matches are NEVER silently auto-merged!
  const explicitlyLinked =
    input.userDoc?.googleAuthLinked === true || input.studentDoc?.googleAuthLinked === true;
  const isStudentOnly =
    resolution.workspaces.length === 1 && resolution.workspaces[0].type === "student";

  const hasLegacyGoogleOnlyOrigin =
    hasOnlyGoogleProvider &&
    Boolean(googleEntry) &&
    !isStudentOnly &&
    input.userDoc?.googleAuthLinked !== false;

  if (!explicitlyLinked && !hasLegacyGoogleOnlyOrigin) {
    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: !input.viaOneTap && Boolean(googleEntry) && hasPasswordProvider,
    };
  }

  // Case E: If an explicit linked Google email is stored, ensure it matches
  const recordedGoogleEmail = normalizeStudentEmail(
    input.userDoc?.googleEmail || input.studentDoc?.googleEmail || ""
  );
  if (explicitlyLinked && recordedGoogleEmail && recordedGoogleEmail !== googleEmail) {
    return {
      allowed: false,
      code: "GOOGLE_NOT_CONNECTED",
      error: UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED,
      shouldDeleteOrphanAuthUser: false,
      shouldUnlinkSilentGoogleProvider: false,
    };
  }

  return {
    allowed: true,
    resolution,
    googleEmail,
  };
}

/**
 * Resolves the post-login destination for a single chosen workspace,
 * honoring a validated return URL ONLY if that workspace is authorised for it.
 */
export function resolveDestinationForWorkspace(
  workspace: AuthorizedWorkspace,
  requestedReturnPath?: string | null
): string {
  if (requestedReturnPath && isReturnPathAllowedForWorkspace(requestedReturnPath, workspace)) {
    return sanitizeInternalReturnPath(requestedReturnPath) || workspace.route;
  }
  return workspace.route;
}

/**
 * Checks whether ANY user (student, parent, tutor, staff, school, admin) has at least
 * one alternative non-Google sign-in method before allowing Google disconnect.
 */
export function userHasAlternativeSignInMethod(input: {
  providerData: ProviderInfoLike[];
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
}): boolean {
  return studentHasAlternativeSignInMethod(input);
}

/**
 * Picks a remembered workspace preference ONLY if that workspace is STILL present
 * in the user's freshly verified authorized workspaces list.
 * A saved preference can NEVER grant permissions.
 */
export function pickValidatedPreferredWorkspace(
  authorizedWorkspaces: AuthorizedWorkspace[],
  savedWorkspaceType: string | null | undefined
): AuthorizedWorkspace | null {
  if (!savedWorkspaceType || !Array.isArray(authorizedWorkspaces) || authorizedWorkspaces.length === 0) {
    return null;
  }
  const normalized = String(savedWorkspaceType).trim().toLowerCase();
  return authorizedWorkspaces.find((w) => w.type === normalized) || null;
}
