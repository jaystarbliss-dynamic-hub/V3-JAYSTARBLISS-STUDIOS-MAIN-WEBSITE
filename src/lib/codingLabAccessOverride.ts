function getLagosCalendarDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export type SchoolCodingLabOverrideMode = 'DEFAULT' | 'OPEN';
export type StudentCodingLabOverrideMode = 'DEFAULT' | 'GRANT' | 'REVOKE';
export type CodingLabOverrideStatus = 'ACTIVE' | 'REVOKED';

export type CodingLabAccessSource =
  | 'ACCOUNT_BLOCKED'
  | 'STUDENT_REVOKE_OVERRIDE'
  | 'STUDENT_GRANT_OVERRIDE'
  | 'SCHOOL_OPEN_OVERRIDE'
  | 'PROGRAMME_ENTITLEMENT'
  | 'OVERRIDE_EXPIRED_NO_ENTITLEMENT'
  | 'NO_ENTITLEMENT';

export interface SchoolCodingLabAccessOverride {
  mode: SchoolCodingLabOverrideMode;
  status: CodingLabOverrideStatus;
  reason: string;
  grantedAt: string | null;
  grantedByUid: string | null;
  grantedByName: string | null;
  expiresAt: string | null;
  updatedAt: string;
  updatedByUid: string;
  updatedByName?: string | null;
  revokedAt?: string | null;
  revokedByUid?: string | null;
  revokedByName?: string | null;
}

export interface StudentCodingLabAccessOverride {
  mode: StudentCodingLabOverrideMode;
  status: CodingLabOverrideStatus;
  reason: string;
  grantedAt: string | null;
  grantedByUid: string | null;
  grantedByName: string | null;
  expiresAt: string | null;
  updatedAt: string;
  updatedByUid: string;
  updatedByName?: string | null;
  revokedAt?: string | null;
  revokedByUid?: string | null;
  revokedByName?: string | null;
}

export interface EffectiveCodingLabAccessResult {
  allowed: boolean;
  source: CodingLabAccessSource;
  reason: string;
  isInheritedFromSchool: boolean;
  isExplicitStudentGrant: boolean;
  isExplicitStudentRevoke: boolean;
  isExpiredOverride: boolean;
  schoolOverrideActive: boolean;
  studentOverrideMode: StudentCodingLabOverrideMode;
  activeOverrideExpiresAt: string | null;
  activeOverrideGrantedByName: string | null;
  activeOverrideGrantedAt: string | null;
  activeOverrideReason: string | null;
}

export interface SchoolCodingLabOverrideSummary {
  isOpen: boolean;
  isExpired: boolean;
  mode: SchoolCodingLabOverrideMode;
  status: CodingLabOverrideStatus | 'EXPIRED' | 'DEFAULT';
  override: SchoolCodingLabAccessOverride | null;
}

const BLOCKED_ACCOUNT_STATUSES = new Set([
  'SUSPENDED',
  'DISABLED',
  'BANNED',
  'BLOCKED',
  'DEACTIVATED',
  'ARCHIVED',
  'DELETED',
]);

const PRIVATE_SCHOOL_SENTINELS = new Set([
  '',
  'private',
  'private_learners',
  'individual',
  'none',
  'unassigned',
  'null',
  'undefined',
]);

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function asTrimmedString(value: unknown): string {
  return String(value ?? '').trim();
}

export function normalizeExpiryInput(raw: unknown): string | null {
  const s = asTrimmedString(raw);
  if (!s) return null;
  if (DATE_ONLY_PATTERN.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      Number.isNaN(check.getTime()) ||
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      throw new Error('INVALID_EXPIRY_DATE');
    }
    return s;
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) {
    throw new Error('INVALID_EXPIRY_DATE');
  }
  return new Date(parsed).toISOString();
}

/**
 * Evaluates whether a Coding Lab override expiry has passed.
 * - Permanent grants (`null` or empty) never expire.
 * - Date-only strings (`YYYY-MM-DD`) expire after that calendar day ends in `Africa/Lagos`.
 * - ISO timestamps expire once `now >= expiresAt`.
 */
export function isCodingLabOverrideExpired(
  expiresAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  const raw = asTrimmedString(expiresAt);
  if (!raw) return false;

  if (DATE_ONLY_PATTERN.test(raw)) {
    const todayLagos = getLagosCalendarDateKey(now);
    if (!todayLagos) return true;
    return todayLagos > raw;
  }

  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs)) return true;
  return now.getTime() >= parsedMs;
}

export function normalizeSchoolCodingLabOverride(
  raw: unknown
): SchoolCodingLabAccessOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  const modeRaw = asTrimmedString(obj.mode).toUpperCase();
  const mode: SchoolCodingLabOverrideMode = modeRaw === 'OPEN' ? 'OPEN' : 'DEFAULT';
  const statusRaw = asTrimmedString(obj.status).toUpperCase();
  const status: CodingLabOverrideStatus =
    statusRaw === 'ACTIVE' && mode === 'OPEN' ? 'ACTIVE' : 'REVOKED';

  return {
    mode,
    status,
    reason: asTrimmedString(obj.reason),
    grantedAt: asTrimmedString(obj.grantedAt) || null,
    grantedByUid: asTrimmedString(obj.grantedByUid) || null,
    grantedByName: asTrimmedString(obj.grantedByName) || null,
    expiresAt: asTrimmedString(obj.expiresAt) || null,
    updatedAt: asTrimmedString(obj.updatedAt) || '',
    updatedByUid: asTrimmedString(obj.updatedByUid) || '',
    updatedByName: asTrimmedString(obj.updatedByName) || null,
    revokedAt: asTrimmedString(obj.revokedAt) || null,
    revokedByUid: asTrimmedString(obj.revokedByUid) || null,
    revokedByName: asTrimmedString(obj.revokedByName) || null,
  };
}

export function normalizeStudentCodingLabOverride(
  raw: unknown
): StudentCodingLabAccessOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  const modeRaw = asTrimmedString(obj.mode).toUpperCase();
  const mode: StudentCodingLabOverrideMode =
    modeRaw === 'GRANT' ? 'GRANT' : modeRaw === 'REVOKE' ? 'REVOKE' : 'DEFAULT';
  const statusRaw = asTrimmedString(obj.status).toUpperCase();
  const status: CodingLabOverrideStatus =
    mode === 'DEFAULT'
      ? 'REVOKED'
      : statusRaw === 'REVOKED'
      ? 'REVOKED'
      : 'ACTIVE';

  return {
    mode,
    status,
    reason: asTrimmedString(obj.reason),
    grantedAt: asTrimmedString(obj.grantedAt) || null,
    grantedByUid: asTrimmedString(obj.grantedByUid) || null,
    grantedByName: asTrimmedString(obj.grantedByName) || null,
    expiresAt: asTrimmedString(obj.expiresAt) || null,
    updatedAt: asTrimmedString(obj.updatedAt) || '',
    updatedByUid: asTrimmedString(obj.updatedByUid) || '',
    updatedByName: asTrimmedString(obj.updatedByName) || null,
    revokedAt: asTrimmedString(obj.revokedAt) || null,
    revokedByUid: asTrimmedString(obj.revokedByUid) || null,
    revokedByName: asTrimmedString(obj.revokedByName) || null,
  };
}

/**
 * Picks the most authoritative non-null Coding Lab override across linked student/user documents
 * using the latest `updatedAt` (or `grantedAt`/`revokedAt`) timestamp so missing fields on a
 * sibling document never clobber an active Super Admin grant or revoke.
 */
export function pickLatestStudentCodingLabOverride(
  ...candidates: unknown[]
): StudentCodingLabAccessOverride | null {
  let winner: StudentCodingLabAccessOverride | null = null;
  let winnerTs = -1;

  for (const raw of candidates) {
    const normalized = normalizeStudentCodingLabOverride(raw);
    if (!normalized) continue;
    const rawTs = Date.parse(
      normalized.updatedAt || normalized.revokedAt || normalized.grantedAt || ''
    );
    const ts = Number.isFinite(rawTs) ? rawTs : 0;
    if (!winner || ts > winnerTs || (ts === winnerTs && normalized.mode !== 'DEFAULT' && winner.mode === 'DEFAULT')) {
      winner = normalized;
      winnerTs = ts;
    }
  }

  return winner;
}

export function evaluateSchoolCodingLabOverrideStatus(
  schoolDoc: Record<string, any> | null | undefined,
  now: Date = new Date()
): SchoolCodingLabOverrideSummary {
  const override = normalizeSchoolCodingLabOverride(schoolDoc?.codingLabAccessOverride);
  if (!override || override.mode !== 'OPEN' || override.status !== 'ACTIVE') {
    return {
      isOpen: false,
      isExpired: false,
      mode: 'DEFAULT',
      status: override?.status === 'REVOKED' ? 'REVOKED' : 'DEFAULT',
      override,
    };
  }

  const expired = isCodingLabOverrideExpired(override.expiresAt, now);
  if (expired) {
    return {
      isOpen: false,
      isExpired: true,
      mode: 'OPEN',
      status: 'EXPIRED',
      override,
    };
  }

  return {
    isOpen: true,
    isExpired: false,
    mode: 'OPEN',
    status: 'ACTIVE',
    override,
  };
}

export function isStudentAccountBlockedForCodingLab(
  studentDoc?: Record<string, any> | null,
  userDoc?: Record<string, any> | null
): { blocked: boolean; status: string } {
  const records = [studentDoc, userDoc].filter(
    (r): r is Record<string, any> => Boolean(r && typeof r === 'object')
  );

  for (const rec of records) {
    if (
      rec.disabled === true ||
      rec.suspended === true ||
      rec.banned === true ||
      rec.blocked === true ||
      rec.isSuspended === true ||
      rec.isDisabled === true
    ) {
      return { blocked: true, status: 'SUSPENDED' };
    }
    const statusCandidates = [
      rec.accountStatus,
      rec.status,
      rec.portalStatus,
      rec.accessStatus,
    ];
    for (const candidate of statusCandidates) {
      const upper = asTrimmedString(candidate).toUpperCase();
      if (upper && BLOCKED_ACCOUNT_STATUSES.has(upper)) {
        return { blocked: true, status: upper };
      }
    }
  }

  return { blocked: false, status: 'ACTIVE' };
}

/**
 * Authoritative 6-step Coding Lab access precedence resolver.
 *
 * Precedence:
 * 1. Suspended / disabled / banned / non-payment-blocked student accounts -> DENIED.
 * 2. Explicit student-level REVOKE (unexpired) -> DENIED (overrides school-wide OPEN & programme entitlement).
 * 3. Active unexpired student-level GRANT -> ALLOWED.
 * 4. Active unexpired school-wide OPEN (for an active student belonging to that school) -> ALLOWED.
 * 5. Default paid/complimentary programme-based Coding Lab entitlement -> ALLOWED.
 * 6. Expired overrides stop granting automatically -> DENIED if no underlying programme entitlement exists.
 *
 * Financial isolation: Never reads or mutates paymentRequirement, paymentStatus, amountPaid, or remainingBalance.
 */
export function resolveEffectiveCodingLabAccess(params: {
  studentDoc?: Record<string, any> | null;
  userDoc?: Record<string, any> | null;
  schoolDoc?: Record<string, any> | null;
  schoolId?: string | null;
  programmeHasCodingLab: boolean;
  programmeEligibleReason?: string | null;
  hasNonPaymentAccountLock?: boolean;
  now?: Date;
}): EffectiveCodingLabAccessResult {
  const {
    studentDoc,
    userDoc,
    schoolDoc,
    schoolId,
    programmeHasCodingLab,
    programmeEligibleReason,
    hasNonPaymentAccountLock = false,
    now = new Date(),
  } = params;

  const studentOverride = normalizeStudentCodingLabOverride(
    studentDoc?.codingLabAccessOverride ?? userDoc?.codingLabAccessOverride
  );
  const schoolSummary = evaluateSchoolCodingLabOverrideStatus(schoolDoc, now);
  const studentOverrideMode: StudentCodingLabOverrideMode = studentOverride?.mode || 'DEFAULT';

  // 1. Blocked / suspended / disabled / banned student accounts never gain access
  const blockCheck = isStudentAccountBlockedForCodingLab(studentDoc, userDoc);
  if (blockCheck.blocked || hasNonPaymentAccountLock) {
    return {
      allowed: false,
      source: 'ACCOUNT_BLOCKED',
      reason: `Coding Lab access is denied because this student account is ${blockCheck.blocked ? blockCheck.status.toLowerCase() : 'restricted'}.`,
      isInheritedFromSchool: false,
      isExplicitStudentGrant: false,
      isExplicitStudentRevoke: false,
      isExpiredOverride: false,
      schoolOverrideActive: schoolSummary.isOpen,
      studentOverrideMode,
      activeOverrideExpiresAt: null,
      activeOverrideGrantedByName: null,
      activeOverrideGrantedAt: null,
      activeOverrideReason: null,
    };
  }

  // 2. Explicit student-level REVOKE overrides school-wide OPEN and programme entitlement
  if (studentOverride && studentOverride.mode === 'REVOKE' && studentOverride.status === 'ACTIVE') {
    const revokeExpired = isCodingLabOverrideExpired(studentOverride.expiresAt, now);
    if (!revokeExpired) {
      return {
        allowed: false,
        source: 'STUDENT_REVOKE_OVERRIDE',
        reason:
          studentOverride.reason ||
          'Coding Lab access has been explicitly revoked for this student by a Super Admin.',
        isInheritedFromSchool: false,
        isExplicitStudentGrant: false,
        isExplicitStudentRevoke: true,
        isExpiredOverride: false,
        schoolOverrideActive: schoolSummary.isOpen,
        studentOverrideMode: 'REVOKE',
        activeOverrideExpiresAt: studentOverride.expiresAt,
        activeOverrideGrantedByName: studentOverride.grantedByName || studentOverride.updatedByName || null,
        activeOverrideGrantedAt: studentOverride.grantedAt || studentOverride.updatedAt || null,
        activeOverrideReason: studentOverride.reason || null,
      };
    }
  }

  // 3. Active unexpired student-level GRANT opens Coding Lab for this student only
  let studentGrantExpired = false;
  if (studentOverride && studentOverride.mode === 'GRANT' && studentOverride.status === 'ACTIVE') {
    const grantExpired = isCodingLabOverrideExpired(studentOverride.expiresAt, now);
    if (!grantExpired) {
      return {
        allowed: true,
        source: 'STUDENT_GRANT_OVERRIDE',
        reason:
          studentOverride.reason ||
          'Open Coding Lab access granted directly to this student by Super Admin.',
        isInheritedFromSchool: false,
        isExplicitStudentGrant: true,
        isExplicitStudentRevoke: false,
        isExpiredOverride: false,
        schoolOverrideActive: schoolSummary.isOpen,
        studentOverrideMode: 'GRANT',
        activeOverrideExpiresAt: studentOverride.expiresAt,
        activeOverrideGrantedByName: studentOverride.grantedByName || studentOverride.updatedByName || null,
        activeOverrideGrantedAt: studentOverride.grantedAt || studentOverride.updatedAt || null,
        activeOverrideReason: studentOverride.reason || null,
      };
    }
    studentGrantExpired = true;
  }

  // 4. Active unexpired school-wide OPEN opens Coding Lab for eligible active students at that school
  const resolvedStudentSchoolId = asTrimmedString(
    schoolId || studentDoc?.schoolId || studentDoc?.school_id || userDoc?.schoolId || userDoc?.school_id
  );
  const resolvedSchoolDocId = asTrimmedString(schoolDoc?.id || schoolDoc?.schoolId);
  const isRealSchool =
    Boolean(resolvedStudentSchoolId) &&
    !PRIVATE_SCHOOL_SENTINELS.has(resolvedStudentSchoolId.toLowerCase());
  const schoolMatchesStudent =
    isRealSchool &&
    Boolean(schoolDoc) &&
    (!resolvedSchoolDocId || resolvedSchoolDocId === resolvedStudentSchoolId);

  const schoolAccountBlocked =
    Boolean(schoolDoc) &&
    ['SUSPENDED', 'REJECTED', 'DISABLED', 'DELETED'].includes(
      asTrimmedString(schoolDoc?.status || schoolDoc?.onboardingStatus).toUpperCase()
    );

  if (schoolMatchesStudent && !schoolAccountBlocked && schoolSummary.isOpen && schoolSummary.override) {
    return {
      allowed: true,
      source: 'SCHOOL_OPEN_OVERRIDE',
      reason:
        schoolSummary.override.reason ||
        'Open Coding Lab access inherited from school-wide Super Admin grant.',
      isInheritedFromSchool: true,
      isExplicitStudentGrant: false,
      isExplicitStudentRevoke: false,
      isExpiredOverride: false,
      schoolOverrideActive: true,
      studentOverrideMode,
      activeOverrideExpiresAt: schoolSummary.override.expiresAt,
      activeOverrideGrantedByName:
        schoolSummary.override.grantedByName || schoolSummary.override.updatedByName || null,
      activeOverrideGrantedAt:
        schoolSummary.override.grantedAt || schoolSummary.override.updatedAt || null,
      activeOverrideReason: schoolSummary.override.reason || null,
    };
  }

  // 5. Normal paid/complimentary programme-based Coding Lab entitlement
  if (programmeHasCodingLab) {
    return {
      allowed: true,
      source: 'PROGRAMME_ENTITLEMENT',
      reason:
        programmeEligibleReason ||
        'Coding Lab access granted through active paid or complimentary programme entitlement.',
      isInheritedFromSchool: false,
      isExplicitStudentGrant: false,
      isExplicitStudentRevoke: false,
      isExpiredOverride: false,
      schoolOverrideActive: false,
      studentOverrideMode,
      activeOverrideExpiresAt: null,
      activeOverrideGrantedByName: null,
      activeOverrideGrantedAt: null,
      activeOverrideReason: null,
    };
  }

  // 6. Denied (explicitly flag when a prior override expired)
  const schoolGrantExpired = schoolMatchesStudent && schoolSummary.isExpired;
  if (studentGrantExpired || schoolGrantExpired) {
    return {
      allowed: false,
      source: 'OVERRIDE_EXPIRED_NO_ENTITLEMENT',
      reason: studentGrantExpired
        ? 'Your individual Coding Lab access grant has expired and no active Coding Lab programme covers this account.'
        : 'Your school-wide Coding Lab access grant has expired and no active Coding Lab programme covers this account.',
      isInheritedFromSchool: false,
      isExplicitStudentGrant: false,
      isExplicitStudentRevoke: false,
      isExpiredOverride: true,
      schoolOverrideActive: false,
      studentOverrideMode,
      activeOverrideExpiresAt: null,
      activeOverrideGrantedByName: null,
      activeOverrideGrantedAt: null,
      activeOverrideReason: null,
    };
  }

  return {
    allowed: false,
    source: 'NO_ENTITLEMENT',
    reason:
      programmeEligibleReason ||
      'Coding Lab is not enabled for your currently active programme(s).',
    isInheritedFromSchool: false,
    isExplicitStudentGrant: false,
    isExplicitStudentRevoke: false,
    isExpiredOverride: false,
    schoolOverrideActive: false,
    studentOverrideMode,
    activeOverrideExpiresAt: null,
    activeOverrideGrantedByName: null,
    activeOverrideGrantedAt: null,
    activeOverrideReason: null,
  };
}

export function buildSchoolCodingLabOverridePayload(params: {
  mode: SchoolCodingLabOverrideMode;
  reason: string;
  expiresAt?: string | null;
  actorUid: string;
  actorName: string;
  previousOverride?: SchoolCodingLabAccessOverride | null;
  now?: Date;
}): SchoolCodingLabAccessOverride {
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const cleanReason = asTrimmedString(params.reason);
  if (!cleanReason) {
    throw new Error('OVERRIDE_REASON_REQUIRED');
  }
  const normalizedExpiry = params.mode === 'OPEN' ? normalizeExpiryInput(params.expiresAt) : null;
  if (normalizedExpiry && isCodingLabOverrideExpired(normalizedExpiry, now)) {
    throw new Error('OVERRIDE_EXPIRY_MUST_BE_FUTURE');
  }

  if (params.mode === 'OPEN') {
    return {
      mode: 'OPEN',
      status: 'ACTIVE',
      reason: cleanReason,
      grantedAt: nowIso,
      grantedByUid: params.actorUid,
      grantedByName: params.actorName,
      expiresAt: normalizedExpiry,
      updatedAt: nowIso,
      updatedByUid: params.actorUid,
      updatedByName: params.actorName,
      revokedAt: null,
      revokedByUid: null,
      revokedByName: null,
    };
  }

  return {
    mode: 'DEFAULT',
    status: 'REVOKED',
    reason: cleanReason,
    grantedAt: params.previousOverride?.grantedAt || null,
    grantedByUid: params.previousOverride?.grantedByUid || null,
    grantedByName: params.previousOverride?.grantedByName || null,
    expiresAt: null,
    updatedAt: nowIso,
    updatedByUid: params.actorUid,
    updatedByName: params.actorName,
    revokedAt: nowIso,
    revokedByUid: params.actorUid,
    revokedByName: params.actorName,
  };
}

export function buildStudentCodingLabOverridePayload(params: {
  mode: StudentCodingLabOverrideMode;
  reason: string;
  expiresAt?: string | null;
  actorUid: string;
  actorName: string;
  previousOverride?: StudentCodingLabAccessOverride | null;
  now?: Date;
}): StudentCodingLabAccessOverride {
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const cleanReason = asTrimmedString(params.reason);
  if (!cleanReason) {
    throw new Error('OVERRIDE_REASON_REQUIRED');
  }
  const normalizedExpiry =
    params.mode === 'DEFAULT' ? null : normalizeExpiryInput(params.expiresAt);
  if (normalizedExpiry && isCodingLabOverrideExpired(normalizedExpiry, now)) {
    throw new Error('OVERRIDE_EXPIRY_MUST_BE_FUTURE');
  }

  if (params.mode === 'GRANT' || params.mode === 'REVOKE') {
    return {
      mode: params.mode,
      status: 'ACTIVE',
      reason: cleanReason,
      grantedAt: nowIso,
      grantedByUid: params.actorUid,
      grantedByName: params.actorName,
      expiresAt: normalizedExpiry,
      updatedAt: nowIso,
      updatedByUid: params.actorUid,
      updatedByName: params.actorName,
      revokedAt: params.mode === 'REVOKE' ? nowIso : null,
      revokedByUid: params.mode === 'REVOKE' ? params.actorUid : null,
      revokedByName: params.mode === 'REVOKE' ? params.actorName : null,
    };
  }

  return {
    mode: 'DEFAULT',
    status: 'REVOKED',
    reason: cleanReason,
    grantedAt: params.previousOverride?.grantedAt || null,
    grantedByUid: params.previousOverride?.grantedByUid || null,
    grantedByName: params.previousOverride?.grantedByName || null,
    expiresAt: null,
    updatedAt: nowIso,
    updatedByUid: params.actorUid,
    updatedByName: params.actorName,
    revokedAt: nowIso,
    revokedByUid: params.actorUid,
    revokedByName: params.actorName,
  };
}
