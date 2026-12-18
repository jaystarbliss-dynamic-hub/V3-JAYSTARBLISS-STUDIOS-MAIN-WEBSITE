/**
 * Pure Manual Payment Recording Engine (Part 6)
 *
 * Computes full/partial balances, distinct MANUAL_ADMIN / ADMIN_VERIFIED payment records,
 * and subscription renewal transitions using calculateRenewedPeriod (never mimicking Paystack).
 */

import {
  calculateRenewedPeriod,
  computeLockdownAt,
  parseDateSafe,
  resolvePlanDurationWeeks,
  type BillingResponsibility,
  type SubscriptionAccountType,
  type SubscriptionState,
} from "./subscription-core.ts";

export type ManualPaymentTargetType =
  | "SCHOOL"
  | "PARENT"
  | "INDIVIDUAL_STUDENT"
  | "PROGRAMME_ENROLLMENT";

export type ManualPaymentMethod =
  | "bank_transfer"
  | "cash"
  | "pos"
  | "cheque"
  | "other";

export const ALLOWED_MANUAL_PAYMENT_METHODS: readonly ManualPaymentMethod[] = [
  "bank_transfer",
  "cash",
  "pos",
  "cheque",
  "other",
];

export interface ManualPaymentInput {
  targetType: ManualPaymentTargetType;
  targetId: string;
  accountName: string;
  recipientEmail?: string | null;
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  programmeEnrollmentId?: string | null;
  programmeId?: string | null;
  programmeName?: string | null;
  planId?: string | null;
  planName?: string | null;
  feeItemId?: string | null;
  billingCycleId?: string | null;
  subscriptionId: string;
  billingResponsibility: BillingResponsibility;
  accountType: SubscriptionAccountType;
  amount: number;
  contractAmount: number;
  priorAmountPaid: number;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  currency?: string;
  paymentMethod: string;
  paymentDate: Date | string;
  reference: string;
  notes?: string;
  proofUrl?: string | null;
  cycle?: string;
  durationWeeks?: number;
  existingPeriodEndAt?: Date | string | null;
  existingGraceEndsAt?: Date | string | null;
  overrideEffectiveStartAt?: Date | string | null;
  verifiedByUid: string;
  verifiedByName: string;
  verifiedByEmail?: string | null;
  rejectOverpayment?: boolean;
}

export interface ManualPaymentComputationResult {
  paymentRecord: Record<string, any>;
  subscriptionPatch: {
    status: SubscriptionState;
    amount: number;
    amountPaid: number;
    remainingBalance: number;
    durationWeeks: number;
    currentPeriodStartAt: string | null;
    currentPeriodEndAt: string | null;
    nextDueAt: string | null;
    graceEndsAt: string | null;
    lastSuccessfulPaymentAt: string;
    lastPaymentReference: string;
  };
  accessUnlocked: boolean;
  isPartial: boolean;
  remainingBalance: number;
  cumulativePaid: number;
  duplicateFingerprint: string;
}

export function normalizeManualPaymentMethod(raw: unknown): ManualPaymentMethod {
  const norm = String(raw || "bank_transfer").trim().toLowerCase().replace(/\s+/g, "_");
  if (ALLOWED_MANUAL_PAYMENT_METHODS.includes(norm as ManualPaymentMethod)) {
    return norm as ManualPaymentMethod;
  }
  return "other";
}

export function buildManualDuplicateFingerprint(params: {
  subscriptionId: string;
  amount: number;
  paymentDate: Date | string;
  reference: string;
}): string {
  const dateObj = parseDateSafe(params.paymentDate) || new Date();
  const dayKey = dateObj.toISOString().slice(0, 10);
  const normRef = String(params.reference || "").trim().toLowerCase();
  return `${params.subscriptionId}|${Math.round(Number(params.amount || 0) * 100)}|${dayKey}|${normRef}`;
}

export interface ManualPaymentValidityPreview {
  effectiveStartIso: string;
  validThroughIso: string;
  nextDueAtIso: string;
  graceEndsAtIso: string;
  durationWeeks: number;
  durationDays: number;
}

export function computeManualPaymentValidityPreview(
  effectiveStartDate: Date | string,
  durationWeeks: number,
  gracePeriodDays = 7
): ManualPaymentValidityPreview {
  const safeWeeks = Math.max(1, Math.round(Number(durationWeeks || 4)));
  const start = parseDateSafe(effectiveStartDate) || new Date();
  const calc = calculateRenewedPeriod({
    paidAt: start,
    durationWeeks: safeWeeks,
    gracePeriodDays,
    overrideEffectiveStartAt: start,
  });
  return {
    effectiveStartIso: calc.periodStartAt.toISOString(),
    validThroughIso: calc.periodEndAt.toISOString(),
    nextDueAtIso: calc.nextDueAt.toISOString(),
    graceEndsAtIso: calc.graceEndsAt.toISOString(),
    durationWeeks: safeWeeks,
    durationDays: safeWeeks * 7,
  };
}

export function computeManualPaymentRecordAndTransition(
  input: ManualPaymentInput
): ManualPaymentComputationResult {
  const payAmount = Number(Number(input.amount || 0).toFixed(2));
  if (!Number.isFinite(payAmount) || payAmount <= 0) {
    throw new Error("INVALID_MANUAL_PAYMENT_AMOUNT");
  }
  const reference = String(input.reference || "").trim();
  if (!reference) {
    throw new Error("MANUAL_PAYMENT_REFERENCE_REQUIRED");
  }
  const paidAt = parseDateSafe(input.paymentDate) || new Date();
  const verifiedAt = new Date();
  const method = normalizeManualPaymentMethod(input.paymentMethod);

  const rawContract = Number(Number(input.contractAmount || 0).toFixed(2));
  const priorPaid = Math.max(0, Number(Number(input.priorAmountPaid || 0).toFixed(2)));
  if (input.rejectOverpayment && rawContract > 0) {
    const allowedRemaining = Number(Math.max(0, rawContract - priorPaid).toFixed(2));
    if (allowedRemaining <= 0 || payAmount > allowedRemaining + 0.001) {
      throw new Error("MANUAL_PAYMENT_EXCEEDS_BALANCE");
    }
  }
  const contractAmount = Math.max(payAmount, rawContract);
  const cumulativePaid = Number((priorPaid + payAmount).toFixed(2));
  const remainingBalance = Number(Math.max(0, contractAmount - cumulativePaid).toFixed(2));
  const isPartial = remainingBalance > 0;

  const depositSatisfied = Boolean(
    input.allowDepositAccess &&
      Number(input.depositAmount || 0) > 0 &&
      cumulativePaid >= Number(input.depositAmount || 0)
  );
  const accessUnlocked = !isPartial || depositSatisfied;

  const durationWeeks = resolvePlanDurationWeeks({
    durationWeeks: input.durationWeeks,
    cycle: input.cycle,
    fallbackWeeks: 4,
  });

  // Only advance the subscription period when full obligation is settled (or deposit-access unlocks a fresh cycle)
  const renewed = accessUnlocked
    ? calculateRenewedPeriod({
        currentPeriodEndAt: input.existingPeriodEndAt || null,
        graceEndsAt: input.existingGraceEndsAt || null,
        paidAt,
        durationWeeks,
        overrideEffectiveStartAt: input.overrideEffectiveStartAt || null,
      })
    : null;

  const existingDue = parseDateSafe(input.existingPeriodEndAt);
  const nextDueAtIso = renewed
    ? renewed.nextDueAt.toISOString()
    : existingDue
    ? existingDue.toISOString()
    : null;
  const periodStartIso = renewed ? renewed.periodStartAt.toISOString() : null;
  const periodEndIso = renewed
    ? renewed.periodEndAt.toISOString()
    : existingDue
    ? existingDue.toISOString()
    : null;
  const graceEndsIso = renewed
    ? renewed.graceEndsAt.toISOString()
    : existingDue
    ? computeLockdownAt(existingDue).toISOString()
    : null;

  const subscriptionStatus: SubscriptionState = isPartial
    ? depositSatisfied
      ? "ACTIVE"
      : "PARTIALLY_PAID"
    : "ACTIVE";

  const paymentStatus = isPartial ? "PARTIALLY_PAID" : "PAID";
  const duplicateFingerprint = buildManualDuplicateFingerprint({
    subscriptionId: input.subscriptionId,
    amount: payAmount,
    paymentDate: paidAt,
    reference,
  });

  const billingCycleId =
    String(input.billingCycleId || "").trim() ||
    `${input.subscriptionId}_${(nextDueAtIso || paidAt.toISOString()).slice(0, 10)}`;

  // Distinct manual payment record — NEVER sets checkoutProvider: "paystack" or providerTransactionId
  const paymentRecord: Record<string, any> = {
    id: reference,
    reference,
    paymentSource: "MANUAL_ADMIN",
    verificationStatus: "ADMIN_VERIFIED",
    verifiedBy: input.verifiedByUid,
    verifiedByName: input.verifiedByName,
    verifiedByEmail: input.verifiedByEmail || null,
    verifiedAt: verifiedAt.toISOString(),
    recordedOffline: true,
    checkoutProvider: "manual_admin",
    subscriptionId: input.subscriptionId,
    feeItemId: input.feeItemId || null,
    billingCycleId,
    targetType: input.targetType,
    accountType: input.accountType,
    billingResponsibility: input.billingResponsibility,
    userId: input.parentId || input.studentId || input.targetId,
    schoolId: input.targetType === "SCHOOL" ? input.schoolId || input.targetId : null,
    parentId: input.targetType === "PARENT" ? input.parentId || input.targetId : null,
    studentId: input.studentId || null,
    studentName: input.studentName || input.accountName,
    programmeEnrollmentId: input.programmeEnrollmentId || null,
    programId: input.programmeId || null,
    programTitle: input.programmeName || input.planName || null,
    planId: input.planId || `manual_${input.targetType.toLowerCase()}`,
    plan: `${input.planName || input.programmeName || "Subscription Renewal"}${isPartial ? " (Partial)" : ""}`,
    email: input.recipientEmail || "",
    currency: input.currency || "NGN",
    baseAmount: payAmount,
    amount: payAmount,
    customerTotal: payAmount,
    amountInNaira: true,
    transactionFee: 0,
    fullContractAmount: contractAmount,
    cumulativeAmountPaid: cumulativePaid,
    remainingBalance,
    status: paymentStatus,
    paymentStatus,
    paymentMethod: method,
    durationWeeks,
    renewalMode: renewed?.renewalMode || null,
    paidAt: paidAt.toISOString(),
    paidThrough: periodEndIso,
    nextDueDate: nextDueAtIso,
    notes: String(input.notes || "").trim(),
    proofUrl: input.proofUrl ? String(input.proofUrl).trim() : null,
    duplicateFingerprint,
    createdAt: verifiedAt.toISOString(),
  };

  return {
    paymentRecord,
    subscriptionPatch: {
      status: subscriptionStatus,
      amount: contractAmount,
      amountPaid: isPartial ? cumulativePaid : contractAmount,
      remainingBalance,
      durationWeeks,
      currentPeriodStartAt: periodStartIso,
      currentPeriodEndAt: periodEndIso,
      nextDueAt: nextDueAtIso,
      graceEndsAt: graceEndsIso,
      lastSuccessfulPaymentAt: paidAt.toISOString(),
      lastPaymentReference: reference,
    },
    accessUnlocked,
    isPartial,
    remainingBalance,
    cumulativePaid,
    duplicateFingerprint,
  };
}

export interface ProgrammeEnrollmentManualEligibility {
  eligible: boolean;
  code?:
    | "SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING"
    | "COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT";
  message?: string;
  billingResponsibility: "STUDENT_SELF_FUNDED" | "PARENT" | "SCHOOL";
  isComplimentaryOrFree: boolean;
}

export function validateProgrammeEnrollmentManualPaymentEligibility(
  enrollment: Record<string, any> | null | undefined
): ProgrammeEnrollmentManualEligibility {
  const e = enrollment || {};
  const rawResp = String(
    e.billingResponsibility || e.fundingResponsibility || "STUDENT_SELF_FUNDED"
  )
    .trim()
    .toUpperCase();

  const isSchoolFunded =
    rawResp === "SCHOOL_FUNDED" || rawResp === "SCHOOL";
  if (isSchoolFunded) {
    return {
      eligible: false,
      code: "SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING",
      message:
        "This programme is school-funded. Record payments at the partner school level rather than as a personal student payment.",
      billingResponsibility: "SCHOOL",
      isComplimentaryOrFree: false,
    };
  }

  const enrollmentStatus = String(e.enrollmentStatus || "").trim().toUpperCase();
  const feeSource = String(e.feeSource || "").trim().toUpperCase();
  const approvedFee = Number(e.approvedFee ?? 0);
  const isComplimentaryOrFree =
    e.paymentRequired === false ||
    e.isComplimentary === true ||
    enrollmentStatus === "EXEMPT" ||
    feeSource === "COMPLIMENTARY" ||
    feeSource === "FREE" ||
    (!Number.isFinite(approvedFee) || approvedFee <= 0);

  const normalizedResp: "STUDENT_SELF_FUNDED" | "PARENT" =
    rawResp === "PARENT_FUNDED" || rawResp === "PARENT"
      ? "PARENT"
      : "STUDENT_SELF_FUNDED";

  if (isComplimentaryOrFree) {
    return {
      eligible: false,
      code: "COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT",
      message:
        "Complimentary or zero-fee programmes cannot be marked as paid via manual payment recording.",
      billingResponsibility: normalizedResp,
      isComplimentaryOrFree: true,
    };
  }

  return {
    eligible: true,
    billingResponsibility: normalizedResp,
    isComplimentaryOrFree: false,
  };
}

export function isReversibleManualPaymentRecord(
  payment: Record<string, any> | null | undefined
): { reversible: boolean; code?: string; reason?: string } {
  if (!payment || typeof payment !== "object") {
    return { reversible: false, code: "PAYMENT_NOT_FOUND", reason: "Payment record not found." };
  }

  const paymentSource = String(payment.paymentSource || "").trim().toUpperCase();
  const checkoutProvider = String(payment.checkoutProvider || "").trim().toLowerCase();
  const hasProviderTx = Boolean(String(payment.providerTransactionId || payment.paystackReference || "").trim());

  const isPaystack =
    paymentSource === "PAYSTACK" ||
    checkoutProvider === "paystack" ||
    hasProviderTx;
  const isManualAdmin =
    !isPaystack &&
    (paymentSource === "MANUAL_ADMIN" ||
      checkoutProvider === "manual_admin" ||
      payment.recordedOffline === true);

  if (!isManualAdmin) {
    return {
      reversible: false,
      code: "CANNOT_REVERSE_PAYSTACK_PAYMENT",
      reason:
        "Paystack or online gateway payments cannot be reversed using the manual-payment reversal tool. Use the official Paystack refund workflow.",
    };
  }

  const statusUpper = String(payment.status || payment.paymentStatus || "").trim().toUpperCase();
  const reversalStatus = String(payment.reversalStatus || "").trim().toUpperCase();
  if (
    payment.reversed === true ||
    statusUpper === "REVERSED" ||
    reversalStatus === "REVERSED"
  ) {
    return {
      reversible: false,
      code: "PAYMENT_ALREADY_REVERSED",
      reason: "This manual payment has already been reversed and cannot be reversed twice.",
    };
  }

  return { reversible: true };
}

export interface ManualPaymentReversalInput {
  paymentRecord: Record<string, any>;
  contractAmount: number;
  priorAmountPaid: number;
  paymentHistory?: Array<Record<string, any>>;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  reason: string;
  reversedByUid: string;
  reversedByName: string;
  reversedByEmail?: string | null;
  reversalAuditId?: string;
  now?: Date;
}

export interface ManualPaymentReversalResult {
  paymentReference: string;
  reversedAmount: number;
  paymentPatch: {
    reversed: true;
    reversalStatus: "REVERSED";
    status: "REVERSED";
    paymentStatus: "REVERSED";
    reversedAt: string;
    reversedByUid: string;
    reversedByName: string;
    reversedByEmail: string | null;
    reversalReason: string;
    reversalAuditId: string | null;
    updatedAt: string;
  };
  updatedPaymentHistory: Array<Record<string, any>>;
  nextAmountPaid: number;
  nextRemainingBalance: number;
  nextPaymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID";
  nextEnrollmentStatus: "APPROVED_AWAITING_PAYMENT" | "PARTIALLY_PAID" | "ACTIVE";
  nextSubscriptionStatus: SubscriptionState;
  lastActivePaymentReference: string | null;
  lastActivePaidAt: string | null;
}

export function computeManualPaymentReversalAndTransition(
  input: ManualPaymentReversalInput
): ManualPaymentReversalResult {
  const cleanReason = String(input.reason || "").trim();
  if (!cleanReason) {
    throw new Error("REVERSAL_REASON_REQUIRED");
  }

  const eligibility = isReversibleManualPaymentRecord(input.paymentRecord);
  if (!eligibility.reversible) {
    throw new Error(eligibility.code || "CANNOT_REVERSE_PAYSTACK_PAYMENT");
  }

  const now = input.now || new Date();
  const nowIso = now.toISOString();
  const paymentRef = String(
    input.paymentRecord.reference || input.paymentRecord.id || ""
  ).trim();
  const reversedAmount = Number(
    Number(
      input.paymentRecord.baseAmount ??
        input.paymentRecord.amount ??
        input.paymentRecord.customerTotal ??
        0
    ).toFixed(2)
  );
  if (!Number.isFinite(reversedAmount) || reversedAmount <= 0) {
    throw new Error("INVALID_MANUAL_PAYMENT_AMOUNT");
  }

  const contractAmount = Math.max(0, Number(Number(input.contractAmount || 0).toFixed(2)));
  const priorPaid = Math.max(0, Number(Number(input.priorAmountPaid || 0).toFixed(2)));
  const rawHistory = Array.isArray(input.paymentHistory) ? input.paymentHistory : [];

  let matchedInHistory = false;
  const updatedPaymentHistory = rawHistory.map((item) => {
    if (!item || typeof item !== "object") return item;
    const itemRef = String(item.reference || "").trim();
    if (itemRef && itemRef === paymentRef) {
      matchedInHistory = true;
      return {
        ...item,
        reversed: true,
        reversalStatus: "REVERSED",
        status: "REVERSED",
        reversedAt: nowIso,
        reversedByUid: input.reversedByUid,
        reversedByName: input.reversedByName,
        reversalReason: cleanReason,
      };
    }
    return item;
  });

  // Preserve original history and recalculate paid amount accurately
  let nextAmountPaid: number;
  if (matchedInHistory) {
    const activeSum = updatedPaymentHistory.reduce((sum, item) => {
      if (!item || typeof item !== "object") return sum;
      const isRev =
        item.reversed === true ||
        String(item.status || "").trim().toUpperCase() === "REVERSED" ||
        String(item.reversalStatus || "").trim().toUpperCase() === "REVERSED";
      if (isRev) return sum;
      const val = Number(item.baseAmount ?? item.amount ?? 0);
      return Number.isFinite(val) && val > 0 ? sum + val : sum;
    }, 0);
    nextAmountPaid = Number(Math.max(0, activeSum).toFixed(2));
  } else {
    nextAmountPaid = Number(Math.max(0, priorPaid - reversedAmount).toFixed(2));
  }

  const nextRemainingBalance = Number(
    Math.max(0, contractAmount - nextAmountPaid).toFixed(2)
  );

  let nextPaymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID";
  if (contractAmount > 0 && nextRemainingBalance <= 0 && nextAmountPaid >= contractAmount) {
    nextPaymentStatus = "PAID";
  } else if (nextAmountPaid > 0) {
    nextPaymentStatus = "PARTIALLY_PAID";
  } else {
    nextPaymentStatus = "UNPAID";
  }

  const depositSatisfied = Boolean(
    input.allowDepositAccess &&
      Number(input.depositAmount || 0) > 0 &&
      nextAmountPaid >= Number(input.depositAmount || 0)
  );

  let nextEnrollmentStatus: "APPROVED_AWAITING_PAYMENT" | "PARTIALLY_PAID" | "ACTIVE";
  if (nextPaymentStatus === "PAID" || depositSatisfied) {
    nextEnrollmentStatus = "ACTIVE";
  } else if (nextPaymentStatus === "PARTIALLY_PAID") {
    nextEnrollmentStatus = "PARTIALLY_PAID";
  } else {
    nextEnrollmentStatus = "APPROVED_AWAITING_PAYMENT";
  }

  const nextSubscriptionStatus: SubscriptionState =
    nextEnrollmentStatus === "ACTIVE"
      ? "ACTIVE"
      : nextPaymentStatus === "PARTIALLY_PAID"
      ? "PARTIALLY_PAID"
      : "LOCKED";

  const activeHistoryEntries = updatedPaymentHistory.filter((item) => {
    if (!item || typeof item !== "object") return false;
    return (
      item.reversed !== true &&
      String(item.status || "").trim().toUpperCase() !== "REVERSED" &&
      String(item.reversalStatus || "").trim().toUpperCase() !== "REVERSED"
    );
  });
  const latestActive =
    activeHistoryEntries.length > 0
      ? activeHistoryEntries[activeHistoryEntries.length - 1]
      : null;

  return {
    paymentReference: paymentRef,
    reversedAmount,
    paymentPatch: {
      reversed: true,
      reversalStatus: "REVERSED",
      status: "REVERSED",
      paymentStatus: "REVERSED",
      reversedAt: nowIso,
      reversedByUid: input.reversedByUid,
      reversedByName: input.reversedByName,
      reversedByEmail: input.reversedByEmail || null,
      reversalReason: cleanReason,
      reversalAuditId: input.reversalAuditId || null,
      updatedAt: nowIso,
    },
    updatedPaymentHistory,
    nextAmountPaid,
    nextRemainingBalance,
    nextPaymentStatus,
    nextEnrollmentStatus,
    nextSubscriptionStatus,
    lastActivePaymentReference: latestActive
      ? String(latestActive.reference || "").trim() || null
      : null,
    lastActivePaidAt: latestActive
      ? String(latestActive.paidAt || "").trim() || null
      : null,
  };
}

