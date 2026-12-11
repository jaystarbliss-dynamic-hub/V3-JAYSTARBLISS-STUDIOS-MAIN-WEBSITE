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
  privateHubAccess: boolean | null;
  privateHubStatus: string | null;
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
  "EXPIRED",
  "DISABLED",
]);

const ACTIVE_PRIVATE_HUB_STATUSES = new Set([
  "ACTIVE",
  "ELIGIBLE",
  "GRANTED",
  "APPROVED",
]);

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
  const checkedAt = (options?.now ?? new Date()).toISOString();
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

  if (!VALID_STUDENT_ROLES.has(normalizedRole) || !record.isVerifiedOfficialStudent) {
    return {
      verified: false,
      privateHubEligible: false,
      entitlementStatus: "UNVERIFIED",
      reasonCode: "STUDENT_ROLE_INVALID",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  const accountStatus = String(record.accountStatus || "ACTIVE").trim().toUpperCase();
  if (BLOCKED_ACCOUNT_STATUSES.has(accountStatus)) {
    return {
      verified: false,
      privateHubEligible: false,
      entitlementStatus: accountStatus === "REVOKED" ? "REVOKED" : "SUSPENDED",
      reasonCode: "ACCOUNT_DISABLED_OR_SUSPENDED",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  const portalAccessStatus = String(record.portalAccessStatus || "active").trim().toLowerCase();
  if (portalAccessStatus === "restricted" || portalAccessStatus === "revoked" || portalAccessStatus === "suspended") {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "REVOKED",
      reasonCode: "PORTAL_ACCESS_RESTRICTED",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  const explicitHubStatus = String(record.privateHubStatus || "").trim().toUpperCase();
  if (record.privateHubAccess === false || REVOKED_PRIVATE_HUB_STATUSES.has(explicitHubStatus)) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "REVOKED",
      reasonCode: "PRIVATE_HUB_EXPLICITLY_REVOKED",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  if (record.isLocked || record.hasActiveRestriction) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "LOCKED_BILLING",
      reasonCode: "ACCOUNT_LOCKED_OR_RESTRICTED",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  const hasExplicitGrant =
    record.privateHubAccess === true || ACTIVE_PRIVATE_HUB_STATUSES.has(explicitHubStatus);

  if (record.basicHistoricalOnlyMode && !hasExplicitGrant) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "INACTIVE_NOT_ENROLLED",
      reasonCode: "HISTORICAL_ONLY_NO_ACTIVE_ENTITLEMENT",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  if (!record.hasActiveEnrolment && !hasExplicitGrant) {
    return {
      verified: true,
      privateHubEligible: false,
      entitlementStatus: "INACTIVE_NOT_ENROLLED",
      reasonCode: "PRIVATE_HUB_NOT_ENTITLED",
      studentId,
      pseudonymousId,
      displayName,
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      schoolAffiliationActive: record.schoolAffiliationActive,
      checkedAt,
    };
  }

  return {
    verified: true,
    privateHubEligible: true,
    entitlementStatus: "ACTIVE_ELIGIBLE",
    reasonCode: "PRIVATE_HUB_ELIGIBLE",
    studentId,
    pseudonymousId,
    displayName,
    schoolId: record.schoolId,
    schoolName: record.schoolName,
    schoolAffiliationActive: record.schoolAffiliationActive,
    checkedAt,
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
