/**
 * Central Subscription & Access-Control Pure Domain Engine
 *
 * Single source of truth for:
 * - Subscription states & seven-day grace period policy (lockdownAt = nextDueAt + 7 days)
 * - Africa/Lagos timezone date boundary & display formatting
 * - Early, grace-period, and post-grace renewal period calculation using actual plan durationWeeks
 * - Role-specific Microsoft-Office-style portal lockdown metadata & exact copy
 * - Funding-responsibility precedence (School vs Parent vs Individual Student vs Self-Funded Additional Programme)
 */

import {
  buildDefaultUserFacingMessage,
  getAutomaticPaymentReasonCode,
  getLockReasonLabel,
  isPaymentReasonCode,
  isPaymentRestrictionRecord,
  isRestrictionActiveAt,
  type AccountRestrictionRecord,
  type LockReasonCode,
  type PublicRestrictionSummary,
  type RestrictionType,
} from "./restriction-core.ts";
import type { EffectiveCodingLabAccessResult } from "../../src/lib/codingLabAccessOverride.ts";

export const BUSINESS_TIMEZONE = "Africa/Lagos";
export const GRACE_PERIOD_DAYS = 7;
export const PRE_DUE_REMINDER_DAYS = 7;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type SubscriptionAccountType =
  | "SCHOOL"
  | "SCHOOL_ADMIN"
  | "SCHOOL_PROGRAMME"
  | "INDIVIDUAL_STUDENT"
  | "PARENT"
  | "PARENT_CHILD"
  | "STUDENT_SELF_FUNDED_PROGRAMME";

export type BillingResponsibility =
  | "SCHOOL"
  | "PARENT"
  | "STUDENT"
  | "STUDENT_SELF_FUNDED"
  | "COMPLIMENTARY"
  | "EXEMPT";

export type SubscriptionState =
  | "ACTIVE"
  | "DUE_SOON"
  | "GRACE_PERIOD"
  | "LOCKED"
  | "PARTIALLY_PAID"
  | "EXEMPT"
  | "SUSPENDED"
  | "CANCELLED";

export type PortalRoleKey = "school" | "student" | "parent" | "staff" | "admin";

export type StudentFundingCategory =
  | "SCHOOL_FUNDED"
  | "PARENT_FUNDED"
  | "INDIVIDUAL_SELF_FUNDED";

export interface SubscriptionOverride {
  active: boolean;
  reason: string;
  grantedByUid: string;
  grantedByName?: string;
  grantedAt: string;
  startsAt: string;
  expiresAt: string;
}

export interface SubscriptionExemption {
  exempt: boolean;
  reason: string;
  grantedByUid: string;
  grantedByName?: string;
  grantedAt: string;
}

export interface BillingSubscriptionRecord {
  id: string;
  accountType: SubscriptionAccountType;
  accountId: string;
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  programmeEnrollmentId?: string | null;
  accountName?: string | null;
  recipientEmail?: string | null;
  billingResponsibility: BillingResponsibility;
  status: SubscriptionState;
  planId?: string | null;
  planName?: string | null;
  programmeId?: string | null;
  programmeName?: string | null;
  amount: number;
  amountPaid?: number;
  remainingBalance?: number;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  currency: string;
  billingCycle: string;
  durationWeeks: number;
  currentPeriodStartAt?: string | null;
  currentPeriodEndAt?: string | null;
  nextDueAt?: string | null;
  gracePeriodDays: number;
  graceEndsAt?: string | null;
  lastSuccessfulPaymentAt?: string | null;
  lastPaymentReference?: string | null;
  lastReminderSentAt?: string | null;
  lockdownActivatedAt?: string | null;
  override?: SubscriptionOverride | null;
  exemption?: SubscriptionExemption | null;
  manuallyLocked?: boolean;
  manualLockReason?: string | null;
  manualLockedAt?: string | null;
  manualLockedByUid?: string | null;
  manualLockedByName?: string | null;
  manuallyUnlocked?: boolean;
  manualUnlockReason?: string | null;
  manualUnlockedAt?: string | null;
  manualUnlockedByUid?: string | null;
  manualUnlockedByName?: string | null;
  isComplimentary?: boolean;
  billingConfigIncomplete?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface EffectivePortalCapabilities {
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  hasCodingLab: boolean;
  hasEdclub: boolean;
  activeProgrammeIds: string[];
  expiredProgrammeIds: string[];
  hasActiveProgrammes: boolean;
  hasOnlyExpiredProgrammes: boolean;
  basicHistoricalOnlyMode: boolean;
  codingLabAccess?: EffectiveCodingLabAccessResult;
}

export interface ChildEntitlementSummary {
  childId: string;
  childName: string;
  programmeId?: string | null;
  programmeName?: string | null;
  subscriptionId?: string | null;
  billingResponsibility: BillingResponsibility;
  status: SubscriptionState;
  isLocked: boolean;
  inGracePeriod: boolean;
  amountDue: number;
  dueDateIso: string | null;
  dueDateFormatted: string | null;
  graceEndsAtIso: string | null;
  graceDaysRemaining: number;
  daysUntilDue: number | null;
  feeItemId?: string | null;
  lifecyclePolicy?: "ONE_OFF" | "RENEWABLE";
  basicHistoricalOnlyMode?: boolean;
  effectiveCapabilities?: EffectivePortalCapabilities;
}

export interface SelfFundedProgrammeEntitlement {
  programmeEnrollmentId: string;
  programmeId: string;
  programmeName: string;
  status: SubscriptionState;
  isLocked: boolean;
  amountDue: number;
  dueDateIso: string | null;
  restrictionType?: RestrictionType | null;
  lockReasonCode?: LockReasonCode | null;
  lockReasonLabel?: string | null;
  userFacingMessage?: string | null;
  canPay?: boolean;
  lifecyclePolicy?: "ONE_OFF" | "RENEWABLE";
  isExpiredOneOff?: boolean;
  capabilities?: Partial<EffectivePortalCapabilities>;
}

export type PortalNextActionType =
  | "PAY_NOW"
  | "CONTACT_SUPPORT"
  | "CONTACT_SCHOOL"
  | "CONTACT_PARENT"
  | "NONE";

export interface PortalEntitlementResult {
  role: PortalRoleKey;
  accountType: SubscriptionAccountType | "STAFF" | "ADMIN";
  accountId: string;
  accountName: string;
  billingResponsibility: BillingResponsibility;
  studentFundingCategory?: StudentFundingCategory;
  status: SubscriptionState;
  isLocked: boolean;
  inGracePeriod: boolean;
  isDueSoon: boolean;
  isExempt: boolean;
  isManuallyLocked?: boolean;
  manualLockReason?: string | null;
  isManuallyUnlocked?: boolean;
  restrictionType?: RestrictionType | null;
  lockReasonCode?: LockReasonCode | null;
  lockReasonLabel?: string | null;
  effectiveAtIso?: string | null;
  effectiveAtFormatted?: string | null;
  expiresAtIso?: string | null;
  expiresAtFormatted?: string | null;
  activeRestrictions?: PublicRestrictionSummary[];
  hasPaymentRestriction?: boolean;
  hasNonPaymentRestriction?: boolean;
  nextActionType?: PortalNextActionType;
  hasActiveOverride: boolean;
  overrideExpiresAt: string | null;
  billingConfigIncomplete: boolean;
  canPay: boolean;
  payNowPath: string | null;
  amountDue: number;
  currency: string;
  dueDateIso: string | null;
  dueDateFormatted: string | null;
  graceEndsAtIso: string | null;
  graceEndsAtFormatted: string | null;
  daysUntilDue: number | null;
  graceDaysRemaining: number;
  subscriptionId: string | null;
  schoolId: string | null;
  schoolName: string | null;
  headline: string;
  bannerText: string;
  message: string;
  restrictedClickMessage: string;
  affectedChildren: ChildEntitlementSummary[];
  allChildrenLocked: boolean;
  lockedChildIds: string[];
  selfFundedProgrammes: SelfFundedProgrammeEntitlement[];
  basicHistoricalOnlyMode?: boolean;
  hasActiveProgrammes?: boolean;
  hasOnlyExpiredProgrammes?: boolean;
  effectiveCapabilities?: EffectivePortalCapabilities;
  diagnostics?: EntitlementDiagnostics;
  evaluatedAtIso: string;
}

export interface EntitlementDiagnostics {
  resolutionSource: "server" | "client_fallback";
  studentDocFound: boolean;
  matchedProgrammeIds: string[];
  reasonCodes: string[];
  codingLabReasonCode?: string;
  edClubReasonCode?: string;
}

export interface CodingLabLaunchEligibilityResult {
  allowed: boolean;
  status: "allowed" | "denied";
  reasonCode: string;
  message: string;
}

export interface EdClubAccessDecision {
  allowed: boolean;
  programmeEntitled: boolean;
  integrationConfigured: boolean;
  status:
    | "ACTIVE"
    | "ACCOUNT_LOCKED"
    | "NOT_INCLUDED_IN_PROGRAMME"
    | "HISTORICAL_ONLY"
    | "INTEGRATION_DISABLED"
    | "MISSING_LAUNCH_CONFIG";
  reasonCode: string;
  message: string;
  portalUrl: string;
  bannerUrl: string;
  title: string;
  subtitle: string;
}

export function parseDateSafe(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof (value as any)?.toDate === "function") {
    try {
      const d = (value as any).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    } catch {
      return null;
    }
  }
  if (typeof (value as any)?.seconds === "number") {
    const d = new Date((value as any).seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string" || typeof value === "number") {
    const trimmed = typeof value === "string" ? value.trim() : value;
    if (trimmed === "") return null;
    // Interpret bare YYYY-MM-DD dates in Africa/Lagos (+01:00) end-of-day boundary for fairness
    if (typeof trimmed === "string" && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T23:59:59+01:00`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Returns YYYY-MM-DD in Africa/Lagos timezone.
 */
export function getLagosDateKey(dateInput: Date | string | number): string {
  const date = parseDateSafe(dateInput) || new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value || "1970";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

/**
 * Returns whole calendar day difference between two timestamps using Africa/Lagos calendar dates.
 * Positive = targetDate is in the future relative to referenceDate.
 * Zero = same Lagos calendar day.
 * Negative = targetDate is in the past (days overdue = Math.abs(diff)).
 */
export function lagosCalendarDayDiff(targetInput: Date | string | number, referenceInput: Date = new Date()): number {
  const targetKey = getLagosDateKey(targetInput);
  const refKey = getLagosDateKey(referenceInput);
  const targetMidnightUtc = Date.parse(`${targetKey}T00:00:00Z`);
  const refMidnightUtc = Date.parse(`${refKey}T00:00:00Z`);
  return Math.round((targetMidnightUtc - refMidnightUtc) / MS_PER_DAY);
}

export function formatLagosDate(dateInput: Date | string | number | null | undefined): string | null {
  const date = parseDateSafe(dateInput);
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat("en-NG", {
      timeZone: BUSINESS_TIMEZONE,
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Policy: lockdownAt = subscriptionDueAt + gracePeriodDays (default 7 days).
 */
export function computeLockdownAt(dueAtInput: Date | string | number, graceDays = GRACE_PERIOD_DAYS): Date {
  const dueAt = parseDateSafe(dueAtInput) || new Date();
  const safeGrace = Number.isFinite(graceDays) && graceDays >= 0 ? Math.floor(graceDays) : GRACE_PERIOD_DAYS;
  return new Date(dueAt.getTime() + safeGrace * MS_PER_DAY);
}

/**
 * Resolves the authoritative duration in weeks from plan/cycle metadata.
 * Never assumes every programme lasts 4 weeks when an explicit duration or cycle exists.
 */
export function resolvePlanDurationWeeks(input: {
  durationWeeks?: unknown;
  cycle?: unknown;
  billingCycle?: unknown;
  fallbackWeeks?: number;
}): number {
  const explicit = Number(input.durationWeeks);
  if (Number.isFinite(explicit) && explicit >= 1) {
    return Math.round(explicit);
  }
  const cycleRaw = String(input.cycle || input.billingCycle || "").trim().toLowerCase();
  if (cycleRaw.includes("annual") || cycleRaw.includes("year")) return 52;
  if (cycleRaw.includes("term")) return 12;
  if (cycleRaw.includes("quarter")) return 12;
  if (cycleRaw.includes("bi-month") || cycleRaw.includes("bimonth") || cycleRaw.includes("8")) return 8;
  if (cycleRaw.includes("month")) return 4;
  if (cycleRaw.includes("week")) {
    const match = cycleRaw.match(/(\d+)/);
    if (match) return Math.max(1, Number(match[1]));
  }
  return Math.max(1, Number(input.fallbackWeeks || 4));
}

export interface EvaluatedSubscriptionResult {
  status: SubscriptionState;
  isLocked: boolean;
  isManuallyLocked: boolean;
  manualLockReason: string | null;
  isManuallyUnlocked: boolean;
  restrictionType: RestrictionType | null;
  lockReasonCode: LockReasonCode | null;
  lockReasonLabel: string | null;
  userFacingMessage: string | null;
  effectiveAtIso: string | null;
  effectiveAtFormatted: string | null;
  expiresAtIso: string | null;
  expiresAtFormatted: string | null;
  hasPaymentRestriction: boolean;
  hasNonPaymentRestriction: boolean;
  activeRestrictionRecords: AccountRestrictionRecord[];
  inGracePeriod: boolean;
  isDueSoon: boolean;
  isExempt: boolean;
  hasActiveOverride: boolean;
  overrideExpiresAt: string | null;
  billingConfigIncomplete: boolean;
  amountDue: number;
  dueDateIso: string | null;
  dueDateFormatted: string | null;
  graceEndsAtIso: string | null;
  graceEndsAtFormatted: string | null;
  daysUntilDue: number | null;
  graceDaysRemaining: number;
}

/**
 * Authoritative state evaluator for any single subscription record combined with
 * independent `accountRestrictions` records.
 *
 * Critical safeguards:
 * 1. Payment-cycle lockdown and independent manual/administrative restrictions are evaluated SEPARATELY.
 *    - Paying an overdue balance clears ONLY the payment restriction; any active manual restriction stays active.
 *    - Lifting a manual restriction does NOT clear an unpaid balance or mark an invoice as paid.
 * 2. Temporary restrictions (`expiresAt`) and temporary payment overrides automatically expire at `expiresAt`.
 * 3. Explicit EXEMPT / complimentary accounts NEVER auto-lock for payment, but still respect explicit manual restrictions.
 * 4. Accounts with no configured payment obligation or missing due date NEVER auto-lock for payment.
 * 5. Exact 7-day grace window: `now > lockdownAt` => AUTOMATED_PAYMENT_LOCKDOWN with structured reason code.
 */
export function evaluateSubscriptionState(input: {
  subscription: Partial<BillingSubscriptionRecord> | null | undefined;
  activeRestrictions?: AccountRestrictionRecord[];
  now?: Date;
}): EvaluatedSubscriptionResult {
  const now = input.now || new Date();
  const sub = input.subscription;

  const baseEmpty: EvaluatedSubscriptionResult = {
    status: "ACTIVE",
    isLocked: false,
    isManuallyLocked: false,
    manualLockReason: null,
    isManuallyUnlocked: false,
    restrictionType: null,
    lockReasonCode: null,
    lockReasonLabel: null,
    userFacingMessage: null,
    effectiveAtIso: null,
    effectiveAtFormatted: null,
    expiresAtIso: null,
    expiresAtFormatted: null,
    hasPaymentRestriction: false,
    hasNonPaymentRestriction: false,
    activeRestrictionRecords: [],
    inGracePeriod: false,
    isDueSoon: false,
    isExempt: false,
    hasActiveOverride: false,
    overrideExpiresAt: null,
    billingConfigIncomplete: false,
    amountDue: 0,
    dueDateIso: null,
    dueDateFormatted: null,
    graceEndsAtIso: null,
    graceEndsAtFormatted: null,
    daysUntilDue: null,
    graceDaysRemaining: 0,
  };

  // Filter explicit restriction records that are currently active (not expired, not future-scheduled, not lifted)
  const explicitActiveRecords: AccountRestrictionRecord[] = (input.activeRestrictions || []).filter((r) =>
    isRestrictionActiveAt(r, now)
  );

  // Backward-compatible legacy `manuallyLocked` boolean on subscription doc (when no explicit manual restriction record exists)
  const legacyManualLockReason = sub?.manualLockReason ? String(sub.manualLockReason).trim() : null;
  const hasExplicitManualRecord = explicitActiveRecords.some(
    (r) => r.restrictionType !== "AUTOMATED_PAYMENT_LOCKDOWN"
  );
  if (sub?.manuallyLocked === true && !hasExplicitManualRecord) {
    const legacyEffectiveIso = parseDateSafe(sub.manualLockedAt)?.toISOString() || now.toISOString();
    explicitActiveRecords.push({
      restrictionId: `legacy_manual_${sub.id || "account"}`,
      targetAccountId: String(sub.accountId || sub.id || ""),
      targetAccountType: (sub.accountType || "SCHOOL") as AccountRestrictionRecord["targetAccountType"],
      accountName: sub.accountName || null,
      schoolId: sub.schoolId || null,
      parentId: sub.parentId || null,
      studentId: sub.studentId || null,
      programmeEnrollmentId: sub.programmeEnrollmentId || null,
      affectedStudentIds: [],
      affectedProgrammeIds: sub.programmeId ? [String(sub.programmeId)] : [],
      restrictionType: "MANUAL_ADMINISTRATIVE_RESTRICTION",
      reasonCode: "ADMINISTRATIVE_RESTRICTION",
      customReason: legacyManualLockReason,
      userFacingMessage:
        legacyManualLockReason ||
        buildDefaultUserFacingMessage("ADMINISTRATIVE_RESTRICTION", sub.accountType || "SCHOOL"),
      internalAdminNote: null,
      restrictedScope: sub.accountType === "SCHOOL" ? "INSTITUTION" : sub.accountType === "STUDENT_SELF_FUNDED_PROGRAMME" ? "PROGRAMME" : "ACCOUNT",
      cascadesToLinkedLearners: sub.accountType === "SCHOOL" || sub.accountType === "PARENT",
      appliedByUid: String(sub.manualLockedByUid || "admin"),
      appliedByName: String(sub.manualLockedByName || "Administrator"),
      appliedAt: legacyEffectiveIso,
      effectiveAt: legacyEffectiveIso,
      expiresAt: null,
      status: "ACTIVE",
      relatedSubscriptionId: sub.id || null,
    });
  }

  // Evaluate payment-cycle status independently of manual restrictions
  let paymentResult: EvaluatedSubscriptionResult = { ...baseEmpty };

  if (sub) {
    const rawStatus = String(sub.status || "").trim().toUpperCase();
    const billingResp = String(sub.billingResponsibility || "").trim().toUpperCase();
    const isManuallyUnlocked = sub.manuallyUnlocked === true && sub.manuallyLocked !== true;

    const overrideExpires = sub.override?.active ? parseDateSafe(sub.override.expiresAt) : null;
    const overrideStarts = sub.override?.active ? parseDateSafe(sub.override.startsAt) : null;
    const hasActiveOverride = Boolean(
      sub.override?.active &&
        overrideExpires &&
        overrideExpires.getTime() > now.getTime() &&
        (!overrideStarts || overrideStarts.getTime() <= now.getTime())
    );

    const configuredAmount = Math.max(0, Number(sub.amount || 0));
    const remainingBalance =
      sub.remainingBalance !== undefined && sub.remainingBalance !== null
        ? Math.max(0, Number(sub.remainingBalance))
        : configuredAmount;
    const dueDate = parseDateSafe(sub.nextDueAt || sub.currentPeriodEndAt);
    const graceDays =
      Number.isFinite(Number(sub.gracePeriodDays)) && Number(sub.gracePeriodDays) >= 0
        ? Math.floor(Number(sub.gracePeriodDays))
        : GRACE_PERIOD_DAYS;
    const graceEndsAt = dueDate ? parseDateSafe(sub.graceEndsAt) || computeLockdownAt(dueDate, graceDays) : null;
    const daysUntilDue = dueDate ? lagosCalendarDayDiff(dueDate, now) : null;
    const amountDue = remainingBalance > 0 ? remainingBalance : configuredAmount;

    if (
      sub.isComplimentary === true ||
      sub.exemption?.exempt === true ||
      rawStatus === "EXEMPT" ||
      billingResp === "EXEMPT" ||
      billingResp === "COMPLIMENTARY"
    ) {
      paymentResult = {
        ...baseEmpty,
        status: "EXEMPT",
        isExempt: true,
        isManuallyUnlocked,
      };
    } else if (rawStatus === "CANCELLED") {
      paymentResult = {
        ...baseEmpty,
        status: "CANCELLED",
        isLocked: false,
      };
    } else if (rawStatus === "SUSPENDED" && !hasExplicitManualRecord && sub.manuallyLocked !== true) {
      const lifted = hasActiveOverride || isManuallyUnlocked;
      paymentResult = {
        ...baseEmpty,
        status: lifted ? "ACTIVE" : "SUSPENDED",
        isLocked: !lifted,
        isManuallyLocked: !lifted,
        manualLockReason: !lifted ? legacyManualLockReason : null,
        restrictionType: !lifted ? "ADMINISTRATIVE_SUSPENSION" : null,
        lockReasonCode: !lifted ? "ADMINISTRATIVE_RESTRICTION" : null,
        lockReasonLabel: !lifted ? getLockReasonLabel("ADMINISTRATIVE_RESTRICTION", legacyManualLockReason) : null,
        userFacingMessage: !lifted ? legacyManualLockReason : null,
        hasNonPaymentRestriction: !lifted,
        isManuallyUnlocked,
        hasActiveOverride,
        overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
        amountDue,
        dueDateIso: dueDate ? dueDate.toISOString() : null,
        dueDateFormatted: formatLagosDate(dueDate),
      };
    } else if (configuredAmount <= 0 && remainingBalance <= 0) {
      paymentResult = {
        ...baseEmpty,
        status: "ACTIVE",
        isManuallyUnlocked,
        billingConfigIncomplete: Boolean(sub.billingConfigIncomplete),
      };
    } else if (!dueDate) {
      paymentResult = {
        ...baseEmpty,
        status: rawStatus === "PARTIALLY_PAID" ? "PARTIALLY_PAID" : "ACTIVE",
        isManuallyUnlocked,
        billingConfigIncomplete: true,
        amountDue,
        hasActiveOverride,
        overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
      };
    } else {
      const isPartiallyPaid =
        rawStatus === "PARTIALLY_PAID" ||
        (Number(sub.amountPaid || 0) > 0 && remainingBalance > 0 && remainingBalance < configuredAmount);
      const depositSatisfied = Boolean(
        sub.allowDepositAccess &&
          Number(sub.depositAmount || 0) > 0 &&
          Number(sub.amountPaid || 0) >= Number(sub.depositAmount || 0)
      );
      const pastGracePeriod = Boolean(graceEndsAt && now.getTime() > graceEndsAt.getTime());
      const isDueOrOverdue = now.getTime() >= dueDate.getTime() || (daysUntilDue !== null && daysUntilDue <= 0);
      const isPaidCurrent =
        !isDueOrOverdue &&
        (remainingBalance === 0 || depositSatisfied || rawStatus === "PAID" || rawStatus === "ACTIVE");

      if (pastGracePeriod) {
        if (hasActiveOverride || isManuallyUnlocked) {
          paymentResult = {
            ...baseEmpty,
            status: "ACTIVE",
            isLocked: false,
            isManuallyUnlocked,
            hasActiveOverride,
            overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
            amountDue,
            dueDateIso: dueDate.toISOString(),
            dueDateFormatted: formatLagosDate(dueDate),
            graceEndsAtIso: graceEndsAt ? graceEndsAt.toISOString() : null,
            graceEndsAtFormatted: formatLagosDate(graceEndsAt),
            daysUntilDue,
            graceDaysRemaining: 0,
          };
        } else {
          const autoReasonCode = getAutomaticPaymentReasonCode(sub.accountType);
          const autoEffectiveIso = parseDateSafe(sub.lockdownActivatedAt)?.toISOString() || (graceEndsAt ? graceEndsAt.toISOString() : now.toISOString());
          const autoPaymentRecord: AccountRestrictionRecord = {
            restrictionId: `auto_payment_${sub.id || "sub"}`,
            targetAccountId: String(sub.accountId || sub.id || ""),
            targetAccountType: (sub.accountType || "SCHOOL") as AccountRestrictionRecord["targetAccountType"],
            accountName: sub.accountName || null,
            schoolId: sub.schoolId || null,
            parentId: sub.parentId || null,
            studentId: sub.studentId || null,
            programmeEnrollmentId: sub.programmeEnrollmentId || null,
            affectedStudentIds: [],
            affectedProgrammeIds: sub.programmeId ? [String(sub.programmeId)] : [],
            restrictionType: "AUTOMATED_PAYMENT_LOCKDOWN",
            reasonCode: autoReasonCode,
            customReason: null,
            userFacingMessage: buildDefaultUserFacingMessage(autoReasonCode, sub.accountType || "SCHOOL"),
            internalAdminNote: null,
            restrictedScope: sub.accountType === "SCHOOL" ? "INSTITUTION" : sub.accountType === "STUDENT_SELF_FUNDED_PROGRAMME" ? "PROGRAMME" : "ACCOUNT",
            cascadesToLinkedLearners: sub.accountType === "SCHOOL" || sub.accountType === "PARENT",
            appliedByUid: "system_billing_guardrail",
            appliedByName: "Automated Billing Guardrail",
            appliedAt: autoEffectiveIso,
            effectiveAt: autoEffectiveIso,
            expiresAt: null,
            status: "ACTIVE",
            relatedSubscriptionId: sub.id || null,
          };
          paymentResult = {
            ...baseEmpty,
            status: "LOCKED",
            isLocked: true,
            restrictionType: "AUTOMATED_PAYMENT_LOCKDOWN",
            lockReasonCode: autoReasonCode,
            lockReasonLabel: getLockReasonLabel(autoReasonCode),
            userFacingMessage: autoPaymentRecord.userFacingMessage,
            effectiveAtIso: autoEffectiveIso,
            effectiveAtFormatted: formatLagosDate(autoEffectiveIso),
            hasPaymentRestriction: true,
            activeRestrictionRecords: [autoPaymentRecord],
            amountDue,
            dueDateIso: dueDate.toISOString(),
            dueDateFormatted: formatLagosDate(dueDate),
            graceEndsAtIso: graceEndsAt ? graceEndsAt.toISOString() : null,
            graceEndsAtFormatted: formatLagosDate(graceEndsAt),
            daysUntilDue,
            graceDaysRemaining: 0,
          };
        }
      } else if (isDueOrOverdue) {
        const graceDaysRemaining = graceEndsAt
          ? Math.max(0, Math.ceil((graceEndsAt.getTime() - now.getTime()) / MS_PER_DAY))
          : 0;
        paymentResult = {
          ...baseEmpty,
          status: "GRACE_PERIOD",
          isLocked: false,
          isManuallyUnlocked,
          inGracePeriod: true,
          hasActiveOverride,
          overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
          amountDue,
          dueDateIso: dueDate.toISOString(),
          dueDateFormatted: formatLagosDate(dueDate),
          graceEndsAtIso: graceEndsAt ? graceEndsAt.toISOString() : null,
          graceEndsAtFormatted: formatLagosDate(graceEndsAt),
          daysUntilDue,
          graceDaysRemaining,
        };
      } else if (daysUntilDue !== null && daysUntilDue > 0 && daysUntilDue <= PRE_DUE_REMINDER_DAYS) {
        paymentResult = {
          ...baseEmpty,
          status: isPartiallyPaid && !depositSatisfied ? "PARTIALLY_PAID" : "DUE_SOON",
          isLocked: false,
          isManuallyUnlocked,
          isDueSoon: true,
          hasActiveOverride,
          overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
          amountDue,
          dueDateIso: dueDate.toISOString(),
          dueDateFormatted: formatLagosDate(dueDate),
          graceEndsAtIso: graceEndsAt ? graceEndsAt.toISOString() : null,
          graceEndsAtFormatted: formatLagosDate(graceEndsAt),
          daysUntilDue,
          graceDaysRemaining: 0,
        };
      } else {
        paymentResult = {
          ...baseEmpty,
          status: isPartiallyPaid && !isPaidCurrent ? "PARTIALLY_PAID" : "ACTIVE",
          isLocked: false,
          isManuallyUnlocked,
          hasActiveOverride,
          overrideExpiresAt: hasActiveOverride && overrideExpires ? overrideExpires.toISOString() : null,
          amountDue: isPartiallyPaid ? remainingBalance : 0,
          dueDateIso: dueDate.toISOString(),
          dueDateFormatted: formatLagosDate(dueDate),
          graceEndsAtIso: graceEndsAt ? graceEndsAt.toISOString() : null,
          graceEndsAtFormatted: formatLagosDate(graceEndsAt),
          daysUntilDue,
          graceDaysRemaining: 0,
        };
      }
    }
  }

  // Merge independent explicit active restrictions with payment-cycle lockdown records
  if (explicitActiveRecords.length === 0) {
    return paymentResult;
  }

  const combinedRecords: AccountRestrictionRecord[] = [
    ...explicitActiveRecords,
    ...paymentResult.activeRestrictionRecords,
  ];

  // Deduplicate by restrictionId while preserving order (explicit manual restrictions first)
  const seenIds = new Set<string>();
  const uniqueRecords = combinedRecords.filter((r) => {
    if (seenIds.has(r.restrictionId)) return false;
    seenIds.add(r.restrictionId);
    return true;
  });

  const hasPaymentRestriction = uniqueRecords.some((r) => isPaymentRestrictionRecord(r));
  const hasNonPaymentRestriction = uniqueRecords.some((r) => !isPaymentRestrictionRecord(r));
  const manualRecords = uniqueRecords.filter((r) => r.restrictionType !== "AUTOMATED_PAYMENT_LOCKDOWN");
  const primaryRecord = manualRecords[0] || uniqueRecords[0];

  const primaryEffective = parseDateSafe(primaryRecord.effectiveAt);
  const primaryExpiry = parseDateSafe(primaryRecord.expiresAt);
  const isSuspendedType = primaryRecord.restrictionType === "ADMINISTRATIVE_SUSPENSION";

  return {
    ...paymentResult,
    status: isSuspendedType ? "SUSPENDED" : "LOCKED",
    isLocked: true,
    isManuallyLocked: manualRecords.length > 0,
    manualLockReason: primaryRecord.userFacingMessage || legacyManualLockReason,
    isManuallyUnlocked: false,
    restrictionType: primaryRecord.restrictionType,
    lockReasonCode: primaryRecord.reasonCode,
    lockReasonLabel: getLockReasonLabel(primaryRecord.reasonCode, primaryRecord.customReason),
    userFacingMessage: primaryRecord.userFacingMessage,
    effectiveAtIso: primaryEffective ? primaryEffective.toISOString() : null,
    effectiveAtFormatted: formatLagosDate(primaryEffective),
    expiresAtIso: primaryExpiry ? primaryExpiry.toISOString() : null,
    expiresAtFormatted: formatLagosDate(primaryExpiry),
    hasPaymentRestriction,
    hasNonPaymentRestriction,
    activeRestrictionRecords: uniqueRecords,
  };
}

export interface RenewedPeriodCalculation {
  periodStartAt: Date;
  periodEndAt: Date;
  nextDueAt: Date;
  graceEndsAt: Date;
  durationWeeks: number;
  renewalMode: "EARLY_EXTENSION" | "GRACE_EXTENSION" | "POST_GRACE_FRESH" | "ADMIN_OVERRIDE_DATE";
}

/**
 * Calculates the next subscription period following Part 5.2 rules:
 * - Early renewal (paidAt <= currentPeriodEndAt): extends from existing currentPeriodEndAt.
 * - Grace renewal (currentPeriodEndAt < paidAt <= graceEndsAt): extends from existing currentPeriodEndAt
 *   so the existing subscription timeline is preserved without losing days.
 * - Post-grace renewal (paidAt > graceEndsAt or no prior period): starts from verified paidAt
 *   (unless an administrator explicitly supplies overrideEffectiveStartAt).
 */
export function calculateRenewedPeriod(input: {
  currentPeriodEndAt?: Date | string | number | null;
  graceEndsAt?: Date | string | number | null;
  gracePeriodDays?: number;
  paidAt: Date | string | number;
  durationWeeks: number;
  overrideEffectiveStartAt?: Date | string | number | null;
}): RenewedPeriodCalculation {
  const paidAt = parseDateSafe(input.paidAt) || new Date();
  const durationWeeks = Math.max(1, Math.round(Number(input.durationWeeks || 4)));
  const graceDays =
    Number.isFinite(Number(input.gracePeriodDays)) && Number(input.gracePeriodDays) >= 0
      ? Math.floor(Number(input.gracePeriodDays))
      : GRACE_PERIOD_DAYS;
  const durationMs = durationWeeks * 7 * MS_PER_DAY;

  const overrideStart = parseDateSafe(input.overrideEffectiveStartAt);
  if (overrideStart) {
    const periodEndAt = new Date(overrideStart.getTime() + durationMs);
    return {
      periodStartAt: overrideStart,
      periodEndAt,
      nextDueAt: periodEndAt,
      graceEndsAt: computeLockdownAt(periodEndAt, graceDays),
      durationWeeks,
      renewalMode: "ADMIN_OVERRIDE_DATE",
    };
  }

  const existingEnd = parseDateSafe(input.currentPeriodEndAt);
  if (existingEnd) {
    const existingGraceEnd = parseDateSafe(input.graceEndsAt) || computeLockdownAt(existingEnd, graceDays);

    // 1. Early renewal: paid on or before existing paid-through date
    if (paidAt.getTime() <= existingEnd.getTime()) {
      const periodEndAt = new Date(existingEnd.getTime() + durationMs);
      return {
        periodStartAt: existingEnd,
        periodEndAt,
        nextDueAt: periodEndAt,
        graceEndsAt: computeLockdownAt(periodEndAt, graceDays),
        durationWeeks,
        renewalMode: "EARLY_EXTENSION",
      };
    }

    // 2. Grace-period renewal: paid within the 7-day grace window
    if (paidAt.getTime() <= existingGraceEnd.getTime()) {
      const periodEndAt = new Date(existingEnd.getTime() + durationMs);
      return {
        periodStartAt: existingEnd,
        periodEndAt,
        nextDueAt: periodEndAt,
        graceEndsAt: computeLockdownAt(periodEndAt, graceDays),
        durationWeeks,
        renewalMode: "GRACE_EXTENSION",
      };
    }
  }

  // 3. Post-grace (fully expired/locked) or first payment: start fresh from verified payment date
  const periodEndAt = new Date(paidAt.getTime() + durationMs);
  return {
    periodStartAt: paidAt,
    periodEndAt,
    nextDueAt: periodEndAt,
    graceEndsAt: computeLockdownAt(periodEndAt, graceDays),
    durationWeeks,
    renewalMode: "POST_GRACE_FRESH",
  };
}

const NON_BILLABLE_PROGRAMME_STATUSES = new Set([
  "COMPLETED",
  "CONCLUDED",
  "HISTORICAL",
  "EXPIRED",
  "CANCELLED",
  "CANCELED",
  "REJECTED",
  "REASSIGNED",
  "INACTIVE",
  "ARCHIVED",
  "DELETED",
  "UNLINKED",
  "WITHDRAWN",
  "SUPERSEDED",
]);

/**
 * Determines whether an enrolled programme entry is historical/completed/reassigned
 * and MUST NOT be billed as an active due fee item.
 * Historical payment receipts remain intact in the `payments` ledger.
 */
export function isHistoricalOrNonBillableProgrammeEntry(
  entry: Record<string, any> | null | undefined,
  activeProgramIds?: Set<string> | string[] | null,
  activeProgramNames?: Set<string> | string[] | null,
  now: Date = new Date()
): boolean {
  if (!entry || typeof entry !== "object") return true;

  if (
    entry.completed === true ||
    entry.isCompleted === true ||
    entry.manuallyCompleted === true ||
    entry.archived === true ||
    entry.isArchived === true ||
    entry.isHistorical === true ||
    entry.historical === true ||
    entry.reassigned === true ||
    entry.superseded === true ||
    entry.isCurrent === false ||
    entry.isActive === false ||
    entry.deleted === true ||
    entry.isDeleted === true ||
    Boolean(entry.completedAt) ||
    Boolean(entry.concludedAt) ||
    Boolean(entry.reassignedAt) ||
    Boolean(entry.archivedAt)
  ) {
    return true;
  }

  const statuses = [
    entry.status,
    entry.enrollmentStatus,
    entry.programmeStatus,
    entry.programStatus,
    entry.lifecycleStatus,
    entry.availabilityStatus,
  ]
    .map((v) => String(v || "").trim().toUpperCase())
    .filter(Boolean);

  if (statuses.some((st) => NON_BILLABLE_PROGRAMME_STATUSES.has(st))) {
    return true;
  }

  const activeIdSet =
    activeProgramIds instanceof Set
      ? activeProgramIds
      : new Set((activeProgramIds || []).map((v) => String(v || "").trim()).filter(Boolean));
  const activeNameSet =
    activeProgramNames instanceof Set
      ? activeProgramNames
      : new Set((activeProgramNames || []).map((v) => String(v || "").trim().toLowerCase()).filter(Boolean));

  const entryId = String(entry.id || entry.programId || entry.programmeId || "").trim();
  const entryName = String(entry.name || entry.programName || entry.programTitle || entry.title || "")
    .trim()
    .toLowerCase();

  const matchesCurrentProgramme =
    (Boolean(entryId) && activeIdSet.has(entryId)) ||
    (Boolean(entryName) && activeNameSet.has(entryName));

  // If the learner has an explicit current programme assigned and this entry does NOT match it
  // and has an old session end date in the past without an active future renewal/due date, treat it as historical.
  const endDate = parseDateSafe(entry.sessionEndAt || entry.endDate);
  const renewedDate = parseDateSafe(
    entry.renewedUntil ||
      entry.paidThrough ||
      entry.currentPeriodEndAt ||
      entry.nextDueDate ||
      entry.validUntil ||
      entry.paidUntil
  );
  const hasFutureRenewal = Boolean(renewedDate && renewedDate.getTime() > now.getTime());
  if (endDate && endDate.getTime() < now.getTime() && !matchesCurrentProgramme && !hasFutureRenewal) {
    return true;
  }

  // If the student's current programme is explicitly known and this entry has a different ID/name
  // AND is marked non-primary / legacy / prior, exclude it.
  if (
    (activeIdSet.size > 0 || activeNameSet.size > 0) &&
    !matchesCurrentProgramme &&
    (entry.isLegacy === true || entry.isPrevious === true || entry.previousProgramme === true)
  ) {
    return true;
  }

  return false;
}

/**
 * Checks whether a student, programme enrollment, subscription, or payment record
 * has a confirmed validity period strictly covering `now` (e.g., paidThrough / currentPeriodEndAt > now).
 */
export function isRecordCurrentlyPaidThrough(
  record: Record<string, any> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!record || typeof record !== "object") return false;
  const statusUpper = String(
    record.paymentStatus || record.billingStatus || record.status || ""
  )
    .trim()
    .toUpperCase();
  if (
    record.reversed === true ||
    statusUpper === "REVERSED" ||
    statusUpper === "PARTIALLY_PAID" ||
    statusUpper === "UNPAID" ||
    statusUpper === "OVERDUE" ||
    statusUpper === "LOCKED"
  ) {
    return false;
  }
  const remaining = Number(record.remainingBalance ?? 0);
  if (Number.isFinite(remaining) && remaining > 0.001) {
    return false;
  }

  const validUntil = parseDateSafe(
    record.currentPeriodEndAt ||
      record.paidThrough ||
      record.nextDueAt ||
      record.nextDueDate ||
      record.billing?.paidThrough ||
      record.billing?.nextDueDate
  );
  if (!validUntil) return false;
  return validUntil.getTime() > now.getTime();
}

/**
 * Returns role-aware, reason-aware lockdown copy & next-action metadata.
 * Strictly separates payment-related restrictions (`canPay: true` for responsible payers)
 * from non-payment administrative/review restrictions (`canPay: false` — directs to Support Desk).
 * Never exposes institutional or parental billing/admin details to dependent learners.
 */
export function buildRoleLockdownCopy(params: {
  role: PortalRoleKey;
  studentFundingCategory?: StudentFundingCategory;
  isManuallyLocked?: boolean;
  manualLockReason?: string | null;
  restrictionType?: RestrictionType | null;
  lockReasonCode?: LockReasonCode | null;
  lockReasonLabel?: string | null;
  userFacingMessage?: string | null;
  hasPaymentRestriction?: boolean;
  hasNonPaymentRestriction?: boolean;
}): {
  headline: string;
  bannerText: string;
  message: string;
  restrictedClickMessage: string;
  canPay: boolean;
  payNowPath: string | null;
  nextActionType: PortalNextActionType;
} {
  const configuredMessage = String(params.userFacingMessage || params.manualLockReason || "").trim();
  const isPaymentRelated =
    params.hasPaymentRestriction !== undefined
      ? params.hasPaymentRestriction
      : params.lockReasonCode
      ? isPaymentReasonCode(params.lockReasonCode)
      : !params.isManuallyLocked;

  if (params.role === "school") {
    if (isPaymentRelated) {
      const msg =
        configuredMessage && params.isManuallyLocked
          ? configuredMessage
          : "Your school portal access has been temporarily restricted. Reason: Your institutional subscription payment is overdue. Please open your Billing Center to review the outstanding payment and renew your subscription, or contact Jaystarbliss Studios Support for assistance.";
      return {
        headline: "PORTAL ACCESS RESTRICTED",
        bannerText: "PORTAL ACCESS RESTRICTED — INSTITUTIONAL SUBSCRIPTION OVERDUE",
        message: msg,
        restrictedClickMessage: msg,
        canPay: true,
        payNowPath: "/portal/school/payments",
        nextActionType: "PAY_NOW",
      };
    }

    const msg =
      configuredMessage ||
      "Your school portal access has been temporarily restricted by administration. Please contact Jaystarbliss Studios Support for further information and assistance.";
    return {
      headline: "PORTAL ACCESS RESTRICTED",
      bannerText: `PORTAL ACCESS RESTRICTED — ${(params.lockReasonLabel || "ADMINISTRATIVE RESTRICTION").toUpperCase()}`,
      message: msg,
      restrictedClickMessage: msg,
      canPay: false,
      payNowPath: null,
      nextActionType: "CONTACT_SUPPORT",
    };
  }

  if (params.role === "parent") {
    if (isPaymentRelated) {
      const msg =
        configuredMessage && params.isManuallyLocked
          ? configuredMessage
          : "Payment for your child's current programme is overdue. Please review the outstanding fee in your Billing Center to restore learning access.";
      return {
        headline: "YOUR PARENT PORTAL HAS RESTRICTED ACCESS",
        bannerText: "YOUR PARENT PORTAL HAS RESTRICTED ACCESS — PAYMENT OVERDUE",
        message: msg,
        restrictedClickMessage: msg,
        canPay: true,
        payNowPath: "/portal/parent/payments",
        nextActionType: "PAY_NOW",
      };
    }

    const msg =
      configuredMessage ||
      "Your parent portal access has been temporarily restricted by administration. Please contact Jaystarbliss Studios Support for assistance.";
    return {
      headline: "YOUR PARENT PORTAL HAS RESTRICTED ACCESS",
      bannerText: `YOUR PARENT PORTAL HAS RESTRICTED ACCESS — ${(params.lockReasonLabel || "ADMINISTRATIVE RESTRICTION").toUpperCase()}`,
      message: msg,
      restrictedClickMessage: msg,
      canPay: false,
      payNowPath: null,
      nextActionType: "CONTACT_SUPPORT",
    };
  }

  if (params.role === "student") {
    // School-funded student: NEVER show institutional Pay Now or private billing/admin notes
    if (params.studentFundingCategory === "SCHOOL_FUNDED") {
      const msg =
        "Your school portal access has been temporarily restricted. Please contact your school administrator for further information.";
      return {
        headline: "YOUR SCHOOL PORTAL IS CURRENTLY UNAVAILABLE",
        bannerText: "YOUR SCHOOL PORTAL IS CURRENTLY UNAVAILABLE",
        message: msg,
        restrictedClickMessage: msg,
        canPay: false,
        payNowPath: null,
        nextActionType: "CONTACT_SCHOOL",
      };
    }

    // Parent-funded student: NEVER expose private parental billing or internal notes
    if (params.studentFundingCategory === "PARENT_FUNDED") {
      const msg =
        "Please contact your parent or guardian for more information about your current programme access.";
      return {
        headline: "YOUR LEARNING ACCESS IS TEMPORARILY RESTRICTED",
        bannerText: "YOUR LEARNING ACCESS IS TEMPORARILY RESTRICTED",
        message: msg,
        restrictedClickMessage: msg,
        canPay: false,
        payNowPath: null,
        nextActionType: "CONTACT_PARENT",
      };
    }

    // Individually enrolled student
    if (isPaymentRelated) {
      const msg =
        configuredMessage && params.isManuallyLocked
          ? configuredMessage
          : "Your programme subscription is overdue. Please visit your Billing Center to complete your renewal.";
      return {
        headline: "YOUR LEARNING PORTAL IS CURRENTLY RESTRICTED",
        bannerText: "YOUR LEARNING PORTAL IS CURRENTLY RESTRICTED — SUBSCRIPTION OVERDUE",
        message: msg,
        restrictedClickMessage: msg,
        canPay: true,
        payNowPath: "/portal/student/payments",
        nextActionType: "PAY_NOW",
      };
    }

    const msg =
      configuredMessage ||
      "Your learning portal access has been temporarily restricted by administration. Please contact Jaystarbliss Studios Support for assistance.";
    return {
      headline: "YOUR LEARNING PORTAL IS CURRENTLY RESTRICTED",
      bannerText: `YOUR LEARNING PORTAL IS CURRENTLY RESTRICTED — ${(params.lockReasonLabel || "ADMINISTRATIVE RESTRICTION").toUpperCase()}`,
      message: msg,
      restrictedClickMessage: msg,
      canPay: false,
      payNowPath: null,
      nextActionType: "CONTACT_SUPPORT",
    };
  }

  return {
    headline: "",
    bannerText: "",
    message: "",
    restrictedClickMessage: "",
    canPay: false,
    payNowPath: null,
    nextActionType: "NONE",
  };
}

export interface LearnerProgrammeCapabilitySource {
  programmeId: string;
  programmeName?: string;
  isActive: boolean;
  isExpired?: boolean;
  isExpiredOneOff?: boolean;
  lifecyclePolicy?: "ONE_OFF" | "RENEWABLE";
  hasResources?: boolean;
  hasAssessments?: boolean;
  hasLiveClasses?: boolean;
  hasCodingLab?: boolean;
  hasEdclub?: boolean;
}

export function resolveProgrammeCapabilityFlags(input: {
  programmeId?: string | null;
  programmeName?: string | null;
  programDoc?: Record<string, any> | null;
  enrollmentDoc?: Record<string, any> | null;
}): {
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  hasCodingLab: boolean;
  hasEdclub: boolean;
} {
  const prog = input.programDoc || {};
  const enr = input.enrollmentDoc || {};
  const title = String(
    prog.title || prog.name || input.programmeName || enr.programTitle || enr.programName || ""
  ).trim();
  const rootKey = String(prog.primaryRootKey || enr.primaryRootKey || "").trim().toLowerCase();
  const categoryId = String(prog.categoryId || enr.categoryId || "").trim().toUpperCase();

  const hasResources =
    typeof prog.hasResources === "boolean"
      ? prog.hasResources
      : typeof enr.hasResources === "boolean"
      ? enr.hasResources
      : true;
  const hasAssessments =
    typeof prog.hasAssessments === "boolean"
      ? prog.hasAssessments
      : typeof enr.hasAssessments === "boolean"
      ? enr.hasAssessments
      : true;
  const hasLiveClasses =
    typeof prog.hasLiveClasses === "boolean"
      ? prog.hasLiveClasses
      : typeof enr.hasLiveClasses === "boolean"
      ? enr.hasLiveClasses
      : true;
  const studentEdclubGrant =
    enr.featureAccess?.edClub === true ||
    enr.featureAccess?.edclub === true ||
    enr.edClubEnabled === true ||
    enr.edclubEnabled === true ||
    enr.edClub === true ||
    enr.hasEdclub === true ||
    enr.hasEdClub === true;
  const hasEdclub = Boolean(
    prog.hasEdclub === true ||
      prog.hasEdClub === true ||
      studentEdclubGrant ||
      (prog.hasEdclub === undefined &&
        prog.hasEdClub === undefined &&
        (enr.hasEdclub ??
          enr.hasEdClub ??
          enr.edClub ??
          /\b(digital\s*literacy|typing|keyboard|ed\s*club|edclub)\b/i.test(title)))
  );

  let hasCodingLab: boolean;
  if (typeof prog.hasCodingLab === "boolean") {
    hasCodingLab = prog.hasCodingLab;
  } else if (typeof enr.hasCodingLab === "boolean") {
    hasCodingLab = enr.hasCodingLab;
  } else {
    const isExplicitDigitalLiteracyOnly =
      /\b(digital\s*literacy|typing|keyboard|ed\s*club|edclub)\b/i.test(title) &&
      !/\b(coding|programming|smart\s*techie|python|javascript|web\s*dev|game\s*dev|robotics)\b/i.test(title);
    if (isExplicitDigitalLiteracyOnly) {
      hasCodingLab = false;
    } else {
      hasCodingLab =
        rootKey === "technology" ||
        categoryId === "DIGITAL_AND_TECHNOLOGY" ||
        /\b(tech|coding|programming|smart\s*techie|python|javascript|web\s*dev|game\s*dev|robotics)\b/i.test(
          `${title} ${prog.seriesName || ""} ${prog.programPack || ""}`
        );
    }
  }

  return {
    hasResources,
    hasAssessments,
    hasLiveClasses,
    hasCodingLab,
    hasEdclub,
  };
}

export function resolveLearnerProgrammeCapabilityEntry(input: {
  programmeId: string;
  programmeName?: string;
  programDoc?: Record<string, any> | null;
  enrollmentDoc?: Record<string, any> | null;
  subscription?: Partial<BillingSubscriptionRecord> | null;
  evaluated?: Partial<EvaluatedSubscriptionResult> | null;
  now?: Date;
}): LearnerProgrammeCapabilitySource {
  const now = input.now || new Date();
  const prog = input.programDoc || {};
  const enr = input.enrollmentDoc || {};
  const sub = input.subscription || {};
  const ev = input.evaluated || {};
  const nowKey = getLagosDateKey(now);

  const caps = resolveProgrammeCapabilityFlags({
    programmeId: input.programmeId,
    programmeName: input.programmeName,
    programDoc: prog,
    enrollmentDoc: enr,
  });

  const rawLifecycle = String(
    enr.lifecyclePolicy ||
      prog.lifecyclePolicy ||
      prog.pricingConfig?.lifecyclePolicy ||
      (sub as any).lifecyclePolicy ||
      ""
  )
    .trim()
    .toUpperCase();
  const lifecyclePolicy: "ONE_OFF" | "RENEWABLE" =
    rawLifecycle === "ONE_OFF" ? "ONE_OFF" : "RENEWABLE";

  const enrStatus = String(enr.enrollmentStatus || enr.status || "").trim().toUpperCase();
  const subStatus = String(ev.status || sub.status || "").trim().toUpperCase();
  const remainingBalance = Math.max(
    0,
    Number(enr.remainingBalance ?? sub.remainingBalance ?? ev.amountDue ?? 0) || 0
  );

  // Check active complimentary window (Africa/Lagos)
  const compOffer = (enr.complimentaryOffer || prog.complimentaryOffer || (sub as any).complimentaryOffer) as
    | Record<string, any>
    | null
    | undefined;
  let isActiveComplimentary = false;
  if (compOffer && compOffer.enabled && !compOffer.revokedAt) {
    const startKey = getLagosDateKey(compOffer.startDate);
    const endKey = getLagosDateKey(compOffer.endDate);
    if (startKey && endKey && nowKey >= startKey && nowKey <= endKey) {
      isActiveComplimentary = true;
    }
  }

  const isFree =
    String(enr.paymentRequirement || prog.pricingConfig?.paymentRequirement || "").toUpperCase() === "FREE" ||
    prog.enrollmentControls?.paymentRequired === false ||
    enr.paymentRequired === false ||
    Boolean(sub.isComplimentary) ||
    Boolean(ev.isExempt);

  const periodEndDate = parseDateSafe(
    sub.currentPeriodEndAt ||
      enr.currentPeriodEndAt ||
      enr.paidThrough ||
      sub.nextDueAt ||
      enr.nextDueDate ||
      enr.endDate
  );
  const periodEndKey = periodEndDate ? getLagosDateKey(periodEndDate) : "";
  const isPeriodEnded = Boolean(periodEndKey && nowKey > periodEndKey);
  const isExplicitlyCompleted =
    enrStatus === "COMPLETED" ||
    subStatus === "COMPLETED" ||
    Boolean(enr.completedAt) ||
    Boolean((sub as any).completedAt);

  const isExpiredOneOff =
    lifecyclePolicy === "ONE_OFF" &&
    (isExplicitlyCompleted || isPeriodEnded) &&
    (remainingBalance <= 0 || isFree || isActiveComplimentary);

  const isLockedOrCancelled =
    Boolean(ev.isLocked) ||
    subStatus === "LOCKED" ||
    subStatus === "SUSPENDED" ||
    subStatus === "CANCELLED" ||
    enrStatus === "EXPIRED" ||
    enrStatus === "CANCELLED";

  const isExpiredRenewable =
    lifecyclePolicy === "RENEWABLE" &&
    !isFree &&
    !isActiveComplimentary &&
    !ev.inGracePeriod &&
    !ev.hasActiveOverride &&
    isPeriodEnded &&
    remainingBalance > 0;

  const isExpired = isExpiredOneOff || isLockedOrCancelled || isExpiredRenewable;
  const isPendingOrUnapproved =
    enrStatus === "PENDING_APPROVAL" ||
    enrStatus === "UNDER_REVIEW" ||
    enrStatus === "REJECTED" ||
    enrStatus === "AWAITING_PAYMENT";
  const isActive = !isExpired && !isPendingOrUnapproved;

  return {
    programmeId: input.programmeId,
    programmeName: input.programmeName || String(prog.title || enr.programTitle || "Programme"),
    isActive,
    isExpired,
    isExpiredOneOff,
    lifecyclePolicy,
    ...caps,
  };
}

/**
 * Resolves the union of capabilities across all currently active programmes for a learner.
 * Also detects when a learner has ONLY expired or completed programmes (`basicHistoricalOnlyMode: true`),
 * allowing basic dashboard, completed history, certificates, billing, and profile access while
 * restricting active programme-dependent tools.
 */
export function resolveLearnerCapabilityUnion(
  programmes: LearnerProgrammeCapabilitySource[]
): EffectivePortalCapabilities {
  const active = programmes.filter((p) => p.isActive);
  const expired = programmes.filter((p) => !p.isActive && Boolean(p.isExpired));

  const hasActiveProgrammes = active.length > 0;
  const hasOnlyExpiredProgrammes = !hasActiveProgrammes && expired.length > 0;

  if (!hasActiveProgrammes && expired.length === 0) {
    // Default permissive fallback when no programme capability records were enumerated
    return {
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasCodingLab: false,
      hasEdclub: false,
      activeProgrammeIds: [],
      expiredProgrammeIds: [],
      hasActiveProgrammes: false,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
    };
  }

  return {
    hasResources: active.some((p) => p.hasResources !== false),
    hasAssessments: active.some((p) => p.hasAssessments !== false),
    hasLiveClasses: active.some((p) => p.hasLiveClasses !== false),
    hasCodingLab: active.some((p) => Boolean(p.hasCodingLab)),
    hasEdclub: active.some((p) => Boolean(p.hasEdclub)),
    activeProgrammeIds: active.map((p) => p.programmeId).filter(Boolean),
    expiredProgrammeIds: expired.map((p) => p.programmeId).filter(Boolean),
    hasActiveProgrammes,
    hasOnlyExpiredProgrammes,
    basicHistoricalOnlyMode: hasOnlyExpiredProgrammes,
  };
}

/**
 * Extracts all assigned/enrolled programme IDs and titles stored on a student or user document.
 */
export function extractStudentAssignedProgramRefs(
  studentDoc?: Record<string, any> | null,
  userRecord?: Record<string, any> | null
): { programIds: string[]; programTitles: string[] } {
  const idSet = new Set<string>();
  const titleSet = new Set<string>();

  const addId = (val: unknown) => {
    const s = String(val ?? "").trim();
    if (s) idSet.add(s);
  };
  const addTitle = (val: unknown) => {
    const s = String(val ?? "").trim();
    if (!s || /^pending programme/i.test(s) || /^none$/i.test(s)) return;
    titleSet.add(s);
  };
  const addFromArray = (arr: unknown, treatStringsAsTitles = false) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (!trimmed || /^pending programme/i.test(trimmed) || /^none$/i.test(trimmed)) continue;
        if (treatStringsAsTitles && trimmed.includes(" ")) {
          addTitle(trimmed);
        } else {
          addId(trimmed);
        }
      } else if (item && typeof item === "object") {
        const obj = item as Record<string, any>;
        addId(obj.programId || obj.id || obj.programmeId || obj.catalogProgramId);
        addTitle(obj.title || obj.name || obj.programTitle || obj.programmeName);
      }
    }
  };

  for (const rec of [studentDoc, userRecord]) {
    if (!rec || typeof rec !== "object") continue;
    addId(rec.programId);
    addId(rec.assignedProgramId);
    addId(rec.approvedProgramId);
    addId(rec.programmeId);
    addFromArray(rec.programIds);
    addFromArray(rec.selectedProgramIds);
    addFromArray(rec.assignedProgramIds);
    addFromArray(rec.assignedTrackIds);
    addFromArray(rec.enrolledProgramIds);
    addFromArray(rec.enrolledProgramsMetadata);
    addFromArray(rec.enrolledPrograms, true);
    addFromArray(rec.programs, true);
    addFromArray(rec.plans, true);
    addFromArray(rec.subjects, true);

    addTitle(rec.program);
    addTitle(rec.programTitle);
    addTitle(rec.programName);
    addTitle(rec.approvedProgramTitle);
    addTitle(rec.programmeName);
    addTitle(rec.plan);

    const rawTrack = String(rec.track || "").trim();
    if (rawTrack) {
      rawTrack
        .split(/[,;]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach(addTitle);
    }
  }

  return {
    programIds: Array.from(idSet),
    programTitles: Array.from(titleSet),
  };
}

export function evaluateCodingLabLaunchEligibility(
  entitlement: PortalEntitlementResult | null | undefined,
  options?: {
    isRestrictedOnboarding?: boolean;
    isTutorOrAdmin?: boolean;
  }
): CodingLabLaunchEligibilityResult {
  if (options?.isTutorOrAdmin) {
    return {
      allowed: true,
      status: "allowed",
      reasonCode: "STAFF_OR_ADMIN",
      message: "Coding Lab access enabled for tutor/administrator role.",
    };
  }

  if (!entitlement) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: "ENTITLEMENT_UNAVAILABLE",
      message: "Unable to verify Coding Lab access for this account right now.",
    };
  }

  const codingLabDecision = entitlement.effectiveCapabilities?.codingLabAccess;
  if (
    codingLabDecision?.source === "STUDENT_REVOKE_OVERRIDE" ||
    codingLabDecision?.source === "ACCOUNT_BLOCKED"
  ) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: codingLabDecision.source,
      message:
        codingLabDecision.reason ||
        "Coding Lab access is currently restricted for your account.",
    };
  }

  if (entitlement.hasNonPaymentRestriction || entitlement.isManuallyLocked) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: "PORTAL_LOCKED",
      message:
        entitlement.message ||
        "Portal access is currently locked due to an active account restriction.",
    };
  }

  if (hasActiveCodingLabOverrideGrant(entitlement)) {
    return {
      allowed: true,
      status: "allowed",
      reasonCode: codingLabDecision?.source || "STUDENT_GRANT_OVERRIDE",
      message:
        codingLabDecision?.reason ||
        "Coding Lab access unlocked via active administrative grant.",
    };
  }

  if (options?.isRestrictedOnboarding) {
    return {
      allowed: true,
      status: "allowed",
      reasonCode: "RESTRICTED_ONBOARDING",
      message: "Coding Lab trial access active during student onboarding.",
    };
  }

  if (entitlement.isLocked) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: "PORTAL_LOCKED",
      message:
        entitlement.message ||
        "Portal access is currently locked due to an active billing or account restriction.",
    };
  }

  if (entitlement.basicHistoricalOnlyMode) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: "HISTORICAL_ONLY",
      message:
        codingLabDecision?.reason ||
        "Coding Lab is paused because your previous programme has ended. Your completed learning history and certificates remain accessible.",
    };
  }

  const caps = entitlement.effectiveCapabilities;
  if (caps && !caps.hasCodingLab) {
    return {
      allowed: false,
      status: "denied",
      reasonCode: codingLabDecision?.source || "NO_CODING_LAB_PROGRAMME",
      message:
        codingLabDecision?.reason ||
        "Coding Lab is not enabled in your currently active programme(s). Enrol in a STEM/Coding programme or ask an administrator for access.",
    };
  }

  return {
    allowed: true,
    status: "allowed",
    reasonCode: codingLabDecision?.source || "PROGRAMME_ENTITLED",
    message: codingLabDecision?.reason || "Coding Lab access enabled by active programme.",
  };
}

export const DEFAULT_EDCLUB_PORTAL_URL = "https://jaystarbliss-studios.edclub.com";

export function normalizeEdClubPortalUrl(rawUrl: unknown, fallback = DEFAULT_EDCLUB_PORTAL_URL): string {
  const cleaned = String(rawUrl ?? "").trim();
  if (!cleaned) return fallback;
  if (/^(javascript|data|vbscript):/i.test(cleaned)) {
    return fallback;
  }
  const withScheme =
    /^https?:\/\//i.test(cleaned)
      ? cleaned
      : !cleaned.includes(":") && cleaned.includes(".")
      ? `https://${cleaned}`
      : cleaned;
  if (!/^https?:\/\//i.test(withScheme)) {
    return fallback;
  }
  if (withScheme === "https://www.edclub.com" || withScheme === "http://www.edclub.com") {
    return DEFAULT_EDCLUB_PORTAL_URL;
  }
  return withScheme;
}

export function evaluateEdClubAccess(input: {
  entitlement?: PortalEntitlementResult | null;
  studentDoc?: Record<string, any> | null;
  userDoc?: Record<string, any> | null;
  edclubSettings?: Record<string, any> | null;
  programConfig?: Record<string, any> | null;
  isRestrictedOnboarding?: boolean;
  isTutorOrAdmin?: boolean;
}): EdClubAccessDecision {
  const settings = input.edclubSettings || null;
  const prog = input.programConfig || null;
  const rawConfiguredUrl =
    prog?.edclubUrl || prog?.edClubUrl || settings?.portalUrl || prog?.portalUrl;
  const hasExplicitEmptyUrl =
    settings !== null &&
    settings !== undefined &&
    Object.prototype.hasOwnProperty.call(settings, "portalUrl") &&
    !String(settings.portalUrl ?? "").trim() &&
    !prog?.edclubUrl &&
    !prog?.edClubUrl;

  const portalUrl = hasExplicitEmptyUrl
    ? ""
    : rawConfiguredUrl
    ? normalizeEdClubPortalUrl(rawConfiguredUrl, "")
    : DEFAULT_EDCLUB_PORTAL_URL;
  const bannerUrl = String(
    prog?.edclubBannerUrl || prog?.edClubBannerUrl || settings?.bannerUrl || ""
  ).trim();
  const title = String(settings?.title || "Typing Masters Academy").trim();
  const subtitle = String(
    settings?.subtitle || "In collaboration with Edclub • Keyboarding & Speed Typing Club"
  ).trim();

  if (input.isTutorOrAdmin) {
    return {
      allowed: true,
      programmeEntitled: true,
      integrationConfigured: Boolean(portalUrl),
      status: portalUrl ? "ACTIVE" : "MISSING_LAUNCH_CONFIG",
      reasonCode: "STAFF_OR_ADMIN",
      message: "Ed Club workspace available for faculty preview.",
      portalUrl: portalUrl || DEFAULT_EDCLUB_PORTAL_URL,
      bannerUrl,
      title,
      subtitle,
    };
  }

  const ent = input.entitlement;
  if (ent?.hasNonPaymentRestriction || ent?.isManuallyLocked || ent?.isLocked) {
    return {
      allowed: false,
      programmeEntitled: false,
      integrationConfigured: false,
      status: "ACCOUNT_LOCKED",
      reasonCode: "PORTAL_LOCKED",
      message:
        ent.message ||
        "Ed Club access is currently paused due to an active portal restriction.",
      portalUrl: "",
      bannerUrl,
      title,
      subtitle,
    };
  }

  if (ent?.basicHistoricalOnlyMode || ent?.effectiveCapabilities?.basicHistoricalOnlyMode) {
    return {
      allowed: false,
      programmeEntitled: false,
      integrationConfigured: false,
      status: "HISTORICAL_ONLY",
      reasonCode: "HISTORICAL_ONLY",
      message:
        "Ed Club typing access is paused because your previous programme has ended. Renew or enrol in an active Digital Literacy or Ed Club programme to continue.",
      portalUrl: "",
      bannerUrl,
      title,
      subtitle,
    };
  }

  const caps = ent?.effectiveCapabilities;
  const hasEvaluatedProgrammeCaps = Boolean(
    caps && (caps.hasActiveProgrammes || caps.hasOnlyExpiredProgrammes)
  );
  const studentDoc = input.studentDoc || {};
  const userDoc = input.userDoc || {};
  const studentFlagGrant = Boolean(
    studentDoc.featureAccess?.edClub === true ||
      studentDoc.featureAccess?.edclub === true ||
      studentDoc.edClubEnabled === true ||
      studentDoc.edclubEnabled === true ||
      studentDoc.hasEdclub === true ||
      studentDoc.hasEdClub === true ||
      userDoc.featureAccess?.edClub === true ||
      userDoc.featureAccess?.edclub === true ||
      userDoc.edClubEnabled === true ||
      userDoc.edclubEnabled === true ||
      userDoc.hasEdclub === true ||
      userDoc.hasEdClub === true
  );

  const programmeEntitled = hasEvaluatedProgrammeCaps
    ? Boolean(caps?.hasEdclub)
    : studentFlagGrant || Boolean(prog?.hasEdclub === true || prog?.hasEdClub === true);

  if (!programmeEntitled) {
    return {
      allowed: false,
      programmeEntitled: false,
      integrationConfigured: false,
      status: "NOT_INCLUDED_IN_PROGRAMME",
      reasonCode: "NO_EDCLUB_PROGRAMME",
      message:
        "Ed Club Typing & Keyboarding is not included in your currently active programme(s). Contact your school administrator or enrol in a Digital Literacy programme to unlock it.",
      portalUrl: "",
      bannerUrl,
      title,
      subtitle,
    };
  }

  const configuredEnabled = settings ? settings.enabled ?? settings.isEnabled : undefined;
  if (configuredEnabled === false) {
    return {
      allowed: false,
      programmeEntitled: true,
      integrationConfigured: false,
      status: "INTEGRATION_DISABLED",
      reasonCode: "EDCLUB_INTEGRATION_DISABLED",
      message:
        "Your programme includes Ed Club, but your school or academy Ed Club integration is currently paused by an administrator.",
      portalUrl: "",
      bannerUrl,
      title,
      subtitle,
    };
  }

  if (!portalUrl) {
    return {
      allowed: false,
      programmeEntitled: true,
      integrationConfigured: false,
      status: "MISSING_LAUNCH_CONFIG",
      reasonCode: "EDCLUB_URL_MISSING",
      message:
        "Your programme includes Ed Club, but the Ed Club launch link has not been configured yet. Please contact your school administrator.",
      portalUrl: "",
      bannerUrl,
      title,
      subtitle,
    };
  }

  return {
    allowed: true,
    programmeEntitled: true,
    integrationConfigured: true,
    status: "ACTIVE",
    reasonCode: "PROGRAMME_ENTITLED",
    message: "Ed Club Typing & Keyboarding workspace is active.",
    portalUrl,
    bannerUrl,
    title,
    subtitle,
  };
}

/**
 * Returns true only when Coding Lab is unlocked by an active unexpired Super Admin override
 * (`STUDENT_GRANT_OVERRIDE` or `SCHOOL_OPEN_OVERRIDE`) with no blocking account/revoke restriction.
 */
export function hasActiveCodingLabOverrideGrant(
  entitlement: Pick<
    Partial<PortalEntitlementResult>,
    "hasNonPaymentRestriction" | "isManuallyLocked" | "effectiveCapabilities"
  > | null | undefined
): boolean {
  if (!entitlement) return false;
  if (entitlement.hasNonPaymentRestriction || entitlement.isManuallyLocked) {
    return false;
  }
  const decision = entitlement.effectiveCapabilities?.codingLabAccess;
  if (!decision || decision.allowed !== true) return false;
  if (decision.source === "ACCOUNT_BLOCKED" || decision.source === "STUDENT_REVOKE_OVERRIDE") {
    return false;
  }
  return decision.source === "STUDENT_GRANT_OVERRIDE" || decision.source === "SCHOOL_OPEN_OVERRIDE";
}

/**
 * Determines whether a specific route is allowed by the learner's effective programme capabilities
 * and expired-only mode (`basicHistoricalOnlyMode`).
 */
export function isPortalRouteAllowedByCapabilities(
  pathname: string,
  entitlement: Pick<
    PortalEntitlementResult,
    "role" | "basicHistoricalOnlyMode" | "effectiveCapabilities"
  > &
    Partial<Pick<PortalEntitlementResult, "hasNonPaymentRestriction" | "isManuallyLocked">>
): boolean {
  if (entitlement.role === "admin" || entitlement.role === "staff") {
    return true;
  }

  const clean = pathname.replace(/\/+$/, "").toLowerCase();
  const caps = entitlement.effectiveCapabilities;
  const codingLabDecision = caps?.codingLabAccess;
  const isCodingLabRoute = clean.startsWith("/coding-lab") || clean.includes("/coding-lab");

  if (isCodingLabRoute) {
    if (
      codingLabDecision?.source === "STUDENT_REVOKE_OVERRIDE" ||
      codingLabDecision?.source === "ACCOUNT_BLOCKED" ||
      entitlement.hasNonPaymentRestriction ||
      entitlement.isManuallyLocked
    ) {
      return false;
    }
    if (hasActiveCodingLabOverrideGrant(entitlement)) {
      return true;
    }
  }

  const isBasicHistoricalOnly = Boolean(
    entitlement.basicHistoricalOnlyMode || caps?.basicHistoricalOnlyMode
  );

  // In basic/historical-only mode (all enrolled programmes expired/completed), preserve basic & historical areas
  if (isBasicHistoricalOnly) {
    if (entitlement.role === "student") {
      return (
        clean === "/portal/student" ||
        clean === "/portal/student/courses" ||
        clean === "/portal/student/payments" ||
        clean === "/portal/student/billing" ||
        clean === "/portal/student/achievements" ||
        clean === "/portal/student/agreements" ||
        clean === "/portal/student/support" ||
        clean === "/portal/student/settings"
      );
    }
    if (entitlement.role === "parent") {
      return (
        clean === "/portal/parent" ||
        clean === "/portal/parent/courses" ||
        clean === "/portal/parent/learning-tracks" ||
        clean === "/portal/parent/payments" ||
        clean === "/portal/parent/achievements" ||
        clean === "/portal/parent/agreements" ||
        clean === "/portal/parent/support" ||
        clean === "/portal/parent/settings"
      );
    }
    if (entitlement.role === "school") {
      return (
        clean === "/portal/school" ||
        clean === "/portal/school/payments" ||
        clean === "/portal/school/agreements" ||
        clean === "/portal/school/support" ||
        clean === "/portal/school/settings" ||
        clean === "/portal/school/partnership"
      );
    }
  }

  if (!caps || (!caps.hasActiveProgrammes && !caps.hasOnlyExpiredProgrammes)) {
    return true;
  }

  if (isCodingLabRoute) {
    return caps.hasCodingLab;
  }
  if (clean.includes("/edge-club")) {
    return caps.hasEdclub;
  }
  if (
    clean.includes("/live-classrooms") ||
    clean.includes("/live-classes") ||
    clean.includes("/class-schedules") ||
    clean.includes("/schedules") ||
    clean.includes("/calendar")
  ) {
    return caps.hasLiveClasses;
  }
  if (
    clean.includes("/assessments") ||
    clean.includes("/exams") ||
    clean.includes("/assignments") ||
    clean.includes("/examinations")
  ) {
    return caps.hasAssessments;
  }
  if (clean.includes("/resources")) {
    return caps.hasResources;
  }

  return true;
}

/**
 * Determines which portal routes remain accessible during lockdown for each role.
 * Everything not explicitly permitted is locked at both nav and direct URL levels.
 */
export function isPortalRouteAllowedDuringLockdown(pathname: string, entitlement: PortalEntitlementResult): boolean {
  if (!entitlement.isLocked) {
    return isPortalRouteAllowedByCapabilities(pathname, entitlement);
  }
  if (entitlement.role === "admin" || entitlement.role === "staff") return true;

  const clean = pathname.replace(/\/+$/, "").toLowerCase();

  // Super Admin Coding Lab overrides unlock /coding-lab without mutating billing/lockdown status
  if (
    entitlement.role === "student" &&
    (clean.startsWith("/coding-lab") || clean.includes("/coding-lab")) &&
    hasActiveCodingLabOverrideGrant(entitlement)
  ) {
    return true;
  }

  // If the student is only in basicHistoricalOnlyMode (expired one-off programme, no active unpaid lock),
  // preserve completed learning history, achievements/certificates, billing center, dashboard, support, settings.
  if (entitlement.basicHistoricalOnlyMode && !entitlement.hasPaymentRestriction && !entitlement.hasNonPaymentRestriction) {
    return isPortalRouteAllowedByCapabilities(pathname, entitlement);
  }

  if (entitlement.role === "school") {
    return (
      clean === "/portal/school" ||
      clean === "/portal/school/payments" ||
      clean === "/portal/school/support" ||
      clean === "/portal/school/settings" ||
      clean === "/portal/school/partnership"
    );
  }

  if (entitlement.role === "parent") {
    return (
      clean === "/portal/parent" ||
      clean === "/portal/parent/payments" ||
      clean === "/portal/parent/support" ||
      clean === "/portal/parent/settings"
    );
  }

  if (entitlement.role === "student") {
    if (entitlement.studentFundingCategory === "INDIVIDUAL_SELF_FUNDED") {
      return (
        clean === "/portal/student" ||
        clean === "/portal/student/payments" ||
        clean === "/portal/student/support" ||
        clean === "/portal/student/settings"
      );
    }
    // School-funded or parent-funded students: no Pay Now for school/parent fees
    return (
      clean === "/portal/student" ||
      clean === "/portal/student/support" ||
      clean === "/portal/student/settings"
    );
  }

  return false;
}

/**
 * Deterministic reminder document ID so duplicate reminders are impossible
 * for the same subscription, billing cycle due date, and reminder stage.
 */
export function buildReminderDocumentId(params: {
  subscriptionId: string;
  dueDateIso: string;
  reminderType: "PRE_DUE_7D" | "DUE_TODAY" | "LOCKDOWN_ACTIVATED";
}): string {
  const safeSubId = String(params.subscriptionId || "sub").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  const dueKey = getLagosDateKey(params.dueDateIso);
  return `${safeSubId}__${dueKey}__${params.reminderType}`;
}

/**
 * Determines which reminder stage (if any) applies for a subscription on the given reference date
 * using Africa/Lagos calendar date boundaries.
 */
export function resolveScheduledReminderStage(input: {
  subscription: Partial<BillingSubscriptionRecord>;
  now?: Date;
}): "PRE_DUE_7D" | "DUE_TODAY" | "LOCKDOWN_ACTIVATED" | null {
  const now = input.now || new Date();
  const evalResult = evaluateSubscriptionState({ subscription: input.subscription, now });

  if (evalResult.isExempt || evalResult.status === "CANCELLED" || evalResult.billingConfigIncomplete) {
    return null;
  }
  if (!evalResult.dueDateIso || evalResult.amountDue <= 0) {
    return null;
  }

  // If currently locked (past 7-day grace), trigger LOCKDOWN_ACTIVATED (idempotent per cycle)
  if (evalResult.status === "LOCKED" && evalResult.isLocked) {
    return "LOCKDOWN_ACTIVATED";
  }

  const daysUntilDue = evalResult.daysUntilDue;
  if (daysUntilDue === null) return null;

  // Due today (or missed exact day 0 execution while still in day 0..1)
  if (daysUntilDue === 0) {
    return "DUE_TODAY";
  }

  // Seven days before due date (also catch 6..7 in case a scheduled run slipped by a few hours, idempotency prevents duplicates)
  if (daysUntilDue === PRE_DUE_REMINDER_DAYS) {
    return "PRE_DUE_7D";
  }

  return null;
}
