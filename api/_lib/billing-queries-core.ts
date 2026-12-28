/**
 * Core domain logic & validation for Parent Payment Queries (`billingPaymentQueries`).
 * Pure TypeScript — zero DOM or Firebase Admin runtime side effects so it can be
 * thoroughly unit-tested and shared cleanly between backend functions and UI metadata.
 */

export type PaymentQueryReasonCode =
  | "INCORRECT_FEE_AMOUNT"
  | "WRONG_PROGRAMME_BILLED"
  | "SHOULD_BE_SCHOOL_FUNDED"
  | "PAYMENT_NOT_REFLECTED"
  | "DUPLICATE_CHARGE"
  | "INCORRECT_REMAINING_BALANCE"
  | "OTHER";

export type PaymentQueryStatus =
  | "OPEN"
  | "IN_REVIEW"
  | "AWAITING_PARENT"
  | "RESOLVED"
  | "REJECTED";

export const PAYMENT_QUERY_REASONS: Array<{ code: PaymentQueryReasonCode; label: string }> = [
  { code: "INCORRECT_FEE_AMOUNT", label: "The fee amount appears incorrect" },
  { code: "WRONG_PROGRAMME_BILLED", label: "The wrong programme has been billed" },
  { code: "SHOULD_BE_SCHOOL_FUNDED", label: "The programme should be school-funded" },
  { code: "PAYMENT_NOT_REFLECTED", label: "A payment has not been reflected" },
  { code: "DUPLICATE_CHARGE", label: "I believe this is a duplicate charge" },
  { code: "INCORRECT_REMAINING_BALANCE", label: "The displayed remaining balance is incorrect" },
  { code: "OTHER", label: "Other billing concern" },
];

export const VALID_PAYMENT_QUERY_STATUSES = new Set<PaymentQueryStatus>([
  "OPEN",
  "IN_REVIEW",
  "AWAITING_PARENT",
  "RESOLVED",
  "REJECTED",
]);

export const REASON_LABEL_MAP = new Map<string, string>(
  PAYMENT_QUERY_REASONS.map((r) => [r.code, r.label])
);

export interface PaymentQueryActivityEntry {
  timestamp: string;
  actorRole: "PARENT" | "ADMIN" | "SYSTEM";
  actorUid: string;
  actorName: string;
  action: string;
  status: PaymentQueryStatus;
  note?: string | null;
}

export interface ParentPaymentQueryInput {
  childId: string;
  programId?: string | null;
  programmeEnrollmentId?: string | null;
  programName?: string | null;
  billingSource?: string | null;
  reason: string;
  description: string;
  expectedAmount?: number | string | null;
  evidenceUrl?: string | null;
  relatedPaymentReference?: string | null;
}

export function isValidEvidenceUrl(raw?: string | null): boolean {
  if (!raw || !String(raw).trim()) return true;
  try {
    const u = new URL(String(raw).trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function validateParentPaymentQueryInput(input: ParentPaymentQueryInput): {
  valid: boolean;
  error?: string;
  normalizedReason?: PaymentQueryReasonCode;
  reasonLabel?: string;
  expectedAmount?: number | null;
  description?: string;
  evidenceUrl?: string | null;
} {
  if (!input || typeof input !== "object") {
    return { valid: false, error: "Invalid payment query request." };
  }

  const childId = String(input.childId || "").trim();
  if (!childId) {
    return { valid: false, error: "A verified linked child must be selected for this query." };
  }

  // School-funded charges cannot be queried as parent debts
  const normalizedBillingSource = String(input.billingSource || "").trim().toUpperCase();
  if (normalizedBillingSource === "SCHOOL_FUNDED") {
    return {
      valid: false,
      error: "School-sponsored programmes are billed to the partner school and cannot be queried as a parent debt.",
    };
  }

  const reasonCode = String(input.reason || "").trim().toUpperCase() as PaymentQueryReasonCode;
  if (!REASON_LABEL_MAP.has(reasonCode)) {
    return { valid: false, error: "Please select a valid reason for your payment query." };
  }

  const description = String(input.description || "").trim();
  if (description.length < 10) {
    return {
      valid: false,
      error: "Please provide a brief explanation (at least 10 characters) so our billing team can review accurately.",
    };
  }
  if (description.length > 2000) {
    return { valid: false, error: "Explanation cannot exceed 2,000 characters." };
  }

  let parsedExpected: number | null = null;
  if (input.expectedAmount !== undefined && input.expectedAmount !== null && String(input.expectedAmount).trim() !== "") {
    const n = Number(String(input.expectedAmount).replace(/,/g, "").trim());
    if (!Number.isFinite(n) || n < 0) {
      return { valid: false, error: "Expected amount must be a valid non-negative number." };
    }
    parsedExpected = Math.round(n);
  }

  const evidenceUrl = input.evidenceUrl ? String(input.evidenceUrl).trim() : null;
  if (evidenceUrl && !isValidEvidenceUrl(evidenceUrl)) {
    return { valid: false, error: "Supporting evidence link must be a valid http:// or https:// URL." };
  }

  return {
    valid: true,
    normalizedReason: reasonCode,
    reasonLabel: REASON_LABEL_MAP.get(reasonCode) || "Billing concern",
    expectedAmount: parsedExpected,
    description,
    evidenceUrl,
  };
}

/**
 * Checks whether an active (non-closed) query already exists for the same parent, child,
 * programme/enrolment, and reason to safely prevent accidental duplicate submissions.
 */
export function findDuplicateActivePaymentQuery(
  existingQueries: Array<Record<string, any>>,
  candidate: {
    parentUid: string;
    childId: string;
    programmeEnrollmentId?: string | null;
    programId?: string | null;
    reason: string;
  }
): Record<string, any> | null {
  const targetReason = String(candidate.reason || "").trim().toUpperCase();
  const targetEnrId = String(candidate.programmeEnrollmentId || "").trim();
  const targetProgId = String(candidate.programId || "").trim();

  for (const q of existingQueries || []) {
    if (!q || typeof q !== "object") continue;
    const st = String(q.status || "").toUpperCase();
    if (st === "RESOLVED" || st === "REJECTED") continue;
    if (String(q.parentUid || "") !== candidate.parentUid) continue;
    if (String(q.childId || "") !== candidate.childId) continue;
    if (String(q.reason || "").toUpperCase() !== targetReason) continue;

    const qEnrId = String(q.programmeEnrollmentId || "").trim();
    const qProgId = String(q.programId || "").trim();
    const sameProgramme =
      (targetEnrId && qEnrId && targetEnrId === qEnrId) ||
      (targetProgId && qProgId && targetProgId === qProgId);
    if (sameProgramme) return q;
  }
  return null;
}

/**
 * Validates an admin status update on a payment query.
 * Queries NEVER automatically mutate invoices, fees, payments, or subscriptions.
 */
export function validateAdminQueryUpdate(params: {
  nextStatus: string;
  adminResponse?: string | null;
  resolutionOutcome?: string | null;
}): {
  valid: boolean;
  error?: string;
  normalizedStatus?: PaymentQueryStatus;
  adminResponse?: string | null;
  resolutionOutcome?: string | null;
} {
  const nextStatus = String(params.nextStatus || "").trim().toUpperCase() as PaymentQueryStatus;
  if (!VALID_PAYMENT_QUERY_STATUSES.has(nextStatus)) {
    return { valid: false, error: "Invalid payment query status." };
  }

  const adminResponse = params.adminResponse ? String(params.adminResponse).trim().slice(0, 2000) : null;
  const resolutionOutcome = params.resolutionOutcome
    ? String(params.resolutionOutcome).trim().slice(0, 1000)
    : null;

  if (nextStatus === "AWAITING_PARENT" && (!adminResponse || adminResponse.length < 5)) {
    return {
      valid: false,
      error: "Please explain what additional information is needed from the parent.",
    };
  }

  if (nextStatus === "REJECTED" && (!adminResponse || adminResponse.length < 5)) {
    return {
      valid: false,
      error: "Please provide a clear explanation when rejecting a payment query.",
    };
  }

  if (nextStatus === "RESOLVED" && (!adminResponse || adminResponse.length < 5)) {
    return {
      valid: false,
      error: "Please include a brief response or resolution summary for the parent.",
    };
  }

  return {
    valid: true,
    normalizedStatus: nextStatus,
    adminResponse,
    resolutionOutcome,
  };
}

export function generatePaymentQueryRef(docId: string): string {
  const clean = String(docId || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "QUERY";
  return `PQ-${clean}`;
}
