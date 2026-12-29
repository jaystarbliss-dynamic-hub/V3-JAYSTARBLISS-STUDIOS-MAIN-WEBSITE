/**
 * Pure Conflict-Safe Class Scheduling Core Engine
 *
 * Detects overlapping absolute-instant bookings across:
 *  - Primary, co-assigned, multi-tutor, and substitute tutor assignments
 *  - Private / 1-on-1 student bookings
 *  - Physical classroom / venue bookings
 *
 * Guarantees:
 *  - Always compares exact UTC instants (`startAtMs`, `endAtMs`), never raw local strings.
 *  - Adjacent back-to-back sessions (e.g. 15:00–16:00 and 16:00–17:00) do NOT conflict.
 *  - Only active resource-blocking schedules (`SCHEDULED`, `ONGOING`, `COMPLETED`, `ATTENDED`)
 *    can cause a conflict; `CANCELLED`, `RESCHEDULED`, `CONFLICTED`, `DRAFT`, `PENDING_CONFIRMATION`,
 *    `ABSENT`, `NOT_COMPLETED`, and archived records never block slots.
 *  - Produces deterministic, lexicographically sorted reservation lock keys (`tutorScheduleSlots`)
 *    for deadlock-free Firestore transactions.
 */

import {
  ORG_DEFAULT_TIME_ZONE,
  addCalendarDays,
  instantToZonedParts,
  resolveScheduleInstants,
} from "./timezone-core.ts";
import { isScheduleBlockingResourceSlot } from "./schedule-link-planner.ts";

export type ScheduleConflictKind = "TUTOR_OVERLAP" | "STUDENT_OVERLAP" | "ROOM_OVERLAP";

export type ScheduleConflictSource =
  | "CREATION"
  | "EDIT"
  | "RESCHEDULE"
  | "TUTOR_REASSIGNMENT"
  | "LEGACY_SCAN"
  | "CONCURRENT_RACE";

export interface ScheduleConflictItem {
  kind: ScheduleConflictKind;
  resourceId: string;
  resourceLabel: string;
  conflictingScheduleId: string;
  conflictingTitle: string;
  conflictingProgramName: string;
  conflictingTutorId: string | null;
  conflictingTutorName: string | null;
  conflictingStartAtIso: string;
  conflictingEndAtIso: string;
  conflictingScheduleTimeZone: string;
  conflictingDate: string;
  conflictingStartTime: string;
  conflictingEndTime: string;
  reason: string;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflicts: ScheduleConflictItem[];
  summary: string;
}

export interface SlotLockEntry {
  scheduleId: string;
  title: string;
  programName: string;
  startAtMs: number;
  endAtMs: number;
  startAtIso: string;
  endAtIso: string;
  scheduleTimeZone: string;
  date: string;
  startTime: string;
  endTime: string;
  tutorId: string;
  tutorName: string;
  tutorIds: string[];
  studentId: string;
  studentName: string;
  schoolId: string;
  deliveryMode: string;
  locationRoom: string;
}

export interface PendingConflictEditRecord {
  proposedDate: string;
  proposedStartTime: string;
  proposedEndTime: string;
  proposedTimeZone: string;
  proposedStartAtIso: string | null;
  proposedEndAtIso: string | null;
  proposedTutorId: string;
  proposedTutorName: string;
  proposedTutorIds: string[];
  proposedDeliveryMode: string;
  proposedLocationRoom: string;
  proposedTitle?: string;
  proposedProgramName?: string;
  proposedMeetingLink?: string;
  source: ScheduleConflictSource;
  conflicts: ScheduleConflictItem[];
  summary: string;
  detectedAt: string;
  proposedByUid: string;
  proposedByName: string;
}

/**
 * Exact half-open interval overlap test `[aStart, aEnd) ∩ [bStart, bEnd) ≠ ∅`.
 * Back-to-back sessions where `aEnd === bStart` do NOT overlap.
 */
export function doInstantsOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): boolean {
  if (
    !Number.isFinite(aStartMs) ||
    !Number.isFinite(aEndMs) ||
    !Number.isFinite(bStartMs) ||
    !Number.isFinite(bEndMs)
  ) {
    return false;
  }
  if (aEndMs <= aStartMs || bEndMs <= bStartMs) return false;
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

/**
 * Extracts all unique required tutor IDs from a schedule record
 * (primary tutor, co-tutors, substitute tutor, legacy staffId/assignedTutorId).
 */
export function extractRequiredTutorIds(record: Record<string, any> | null | undefined): string[] {
  if (!record) return [];
  const rawList: unknown[] = [
    record.tutorId,
    record.staffId,
    record.assignedTutorId,
    record.substituteTutorId,
    ...(Array.isArray(record.tutorIds) ? record.tutorIds : []),
    ...(Array.isArray(record.coTutorIds) ? record.coTutorIds : []),
  ];
  const unique = new Set<string>();
  for (const val of rawList) {
    const clean = String(val || "").trim();
    if (clean) unique.add(clean);
  }
  return Array.from(unique).sort();
}

export function extractPrivateStudentId(record: Record<string, any> | null | undefined): string {
  if (!record) return "";
  const targetType = String(record.targetType || "").trim().toLowerCase();
  const hasSchool = Boolean(String(record.schoolId || "").trim());
  const studentId = String(record.studentId || "").trim();
  if (!studentId) return "";
  // Only enforce individual student booking exclusivity for non-school private/individual/parent sessions
  if (targetType === "school" && hasSchool) return "";
  return studentId;
}

export function extractPhysicalRoomKey(record: Record<string, any> | null | undefined): {
  roomKey: string;
  roomLabel: string;
} {
  if (!record) return { roomKey: "", roomLabel: "" };
  const deliveryMode = String(record.deliveryMode || "online").trim().toLowerCase();
  const room = String(record.locationRoom || "").trim();
  if (deliveryMode !== "physical" || !room) return { roomKey: "", roomLabel: "" };
  const schoolId = String(record.schoolId || "studio").trim().toLowerCase();
  const normalizedRoom = room.toLowerCase().replace(/\s+/g, " ");
  return {
    roomKey: `${schoolId}::${normalizedRoom}`,
    roomLabel: room,
  };
}

function sanitizeLockSegment(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .slice(0, 80);
}

/**
 * Returns all UTC calendar date keys (`YYYY-MM-DD`) spanned by `[startAtMs, endAtMs)`.
 */
export function getUtcDateKeysForInterval(startAtMs: number, endAtMs: number): string[] {
  if (!Number.isFinite(startAtMs) || !Number.isFinite(endAtMs) || endAtMs <= startAtMs) {
    return [];
  }
  const startKey = instantToZonedParts(startAtMs, "UTC").dateKey;
  const endKey = instantToZonedParts(Math.max(startAtMs, endAtMs - 1), "UTC").dateKey;
  if (startKey === endKey) return [startKey];
  const keys = [startKey];
  let cursor = startKey;
  for (let i = 0; i < 4 && cursor < endKey; i += 1) {
    cursor = addCalendarDays(cursor, 1);
    keys.push(cursor);
  }
  return keys;
}

/**
 * Returns a +/-1 day date-key window around a candidate's date(s) for bounded legacy queries.
 */
export function getCandidateDateSearchWindow(record: Record<string, any>): string[] {
  const instants = resolveScheduleInstants(record);
  const keys = new Set<string>();
  const sourceDate = String(record.date || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) {
    keys.add(addCalendarDays(sourceDate, -1));
    keys.add(sourceDate);
    keys.add(addCalendarDays(sourceDate, 1));
  }
  if (instants.startAtMs && instants.endAtMs) {
    const utcKeys = getUtcDateKeysForInterval(instants.startAtMs, instants.endAtMs);
    for (const k of utcKeys) {
      keys.add(addCalendarDays(k, -1));
      keys.add(k);
      keys.add(addCalendarDays(k, 1));
    }
    const lagosKey = instantToZonedParts(instants.startAtMs, ORG_DEFAULT_TIME_ZONE).dateKey;
    keys.add(addCalendarDays(lagosKey, -1));
    keys.add(lagosKey);
    keys.add(addCalendarDays(lagosKey, 1));
  }
  return Array.from(keys).sort().slice(0, 10); // Firestore `in` supports up to 30; keep tight <= 10
}

/**
 * Builds deterministic, lexicographically sorted `tutorScheduleSlots` document IDs
 * for transactional locking across all required tutors, private student, and physical room.
 */
export function buildResourceSlotLockIds(record: Record<string, any>): string[] {
  const instants = resolveScheduleInstants(record);
  if (!instants.startAtMs || !instants.endAtMs || instants.endAtMs <= instants.startAtMs) {
    return [];
  }
  const utcDateKeys = getUtcDateKeysForInterval(instants.startAtMs, instants.endAtMs);
  const ids = new Set<string>();

  for (const tutorId of extractRequiredTutorIds(record)) {
    for (const dateKey of utcDateKeys) {
      ids.add(`tutor__${sanitizeLockSegment(tutorId)}__${dateKey}`);
    }
  }

  const studentId = extractPrivateStudentId(record);
  if (studentId) {
    for (const dateKey of utcDateKeys) {
      ids.add(`student__${sanitizeLockSegment(studentId)}__${dateKey}`);
    }
  }

  const { roomKey } = extractPhysicalRoomKey(record);
  if (roomKey) {
    for (const dateKey of utcDateKeys) {
      ids.add(`room__${sanitizeLockSegment(roomKey)}__${dateKey}`);
    }
  }

  return Array.from(ids).sort();
}

export function buildSlotLockEntry(record: Record<string, any>): SlotLockEntry | null {
  const id = String(record.id || "").trim();
  if (!id) return null;
  const instants = resolveScheduleInstants(record);
  if (!instants.startAtMs || !instants.endAtMs || instants.endAtMs <= instants.startAtMs) {
    return null;
  }
  const tutorIds = extractRequiredTutorIds(record);
  return {
    scheduleId: id,
    title: String(record.title || record.programName || "Class Session").trim(),
    programName: String(record.programName || record.programmeName || record.title || "").trim(),
    startAtMs: instants.startAtMs,
    endAtMs: instants.endAtMs,
    startAtIso: instants.startAtIso || new Date(instants.startAtMs).toISOString(),
    endAtIso: instants.endAtIso || new Date(instants.endAtMs).toISOString(),
    scheduleTimeZone: instants.scheduleTimeZone,
    date: instants.sourceDateKey || String(record.date || "").slice(0, 10),
    startTime: instants.sourceStartTime || String(record.startTime || ""),
    endTime: instants.sourceEndTime || String(record.endTime || ""),
    tutorId: String(record.tutorId || tutorIds[0] || "").trim(),
    tutorName: String(record.tutorName || "").trim(),
    tutorIds,
    studentId: extractPrivateStudentId(record),
    studentName: String(record.studentName || "").trim(),
    schoolId: String(record.schoolId || "").trim(),
    deliveryMode: String(record.deliveryMode || "online").trim().toLowerCase(),
    locationRoom: String(record.locationRoom || "").trim(),
  };
}

/**
 * Pure conflict detector comparing a candidate class booking against existing schedules
 * and/or transactional `tutorScheduleSlots` lock entries using exact absolute instants.
 */
export function detectScheduleConflicts(params: {
  candidate: Record<string, any>;
  existingSchedules?: Array<Record<string, any>>;
  existingSlotEntries?: SlotLockEntry[];
  excludeScheduleIds?: Iterable<string>;
}): ConflictCheckResult {
  const excludeSet = new Set<string>();
  if (params.candidate?.id) excludeSet.add(String(params.candidate.id));
  if (params.excludeScheduleIds) {
    for (const id of params.excludeScheduleIds) {
      if (id) excludeSet.add(String(id));
    }
  }

  const candInstants = resolveScheduleInstants(params.candidate);
  if (
    !candInstants.startAtMs ||
    !candInstants.endAtMs ||
    candInstants.endAtMs <= candInstants.startAtMs
  ) {
    return { hasConflict: false, conflicts: [], summary: "" };
  }

  const candTutorIds = new Set(extractRequiredTutorIds(params.candidate));
  const candStudentId = extractPrivateStudentId(params.candidate);
  const candRoom = extractPhysicalRoomKey(params.candidate);

  // Merge existing schedules and lock entries by scheduleId (deduplicated)
  const normalizedExisting = new Map<string, SlotLockEntry>();

  for (const entry of params.existingSlotEntries || []) {
    if (!entry?.scheduleId || excludeSet.has(entry.scheduleId)) continue;
    normalizedExisting.set(entry.scheduleId, entry);
  }

  for (const raw of params.existingSchedules || []) {
    const id = String(raw?.id || "").trim();
    if (!id || excludeSet.has(id)) continue;
    if (!isScheduleBlockingResourceSlot(raw)) continue;
    const entry = buildSlotLockEntry(raw);
    if (entry) normalizedExisting.set(id, entry);
  }

  const conflicts: ScheduleConflictItem[] = [];
  const seenConflictKeys = new Set<string>();

  const pushConflict = (item: ScheduleConflictItem) => {
    const dedup = `${item.kind}::${item.resourceId}::${item.conflictingScheduleId}`;
    if (seenConflictKeys.has(dedup)) return;
    seenConflictKeys.add(dedup);
    conflicts.push(item);
  };

  for (const existing of normalizedExisting.values()) {
    if (
      !doInstantsOverlap(
        candInstants.startAtMs,
        candInstants.endAtMs,
        existing.startAtMs,
        existing.endAtMs
      )
    ) {
      continue;
    }

    // 1. Check all required tutors (supports single tutor, multi-tutor, co-tutor, substitute)
    for (const existingTutorId of existing.tutorIds) {
      if (candTutorIds.has(existingTutorId)) {
        const tutorLabel = existing.tutorName || String(params.candidate.tutorName || existingTutorId);
        pushConflict({
          kind: "TUTOR_OVERLAP",
          resourceId: existingTutorId,
          resourceLabel: tutorLabel,
          conflictingScheduleId: existing.scheduleId,
          conflictingTitle: existing.title,
          conflictingProgramName: existing.programName,
          conflictingTutorId: existingTutorId,
          conflictingTutorName: tutorLabel,
          conflictingStartAtIso: existing.startAtIso,
          conflictingEndAtIso: existing.endAtIso,
          conflictingScheduleTimeZone: existing.scheduleTimeZone,
          conflictingDate: existing.date,
          conflictingStartTime: existing.startTime,
          conflictingEndTime: existing.endTime,
          reason: `Tutor ${tutorLabel} is already booked for "${existing.title}" (${existing.date} ${existing.startTime}–${existing.endTime} ${existing.scheduleTimeZone}).`,
        });
      }
    }

    // 2. Check private 1-on-1 student overlap
    if (candStudentId && existing.studentId && candStudentId === existing.studentId) {
      const studentLabel = existing.studentName || String(params.candidate.studentName || candStudentId);
      pushConflict({
        kind: "STUDENT_OVERLAP",
        resourceId: candStudentId,
        resourceLabel: studentLabel,
        conflictingScheduleId: existing.scheduleId,
        conflictingTitle: existing.title,
        conflictingProgramName: existing.programName,
        conflictingTutorId: existing.tutorId || null,
        conflictingTutorName: existing.tutorName || null,
        conflictingStartAtIso: existing.startAtIso,
        conflictingEndAtIso: existing.endAtIso,
        conflictingScheduleTimeZone: existing.scheduleTimeZone,
        conflictingDate: existing.date,
        conflictingStartTime: existing.startTime,
        conflictingEndTime: existing.endTime,
        reason: `Student ${studentLabel} already has "${existing.title}" scheduled during this time (${existing.date} ${existing.startTime}–${existing.endTime} ${existing.scheduleTimeZone}).`,
      });
    }

    // 3. Check physical classroom / venue overlap
    if (candRoom.roomKey) {
      const existingRoom = extractPhysicalRoomKey(existing);
      if (existingRoom.roomKey && existingRoom.roomKey === candRoom.roomKey) {
        pushConflict({
          kind: "ROOM_OVERLAP",
          resourceId: candRoom.roomKey,
          resourceLabel: candRoom.roomLabel,
          conflictingScheduleId: existing.scheduleId,
          conflictingTitle: existing.title,
          conflictingProgramName: existing.programName,
          conflictingTutorId: existing.tutorId || null,
          conflictingTutorName: existing.tutorName || null,
          conflictingStartAtIso: existing.startAtIso,
          conflictingEndAtIso: existing.endAtIso,
          conflictingScheduleTimeZone: existing.scheduleTimeZone,
          conflictingDate: existing.date,
          conflictingStartTime: existing.startTime,
          conflictingEndTime: existing.endTime,
          reason: `Classroom "${candRoom.roomLabel}" is already reserved for "${existing.title}" (${existing.date} ${existing.startTime}–${existing.endTime} ${existing.scheduleTimeZone}).`,
        });
      }
    }
  }

  const summary =
    conflicts.length === 0
      ? ""
      : conflicts.length === 1
        ? conflicts[0].reason
        : `${conflicts.length} scheduling conflicts detected: ${conflicts[0].reason}`;

  return {
    hasConflict: conflicts.length > 0,
    conflicts,
    summary,
  };
}

/**
 * Pure helper to upsert or remove a schedule entry inside a `tutorScheduleSlots` lock doc's entries array.
 */
export function upsertSlotLockEntries(
  existingEntries: SlotLockEntry[] | undefined,
  entry: SlotLockEntry
): SlotLockEntry[] {
  const filtered = (Array.isArray(existingEntries) ? existingEntries : []).filter(
    (e) => e && e.scheduleId && e.scheduleId !== entry.scheduleId
  );
  filtered.push(entry);
  return filtered.sort((a, b) => a.startAtMs - b.startAtMs);
}

export function removeSlotLockEntry(
  existingEntries: SlotLockEntry[] | undefined,
  scheduleId: string
): SlotLockEntry[] {
  return (Array.isArray(existingEntries) ? existingEntries : []).filter(
    (e) => e && e.scheduleId && e.scheduleId !== scheduleId
  );
}
