/**
 * Controlled Test Financial Data Reset — Pure Safety, Cutover & Inventory Engine
 *
 * Implements Part F safeguards:
 * - Server-only execution via Firebase Admin SDK
 * - Fail-closed Firebase project & cutover flag guard (`EXPECTED_FIREBASE_PROJECT_ID`, `ALLOW_PRODUCTION_FINANCIAL_RESET=true`, single-execution cutover lock)
 * - Explicit allowlist of financial transaction collections vs strictly preserved operational/academic collections
 * - Selective embedded billing field cleanup preserving contract configuration (`baseAmount`, `cycle`, `planId`, `planName`, `allowedModes`, `notes`)
 * - Never activates unpaid subscriptions/enrolments after clearing test payments (`LOCKED` / `APPROVED_AWAITING_PAYMENT` / `UNPAID`)
 * - Deterministic preview signature tying Stage A dry run to Stage B execution
 */

export const RESET_CONFIRMATION_PHRASE = "CLEAR TEST FINANCIAL DATA IN PRODUCTION";

export const PREVIEW_SIGNATURE_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes

export const TARGET_FINANCIAL_COLLECTIONS = [
  "payments",
  "invoices",
  "walletWithdrawals",
  "withdrawals",
  "tutorSettlements",
  "treasuryLogs",
  "subscriptionReminders",
  "paystackPaymentAttempts",
  "paystackWebhookEvents",
  "paystackPlans",
  "financialResetBackups",
] as const;

export const DERIVED_BALANCE_COLLECTIONS = ["staffWallets"] as const;

export const EMBEDDED_FIELD_RESET_COLLECTIONS = [
  "schools",
  "users",
  "parents",
  "individualStudents",
  "students",
  "programme_enrollments",
  "enrollment_requests",
  "enrollmentRequests",
  "billingSubscriptions",
] as const;

export const PAYMENT_NOTIFICATION_TYPES = new Set([
  "PAYMENT_CONFIRMED",
  "PAYMENT_RECEIVED_ADMIN",
  "STUDENT_PAYMENT",
  "PROGRAMME_PAYMENT_CONFIRMED",
  "WALLET_CREDIT",
  "WALLET_WITHDRAWAL",
  "WALLET_WITHDRAWAL_PAID",
  "WALLET_WITHDRAWAL_FAILED",
  "SUBSCRIPTION_RENEWED",
  "SUBSCRIPTION_PAYMENT_FAILED",
  "PAYMENT_REVERSED",
  "PAYMENT_REFUNDED",
  "TUTOR_ALLOCATION",
]);

/**
 * Collections & documents that MUST NEVER be deleted during a test financial reset.
 */
export const PRESERVED_COLLECTIONS = [
  "payment_config",
  "users",
  "students",
  "individualStudents",
  "schools",
  "parents",
  "programs",
  "programme_enrollments",
  "enrollment_requests",
  "classSchedules",
  "jdiExams",
  "schoolExams",
  "jdiExamAttempts",
  "assignments",
  "academic_assessments",
  "attendance",
  "milestones",
  "resources",
  "tutors",
  "staff",
  "adminAuditLogs",
  "financialResetAuditLogs",
] as const;

export const PRESERVED_CONFIG_DOCS = ["payment_config/settings"] as const;

export interface ResetEnvironmentGuardInput {
  activeProjectId: string;
  expectedProjectId?: string;
  expectedTestProjectId?: string;
  allowResetFlag?: string;
  allowProductionResetFlag?: string;
  paystackKeyEnvironment?: string;
  alreadyExecuted?: boolean;
  allowRepeatResetFlag?: string;
  firebaseEnv?: string;
  nodeEnv?: string;
}

export interface ResetEnvironmentGuardResult {
  allowed: boolean;
  activeProjectId: string;
  expectedProjectId: string;
  expectedTestProjectId: string;
  paystackKeyEnvironment: string;
  alreadyExecuted: boolean;
  environmentLabel: string;
  reasons: string[];
}

/**
 * Fail-closed project & cutover guard.
 * Destructive execution is ONLY permitted when:
 * 1. `activeProjectId` is known and non-empty
 * 2. `expectedProjectId` is explicitly configured via `EXPECTED_FIREBASE_PROJECT_ID` (or `EXPECTED_TEST_FIREBASE_PROJECT_ID`)
 * 3. `activeProjectId === expectedProjectId`
 * 4. `ALLOW_PRODUCTION_FINANCIAL_RESET === "true"` (or `ALLOW_TEST_FINANCIAL_RESET === "true"`)
 * 5. The single-execution cutover lock (`alreadyExecuted`) has not already been triggered (unless `allowRepeatResetFlag === "true"`)
 */
export function validateResetEnvironmentGuard(
  input: ResetEnvironmentGuardInput
): ResetEnvironmentGuardResult {
  const activeProjectId = String(input.activeProjectId || "").trim();
  const expectedProjectId = String(
    input.expectedProjectId || input.expectedTestProjectId || ""
  ).trim();
  const allowProdFlag = String(input.allowProductionResetFlag || "")
    .trim()
    .toLowerCase();
  const allowTestFlag = String(input.allowResetFlag || "")
    .trim()
    .toLowerCase();
  const allowFlag = allowProdFlag === "true" || allowTestFlag === "true" ? "true" : "false";
  const alreadyExecuted = Boolean(input.alreadyExecuted);
  const allowRepeat =
    String(input.allowRepeatResetFlag || "").trim().toLowerCase() === "true";
  const firebaseEnv = String(input.firebaseEnv || "").trim().toLowerCase();
  const nodeEnv = String(input.nodeEnv || "").trim().toLowerCase();
  const paystackKeyEnvironment = String(
    input.paystackKeyEnvironment || "unconfigured"
  ).trim();
  const reasons: string[] = [];

  if (!activeProjectId) {
    reasons.push("Active Firebase project ID could not be verified.");
  }
  if (!expectedProjectId) {
    reasons.push(
      "EXPECTED_FIREBASE_PROJECT_ID (or EXPECTED_TEST_FIREBASE_PROJECT_ID) environment variable is not configured (fail-closed)."
    );
  }
  if (activeProjectId && expectedProjectId && activeProjectId !== expectedProjectId) {
    reasons.push(
      `Project ID mismatch: active project "${activeProjectId}" does not match configured EXPECTED_FIREBASE_PROJECT_ID "${expectedProjectId}".`
    );
  }
  if (["production", "prod", "live"].includes(firebaseEnv) && allowProdFlag !== "true") {
    reasons.push(
      `Environment "${firebaseEnv}" is flagged as production; ALLOW_PRODUCTION_FINANCIAL_RESET=true must be explicitly set to authorize a production cutover reset.`
    );
  }
  if (allowFlag !== "true") {
    reasons.push(
      'ALLOW_PRODUCTION_FINANCIAL_RESET (or ALLOW_TEST_FINANCIAL_RESET) must be explicitly set to "true" in server environment variables.'
    );
  }
  if (alreadyExecuted && !allowRepeat) {
    reasons.push(
      "Controlled Financial Data Reset has already been executed on this project and is locked against repeat execution."
    );
  }

  return {
    allowed: reasons.length === 0,
    activeProjectId: activeProjectId || "unknown",
    expectedProjectId: expectedProjectId || "(not configured)",
    expectedTestProjectId: expectedProjectId || "(not configured)",
    paystackKeyEnvironment,
    alreadyExecuted,
    environmentLabel: firebaseEnv || nodeEnv || "production-cutover",
    reasons,
  };
}

export interface CollectionInventorySummary {
  collection: string;
  action: "DELETE_DOCUMENTS" | "RESET_DERIVED_BALANCES" | "RESET_EMBEDDED_PAYMENT_FIELDS";
  documentCount: number;
  statusBreakdown: Record<string, number>;
  aggregateAmountNaira: number;
  notes?: string;
}

export interface FinancialResetInventory {
  activeProjectId: string;
  paystackKeyEnvironment?: string;
  environmentLabel: string;
  guard: ResetEnvironmentGuardResult;
  collections: CollectionInventorySummary[];
  totalFinancialDocumentsToDelete: number;
  totalDerivedWalletDocsToZero: number;
  totalEmbeddedRecordsToClean: number;
  totalAggregateAmountNaira: number;
  preservedCollections: readonly string[];
  preservedConfigDocs: readonly string[];
  previewSignature: string;
  generatedAt: string;
}

/**
 * Computes a deterministic signature for a dry-run inventory so Stage B verifies
 * that counts/project have not unexpectedly drifted before executing.
 */
export function computePreviewSignature(params: {
  activeProjectId: string;
  collections: Array<{ collection: string; documentCount: number; aggregateAmountNaira: number }>;
}): string {
  const canonical = [
    params.activeProjectId,
    ...params.collections
      .slice()
      .sort((a, b) => a.collection.localeCompare(b.collection))
      .map((c) => `${c.collection}:${c.documentCount}:${Math.round(c.aggregateAmountNaira)}`),
  ].join("|");

  // Deterministic FNV-1a 64-bit-like hex digest
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `RST-${h1.toString(16).padStart(8, "0")}-${h2.toString(16).padStart(8, "0")}`.toUpperCase();
}

/**
 * Extracts a safe Naira amount from a financial document for dry-run reporting.
 */
export function extractFinancialDocAmount(doc: Record<string, any>): number {
  const candidates = [
    doc.customerTotal,
    doc.amount,
    doc.baseAmount,
    doc.expectedAmountNaira,
    doc.availableBalance,
    doc.lifetimeEarned,
    doc.requestedAmount,
    doc.netAmount,
  ];
  for (const val of candidates) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return Number(num.toFixed(2));
  }
  return 0;
}

/**
 * Summarizes an array of documents in a single financial collection.
 */
export function summarizeCollectionDocs(params: {
  collection: string;
  action: CollectionInventorySummary["action"];
  docs: Array<Record<string, any>>;
  notes?: string;
}): CollectionInventorySummary {
  const statusBreakdown: Record<string, number> = {};
  let aggregateAmountNaira = 0;

  for (const d of params.docs) {
    const statusKey = String(d.status || d.paymentStatus || d.verificationStatus || "UNSPECIFIED")
      .trim()
      .toUpperCase();
    statusBreakdown[statusKey] = (statusBreakdown[statusKey] || 0) + 1;
    aggregateAmountNaira += extractFinancialDocAmount(d);
  }

  return {
    collection: params.collection,
    action: params.action,
    documentCount: params.docs.length,
    statusBreakdown,
    aggregateAmountNaira: Number(aggregateAmountNaira.toFixed(2)),
    notes: params.notes,
  };
}

/**
 * Strips test payment history fields from an embedded `billing` object (e.g., on `schools`, `users`, or `parents`)
 * while STRICTLY preserving configured contract pricing, cycles, plans, modes, and notes.
 *
 * CRITICAL (Part F8): Do NOT set non-exempt payment-required accounts to `ACTIVE` after clearing test payments!
 * Non-exempt accounts return to `LOCKED` (awaiting real payment) with `amountPaid: 0` and `remainingBalance: baseAmount`.
 */
export function stripTestPaymentFieldsFromBillingObject(
  billing: Record<string, any> | null | undefined
): Record<string, any> | null {
  if (!billing || typeof billing !== "object") return null;
  const baseAmount = Number(billing.baseAmount || 0);
  const isExempt = Boolean(billing.exempt === true);

  return {
    // Preserved contract & pricing configuration
    ...(billing.planId !== undefined ? { planId: billing.planId } : {}),
    ...(billing.planName !== undefined ? { planName: billing.planName } : {}),
    ...(billing.baseAmount !== undefined ? { baseAmount } : {}),
    ...(billing.cycle !== undefined ? { cycle: billing.cycle } : {}),
    ...(billing.durationWeeks !== undefined ? { durationWeeks: billing.durationWeeks } : {}),
    ...(billing.allowedModes !== undefined ? { allowedModes: billing.allowedModes } : {}),
    ...(billing.mode !== undefined ? { mode: billing.mode } : {}),
    ...(billing.notes !== undefined ? { notes: billing.notes } : {}),
    ...(billing.exempt !== undefined ? { exempt: billing.exempt } : {}),
    // Reset test payment settlement history fields
    amountPaid: 0,
    remainingBalance: baseAmount > 0 ? baseAmount : 0,
    initialPaymentRequired: !isExempt,
    status: isExempt ? "EXEMPT" : "LOCKED",
    lastPaidAt: null,
    paidAt: null,
    lastSuccessfulPaymentAt: null,
    lastPaymentReference: null,
    paymentReference: null,
    paidThrough: null,
    lastPaidThrough: null,
    lastReminderSentAt: null,
    escrowQuarter: null,
    paymentSource: null,
    paymentHistory: [],
    payments: [],
  };
}

/**
 * Strips test payment history fields from a `billingSubscriptions` document
 * while preserving subscription configuration (`amount`, `planId`, `planName`, `billingCycle`, `durationWeeks`).
 *
 * CRITICAL (Part F8): Never set a non-exempt subscription to `ACTIVE` after clearing test payment records!
 */
export function stripTestPaymentFieldsFromSubscription(
  subscription: Record<string, any>
): Record<string, any> {
  const contractAmount = Math.max(0, Number(subscription.amount || 0));
  const isExempt = Boolean(
    subscription.exemption?.exempt === true ||
      subscription.exempt === true ||
      String(subscription.status || "").toUpperCase() === "EXEMPT"
  );

  return {
    amountPaid: 0,
    remainingBalance: isExempt ? 0 : contractAmount,
    initialPaymentRequired: !isExempt,
    status: isExempt ? "EXEMPT" : "LOCKED",
    subscriptionStatus: isExempt ? "EXEMPT" : "LOCKED",
    lastSuccessfulPaymentAt: null,
    lastPaidAt: null,
    lastPaymentReference: null,
    paymentReference: null,
    currentPeriodStartAt: null,
    currentPeriodEndAt: null,
    paidThrough: null,
    nextDueAt: null,
    graceEndsAt: null,
    lastFailedPaymentAt: null,
    lastReminderSentAt: null,
    lockdownActivatedAt: null,
    paystackPlanCode: null,
    paystackSubscriptionCode: null,
    paystackEmailToken: null,
    paystackCustomerCode: null,
    cancelAtPeriodEnd: false,
    paymentHistory: [],
  };
}

/**
 * Strips test payment history fields from a `programme_enrollments` document
 * while strictly preserving the enrolment record, approval, and approvedFee.
 *
 * CRITICAL (Part F8): Any enrolment that was `ACTIVE` or `PARTIALLY_PAID` due to test payments
 * is returned to `APPROVED_AWAITING_PAYMENT` with `paymentStatus: "UNPAID"`.
 */
export function stripTestPaymentFieldsFromProgrammeEnrollment(
  enrollment: Record<string, any>
): Record<string, any> {
  const approvedFee = Number(enrollment.approvedFee || 0);
  const currentStatus = String(enrollment.enrollmentStatus || "").toUpperCase();
  const resetStatus = ["PENDING_ADMIN_REVIEW", "REJECTED", "CANCELLED"].includes(currentStatus)
    ? currentStatus
    : "APPROVED_AWAITING_PAYMENT";
  const currentAppStatus = String(enrollment.applicationStatus || "").toLowerCase();
  const resetAppStatus =
    currentAppStatus === "active" ? "awaiting_payment" : enrollment.applicationStatus ?? null;

  return {
    amountPaid: 0,
    remainingBalance: approvedFee > 0 ? approvedFee : 0,
    paymentStatus: "UNPAID",
    enrollmentStatus: resetStatus,
    ...(resetAppStatus !== null ? { applicationStatus: resetAppStatus } : {}),
    invoiceId: null,
    invoiceStatus: null,
    subscriptionStatus: null,
    paystackPlanCode: null,
    paystackSubscriptionCode: null,
    paystackEmailToken: null,
    paystackCustomerCode: null,
    cancelAtPeriodEnd: false,
    paidThrough: null,
    nextDueDate: null,
    lastPaymentReference: null,
    lastPaidAt: null,
    paymentHistory: [],
  };
}

/**
 * Checks whether a `staffWallets` document contains any non-zero balance, earned total,
 * withdrawal total, or residual payout history that must be cleared for a clean slate.
 */
export function hasNonZeroStaffWalletData(wallet: Record<string, any> | null | undefined): boolean {
  if (!wallet || typeof wallet !== "object") return false;
  return (
    Number(wallet.availableBalance || 0) !== 0 ||
    Number(wallet.reservedBalance || 0) !== 0 ||
    Number(wallet.lifetimeEarned || 0) !== 0 ||
    Number(wallet.pendingPayoutBalance || 0) !== 0 ||
    Number(wallet.totalWithdrawn || 0) !== 0 ||
    Number(wallet.balance || 0) !== 0 ||
    Number(wallet.totalEarned || 0) !== 0 ||
    Number(wallet.pendingBalance || 0) !== 0 ||
    Boolean(wallet.lastCreditAt || wallet.lastPayoutAt || wallet.lastWithdrawalAt) ||
    (Array.isArray(wallet.transactions) && wallet.transactions.length > 0) ||
    (Array.isArray(wallet.payoutHistory) && wallet.payoutHistory.length > 0)
  );
}

/**
 * Returns the clean-slate balance reset payload for a `staffWallets` document
 * while preserving the tutor's verified bank payout profile fields.
 */
export function buildCleanStaffWalletResetPayload(operationId: string, nowIso: string): Record<string, any> {
  return {
    availableBalance: 0,
    reservedBalance: 0,
    lifetimeEarned: 0,
    pendingPayoutBalance: 0,
    totalWithdrawn: 0,
    balance: 0,
    totalEarned: 0,
    pendingBalance: 0,
    lastCreditAt: null,
    lastPayoutAt: null,
    lastWithdrawalAt: null,
    transactions: [],
    payoutHistory: [],
    lastResetOperationId: operationId,
    updatedAt: nowIso,
  };
}

/**
 * Validates Stage B confirmation inputs before any destructive batch runs.
 */
export function validateResetExecutionRequest(params: {
  isSuperAdmin: boolean;
  confirmationPhrase: string;
  confirmProjectId?: string;
  providedPreviewSignature: string;
  freshPreviewSignature: string;
  previewGeneratedAt?: string;
  now?: Date;
  guard: ResetEnvironmentGuardResult;
}): { ok: boolean; error?: string } {
  if (!params.isSuperAdmin) {
    return {
      ok: false,
      error: "Only an authorized Superadmin may execute a controlled test financial data reset.",
    };
  }
  if (!params.guard.allowed) {
    return {
      ok: false,
      error: `Environment safety guard blocked execution: ${params.guard.reasons.join(" ")}`,
    };
  }
  if (params.confirmProjectId !== undefined) {
    const confirmedProj = String(params.confirmProjectId || "").trim();
    if (!confirmedProj || confirmedProj !== params.guard.activeProjectId) {
      return {
        ok: false,
        error: `Confirmed project ID "${confirmedProj || "(empty)"}" does not match the active Firebase project ID "${params.guard.activeProjectId}".`,
      };
    }
  }
  if (String(params.confirmationPhrase || "").trim() !== RESET_CONFIRMATION_PHRASE) {
    return {
      ok: false,
      error: `Confirmation phrase mismatch. Type "${RESET_CONFIRMATION_PHRASE}" exactly to proceed.`,
    };
  }
  if (
    !params.providedPreviewSignature ||
    String(params.providedPreviewSignature).trim() !== params.freshPreviewSignature
  ) {
    return {
      ok: false,
      error:
        "Financial inventory changed since your dry run. Re-run Stage A Dry Run to verify current counts before executing.",
    };
  }
  if (params.previewGeneratedAt) {
    const genTime = new Date(params.previewGeneratedAt).getTime();
    const nowMs = (params.now || new Date()).getTime();
    if (!Number.isFinite(genTime) || nowMs - genTime > PREVIEW_SIGNATURE_MAX_AGE_MS) {
      return {
        ok: false,
        error:
          "Dry-run preview has expired (older than 15 minutes). Re-run Stage A Dry Run before executing.",
      };
    }
  }
  return { ok: true };
}
