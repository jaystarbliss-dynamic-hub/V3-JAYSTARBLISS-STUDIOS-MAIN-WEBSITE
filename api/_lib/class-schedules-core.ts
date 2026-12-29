import {
  addDaysToDateKey,
  getLagosNowParts,
  isConflictedSchedule,
  isScheduleVisibleToNonAdmin,
  isValidDateKey,
  isValidScheduleStatus,
  normalizeScheduleForViewer,
  type NormalizedScheduleRecord,
  type ScheduleViewerScope,
} from "./schedule-link-planner.ts";
import { ORG_DEFAULT_TIME_ZONE, normalizeIanaTimeZone } from "./timezone-core.ts";

export interface StudentMatchIdentity {
  ids: Set<string>;
  emails: Set<string>;
  schoolIds: Set<string>;
  schoolNames: Set<string>;
  classes: Set<string>;
  programIds: Set<string>;
  programNames: Set<string>;
}

export interface ParentChildIdentity {
  childId: string;
  childName: string;
  identity: StudentMatchIdentity;
}

export interface TutorMatchIdentity {
  ids: Set<string>;
  names: Set<string>;
  emails: Set<string>;
}

export interface TutorAuthScope {
  schoolIds: Set<string>;
  studentIds: Set<string>;
}

export interface SchoolAuthScope {
  schoolIds: Set<string>;
  schoolNames: Set<string>;
}

const ADMIN_ROLES = new Set([
  "ADMIN",
  "SUPER_ADMIN",
  "SUPERADMIN",
  "EDUCATION_ADMIN",
  "CMS_ADMIN",
  "ACADEMIC_ADMIN",
  "ACADEMIC_SUPPORT_ADMIN",
]);

const TUTOR_ROLES = new Set(["TUTOR", "STAFF", "INSTRUCTOR", "FACULTY", "TEACHER"]);
const SCHOOL_ROLES = new Set(["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN", "INSTITUTION"]);
const STUDENT_ROLES = new Set(["STUDENT", "CADET"]);
const INDIVIDUAL_STUDENT_ROLES = new Set(["INDIVIDUAL_STUDENT", "INDIVIDUALSTUDENT"]);
const PARENT_ROLES = new Set(["PARENT"]);

export function normStr(value: unknown): string {
  return String(value || "").trim().toLowerCase();
}

export function resolveScheduleViewerRole(rawRole: unknown): ScheduleViewerScope | null {
  const role = String(rawRole || "").trim().toUpperCase();
  if (!role) return null;
  if (ADMIN_ROLES.has(role)) return "ADMIN";
  if (TUTOR_ROLES.has(role)) return "TUTOR";
  if (SCHOOL_ROLES.has(role)) return "SCHOOL";
  if (INDIVIDUAL_STUDENT_ROLES.has(role)) return "INDIVIDUAL_STUDENT";
  if (STUDENT_ROLES.has(role)) return "STUDENT";
  if (PARENT_ROLES.has(role)) return "PARENT";
  return null;
}

export function isUserAccountDisabled(user: Record<string, any>): boolean {
  const accStatus = String(user?.accountStatus || "").trim().toUpperCase();
  const status = String(user?.status || "").trim().toUpperCase();
  return (
    accStatus === "DISABLED" ||
    accStatus === "SUSPENDED" ||
    accStatus === "BANNED" ||
    status === "DISABLED" ||
    status === "SUSPENDED" ||
    status === "BANNED"
  );
}

/**
 * Pure calendar weekly recurrence date generator (immune to server/browser DST shifts).
 */
export function generateWeeklyDateKey(startDate: string, weekIndex: number): string {
  return addDaysToDateKey(String(startDate || "").trim().slice(0, 10), weekIndex * 7);
}

export function canTutorAccessScheduleRecord(
  record: Record<string, any>,
  identity: TutorMatchIdentity,
  scope?: TutorAuthScope
): boolean {
  if (!record) return false;
  if (record.tutorId && identity.ids.has(String(record.tutorId))) return true;
  if (record.staffId && identity.ids.has(String(record.staffId))) return true;
  if (record.assignedTutorId && identity.ids.has(String(record.assignedTutorId))) return true;
  if (
    Array.isArray(record.tutorIds) &&
    record.tutorIds.some((tid: unknown) => identity.ids.has(String(tid || "")))
  ) {
    return true;
  }
  if (
    Array.isArray(record.coTutorIds) &&
    record.coTutorIds.some((tid: unknown) => identity.ids.has(String(tid || "")))
  ) {
    return true;
  }
  if (record.createdByUid && identity.ids.has(String(record.createdByUid))) return true;
  if (record.createdBy && identity.ids.has(String(record.createdBy))) return true;
  if (record.tutorName && identity.names.has(normStr(record.tutorName))) return true;
  if (record.tutorEmail && identity.emails.has(normStr(record.tutorEmail))) return true;
  if (scope) {
    if (record.schoolId && scope.schoolIds.has(String(record.schoolId))) return true;
    if (record.studentId && scope.studentIds.has(String(record.studentId))) return true;
  }
  return false;
}

export function matchesVerifiedSchoolRecord(
  record: Record<string, any>,
  schoolScope: SchoolAuthScope
): boolean {
  if (!record) return false;
  const rid = normStr(record.schoolId);
  if (rid && schoolScope.schoolIds.has(rid)) return true;

  // Fallback to exact verified schoolName ONLY when record lacks conflicting schoolId
  const rn = normStr(record.schoolName);
  if (!rid && rn && schoolScope.schoolNames.has(rn)) return true;
  return false;
}

export function matchesStudentIdentityRecord(
  record: Record<string, any>,
  identity: StudentMatchIdentity
): boolean {
  if (!record) return false;
  const target = normStr(record.targetType);
  const recordStudentId = String(record.studentId || "").trim();
  const recordStudentEmail = normStr(record.studentEmail);
  const isPrivateTarget =
    ["student", "individual", "private", "parent"].includes(target) || Boolean(recordStudentId);

  if (isPrivateTarget && !record.schoolId) {
    return Boolean(
      (recordStudentId && identity.ids.has(recordStudentId)) ||
        (recordStudentEmail && identity.emails.has(recordStudentEmail))
    );
  }

  if (identity.schoolIds.size === 0 && identity.schoolNames.size === 0) return false;

  const recordSchoolId = String(record.schoolId || "").trim();
  const recordSchoolName = normStr(record.schoolName);
  const schoolMatch = Boolean(
    (recordSchoolId && identity.schoolIds.has(recordSchoolId)) ||
      (!recordSchoolId && recordSchoolName && identity.schoolNames.has(recordSchoolName))
  );
  if (!schoolMatch) return false;

  const rProgId = normStr(record.programId || record.programmeId);
  const rProgName = normStr(record.programName || record.programmeName);
  if ((rProgId || rProgName) && (identity.programIds.size > 0 || identity.programNames.size > 0)) {
    let progOk = false;
    if (rProgId && identity.programIds.has(rProgId)) progOk = true;
    if (rProgName && identity.programNames.has(rProgName)) progOk = true;
    if (!progOk && rProgName) {
      for (const enrolledProg of identity.programNames) {
        if (enrolledProg.includes(rProgName) || rProgName.includes(enrolledProg)) {
          progOk = true;
          break;
        }
      }
    }
    if (!progOk) return false;
  }

  const recordClasses = Array.isArray(record.classLevels)
    ? record.classLevels.map((value: unknown) => normStr(value)).filter(Boolean)
    : record.classLevel && normStr(record.classLevel) !== "all classes"
      ? [normStr(record.classLevel)]
      : [];

  if (!recordClasses.length || identity.classes.size === 0) return true;
  return recordClasses.some((level: string) => identity.classes.has(level));
}

export interface ViewerFilterInput {
  viewerRole: ScheduleViewerScope;
  viewerTimeZone?: string;
  includeConflicted?: boolean;
  uid: string;
  userEmail?: string;
  rawRecords: Array<Record<string, any>>;
  schoolScope?: SchoolAuthScope;
  studentIdentity?: StudentMatchIdentity;
  parentChildren?: ParentChildIdentity[];
  lockedChildIds?: Set<string>;
  tutorIdentity?: TutorMatchIdentity;
  tutorScope?: TutorAuthScope;
  adminFilters?: {
    schoolId?: string;
    studentId?: string;
    tutorId?: string;
  };
  fromDate?: string;
  toDate?: string;
  statusFilter?: string;
  limit?: number;
  cursor?: string | null;
  now?: Date;
}

export interface ViewerFilterResult {
  schedules: NormalizedScheduleRecord[];
  conflictedSchedules: NormalizedScheduleRecord[];
  allMatchedNormalized: NormalizedScheduleRecord[];
  effectiveTimeZone: string;
  pagination: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
    returnedCount: number;
    totalMatched: number;
  };
}

/**
 * Pure filtering, parent/child matching, authoritative absolute-instant normalization,
 * viewer time-zone projection, conflict isolation, deduplication, deterministic sorting,
 * and cursor pagination across ALL authorized portal roles.
 *
 * Conflict-safety guarantee:
 * - Non-admin viewers (STUDENT, INDIVIDUAL_STUDENT, PARENT, SCHOOL, TUTOR active calendar)
 *   NEVER receive CONFLICTED, DRAFT, or PENDING_CONFIRMATION records in `schedules`.
 * - Admins receive `conflictedSchedules` separately for the Conflict Resolution Centre,
 *   and may optionally include them in `schedules` via `includeConflicted: true`.
 */
export function filterAndNormalizeSchedulesForViewer(
  input: ViewerFilterInput
): ViewerFilterResult {
  const now = input.now || new Date();
  const viewerTimeZone = normalizeIanaTimeZone(input.viewerTimeZone, ORG_DEFAULT_TIME_ZONE);
  const lockedChildSet = input.lockedChildIds || new Set<string>();
  const dedupMap = new Map<string, NormalizedScheduleRecord>();
  const conflictedMap = new Map<string, NormalizedScheduleRecord>();

  const fromDate =
    input.fromDate && isValidDateKey(input.fromDate) ? String(input.fromDate).trim() : "";
  const toDate =
    input.toDate && isValidDateKey(input.toDate) ? String(input.toDate).trim() : "";
  const rawStatusFilter = String(input.statusFilter || "").trim().toUpperCase();
  const statusFilter =
    rawStatusFilter && isValidScheduleStatus(rawStatusFilter) ? rawStatusFilter : "";

  for (const r of input.rawRecords) {
    if (!r || !r.id || r.isArchived || r.archivedAt) continue;

    let allowed = false;
    let matchedChildIds: string[] = [];
    let matchedChildNames: string[] = [];

    if (input.viewerRole === "ADMIN") {
      allowed = true;
      if (input.adminFilters?.schoolId && String(r.schoolId || "") !== input.adminFilters.schoolId) {
        allowed = false;
      }
      if (
        allowed &&
        input.adminFilters?.studentId &&
        String(r.studentId || "") !== input.adminFilters.studentId
      ) {
        allowed = false;
      }
      if (
        allowed &&
        input.adminFilters?.tutorId &&
        String(r.tutorId || "") !== input.adminFilters.tutorId &&
        !(
          Array.isArray(r.tutorIds) &&
          r.tutorIds.map(String).includes(input.adminFilters.tutorId)
        )
      ) {
        allowed = false;
      }
    } else if (input.viewerRole === "TUTOR") {
      allowed = canTutorAccessScheduleRecord(
        r,
        input.tutorIdentity || { ids: new Set([input.uid]), names: new Set(), emails: new Set() },
        input.tutorScope
      );
    } else if (input.viewerRole === "SCHOOL") {
      allowed = matchesVerifiedSchoolRecord(
        r,
        input.schoolScope || { schoolIds: new Set(), schoolNames: new Set() }
      );
    } else if (
      input.viewerRole === "STUDENT" ||
      input.viewerRole === "INDIVIDUAL_STUDENT"
    ) {
      allowed = Boolean(
        input.studentIdentity && matchesStudentIdentityRecord(r, input.studentIdentity)
      );
    } else if (input.viewerRole === "PARENT") {
      if (lockedChildSet.size > 0 && r.studentId && lockedChildSet.has(String(r.studentId))) {
        allowed = false;
      } else {
        const directParent =
          String(r.parentId || "") === input.uid ||
          (input.userEmail && normStr(r.parentEmail) === normStr(input.userEmail));

        const matchingChildren = (input.parentChildren || []).filter((child) =>
          matchesStudentIdentityRecord(r, child.identity)
        );
        if (matchingChildren.length > 0) {
          matchedChildIds = matchingChildren.map((c) => c.childId);
          matchedChildNames = matchingChildren.map((c) => c.childName);
          allowed = true;
        } else if (directParent) {
          if (r.studentId) matchedChildIds = [String(r.studentId)];
          if (r.studentName) matchedChildNames = [String(r.studentName)];
          allowed = true;
        }
      }
    }

    if (!allowed) continue;

    const normalized = normalizeScheduleForViewer(r, {
      viewerScope: input.viewerRole,
      viewerTimeZone,
      nowOrLagos: now,
      matchedChildIds,
      matchedChildNames,
    });

    const isConflictedOrPending =
      isConflictedSchedule(normalized) || Boolean(normalized.hasPendingConflict);

    // Collect admin conflict queue records before active filtering
    if (input.viewerRole === "ADMIN" && isConflictedOrPending) {
      conflictedMap.set(normalized.id, normalized);
    }

    // Strict conflict isolation: non-admin viewers NEVER see CONFLICTED/DRAFT/PENDING_CONFIRMATION in active calendars
    if (input.viewerRole !== "ADMIN" && !isScheduleVisibleToNonAdmin(normalized)) {
      continue;
    }

    // For admins, exclude CONFLICTED/DRAFT from active schedule list unless explicitly requested or filtered
    if (
      input.viewerRole === "ADMIN" &&
      !input.includeConflicted &&
      statusFilter !== "CONFLICTED" &&
      statusFilter !== "DRAFT" &&
      statusFilter !== "PENDING_CONFIRMATION" &&
      !isScheduleVisibleToNonAdmin(normalized)
    ) {
      continue;
    }

    // Filter date bounds using viewer-local displayDate so cross-midnight sessions appear on the right viewer date
    const effectiveFilterDate = normalized.displayDate || normalized.date;
    if (fromDate && (!effectiveFilterDate || effectiveFilterDate < fromDate)) continue;
    if (toDate && (!effectiveFilterDate || effectiveFilterDate > toDate)) continue;
    if (statusFilter && normalized.status !== statusFilter) continue;

    dedupMap.set(normalized.id, normalized);
  }

  const sortChronologically = (a: NormalizedScheduleRecord, b: NormalizedScheduleRecord) => {
    if (a.startAtIso && b.startAtIso && a.startAtIso !== b.startAtIso) {
      return a.startAtIso.localeCompare(b.startAtIso);
    }
    const cmpDate = (a.displayDate || a.date || "").localeCompare(b.displayDate || b.date || "");
    if (cmpDate !== 0) return cmpDate;
    const cmpTime = (a.displayStartTime || a.startTime || "").localeCompare(
      b.displayStartTime || b.startTime || ""
    );
    if (cmpTime !== 0) return cmpTime;
    return a.id.localeCompare(b.id);
  };

  const allMatchedNormalized = Array.from(dedupMap.values()).sort(sortChronologically);
  const conflictedSchedules = Array.from(conflictedMap.values()).sort(sortChronologically);

  const clampedLimit = Math.max(1, Math.min(500, Number(input.limit || 250)));
  let startIndex = 0;
  if (input.cursor) {
    const idx = allMatchedNormalized.findIndex((item) => item.id === input.cursor);
    if (idx >= 0) startIndex = idx + 1;
  }

  const page = allMatchedNormalized.slice(startIndex, startIndex + clampedLimit);
  const hasMore = startIndex + clampedLimit < allMatchedNormalized.length;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    schedules: page,
    conflictedSchedules,
    allMatchedNormalized,
    effectiveTimeZone: viewerTimeZone,
    pagination: {
      limit: clampedLimit,
      hasMore,
      nextCursor,
      returnedCount: page.length,
      totalMatched: allMatchedNormalized.length,
    },
  };
}

export function classifyScheduleApiError(error: any): {
  statusCode: number;
  code: string;
  message: string;
} {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");

  if (
    msg === "AUTH_REQUIRED" ||
    code.startsWith("auth/") ||
    msg.toLowerCase().includes("id token")
  ) {
    return {
      statusCode: 401,
      code: "UNAUTHENTICATED",
      message: "Valid portal authentication is required to access class schedules.",
    };
  }
  if (msg === "ACCOUNT_DISABLED" || msg === "ROLE_FORBIDDEN") {
    return {
      statusCode: 403,
      code: msg,
      message: "Your account is not permitted to access this schedule resource.",
    };
  }
  if (error instanceof SyntaxError) {
    return {
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Malformed JSON request payload.",
    };
  }
  const numericCode = Number(error?.code);
  if (
    numericCode === 8 ||
    code === "resource-exhausted" ||
    code === "RESOURCE_EXHAUSTED" ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("Quota exceeded") ||
    msg.includes("429")
  ) {
    return {
      statusCode: 429,
      code: "QUOTA_EXHAUSTED",
      message: "Schedule service is temporarily rate-limited. Please retry shortly.",
    };
  }
  if (
    msg.includes("Firebase Admin") ||
    msg.includes("not configured") ||
    numericCode === 14 ||
    code === "unavailable"
  ) {
    return {
      statusCode: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "Schedule backend is temporarily unavailable.",
    };
  }
  return {
    statusCode: 500,
    code: "INTERNAL_ERROR",
    message: "Unable to process class schedules request.",
  };
}
