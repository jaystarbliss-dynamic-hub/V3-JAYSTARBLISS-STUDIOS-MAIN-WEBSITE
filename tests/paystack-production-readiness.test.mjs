import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  PAYSTACK_PAYMENT_POLICY_VERSION,
  buildPaystackInitializePayload,
  classifyPaystackVerifyApiResult,
  computeCheckoutIdempotencyKey,
  detectPaystackKeyEnvironment,
  generatePaystackTransactionReference,
  isApplicationOwnedPaystackReference,
  isValidPaystackReferenceFormat,
  mapPaystackTransactionStatus,
  validatePaymentPolicyAcceptance,
  validatePaystackEnvironmentMatch,
  validatePaystackTransactionIntegrity,
  verifyPaystackWebhookSignature,
} from "../api/_lib/paystack-policy.ts";
import {
  EMBEDDED_FIELD_RESET_COLLECTIONS,
  PAYMENT_NOTIFICATION_TYPES,
  PRESERVED_COLLECTIONS,
  PRESERVED_CONFIG_DOCS,
  RESET_CONFIRMATION_PHRASE,
  TARGET_FINANCIAL_COLLECTIONS,
  buildCleanStaffWalletResetPayload,
  computePreviewSignature,
  hasNonZeroStaffWalletData,
  stripTestPaymentFieldsFromBillingObject,
  stripTestPaymentFieldsFromProgrammeEnrollment,
  stripTestPaymentFieldsFromSubscription,
  summarizeCollectionDocs,
  validateResetEnvironmentGuard,
  validateResetExecutionRequest,
} from "../api/_lib/financial-reset-core.ts";
import {
  buildFinancialAnalytics,
  classifyStatusBucket,
  resolveVerifiedChannelLabel,
} from "../src/lib/financialAnalytics.ts";
import {
  computeReconciledProgrammeEnrollmentState,
  computeStudentProgrammePayableAmount,
} from "../api/_lib/billing.ts";

// ============================================================================
// H1. PAYMENT VERIFICATION TESTS (ALL 19 REQUIRED CASES)
// ============================================================================
test("H1.1–H1.9: Authoritative Paystack data.data.status mapping across all 9 transaction states", () => {
  // 1. success -> SUCCESSFUL (grants entitlement after integrity checks)
  const sSuccess = mapPaystackTransactionStatus("success");
  assert.equal(sSuccess.applicationStatus, "SUCCESSFUL");
  assert.equal(sSuccess.portalStatus, "verified");
  assert.equal(sSuccess.isPaid, true);
  assert.equal(sSuccess.grantEntitlement, true);

  // 2. pending -> PENDING (does not grant entitlement, retryable)
  const sPending = mapPaystackTransactionStatus("pending");
  assert.equal(sPending.applicationStatus, "PENDING");
  assert.equal(sPending.portalStatus, "pending");
  assert.equal(sPending.isPaid, false);
  assert.equal(sPending.grantEntitlement, false);
  assert.equal(sPending.retryable, true);

  // 3. processing -> PENDING
  const sProcessing = mapPaystackTransactionStatus("processing");
  assert.equal(sProcessing.applicationStatus, "PENDING");
  assert.equal(sProcessing.isPaid, false);
  assert.equal(sProcessing.grantEntitlement, false);
  assert.equal(sProcessing.retryable, true);

  // 4. ongoing -> PENDING
  const sOngoing = mapPaystackTransactionStatus("ongoing");
  assert.equal(sOngoing.applicationStatus, "PENDING");
  assert.equal(sOngoing.isPaid, false);
  assert.equal(sOngoing.grantEntitlement, false);

  // 5. queued -> PENDING
  const sQueued = mapPaystackTransactionStatus("queued");
  assert.equal(sQueued.applicationStatus, "PENDING");
  assert.equal(sQueued.isPaid, false);
  assert.equal(sQueued.grantEntitlement, false);

  // 6. failed -> FAILED
  const sFailed = mapPaystackTransactionStatus("failed");
  assert.equal(sFailed.applicationStatus, "FAILED");
  assert.equal(sFailed.portalStatus, "failed");
  assert.equal(sFailed.isPaid, false);
  assert.equal(sFailed.grantEntitlement, false);
  assert.equal(sFailed.retryable, false);

  // 7. abandoned -> ABANDONED
  const sAbandoned = mapPaystackTransactionStatus("abandoned");
  assert.equal(sAbandoned.applicationStatus, "ABANDONED");
  assert.equal(sAbandoned.portalStatus, "abandoned");
  assert.equal(sAbandoned.isPaid, false);
  assert.equal(sAbandoned.grantEntitlement, false);

  // 8. reversed -> REVERSED (flags financial review, does not grant entitlement)
  const sReversed = mapPaystackTransactionStatus("reversed");
  assert.equal(sReversed.applicationStatus, "REVERSED");
  assert.equal(sReversed.portalStatus, "reversed");
  assert.equal(sReversed.isPaid, false);
  assert.equal(sReversed.grantEntitlement, false);
  assert.equal(sReversed.requiresFinancialReview, true);

  // 9. unknown / unrecognized status -> UNKNOWN
  const sUnknown = mapPaystackTransactionStatus("weird_gateway_state");
  assert.equal(sUnknown.applicationStatus, "UNKNOWN");
  assert.equal(sUnknown.portalStatus, "unknown");
  assert.equal(sUnknown.isPaid, false);
  assert.equal(sUnknown.grantEntitlement, false);
  assert.equal(sUnknown.requiresFinancialReview, true);
});

test("H1.1 & H1.10–H1.14: Pre-reconciliation integrity validation (exact match, amount, currency, reference, owner, live/test domain)", () => {
  const ref = generatePaystackTransactionReference(new Date("2026-12-04T10:00:00Z"));
  const baseSuccessTx = {
    id: 987654321,
    status: "success",
    reference: ref,
    amount: 15000000, // ₦150,000 in kobo
    currency: "NGN",
    domain: "live",
    metadata: {
      userId: "school_uid_1",
      role: "school",
      planId: "school_termly",
      billingContext: "SCHOOL_PARTNERSHIP",
    },
  };

  // Case 1: Valid successful transaction passes all 10 checks
  const validCheck = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: baseSuccessTx,
    expectedAmountKobo: 15000000,
    expectedBaseAmountKobo: 15000000,
    expectedUserId: "school_uid_1",
    expectedRole: "school",
    expectedPlanId: "school_termly",
    expectedBillingContext: "SCHOOL_PARTNERSHIP",
    secretKey: "sk_live_prod_key_example",
    attemptRecord: {
      reference: ref,
      userId: "school_uid_1",
      planId: "school_termly",
      billingContext: "SCHOOL_PARTNERSHIP",
      expectedBaseAmountNaira: 150000,
      expectedAmountKobo: 15000000,
      paymentEnvironment: "live",
    },
  });
  assert.equal(validCheck.valid, true);

  // Case 10: Amount mismatch rejected
  const amountMismatch = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: { ...baseSuccessTx, amount: 5000000 },
    expectedAmountKobo: 15000000,
    secretKey: "sk_live_prod_key_example",
  });
  assert.equal(amountMismatch.valid, false);
  assert.equal(amountMismatch.code, "PAYMENT_AMOUNT_MISMATCH");

  // Case 11: Currency mismatch rejected
  const currencyMismatch = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: { ...baseSuccessTx, currency: "USD" },
    expectedAmountKobo: 15000000,
    secretKey: "sk_live_prod_key_example",
  });
  assert.equal(currencyMismatch.valid, false);
  assert.equal(currencyMismatch.code, "PAYMENT_CURRENCY_MISMATCH");

  // Case 12: Reference mismatch rejected
  const referenceMismatch = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: { ...baseSuccessTx, reference: "JDH-20261204-DIFFERENTREF1234" },
    expectedAmountKobo: 15000000,
    secretKey: "sk_live_prod_key_example",
  });
  assert.equal(referenceMismatch.valid, false);
  assert.equal(referenceMismatch.code, "PAYMENT_REFERENCE_MISMATCH");

  // Case 13: Account / ownership mismatch rejected
  const ownerMismatch = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: baseSuccessTx,
    expectedAmountKobo: 15000000,
    expectedUserId: "different_user_uid",
    secretKey: "sk_live_prod_key_example",
  });
  assert.equal(ownerMismatch.valid, false);
  assert.equal(ownerMismatch.code, "PAYMENT_OWNER_MISMATCH");

  // Case 14: Live/test environment mismatch rejected (test domain transaction against live server key)
  const envMismatch = validatePaystackTransactionIntegrity({
    requestedReference: ref,
    txData: { ...baseSuccessTx, domain: "test" },
    expectedAmountKobo: 15000000,
    secretKey: "sk_live_prod_key_example",
  });
  assert.equal(envMismatch.valid, false);
  assert.equal(envMismatch.code, "PAYMENT_ENVIRONMENT_MISMATCH");
});

test("H1.15–H1.19: Verification service failures map to VERIFICATION_UNAVAILABLE and never mark payment as FAILED", () => {
  // Case 15: Network timeout / fetch error
  const timeoutRes = classifyPaystackVerifyApiResult({
    networkError: true,
  });
  assert.equal(timeoutRes.serviceAvailable, false);
  assert.equal(timeoutRes.applicationStatus, "VERIFICATION_UNAVAILABLE");
  assert.equal(timeoutRes.portalStatus, "verification_unavailable");
  assert.equal(timeoutRes.retryable, true);

  // Case 16: Paystack HTTP 500 / 502 / 503
  for (const status of [500, 502, 503]) {
    const res5xx = classifyPaystackVerifyApiResult({
      httpStatus: status,
      responseBody: { status: false, message: "Upstream error" },
    });
    assert.equal(res5xx.serviceAvailable, false);
    assert.equal(res5xx.applicationStatus, "VERIFICATION_UNAVAILABLE");
    assert.equal(res5xx.retryable, true);
  }

  // Case 17: Paystack HTTP 429 rate limit
  const res429 = classifyPaystackVerifyApiResult({
    httpStatus: 429,
    responseBody: { status: false, message: "Too many requests" },
  });
  assert.equal(res429.serviceAvailable, false);
  assert.equal(res429.applicationStatus, "VERIFICATION_UNAVAILABLE");
  assert.equal(res429.retryable, true);

  // Case 18: Missing or invalid server Paystack secret key / HTTP 401
  assert.equal(detectPaystackKeyEnvironment(""), "unconfigured");
  assert.equal(detectPaystackKeyEnvironment("invalid_key_prefix"), "invalid");
  assert.equal(detectPaystackKeyEnvironment("sk_test_12345"), "test");
  assert.equal(detectPaystackKeyEnvironment("sk_live_12345"), "live");

  const res401 = classifyPaystackVerifyApiResult({
    httpStatus: 401,
    responseBody: { status: false, message: "Invalid key" },
  });
  assert.equal(res401.serviceAvailable, false);
  assert.equal(res401.applicationStatus, "VERIFICATION_UNAVAILABLE");

  // Case 19: Malformed or non-JSON verification response (or top-level status: true without data.status)
  const malformedRes = classifyPaystackVerifyApiResult({
    httpStatus: 200,
    responseBody: null,
  });
  assert.equal(malformedRes.serviceAvailable, false);
  assert.equal(malformedRes.applicationStatus, "VERIFICATION_UNAVAILABLE");

  const missingInnerStatus = classifyPaystackVerifyApiResult({
    httpStatus: 200,
    responseBody: { status: true, message: "Verification OK", data: {} },
  });
  assert.equal(missingInnerStatus.serviceAvailable, false);
  assert.equal(missingInnerStatus.applicationStatus, "VERIFICATION_UNAVAILABLE");
});

// ============================================================================
// H2. REFERENCE GENERATION & ATTEMPT LIFECYCLE TESTS
// ============================================================================
test("H2: Unique transaction reference format (JDH-YYYYMMDD-<TOKEN>), 1,000-reference collision test, and idempotency key", () => {
  const fixedDate = new Date("2026-12-04T15:30:00Z");
  const seen = new Set();

  for (let i = 0; i < 1000; i += 1) {
    const ref = generatePaystackTransactionReference(fixedDate);
    assert.equal(isValidPaystackReferenceFormat(ref), true);
    assert.equal(isApplicationOwnedPaystackReference(ref), true);
    assert.match(ref, /^JDH-20261204-[A-Z0-9]{16}$/);
    assert.equal(seen.has(ref), false, `Duplicate reference generated at iteration ${i}: ${ref}`);
    seen.add(ref);
  }
  assert.equal(seen.size, 1000);

  // Reject unsafe characters or spaces
  assert.equal(isValidPaystackReferenceFormat("bad ref with spaces"), false);
  assert.equal(isValidPaystackReferenceFormat("ref_with_underscore"), false);
  assert.equal(isValidPaystackReferenceFormat("short"), false);

  // Initialize payload includes server-generated reference and base amount in kobo
  const sampleRef = generatePaystackTransactionReference(fixedDate);
  const initPayload = buildPaystackInitializePayload({
    reference: sampleRef,
    email: "bursar@greenfield.edu.ng",
    baseAmountNaira: 250000,
    callbackUrl: "https://jaystarbliss.com/portal/school/billing",
    metadata: {
      userId: "school_uid_1",
      role: "school",
      planId: "school_termly",
    },
    now: fixedDate,
  });
  assert.equal(initPayload.reference, sampleRef);
  assert.equal(initPayload.amount, 25000000);
  assert.equal(initPayload.currency, "NGN");
  assert.equal(initPayload.metadata.reference, sampleRef);
  assert.equal(initPayload.metadata.paymentPolicyVersion, PAYSTACK_PAYMENT_POLICY_VERSION);

  // Policy acceptance validation
  assert.equal(validatePaymentPolicyAcceptance({ paymentPolicyAccepted: false }).valid, false);
  assert.equal(validatePaymentPolicyAcceptance({ paymentPolicyAccepted: true }).valid, true);

  // Deterministic idempotency key for duplicate checkout prevention
  const keyA = computeCheckoutIdempotencyKey({
    userId: "parent_1",
    billingRole: "parent",
    billingContext: "PARENT_TUITION",
    targetId: "student_1,student_2",
    planId: "parent_multi_tuition",
    expectedAmountKobo: 9000000,
    selectedItemIds: ["item_b", "item_a"],
  });
  const keyB = computeCheckoutIdempotencyKey({
    userId: "parent_1",
    billingRole: "parent",
    billingContext: "PARENT_TUITION",
    targetId: "student_1,student_2",
    planId: "parent_multi_tuition",
    expectedAmountKobo: 9000000,
    selectedItemIds: ["item_a", "item_b"],
  });
  assert.equal(keyA, keyB);

  const keyDifferentAmount = computeCheckoutIdempotencyKey({
    userId: "parent_1",
    billingRole: "parent",
    billingContext: "PARENT_TUITION",
    targetId: "student_1,student_2",
    planId: "parent_multi_tuition",
    expectedAmountKobo: 4500000,
    selectedItemIds: ["item_a"],
  });
  assert.notEqual(keyA, keyDifferentAmount);
});

// ============================================================================
// H3. WEBHOOK SIGNATURE & SECURITY TESTS
// ============================================================================
test("H3: Webhook HMAC-SHA512 signature verification (Paystack-Signature v1, legacy X-Paystack-Signature, fallback, invalid & missing)", () => {
  const webhookSecret = "whsec_live_super_secret_key_999";
  const secretKey = "sk_live_fallback_secret_key_111";
  const nowSeconds = 1770000000;
  const nowDate = new Date(nowSeconds * 1000);
  const rawBody = JSON.stringify({
    event: "charge.success",
    data: {
      id: 445566,
      status: "success",
      reference: "JDH-20261204-ABCD1234EFGH5678",
      amount: 7500000,
      currency: "NGN",
      domain: "live",
    },
  });

  const validV1Digest = createHmac("sha512", webhookSecret)
    .update(`${nowSeconds}.${rawBody}`, "utf8")
    .digest("hex");
  const validPrimaryHeader = `t=${nowSeconds},v1=key_live_1:${validV1Digest}`;
  const validLegacySig = createHmac("sha512", secretKey).update(rawBody, "utf8").digest("hex");

  // 1. Valid Paystack-Signature (t=TIMESTAMP,v1=KEY_ID:SIGNATURE) verified with PAYSTACK_WEBHOOK_SECRET
  const checkPrimary = verifyPaystackWebhookSignature({
    rawBody,
    headers: { "paystack-signature": validPrimaryHeader },
    webhookSecret,
    secretKey,
    now: nowDate,
  });
  assert.equal(checkPrimary.valid, true);
  assert.equal(checkPrimary.headerUsed, "paystack-signature");
  assert.equal(checkPrimary.method, "v1");
  assert.equal(checkPrimary.keyId, "key_live_1");

  // 2. Valid legacy x-paystack-signature fallback verified with PAYSTACK_SECRET_KEY
  const checkLegacy = verifyPaystackWebhookSignature({
    rawBody,
    headers: { "x-paystack-signature": validLegacySig },
    webhookSecret,
    secretKey,
    now: nowDate,
  });
  assert.equal(checkLegacy.valid, true);
  assert.equal(checkLegacy.headerUsed, "x-paystack-signature");
  assert.equal(checkLegacy.method, "legacy");

  // 3. Invalid signature rejected
  const checkInvalid = verifyPaystackWebhookSignature({
    rawBody,
    headers: { "paystack-signature": `t=${nowSeconds},v1=key_live_1:${"0".repeat(128)}` },
    webhookSecret,
    secretKey,
    now: nowDate,
  });
  assert.equal(checkInvalid.valid, false);

  // 4. Tampered body rejected
  const checkTampered = verifyPaystackWebhookSignature({
    rawBody: rawBody.replace("7500000", "1000"),
    headers: { "paystack-signature": validPrimaryHeader },
    webhookSecret,
    secretKey,
    now: nowDate,
  });
  assert.equal(checkTampered.valid, false);

  // 5. Missing signature rejected
  const checkMissing = verifyPaystackWebhookSignature({
    rawBody,
    headers: {},
    webhookSecret,
    secretKey,
    now: nowDate,
  });
  assert.equal(checkMissing.valid, false);
  assert.equal(checkMissing.headerUsed, "none");
});

// ============================================================================
// H4. BILLING, REVENUE ANALYTICS & ENTITLEMENT TESTS
// ============================================================================
test("H4: Financial analytics & billing rules only count verified PAID/PARTIALLY_PAID payments and exclude PENDING/ABANDONED/FAILED/REVERSED", () => {
  const sampleTransactions = [
    {
      id: "pay_1",
      reference: "JDH-20261204-PAID000000000001",
      status: "PAID",
      amount: 150000,
      customerTotal: 150000,
      baseAmount: 148000,
      transactionFee: 2000,
      gatewayFeeVerified: true,
      channel: "bank_transfer",
      checkoutProvider: "paystack",
      plan: "School Partnership Termly",
      paidAt: "2026-12-01T10:00:00Z",
    },
    {
      id: "pay_2",
      reference: "JDH-20261204-PARTIAL000000002",
      status: "PARTIALLY_PAID",
      amount: 75000,
      baseAmount: 75000,
      remainingBalance: 75000,
      channel: "card",
      checkoutProvider: "paystack",
      plan: "Robotics Track",
      paidAt: "2026-12-02T10:00:00Z",
    },
    {
      id: "pay_3",
      reference: "JDH-20261204-PENDING000000003",
      status: "PENDING",
      amount: 50000,
      baseAmount: 50000,
      plan: "Pending Attempt",
      createdAt: "2026-12-02T12:00:00Z",
    },
    {
      id: "pay_4",
      reference: "JDH-20261204-ABANDON000000004",
      status: "ABANDONED",
      amount: 60000,
      baseAmount: 60000,
      plan: "Abandoned Checkout",
      createdAt: "2026-12-02T14:00:00Z",
    },
    {
      id: "pay_5",
      reference: "JDH-20261204-FAILED0000000005",
      status: "FAILED",
      amount: 80000,
      baseAmount: 80000,
      plan: "Failed Card Charge",
      createdAt: "2026-12-03T09:00:00Z",
    },
    {
      id: "pay_6",
      reference: "JDH-20261204-REVERSED00000006",
      status: "REVERSED",
      amount: 120000,
      baseAmount: 120000,
      plan: "Reversed Settlement",
      createdAt: "2026-12-03T11:00:00Z",
    },
  ];

  const analytics = buildFinancialAnalytics(sampleTransactions, "admin");
  // Only PAID (150,000) + PARTIALLY_PAID (75,000) = 225,000 count toward verifiedPaidTotal!
  assert.equal(analytics.kpis.verifiedPaidTotal, 225000);
  assert.equal(analytics.kpis.successfulCount, 1);
  assert.equal(analytics.kpis.partiallyPaidCount, 1);
  assert.equal(analytics.kpis.pendingCount, 2); // PENDING + ABANDONED
  assert.equal(analytics.kpis.failedCount, 1);
  assert.equal(analytics.kpis.reversedCount, 1);
  assert.equal(analytics.kpis.outstandingPartialBalance, 75000);

  // Distinct status labels for Abandoned vs Pending vs Reversed vs Failed
  assert.equal(classifyStatusBucket("ABANDONED").label, "Abandoned");
  assert.equal(classifyStatusBucket("ABANDONED").isVerifiedPaid, false);
  assert.equal(classifyStatusBucket("PENDING").label, "Pending");
  assert.equal(classifyStatusBucket("REVERSED").label, "Reversed");
  assert.equal(classifyStatusBucket("REVERSED").isVerifiedPaid, false);
  assert.equal(classifyStatusBucket("FAILED").label, "Failed");
  assert.equal(classifyStatusBucket("FAILED").isVerifiedPaid, false);

  // Channel distinction for manual admin vs offline bank transfer vs Paystack
  assert.equal(
    resolveVerifiedChannelLabel({ checkoutProvider: "manual_admin", paymentMethod: "manual" }),
    "Admin Manual Recording"
  );
  assert.equal(
    resolveVerifiedChannelLabel({ paymentMethod: "offline_bank_transfer" }),
    "Offline Bank Transfer"
  );

  // Student self-funded programme enrolment deposit vs full payment vs balance
  const approvedEnrollment = {
    approvedFee: 100000,
    amountPaid: 0,
    remainingBalance: 100000,
    allowDepositAccess: false,
    depositAmount: 40000,
    enrollmentStatus: "APPROVED_AWAITING_PAYMENT",
    paymentStatus: "UNPAID",
  };
  const depositBlockedWhenDisallowed = computeStudentProgrammePayableAmount({
    enrollment: approvedEnrollment,
    paymentOption: "deposit",
  });
  assert.equal(depositBlockedWhenDisallowed.payableAmount, 100000);

  const depositAllowedPayable = computeStudentProgrammePayableAmount({
    enrollment: { ...approvedEnrollment, allowDepositAccess: true },
    paymentOption: "deposit",
  });
  assert.equal(depositAllowedPayable.payableAmount, 40000);

  // Deposit when allowDepositAccess is false leaves enrolment PARTIALLY_PAID and does NOT unlock access
  const afterDepositNoUnlock = computeReconciledProgrammeEnrollmentState({
    enrollment: approvedEnrollment,
    baseAmountPaidNow: 40000,
    isRenewal: false,
    paidAt: new Date("2026-12-04T10:00:00Z"),
  });
  assert.equal(afterDepositNoUnlock.accessUnlocked, false);
  assert.equal(afterDepositNoUnlock.newPaymentStatus, "PARTIALLY_PAID");
  assert.equal(afterDepositNoUnlock.newRemainingBalance, 60000);

  // Paying the remaining 60,000 unlocks ACTIVE access
  const afterFinalBalance = computeReconciledProgrammeEnrollmentState({
    enrollment: {
      ...approvedEnrollment,
      amountPaid: 40000,
      remainingBalance: 60000,
      paymentStatus: "PARTIALLY_PAID",
      enrollmentStatus: "PARTIALLY_PAID",
    },
    baseAmountPaidNow: 60000,
    isRenewal: false,
    paidAt: new Date("2026-12-05T10:00:00Z"),
  });
  assert.equal(afterFinalBalance.accessUnlocked, true);
  assert.equal(afterFinalBalance.newEnrollmentStatus, "ACTIVE");
  assert.equal(afterFinalBalance.newPaymentStatus, "PAID");
  assert.equal(afterFinalBalance.newRemainingBalance, 0);
});

// ============================================================================
// PART F. CONTROLLED TEST FINANCIAL DATA RESET & CUTOVER SAFEGUARDS
// ============================================================================
test("Part F: Controlled Test Financial Data Reset enforces project ID match, single-execution lock, preview expiry, and NEVER sets unpaid subscriptions to ACTIVE", () => {
  assert.equal(RESET_CONFIRMATION_PHRASE, "CLEAR TEST FINANCIAL DATA IN PRODUCTION");

  // All required financial collections are targeted for deletion
  for (const col of [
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
  ]) {
    assert.equal(
      TARGET_FINANCIAL_COLLECTIONS.includes(col),
      true,
      `Expected ${col} in TARGET_FINANCIAL_COLLECTIONS`
    );
    assert.equal(
      PRESERVED_COLLECTIONS.includes(col),
      false,
      `${col} must not be in PRESERVED_COLLECTIONS`
    );
  }

  // Both snake_case and camelCase enrollment request collections are covered
  assert.equal(EMBEDDED_FIELD_RESET_COLLECTIONS.includes("enrollment_requests"), true);
  assert.equal(EMBEDDED_FIELD_RESET_COLLECTIONS.includes("enrollmentRequests"), true);

  // Payment, wallet, and renewal alert notifications are covered
  for (const notifType of [
    "PAYMENT_CONFIRMED",
    "WALLET_CREDIT",
    "WALLET_WITHDRAWAL",
    "SUBSCRIPTION_RENEWED",
    "TUTOR_ALLOCATION",
  ]) {
    assert.equal(PAYMENT_NOTIFICATION_TYPES.has(notifType), true, `Expected ${notifType} in PAYMENT_NOTIFICATION_TYPES`);
  }

  // Tutor wallet zeroing detects any residual balance or payout history and resets everything to 0
  assert.equal(hasNonZeroStaffWalletData({ availableBalance: 0, lifetimeEarned: 0, totalWithdrawn: 0 }), false);
  assert.equal(hasNonZeroStaffWalletData({ availableBalance: 0, totalWithdrawn: 45000 }), true);
  assert.equal(hasNonZeroStaffWalletData({ availableBalance: 0, lastCreditAt: "2026-11-10T10:00:00Z" }), true);
  const walletReset = buildCleanStaffWalletResetPayload("FRST-TEST-1", "2026-12-07T00:00:00Z");
  assert.equal(walletReset.availableBalance, 0);
  assert.equal(walletReset.reservedBalance, 0);
  assert.equal(walletReset.lifetimeEarned, 0);
  assert.equal(walletReset.pendingPayoutBalance, 0);
  assert.equal(walletReset.totalWithdrawn, 0);
  assert.equal(walletReset.lastCreditAt, null);
  assert.equal(walletReset.lastPayoutAt, null);
  assert.deepEqual(walletReset.transactions, []);
  assert.deepEqual(walletReset.payoutHistory, []);

  // Production environment without ALLOW_PRODUCTION_FINANCIAL_RESET=true is blocked
  const blockedProdWithoutFlag = validateResetEnvironmentGuard({
    activeProjectId: "jaystarbliss-prod",
    expectedProjectId: "jaystarbliss-prod",
    allowResetFlag: "true",
    allowProductionResetFlag: "false",
    firebaseEnv: "production",
  });
  assert.equal(blockedProdWithoutFlag.allowed, false);

  // Production cutover with EXPECTED_FIREBASE_PROJECT_ID match + ALLOW_PRODUCTION_FINANCIAL_RESET=true + not yet executed is allowed
  const allowedCutoverGuard = validateResetEnvironmentGuard({
    activeProjectId: "jaystarbliss-prod",
    expectedProjectId: "jaystarbliss-prod",
    allowProductionResetFlag: "true",
    paystackKeyEnvironment: "live",
    alreadyExecuted: false,
    firebaseEnv: "production",
  });
  assert.equal(allowedCutoverGuard.allowed, true);

  // Repeat execution is blocked once alreadyExecuted is true
  const blockedRepeat = validateResetEnvironmentGuard({
    activeProjectId: "jaystarbliss-prod",
    expectedProjectId: "jaystarbliss-prod",
    allowProductionResetFlag: "true",
    alreadyExecuted: true,
    firebaseEnv: "production",
  });
  assert.equal(blockedRepeat.allowed, false);

  const summary = summarizeCollectionDocs({
    collection: "payments",
    action: "DELETE_DOCUMENTS",
    docs: [{ status: "PAID", amount: 150000 }],
  });
  const sig = computePreviewSignature({
    activeProjectId: "jaystarbliss-prod",
    collections: [summary],
  });
  const now = new Date("2026-12-04T12:00:00Z");

  // Wrong confirmProjectId is rejected
  assert.equal(
    validateResetExecutionRequest({
      isSuperAdmin: true,
      confirmProjectId: "wrong-project-id",
      confirmationPhrase: RESET_CONFIRMATION_PHRASE,
      providedPreviewSignature: sig,
      freshPreviewSignature: sig,
      previewGeneratedAt: "2026-12-04T11:55:00Z",
      now,
      guard: allowedCutoverGuard,
    }).ok,
    false
  );

  // Expired dry-run preview (>15 minutes old) is rejected
  assert.equal(
    validateResetExecutionRequest({
      isSuperAdmin: true,
      confirmProjectId: "jaystarbliss-prod",
      confirmationPhrase: RESET_CONFIRMATION_PHRASE,
      providedPreviewSignature: sig,
      freshPreviewSignature: sig,
      previewGeneratedAt: "2026-12-04T11:30:00Z",
      now,
      guard: allowedCutoverGuard,
    }).ok,
    false
  );

  // Valid Superadmin execution request passes
  assert.equal(
    validateResetExecutionRequest({
      isSuperAdmin: true,
      confirmProjectId: "jaystarbliss-prod",
      confirmationPhrase: RESET_CONFIRMATION_PHRASE,
      providedPreviewSignature: sig,
      freshPreviewSignature: sig,
      previewGeneratedAt: "2026-12-04T11:55:00Z",
      now,
      guard: allowedCutoverGuard,
    }).ok,
    true
  );

  // CRITICAL (Part F8): Clearing test payment fields on a non-exempt billing object MUST set status to LOCKED (never ACTIVE!)
  const resetSchoolBilling = stripTestPaymentFieldsFromBillingObject({
    planId: "school_termly",
    planName: "School Partnership Termly",
    baseAmount: 350000,
    cycle: "termly",
    durationWeeks: 12,
    amountPaid: 350000,
    remainingBalance: 0,
    status: "PAID",
    lastPaidAt: "2026-11-01T10:00:00Z",
    lastPaymentReference: "TEST_REF_001",
    paidThrough: "2027-02-01T10:00:00Z",
  });
  assert.equal(resetSchoolBilling.amountPaid, 0);
  assert.equal(resetSchoolBilling.remainingBalance, 350000);
  assert.equal(resetSchoolBilling.status, "LOCKED");
  assert.notEqual(resetSchoolBilling.status, "ACTIVE");
  assert.equal(resetSchoolBilling.initialPaymentRequired, true);
  assert.equal(resetSchoolBilling.lastPaymentReference, null);
  assert.equal(resetSchoolBilling.paidThrough, null);

  // Exempt billing object remains EXEMPT
  const resetExemptBilling = stripTestPaymentFieldsFromBillingObject({
    baseAmount: 0,
    exempt: true,
    status: "EXEMPT",
  });
  assert.equal(resetExemptBilling.status, "EXEMPT");
  assert.equal(resetExemptBilling.initialPaymentRequired, false);

  // CRITICAL (Part F8): Clearing test payment fields on a non-exempt subscription MUST set status to LOCKED (never ACTIVE!)
  const resetSub = stripTestPaymentFieldsFromSubscription({
    id: "school_sch_1",
    amount: 350000,
    amountPaid: 350000,
    remainingBalance: 0,
    status: "ACTIVE",
    lastSuccessfulPaymentAt: "2026-11-01T10:00:00Z",
    lastPaymentReference: "TEST_REF_001",
    paystackPlanCode: "PLN_test_123",
    paystackSubscriptionCode: "SUB_test_456",
  });
  assert.equal(resetSub.status, "LOCKED");
  assert.equal(resetSub.subscriptionStatus, "LOCKED");
  assert.notEqual(resetSub.status, "ACTIVE");
  assert.equal(resetSub.amountPaid, 0);
  assert.equal(resetSub.remainingBalance, 350000);
  assert.equal(resetSub.lastPaymentReference, null);
  assert.equal(resetSub.paystackPlanCode, null);
  assert.equal(resetSub.paystackSubscriptionCode, null);

  // Exempt subscription remains EXEMPT
  const resetExemptSub = stripTestPaymentFieldsFromSubscription({
    id: "student_exempt_1",
    amount: 50000,
    exemption: { exempt: true },
    status: "EXEMPT",
  });
  assert.equal(resetExemptSub.status, "EXEMPT");
  assert.equal(resetExemptSub.remainingBalance, 0);

  // Programme enrolment returns from ACTIVE to APPROVED_AWAITING_PAYMENT / UNPAID while preserving PENDING_ADMIN_REVIEW
  const resetActiveEnr = stripTestPaymentFieldsFromProgrammeEnrollment({
    approvedFee: 85000,
    amountPaid: 85000,
    remainingBalance: 0,
    paymentStatus: "PAID",
    enrollmentStatus: "ACTIVE",
    applicationStatus: "active",
    invoiceId: "inv_test_1",
    invoiceStatus: "PAID",
    paystackPlanCode: "PLN_test_123",
    paystackSubscriptionCode: "SUB_test_456",
    lastPaymentReference: "TEST_REF_002",
  });
  assert.equal(resetActiveEnr.enrollmentStatus, "APPROVED_AWAITING_PAYMENT");
  assert.equal(resetActiveEnr.applicationStatus, "awaiting_payment");
  assert.equal(resetActiveEnr.paymentStatus, "UNPAID");
  assert.equal(resetActiveEnr.amountPaid, 0);
  assert.equal(resetActiveEnr.remainingBalance, 85000);
  assert.equal(resetActiveEnr.invoiceId, null);
  assert.equal(resetActiveEnr.paystackPlanCode, null);
  assert.equal(resetActiveEnr.paystackSubscriptionCode, null);

  const resetPendingEnr = stripTestPaymentFieldsFromProgrammeEnrollment({
    approvedFee: 85000,
    amountPaid: 0,
    enrollmentStatus: "PENDING_ADMIN_REVIEW",
  });
  assert.equal(resetPendingEnr.enrollmentStatus, "PENDING_ADMIN_REVIEW");
  assert.ok(PRESERVED_CONFIG_DOCS.includes("payment_config/settings"));
});
