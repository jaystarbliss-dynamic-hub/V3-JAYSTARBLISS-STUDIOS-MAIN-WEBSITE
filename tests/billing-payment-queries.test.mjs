import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PAYMENT_QUERY_REASONS,
  VALID_PAYMENT_QUERY_STATUSES,
  findDuplicateActivePaymentQuery,
  generatePaymentQueryRef,
  validateAdminQueryUpdate,
  validateParentPaymentQueryInput,
} from '../api/_lib/billing-queries-core.ts';
import {
  RESEND_CONFIG,
  resolveBillingAdminNotificationRecipients,
} from '../api/_lib/email.ts';

const readWorkspaceFile = (relPath) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('16.5: Payment query submission validation accepts valid parent query and rejects invalid payloads', () => {
  const valid = validateParentPaymentQueryInput({
    childId: 'stu_1',
    programId: 'prog_1',
    programName: 'Python Core',
    reason: 'INCORRECT_FEE_AMOUNT',
    expectedAmount: 25000,
    description: 'We agreed ₦25,000 monthly with admissions last week.',
    evidenceUrl: 'https://example.com/receipt.pdf',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.expectedAmount, 25000);
  assert.equal(valid.normalizedReason, 'INCORRECT_FEE_AMOUNT');

  const tooShort = validateParentPaymentQueryInput({
    childId: 'stu_1',
    programId: 'prog_1',
    reason: 'PAYMENT_NOT_REFLECTED',
    description: 'short',
  });
  assert.equal(tooShort.valid, false);

  const badReason = validateParentPaymentQueryInput({
    childId: 'stu_1',
    programId: 'prog_1',
    reason: 'NOT_A_REAL_REASON',
    description: 'This explanation is long enough to pass length check.',
  });
  assert.equal(badReason.valid, false);

  const badUrl = validateParentPaymentQueryInput({
    childId: 'stu_1',
    programId: 'prog_1',
    reason: 'PAYMENT_NOT_REFLECTED',
    description: 'I already paid by bank transfer on Tuesday.',
    evidenceUrl: 'javascript:alert(1)',
  });
  assert.equal(badUrl.valid, false);

  const schoolFunded = validateParentPaymentQueryInput({
    childId: 'stu_1',
    programId: 'prog_1',
    billingSource: 'SCHOOL_FUNDED',
    reason: 'INCORRECT_FEE_AMOUNT',
    description: 'Attempt to dispute school funded programme.',
  });
  assert.equal(schoolFunded.valid, false);
});

test('16.5: Duplicate open query guard blocks second open query on same child+programme+reason but allows after RESOLVED', () => {
  const openExisting = [
    {
      id: 'q1',
      queryRef: 'PQ-100001',
      parentUid: 'par_1',
      childId: 'stu_1',
      programId: 'prog_1',
      reason: 'INCORRECT_FEE_AMOUNT',
      status: 'IN_REVIEW',
    },
  ];
  const dup = findDuplicateActivePaymentQuery(openExisting, {
    parentUid: 'par_1',
    childId: 'stu_1',
    programId: 'prog_1',
    reason: 'INCORRECT_FEE_AMOUNT',
  });
  assert.equal(Boolean(dup), true);
  assert.equal(dup?.queryRef, 'PQ-100001');

  const resolvedExisting = [
    {
      id: 'q1',
      queryRef: 'PQ-100001',
      parentUid: 'par_1',
      childId: 'stu_1',
      programId: 'prog_1',
      reason: 'INCORRECT_FEE_AMOUNT',
      status: 'RESOLVED',
    },
  ];
  const afterResolved = findDuplicateActivePaymentQuery(resolvedExisting, {
    parentUid: 'par_1',
    childId: 'stu_1',
    programId: 'prog_1',
    reason: 'INCORRECT_FEE_AMOUNT',
  });
  assert.equal(afterResolved, null);
});

test('16.5: Admin query update validation enforces valid status transitions and resolution notes', () => {
  assert.equal(PAYMENT_QUERY_REASONS.length, 7);
  assert.deepEqual(
    Array.from(VALID_PAYMENT_QUERY_STATUSES),
    ['OPEN', 'IN_REVIEW', 'AWAITING_PARENT', 'RESOLVED', 'REJECTED']
  );

  const okInReview = validateAdminQueryUpdate({
    nextStatus: 'IN_REVIEW',
    adminResponse: 'Checking bank statement now.',
  });
  assert.equal(okInReview.valid, true);

  const missingResponseResolve = validateAdminQueryUpdate({
    nextStatus: 'RESOLVED',
    adminResponse: '',
  });
  assert.equal(missingResponseResolve.valid, false);

  const validResolve = validateAdminQueryUpdate({
    nextStatus: 'RESOLVED',
    adminResponse: 'Updated agreed monthly fee to ₦25,000 for current period.',
    resolutionOutcome: 'Fee agreement adjusted',
  });
  assert.equal(validResolve.valid, true);

  const ref = generatePaymentQueryRef('abc123456789');
  assert.match(ref, /^PQ-[A-Z0-9]{6}$/);
});

test('16.5: billing-queries backend enforces parent ownership, validates billingSource, and never auto-mutates invoices', () => {
  const src = readWorkspaceFile('netlify/functions/billing-queries.ts');
  assert.match(src, /doesStudentDocBelongToParentStrict/);
  assert.match(src, /classifyProgrammeBillingSource/);
  assert.match(src, /validateParentPaymentQueryInput/);
  assert.match(src, /billingPaymentQueries/);
  assert.match(src, /adminAuditLogs/);
  assert.match(src, /resolveBillingAdminNotificationRecipients/);
  // Must never directly write to payments or billingSubscriptions collections
  assert.doesNotMatch(src, /collection\(['"]payments['"]\)\.add|collection\(['"]payments['"]\)\.doc/);
  assert.doesNotMatch(src, /collection\(['"]billingSubscriptions['"]\)/);
});

test('16.5: firestore.rules enforces owner-only parent reads/creates on billingPaymentQueries', () => {
  const rules = readWorkspaceFile('firestore.rules');
  assert.match(rules, /match \/billingPaymentQueries\/\{queryId\}/);
  assert.match(rules, /resource\.data\.parentUid == request\.auth\.uid/);
  assert.match(rules, /request\.resource\.data\.status == 'OPEN'/);
});

test('Admin Resend notification routing uses jstarblissstudios@gmail.com in production and isolates johnrufai@gmail.com to explicit test mode', async () => {
  assert.equal(RESEND_CONFIG.billingTestAdminEmail, 'johnrufai@gmail.com');

  const prevMode = process.env.BILLING_NOTIFICATION_MODE;
  const prevContext = process.env.CONTEXT;
  const prevAllow = process.env.ALLOW_TEST_BILLING_EMAIL;
  try {
    process.env.BILLING_NOTIFICATION_MODE = 'production';
    process.env.CONTEXT = 'production';
    delete process.env.ALLOW_TEST_BILLING_EMAIL;

    const prodRecipients = await resolveBillingAdminNotificationRecipients(null);
    assert.equal(prodRecipients.mode, 'production');
    assert.equal(prodRecipients.primaryEmail, 'jstarblissstudios@gmail.com');
    assert.ok(prodRecipients.emails.includes('jstarblissstudios@gmail.com'));
    assert.equal(prodRecipients.emails.includes('johnrufai@gmail.com'), false);

    process.env.BILLING_NOTIFICATION_MODE = 'test';
    const testRecipients = await resolveBillingAdminNotificationRecipients(null);
    assert.equal(testRecipients.mode, 'test');
    assert.equal(testRecipients.primaryEmail, 'johnrufai@gmail.com');
    assert.ok(testRecipients.emails.includes('johnrufai@gmail.com'));
  } finally {
    if (prevMode === undefined) delete process.env.BILLING_NOTIFICATION_MODE;
    else process.env.BILLING_NOTIFICATION_MODE = prevMode;
    if (prevContext === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = prevContext;
    if (prevAllow === undefined) delete process.env.ALLOW_TEST_BILLING_EMAIL;
    else process.env.ALLOW_TEST_BILLING_EMAIL = prevAllow;
  }
});
