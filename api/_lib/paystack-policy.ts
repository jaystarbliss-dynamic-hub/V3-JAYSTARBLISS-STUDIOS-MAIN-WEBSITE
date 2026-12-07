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

export const PAYSTACK_WEBHOOK_TOLERANCE_SECONDS = 300;

const SHA512_HEX_REGEX = /^[0-9a-fA-F]{128}$/;
const MAX_PARSED_V1_SIGNATURES = 32;

export interface ParsedPaystackV1Signature {
  keyId: string;
  signature: string;
}

export interface ParsedPaystackSignatureHeader {
  validFormat: boolean;
  timestamp: number | null;
  timestampRaw: string | null;
  v1Signatures: ParsedPaystackV1Signature[];
  error?: string;
}

export interface PaystackWebhookVerificationResult {
  valid: boolean;
  headerUsed: "paystack-signature" | "x-paystack-signature" | "none";
  method: "v1" | "legacy" | "none";
  keyId?: string;
  timestamp?: number;
  fallbackFromPrimary?: boolean;
  reason?: string;
}

function timingSafeHexDigestEqual(providedHex: string, expectedDigest: Buffer): boolean {
  if (!SHA512_HEX_REGEX.test(providedHex)) return false;
  const providedBuf = Buffer.from(providedHex, "hex");
  if (providedBuf.length !== expectedDigest.length) return false;
  return timingSafeEqual(providedBuf, expectedDigest);
}

/**
 * Parses Paystack's dedicated webhook signature header:
 * `Paystack-Signature: t=TIMESTAMP,v1=KEY_ID:SIGNATURE[,v1=KEY_ID_2:SIGNATURE_2]`
 */
export function parsePaystackSignatureHeader(headerValue: unknown): ParsedPaystackSignatureHeader {
  const raw = typeof headerValue === "string" ? headerValue.trim() : "";
  if (!raw) {
    return {
      validFormat: false,
      timestamp: null,
      timestampRaw: null,
      v1Signatures: [],
      error: "Paystack-Signature header is empty.",
    };
  }

  const segments = raw.split(",");
  let timestamp: number | null = null;
  let timestampRaw: string | null = null;
  const v1Signatures: ParsedPaystackV1Signature[] = [];

  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) {
      return {
        validFormat: false,
        timestamp: null,
        timestampRaw: null,
        v1Signatures: [],
        error: "Malformed empty segment in Paystack-Signature header.",
      };
    }

    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0 || eqIdx === trimmed.length - 1) {
      return {
        validFormat: false,
        timestamp: null,
        timestampRaw: null,
        v1Signatures: [],
        error: "Malformed key=value pair in Paystack-Signature header.",
      };
    }

    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();

    if (key === "t") {
      if (timestampRaw !== null) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Duplicate timestamp (t) in Paystack-Signature header.",
        };
      }
      if (!/^\d+$/.test(val)) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Invalid timestamp (t) format in Paystack-Signature header.",
        };
      }
      const parsedTs = Number.parseInt(val, 10);
      if (!Number.isSafeInteger(parsedTs) || parsedTs <= 0) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Timestamp (t) out of range in Paystack-Signature header.",
        };
      }
      timestamp = parsedTs;
      timestampRaw = val;
    } else if (key === "v1") {
      if (v1Signatures.length >= MAX_PARSED_V1_SIGNATURES) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Too many v1 signature entries in Paystack-Signature header.",
        };
      }
      const colonIdx = val.indexOf(":");
      if (colonIdx <= 0 || colonIdx === val.length - 1) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Invalid v1 entry format; expected KEY_ID:SIGNATURE.",
        };
      }
      const keyId = val.slice(0, colonIdx).trim();
      const signature = val.slice(colonIdx + 1).trim();
      if (!keyId || !signature || /\s/.test(keyId) || /\s/.test(signature)) {
        return {
          validFormat: false,
          timestamp: null,
          timestampRaw: null,
          v1Signatures: [],
          error: "Invalid key ID or signature token in v1 entry.",
        };
      }
      v1Signatures.push({ keyId, signature });
    }
  }

  if (timestamp === null || !timestampRaw) {
    return {
      validFormat: false,
      timestamp: null,
      timestampRaw: null,
      v1Signatures: [],
      error: "Missing timestamp (t) in Paystack-Signature header.",
    };
  }

  if (v1Signatures.length === 0) {
    return {
      validFormat: false,
      timestamp: null,
      timestampRaw: null,
      v1Signatures: [],
      error: "Missing v1 signature entry in Paystack-Signature header.",
    };
  }

  return {
    validFormat: true,
    timestamp,
    timestampRaw,
    v1Signatures,
  };
}

function verifyNewPaystackSignature(params: {
  headerValue: string;
  rawBodyBuffer: Buffer;
  webhookSecret: string;
  nowSeconds: number;
  toleranceSeconds: number;
}): {
  valid: boolean;
  keyId?: string;
  timestamp?: number;
  reason?: string;
} {
  const parsed = parsePaystackSignatureHeader(params.headerValue);
  if (!parsed.validFormat || parsed.timestamp === null || !parsed.timestampRaw) {
    return {
      valid: false,
      reason: parsed.error || "Invalid Paystack-Signature header format.",
    };
  }

  const webhookSecret = params.webhookSecret;
  if (!webhookSecret) {
    return {
      valid: false,
      reason: "PAYSTACK_WEBHOOK_SECRET is not configured on the server.",
    };
  }

  if (!webhookSecret.startsWith("whsec_")) {
    return {
      valid: false,
      reason: "PAYSTACK_WEBHOOK_SECRET must be a Paystack webhook signing secret starting with whsec_.",
    };
  }

  const deltaSeconds = params.nowSeconds - parsed.timestamp;
  if (deltaSeconds > params.toleranceSeconds) {
    return {
      valid: false,
      reason: "Webhook signature timestamp is outside the permitted tolerance (expired).",
    };
  }
  if (deltaSeconds < -params.toleranceSeconds) {
    return {
      valid: false,
      reason: "Webhook signature timestamp is outside the permitted future tolerance.",
    };
  }

  const expectedDigest = createHmac("sha512", webhookSecret)
    .update(`${parsed.timestampRaw}.`, "utf8")
    .update(params.rawBodyBuffer)
    .digest();

  let matchedKeyId: string | null = null;
  for (const entry of parsed.v1Signatures) {
    if (timingSafeHexDigestEqual(entry.signature, expectedDigest)) {
      if (matchedKeyId === null) {
        matchedKeyId = entry.keyId;
      }
    }
  }

  if (matchedKeyId !== null) {
    return {
      valid: true,
      keyId: matchedKeyId,
      timestamp: parsed.timestamp,
    };
  }

  return {
    valid: false,
    reason: "Paystack-Signature v1 HMAC-SHA512 verification failed.",
  };
}

function verifyLegacyPaystackSignature(params: {
  headerValue: string;
  rawBodyBuffer: Buffer;
  secretKey: string;
}): {
  valid: boolean;
  reason?: string;
} {
  const secretKey = params.secretKey;
  if (!secretKey) {
    return {
      valid: false,
      reason: "PAYSTACK_SECRET_KEY is not configured on the server.",
    };
  }

  if (secretKey.startsWith("whsec_")) {
    return {
      valid: false,
      reason: "Legacy X-Paystack-Signature requires PAYSTACK_SECRET_KEY, not PAYSTACK_WEBHOOK_SECRET.",
    };
  }

  const expectedDigest = createHmac("sha512", secretKey)
    .update(params.rawBodyBuffer)
    .digest();

  if (timingSafeHexDigestEqual(params.headerValue, expectedDigest)) {
    return { valid: true };
  }

  return {
    valid: false,
    reason: "Legacy X-Paystack-Signature HMAC-SHA512 verification failed.",
  };
}

/**
 * Verifies a Paystack webhook HMAC-SHA512 signature over the exact raw request body.
 *
 * Verification strategy (replay-safe & backward compatible):
 * 1. When `Paystack-Signature` header is present (even if empty or malformed):
 *    - Verified EXCLUSIVELY with `PAYSTACK_WEBHOOK_SECRET` (full `whsec_...` secret as HMAC key).
 *    - Signed message: `${TIMESTAMP}.${RAW_REQUEST_BODY}`.
 *    - Enforces Paystack's 300-second timestamp tolerance (past and future).
 *    - Supports multiple `v1` signature entries with constant-time comparison (`timingSafeEqual`).
 *    - NEVER falls back to legacy `X-Paystack-Signature` if `Paystack-Signature` fails for any reason
 *      (expired/future timestamp, invalid digest, malformed/empty header, body mismatch, or missing secret).
 * 2. When `Paystack-Signature` header is genuinely absent:
 *    - Evaluates legacy `X-Paystack-Signature` strictly with `PAYSTACK_SECRET_KEY` (`sk_live_...` / `sk_test_...`)
 *      over exact raw body bytes using constant-time comparison (`timingSafeEqual`).
 *
 * Never logs either secret or exposes verification internals to callers.
 */
export function verifyPaystackWebhookSignature(params: {
  rawBody: string | Buffer;
  headers?: Record<string, string | string[] | undefined>;
  webhookSecret?: string;
  secretKey?: string;
  now?: Date | number;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): PaystackWebhookVerificationResult {
  const headers = params.headers || {};
  const normalizedHeaders: Record<string, string> = {};
  const presentHeaders = new Set<string>();

  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || v === null) continue;
    const lowerKey = k.toLowerCase();
    if (Array.isArray(v)) {
      if (v.length === 0) continue;
      presentHeaders.add(lowerKey);
      normalizedHeaders[lowerKey] = v
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .join(",");
    } else if (typeof v === "string") {
      presentHeaders.add(lowerKey);
      normalizedHeaders[lowerKey] = v.trim();
    }
  }

  const hasPrimaryHeader = presentHeaders.has("paystack-signature");
  const hasLegacyHeader = presentHeaders.has("x-paystack-signature");
  const primaryHeaderSig = normalizedHeaders["paystack-signature"] || "";
  const legacyHeaderSig = normalizedHeaders["x-paystack-signature"] || "";

  if (!hasPrimaryHeader && !hasLegacyHeader) {
    return {
      valid: false,
      headerUsed: "none",
      method: "none",
      reason: "Missing Paystack-Signature and X-Paystack-Signature headers.",
    };
  }

  const rawBodyBuffer = Buffer.isBuffer(params.rawBody)
    ? params.rawBody
    : Buffer.from(typeof params.rawBody === "string" ? params.rawBody : "", "utf8");

  const webhookSecret = String(params.webhookSecret ?? "").trim();
  const secretKey = String(params.secretKey ?? "").trim();

  // Rule A: Presence of `Paystack-Signature` determines the verification method exclusively.
  // Never fall back to `X-Paystack-Signature` when `Paystack-Signature` is present.
  if (hasPrimaryHeader) {
    const nowMs =
      params.now instanceof Date
        ? params.now.getTime()
        : typeof params.now === "number" && Number.isFinite(params.now)
        ? params.now
        : Date.now();
    const nowSeconds =
      typeof params.nowSeconds === "number" && Number.isFinite(params.nowSeconds)
        ? Math.floor(params.nowSeconds)
        : Math.floor(nowMs / 1000);
    const toleranceSeconds =
      typeof params.toleranceSeconds === "number" &&
      Number.isFinite(params.toleranceSeconds) &&
      params.toleranceSeconds >= 0
        ? params.toleranceSeconds
        : PAYSTACK_WEBHOOK_TOLERANCE_SECONDS;

    const primaryResult = verifyNewPaystackSignature({
      headerValue: primaryHeaderSig,
      rawBodyBuffer,
      webhookSecret,
      nowSeconds,
      toleranceSeconds,
    });

    if (primaryResult.valid) {
      return {
        valid: true,
        headerUsed: "paystack-signature",
        method: "v1",
        keyId: primaryResult.keyId,
        timestamp: primaryResult.timestamp,
      };
    }

    return {
      valid: false,
      headerUsed: "paystack-signature",
      method: "none",
      reason: primaryResult.reason || "Paystack-Signature HMAC-SHA512 verification failed.",
    };
  }

  // Rule B: `Paystack-Signature` is genuinely absent — evaluate legacy `X-Paystack-Signature`.
  if (!legacyHeaderSig) {
    return {
      valid: false,
      headerUsed: "x-paystack-signature",
      method: "none",
      reason: "X-Paystack-Signature header is empty.",
    };
  }

  const legacyResult = verifyLegacyPaystackSignature({
    headerValue: legacyHeaderSig,
    rawBodyBuffer,
    secretKey,
  });

  if (legacyResult.valid) {
    return {
      valid: true,
      headerUsed: "x-paystack-signature",
      method: "legacy",
    };
  }

  return {
    valid: false,
    headerUsed: "x-paystack-signature",
    method: "none",
    reason: legacyResult.reason || "Legacy X-Paystack-Signature HMAC-SHA512 verification failed.",
  };
}


