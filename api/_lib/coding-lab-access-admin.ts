import {
  buildSchoolCodingLabOverridePayload,
  buildStudentCodingLabOverridePayload,
  normalizeSchoolCodingLabOverride,
  normalizeStudentCodingLabOverride,
  type SchoolCodingLabAccessOverride,
  type SchoolCodingLabOverrideMode,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
} from '../../src/lib/codingLabAccessOverride.ts';

const TRUSTED_SUPER_ADMIN_EMAILS = new Set(['johnrufai242@gmail.com']);
const BLOCKED_ADMIN_STATUSES = new Set(['SUSPENDED', 'BANNED', 'DISABLED', 'INACTIVE']);

export interface CodingLabAdminCaller {
  uid: string;
  email: string;
  name: string;
  role: string;
  accountStatus?: string;
  status?: string;
}

export function isTrustedSuperAdminCaller(caller: CodingLabAdminCaller | null | undefined): boolean {
  if (!caller || !caller.uid) return false;
  const emailLower = String(caller.email || '').trim().toLowerCase();
  const statusUpper = String(caller.accountStatus || caller.status || 'ACTIVE').trim().toUpperCase();
  if (BLOCKED_ADMIN_STATUSES.has(statusUpper)) return false;

  const roleNorm = String(caller.role || '').trim().toLowerCase();
  if (TRUSTED_SUPER_ADMIN_EMAILS.has(emailLower)) return true;
  return roleNorm === 'super_admin' || roleNorm === 'superadmin';
}

export interface SetSchoolCodingLabOverrideCommand {
  caller: CodingLabAdminCaller;
  schoolId: string;
  schoolName?: string;
  mode: string;
  reason: string;
  expiresAt?: string | null;
  previousOverride?: unknown;
  now?: Date;
}

export interface SetStudentCodingLabOverrideCommand {
  caller: CodingLabAdminCaller;
  studentId: string;
  studentName?: string;
  schoolId?: string | null;
  mode: string;
  reason: string;
  expiresAt?: string | null;
  previousOverride?: unknown;
  now?: Date;
}

export interface CodingLabOverrideMutationPlan<T> {
  ok: true;
  override: T;
  docPatch: {
    codingLabAccessOverride: T;
    updatedAt: string;
  };
  auditEntry: {
    action: string;
    targetType: 'SCHOOL' | 'STUDENT';
    targetId: string;
    targetName: string;
    schoolId: string | null;
    previousState: T | null;
    newState: T;
    reason: string;
    actorUid: string;
    actorName: string;
    actorEmail: string;
    createdAt: string;
  };
}

export interface CodingLabOverrideMutationError {
  ok: false;
  statusCode: number;
  code: string;
  error: string;
}

export function prepareSchoolCodingLabOverrideMutation(
  cmd: SetSchoolCodingLabOverrideCommand
): CodingLabOverrideMutationPlan<SchoolCodingLabAccessOverride> | CodingLabOverrideMutationError {
  if (!isTrustedSuperAdminCaller(cmd.caller)) {
    return {
      ok: false,
      statusCode: 403,
      code: 'SUPER_ADMIN_REQUIRED',
      error: 'Only a Super Admin can modify school-wide Coding Lab access overrides.',
    };
  }

  const schoolId = String(cmd.schoolId || '').trim();
  if (!schoolId) {
    return {
      ok: false,
      statusCode: 400,
      code: 'SCHOOL_ID_REQUIRED',
      error: 'School ID is required.',
    };
  }

  const rawMode = String(cmd.mode || '').trim().toUpperCase();
  if (rawMode !== 'OPEN' && rawMode !== 'DEFAULT') {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_OVERRIDE_MODE',
      error: 'School Coding Lab override mode must be OPEN or DEFAULT.',
    };
  }
  const mode = rawMode as SchoolCodingLabOverrideMode;
  const previousState = normalizeSchoolCodingLabOverride(cmd.previousOverride);
  const now = cmd.now || new Date();

  try {
    const override = buildSchoolCodingLabOverridePayload({
      mode,
      reason: cmd.reason,
      expiresAt: cmd.expiresAt,
      actorUid: cmd.caller.uid,
      actorName: cmd.caller.name || cmd.caller.email || 'Super Admin',
      previousOverride: previousState,
      now,
    });

    return {
      ok: true,
      override,
      // Explicitly ONLY writes codingLabAccessOverride + updatedAt; never mutates billing/programs/fees
      docPatch: {
        codingLabAccessOverride: override,
        updatedAt: override.updatedAt,
      },
      auditEntry: {
        action:
          mode === 'OPEN'
            ? 'GRANT_SCHOOL_CODING_LAB_ACCESS'
            : 'REVOKE_SCHOOL_CODING_LAB_ACCESS',
        targetType: 'SCHOOL',
        targetId: schoolId,
        targetName: String(cmd.schoolName || schoolId).trim(),
        schoolId,
        previousState,
        newState: override,
        reason: override.reason,
        actorUid: cmd.caller.uid,
        actorName: cmd.caller.name || cmd.caller.email || 'Super Admin',
        actorEmail: cmd.caller.email || '',
        createdAt: override.updatedAt,
      },
    };
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INVALID_OVERRIDE_REQUEST';
    const message =
      code === 'OVERRIDE_REASON_REQUIRED'
        ? 'An administrative reason is required when updating Coding Lab access.'
        : code === 'OVERRIDE_EXPIRY_MUST_BE_FUTURE'
        ? 'Expiration date must be today or in the future.'
        : code === 'INVALID_EXPIRY_DATE'
        ? 'Provide a valid expiration date (YYYY-MM-DD or ISO timestamp).'
        : 'Invalid Coding Lab access override request.';
    return { ok: false, statusCode: 400, code, error: message };
  }
}

export function prepareStudentCodingLabOverrideMutation(
  cmd: SetStudentCodingLabOverrideCommand
): CodingLabOverrideMutationPlan<StudentCodingLabAccessOverride> | CodingLabOverrideMutationError {
  if (!isTrustedSuperAdminCaller(cmd.caller)) {
    return {
      ok: false,
      statusCode: 403,
      code: 'SUPER_ADMIN_REQUIRED',
      error: 'Only a Super Admin can modify individual student Coding Lab access overrides.',
    };
  }

  const studentId = String(cmd.studentId || '').trim();
  if (!studentId) {
    return {
      ok: false,
      statusCode: 400,
      code: 'STUDENT_ID_REQUIRED',
      error: 'Student ID is required.',
    };
  }

  const rawMode = String(cmd.mode || '').trim().toUpperCase();
  if (rawMode !== 'GRANT' && rawMode !== 'REVOKE' && rawMode !== 'DEFAULT') {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_OVERRIDE_MODE',
      error: 'Student Coding Lab override mode must be GRANT, REVOKE, or DEFAULT.',
    };
  }
  const mode = rawMode as StudentCodingLabOverrideMode;
  const previousState = normalizeStudentCodingLabOverride(cmd.previousOverride);
  const now = cmd.now || new Date();

  try {
    const override = buildStudentCodingLabOverridePayload({
      mode,
      reason: cmd.reason,
      expiresAt: cmd.expiresAt,
      actorUid: cmd.caller.uid,
      actorName: cmd.caller.name || cmd.caller.email || 'Super Admin',
      previousOverride: previousState,
      now,
    });

    const auditAction =
      mode === 'GRANT'
        ? 'GRANT_STUDENT_CODING_LAB_ACCESS'
        : mode === 'REVOKE'
        ? 'REVOKE_STUDENT_CODING_LAB_ACCESS'
        : 'RESET_STUDENT_CODING_LAB_ACCESS';

    return {
      ok: true,
      override,
      // Explicitly ONLY writes codingLabAccessOverride + updatedAt; never mutates accountStatus or billing fields
      docPatch: {
        codingLabAccessOverride: override,
        updatedAt: override.updatedAt,
      },
      auditEntry: {
        action: auditAction,
        targetType: 'STUDENT',
        targetId: studentId,
        targetName: String(cmd.studentName || studentId).trim(),
        schoolId: cmd.schoolId ? String(cmd.schoolId).trim() : null,
        previousState,
        newState: override,
        reason: override.reason,
        actorUid: cmd.caller.uid,
        actorName: cmd.caller.name || cmd.caller.email || 'Super Admin',
        actorEmail: cmd.caller.email || '',
        createdAt: override.updatedAt,
      },
    };
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INVALID_OVERRIDE_REQUEST';
    const message =
      code === 'OVERRIDE_REASON_REQUIRED'
        ? 'An administrative reason is required when updating Coding Lab access.'
        : code === 'OVERRIDE_EXPIRY_MUST_BE_FUTURE'
        ? 'Expiration date must be today or in the future.'
        : code === 'INVALID_EXPIRY_DATE'
        ? 'Provide a valid expiration date (YYYY-MM-DD or ISO timestamp).'
        : 'Invalid Coding Lab access override request.';
    return { ok: false, statusCode: 400, code, error: message };
  }
}
