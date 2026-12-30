/**
 * Missed Class Bank, Same-Week Recovery & Complimentary Make-Up Month — Pure Domain Engine
 *
 * Authoritative rules:
 *  - Tracks missed classes per student & active enrolment (`enrollmentKey`) within a stable 12-month
 *    entitlement year anchored to the enrolment start/anniversary date.
 *  - Annual Missed Class Bank cap = `sessionsPerBillingCycle` (derived from `sessionsPerBillingCycle`,
 *    `sessionsPerMonth`, or `sessionsPerWeek * cycleWeeks`, overridable by an admin via
 *    `annualAllowanceCapOverride`).
 *  - Same-week replacement window: Monday–Sunday in the schedule's authoritative IANA time zone.
 *    When a same-week make-up replacement is delivered (`SAME_WEEK_MAKEUP_DELIVERED`), the Missed
 *    Class Bank deduction is waived (no double-counting).
 *  - While a same-week replacement is pending (`SAME_WEEK_MAKEUP_PENDING`), it does not prematurely
 *    trigger a complimentary make-up month; once finalized/unrecovered (`MISSED_CLASS_CREDITED`), it
 *    consumes 1 slot in the bank up to `annualCap`.
 *  - Ineligible misses (`STUDENT_NO_SHOW`, unexcused `STUDENT_LATE_CANCELLATION` unless waived) or
 *    eligible misses after the annual cap is exhausted become `MISSED_CLASS_FORFEITED`.
 *  - Reaching `creditedCount >= annualCap` earns at most ONE `COMPLIMENTARY_MAKEUP_MONTH` per
 *    enrolment per entitlement year.
 *  - Reversals (e.g. an accidental `ABSENT` corrected to `PRESENT`) recalculate the ledger
 *    chronologically and revoke an unapplied (`EARNED`) complimentary award if `creditedCount` drops
 *    below `annualCap`.
 *  - Non-cash billing deferral extends `nextDueAt` / `currentPeriodEndAt` / `graceEndsAt` by 1
 *    billing cycle without generating fake cash/Paystack receipts or setting `status = 'CANCELLED'`.
 */

import {
  ORG_DEFAULT_TIME_ZONE,
  getDateKeyInTimeZone,
  normalizeIanaTimeZone,
} from './timezone-core.ts';

export type AbsenceReasonCode =
  | 'STUDENT_NO_SHOW'
  | 'STUDENT_LATE_CANCELLATION'
  | 'STUDENT_EXCUSED'
  | 'TUTOR_UNAVAILABLE'
  | 'TUTOR_CANCELLED'
  | 'STUDIO_CANCELLED'
  | 'SCHOOL_CLOSURE';

export type MissedClassLedgerStatus =
  | 'SAME_WEEK_MAKEUP_PENDING'
  | 'SAME_WEEK_MAKEUP_DELIVERED'
  | 'MISSED_CLASS_CREDITED'
  | 'MISSED_CLASS_FORFEITED'
  | 'REVERSED';

export type ComplimentaryMakeUpStatus = 'EARNED' | 'APPLIED' | 'EXPIRED' | 'REVOKED';

export type ComplimentaryRedemptionMode = 'MAKEUP_SESSIONS' | 'BILLING_CYCLE_EXTENSION';

export const ABSENCE_REASON_LABELS: Record<AbsenceReasonCode, string> = {
  STUDENT_NO_SHOW: 'Student No-Show (Unexcused)',
  STUDENT_LATE_CANCELLATION: 'Student Late Cancellation',
  STUDENT_EXCUSED: 'Student Excused / Advance Notice',
  TUTOR_UNAVAILABLE: 'Tutor Unavailable',
  TUTOR_CANCELLED: 'Tutor Cancelled Class',
  STUDIO_CANCELLED: 'Studio Cancelled Class',
  SCHOOL_CLOSURE: 'School Holiday / Closure',
};

export interface MissedClassLedgerEntry {
  id: string;
  allowanceId: string;
  studentId: string;
  studentName: string;
  enrollmentId: string | null;
  enrollmentKey: string;
  entitlementYearKey: string;
  programId: string;
  programTitle: string;
  scheduleId: string | null;
  occurrenceDateKey: string;
  scheduleTimeZone: string;
  weekStartKey: string;
  weekEndKey: string;
  attendanceStatus: 'ABSENT' | 'EXCUSED';
  absenceReasonCode: AbsenceReasonCode;
  eligibleForBank: boolean;
  isDisruption: boolean;
  sameWeekReplacementRequested: boolean;
  sameWeekMakeUpScheduleId?: string | null;
  sameWeekDeliveredAt?: string | null;
  status: MissedClassLedgerStatus;
  forfeitReason?: string | null;
  notes?: string;
  reversedAt?: string | null;
  reversalReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ComplimentaryMakeUpAward {
  id: string;
  allowanceId: string;
  studentId: string;
  studentName: string;
  enrollmentId: string | null;
  enrollmentKey: string;
  entitlementYearKey: string;
  programId: string;
  programTitle: string;
  annualCapAtAward: number;
  creditedCountAtAward: number;
  status: ComplimentaryMakeUpStatus;
  redemptionMode?: ComplimentaryRedemptionMode | null;
  earnedAt: string;
  appliedAt?: string | null;
  appliedByUid?: string | null;
  appliedByName?: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  bookedScheduleGroupId?: string | null;
  bookedSessionCount?: number;
  deferredSubscriptionId?: string | null;
  deferredFromDueDate?: string | null;
  deferredToDueDate?: string | null;
  requiresAdminReview?: boolean;
}

export interface MissedClassBankEvaluation {
  annualCap: number;
  creditedCount: number;
  remainingAllowance: number;
  forfeitedCount: number;
  sameWeekDeliveredCount: number;
  sameWeekPendingCount: number;
  reversedCount: number;
  entries: MissedClassLedgerEntry[];
  thresholdReached: boolean;
  awardAction: 'NONE' | 'AWARD_NEW' | 'REVOKE_EARNED' | 'ALREADY_AWARDED' | 'ADMIN_REVIEW_REQUIRED';
  updatedAward: ComplimentaryMakeUpAward | null;
}

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDaysUtc(dateKey: string, deltaDays: number): string {
  if (!VALID_DATE_RE.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function normalizeAbsenceReasonCode(
  rawReason: unknown,
  attendanceStatus: unknown
): AbsenceReasonCode {
  const upper = String(rawReason || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (
    upper === 'STUDENT_NO_SHOW' ||
    upper === 'STUDENT_LATE_CANCELLATION' ||
    upper === 'STUDENT_EXCUSED' ||
    upper === 'TUTOR_UNAVAILABLE' ||
    upper === 'TUTOR_CANCELLED' ||
    upper === 'STUDIO_CANCELLED' ||
    upper === 'SCHOOL_CLOSURE'
  ) {
    return upper;
  }
  return String(attendanceStatus || '').trim().toUpperCase() === 'EXCUSED'
    ? 'STUDENT_EXCUSED'
    : 'STUDENT_NO_SHOW';
}

export function classifyAbsenceEligibility(input: {
  attendanceStatus: string;
  absenceReasonCode?: AbsenceReasonCode | string | null;
  forceEligibleOverride?: boolean;
}): {
  eligible: boolean;
  isDisruption: boolean;
  reasonCode: AbsenceReasonCode;
  forfeitReason: string | null;
} {
  const reasonCode = normalizeAbsenceReasonCode(input.absenceReasonCode, input.attendanceStatus);
  const isDisruption =
    reasonCode === 'TUTOR_UNAVAILABLE' ||
    reasonCode === 'TUTOR_CANCELLED' ||
    reasonCode === 'STUDIO_CANCELLED' ||
    reasonCode === 'SCHOOL_CLOSURE';

  if (input.forceEligibleOverride) {
    return { eligible: true, isDisruption, reasonCode, forfeitReason: null };
  }

  if (reasonCode === 'STUDENT_NO_SHOW') {
    return {
      eligible: false,
      isDisruption: false,
      reasonCode,
      forfeitReason: 'STUDENT_NO_SHOW_INELIGIBLE',
    };
  }
  if (reasonCode === 'STUDENT_LATE_CANCELLATION') {
    return {
      eligible: false,
      isDisruption: false,
      reasonCode,
      forfeitReason: 'LATE_CANCELLATION_INELIGIBLE',
    };
  }
  return { eligible: true, isDisruption, reasonCode, forfeitReason: null };
}

export function resolveCycleWeeksForBank(
  billingCycle?: string | null,
  durationWeeks?: number | null
): number {
  const explicitWeeks = Number(durationWeeks || 0);
  if (Number.isFinite(explicitWeeks) && explicitWeeks > 0 && explicitWeeks <= 52) {
    return Math.round(explicitWeeks);
  }
  const c = String(billingCycle || 'monthly')
    .trim()
    .toLowerCase();
  if (c.includes('week')) return 1;
  if (c.includes('term') || c.includes('quarter')) return 12;
  if (c.includes('year') || c.includes('annual')) return 48;
  return 4;
}

export function deriveSessionsPerBillingCycle(input: {
  annualAllowanceCapOverride?: number | null;
  sessionsPerBillingCycle?: number | null;
  sessionsPerMonth?: number | null;
  sessionsPerWeek?: number | null;
  billingCycle?: string | null;
  durationWeeks?: number | null;
}): {
  annualCap: number;
  sessionsPerBillingCycle: number;
  sessionsPerWeek: number;
  cycleWeeks: number;
  source: 'ADMIN_OVERRIDE' | 'CONFIGURED_CYCLE_COUNT' | 'DERIVED_WEEKLY';
} {
  const rawSessionsPerWeek = Number(input.sessionsPerWeek || 0);
  const sessionsPerWeek =
    Number.isFinite(rawSessionsPerWeek) && rawSessionsPerWeek > 0 ? Math.round(rawSessionsPerWeek) : 2;
  const cycleWeeks = resolveCycleWeeksForBank(input.billingCycle, input.durationWeeks);

  const explicitCycle = Number(input.sessionsPerBillingCycle || input.sessionsPerMonth || 0);
  const baseSessionsPerCycle =
    Number.isFinite(explicitCycle) && explicitCycle > 0
      ? Math.round(explicitCycle)
      : Math.max(1, sessionsPerWeek * cycleWeeks);

  const override = Number(input.annualAllowanceCapOverride || 0);
  if (Number.isFinite(override) && override > 0) {
    return {
      annualCap: Math.round(override),
      sessionsPerBillingCycle: baseSessionsPerCycle,
      sessionsPerWeek,
      cycleWeeks,
      source: 'ADMIN_OVERRIDE',
    };
  }

  return {
    annualCap: baseSessionsPerCycle,
    sessionsPerBillingCycle: baseSessionsPerCycle,
    sessionsPerWeek,
    cycleWeeks,
    source:
      Number.isFinite(explicitCycle) && explicitCycle > 0
        ? 'CONFIGURED_CYCLE_COUNT'
        : 'DERIVED_WEEKLY',
  };
}

export function getWeekWindowMondayToSunday(dateKey: string): {
  weekStartKey: string;
  weekEndKey: string;
} {
  if (!VALID_DATE_RE.test(dateKey)) {
    return { weekStartKey: dateKey, weekEndKey: dateKey };
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const weekStartKey = addDaysUtc(dateKey, diffToMonday);
  const weekEndKey = addDaysUtc(weekStartKey, 6);
  return { weekStartKey, weekEndKey };
}

export function isDateWithinSameWeek(targetDateKey: string, originalDateKey: string): boolean {
  if (!VALID_DATE_RE.test(targetDateKey) || !VALID_DATE_RE.test(originalDateKey)) return false;
  const { weekStartKey, weekEndKey } = getWeekWindowMondayToSunday(originalDateKey);
  return targetDateKey >= weekStartKey && targetDateKey <= weekEndKey;
}

export function resolveEntitlementYearWindow(input: {
  anchorDateKey?: string | null;
  occurrenceDateKey: string;
}): {
  windowStartKey: string;
  windowEndKey: string;
  entitlementYearKey: string;
} {
  const occ = VALID_DATE_RE.test(String(input.occurrenceDateKey || ''))
    ? String(input.occurrenceDateKey)
    : getDateKeyInTimeZone(new Date(), ORG_DEFAULT_TIME_ZONE);
  const rawAnchor = String(input.anchorDateKey || '').slice(0, 10);
  const anchor = VALID_DATE_RE.test(rawAnchor) ? rawAnchor : `${occ.slice(0, 4)}-01-01`;

  const anchorMonth = Number(anchor.slice(5, 7));
  const anchorDay = Number(anchor.slice(8, 10));
  const occYear = Number(occ.slice(0, 4));
  const anchorYear = Number(anchor.slice(0, 4));

  const formatAnniversary = (year: number) => {
    // Handle Feb 29 anchors safely on non-leap years by clamping to Feb 28
    const lastDayOfMonth = new Date(Date.UTC(year, anchorMonth, 0, 12, 0, 0)).getUTCDate();
    const safeDay = Math.min(anchorDay, lastDayOfMonth);
    return `${year}-${String(anchorMonth).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
  };

  let startYear = Math.max(anchorYear, occYear);
  let startCandidate = formatAnniversary(startYear);
  if (occ < startCandidate) {
    startYear = Math.max(anchorYear, startYear - 1);
    startCandidate = formatAnniversary(startYear);
  }
  const nextAnniversary = formatAnniversary(startYear + 1);
  const windowEndKey = addDaysUtc(nextAnniversary, -1);

  return {
    windowStartKey: startCandidate,
    windowEndKey,
    entitlementYearKey: `${startCandidate}__${windowEndKey}`,
  };
}

export function buildAllowanceId(
  studentId: string,
  enrollmentKey: string,
  entitlementYearKey: string
): string {
  const clean = (v: string) => v.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `mcb_${clean(studentId)}__${clean(enrollmentKey)}__${clean(entitlementYearKey)}`;
}

export function buildLedgerEntryId(
  studentId: string,
  enrollmentKey: string,
  scheduleOrDateKey: string
): string {
  const clean = (v: string) => v.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `mcl_${clean(studentId)}__${clean(enrollmentKey)}__${clean(scheduleOrDateKey)}`;
}

export function buildComplimentaryAwardId(allowanceId: string): string {
  return `mcw_${allowanceId.replace(/^mcb_/, '')}`;
}

/**
 * Deterministically re-evaluates all ledger entries in a single entitlement year and computes the
 * resulting bank balance + complimentary make-up month award transition (award, keep, or revoke).
 */
export function evaluateMissedClassBankState(input: {
  allowanceId: string;
  studentId: string;
  studentName: string;
  enrollmentId: string | null;
  enrollmentKey: string;
  entitlementYearKey: string;
  programId: string;
  programTitle: string;
  annualCap: number;
  entries: MissedClassLedgerEntry[];
  existingAward?: ComplimentaryMakeUpAward | null;
  nowIso?: string;
}): MissedClassBankEvaluation {
  const annualCap = Math.max(1, Math.round(input.annualCap || 1));
  const nowIso = input.nowIso || new Date().toISOString();

  const sorted = [...input.entries].sort((a, b) => {
    const dateCmp = a.occurrenceDateKey.localeCompare(b.occurrenceDateKey);
    if (dateCmp !== 0) return dateCmp;
    return a.createdAt.localeCompare(b.createdAt);
  });

  let creditedCount = 0;
  let forfeitedCount = 0;
  let sameWeekDeliveredCount = 0;
  let sameWeekPendingCount = 0;
  let reversedCount = 0;

  const updatedEntries: MissedClassLedgerEntry[] = sorted.map((entry) => {
    if (entry.status === 'REVERSED') {
      reversedCount += 1;
      return entry;
    }

    if (entry.status === 'SAME_WEEK_MAKEUP_DELIVERED') {
      sameWeekDeliveredCount += 1;
      return {
        ...entry,
        forfeitReason: null,
      };
    }

    if (!entry.eligibleForBank) {
      forfeitedCount += 1;
      return {
        ...entry,
        status: 'MISSED_CLASS_FORFEITED',
        forfeitReason: entry.forfeitReason || 'INELIGIBLE_ABSENCE_REASON',
      };
    }

    if (entry.status === 'SAME_WEEK_MAKEUP_PENDING') {
      sameWeekPendingCount += 1;
      return {
        ...entry,
        forfeitReason: null,
      };
    }

    if (creditedCount < annualCap) {
      creditedCount += 1;
      return {
        ...entry,
        status: 'MISSED_CLASS_CREDITED',
        forfeitReason: null,
      };
    }

    forfeitedCount += 1;
    return {
      ...entry,
      status: 'MISSED_CLASS_FORFEITED',
      forfeitReason: 'ANNUAL_CAP_EXHAUSTED',
    };
  });

  const thresholdReached = creditedCount >= annualCap;
  const existing = input.existingAward || null;
  let awardAction: MissedClassBankEvaluation['awardAction'] = 'NONE';
  let updatedAward: ComplimentaryMakeUpAward | null = existing;

  if (thresholdReached) {
    if (!existing || existing.status === 'REVOKED') {
      awardAction = 'AWARD_NEW';
      updatedAward = {
        id: existing?.id || buildComplimentaryAwardId(input.allowanceId),
        allowanceId: input.allowanceId,
        studentId: input.studentId,
        studentName: input.studentName,
        enrollmentId: input.enrollmentId,
        enrollmentKey: input.enrollmentKey,
        entitlementYearKey: input.entitlementYearKey,
        programId: input.programId,
        programTitle: input.programTitle,
        annualCapAtAward: annualCap,
        creditedCountAtAward: creditedCount,
        status: 'EARNED',
        redemptionMode: null,
        earnedAt: nowIso,
        revokedAt: null,
        revokedReason: null,
      };
    } else {
      awardAction = 'ALREADY_AWARDED';
    }
  } else if (existing) {
    if (existing.status === 'EARNED') {
      awardAction = 'REVOKE_EARNED';
      updatedAward = {
        ...existing,
        status: 'REVOKED',
        revokedAt: nowIso,
        revokedReason: `Credited missed classes recalculated to ${creditedCount}/${annualCap} (below cap).`,
      };
    } else if (existing.status === 'APPLIED') {
      awardAction = 'ADMIN_REVIEW_REQUIRED';
      updatedAward = {
        ...existing,
        requiresAdminReview: true,
      };
    }
  }

  return {
    annualCap,
    creditedCount,
    remainingAllowance: Math.max(0, annualCap - creditedCount),
    forfeitedCount,
    sameWeekDeliveredCount,
    sameWeekPendingCount,
    reversedCount,
    entries: updatedEntries,
    thresholdReached,
    awardAction,
    updatedAward,
  };
}

/**
 * Computes a non-cash billing cycle deferral (1 billing month / cycle) for a subscription or
 * enrolment without modifying payment history or generating fake Paystack cash receipts.
 */
export function calculateComplimentaryBillingDeferral(input: {
  currentDueAtIso?: string | null;
  currentPeriodEndIso?: string | null;
  billingCycle?: string | null;
  durationWeeks?: number | null;
  timeZone?: string | null;
  now?: Date;
}): {
  previousDueDateIso: string;
  nextDueDateIso: string;
  nextDueDateKey: string;
  graceEndsAtIso: string;
  extensionDays: number;
} {
  const now = input.now || new Date();
  const tz = normalizeIanaTimeZone(input.timeZone, ORG_DEFAULT_TIME_ZONE);
  const baseDate =
    [input.currentDueAtIso, input.currentPeriodEndIso]
      .map((v) => (v ? new Date(v) : null))
      .find((d) => d && !Number.isNaN(d.getTime())) || now;
  const effectiveBase = baseDate.getTime() < now.getTime() ? now : baseDate;

  const baseKey = getDateKeyInTimeZone(effectiveBase, tz);
  const cycleLower = String(input.billingCycle || 'monthly').toLowerCase();
  const extensionDays = cycleLower.includes('week') ? 7 : 30;
  const nextDueDateKey = addDaysUtc(baseKey, extensionDays);
  const nextDueDate = new Date(`${nextDueDateKey}T23:59:59.000Z`);
  const graceEndsKey = addDaysUtc(nextDueDateKey, 7);
  const graceEndsAt = new Date(`${graceEndsKey}T23:59:59.000Z`);

  return {
    previousDueDateIso: effectiveBase.toISOString(),
    nextDueDateIso: nextDueDate.toISOString(),
    nextDueDateKey,
    graceEndsAtIso: graceEndsAt.toISOString(),
    extensionDays,
  };
}
