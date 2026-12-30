/**
 * Missed Class Bank, Same-Week Recovery & Complimentary Make-Up Month — Firestore Service
 *
 * Manages transactional state across:
 *  - `missedClassAllowances/{allowanceId}`
 *  - `missedClassLedger/{entryId}`
 *  - `complimentaryMakeUpMonths/{awardId}`
 *  - `missedClassAuditLogs/{logId}`
 *  - `classSchedules` (for conflict-safe SAME_WEEK_MAKEUP & COMPLIMENTARY_MAKEUP booking)
 *  - `billingSubscriptions` / `programme_enrollments` (for non-cash billing deferral)
 */

import type { Firestore } from 'firebase-admin/firestore';
import {
  ORG_DEFAULT_TIME_ZONE,
  expandWeeklyOccurrencesInTimeZone,
  getDateKeyInTimeZone,
  normalizeIanaTimeZone,
} from './timezone-core.ts';
import {
  buildAllowanceId,
  buildComplimentaryAwardId,
  buildLedgerEntryId,
  calculateComplimentaryBillingDeferral,
  classifyAbsenceEligibility,
  deriveSessionsPerBillingCycle,
  evaluateMissedClassBankState,
  getWeekWindowMondayToSunday,
  isDateWithinSameWeek,
  resolveEntitlementYearWindow,
  type AbsenceReasonCode,
  type ComplimentaryMakeUpAward,
  type MissedClassBankEvaluation,
  type MissedClassLedgerEntry,
} from './missed-class-core.ts';
import { createScheduleOccurrencesWithConflictSafety } from './schedule-conflict-service.ts';

export const ALLOWANCES_COLLECTION = 'missedClassAllowances';
export const LEDGER_COLLECTION = 'missedClassLedger';
export const COMPLIMENTARY_AWARDS_COLLECTION = 'complimentaryMakeUpMonths';
export const MISSED_CLASS_AUDIT_COLLECTION = 'missedClassAuditLogs';

const asStr = (v: unknown) => String(v ?? '').trim();
const asLower = (v: unknown) => asStr(v).toLowerCase();

function toDateKeySafe(val: unknown, timeZone: string): string {
  if (!val) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return getDateKeyInTimeZone(parsed, timeZone);
    return '';
  }
  if (typeof (val as any)?.toDate === 'function') {
    try {
      return getDateKeyInTimeZone((val as any).toDate(), timeZone);
    } catch {
      return '';
    }
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return getDateKeyInTimeZone(val, timeZone);
  }
  return '';
}

interface ResolvedEnrollmentContext {
  studentId: string;
  studentName: string;
  studentEmail: string;
  parentId: string;
  parentName: string;
  parentEmail: string;
  tutorId: string;
  tutorName: string;
  schoolId: string;
  enrollmentId: string | null;
  enrollmentKey: string;
  programId: string;
  programTitle: string;
  anchorDateKey: string;
  billingCycle: string;
  durationWeeks: number | null;
  sessionsPerWeek: number | null;
  sessionsPerMonth: number | null;
  sessionsPerBillingCycle: number | null;
  annualAllowanceCapOverride: number | null;
  scheduleTimeZone: string;
}

async function resolveEnrollmentContextForStudent(
  db: Firestore,
  params: {
    studentId: string;
    enrollmentId?: string | null;
    programId?: string | null;
    programTitle?: string | null;
    scheduleDoc?: Record<string, any> | null;
    occurrenceDateKey: string;
  }
): Promise<ResolvedEnrollmentContext> {
  const sid = asStr(params.studentId);
  const sched = params.scheduleDoc || {};
  const tz = normalizeIanaTimeZone(sched.scheduleTimeZone, ORG_DEFAULT_TIME_ZONE);

  const [indivSnap, studSnap] = await Promise.all([
    db.collection('individualStudents').doc(sid).get().catch(() => null),
    db.collection('students').doc(sid).get().catch(() => null),
  ]);
  const studentDoc =
    (indivSnap?.exists ? { id: indivSnap.id, ...(indivSnap.data() || {}) } : null) ||
    (studSnap?.exists ? { id: studSnap.id, ...(studSnap.data() || {}) } : null) ||
    ({ id: sid } as Record<string, any>);

  const targetProgramId = asStr(params.programId || sched.programId);
  const targetProgramTitle = asStr(
    params.programTitle || sched.programName || sched.title || studentDoc.programName || studentDoc.track
  );

  // Load candidate programme_enrollments
  let matchedEnrollment: { id: string; data: Record<string, any> } | null = null;
  if (params.enrollmentId) {
    const enrSnap = await db.collection('programme_enrollments').doc(asStr(params.enrollmentId)).get().catch(() => null);
    if (enrSnap?.exists) {
      matchedEnrollment = { id: enrSnap.id, data: enrSnap.data() || {} };
    }
  }

  if (!matchedEnrollment) {
    const candidateIds = Array.from(
      new Set(
        [
          sid,
          asStr(studentDoc.studentDocId),
          asStr(studentDoc.firebaseUid),
          asStr(studentDoc.uid),
        ].filter(Boolean)
      )
    ).slice(0, 10);

    const enrQueries: Promise<any>[] = [];
    for (const field of ['studentId', 'studentDocId', 'studentUid', 'childId']) {
      if (candidateIds.length === 1) {
        enrQueries.push(
          db.collection('programme_enrollments').where(field, '==', candidateIds[0]).limit(30).get().catch(() => null)
        );
      } else if (candidateIds.length > 1) {
        enrQueries.push(
          db.collection('programme_enrollments').where(field, 'in', candidateIds).limit(30).get().catch(() => null)
        );
      }
    }
    const enrSnaps = await Promise.all(enrQueries);
    const candidates: Array<{ id: string; data: Record<string, any> }> = [];
    const seen = new Set<string>();
    for (const snap of enrSnaps) {
      snap?.docs?.forEach((d: any) => {
        if (seen.has(d.id)) return;
        seen.add(d.id);
        candidates.push({ id: d.id, data: d.data() || {} });
      });
    }

    const activeCandidates = candidates.filter((c) => {
      const appSt = asLower(c.data.applicationStatus || c.data.status);
      return appSt !== 'rejected' && appSt !== 'cancelled' && appSt !== 'withdrawn';
    });

    if (targetProgramId) {
      matchedEnrollment =
        activeCandidates.find((c) => asStr(c.data.programId || c.data.programmeId) === targetProgramId) || null;
    }
    if (!matchedEnrollment && targetProgramTitle) {
      const normTitle = asLower(targetProgramTitle);
      matchedEnrollment =
        activeCandidates.find(
          (c) => asLower(c.data.programTitle || c.data.programName) === normTitle
        ) || null;
    }
    if (!matchedEnrollment && activeCandidates.length > 0) {
      matchedEnrollment = activeCandidates[0];
    }
  }

  const enr = matchedEnrollment?.data || {};
  const resolvedProgramId = asStr(
    targetProgramId || enr.programId || enr.programmeId || studentDoc.programId || 'core_program'
  );
  const resolvedProgramTitle = asStr(
    enr.programTitle || enr.programName || targetProgramTitle || studentDoc.programName || 'Programme'
  );
  const enrollmentKey = matchedEnrollment?.id || `std_${sid}__${resolvedProgramId}`;

  // Look up programme config for sessionsPerWeek / sessionsPerBillingCycle
  let programDoc: Record<string, any> | null = null;
  if (resolvedProgramId && resolvedProgramId !== 'core_program') {
    const pSnap = await db.collection('programs').doc(resolvedProgramId).get().catch(() => null);
    if (pSnap?.exists) programDoc = pSnap.data() || {};
  }

  // Look up subscription for billingCycle / durationWeeks / sessionsPerBillingCycle
  let subDoc: Record<string, any> | null = null;
  const subQueries: Promise<any>[] = [
    db.collection('billingSubscriptions').where('studentId', '==', sid).limit(10).get().catch(() => null),
  ];
  if (matchedEnrollment?.id) {
    subQueries.push(
      db.collection('billingSubscriptions').where('programmeEnrollmentId', '==', matchedEnrollment.id).limit(5).get().catch(() => null)
    );
  }
  const subSnaps = await Promise.all(subQueries);
  for (const snap of subSnaps) {
    if (!snap?.docs?.length) continue;
    const hit = snap.docs.find((d: any) => {
      const sd = d.data() || {};
      if (matchedEnrollment?.id && asStr(sd.programmeEnrollmentId) === matchedEnrollment.id) return true;
      if (resolvedProgramId && asStr(sd.programmeId || sd.programId) === resolvedProgramId) return true;
      return false;
    });
    if (hit) {
      subDoc = { id: hit.id, ...(hit.data() || {}) };
      break;
    }
    if (!subDoc) {
      subDoc = { id: snap.docs[0].id, ...(snap.docs[0].data() || {}) };
    }
  }

  const anchorDateKey =
    toDateKeySafe(enr.startDate || enr.approvedAt || enr.createdAt, tz) ||
    toDateKeySafe(subDoc?.currentPeriodStartAt || subDoc?.createdAt, tz) ||
    toDateKeySafe(studentDoc.enrollmentDate || studentDoc.createdAt, tz) ||
    `${params.occurrenceDateKey.slice(0, 4)}-01-01`;

  return {
    studentId: sid,
    studentName: asStr(studentDoc.fullName || studentDoc.studentName || studentDoc.name || sched.studentName || 'Student'),
    studentEmail: asStr(studentDoc.email || sched.studentEmail),
    parentId: asStr(enr.parentId || studentDoc.parentId || sched.parentId),
    parentName: asStr(enr.parentName || studentDoc.parentName || sched.parentName),
    parentEmail: asStr(enr.parentEmail || studentDoc.parentEmail || sched.parentEmail),
    tutorId: asStr(enr.tutorId || sched.tutorId || studentDoc.tutorId),
    tutorName: asStr(enr.tutorName || sched.tutorName || studentDoc.tutorName),
    schoolId: asStr(studentDoc.schoolId || sched.schoolId),
    enrollmentId: matchedEnrollment?.id || null,
    enrollmentKey,
    programId: resolvedProgramId,
    programTitle: resolvedProgramTitle,
    anchorDateKey,
    billingCycle: asStr(enr.billingCycle || subDoc?.billingCycle || studentDoc.billingCycle || 'monthly'),
    durationWeeks: Number(enr.durationWeeks || subDoc?.durationWeeks || 0) || null,
    sessionsPerWeek:
      Number(enr.sessionsPerWeek || programDoc?.sessionsPerWeek || studentDoc.sessionsPerWeek || 0) || null,
    sessionsPerMonth:
      Number(enr.sessionsPerMonth || programDoc?.sessionsPerMonth || 0) || null,
    sessionsPerBillingCycle:
      Number(enr.sessionsPerBillingCycle || subDoc?.sessionsPerBillingCycle || programDoc?.sessionsPerBillingCycle || 0) || null,
    annualAllowanceCapOverride:
      Number(enr.annualAllowanceCapOverride || 0) || null,
    scheduleTimeZone: tz,
  };
}

async function runBankRecalculationTransaction(params: {
  db: Firestore;
  allowanceId: string;
  ctx: ResolvedEnrollmentContext;
  entitlementYearKey: string;
  windowStartKey: string;
  windowEndKey: string;
  mutateEntries: (existing: MissedClassLedgerEntry[], existingCapOverride: number | null) => {
    entries: MissedClassLedgerEntry[];
    annualAllowanceCapOverride: number | null;
    modifiedEntryIds: string[];
    skipWrite?: boolean;
  };
  nowIso: string;
}): Promise<{
  allowance: Record<string, any>;
  evaluation: MissedClassBankEvaluation;
}> {
  const { db, allowanceId, ctx, entitlementYearKey, windowStartKey, windowEndKey, nowIso } = params;
  const allowanceRef = db.collection(ALLOWANCES_COLLECTION).doc(allowanceId);
  const awardId = buildComplimentaryAwardId(allowanceId);
  const awardRef = db.collection(COMPLIMENTARY_AWARDS_COLLECTION).doc(awardId);

  return db.runTransaction(async (tx) => {
    const [allowanceSnap, ledgerSnap, awardSnap] = await Promise.all([
      tx.get(allowanceRef),
      tx.get(db.collection(LEDGER_COLLECTION).where('allowanceId', '==', allowanceId).limit(200)),
      tx.get(awardRef),
    ]);

    const existingAllowance = allowanceSnap.exists ? allowanceSnap.data() || {} : null;
    const existingEntries: MissedClassLedgerEntry[] = ledgerSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() || {}) } as MissedClassLedgerEntry)
    );
    const existingAward = awardSnap.exists
      ? ({ id: awardSnap.id, ...(awardSnap.data() || {}) } as ComplimentaryMakeUpAward)
      : null;

    const existingOverride =
      Number(existingAllowance?.annualAllowanceCapOverride ?? ctx.annualAllowanceCapOverride ?? 0) || null;

    const mutation = params.mutateEntries(existingEntries, existingOverride);
    const capInfo = deriveSessionsPerBillingCycle({
      annualAllowanceCapOverride: mutation.annualAllowanceCapOverride,
      sessionsPerBillingCycle: ctx.sessionsPerBillingCycle,
      sessionsPerMonth: ctx.sessionsPerMonth,
      sessionsPerWeek: ctx.sessionsPerWeek,
      billingCycle: ctx.billingCycle,
      durationWeeks: ctx.durationWeeks,
    });

    const evaluation = evaluateMissedClassBankState({
      allowanceId,
      studentId: ctx.studentId,
      studentName: ctx.studentName,
      enrollmentId: ctx.enrollmentId,
      enrollmentKey: ctx.enrollmentKey,
      entitlementYearKey,
      programId: ctx.programId,
      programTitle: ctx.programTitle,
      annualCap: capInfo.annualCap,
      entries: mutation.entries,
      existingAward,
      nowIso,
    });

    const allowancePayload: Record<string, any> = {
      id: allowanceId,
      studentId: ctx.studentId,
      studentName: ctx.studentName,
      parentId: ctx.parentId || null,
      parentName: ctx.parentName || null,
      tutorId: ctx.tutorId || null,
      tutorName: ctx.tutorName || null,
      schoolId: ctx.schoolId || null,
      enrollmentId: ctx.enrollmentId,
      enrollmentKey: ctx.enrollmentKey,
      entitlementYearKey,
      windowStartKey,
      windowEndKey,
      programId: ctx.programId,
      programTitle: ctx.programTitle,
      sessionsPerWeek: capInfo.sessionsPerWeek,
      sessionsPerBillingCycle: capInfo.sessionsPerBillingCycle,
      annualCap: evaluation.annualCap,
      annualAllowanceCapOverride: mutation.annualAllowanceCapOverride,
      capSource: capInfo.source,
      creditedCount: evaluation.creditedCount,
      remainingAllowance: evaluation.remainingAllowance,
      forfeitedCount: evaluation.forfeitedCount,
      sameWeekDeliveredCount: evaluation.sameWeekDeliveredCount,
      sameWeekPendingCount: evaluation.sameWeekPendingCount,
      complimentaryAwardId: evaluation.updatedAward?.id || null,
      complimentaryAwardStatus: evaluation.updatedAward?.status || null,
      scheduleTimeZone: ctx.scheduleTimeZone,
      updatedAt: nowIso,
      createdAt: existingAllowance?.createdAt || nowIso,
    };

    if (!mutation.skipWrite) {
      tx.set(allowanceRef, allowancePayload, { merge: true });
      const modifiedSet = new Set(mutation.modifiedEntryIds);
      const originalById = new Map(existingEntries.map((e) => [e.id, e]));
      for (const entry of evaluation.entries) {
        const prev = originalById.get(entry.id);
        const statusChanged = !prev || prev.status !== entry.status || prev.forfeitReason !== entry.forfeitReason;
        if (modifiedSet.has(entry.id) || statusChanged) {
          tx.set(db.collection(LEDGER_COLLECTION).doc(entry.id), { ...entry, updatedAt: nowIso }, { merge: true });
        }
      }

      if (evaluation.updatedAward && evaluation.awardAction !== 'NONE') {
        tx.set(awardRef, evaluation.updatedAward, { merge: true });
      }
    }

    return { allowance: allowancePayload, evaluation };
  });
}

/**
 * Synchronizes an attendance save (`PRESENT` / `LATE` / `ABSENT` / `EXCUSED`) with the
 * student's Missed Class Bank atomically.
 */
export async function syncAttendanceToMissedClassBank(
  db: Firestore,
  input: {
    studentId: string;
    scheduleId?: string | null;
    occurrenceDateKey: string;
    attendanceStatus: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
    absenceReasonCode?: AbsenceReasonCode | string | null;
    sameWeekReplacementRequested?: boolean;
    notes?: string;
    actorUid: string;
    actorName?: string;
  }
): Promise<{
  synced: boolean;
  entryStatus?: string;
  creditedCount?: number;
  annualCap?: number;
  awardAction?: string;
}> {
  const scheduleId = asStr(input.scheduleId);
  const schedSnap = scheduleId
    ? await db.collection('classSchedules').doc(scheduleId).get().catch(() => null)
    : null;
  const schedDoc = schedSnap?.exists ? schedSnap.data() || {} : {};

  // Do not deduct from Missed Class Bank when attending/missing a complimentary or same-week make-up session itself
  const billingKind = asStr(schedDoc.sessionBillingKind).toUpperCase();
  if (
    schedDoc.isComplimentaryMakeUp === true ||
    billingKind === 'COMPLIMENTARY_MAKEUP' ||
    billingKind === 'SAME_WEEK_MAKEUP'
  ) {
    return { synced: false };
  }

  const ctx = await resolveEnrollmentContextForStudent(db, {
    studentId: input.studentId,
    scheduleDoc: schedDoc,
    occurrenceDateKey: input.occurrenceDateKey,
  });

  // School-funded cohorts don't earn personal billing deferrals unless explicitly enrolled privately
  if (ctx.schoolId && !ctx.enrollmentId) {
    return { synced: false };
  }

  const { windowStartKey, windowEndKey, entitlementYearKey } = resolveEntitlementYearWindow({
    anchorDateKey: ctx.anchorDateKey,
    occurrenceDateKey: input.occurrenceDateKey,
  });
  const allowanceId = buildAllowanceId(ctx.studentId, ctx.enrollmentKey, entitlementYearKey);
  const entryId = buildLedgerEntryId(ctx.studentId, ctx.enrollmentKey, scheduleId || input.occurrenceDateKey);
  const nowIso = new Date().toISOString();

  const { evaluation } = await runBankRecalculationTransaction({
    db,
    allowanceId,
    ctx,
    entitlementYearKey,
    windowStartKey,
    windowEndKey,
    nowIso,
    mutateEntries: (existingEntries, existingCapOverride) => {
      const existing = existingEntries.find((e) => e.id === entryId);

      // Attendance corrected to PRESENT / LATE -> reverse existing ledger entry if any
      if (input.attendanceStatus === 'PRESENT' || input.attendanceStatus === 'LATE') {
        if (!existing || existing.status === 'REVERSED') {
          return {
            entries: existingEntries,
            annualAllowanceCapOverride: existingCapOverride,
            modifiedEntryIds: [],
            skipWrite: true,
          };
        }
        const reversed: MissedClassLedgerEntry = {
          ...existing,
          status: 'REVERSED',
          reversedAt: nowIso,
          reversalReason: `ATTENDANCE_CORRECTED_TO_${input.attendanceStatus}`,
          updatedAt: nowIso,
        };
        return {
          entries: existingEntries.map((e) => (e.id === entryId ? reversed : e)),
          annualAllowanceCapOverride: existingCapOverride,
          modifiedEntryIds: [entryId],
        };
      }

      // ABSENT or EXCUSED
      const classification = classifyAbsenceEligibility({
        attendanceStatus: input.attendanceStatus,
        absenceReasonCode: input.absenceReasonCode,
      });
      const { weekStartKey, weekEndKey } = getWeekWindowMondayToSunday(input.occurrenceDateKey);
      const keepSameWeekDelivered = existing?.status === 'SAME_WEEK_MAKEUP_DELIVERED';
      const wantSameWeekPending =
        Boolean(input.sameWeekReplacementRequested) && classification.eligible && !keepSameWeekDelivered;

      const nextEntry: MissedClassLedgerEntry = {
        id: entryId,
        allowanceId,
        studentId: ctx.studentId,
        studentName: ctx.studentName,
        enrollmentId: ctx.enrollmentId,
        enrollmentKey: ctx.enrollmentKey,
        entitlementYearKey,
        programId: ctx.programId,
        programTitle: ctx.programTitle,
        scheduleId: scheduleId || null,
        occurrenceDateKey: input.occurrenceDateKey,
        scheduleTimeZone: ctx.scheduleTimeZone,
        weekStartKey,
        weekEndKey,
        attendanceStatus: input.attendanceStatus,
        absenceReasonCode: classification.reasonCode,
        eligibleForBank: classification.eligible,
        isDisruption: classification.isDisruption,
        sameWeekReplacementRequested: Boolean(input.sameWeekReplacementRequested || existing?.sameWeekReplacementRequested),
        sameWeekMakeUpScheduleId: existing?.sameWeekMakeUpScheduleId || null,
        sameWeekDeliveredAt: existing?.sameWeekDeliveredAt || null,
        status: keepSameWeekDelivered
          ? 'SAME_WEEK_MAKEUP_DELIVERED'
          : !classification.eligible
            ? 'MISSED_CLASS_FORFEITED'
            : wantSameWeekPending
              ? 'SAME_WEEK_MAKEUP_PENDING'
              : 'MISSED_CLASS_CREDITED',
        forfeitReason: classification.forfeitReason,
        notes: input.notes ?? existing?.notes ?? '',
        reversedAt: null,
        reversalReason: null,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const nextList = existing
        ? existingEntries.map((e) => (e.id === entryId ? nextEntry : e))
        : [...existingEntries, nextEntry];

      return {
        entries: nextList,
        annualAllowanceCapOverride: existingCapOverride,
        modifiedEntryIds: [entryId],
      };
    },
  });

  const savedEntry = evaluation.entries.find((e) => e.id === entryId);
  return {
    synced: true,
    entryStatus: savedEntry?.status,
    creditedCount: evaluation.creditedCount,
    annualCap: evaluation.annualCap,
    awardAction: evaluation.awardAction,
  };
}

export async function configureMissedClassAllowanceCap(
  db: Firestore,
  input: {
    allowanceId: string;
    annualAllowanceCapOverride: number | null;
    reason: string;
    actor: { uid: string; name: string; role: string };
  }
) {
  const snap = await db.collection(ALLOWANCES_COLLECTION).doc(input.allowanceId).get();
  if (!snap.exists) throw new Error('Missed class allowance record not found.');
  const data = snap.data() || {};
  const ctx = await resolveEnrollmentContextForStudent(db, {
    studentId: asStr(data.studentId),
    enrollmentId: data.enrollmentId ? asStr(data.enrollmentId) : null,
    programId: asStr(data.programId),
    programTitle: asStr(data.programTitle),
    occurrenceDateKey: asStr(data.windowStartKey) || getDateKeyInTimeZone(new Date(), ORG_DEFAULT_TIME_ZONE),
  });

  const nowIso = new Date().toISOString();
  const cleanOverride =
    input.annualAllowanceCapOverride && input.annualAllowanceCapOverride > 0
      ? Math.round(input.annualAllowanceCapOverride)
      : null;

  const result = await runBankRecalculationTransaction({
    db,
    allowanceId: input.allowanceId,
    ctx,
    entitlementYearKey: asStr(data.entitlementYearKey),
    windowStartKey: asStr(data.windowStartKey),
    windowEndKey: asStr(data.windowEndKey),
    nowIso,
    mutateEntries: (existingEntries) => ({
      entries: existingEntries,
      annualAllowanceCapOverride: cleanOverride,
      modifiedEntryIds: [],
    }),
  });

  if (ctx.enrollmentId) {
    await db
      .collection('programme_enrollments')
      .doc(ctx.enrollmentId)
      .set({ annualAllowanceCapOverride: cleanOverride, updatedAt: nowIso }, { merge: true })
      .catch(() => undefined);
  }

  await db.collection(MISSED_CLASS_AUDIT_COLLECTION).add({
    action: 'CONFIGURE_ALLOWANCE_CAP',
    allowanceId: input.allowanceId,
    studentId: ctx.studentId,
    annualAllowanceCapOverride: cleanOverride,
    resultingAnnualCap: result.evaluation.annualCap,
    reason: asStr(input.reason) || 'Administrator configured missed-class allowance cap',
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    createdAt: nowIso,
  });

  return result;
}

export async function reverseOrConvertLedgerEntry(
  db: Firestore,
  input: {
    entryId: string;
    operation: 'REVERSE' | 'CONVERT';
    absenceReasonCode?: AbsenceReasonCode;
    forceEligible?: boolean;
    reason: string;
    actor: { uid: string; name: string; role: string };
  }
) {
  const entrySnap = await db.collection(LEDGER_COLLECTION).doc(input.entryId).get();
  if (!entrySnap.exists) throw new Error('Missed class ledger entry not found.');
  const target = entrySnap.data() as MissedClassLedgerEntry;
  const allowanceSnap = await db.collection(ALLOWANCES_COLLECTION).doc(target.allowanceId).get();
  if (!allowanceSnap.exists) throw new Error('Parent missed class allowance not found.');
  const allowanceData = allowanceSnap.data() || {};

  const ctx = await resolveEnrollmentContextForStudent(db, {
    studentId: target.studentId,
    enrollmentId: target.enrollmentId,
    programId: target.programId,
    programTitle: target.programTitle,
    occurrenceDateKey: target.occurrenceDateKey,
  });

  const nowIso = new Date().toISOString();
  const result = await runBankRecalculationTransaction({
    db,
    allowanceId: target.allowanceId,
    ctx,
    entitlementYearKey: target.entitlementYearKey,
    windowStartKey: asStr(allowanceData.windowStartKey),
    windowEndKey: asStr(allowanceData.windowEndKey),
    nowIso,
    mutateEntries: (existingEntries, existingCapOverride) => {
      const nextEntries = existingEntries.map((entry) => {
        if (entry.id !== input.entryId) return entry;
        if (input.operation === 'REVERSE') {
          return {
            ...entry,
            status: 'REVERSED' as const,
            reversedAt: nowIso,
            reversalReason: asStr(input.reason) || 'ADMIN_REVERSAL',
            updatedAt: nowIso,
          };
        }
        const classification = classifyAbsenceEligibility({
          attendanceStatus: entry.attendanceStatus,
          absenceReasonCode: input.absenceReasonCode || entry.absenceReasonCode,
          forceEligibleOverride: input.forceEligible,
        });
        return {
          ...entry,
          absenceReasonCode: classification.reasonCode,
          eligibleForBank: classification.eligible,
          isDisruption: classification.isDisruption,
          status: classification.eligible ? ('MISSED_CLASS_CREDITED' as const) : ('MISSED_CLASS_FORFEITED' as const),
          forfeitReason: classification.forfeitReason,
          reversedAt: null,
          reversalReason: null,
          updatedAt: nowIso,
        };
      });
      return {
        entries: nextEntries,
        annualAllowanceCapOverride: existingCapOverride,
        modifiedEntryIds: [input.entryId],
      };
    },
  });

  await db.collection(MISSED_CLASS_AUDIT_COLLECTION).add({
    action: input.operation === 'REVERSE' ? 'LEDGER_ENTRY_REVERSED' : 'LEDGER_ENTRY_CONVERTED',
    entryId: input.entryId,
    allowanceId: target.allowanceId,
    studentId: target.studentId,
    reason: asStr(input.reason),
    awardAction: result.evaluation.awardAction,
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    createdAt: nowIso,
  });

  return result;
}

export async function markSameWeekMakeUpDelivered(
  db: Firestore,
  input: {
    entryId: string;
    replacementDateKey?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    tutorId?: string | null;
    tutorName?: string | null;
    meetingLink?: string | null;
    allowOutOfWeekOverride?: boolean;
    reason?: string;
    actor: { uid: string; name: string; role: string };
  }
) {
  const entrySnap = await db.collection(LEDGER_COLLECTION).doc(input.entryId).get();
  if (!entrySnap.exists) throw new Error('Missed class ledger entry not found.');
  const target = entrySnap.data() as MissedClassLedgerEntry;
  if (target.status === 'REVERSED') {
    throw new Error('Cannot apply same-week recovery to a reversed ledger entry.');
  }

  const effectiveReplacementDate = asStr(input.replacementDateKey) || target.occurrenceDateKey;
  if (!input.allowOutOfWeekOverride && !isDateWithinSameWeek(effectiveReplacementDate, target.occurrenceDateKey)) {
    throw new Error(
      `Same-week replacement must fall within ${target.weekStartKey} – ${target.weekEndKey}.`
    );
  }

  const ctx = await resolveEnrollmentContextForStudent(db, {
    studentId: target.studentId,
    enrollmentId: target.enrollmentId,
    programId: target.programId,
    programTitle: target.programTitle,
    occurrenceDateKey: target.occurrenceDateKey,
  });

  let createdScheduleId: string | null = target.sameWeekMakeUpScheduleId || null;
  if (input.replacementDateKey && input.startTime && input.endTime && !createdScheduleId) {
    const newSchedId = db.collection('classSchedules').doc().id;
    const bookRes = await createScheduleOccurrencesWithConflictSafety(db, {
      occurrences: [
        {
          id: newSchedId,
          scheduleGroupId: `swmu_${target.id}`,
          targetType: 'STUDENT',
          studentId: ctx.studentId,
          studentName: ctx.studentName,
          studentEmail: ctx.studentEmail,
          parentId: ctx.parentId,
          parentName: ctx.parentName,
          parentEmail: ctx.parentEmail,
          tutorId: asStr(input.tutorId) || ctx.tutorId,
          tutorName: asStr(input.tutorName) || ctx.tutorName || input.actor.name,
          programId: ctx.programId,
          programName: ctx.programTitle,
          title: `Same-Week Make-Up: ${ctx.programTitle}`,
          date: effectiveReplacementDate,
          startTime: asStr(input.startTime),
          endTime: asStr(input.endTime),
          scheduleTimeZone: ctx.scheduleTimeZone,
          meetingLink: asStr(input.meetingLink),
          deliveryMode: asStr(input.meetingLink) ? 'online' : 'physical',
          isComplimentaryMakeUp: true,
          sessionBillingKind: 'SAME_WEEK_MAKEUP',
          recoveredLedgerEntryId: target.id,
        },
      ],
      actor: input.actor,
      conflictSource: 'CREATION',
      quarantineOnConflict: false,
      defaultTimeZone: ctx.scheduleTimeZone,
    });
    if (bookRes.conflictedCount > 0 || bookRes.scheduledCount === 0) {
      throw new Error(
        bookRes.conflictedOccurrences?.[0]?.summary ||
          'Requested same-week replacement slot conflicts with an existing booking.'
      );
    }
    createdScheduleId = newSchedId;
  }

  const allowanceSnap = await db.collection(ALLOWANCES_COLLECTION).doc(target.allowanceId).get();
  const allowanceData = allowanceSnap.exists ? allowanceSnap.data() || {} : {};
  const nowIso = new Date().toISOString();

  const result = await runBankRecalculationTransaction({
    db,
    allowanceId: target.allowanceId,
    ctx,
    entitlementYearKey: target.entitlementYearKey,
    windowStartKey: asStr(allowanceData.windowStartKey),
    windowEndKey: asStr(allowanceData.windowEndKey),
    nowIso,
    mutateEntries: (existingEntries, existingCapOverride) => ({
      entries: existingEntries.map((entry) =>
        entry.id === input.entryId
          ? {
              ...entry,
              status: 'SAME_WEEK_MAKEUP_DELIVERED' as const,
              sameWeekReplacementRequested: true,
              sameWeekMakeUpScheduleId: createdScheduleId,
              sameWeekDeliveredAt: nowIso,
              forfeitReason: null,
              updatedAt: nowIso,
            }
          : entry
      ),
      annualAllowanceCapOverride: existingCapOverride,
      modifiedEntryIds: [input.entryId],
    }),
  });

  await db.collection(MISSED_CLASS_AUDIT_COLLECTION).add({
    action: 'SAME_WEEK_MAKEUP_DELIVERED',
    entryId: input.entryId,
    allowanceId: target.allowanceId,
    studentId: target.studentId,
    sameWeekMakeUpScheduleId: createdScheduleId,
    reason: asStr(input.reason) || 'Same-week replacement session delivered; bank deduction waived.',
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    createdAt: nowIso,
  });

  return { ...result, createdScheduleId };
}

/**
 * Books complimentary make-up class occurrences against an `EARNED` complimentary award
 * using the conflict-safe scheduler and atomically marks the award `APPLIED`.
 */
export async function scheduleComplimentaryMakeUpMonth(
  db: Firestore,
  input: {
    awardId: string;
    startDate: string;
    startTime: string;
    endTime: string;
    selectedDays?: string[];
    weeks?: number;
    tutorId?: string;
    tutorName?: string;
    meetingLink?: string;
    deliveryMode?: 'online' | 'physical';
    locationRoom?: string;
    scheduleTimeZone?: string;
    actor: { uid: string; name: string; role: string };
  }
) {
  const awardRef = db.collection(COMPLIMENTARY_AWARDS_COLLECTION).doc(input.awardId);
  const awardSnap = await awardRef.get();
  if (!awardSnap.exists) throw new Error('Complimentary make-up month award not found.');
  const award = awardSnap.data() as ComplimentaryMakeUpAward;
  if (award.status !== 'EARNED') {
    throw new Error(`This complimentary make-up month cannot be booked (status is ${award.status}).`);
  }

  const ctx = await resolveEnrollmentContextForStudent(db, {
    studentId: award.studentId,
    enrollmentId: award.enrollmentId,
    programId: award.programId,
    programTitle: award.programTitle,
    occurrenceDateKey: input.startDate,
  });

  const tz = normalizeIanaTimeZone(input.scheduleTimeZone || ctx.scheduleTimeZone, ORG_DEFAULT_TIME_ZONE);
  const weeks = Math.min(8, Math.max(1, Number(input.weeks || 4)));
  const expanded = expandWeeklyOccurrencesInTimeZone({
    startDate: input.startDate,
    startTime: input.startTime,
    endTime: input.endTime,
    scheduleTimeZone: tz,
    selectedDays: input.selectedDays?.length ? input.selectedDays : undefined,
    weeks,
  });

  const groupId = `cmpmu_${award.id}_${Date.now()}`;
  const nowDate = new Date();
  const occurrences = expanded.map((slot, idx) => ({
    id: db.collection('classSchedules').doc().id,
    scheduleGroupId: groupId,
    targetType: 'STUDENT',
    studentId: ctx.studentId,
    studentName: ctx.studentName,
    studentEmail: ctx.studentEmail,
    parentId: ctx.parentId,
    parentName: ctx.parentName,
    parentEmail: ctx.parentEmail,
    tutorId: asStr(input.tutorId) || ctx.tutorId,
    tutorName: asStr(input.tutorName) || ctx.tutorName || input.actor.name,
    programId: ctx.programId,
    programName: ctx.programTitle,
    title: `Complimentary Make-Up Month: ${ctx.programTitle}`,
    date: slot.date,
    dayOfWeek: slot.dayOfWeek,
    startTime: slot.startTime,
    endTime: slot.endTime,
    startAt: slot.startAt,
    endAt: slot.endAt,
    startAtIso: slot.startAtIso,
    endAtIso: slot.endAtIso,
    scheduleTimeZone: tz,
    recurrenceAnchorMode: 'TUTOR_LOCAL_TIME',
    recurrenceAnchorTimeZone: tz,
    baseStartTime: input.startTime,
    baseEndTime: input.endTime,
    deliveryMode: input.deliveryMode || (asStr(input.meetingLink) ? 'online' : 'physical'),
    locationRoom: asStr(input.locationRoom),
    meetingLink: asStr(input.meetingLink),
    defaultMeetingLink: asStr(input.meetingLink),
    linkSource: 'INHERITED',
    recurring: weeks > 1,
    occurrenceNumber: idx + 1,
    occurrenceTotal: expanded.length,
    isComplimentaryMakeUp: true,
    sessionBillingKind: 'COMPLIMENTARY_MAKEUP',
    complimentaryAwardId: award.id,
    createdBy: input.actor.uid,
    createdByName: input.actor.name,
    createdByRole: input.actor.role,
    createdAt: nowDate,
    updatedAt: nowDate,
  }));

  const bookingResult = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences,
    actor: input.actor,
    conflictSource: 'CREATION',
    quarantineOnConflict: false,
    defaultTimeZone: tz,
  });

  if (bookingResult.scheduledCount === 0 || bookingResult.conflictedCount > 0) {
    throw new Error(
      bookingResult.conflictedOccurrences?.[0]?.summary ||
        'Selected make-up time slots conflict with an existing active booking. Choose another time.'
    );
  }

  const nowIso = nowDate.toISOString();
  await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(awardRef);
    const fresh = freshSnap.data() as ComplimentaryMakeUpAward | undefined;
    if (!fresh || fresh.status !== 'EARNED') {
      throw new Error('Complimentary award was already redeemed or revoked.');
    }
    tx.set(
      awardRef,
      {
        status: 'APPLIED',
        redemptionMode: 'MAKEUP_SESSIONS',
        appliedAt: nowIso,
        appliedByUid: input.actor.uid,
        appliedByName: input.actor.name,
        bookedScheduleGroupId: groupId,
        bookedSessionCount: bookingResult.scheduledCount,
      },
      { merge: true }
    );
    tx.set(
      db.collection(ALLOWANCES_COLLECTION).doc(award.allowanceId),
      { complimentaryAwardStatus: 'APPLIED', updatedAt: nowIso },
      { merge: true }
    );
  });

  await db.collection(MISSED_CLASS_AUDIT_COLLECTION).add({
    action: 'COMPLIMENTARY_MAKEUP_SESSIONS_BOOKED',
    awardId: award.id,
    allowanceId: award.allowanceId,
    studentId: award.studentId,
    bookedScheduleGroupId: groupId,
    bookedSessionCount: bookingResult.scheduledCount,
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    createdAt: nowIso,
  });

  return {
    awardId: award.id,
    scheduleGroupId: groupId,
    bookedSessionCount: bookingResult.scheduledCount,
  };
}

/**
 * Applies a non-cash 1-billing-cycle deferral against an `EARNED` complimentary award
 * without generating fake Paystack cash receipts or cancelling the subscription.
 */
export async function applyComplimentaryBillingExtension(
  db: Firestore,
  input: {
    awardId: string;
    subscriptionId?: string | null;
    reason?: string;
    actor: { uid: string; name: string; role: string };
  }
) {
  const awardRef = db.collection(COMPLIMENTARY_AWARDS_COLLECTION).doc(input.awardId);
  const awardSnap = await awardRef.get();
  if (!awardSnap.exists) throw new Error('Complimentary make-up month award not found.');
  const award = awardSnap.data() as ComplimentaryMakeUpAward;
  if (award.status !== 'EARNED') {
    throw new Error(`This complimentary make-up month cannot be applied (status is ${award.status}).`);
  }

  let targetSubId = asStr(input.subscriptionId);
  if (!targetSubId && award.enrollmentId) {
    const byEnr = await db
      .collection('billingSubscriptions')
      .where('programmeEnrollmentId', '==', award.enrollmentId)
      .limit(5)
      .get()
      .catch(() => null);
    if (byEnr?.docs?.length) targetSubId = byEnr.docs[0].id;
  }
  if (!targetSubId) {
    const byStudent = await db
      .collection('billingSubscriptions')
      .where('studentId', '==', award.studentId)
      .limit(10)
      .get()
      .catch(() => null);
    const match = byStudent?.docs?.find((d) => {
      const sd = d.data() || {};
      return !award.programId || asStr(sd.programmeId || sd.programId) === award.programId;
    }) || byStudent?.docs?.[0];
    if (match) targetSubId = match.id;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const deferralResult = await db.runTransaction(async (tx) => {
    const freshAwardSnap = await tx.get(awardRef);
    const freshAward = freshAwardSnap.data() as ComplimentaryMakeUpAward | undefined;
    if (!freshAward || freshAward.status !== 'EARNED') {
      throw new Error('Complimentary make-up month was already redeemed or revoked.');
    }

    const subRef = targetSubId ? db.collection('billingSubscriptions').doc(targetSubId) : null;
    const subSnap = subRef ? await tx.get(subRef) : null;
    const subData = subSnap?.exists ? subSnap.data() || {} : null;

    const enrRef = freshAward.enrollmentId
      ? db.collection('programme_enrollments').doc(freshAward.enrollmentId)
      : null;
    const enrSnap = enrRef ? await tx.get(enrRef) : null;
    const enrData = enrSnap?.exists ? enrSnap.data() || {} : null;

    const deferral = calculateComplimentaryBillingDeferral({
      currentDueAtIso: subData?.nextDueAt || enrData?.nextDueDate || enrData?.paidThrough || null,
      currentPeriodEndIso: subData?.currentPeriodEndAt || null,
      billingCycle: subData?.billingCycle || enrData?.billingCycle || 'monthly',
      durationWeeks: Number(subData?.durationWeeks || enrData?.durationWeeks || 0) || null,
      now,
    });

    if (subRef && subSnap?.exists) {
      const nextStatus =
        String(subData?.status || 'ACTIVE').toUpperCase() === 'CANCELLED'
          ? 'CANCELLED'
          : 'ACTIVE';
      tx.set(
        subRef,
        {
          nextDueAt: deferral.nextDueDateIso,
          currentPeriodEndAt: deferral.nextDueDateIso,
          graceEndsAt: deferral.graceEndsAtIso,
          status: nextStatus,
          complimentaryDeferralCount: Number(subData?.complimentaryDeferralCount || 0) + 1,
          lastComplimentaryAwardId: freshAward.id,
          lastComplimentaryExtendedAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    if (enrRef && enrSnap?.exists) {
      tx.set(
        enrRef,
        {
          nextDueDate: deferral.nextDueDateIso,
          paidThrough: deferral.nextDueDateKey,
          complimentaryDeferralCount: Number(enrData?.complimentaryDeferralCount || 0) + 1,
          lastComplimentaryAwardId: freshAward.id,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    tx.set(
      awardRef,
      {
        status: 'APPLIED',
        redemptionMode: 'BILLING_CYCLE_EXTENSION',
        appliedAt: nowIso,
        appliedByUid: input.actor.uid,
        appliedByName: input.actor.name,
        deferredSubscriptionId: targetSubId || null,
        deferredFromDueDate: deferral.previousDueDateIso,
        deferredToDueDate: deferral.nextDueDateIso,
      },
      { merge: true }
    );

    tx.set(
      db.collection(ALLOWANCES_COLLECTION).doc(freshAward.allowanceId),
      { complimentaryAwardStatus: 'APPLIED', updatedAt: nowIso },
      { merge: true }
    );

    return {
      awardId: freshAward.id,
      subscriptionId: targetSubId || null,
      ...deferral,
    };
  });

  await db.collection(MISSED_CLASS_AUDIT_COLLECTION).add({
    action: 'COMPLIMENTARY_BILLING_CYCLE_DEFERRED',
    awardId: award.id,
    allowanceId: award.allowanceId,
    studentId: award.studentId,
    subscriptionId: targetSubId || null,
    previousDueDateIso: deferralResult.previousDueDateIso,
    nextDueDateIso: deferralResult.nextDueDateIso,
    reason: asStr(input.reason) || 'Applied non-cash complimentary billing cycle extension',
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    createdAt: nowIso,
  });

  return deferralResult;
}

export async function listMissedClassBankForScope(
  db: Firestore,
  scope: {
    isAdmin?: boolean;
    studentIds?: string[];
    parentId?: string;
    tutorId?: string;
  }
) {
  let allowanceDocs: Array<Record<string, any>> = [];
  let ledgerDocs: Array<Record<string, any>> = [];
  let awardDocs: Array<Record<string, any>> = [];

  if (scope.isAdmin) {
    const [aSnap, lSnap, wSnap] = await Promise.all([
      db.collection(ALLOWANCES_COLLECTION).limit(250).get(),
      db.collection(LEDGER_COLLECTION).limit(400).get(),
      db.collection(COMPLIMENTARY_AWARDS_COLLECTION).limit(250).get(),
    ]);
    allowanceDocs = aSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    ledgerDocs = lSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    awardDocs = wSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } else {
    const queriesA: Promise<any>[] = [];
    const queriesL: Promise<any>[] = [];
    const queriesW: Promise<any>[] = [];

    const studentIds = Array.from(new Set((scope.studentIds || []).filter(Boolean))).slice(0, 10);
    if (studentIds.length > 0) {
      queriesA.push(db.collection(ALLOWANCES_COLLECTION).where('studentId', 'in', studentIds).limit(100).get().catch(() => null));
      queriesL.push(db.collection(LEDGER_COLLECTION).where('studentId', 'in', studentIds).limit(250).get().catch(() => null));
      queriesW.push(db.collection(COMPLIMENTARY_AWARDS_COLLECTION).where('studentId', 'in', studentIds).limit(100).get().catch(() => null));
    }
    if (scope.parentId) {
      queriesA.push(db.collection(ALLOWANCES_COLLECTION).where('parentId', '==', scope.parentId).limit(100).get().catch(() => null));
    }
    if (scope.tutorId) {
      queriesA.push(db.collection(ALLOWANCES_COLLECTION).where('tutorId', '==', scope.tutorId).limit(100).get().catch(() => null));
    }

    const [aSnaps, lSnaps, wSnaps] = await Promise.all([
      Promise.all(queriesA),
      Promise.all(queriesL),
      Promise.all(queriesW),
    ]);

    const dedupe = (snaps: any[]) => {
      const m = new Map<string, Record<string, any>>();
      for (const s of snaps) {
        s?.docs?.forEach((d: any) => {
          if (!m.has(d.id)) m.set(d.id, { id: d.id, ...(d.data() || {}) });
        });
      }
      return Array.from(m.values());
    };
    allowanceDocs = dedupe(aSnaps);
    ledgerDocs = dedupe(lSnaps);
    awardDocs = dedupe(wSnaps);

    // If allowances were fetched via parentId or tutorId, hydrate their ledger/awards if not already fetched
    if ((scope.parentId || scope.tutorId) && allowanceDocs.length > 0 && studentIds.length === 0) {
      const aStudentIds = Array.from(new Set(allowanceDocs.map((a) => asStr(a.studentId)).filter(Boolean))).slice(0, 10);
      if (aStudentIds.length > 0) {
        const [l2, w2] = await Promise.all([
          db.collection(LEDGER_COLLECTION).where('studentId', 'in', aStudentIds).limit(250).get().catch(() => null),
          db.collection(COMPLIMENTARY_AWARDS_COLLECTION).where('studentId', 'in', aStudentIds).limit(100).get().catch(() => null),
        ]);
        ledgerDocs = l2?.docs?.map((d) => ({ id: d.id, ...(d.data() || {}) })) || [];
        awardDocs = w2?.docs?.map((d) => ({ id: d.id, ...(d.data() || {}) })) || [];
      }
    }
  }

  allowanceDocs.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  ledgerDocs.sort((a, b) => String(b.occurrenceDateKey || '').localeCompare(String(a.occurrenceDateKey || '')));
  awardDocs.sort((a, b) => String(b.earnedAt || '').localeCompare(String(a.earnedAt || '')));

  return {
    allowances: allowanceDocs,
    ledgerEntries: ledgerDocs,
    complimentaryAwards: awardDocs,
  };
}
