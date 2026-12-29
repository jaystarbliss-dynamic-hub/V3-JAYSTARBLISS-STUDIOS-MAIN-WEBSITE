import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  normalizePromotionRecord,
  resolvePromotionCtaDestination,
  getPromotionCtaButtonClasses,
} from '../src/lib/promotions.ts';

import {
  normalizeProgramRecord,
  normalizePaystackBillingInterval,
  formatPaystackIntervalLabel,
  formatProgramBillingSummary,
} from '../src/lib/programHierarchy.ts';

import {
  validateSameOriginReturnPath,
  buildPortalProgramExplorePath,
  buildLoginReturnUrl,
  buildRegisterProgramUrl,
} from '../src/lib/sharing.ts';

import {
  normalizeProgrammeEnrollmentDoc,
  deriveApplicationStatus,
  isEnrollmentAgreementBlockingPayment,
  resolveStudentPortalEligibility,
  shouldUnlockStudentBillingTab,
} from '../src/lib/programmeEnrollments.ts';

import {
  generatePaystackTransactionReference,
  buildPaystackInitializePayload,
  verifyPaystackWebhookSignature,
  validatePaystackTransactionIntegrity,
} from '../api/_lib/paystack-policy.ts';

const ROOT_DIR = process.cwd();

// ============================================================================
// TEST 1: Promotional Banner CTA Destinations, Styling & XSS Protection
// ============================================================================

test('Test 1: Promotional Banner CTA resolves catalog, individual program, internal page, custom route, external URL and blocks XSS', () => {
  const catalogPromo = normalizePromotionRecord('promo-cat', {
    title: 'Explore All Courses',
    placement: 'HOME_CAROUSEL',
    status: 'ACTIVE',
    desktopImageUrl: 'https://example.com/banner.png',
    ctaLabel: 'Browse Catalog',
    ctaTargetType: 'PROGRAM_CATALOG',
    ctaButtonStyle: 'SOLID',
    ctaButtonColor: '#B91C1C',
    ctaButtonTextColor: '#FFFFFF',
    sortOrder: 1,
  });
  const catalogDest = resolvePromotionCtaDestination(catalogPromo);
  assert.ok(catalogDest);
  assert.equal(catalogDest.isExternal, false);
  assert.equal(catalogDest.href, '/programs?tab=catalog#catalog-section');

  const programPromo = normalizePromotionRecord('promo-prog', {
    title: 'Robotics Bootcamp',
    placement: 'HOME_CAROUSEL',
    status: 'ACTIVE',
    desktopImageUrl: 'https://example.com/robotics.png',
    ctaLabel: 'Apply Now',
    ctaTargetType: 'INDIVIDUAL_PROGRAM',
    programId: 'prog-robotics',
    programSlug: 'robotics-bootcamp',
    ctaButtonStyle: 'OUTLINE',
    sortOrder: 2,
  });
  const programDest = resolvePromotionCtaDestination(programPromo);
  assert.ok(programDest);
  assert.equal(programDest.isExternal, false);
  assert.equal(programDest.href, '/programs/robotics-bootcamp');

  const customRoutePromo = normalizePromotionRecord('promo-custom', {
    title: 'Summer Tech Camp',
    placement: 'HOME_CAROUSEL',
    status: 'ACTIVE',
    desktopImageUrl: 'https://example.com/camp.png',
    ctaLabel: 'Register',
    ctaTargetType: 'CUSTOM_ROUTE',
    internalPath: '/register?program=robotics-bootcamp',
    sortOrder: 3,
  });
  const customDest = resolvePromotionCtaDestination(customRoutePromo);
  assert.ok(customDest);
  assert.equal(customDest.isExternal, false);
  assert.equal(customDest.href, '/register?program=robotics-bootcamp');

  const externalPromo = normalizePromotionRecord('promo-ext', {
    title: 'Partner Showcase',
    placement: 'HOME_CAROUSEL',
    status: 'ACTIVE',
    desktopImageUrl: 'https://example.com/ext.png',
    ctaLabel: 'Visit Site',
    ctaTargetType: 'EXTERNAL_URL',
    externalUrl: 'https://partner.example.org/showcase',
    sortOrder: 4,
  });
  const externalDest = resolvePromotionCtaDestination(externalPromo);
  assert.ok(externalDest);
  assert.equal(externalDest.isExternal, true);
  assert.equal(externalDest.href, 'https://partner.example.org/showcase');

  // Unsafe javascript: URLs must be rejected (return null)
  const xssPromo = normalizePromotionRecord('promo-xss', {
    title: 'Bad CTA',
    placement: 'HOME_CAROUSEL',
    status: 'ACTIVE',
    desktopImageUrl: 'https://example.com/bad.png',
    ctaLabel: 'Click',
    ctaTargetType: 'EXTERNAL_URL',
    externalUrl: 'javascript:alert(1)',
    sortOrder: 5,
  });
  const xssDest = resolvePromotionCtaDestination(xssPromo);
  assert.equal(xssDest, null);

  const solidClasses = getPromotionCtaButtonClasses('SOLID');
  const outlineClasses = getPromotionCtaButtonClasses('OUTLINE');
  assert.ok(typeof solidClasses === 'string' && solidClasses.length > 0);
  assert.ok(typeof outlineClasses === 'string' && outlineClasses.length > 0);
});

// ============================================================================
// TEST 2: Existing Student Return Navigation & Deep-Link Security
// ============================================================================

test('Test 2: Existing student login return URL preserves programme apply deep-link and blocks open redirects', () => {
  const explorePath = buildPortalProgramExplorePath({
    role: 'student',
    programId: 'prog-web-101',
    programSlug: 'full-stack-web-development',
  });
  assert.ok(explorePath.startsWith('/portal/student/courses?'));
  assert.ok(explorePath.includes('tab=explore'));
  assert.ok(explorePath.includes('applyProgram=prog-web-101'));
  assert.ok(explorePath.includes('programSlug=full-stack-web-development'));

  const loginUrl = buildLoginReturnUrl({
    returnTo: explorePath,
    programId: 'prog-web-101',
    programSlug: 'full-stack-web-development',
  });
  assert.ok(loginUrl.startsWith('/portal?'));
  assert.ok(loginUrl.includes('returnTo='));
  assert.ok(loginUrl.includes('applyProgram=prog-web-101'));

  // Same-origin validator accepts safe internal paths and rejects open redirects
  assert.equal(validateSameOriginReturnPath(explorePath), explorePath);
  assert.equal(validateSameOriginReturnPath('https://evil.example.com/phish'), null);
  assert.equal(validateSameOriginReturnPath('//evil.example.com/phish'), null);
  assert.equal(validateSameOriginReturnPath('javascript:alert(1)'), null);
});

// ============================================================================
// TEST 3: New Student Registration Return Navigation & Safe Defaults
// ============================================================================

test('Test 3: New student registration link preserves programme context and never auto-activates enrolment', () => {
  const explorePath = buildPortalProgramExplorePath({
    role: 'student',
    programId: 'prog-ai-101',
    programSlug: 'applied-ai-engineering',
  });
  const registerUrl = buildRegisterProgramUrl({
    mode: 'student',
    programId: 'prog-ai-101',
    programSlug: 'applied-ai-engineering',
    returnTo: explorePath,
  });
  assert.ok(registerUrl.startsWith('/register?'));
  assert.ok(registerUrl.includes('programId=prog-ai-101'));
  assert.ok(registerUrl.includes('applyProgram=prog-ai-101'));
  assert.ok(registerUrl.includes('returnTo='));

  const freshApplication = normalizeProgrammeEnrollmentDoc('enr-new-1', {
    studentUid: 'uid-new-student',
    programId: 'prog-ai-101',
    programSlug: 'applied-ai-engineering',
    programTitle: 'Applied AI Engineering',
    billingResponsibility: 'STUDENT_SELF_FUNDED',
    enrollmentStatus: 'PENDING_ADMIN_REVIEW',
    applicationStatus: 'submitted',
    paymentStatus: 'UNPAID',
    approvedFee: 0,
    amountPaid: 0,
  });
  assert.equal(freshApplication.enrollmentStatus, 'PENDING_ADMIN_REVIEW');
  assert.equal(freshApplication.applicationStatus, 'submitted');
  assert.equal(freshApplication.paymentStatus, 'UNPAID');
  assert.equal(freshApplication.approvedFee, 0);
});

// ============================================================================
// TEST 4: Admin Approval, Optional Electronic Agreement Gate & Status Derivation
// ============================================================================

test('Test 4: Agreement-gated programme blocks payment until signed, then transitions cleanly to awaiting_payment and active', () => {
  const awaitingAgreement = normalizeProgrammeEnrollmentDoc('enr-agree-1', {
    studentUid: 'uid-stu-1',
    programId: 'prog-design-1',
    programTitle: 'Product Design Studio',
    enrollmentStatus: 'APPROVED_AWAITING_PAYMENT',
    paymentStatus: 'UNPAID',
    approvedFee: 75000,
    amountPaid: 0,
    requiresAgreement: true,
    agreementStatus: 'sent',
    agreementId: 'agr-100',
    invoiceId: 'inv_prog_enr-agree-1',
    invoiceStatus: 'AWAITING_AGREEMENT',
  });

  assert.equal(isEnrollmentAgreementBlockingPayment(awaitingAgreement), true);
  assert.equal(deriveApplicationStatus(awaitingAgreement), 'agreement_awaiting_signature');

  const signedReadyToPay = normalizeProgrammeEnrollmentDoc('enr-agree-1', {
    ...awaitingAgreement,
    agreementStatus: 'signed',
    invoiceStatus: 'ISSUED',
  });
  assert.equal(isEnrollmentAgreementBlockingPayment(signedReadyToPay), false);
  assert.equal(deriveApplicationStatus(signedReadyToPay), 'awaiting_payment');

  const activePaid = normalizeProgrammeEnrollmentDoc('enr-agree-1', {
    ...signedReadyToPay,
    enrollmentStatus: 'ACTIVE',
    paymentStatus: 'PAID',
    amountPaid: 75000,
    remainingBalance: 0,
    invoiceStatus: 'PAID',
  });
  assert.equal(deriveApplicationStatus(activePaid), 'active');
});

// ============================================================================
// TEST 5: Paystack One-Time Payment Payload & Server Integrity
// ============================================================================

test('Test 5: Paystack one-time checkout payload converts base NGN to kobo without plan code and passes integrity checks', () => {
  const reference = generatePaystackTransactionReference(new Date('2026-12-06T12:00:00Z'));
  const payload = buildPaystackInitializePayload({
    reference,
    email: 'learner@example.com',
    baseAmountNaira: 45000,
    callbackUrl: 'https://jaystarbliss-studios.name.ng/portal/student/billing',
    metadata: {
      userId: 'uid-stu-1',
      planId: 'prog-onetime-1',
      programmeEnrollmentId: 'enr-onetime-1',
      invoiceId: 'inv_prog_enr-onetime-1',
      billingType: 'ONE_TIME',
    },
  });

  assert.equal(payload.amount, 4500000);
  assert.equal(payload.currency, 'NGN');
  assert.equal('plan' in payload, false);
  assert.equal(payload.metadata.baseAmount, 45000);
  assert.equal(payload.metadata.paymentPolicyAccepted, true);

  const integrity = validatePaystackTransactionIntegrity({
    requestedReference: reference,
    expectedAmountKobo: 4500000,
    expectedBaseAmountKobo: 4500000,
    expectedUserId: 'uid-stu-1',
    expectedPlanId: 'prog-onetime-1',
    txData: {
      reference,
      amount: 4500000,
      currency: 'NGN',
      status: 'success',
      customer: { email: 'learner@example.com' },
      metadata: payload.metadata,
    },
  });
  assert.equal(integrity.valid, true);

  // Tampered amount from gateway must be rejected
  const tampered = validatePaystackTransactionIntegrity({
    requestedReference: reference,
    expectedAmountKobo: 4500000,
    expectedBaseAmountKobo: 4500000,
    expectedUserId: 'uid-stu-1',
    expectedPlanId: 'prog-onetime-1',
    txData: {
      reference,
      amount: 10000,
      currency: 'NGN',
      status: 'success',
      customer: { email: 'learner@example.com' },
      metadata: payload.metadata,
    },
  });
  assert.equal(tampered.valid, false);
  assert.equal(tampered.code, 'PAYMENT_AMOUNT_MISMATCH');
});

// ============================================================================
// TEST 6: Paystack Recurring Plans, Interval Normalization & Webhook Signature
// ============================================================================

test('Test 6: Recurring programme billing normalizes Paystack intervals, attaches plan code, and verifies HMAC-SHA512 webhook signature', () => {
  assert.equal(normalizePaystackBillingInterval('monthly'), 'monthly');
  assert.equal(normalizePaystackBillingInterval('QUARTERLY'), 'quarterly');
  assert.equal(normalizePaystackBillingInterval('termly'), 'quarterly');
  assert.equal(normalizePaystackBillingInterval('annually'), 'annually');
  assert.equal(formatPaystackIntervalLabel('quarterly'), 'Quarterly (Every 3 Months)');

  const recurringProgram = normalizeProgramRecord('prog-rec-1', {
    title: 'Weekly Coding Mentorship',
    slug: 'weekly-coding-mentorship',
    status: 'PUBLISHED',
    isPublished: true,
    pricingConfig: {
      paymentRequirement: 'PAID',
      billingType: 'RECURRING',
      billingInterval: 'monthly',
      currency: 'NGN',
      amount: 25000,
      gracePeriodDays: 7,
      billingCycleCount: 6,
    },
    enrollmentControls: {
      allowApplications: true,
      requiresApproval: true,
      requiresAgreement: false,
      allowAdminPriceOverride: true,
    },
  });
  const billingSummary = formatProgramBillingSummary(recurringProgram);
  assert.equal(billingSummary.isRecurring, true);
  assert.equal(billingSummary.isFree, false);
  assert.ok(billingSummary.feeLabel.includes('25,000'));
  assert.equal(billingSummary.billingInterval, 'monthly');

  const reference = generatePaystackTransactionReference(new Date('2026-12-06T12:05:00Z'));
  const recurringPayload = buildPaystackInitializePayload({
    reference,
    email: 'subscriber@example.com',
    baseAmountNaira: 25000,
    callbackUrl: 'https://jaystarbliss-studios.name.ng/portal/student/billing',
    plan: 'PLN_jbs_monthly_25000',
    metadata: {
      userId: 'uid-stu-2',
      programmeEnrollmentId: 'enr-rec-1',
      billingType: 'RECURRING',
      billingInterval: 'monthly',
      recurringConsentAccepted: true,
    },
  });
  assert.equal(recurringPayload.plan, 'PLN_jbs_monthly_25000');
  assert.equal(recurringPayload.metadata.paystackPlanCode, 'PLN_jbs_monthly_25000');
  assert.equal(recurringPayload.amount, 2500000);

  // Verify HMAC-SHA512 webhook signature verification (new Paystack-Signature v1 + legacy X-Paystack-Signature)
  const webhookSecret = 'whsec_test_jaystarbliss_local_key';
  const apiSecretKey = 'sk_test_jaystarbliss_local_key';
  const nowSeconds = 1770000000;
  const rawBody = JSON.stringify({
    event: 'invoice.payment_failed',
    data: {
      subscription: { subscription_code: 'SUB_abc123' },
      customer: { email: 'subscriber@example.com' },
    },
  });
  const validV1Sig = crypto
    .createHmac('sha512', webhookSecret)
    .update(`${nowSeconds}.${rawBody}`)
    .digest('hex');
  const validNewCheck = verifyPaystackWebhookSignature({
    rawBody,
    headers: { 'paystack-signature': `t=${nowSeconds},v1=key_test_1:${validV1Sig}` },
    webhookSecret,
    secretKey: apiSecretKey,
    nowSeconds,
  });
  assert.equal(validNewCheck.valid, true);
  assert.equal(validNewCheck.method, 'v1');

  const validLegacySig = crypto.createHmac('sha512', apiSecretKey).update(rawBody).digest('hex');
  const validLegacyCheck = verifyPaystackWebhookSignature({
    rawBody,
    headers: { 'x-paystack-signature': validLegacySig },
    webhookSecret,
    secretKey: apiSecretKey,
    nowSeconds,
  });
  assert.equal(validLegacyCheck.valid, true);
  assert.equal(validLegacyCheck.method, 'legacy');

  const forgedCheck = verifyPaystackWebhookSignature({
    rawBody,
    headers: { 'x-paystack-signature': '00'.repeat(64) },
    webhookSecret,
    secretKey: apiSecretKey,
    nowSeconds,
  });
  assert.equal(forgedCheck.valid, false);
});

// ============================================================================
// TEST 7: Multi-Programme Enrolment Isolation
// ============================================================================

test('Test 7: Multiple enrolments for the same student maintain completely isolated invoice, subscription, and access states', () => {
  const progA = normalizeProgrammeEnrollmentDoc('enr-prog-a', {
    studentUid: 'uid-multi-1',
    programId: 'prog-robotics',
    programTitle: 'Robotics Engineering',
    enrollmentStatus: 'ACTIVE',
    paymentStatus: 'PAID',
    billingType: 'RECURRING',
    billingInterval: 'monthly',
    approvedFee: 30000,
    amountPaid: 30000,
    remainingBalance: 0,
    invoiceId: 'inv_prog_enr-prog-a',
    invoiceStatus: 'PAID',
    subscriptionId: 'prog_enr_enr-prog-a',
    subscriptionStatus: 'ACTIVE',
    paystackPlanCode: 'PLN_robotics_30000',
    paystackSubscriptionCode: 'SUB_robotics_001',
    cancelAtPeriodEnd: false,
  });

  const progB = normalizeProgrammeEnrollmentDoc('enr-prog-b', {
    studentUid: 'uid-multi-1',
    programId: 'prog-music',
    programTitle: 'Piano & Music Production',
    enrollmentStatus: 'RENEWAL_DUE',
    paymentStatus: 'PARTIALLY_PAID',
    billingType: 'RECURRING',
    billingInterval: 'monthly',
    approvedFee: 20000,
    amountPaid: 20000,
    remainingBalance: 0,
    invoiceId: 'inv_prog_enr-prog-b',
    invoiceStatus: 'ISSUED',
    subscriptionId: 'prog_enr_enr-prog-b',
    subscriptionStatus: 'NON_RENEWING',
    paystackPlanCode: 'PLN_music_20000',
    paystackSubscriptionCode: 'SUB_music_002',
    cancelAtPeriodEnd: true,
  });

  // Programme B cancellation/grace state must never bleed into Programme A
  assert.notEqual(progA.invoiceId, progB.invoiceId);
  assert.notEqual(progA.subscriptionId, progB.subscriptionId);
  assert.notEqual(progA.paystackSubscriptionCode, progB.paystackSubscriptionCode);
  assert.equal(progA.enrollmentStatus, 'ACTIVE');
  assert.equal(progA.subscriptionStatus, 'ACTIVE');
  assert.equal(progA.cancelAtPeriodEnd, false);
  assert.equal(progB.enrollmentStatus, 'RENEWAL_DUE');
  assert.equal(progB.subscriptionStatus, 'NON_RENEWING');
  assert.equal(progB.cancelAtPeriodEnd, true);
});

// ============================================================================
// TEST 8: Hardened Firestore Rules & Legacy Account Compatibility
// ============================================================================

test('Test 8: Firestore rules harden programme_enrollments, invoices, paystackPlans, webhooks; student eligibility preserves legacy roles', () => {
  const rulesText = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');

  assert.ok(rulesText.includes('match /programme_enrollments/{enrollmentId}'));
  assert.ok(rulesText.includes("request.resource.data.get('enrollmentStatus', '') == 'PENDING_ADMIN_REVIEW'"));
  assert.ok(rulesText.includes("request.resource.data.applicationStatus == 'submitted'"));
  assert.ok(rulesText.includes('match /invoices/{invoiceId}'));
  assert.ok(rulesText.includes('match /paystackPlans/{planKey}'));
  assert.ok(rulesText.includes('match /paystackWebhookEvents/{eventId}'));
  assert.ok(rulesText.includes('allow write: if false;'));

  const indexesJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'firestore.indexes.json'), 'utf8'));
  const collectionGroups = new Set(indexesJson.indexes.map((i) => i.collectionGroup));
  assert.ok(collectionGroups.has('promotions'));
  assert.ok(collectionGroups.has('programme_enrollments'));
  assert.ok(collectionGroups.has('invoices'));

  // Legacy compatibility: individual & school students can self-discover; parent-linked children cannot
  const individualElig = resolveStudentPortalEligibility({ registrationType: 'individual' });
  assert.equal(individualElig.canSelfDiscoverAndEnroll, true);

  const schoolElig = resolveStudentPortalEligibility({ registrationType: 'school', schoolId: 'school-1' });
  assert.equal(schoolElig.canSelfDiscoverAndEnroll, true);
  assert.equal(
    shouldUnlockStudentBillingTab({ eligibility: schoolElig, selfFundedEnrollments: [] }),
    false
  );
  assert.equal(
    shouldUnlockStudentBillingTab({
      eligibility: schoolElig,
      selfFundedEnrollments: [
        {
          enrollmentStatus: 'APPROVED_AWAITING_PAYMENT',
          billingResponsibility: 'STUDENT_SELF_FUNDED',
          remainingBalance: 50000,
        },
      ],
    }),
    true
  );

  const parentChildElig = resolveStudentPortalEligibility({ registrationType: 'parent', parentId: 'parent-1' });
  assert.equal(parentChildElig.canSelfDiscoverAndEnroll, false);
});
