import { randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";

export const PAYSTACK_PAYMENT_POLICY_VERSION = "2026-04-paystack-production-v2";

export const PAYSTACK_REFERENCE_PREFIX = "JDH";

export type PaystackEnvironmentMode = "live" | "test" | "unconfigured" | "invalid";

export type ApplicationTransactionStatus =
  | "INITIATED"
  | "PENDING"
  | "SUCCESSFUL"
  | "FAILED"
  | "ABANDONED"
  | "REVERSED"
  | "UNKNOWN"
  | "VERIFICATION_UNAVAILABLE";

export type PortalVerificationStatus =
  | "verified"
  | "pending"
  | "failed"
  | "abandoned"
  | "reversed"
  | "unknown"
  | "verification_unavailable";

export interface PaystackStatusMappingResult {
  rawStatus: string;
  applicationStatus: ApplicationTransactionStatus;
  portalStatus: PortalVerificationStatus;
  isPaid: boolean;
  grantEntitlement: boolean;
  retryable: boolean;
  requiresFinancialReview: boolean;
  userMessage: string;
}

export interface PaystackPolicyAcceptanceInput {
  paymentPolicyAccepted?: unknown;
  policyVersion?: unknown;
}

export interface PaystackPolicyValidationResult {
  valid: boolean;
  policyAccepted: true;
  policyVersion: string;
  acceptedAtIso: string;
  error?: string;
}

export interface PaystackAttemptRecord {
  reference: string;
  idempotencyKey: string;
  accountId: string;
  userId: string;
  payerEmail: string;
  billingRole: "school" | "parent" | "student";
  billingContext: string;
  schoolId: string | null;
  studentId: string | null;
  programmeEnrollmentId: string | null;
  enrollmentRequestId: string | null;
  planId: string;
  planName: string;
  expectedBaseAmountNaira: number;
  expectedTransactionFeeNaira: number;
  expectedAmountNaira: number;
  expectedAmountKobo: number;
  currency: "NGN";
  paymentEnvironment: "live" | "test";
  status: ApplicationTransactionStatus;
  paystackRawStatus: string | null;
  paystackTransactionId: string | number | null;
  authorizationUrl: string | null;
  accessCode: string | null;
  callbackUrl: string;
  initializedAt: string;
  lastVerifiedAt: string | null;
  paidAt: string | null;
  reconciledAt: string | null;
  reversedAt: string | null;
  gatewayResponse: string | null;
  failureReason: string | null;
  verificationSource: string | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

const SAFE_PAYSTACK_REF_REGEX = /^[A-Za-z0-9.\-=]{8,100}$/;
const JDH_OWNED_REF_REGEX = /^JDH-\d{8}-[A-Z0-9]{12,32}$/;

/**
 * Generates an application-owned, globally unique Paystack transaction reference
 * in the format `JDH-YYYYMMDD-<RANDOM-UNIQUE-IDENTIFIER>`.
 * Uses cryptographic randomness (96 bits encoded in uppercase alphanumeric) and
 * contains zero customer PII or unsupported characters.
 */
export function generatePaystackTransactionReference(now: Date = new Date()): string {
  const year = String(now.getUTCFullYear()).padStart(4, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const datePart = `${year}${month}${day}`;

  const alphabet = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(16);
  let token = "";
  for (let i = 0; i < 16; i += 1) {
    token += alphabet[bytes[i] % alphabet.length];
  }

  return `${PAYSTACK_REFERENCE_PREFIX}-${datePart}-${token}`;
}

export function isValidPaystackReferenceFormat(reference: unknown): boolean {
  const ref = String(reference ?? "").trim();
  if (!ref) return false;
  return SAFE_PAYSTACK_REF_REGEX.test(ref);
}

export function isApplicationOwnedPaystackReference(reference: unknown): boolean {
  const ref = String(reference ?? "").trim();
  if (!ref) return false;
  return JDH_OWNED_REF_REGEX.test(ref);
}

/**
 * Computes a deterministic idempotency fingerprint for a checkout intent so rapid
 * double-clicks or page refreshes reuse an active recent attempt instead of creating
 * duplicate payment attempts.
 */
export function computeCheckoutIdempotencyKey(params: {
  userId: string;
  billingRole: string;
  billingContext: string;
  targetId: string;
  planId: string;
  expectedAmountKobo: number;
  selectedItemIds?: string[];
  clientIdempotencyKey?: string;
}): string {
  const explicitKey = String(params.clientIdempotencyKey || "").trim();
  const sortedItems = Array.isArray(params.selectedItemIds)
    ? [...params.selectedItemIds].map((x) => String(x || "").trim()).sort().join(",")
    : "";
  const canonical = [
    String(params.userId || "").trim(),
    String(params.billingRole || "").trim().toLowerCase(),
    String(params.billingContext || "").trim().toUpperCase(),
    String(params.targetId || "").trim(),
    String(params.planId || "").trim(),
    String(Math.round(Number(params.expectedAmountKobo || 0))),
    sortedItems,
    explicitKey,
  ].join("|");

  const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 24).toUpperCase();
  return `IDEMP-${digest}`;
}

/**
 * Determines whether the server's configured Paystack secret key is a live key or test key.
 * Never logs or returns the secret key itself.
 */
export function detectPaystackKeyEnvironment(secretKey?: string): PaystackEnvironmentMode {
  const raw = String(secretKey ?? "").trim();
  if (!raw) return "unconfigured";
  if (raw.startsWith("sk_live_")) return "live";
  if (raw.startsWith("sk_test_")) return "test";
  return "invalid";
}

/**
 * Validates that the Paystack transaction domain (`live` vs `test`) matches
 * the configured server secret key environment (`sk_live_` vs `sk_test_`).
 */
export function validatePaystackEnvironmentMatch(params: {
  secretKey?: string;
  transactionDomain?: unknown;
  expectedEnvironment?: unknown;
}): {
  matches: boolean;
  keyEnvironment: PaystackEnvironmentMode;
  transactionDomain: string;
  reason?: string;
} {
  const keyEnvironment = detectPaystackKeyEnvironment(params.secretKey);
  const transactionDomain = String(params.transactionDomain ?? "").trim().toLowerCase();
  const expectedEnv = String(params.expectedEnvironment ?? "").trim().toLowerCase();

  if (keyEnvironment === "unconfigured" || keyEnvironment === "invalid") {
    return {
      matches: false,
      keyEnvironment,
      transactionDomain,
      reason: "Paystack server secret key is missing or has an unrecognized prefix.",
    };
  }

  if (transactionDomain && transactionDomain !== keyEnvironment) {
    return {
      matches: false,
      keyEnvironment,
      transactionDomain,
      reason: `Paystack transaction domain "${transactionDomain}" does not match configured server environment "${keyEnvironment}".`,
    };
  }

  if (expectedEnv && (expectedEnv === "live" || expectedEnv === "test") && expectedEnv !== keyEnvironment) {
    return {
      matches: false,
      keyEnvironment,
      transactionDomain: transactionDomain || expectedEnv,
      reason: `Attempt record environment "${expectedEnv}" does not match configured server environment "${keyEnvironment}".`,
    };
  }

  return {
    matches: true,
    keyEnvironment,
    transactionDomain: transactionDomain || keyEnvironment,
  };
}

/**
 * Authoritative mapping from Paystack `data.data.status` to application state.
 * Note: Top-level `data.status === true` only means the HTTP API request succeeded;
 * it NEVER means the customer's payment succeeded.
 */
export function mapPaystackTransactionStatus(rawStatus: unknown): PaystackStatusMappingResult {
  const normalized = String(rawStatus ?? "").trim().toLowerCase();

  if (normalized === "success") {
    return {
      rawStatus: normalized,
      applicationStatus: "SUCCESSFUL",
      portalStatus: "verified",
      isPaid: true,
      grantEntitlement: true,
      retryable: false,
      requiresFinancialReview: false,
      userMessage: "Payment confirmed with Paystack and recorded on your account.",
    };
  }

  if (
    normalized === "pending" ||
    normalized === "processing" ||
    normalized === "ongoing" ||
    normalized === "queued"
  ) {
    return {
      rawStatus: normalized,
      applicationStatus: "PENDING",
      portalStatus: "pending",
      isPaid: false,
      grantEntitlement: false,
      retryable: true,
      requiresFinancialReview: false,
      userMessage:
        "Payment is still processing with Paystack or your bank. Please wait a moment and click Retry Verification — do not pay again.",
    };
  }

  if (normalized === "failed") {
    return {
      rawStatus: normalized,
      applicationStatus: "FAILED",
      portalStatus: "failed",
      isPaid: false,
      grantEntitlement: false,
      retryable: false,
      requiresFinancialReview: false,
      userMessage:
        "Paystack reported that this payment attempt failed or was declined. No portal access was activated.",
    };
  }

  if (normalized === "abandoned") {
    return {
      rawStatus: normalized,
      applicationStatus: "ABANDONED",
      portalStatus: "abandoned",
      isPaid: false,
      grantEntitlement: false,
      retryable: false,
      requiresFinancialReview: false,
      userMessage:
        "This Paystack checkout was abandoned before payment was completed. You may start a new checkout when ready.",
    };
  }

  if (normalized === "reversed") {
    return {
      rawStatus: normalized,
      applicationStatus: "REVERSED",
      portalStatus: "reversed",
      isPaid: false,
      grantEntitlement: false,
      retryable: false,
      requiresFinancialReview: true,
      userMessage:
        "This transaction was reversed or refunded by the payment processor and has been flagged for financial reconciliation.",
    };
  }

  return {
    rawStatus: normalized || "unknown",
    applicationStatus: "UNKNOWN",
    portalStatus: "unknown",
    isPaid: false,
    grantEntitlement: false,
    retryable: true,
    requiresFinancialReview: true,
    userMessage:
      "Paystack returned an unrecognized transaction status. Portal access has not been modified; please retry verification or contact support.",
  };
}

/**
 * Distinguishes a genuine Paystack transaction verification response from a
 * verification service / infrastructure failure (`VERIFICATION_UNAVAILABLE`).
 */
export function classifyPaystackVerifyApiResult(params: {
  httpStatus?: number;
  networkError?: boolean;
  responseBody?: any;
}): {
  serviceAvailable: boolean;
  isTransactionResponse: boolean;
  applicationStatus?: ApplicationTransactionStatus;
  portalStatus?: PortalVerificationStatus;
  retryable: boolean;
  reason: string;
} {
  if (params.networkError || !params.httpStatus) {
    return {
      serviceAvailable: false,
      isTransactionResponse: false,
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      portalStatus: "verification_unavailable",
      retryable: true,
      reason: "Temporary network or timeout error while contacting Paystack verification API.",
    };
  }

  if (params.httpStatus >= 500 || params.httpStatus === 429) {
    return {
      serviceAvailable: false,
      isTransactionResponse: false,
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      portalStatus: "verification_unavailable",
      retryable: true,
      reason: `Paystack verification service is temporarily unavailable (HTTP ${params.httpStatus}).`,
    };
  }

  if (params.httpStatus === 401 || params.httpStatus === 403) {
    return {
      serviceAvailable: false,
      isTransactionResponse: false,
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      portalStatus: "verification_unavailable",
      retryable: true,
      reason: "Paystack server authentication failed due to gateway key configuration.",
    };
  }

  const body = params.responseBody;
  if (!body || typeof body !== "object") {
    return {
      serviceAvailable: false,
      isTransactionResponse: false,
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      portalStatus: "verification_unavailable",
      retryable: true,
      reason: "Paystack returned a malformed or non-JSON verification response.",
    };
  }

  // If Paystack API returned status: false or missing data.status (e.g. reference not yet indexed on Paystack)
  if (body.status !== true || !body.data || typeof body.data !== "object" || !body.data.status) {
    return {
      serviceAvailable: false,
      isTransactionResponse: false,
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      portalStatus: "verification_unavailable",
      retryable: true,
      reason:
        typeof body.message === "string" && body.message.trim()
          ? `Payment could not be verified with Paystack right now (${body.message.trim()}).`
          : "Paystack did not return a transaction status for this reference.",
    };
  }

  return {
    serviceAvailable: true,
    isTransactionResponse: true,
    retryable: false,
    reason: "Valid Paystack transaction payload received.",
  };
}

/**
 * Validates all mandatory pre-reconciliation checks for a successful transaction
 * before any subscription, enrolment, or receipt is activated.
 */
export function validatePaystackTransactionIntegrity(params: {
  requestedReference: string;
  txData: Record<string, any>;
  expectedAmountKobo?: number;
  expectedBaseAmountKobo?: number;
  expectedUserId?: string;
  expectedRole?: string;
  expectedPlanId?: string;
  expectedBillingContext?: string;
  secretKey?: string;
  attemptRecord?: Partial<PaystackAttemptRecord> | null;
}): {
  valid: boolean;
  code?: string;
  error?: string;
} {
  const tx = params.txData || {};
  const requestedRef = String(params.requestedReference || "").trim();
  const txRef = String(tx.reference || "").trim();

  if (!requestedRef || !txRef || requestedRef !== txRef) {
    return {
      valid: false,
      code: "PAYMENT_REFERENCE_MISMATCH",
      error: "Paystack transaction reference does not match the requested reference.",
    };
  }

  const statusMap = mapPaystackTransactionStatus(tx.status);
  if (statusMap.applicationStatus !== "SUCCESSFUL") {
    return {
      valid: false,
      code: "PAYMENT_NOT_SUCCESSFUL",
      error: `Transaction status is ${statusMap.applicationStatus}, not SUCCESSFUL.`,
    };
  }

  const currency = String(tx.currency || "").trim().toUpperCase();
  if (currency !== "NGN") {
    return {
      valid: false,
      code: "PAYMENT_CURRENCY_MISMATCH",
      error: `Unexpected transaction currency "${currency || "UNKNOWN"}". Expected NGN.`,
    };
  }

  if (params.secretKey) {
    const envCheck = validatePaystackEnvironmentMatch({
      secretKey: params.secretKey,
      transactionDomain: tx.domain,
      expectedEnvironment: params.attemptRecord?.paymentEnvironment,
    });
    if (!envCheck.matches) {
      return {
        valid: false,
        code: "PAYMENT_ENVIRONMENT_MISMATCH",
        error: envCheck.reason || "Transaction environment does not match server key environment.",
      };
    }
  }

  const providerAmountKobo = Math.round(Number(tx.amount || 0));
  if (!Number.isFinite(providerAmountKobo) || providerAmountKobo <= 0) {
    return {
      valid: false,
      code: "PAYMENT_AMOUNT_MISMATCH",
      error: "Transaction amount in kobo is missing or invalid.",
    };
  }

  // Compare against pre-reserved attempt record if present
  if (params.attemptRecord?.expectedAmountKobo && params.attemptRecord.expectedAmountKobo > 0) {
    const attemptExpectedKobo = Math.round(Number(params.attemptRecord.expectedAmountKobo));
    const attemptBaseKobo = Math.round(Number(params.attemptRecord.expectedBaseAmountNaira || 0) * 100);
    const verifiedFeeKobo =
      Number.isFinite(Number(tx.fees)) && Number(tx.fees) >= 0 ? Math.round(Number(tx.fees)) : 0;

    const matchesExactTotal = providerAmountKobo === attemptExpectedKobo;
    const matchesBase = attemptBaseKobo > 0 && providerAmountKobo === attemptBaseKobo;
    const matchesBasePlusFee =
      attemptBaseKobo > 0 && verifiedFeeKobo > 0 && providerAmountKobo === attemptBaseKobo + verifiedFeeKobo;

    if (!matchesExactTotal && !matchesBase && !matchesBasePlusFee) {
      return {
        valid: false,
        code: "PAYMENT_AMOUNT_MISMATCH",
        error: `Verified Paystack amount (${providerAmountKobo} kobo) does not match reserved checkout amount (${attemptExpectedKobo} kobo).`,
      };
    }
  }

  if (params.expectedAmountKobo && params.expectedAmountKobo > 0) {
    const expTotal = Math.round(params.expectedAmountKobo);
    const expBase = params.expectedBaseAmountKobo ? Math.round(params.expectedBaseAmountKobo) : expTotal;
    const verifiedFeeKobo =
      Number.isFinite(Number(tx.fees)) && Number(tx.fees) >= 0 ? Math.round(Number(tx.fees)) : 0;

    const matchesTotal = providerAmountKobo === expTotal;
    const matchesBase = providerAmountKobo === expBase;
    const matchesBasePlusFee = verifiedFeeKobo > 0 && providerAmountKobo === expBase + verifiedFeeKobo;

    if (!matchesTotal && !matchesBase && !matchesBasePlusFee) {
      return {
        valid: false,
        code: "PAYMENT_AMOUNT_MISMATCH",
        error: `Verified Paystack amount (${providerAmountKobo} kobo) does not match expected amount (${expTotal} kobo).`,
      };
    }
  }

  const metadata = tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {};
  const metaUserId = String(metadata.userId || params.attemptRecord?.userId || "").trim();
  if (!metaUserId) {
    return {
      valid: false,
      code: "PAYMENT_METADATA_INVALID",
      error: "Transaction metadata is missing the authenticated account identifier.",
    };
  }

  if (params.expectedUserId && metaUserId !== String(params.expectedUserId).trim()) {
    return {
      valid: false,
      code: "PAYMENT_OWNER_MISMATCH",
      error: "This transaction does not belong to the authenticated user.",
    };
  }

  if (
    params.attemptRecord?.userId &&
    metaUserId !== String(params.attemptRecord.userId).trim()
  ) {
    return {
      valid: false,
      code: "PAYMENT_OWNER_MISMATCH",
      error: "Transaction metadata userId does not match the reserved payment attempt owner.",
    };
  }

  const metaPlanId = String(metadata.planId || params.attemptRecord?.planId || "").trim();
  if (!metaPlanId) {
    return {
      valid: false,
      code: "PAYMENT_METADATA_INVALID",
      error: "Transaction metadata is missing planId.",
    };
  }

  if (params.expectedPlanId && metaPlanId !== params.expectedPlanId) {
    return {
      valid: false,
      code: "PAYMENT_PLAN_MISMATCH",
      error: "Transaction planId does not match expected billing plan.",
    };
  }

  if (
    params.expectedBillingContext &&
    String(metadata.billingContext || params.attemptRecord?.billingContext || "").trim() !==
      params.expectedBillingContext
  ) {
    return {
      valid: false,
      code: "PAYMENT_CONTEXT_MISMATCH",
      error: "Transaction billing context does not match expected target.",
    };
  }

  return { valid: true };
}

/**
 * Validates that the payer explicitly accepted the payment & fee policy before
 * initializing a Paystack checkout session.
 */
export function validatePaymentPolicyAcceptance(
  input: PaystackPolicyAcceptanceInput,
  now: Date = new Date()
): PaystackPolicyValidationResult {
  const accepted = input.paymentPolicyAccepted === true || input.paymentPolicyAccepted === "true";
  if (!accepted) {
    return {
      valid: false,
      policyAccepted: true,
      policyVersion: PAYSTACK_PAYMENT_POLICY_VERSION,
      acceptedAtIso: now.toISOString(),
      error: "Please review and accept the payment & fee summary before proceeding to Paystack checkout.",
    };
  }
  const versionRaw = String(input.policyVersion || "").trim();
  return {
    valid: true,
    policyAccepted: true,
    policyVersion: versionRaw || PAYSTACK_PAYMENT_POLICY_VERSION,
    acceptedAtIso: now.toISOString(),
  };
}

/**
 * Builds the Paystack `/transaction/initialize` request body.
 *
 * CRITICAL PRODUCTION INVARIANTS:
 * 1. Includes the server-generated, Firestore-reserved `reference` (`JDH-YYYYMMDD-...`).
 * 2. Sends ONLY `baseAmount * 100` (in kobo) to Paystack as `amount` so Paystack calculates
 *    its own gateway fee ONCE on checkout without double-charging the customer.
 * 3. Never sends `channels` unless explicitly configured by the merchant.
 */
export function buildPaystackInitializePayload(params: {
  reference: string;
  email: string;
  baseAmountNaira: number;
  callbackUrl: string;
  metadata: Record<string, unknown>;
  plan?: string;
  now?: Date;
}): {
  reference: string;
  email: string;
  amount: number;
  currency: "NGN";
  callback_url: string;
  plan?: string;
  metadata: Record<string, unknown>;
} {
  const reference = String(params.reference || "").trim();
  if (!isValidPaystackReferenceFormat(reference)) {
    throw new Error("Invalid or missing server-generated Paystack transaction reference.");
  }
  const baseNaira = Math.max(0, Number(params.baseAmountNaira) || 0);
  const amountKobo = Math.round(baseNaira * 100);
  const acceptedAtIso = (params.now || new Date()).toISOString();
  const planCode = String(params.plan || "").trim();

  return {
    reference,
    email: String(params.email || "").trim(),
    amount: amountKobo,
    currency: "NGN",
    callback_url: String(params.callbackUrl || "").trim(),
    ...(planCode ? { plan: planCode } : {}),
    metadata: {
      ...params.metadata,
      reference,
      baseAmount: baseNaira,
      paystackAmountKobo: amountKobo,
      ...(planCode ? { paystackPlanCode: planCode } : {}),
      paymentPolicyAccepted: true,
      paymentPolicyVersion:
        String(params.metadata?.paymentPolicyVersion || "").trim() || PAYSTACK_PAYMENT_POLICY_VERSION,
      paymentPolicyAcceptedAt:
        String(params.metadata?.paymentPolicyAcceptedAt || "").trim() || acceptedAtIso,
    },
  };
}

/**
 * Extracts normalized policy acceptance and verified gateway fee audit fields
 * for storage in Firestore `payments` documents during reconciliation.
 */
export function extractPolicyAuditFromMetadata(
  metadata: Record<string, any> | null | undefined,
  userId: string,
  paidAt: Date = new Date()
) {
  const m = metadata || {};
  return {
    paymentPolicyAccepted: Boolean(m.paymentPolicyAccepted !== false),
    paymentPolicyVersion: String(m.paymentPolicyVersion || PAYSTACK_PAYMENT_POLICY_VERSION),
    paymentPolicyAcceptedAt: String(m.paymentPolicyAcceptedAt || paidAt.toISOString()),
    paymentPolicyAcceptedByUid: String(m.userId || userId),
  };
}

/**
 * Verifies a Paystack webhook HMAC-SHA512 signature over the exact raw request body.
 * - Prefers `paystack-signature` verified with `PAYSTACK_WEBHOOK_SECRET` (or `PAYSTACK_SECRET_KEY` when `PAYSTACK_WEBHOOK_SECRET` is not set).
 * - Maintains compatibility with `x-paystack-signature` verified with `PAYSTACK_WEBHOOK_SECRET || PAYSTACK_SECRET_KEY`.
 * - Uses constant-time comparison (`timingSafeEqual`) and never logs secrets.
 */
export function verifyPaystackWebhookSignature(params: {
  rawBody: string;
  headers?: Record<string, string | undefined>;
  webhookSecret?: string;
  secretKey?: string;
}): {
  valid: boolean;
  headerUsed: "paystack-signature" | "x-paystack-signature" | "none";
  reason?: string;
} {
  const headers = params.headers || {};
  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === "string" && v.trim()) {
      normalizedHeaders[k.toLowerCase()] = v.trim();
    }
  }

  const primaryHeaderSig = normalizedHeaders["paystack-signature"] || "";
  const legacyHeaderSig = normalizedHeaders["x-paystack-signature"] || "";
  const signature = primaryHeaderSig || legacyHeaderSig;
  const headerUsed: "paystack-signature" | "x-paystack-signature" | "none" = primaryHeaderSig
    ? "paystack-signature"
    : legacyHeaderSig
    ? "x-paystack-signature"
    : "none";

  if (!signature) {
    return {
      valid: false,
      headerUsed: "none",
      reason: "Missing paystack-signature / x-paystack-signature header.",
    };
  }

  const webhookSecret = String(params.webhookSecret ?? "").trim();
  const secretKey = String(params.secretKey ?? "").trim();

  const candidateSecrets =
    headerUsed === "paystack-signature"
      ? [webhookSecret || secretKey].filter(Boolean)
      : Array.from(new Set([webhookSecret, secretKey].filter(Boolean)));

  if (candidateSecrets.length === 0) {
    return {
      valid: false,
      headerUsed,
      reason: "Paystack webhook secret is not configured on the server.",
    };
  }

  const rawBody = typeof params.rawBody === "string" ? params.rawBody : "";
  const sigBuf = Buffer.from(signature, "utf8");

  for (const secret of candidateSecrets) {
    const computed = createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
    const compBuf = Buffer.from(computed, "utf8");
    if (sigBuf.length === compBuf.length && timingSafeEqual(sigBuf, compBuf)) {
      return {
        valid: true,
        headerUsed,
      };
    }
  }

  return {
    valid: false,
    headerUsed,
    reason: "Webhook HMAC-SHA512 signature verification failed.",
  };
}

