import {
  ECOSYSTEM_API_VERSION,
  type PrivateHubAuthorizationDecision,
  type PrivateHubEntitlementStatus,
  type PrivateHubReasonCode,
  type StudentVerificationDecision,
} from "./types.ts";
import { computePseudonymousStudentId, sanitizePlainText } from "./security.ts";

export interface AuthoritativeStudentRecord {
  canonicalStudentId: string;
  firebaseUid: string | null;
  role: string;
  displayName: string;
  fullName: string;
  email: string | null;
  schoolId: string | null;
  schoolName: string | null;
  schoolAffiliationActive: boolean;
  accountStatus: string;
  portalAccessStatus: string;
  onboardingStatus: string;
  /** Explicit admin or authoritative boolean grant/revocation for Build Buds Private Hub. */
  privateHubAccess: boolean | null;
  /** Explicit authoritative status (e.g., ACTIVE, GRANTED, REVOKED, SUSPENDED, EXPIRED). */
  privateHubStatus: string | null;
  /** Optional ISO-8601 expiration timestamp for a time-bound Private Hub entitlement. */
  privateHubExpiresAt?: string | null;
  /** Explicit policy override allowing Private Hub access despite historical-only account mode. */
  privateHubOverrideHistorical?: boolean;
  /**
   * True ONLY when an active, non-expired entitlement source (subscription/programme record)
   * explicitly authorizes Build Buds Private Hub access.
   * Active school affiliation or generic enrolment alone MUST NEVER set this to true.
   */
  entitlementAuthorizesPrivateHub?: boolean;
  /** Whether a valid entitlement record exists for this student (false => fail closed). */
  hasEntitlementRecord?: boolean;
  /** Set true if entitlement lookup failed or authoritative data is inconsistent (fail closed). */
  entitlementLookupFailed?: boolean;
  /** Informational flag for active programme enrolment (does NOT by itself grant Private Hub). */
  hasActiveEnrolment: boolean;
  isLocked: boolean;
  hasActiveRestriction: boolean;
  basicHistoricalOnlyMode: boolean;
  isVerifiedOfficialStudent: boolean;
}

export interface StudentAuthorityLookupAdapter {
  findStudentByUid(uid: string): Promise<AuthoritativeStudentRecord | null>;
  findStudentByCanonicalId(studentId: string): Promise<AuthoritativeStudentRecord | null>;
}

const VALID_STUDENT_ROLES = new Set([
  "student",
  "individual_student",
  "individualstudent",
  "scholar",
]);

const BLOCKED_ACCOUNT_STATUSES = new Set([
  "DISABLED",
  "SUSPENDED",
  "BANNED",
  "DEACTIVATED",
  "DELETED",
  "ARCHIVED",
  "REVOKED",
]);

const REVOKED_PRIVATE_HUB_STATUSES = new Set([
  "REVOKED",
  "SUSPENDED",
  "DENIED",
  "DISABLED",
]);

const ACTIVE_PRIVATE_HUB_STATUSES = new Set([
  "ACTIVE",
  "ELIGIBLE",
  "GRANTED",
  "APPROVED",
]);

function isEntitlementExpired(
  explicitHubStatus: string,
  expiresAt: string | null | undefined,
  nowMs: number
): boolean {
  if (explicitHubStatus === "EXPIRED") {
    return true;
  }
  if (expiresAt === undefined || expiresAt === null) {
    return false;
  }
  const trimmed = String(expiresAt).trim();
  if (!trimmed) {
    return false;
  }
  const parsedMs = Date.parse(trimmed);
  // Fail closed on unparseable expiration timestamp
  if (!Number.isFinite(parsedMs)) {
    return true;
  }
  return parsedMs <= nowMs;
}

/**
 * Authoritative fail-closed Private Hub entitlement evaluator (Contract V1.1).
 *
 * Security invariants:
 * - Active school affiliation alone NEVER grants Private Hub eligibility.
 * - Generic programme enrolment alone NEVER grants Private Hub eligibility.
 * - Requires an explicit authoritative Private Hub grant (explicit admin grant or an active,
 *   non-expired entitlement source explicitly authorizing Private Hub).
 * - Explicit revocation ALWAYS overrides any previous approval.
 * - Expired entitlements fail closed (`EXPIRED`).
 * - Missing or inconsistent entitlement data fails closed.
 * - Historical-only mode denies unless an explicit policy override is granted.
 */
export function evaluateStudentRecordPrivateHub(
  record: AuthoritativeStudentRecord | null,
  options?: { env?: NodeJS.ProcessEnv; now?: Date }
): {
  verified: boolean;
  privateHubEligible: boolean;
  entitlementStatus: PrivateHubEntitlementStatus;
  reasonCode: PrivateHubReasonCode;
  studentId: string | null;
  pseudonymousId: string | null;
  displayName: string | null;
  schoolId: string | null;
  schoolName: string | null;
  schoolAffiliationActive: boolean;
  checkedAt: string;
} {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const checkedAt = now.toISOString();

  if (!record) {
    return {
      verified: false,
      privateHubEligible: false,
      entitlementStatus: "NOT_FOUND",
      reasonCode: "STUDENT_NOT_FOUND",
      studentId: null,
      pseudonymousId: null,
      displayName: null,
      schoolId: null,
      schoolName: null,
      schoolAffiliationActive: false,
      checkedAt,
    };
  }

  const normalizedRole = String(record.role || "").trim().toLowerCase();
  const studentId = record.canonicalStudentId;
  const pseudonymousId = computePseudonymousStudentId(studentId, options?.env);
  const displayName = sanitizePlainText(record.displayName || record.fullName || "Jaystarbliss Student", 120);

  const baseIdentity = {
    studentId,
    pseudonymousId,
    displayName,
    schoolId: record.schoolId,
    schoolName: record.schoolName,
    schoolAffiliationActive: record.schoolAffiliationActive,
    checkedAt,
  };

  // 1. Verified official Jaystarbliss student role required
  if (!VALID_STUDENT_ROLES.has(normalizedRole) || !record.isVerifiedOfficialStudent) {
    return {
      verified: false,
      privateHubEligible: false,
      entitlementStatus: "UNVERIFIED",
      reasonCode: "STUDENT_ROLE_INVALID",
      ...baseIdentity,
    };
  }

  // 2. Active account status required
  const accountStatus = String(record.accountStatus || "ACTIVE").trim().toUpperCase();
  if (BLOCKED_ACCOUNT_STATUSES.has(accountStatus)) {
    return {
      verified: false,
      privateHubEligible: false,
      entitlementStatus: accountStatus === "REVOKED" ? "REVOKED" : "SUSPENDED",
      reasonCode: "ACCOUNT_DISABLED_OR_SUSPENDED",
      ...baseIdentity,
    };
  }

  // 3. Portal access restrictions block Private Hub immediately
  const portalAccessStatus = String(record.portalAccessStatus || "active").trim().toLowerCase();
  if (portalAccessStatus === "restricted" || portalAccessStatus === "revoked" || portalAccessStatus === "suspended") {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "REVOKED",
      reasonCode: "PORTAL_ACCESS_RESTRICTED",
      ...baseIdentity,
    };
  }

  // 4. Explicit revocation ALWAYS overrides any previous approval
  const explicitHubStatus = String(record.privateHubStatus || "").trim().toUpperCase();
  if (record.privateHubAccess === false || REVOKED_PRIVATE_HUB_STATUSES.has(explicitHubStatus)) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "REVOKED",
      reasonCode: "PRIVATE_HUB_EXPLICITLY_REVOKED",
      ...baseIdentity,
    };
  }

  // 5. Expired Private Hub entitlement fails closed
  if (isEntitlementExpired(explicitHubStatus, record.privateHubExpiresAt, nowMs)) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "EXPIRED",
      reasonCode: "PRIVATE_HUB_ENTITLEMENT_EXPIRED",
      ...baseIdentity,
    };
  }

  // 6. Billing lock or active administrative restriction blocks Private Hub
  if (record.isLocked || record.hasActiveRestriction) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "LOCKED_BILLING",
      reasonCode: "ACCOUNT_LOCKED_OR_RESTRICTED",
      ...baseIdentity,
    };
  }

  // 7. Inconsistent or failed entitlement evaluation fails closed
  if (record.entitlementLookupFailed === true) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "UNVERIFIED",
      reasonCode: "ENTITLEMENT_DATA_INCONSISTENT",
      ...baseIdentity,
    };
  }

  const hasExplicitAdminGrant =
    record.privateHubAccess === true || ACTIVE_PRIVATE_HUB_STATUSES.has(explicitHubStatus);
  const hasExplicitEntitlementGrant = record.entitlementAuthorizesPrivateHub === true;

  // 8. Historical-only mode denies unless an explicit policy override is granted
  if (record.basicHistoricalOnlyMode) {
    const hasExplicitHistoricalOverride =
      hasExplicitAdminGrant && record.privateHubOverrideHistorical === true;
    if (!hasExplicitHistoricalOverride) {
      return {
        verified: true,
        privateHubEligible: false,
        entitlementStatus: "INACTIVE_NOT_ENROLLED",
        reasonCode: "HISTORICAL_ONLY_NO_ACTIVE_ENTITLEMENT",
        ...baseIdentity,
      };
    }
  }

  // 9. Missing entitlement record fails closed unless explicitly granted by authoritative admin override
  if (record.hasEntitlementRecord === false && !hasExplicitAdminGrant) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "UNVERIFIED",
      reasonCode: "MISSING_ENTITLEMENT_RECORD",
      ...baseIdentity,
    };
  }

  // 10. Explicit authoritative Private Hub entitlement required
  // (School affiliation alone and generic enrolment NEVER grant Private Hub access)
  if (!hasExplicitAdminGrant && !hasExplicitEntitlementGrant) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "INACTIVE_NOT_ENROLLED",
      reasonCode: "PRIVATE_HUB_NOT_ENTITLED",
      ...baseIdentity,
    };
  }

  return {
    verified: true,
    privateHubEligible: true,
    entitlementStatus: "ACTIVE_ELIGIBLE",
    reasonCode: "PRIVATE_HUB_ELIGIBLE",
    ...baseIdentity,
  };
}

/**
 * Verifies a student's official Jaystarbliss identity and Private Hub eligibility.
 * Security rule: NEVER resolves or reveals existence from a full name alone.
 */
export async function verifyStudentIdentityForBuildBuds(params: {
  jaystarblissStudentId?: string | null;
  jaystarblissUid?: string | null;
  fullName?: string | null;
  adapter: StudentAuthorityLookupAdapter;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<StudentVerificationDecision> {
  const checkedAt = (params.now ?? new Date()).toISOString();
  const canonicalId = sanitizePlainText(params.jaystarblissStudentId || "", 128);
  const uid = sanitizePlainText(params.jaystarblissUid || "", 128);

  if (!canonicalId && !uid) {
    return {
      apiVersion: ECOSYSTEM_API_VERSION,
      verified: false,
      studentId: null,
      pseudonymousId: null,
      displayName: null,
      schoolId: null,
      schoolName: null,
      schoolAffiliationActive: false,
      privateHubEligible: false,
      entitlementStatus: "UNVERIFIED",
      reasonCode: "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED",
      checkedAt,
    };
  }

  let record: AuthoritativeStudentRecord | null = null;
  if (canonicalId) {
    record = await params.adapter.findStudentByCanonicalId(canonicalId);
  }
  if (!record && uid) {
    record = await params.adapter.findStudentByUid(uid);
  }

  const evaluated = evaluateStudentRecordPrivateHub(record, {
    env: params.env,
    now: params.now,
  });

  return {
    apiVersion: ECOSYSTEM_API_VERSION,
    ...evaluated,
  };
}

/**
 * Real-time Private Hub posting / publishing / protected-upload authorization endpoint logic.
 * Enforces fail-closed live authority checks against Jaystarbliss Studios records.
 */
export async function authorizePrivateHubAction(params: {
  jaystarblissStudentId?: string | null;
  jaystarblissUid?: string | null;
  fullName?: string | null;
  action?: PrivateHubAuthorizationDecision["action"];
  adapter: StudentAuthorityLookupAdapter;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<PrivateHubAuthorizationDecision> {
  const action = params.action || "CREATE_POST";
  const verified = await verifyStudentIdentityForBuildBuds({
    jaystarblissStudentId: params.jaystarblissStudentId,
    jaystarblissUid: params.jaystarblissUid,
    fullName: params.fullName,
    adapter: params.adapter,
    env: params.env,
    now: params.now,
  });

  return {
    apiVersion: ECOSYSTEM_API_VERSION,
    authorized: Boolean(verified.verified && verified.privateHubEligible),
    studentId: verified.studentId,
    pseudonymousId: verified.pseudonymousId,
    entitlementStatus: verified.entitlementStatus,
    reasonCode: verified.reasonCode,
    action,
    checkedAt: verified.checkedAt,
  };
}
