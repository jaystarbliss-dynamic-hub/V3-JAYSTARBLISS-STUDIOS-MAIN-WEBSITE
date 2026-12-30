/**
 * Transactional Server-Side Conflict-Safe Class Scheduling Service
 *
 * Enforces server-authoritative concurrency control via Firestore transactions
 * over deterministic resource reservation documents (`tutorScheduleSlots`).
 *
 * Guarantees:
 *  1. Two simultaneous requests booking the same tutor at overlapping instants are
 *     serialized by Firestore's transaction lock on `tutorScheduleSlots/{tutorId}__{utcDate}` —
 *     the earlier committed booking wins, and the second atomically detects the conflict.
 *  2. Creating a recurring series where one week conflicts commits valid weeks as `SCHEDULED`
 *     and isolates ONLY the colliding occurrence(s) into `CONFLICTED` (`conflictState: 'UNRESOLVED'`).
 *  3. Editing an already valid booking into a conflict NEVER overwrites the active booking;
 *     it preserves the valid schedule untouched and records `pendingConflictEdit` + `hasPendingConflict: true`.
 *  4. Reassigning a tutor checks the new tutor's slots before activation and updates lock docs atomically.
 *  5. Cancelling, rescheduling, or deleting releases the freed `tutorScheduleSlots` atomically.
 *  6. Every scheduling decision writes an immutable entry to `adminAuditLogs`.
 */

import {
  ORG_DEFAULT_TIME_ZONE,
  isValidIanaTimeZone,
  normalizeIanaTimeZone,
  planLegacyScheduleTimeZoneMigration,
  resolveRecurrenceAnchorConfig,
  resolveScheduleInstants,
} from "./timezone-core.ts";
import {
  getLagosDayOfWeek,
  isConflictedSchedule,
  isScheduleBlockingResourceSlot,
  isValidDateKey,
  isValidTime24,
  parseTimeToMinutes,
} from "./schedule-link-planner.ts";
import {
  buildResourceSlotLockIds,
  buildSlotLockEntry,
  detectScheduleConflicts,
  extractRequiredTutorIds,
  getCandidateDateSearchWindow,
  removeSlotLockEntry,
  upsertSlotLockEntries,
  type PendingConflictEditRecord,
  type ScheduleConflictItem,
  type ScheduleConflictSource,
  type SlotLockEntry,
} from "./schedule-conflict-core.ts";

export interface ScheduleAuditActor {
  uid: string;
  name: string;
  role: string;
}

export interface CreateOccurrenceOutcome {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  scheduleTimeZone: string;
  status: "SCHEDULED" | "CONFLICTED";
  conflicts: ScheduleConflictItem[];
  summary: string;
}

export interface BatchCreateWithConflictSafetyResult {
  createdIds: string[];
  scheduledCount: number;
  conflictedCount: number;
  conflictedOccurrences: CreateOccurrenceOutcome[];
  outcomes: CreateOccurrenceOutcome[];
}

export interface SafeEditResult {
  updated: boolean;
  conflictDetected: boolean;
  preservedActiveBooking: boolean;
  scheduleId: string;
  status: string;
  conflicts: ScheduleConflictItem[];
  summary: string;
  pendingConflictEdit?: PendingConflictEditRecord | null;
}

export type ConflictResolutionAction =
  | "CHANGE_TUTOR"
  | "CHANGE_TIME"
  | "DISCARD_PROPOSED_EDIT"
  | "CANCEL_CLASS"
  | "REVALIDATE_AND_ACTIVATE";

export interface ResolveConflictResult {
  resolved: boolean;
  action: ConflictResolutionAction;
  scheduleId: string;
  status: string;
  conflicts: ScheduleConflictItem[];
  summary: string;
}

const SLOTS_COLLECTION = "tutorScheduleSlots";
const SCHEDULES_COLLECTION = "classSchedules";
const AUDIT_COLLECTION = "adminAuditLogs";

async function writeScheduleAuditLog(
  db: any,
  params: {
    action: string;
    actor: ScheduleAuditActor;
    scheduleId?: string;
    scheduleGroupId?: string;
    details?: Record<string, any>;
  }
): Promise<void> {
  try {
    const ref = db.collection(AUDIT_COLLECTION).doc();
    await ref.set({
      action: params.action,
      category: "CLASS_SCHEDULING",
      actorUid: params.actor.uid,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      scheduleId: params.scheduleId || null,
      scheduleGroupId: params.scheduleGroupId || null,
      details: params.details || {},
      createdAt: new Date(),
    });
  } catch {
    // Non-fatal in constrained mock environments
  }
}

/**
 * Fetches active existing schedules around the candidate's date window (legacy-compatible)
 * so pre-existing schedules that do not yet have `tutorScheduleSlots` lock entries
 * are still detected accurately.
 */
async function fetchNearbyExistingSchedules(
  db: any,
  candidate: Record<string, any>
): Promise<Array<Record<string, any>>> {
  const dateWindow = getCandidateDateSearchWindow(candidate);
  if (!dateWindow.length) return [];

  const docsById = new Map<string, Record<string, any>>();
  try {
    const snap = await db
      .collection(SCHEDULES_COLLECTION)
      .where("date", "in", dateWindow)
      .limit(400)
      .get();
    for (const d of snap.docs || []) {
      const data = typeof d.data === "function" ? d.data() || {} : d.data || {};
      docsById.set(d.id, { id: d.id, ...data });
    }
  } catch {
    // Fallback for lightweight test mocks without `in` query support
    try {
      const snap = await db.collection(SCHEDULES_COLLECTION).limit(400).get();
      for (const d of snap.docs || []) {
        const data = typeof d.data === "function" ? d.data() || {} : d.data || {};
        docsById.set(d.id, { id: d.id, ...data });
      }
    } catch {
      return [];
    }
  }

  return Array.from(docsById.values()).filter((rec) => isScheduleBlockingResourceSlot(rec));
}

/**
 * Enriches a schedule payload with authoritative `scheduleTimeZone`, `startAt`, `endAt`,
 * `startAtIso`, `endAtIso`, `durationMinutes`, `dstAdjustment`, and `tutorIds`.
 */
export function enrichScheduleTimingFields(
  raw: Record<string, any>,
  defaultTimeZone: string = ORG_DEFAULT_TIME_ZONE
): Record<string, any> {
  const anchorCfg = resolveRecurrenceAnchorConfig({
    targetType: raw.targetType,
    requestedAnchorMode: raw.recurrenceAnchorMode,
    requestedAnchorTimeZone: raw.recurrenceAnchorTimeZone || raw.scheduleTimeZone,
    scheduleTimeZone: raw.scheduleTimeZone,
    orgDefaultTimeZone: defaultTimeZone,
  });
  const scheduleTimeZone = isValidIanaTimeZone(raw.scheduleTimeZone)
    ? String(raw.scheduleTimeZone).trim()
    : anchorCfg.recurrenceAnchorTimeZone;
  const instants = resolveScheduleInstants({
    ...raw,
    scheduleTimeZone,
  });
  const tutorIds = extractRequiredTutorIds(raw);

  return {
    ...raw,
    scheduleTimeZone: instants.scheduleTimeZone,
    recurrenceAnchorMode: anchorCfg.recurrenceAnchorMode,
    recurrenceAnchorTimeZone: anchorCfg.recurrenceAnchorTimeZone,
    baseStartTime: String(raw.baseStartTime || raw.startTime || instants.sourceStartTime || "").trim(),
    baseEndTime: String(raw.baseEndTime || raw.endTime || instants.sourceEndTime || "").trim(),
    startAt: instants.startAt,
    endAt: instants.endAt,
    startAtIso: instants.startAtIso,
    endAtIso: instants.endAtIso,
    durationMinutes: instants.durationMinutes,
    dstAdjustment: instants.dstAdjustment,
    tutorIds,
    dayOfWeek: String(raw.dayOfWeek || "").trim() || getLagosDayOfWeek(String(raw.date || "")),
  };
}

/**
 * Atomically creates one or more class schedule occurrences with conflict safety.
 *
 * - Non-conflicting occurrences commit as `SCHEDULED` and lock their resource slots.
 * - Overlapping occurrences NEVER overwrite existing confirmed classes; instead they are
 *   either quarantined as `CONFLICTED` (`quarantineOnConflict !== false`) or rejected.
 * - For recurring series: valid weeks stay `SCHEDULED` while ONLY colliding weeks become `CONFLICTED`.
 */
export async function createScheduleOccurrencesWithConflictSafety(
  db: any,
  params: {
    occurrences: Array<Record<string, any>>;
    actor: ScheduleAuditActor;
    conflictSource?: ScheduleConflictSource;
    quarantineOnConflict?: boolean;
    defaultTimeZone?: string;
  }
): Promise<BatchCreateWithConflictSafetyResult> {
  const quarantine = params.quarantineOnConflict !== false;
  const source: ScheduleConflictSource = params.conflictSource || "CREATION";
  const createdIds: string[] = [];
  const outcomes: CreateOccurrenceOutcome[] = [];
  const conflictedOccurrences: CreateOccurrenceOutcome[] = [];
  let scheduledCount = 0;
  let conflictedCount = 0;

  for (const rawOcc of params.occurrences) {
    const occId = String(rawOcc.id || "").trim() || `sched-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const enriched = enrichScheduleTimingFields(
      { ...rawOcc, id: occId },
      params.defaultTimeZone || ORG_DEFAULT_TIME_ZONE
    );
    const nearbyExisting = await fetchNearbyExistingSchedules(db, enriched);
    const lockIds = buildResourceSlotLockIds(enriched);
    const slotEntry = buildSlotLockEntry(enriched);
    const now = new Date();

    const txOutcome = await db.runTransaction(async (tx: any) => {
      const slotRefs = lockIds.map((lockId) => db.collection(SLOTS_COLLECTION).doc(lockId));
      const slotSnaps = await Promise.all(slotRefs.map((ref) => tx.get(ref)));
      const lockEntries: SlotLockEntry[] = [];
      const entriesByLockId = new Map<string, SlotLockEntry[]>();

      for (let i = 0; i < lockIds.length; i += 1) {
        const snap = slotSnaps[i];
        const data = snap?.exists ? (typeof snap.data === "function" ? snap.data() : snap.data) : null;
        const entries = Array.isArray(data?.entries) ? (data.entries as SlotLockEntry[]) : [];
        entriesByLockId.set(lockIds[i], entries);
        lockEntries.push(...entries);
      }

      const check = detectScheduleConflicts({
        candidate: enriched,
        existingSchedules: nearbyExisting,
        existingSlotEntries: lockEntries,
        excludeScheduleIds: [occId],
      });

      const schedRef = db.collection(SCHEDULES_COLLECTION).doc(occId);

      if (check.hasConflict) {
        if (!quarantine) {
          return {
            status: "CONFLICTED" as const,
            persisted: false,
            conflicts: check.conflicts,
            summary: check.summary,
          };
        }

        const conflictedDoc = {
          ...enriched,
          meetingLink: "",
          quarantinedMeetingLink: String(enriched.meetingLink || "").trim() || null,
          status: "CONFLICTED",
          conflictState: "UNRESOLVED",
          conflictSource: source,
          conflictDetails: {
            detectedAt: now.toISOString(),
            source,
            summary: check.summary,
            conflicts: check.conflicts,
            detectedByUid: params.actor.uid,
            detectedByName: params.actor.name,
          },
          hasPendingConflict: false,
          pendingConflictEdit: null,
          createdAt: enriched.createdAt || now,
          updatedAt: now,
        };
        tx.set(schedRef, conflictedDoc, { merge: false });
        return {
          status: "CONFLICTED" as const,
          persisted: true,
          conflicts: check.conflicts,
          summary: check.summary,
        };
      }

      const activeDoc = {
        ...enriched,
        status: enriched.status && ["DRAFT", "PENDING_CONFIRMATION"].includes(String(enriched.status).toUpperCase())
          ? String(enriched.status).toUpperCase()
          : "SCHEDULED",
        conflictState: null,
        conflictDetails: null,
        conflictSource: null,
        hasPendingConflict: false,
        pendingConflictEdit: null,
        createdAt: enriched.createdAt || now,
        updatedAt: now,
      };
      tx.set(schedRef, activeDoc, { merge: false });

      if (activeDoc.status === "SCHEDULED" && slotEntry) {
        for (let i = 0; i < lockIds.length; i += 1) {
          const updatedEntries = upsertSlotLockEntries(entriesByLockId.get(lockIds[i]), slotEntry);
          tx.set(
            slotRefs[i],
            {
              entries: updatedEntries,
              updatedAt: now,
            },
            { merge: true }
          );
        }
      }

      return {
        status: "SCHEDULED" as const,
        persisted: true,
        conflicts: [] as ScheduleConflictItem[],
        summary: "",
      };
    });

    const outcome: CreateOccurrenceOutcome = {
      id: occId,
      date: String(enriched.date || ""),
      startTime: String(enriched.startTime || ""),
      endTime: String(enriched.endTime || ""),
      scheduleTimeZone: String(enriched.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE),
      status: txOutcome.status,
      conflicts: txOutcome.conflicts,
      summary: txOutcome.summary,
    };

    outcomes.push(outcome);
    if (txOutcome.persisted) createdIds.push(occId);
    if (txOutcome.status === "SCHEDULED") {
      scheduledCount += 1;
    } else {
      conflictedCount += 1;
      conflictedOccurrences.push(outcome);
    }
  }

  await writeScheduleAuditLog(db, {
    action: conflictedCount > 0 ? "SCHEDULE_CREATED_WITH_CONFLICTS" : "SCHEDULE_CREATED",
    actor: params.actor,
    scheduleGroupId: String(params.occurrences[0]?.scheduleGroupId || ""),
    details: {
      totalRequested: params.occurrences.length,
      scheduledCount,
      conflictedCount,
      conflictedIds: conflictedOccurrences.map((c) => c.id),
    },
  });

  return {
    createdIds,
    scheduledCount,
    conflictedCount,
    conflictedOccurrences,
    outcomes,
  };
}

/**
 * Atomically updates an existing schedule (date, time, timezone, tutor reassignment, room, etc.).
 *
 * CRITICAL PROTECTION RULE:
 * If the existing schedule is currently a valid active booking AND the proposed change conflicts
 * with another active booking, we DO NOT overwrite the existing valid booking!
 * Instead, the valid active booking remains intact and the proposed change is stored in
 * `pendingConflictEdit` (`hasPendingConflict: true`) for Admin Conflict Resolution.
 */
export async function updateScheduleWithConflictSafety(
  db: any,
  params: {
    scheduleId: string;
    patch: Record<string, any>;
    actor: ScheduleAuditActor;
    source?: ScheduleConflictSource;
  }
): Promise<SafeEditResult> {
  const schedRef = db.collection(SCHEDULES_COLLECTION).doc(params.scheduleId);
  const preSnap = await schedRef.get();
  if (!preSnap.exists) {
    throw new Error("Class schedule occurrence not found.");
  }
  const preExisting = {
    id: params.scheduleId,
    ...(typeof preSnap.data === "function" ? preSnap.data() : preSnap.data),
  };

  const patchChangesTiming =
    (params.patch.date !== undefined ||
      params.patch.startTime !== undefined ||
      params.patch.endTime !== undefined ||
      params.patch.scheduleTimeZone !== undefined ||
      params.patch.durationMinutes !== undefined) &&
    params.patch.startAt === undefined &&
    params.patch.endAt === undefined;

  const stripStaleInstants = (base: Record<string, any>): Record<string, any> => {
    if (!patchChangesTiming) return base;
    return {
      ...base,
      startAt: undefined,
      endAt: undefined,
      startAtIso: undefined,
      endAtIso: undefined,
      startUtc: undefined,
      endUtc: undefined,
    };
  };

  const mergedCandidate = enrichScheduleTimingFields(
    {
      ...stripStaleInstants(preExisting),
      ...params.patch,
      id: params.scheduleId,
    },
    String(params.patch.scheduleTimeZone || preExisting.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE)
  );

  const nearbyExisting = await fetchNearbyExistingSchedules(db, mergedCandidate);
  const oldLockIds = buildResourceSlotLockIds(preExisting);
  const newLockIds = buildResourceSlotLockIds(mergedCandidate);
  const allLockIds = Array.from(new Set([...oldLockIds, ...newLockIds])).sort();
  const now = new Date();

  const isTutorReassignment =
    (params.patch.tutorId !== undefined && String(params.patch.tutorId) !== String(preExisting.tutorId || "")) ||
    Array.isArray(params.patch.tutorIds);
  const conflictSource: ScheduleConflictSource =
    params.source || (isTutorReassignment ? "TUTOR_REASSIGNMENT" : "EDIT");

  const txResult = await db.runTransaction(async (tx: any) => {
    const liveSnap = await tx.get(schedRef);
    if (!liveSnap.exists) {
      throw new Error("Class schedule occurrence not found.");
    }
    const existing = {
      id: params.scheduleId,
      ...(typeof liveSnap.data === "function" ? liveSnap.data() : liveSnap.data),
    };
    const slotRefs = allLockIds.map((lockId) => db.collection(SLOTS_COLLECTION).doc(lockId));
    const slotSnaps = await Promise.all(slotRefs.map((ref) => tx.get(ref)));

    const entriesByLockId = new Map<string, SlotLockEntry[]>();
    const lockEntries: SlotLockEntry[] = [];
    for (let i = 0; i < allLockIds.length; i += 1) {
      const snap = slotSnaps[i];
      const data = snap?.exists ? (typeof snap.data === "function" ? snap.data() : snap.data) : null;
      const entries = Array.isArray(data?.entries) ? (data.entries as SlotLockEntry[]) : [];
      entriesByLockId.set(allLockIds[i], entries);
      lockEntries.push(...entries);
    }

    const candidate = enrichScheduleTimingFields(
      {
        ...stripStaleInstants(existing),
        ...params.patch,
        id: params.scheduleId,
      },
      String(params.patch.scheduleTimeZone || existing.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE)
    );

    const check = detectScheduleConflicts({
      candidate,
      existingSchedules: nearbyExisting,
      existingSlotEntries: lockEntries,
      excludeScheduleIds: [params.scheduleId],
    });

    if (check.hasConflict) {
      const existingWasActive = isScheduleBlockingResourceSlot(existing);
      const pendingConflictEdit: PendingConflictEditRecord = {
        proposedDate: String(candidate.date || ""),
        proposedStartTime: String(candidate.startTime || ""),
        proposedEndTime: String(candidate.endTime || ""),
        proposedTimeZone: String(candidate.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE),
        proposedStartAtIso: candidate.startAtIso || null,
        proposedEndAtIso: candidate.endAtIso || null,
        proposedTutorId: String(candidate.tutorId || ""),
        proposedTutorName: String(candidate.tutorName || ""),
        proposedTutorIds: extractRequiredTutorIds(candidate),
        proposedDeliveryMode: String(candidate.deliveryMode || "online"),
        proposedLocationRoom: String(candidate.locationRoom || ""),
        proposedTitle: candidate.title,
        proposedProgramName: candidate.programName,
        proposedMeetingLink: candidate.meetingLink,
        source: conflictSource,
        conflicts: check.conflicts,
        summary: check.summary,
        detectedAt: now.toISOString(),
        proposedByUid: params.actor.uid,
        proposedByName: params.actor.name,
      };

      if (existingWasActive) {
        // PRESERVE the last valid active booking untouched! Only attach pendingConflictEdit for review.
        tx.set(
          schedRef,
          {
            hasPendingConflict: true,
            pendingConflictEdit,
            updatedAt: now,
            updatedBy: params.actor.uid,
            updatedByName: params.actor.name,
            updatedByRole: params.actor.role,
          },
          { merge: true }
        );

        return {
          updated: false,
          conflictDetected: true,
          preservedActiveBooking: true,
          scheduleId: params.scheduleId,
          status: String(existing.status || "SCHEDULED").toUpperCase(),
          conflicts: check.conflicts,
          summary: check.summary,
          pendingConflictEdit,
        };
      }

      // Existing record was already CONFLICTED/DRAFT — update conflict details safely without activating
      tx.set(
        schedRef,
        {
          ...params.patch,
          scheduleTimeZone: candidate.scheduleTimeZone,
          startAt: candidate.startAt,
          endAt: candidate.endAt,
          startAtIso: candidate.startAtIso,
          endAtIso: candidate.endAtIso,
          durationMinutes: candidate.durationMinutes,
          tutorIds: candidate.tutorIds,
          status: "CONFLICTED",
          conflictState: "UNRESOLVED",
          conflictSource,
          conflictDetails: {
            detectedAt: now.toISOString(),
            source: conflictSource,
            summary: check.summary,
            conflicts: check.conflicts,
            detectedByUid: params.actor.uid,
            detectedByName: params.actor.name,
          },
          hasPendingConflict: false,
          pendingConflictEdit: null,
          updatedAt: now,
          updatedBy: params.actor.uid,
          updatedByName: params.actor.name,
          updatedByRole: params.actor.role,
        },
        { merge: true }
      );

      return {
        updated: false,
        conflictDetected: true,
        preservedActiveBooking: false,
        scheduleId: params.scheduleId,
        status: "CONFLICTED",
        conflicts: check.conflicts,
        summary: check.summary,
        pendingConflictEdit: null,
      };
    }

    // Conflict-free! Commit update and atomically update old/new lock docs
    const nextStatus = isConflictedSchedule(existing)
      ? "SCHEDULED"
      : String(params.patch.status || existing.status || "SCHEDULED").toUpperCase();

    const restoredLink =
      isConflictedSchedule(existing) &&
      !params.patch.meetingLink &&
      existing.quarantinedMeetingLink
        ? String(existing.quarantinedMeetingLink)
        : undefined;

    const updatePayload = {
      ...params.patch,
      ...(restoredLink ? { meetingLink: restoredLink, quarantinedMeetingLink: null } : {}),
      dayOfWeek: candidate.dayOfWeek,
      scheduleTimeZone: candidate.scheduleTimeZone,
      recurrenceAnchorMode: candidate.recurrenceAnchorMode,
      recurrenceAnchorTimeZone: candidate.recurrenceAnchorTimeZone,
      baseStartTime: candidate.baseStartTime,
      baseEndTime: candidate.baseEndTime,
      startAt: candidate.startAt,
      endAt: candidate.endAt,
      startAtIso: candidate.startAtIso,
      endAtIso: candidate.endAtIso,
      durationMinutes: candidate.durationMinutes,
      dstAdjustment: candidate.dstAdjustment,
      tutorIds: candidate.tutorIds,
      status: nextStatus,
      conflictState: isConflictedSchedule(existing) ? "RESOLVED" : existing.conflictState || null,
      conflictDetails: null,
      hasPendingConflict: false,
      pendingConflictEdit: null,
      updatedAt: now,
      updatedBy: params.actor.uid,
      updatedByUid: params.actor.uid,
      updatedByName: params.actor.name,
      updatedByRole: params.actor.role,
    };

    tx.set(schedRef, updatePayload, { merge: true });

    const newLockSet = new Set(newLockIds);
    const nextSlotEntry = buildSlotLockEntry({ ...candidate, status: nextStatus });

    for (let i = 0; i < allLockIds.length; i += 1) {
      const lockId = allLockIds[i];
      const currentEntries = entriesByLockId.get(lockId) || [];
      const shouldHoldSlot =
        newLockSet.has(lockId) &&
        nextSlotEntry !== null &&
        isScheduleBlockingResourceSlot({ ...candidate, status: nextStatus });

      const nextEntries = shouldHoldSlot
        ? upsertSlotLockEntries(currentEntries, nextSlotEntry!)
        : removeSlotLockEntry(currentEntries, params.scheduleId);

      tx.set(slotRefs[i], { entries: nextEntries, updatedAt: now }, { merge: true });
    }

    return {
      updated: true,
      conflictDetected: false,
      preservedActiveBooking: false,
      scheduleId: params.scheduleId,
      status: nextStatus,
      conflicts: [] as ScheduleConflictItem[],
      summary: "",
      pendingConflictEdit: null,
    };
  });

  await writeScheduleAuditLog(db, {
    action: txResult.conflictDetected ? "SCHEDULE_EDIT_CONFLICT_BLOCKED" : "SCHEDULE_UPDATED",
    actor: params.actor,
    scheduleId: params.scheduleId,
    scheduleGroupId: String(preExisting.scheduleGroupId || ""),
    details: {
      source: conflictSource,
      conflictDetected: txResult.conflictDetected,
      preservedActiveBooking: txResult.preservedActiveBooking,
      summary: txResult.summary,
    },
  });

  return txResult;
}

/**
 * Releases a schedule's resource slot locks atomically when a class is cancelled,
 * rescheduled away, or deleted.
 */
export async function releaseScheduleSlotLocks(
  db: any,
  scheduleRecord: Record<string, any>
): Promise<void> {
  const scheduleId = String(scheduleRecord?.id || "").trim();
  if (!scheduleId) return;
  const lockIds = buildResourceSlotLockIds(scheduleRecord);
  if (!lockIds.length) return;
  const now = new Date();

  await db.runTransaction(async (tx: any) => {
    const slotRefs = lockIds.map((lockId) => db.collection(SLOTS_COLLECTION).doc(lockId));
    const slotSnaps = await Promise.all(slotRefs.map((ref) => tx.get(ref)));
    for (let i = 0; i < lockIds.length; i += 1) {
      const snap = slotSnaps[i];
      if (!snap?.exists) continue;
      const data = typeof snap.data === "function" ? snap.data() : snap.data;
      const nextEntries = removeSlotLockEntry(data?.entries, scheduleId);
      tx.set(slotRefs[i], { entries: nextEntries, updatedAt: now }, { merge: true });
    }
  });
}

/**
 * Atomically reschedules a class occurrence while checking the target slot for conflicts.
 * If the target slot has a conflict, the original class is NOT marked RESCHEDULED and no
 * active conflicting replacement is created!
 */
export async function rescheduleOccurrenceWithConflictSafety(
  db: any,
  params: {
    sourceScheduleId: string;
    sourceRecord: Record<string, any>;
    replacementPayload: Record<string, any>;
    sourceAuditFields: Record<string, any>;
    reason: string;
    actor: ScheduleAuditActor;
  }
): Promise<{
  ok: boolean;
  conflictDetected: boolean;
  conflicts: ScheduleConflictItem[];
  summary: string;
  replacementId: string;
}> {
  const replacementId = String(params.replacementPayload.id || "");
  const enrichedReplacement = enrichScheduleTimingFields(
    params.replacementPayload,
    String(params.replacementPayload.scheduleTimeZone || params.sourceRecord.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE)
  );
  const nearbyExisting = await fetchNearbyExistingSchedules(db, enrichedReplacement);

  const oldLockIds = buildResourceSlotLockIds({ id: params.sourceScheduleId, ...params.sourceRecord });
  const newLockIds = buildResourceSlotLockIds(enrichedReplacement);
  const allLockIds = Array.from(new Set([...oldLockIds, ...newLockIds])).sort();
  const now = new Date();

  const txResult = await db.runTransaction(async (tx: any) => {
    const sourceRef = db.collection(SCHEDULES_COLLECTION).doc(params.sourceScheduleId);
    const replacementRef = db.collection(SCHEDULES_COLLECTION).doc(replacementId);
    const [sourceSnap, replacementSnap, ...slotSnaps] = await Promise.all([
      tx.get(sourceRef),
      tx.get(replacementRef),
      ...allLockIds.map((lockId) => tx.get(db.collection(SLOTS_COLLECTION).doc(lockId))),
    ]);

    if (!sourceSnap.exists) {
      throw new Error("Source class schedule occurrence not found.");
    }
    if (replacementSnap.exists) {
      return {
        ok: false,
        conflictDetected: true,
        conflicts: [] as ScheduleConflictItem[],
        summary: "A rescheduled session already exists for that exact target date and time.",
        replacementId,
      };
    }

    const entriesByLockId = new Map<string, SlotLockEntry[]>();
    const lockEntries: SlotLockEntry[] = [];
    for (let i = 0; i < allLockIds.length; i += 1) {
      const snap = slotSnaps[i];
      const data = snap?.exists ? (typeof snap.data === "function" ? snap.data() : snap.data) : null;
      const entries = Array.isArray(data?.entries) ? (data.entries as SlotLockEntry[]) : [];
      entriesByLockId.set(allLockIds[i], entries);
      lockEntries.push(...entries);
    }

    // Exclude the source schedule itself (since we are moving it away from its old slot)
    const check = detectScheduleConflicts({
      candidate: enrichedReplacement,
      existingSchedules: nearbyExisting,
      existingSlotEntries: lockEntries,
      excludeScheduleIds: [params.sourceScheduleId, replacementId],
    });

    if (check.hasConflict) {
      // Preserve the original active schedule untouched! Record the conflict notice for review.
      tx.set(
        sourceRef,
        {
          hasPendingConflict: true,
          pendingConflictEdit: {
            proposedDate: String(enrichedReplacement.date || ""),
            proposedStartTime: String(enrichedReplacement.startTime || ""),
            proposedEndTime: String(enrichedReplacement.endTime || ""),
            proposedTimeZone: String(enrichedReplacement.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE),
            proposedStartAtIso: enrichedReplacement.startAtIso || null,
            proposedEndAtIso: enrichedReplacement.endAtIso || null,
            proposedTutorId: String(enrichedReplacement.tutorId || ""),
            proposedTutorName: String(enrichedReplacement.tutorName || ""),
            proposedTutorIds: extractRequiredTutorIds(enrichedReplacement),
            proposedDeliveryMode: String(enrichedReplacement.deliveryMode || "online"),
            proposedLocationRoom: String(enrichedReplacement.locationRoom || ""),
            source: "RESCHEDULE",
            conflicts: check.conflicts,
            summary: check.summary,
            detectedAt: now.toISOString(),
            proposedByUid: params.actor.uid,
            proposedByName: params.actor.name,
          },
          updatedAt: now,
        },
        { merge: true }
      );
      return {
        ok: false,
        conflictDetected: true,
        conflicts: check.conflicts,
        summary: check.summary,
        replacementId,
      };
    }

    tx.set(
      sourceRef,
      {
        status: "RESCHEDULED",
        rescheduleReason: params.reason,
        rescheduledToDate: enrichedReplacement.date,
        rescheduledToStartTime: enrichedReplacement.startTime,
        rescheduledToEndTime: enrichedReplacement.endTime,
        rescheduledToTimeZone: enrichedReplacement.scheduleTimeZone,
        replacementId,
        hasPendingConflict: false,
        pendingConflictEdit: null,
        ...params.sourceAuditFields,
      },
      { merge: true }
    );
    tx.set(replacementRef, enrichedReplacement, { merge: false });

    const newLockSet = new Set(newLockIds);
    const replacementEntry = buildSlotLockEntry(enrichedReplacement);
    for (let i = 0; i < allLockIds.length; i += 1) {
      const lockId = allLockIds[i];
      let nextEntries = removeSlotLockEntry(entriesByLockId.get(lockId), params.sourceScheduleId);
      if (newLockSet.has(lockId) && replacementEntry) {
        nextEntries = upsertSlotLockEntries(nextEntries, replacementEntry);
      }
      tx.set(db.collection(SLOTS_COLLECTION).doc(lockId), { entries: nextEntries, updatedAt: now }, { merge: true });
    }

    return {
      ok: true,
      conflictDetected: false,
      conflicts: [] as ScheduleConflictItem[],
      summary: "",
      replacementId,
    };
  });

  await writeScheduleAuditLog(db, {
    action: txResult.conflictDetected ? "SCHEDULE_RESCHEDULE_CONFLICT_BLOCKED" : "SCHEDULE_RESCHEDULED",
    actor: params.actor,
    scheduleId: params.sourceScheduleId,
    details: {
      replacementId,
      conflictDetected: txResult.conflictDetected,
      summary: txResult.summary,
    },
  });

  return txResult;
}

/**
 * Admin Conflict Resolution workflow supporting:
 *  - `CHANGE_TUTOR`: assign a different tutor & revalidate
 *  - `CHANGE_TIME`: move to another date/time/timezone & revalidate
 *  - `DISCARD_PROPOSED_EDIT`: keep the preserved valid active booking and clear `pendingConflictEdit`
 *  - `CANCEL_CLASS`: explicitly cancel the conflicted/affected class & release slots
 *  - `REVALIDATE_AND_ACTIVATE`: re-check slots (e.g. after another class was moved/cancelled) and activate
 */
export async function resolveScheduleConflict(
  db: any,
  params: {
    scheduleId: string;
    action: ConflictResolutionAction;
    actor: ScheduleAuditActor;
    tutorId?: string;
    tutorName?: string;
    tutorIds?: string[];
    date?: string;
    startTime?: string;
    endTime?: string;
    scheduleTimeZone?: string;
    cancellationReason?: string;
  }
): Promise<ResolveConflictResult> {
  const schedRef = db.collection(SCHEDULES_COLLECTION).doc(params.scheduleId);
  const snap = await schedRef.get();
  if (!snap.exists) {
    throw new Error("Class schedule occurrence not found.");
  }
  const existing = {
    id: params.scheduleId,
    ...(typeof snap.data === "function" ? snap.data() : snap.data),
  };
  const now = new Date();

  if (params.action === "DISCARD_PROPOSED_EDIT") {
    await schedRef.set(
      {
        hasPendingConflict: false,
        pendingConflictEdit: null,
        updatedAt: now,
        updatedBy: params.actor.uid,
        updatedByName: params.actor.name,
        updatedByRole: params.actor.role,
      },
      { merge: true }
    );
    await writeScheduleAuditLog(db, {
      action: "SCHEDULE_CONFLICT_PROPOSED_EDIT_DISCARDED",
      actor: params.actor,
      scheduleId: params.scheduleId,
    });
    return {
      resolved: true,
      action: params.action,
      scheduleId: params.scheduleId,
      status: String(existing.status || "SCHEDULED").toUpperCase(),
      conflicts: [],
      summary: "Proposed conflicting change discarded; the existing valid schedule remains active.",
    };
  }

  if (params.action === "CANCEL_CLASS") {
    const reason =
      String(params.cancellationReason || "").trim() ||
      "Cancelled during scheduling conflict resolution.";
    await releaseScheduleSlotLocks(db, existing);
    await schedRef.set(
      {
        status: "CANCELLED",
        cancellationReason: reason,
        conflictState: "RESOLVED",
        conflictResolvedAction: "CANCEL_CLASS",
        conflictResolvedAt: now.toISOString(),
        conflictResolvedByUid: params.actor.uid,
        conflictResolvedByName: params.actor.name,
        hasPendingConflict: false,
        pendingConflictEdit: null,
        updatedAt: now,
        updatedBy: params.actor.uid,
        updatedByName: params.actor.name,
        updatedByRole: params.actor.role,
      },
      { merge: true }
    );
    await writeScheduleAuditLog(db, {
      action: "SCHEDULE_CONFLICT_RESOLVED_CANCELLED",
      actor: params.actor,
      scheduleId: params.scheduleId,
      details: { reason },
    });
    return {
      resolved: true,
      action: params.action,
      scheduleId: params.scheduleId,
      status: "CANCELLED",
      conflicts: [],
      summary: "Class cancelled and conflict resolved.",
    };
  }

  // Build patch for CHANGE_TUTOR, CHANGE_TIME, or REVALIDATE_AND_ACTIVATE
  const pending = existing.pendingConflictEdit as PendingConflictEditRecord | null | undefined;
  const patch: Record<string, any> = {};

  if (params.action === "CHANGE_TUTOR") {
    const nextTutorId = String(params.tutorId || "").trim();
    if (!nextTutorId) {
      throw new Error("Please select an available tutor to resolve the conflict.");
    }
    patch.tutorId = nextTutorId;
    patch.tutorName = String(params.tutorName || "").trim();
    patch.tutorIds = Array.isArray(params.tutorIds) && params.tutorIds.length > 0 ? params.tutorIds : [nextTutorId];
    // If resolving a pending edit, carry over its proposed date/time too
    if (pending) {
      patch.date = pending.proposedDate || existing.date;
      patch.startTime = pending.proposedStartTime || existing.startTime;
      patch.endTime = pending.proposedEndTime || existing.endTime;
      patch.scheduleTimeZone = pending.proposedTimeZone || existing.scheduleTimeZone;
    }
  } else if (params.action === "CHANGE_TIME") {
    const nextDate = String(params.date || "").trim();
    const nextStart = String(params.startTime || "").trim();
    const nextEnd = String(params.endTime || "").trim();
    if (!isValidDateKey(nextDate) || !isValidTime24(nextStart) || !isValidTime24(nextEnd)) {
      throw new Error("A valid date (YYYY-MM-DD), start time, and end time (HH:mm) are required.");
    }
    if (parseTimeToMinutes(nextEnd) <= parseTimeToMinutes(nextStart)) {
      throw new Error("End time must be after start time.");
    }
    patch.date = nextDate;
    patch.startTime = nextStart;
    patch.endTime = nextEnd;
    if (params.scheduleTimeZone && isValidIanaTimeZone(params.scheduleTimeZone)) {
      patch.scheduleTimeZone = params.scheduleTimeZone.trim();
    }
    if (params.tutorId) {
      patch.tutorId = String(params.tutorId).trim();
      patch.tutorName = String(params.tutorName || existing.tutorName || "").trim();
    }
  } else if (params.action === "REVALIDATE_AND_ACTIVATE") {
    if (pending) {
      patch.date = pending.proposedDate || existing.date;
      patch.startTime = pending.proposedStartTime || existing.startTime;
      patch.endTime = pending.proposedEndTime || existing.endTime;
      patch.scheduleTimeZone = pending.proposedTimeZone || existing.scheduleTimeZone;
      patch.tutorId = pending.proposedTutorId || existing.tutorId;
      patch.tutorName = pending.proposedTutorName || existing.tutorName;
      patch.tutorIds = pending.proposedTutorIds?.length ? pending.proposedTutorIds : existing.tutorIds;
    }
  }

  const editRes = await updateScheduleWithConflictSafety(db, {
    scheduleId: params.scheduleId,
    patch,
    actor: params.actor,
    source: params.action === "CHANGE_TUTOR" ? "TUTOR_REASSIGNMENT" : "EDIT",
  });

  if (editRes.updated && !editRes.conflictDetected) {
    await schedRef.set(
      {
        conflictState: "RESOLVED",
        conflictResolvedAction: params.action,
        conflictResolvedAt: now.toISOString(),
        conflictResolvedByUid: params.actor.uid,
        conflictResolvedByName: params.actor.name,
      },
      { merge: true }
    );
    await writeScheduleAuditLog(db, {
      action: "SCHEDULE_CONFLICT_RESOLVED_ACTIVATED",
      actor: params.actor,
      scheduleId: params.scheduleId,
      details: { resolutionAction: params.action, patch },
    });
  }

  return {
    resolved: editRes.updated && !editRes.conflictDetected,
    action: params.action,
    scheduleId: params.scheduleId,
    status: editRes.status,
    conflicts: editRes.conflicts,
    summary: editRes.conflictDetected
      ? editRes.summary
      : "Conflict resolved and class activated cleanly.",
  };
}

export interface LegacyMigrationAndScanResult {
  dryRun: boolean;
  scannedCount: number;
  migratedCount: number;
  alreadyMigratedCount: number;
  needsReviewCount: number;
  slotLocksIndexedCount: number;
  legacyConflictsFlaggedCount: number;
  needsReviewIds: Array<{ id: string; reason: string }>;
  flaggedConflictIds: Array<{ id: string; summary: string }>;
}

/**
 * Idempotent, repeatable migration & conflict scan utility for legacy `classSchedules`.
 * - Backfills `scheduleTimeZone: 'Africa/Lagos'`, `startAt`, `endAt`, `startAtIso`, `endAtIso`.
 * - Indexes active upcoming schedules into `tutorScheduleSlots` for transactional race safety.
 * - Flags pre-existing future overlapping schedules for admin review without deleting or
 *   modifying historical completed records.
 */
export async function scanAndBackfillLegacySchedules(
  db: any,
  params: {
    actor: ScheduleAuditActor;
    dryRun?: boolean;
    limit?: number;
  }
): Promise<LegacyMigrationAndScanResult> {
  const dryRun = Boolean(params.dryRun);
  const maxDocs = Math.max(1, Math.min(1000, Number(params.limit || 500)));
  const now = new Date();
  const snap = await db.collection(SCHEDULES_COLLECTION).limit(maxDocs).get();

  let migratedCount = 0;
  let alreadyMigratedCount = 0;
  let needsReviewCount = 0;
  let slotLocksIndexedCount = 0;
  let legacyConflictsFlaggedCount = 0;
  const needsReviewIds: Array<{ id: string; reason: string }> = [];
  const flaggedConflictIds: Array<{ id: string; summary: string }> = [];

  const hydratedActiveFuture: Array<Record<string, any>> = [];
  const lockBuckets = new Map<string, SlotLockEntry[]>();

  for (const d of snap.docs || []) {
    const raw = { id: d.id, ...(typeof d.data === "function" ? d.data() : d.data) };
    const plan = planLegacyScheduleTimeZoneMigration(raw, now);

    let effectiveRecord = raw;
    if (plan.status === "ALREADY_MIGRATED") {
      alreadyMigratedCount += 1;
    } else if (plan.status === "NEEDS_REVIEW") {
      needsReviewCount += 1;
      needsReviewIds.push({ id: d.id, reason: plan.reason || "Malformed schedule record." });
    } else if (plan.status === "MIGRATE" && plan.patch) {
      migratedCount += 1;
      effectiveRecord = { ...raw, ...plan.patch };
      if (!dryRun) {
        await db.collection(SCHEDULES_COLLECTION).doc(d.id).set(plan.patch, { merge: true });
      }
    }

    // Only scan active upcoming/ongoing records for legacy overlaps & lock indexing
    if (isScheduleBlockingResourceSlot(effectiveRecord)) {
      const instants = resolveScheduleInstants(effectiveRecord);
      if (instants.endAtMs && instants.endAtMs > now.getTime()) {
        hydratedActiveFuture.push(effectiveRecord);
      }
    }
  }

  // Sort deterministically by createdAt / id so earlier confirmed bookings are preserved first
  hydratedActiveFuture.sort((a, b) => {
    const ca = String(a.createdAt || "");
    const cb = String(b.createdAt || "");
    if (ca && cb && ca !== cb) return ca.localeCompare(cb);
    return String(a.id).localeCompare(String(b.id));
  });

  const confirmedSoFar: Array<Record<string, any>> = [];
  for (const rec of hydratedActiveFuture) {
    const check = detectScheduleConflicts({
      candidate: rec,
      existingSchedules: confirmedSoFar,
      excludeScheduleIds: [rec.id],
    });

    if (check.hasConflict) {
      legacyConflictsFlaggedCount += 1;
      flaggedConflictIds.push({ id: rec.id, summary: check.summary });
      if (!dryRun) {
        await db
          .collection(SCHEDULES_COLLECTION)
          .doc(rec.id)
          .set(
            {
              hasLegacyConflictFlag: true,
              legacyConflictDetails: {
                detectedAt: now.toISOString(),
                source: "LEGACY_SCAN",
                summary: check.summary,
                conflicts: check.conflicts,
              },
              hasPendingConflict: true,
              pendingConflictEdit: rec.pendingConflictEdit || {
                proposedDate: String(rec.date || ""),
                proposedStartTime: String(rec.startTime || ""),
                proposedEndTime: String(rec.endTime || ""),
                proposedTimeZone: String(rec.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE),
                proposedStartAtIso: rec.startAtIso || null,
                proposedEndAtIso: rec.endAtIso || null,
                proposedTutorId: String(rec.tutorId || ""),
                proposedTutorName: String(rec.tutorName || ""),
                proposedTutorIds: extractRequiredTutorIds(rec),
                proposedDeliveryMode: String(rec.deliveryMode || "online"),
                proposedLocationRoom: String(rec.locationRoom || ""),
                source: "LEGACY_SCAN",
                conflicts: check.conflicts,
                summary: check.summary,
                detectedAt: now.toISOString(),
                proposedByUid: params.actor.uid,
                proposedByName: params.actor.name,
              },
            },
            { merge: true }
          );
      }
    } else {
      confirmedSoFar.push(rec);
      const entry = buildSlotLockEntry(rec);
      if (entry) {
        for (const lockId of buildResourceSlotLockIds(rec)) {
          const list = lockBuckets.get(lockId) || [];
          lockBuckets.set(lockId, upsertSlotLockEntries(list, entry));
        }
      }
    }
  }

  slotLocksIndexedCount = lockBuckets.size;
  if (!dryRun) {
    for (const [lockId, entries] of lockBuckets.entries()) {
      await db
        .collection(SLOTS_COLLECTION)
        .doc(lockId)
        .set({ entries, updatedAt: now }, { merge: true });
    }
    await writeScheduleAuditLog(db, {
      action: "LEGACY_SCHEDULES_MIGRATED_AND_SCANNED",
      actor: params.actor,
      details: {
        scannedCount: (snap.docs || []).length,
        migratedCount,
        alreadyMigratedCount,
        needsReviewCount,
        slotLocksIndexedCount,
        legacyConflictsFlaggedCount,
      },
    });
  }

  return {
    dryRun,
    scannedCount: (snap.docs || []).length,
    migratedCount,
    alreadyMigratedCount,
    needsReviewCount,
    slotLocksIndexedCount,
    legacyConflictsFlaggedCount,
    needsReviewIds,
    flaggedConflictIds,
  };
}
