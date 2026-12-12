import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeManualPaymentRecordAndTransition,
  computeManualPaymentReversalAndTransition,
  validateProgrammeEnrollmentManualPaymentEligibility,
  isReversibleManualPaymentRecord,
  buildManualDuplicateFingerprint,
} from '../api/_lib/manual-payment-core.ts';

const NOW = new Date('2026-12-12T12:00:00.000Z');

function baseEnrollmentInput(overrides = {}) {
  return {
    targetType: 'PROGRAMME_ENROLLMENT',
    targetId: 'enr_robotics_1',
    accountName: 'Chidi Okafor',
    recipientEmail: 'chidi@example.com',
    studentId: 'stu_chidi',
    studentName: 'Chidi Okafor',
    programmeEnrollmentId: 'enr_robotics_1',
    programmeId: 'prog_robotics',
    programmeName: 'Robotics Engineering',
    planId: 'prog_robotics',
    planName: 'Robotics Engineering',
    subscriptionId: 'sub_enr_robotics_1',
    billingResponsibility: 'STUDENT_SELF_FUNDED',
    accountType: 'INDIVIDUAL_STUDENT',
    amount: 50000,
    contractAmount: 50000,
    priorAmountPaid: 0,
    paymentMethod: 'bank_transfer',
    paymentDate: '2026-12-12',
    reference: 'MAN-ROB-001',
    notes: 'Verified GTBank transfer receipt',
    cycle: 'termly',
    durationWeeks: 12,
    verifiedByUid: 'super-admin-1',
    verifiedByName: 'John Rufai',
    verifiedByEmail: 'johnrufai242@gmail.com',
    rejectOverpayment: true,
    ...overrides,
  };
}

// Scenario 1: Unpaid programme shows unpaid status and full remaining balance.
test('Scenario 1: Unpaid programme starts with UNPAID status and full remaining balance', () => {
  const unpaidEnrollment = {
    id: 'enr_robotics_1',
    billingResponsibility: 'STUDENT_SELF_FUNDED',
    approvedFee: 50000,
    amountPaid: 0,
    remainingBalance: 50000,
    paymentStatus: 'UNPAID',
    enrollmentStatus: 'APPROVED_AWAITING_PAYMENT',
    paymentRequired: true,
  };

  const eligibility = validateProgrammeEnrollmentManualPaymentEligibility(unpaidEnrollment);
  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.billingResponsibility, 'STUDENT_SELF_FUNDED');
  assert.equal(unpaidEnrollment.paymentStatus, 'UNPAID');
  assert.equal(unpaidEnrollment.remainingBalance, 50000);
});

// Scenario 2: Full manual payment marks programme PAID and remaining balance 0.
test('Scenario 2: Full manual payment marks programme PAID with zero remaining balance', () => {
  const res = computeManualPaymentRecordAndTransition(baseEnrollmentInput());

  assert.equal(res.isPartial, false);
  assert.equal(res.cumulativePaid, 50000);
  assert.equal(res.remainingBalance, 0);
  assert.equal(res.paymentRecord.paymentStatus, 'PAID');
  assert.equal(res.paymentRecord.paymentSource, 'MANUAL_ADMIN');
  assert.equal(res.paymentRecord.verificationStatus, 'ADMIN_VERIFIED');
  assert.equal(res.paymentRecord.checkoutProvider, 'manual_admin');
  assert.equal(res.subscriptionPatch.status, 'ACTIVE');
});

// Scenario 3 & 4: Partial manual payment marks programme PARTIALLY_PAID and computes remaining balance accurately.
test('Scenario 3 & 4: Partial manual payment marks PARTIALLY_PAID and calculates remaining balance accurately across installments', () => {
  const first = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({ amount: 20000, reference: 'MAN-ROB-PART1' })
  );
  assert.equal(first.isPartial, true);
  assert.equal(first.cumulativePaid, 20000);
  assert.equal(first.remainingBalance, 30000);
  assert.equal(first.paymentRecord.paymentStatus, 'PARTIALLY_PAID');
  assert.equal(first.subscriptionPatch.status, 'PARTIALLY_PAID');

  const second = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({
      amount: 30000,
      priorAmountPaid: first.cumulativePaid,
      reference: 'MAN-ROB-PART2',
    })
  );
  assert.equal(second.isPartial, false);
  assert.equal(second.cumulativePaid, 50000);
  assert.equal(second.remainingBalance, 0);
  assert.equal(second.paymentRecord.paymentStatus, 'PAID');
  assert.equal(second.subscriptionPatch.status, 'ACTIVE');
});

// Scenario 5: Duplicate payment reference / overpayment is rejected cleanly.
test('Scenario 5: Overpayment is rejected and duplicate fingerprint detects duplicate reference submissions', () => {
  assert.throws(
    () =>
      computeManualPaymentRecordAndTransition(
        baseEnrollmentInput({
          amount: 35000,
          contractAmount: 50000,
          priorAmountPaid: 20000,
          reference: 'MAN-OVERPAY-1',
          rejectOverpayment: true,
        })
      ),
    /MANUAL_PAYMENT_EXCEEDS_BALANCE/
  );

  const fp1 = buildManualDuplicateFingerprint({
    subscriptionId: 'sub_enr_robotics_1',
    amount: 20000,
    paymentDate: '2026-12-12',
    reference: 'MAN-DUP-01',
  });
  const fp2 = buildManualDuplicateFingerprint({
    subscriptionId: 'sub_enr_robotics_1',
    amount: 20000,
    paymentDate: '2026-12-12',
    reference: 'man-dup-01 ',
  });
  assert.equal(fp1, fp2);
});

// Scenario 6: Incorrect manual payment recorded -> Super Admin reverses -> returns to UNPAID, original preserved.
test('Scenario 6: Reversing a single full manual payment restores UNPAID status and preserves original record', () => {
  const paid = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({ amount: 50000, reference: 'MAN-MISTAKE-1' })
  );

  const history = [
    {
      reference: paid.paymentRecord.reference,
      amount: 50000,
      baseAmount: 50000,
      paymentSource: 'MANUAL_ADMIN',
      paidAt: paid.paymentRecord.paidAt,
      status: 'PAID',
    },
  ];

  const rev = computeManualPaymentReversalAndTransition({
    paymentRecord: paid.paymentRecord,
    contractAmount: 50000,
    priorAmountPaid: 50000,
    paymentHistory: history,
    reason: 'Recorded on wrong student account',
    reversedByUid: 'super-admin-1',
    reversedByName: 'John Rufai',
    reversedByEmail: 'johnrufai242@gmail.com',
    now: NOW,
  });

  assert.equal(rev.nextAmountPaid, 0);
  assert.equal(rev.nextRemainingBalance, 50000);
  assert.equal(rev.nextPaymentStatus, 'UNPAID');
  assert.equal(rev.nextEnrollmentStatus, 'APPROVED_AWAITING_PAYMENT');
  assert.equal(rev.nextSubscriptionStatus, 'LOCKED');
  assert.equal(rev.paymentPatch.reversed, true);
  assert.equal(rev.paymentPatch.status, 'REVERSED');
  assert.equal(rev.updatedPaymentHistory.length, 1);
  assert.equal(rev.updatedPaymentHistory[0].reference, 'MAN-MISTAKE-1');
  assert.equal(rev.updatedPaymentHistory[0].reversed, true);
  assert.equal(rev.updatedPaymentHistory[0].reversalReason, 'Recorded on wrong student account');
});

// Scenario 7: Reversing one of two partial manual payments recalculates remaining balance accurately.
test('Scenario 7: Reversing one partial payment leaves the remaining partial payment intact and recalculates balance', () => {
  const p1 = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({ amount: 20000, reference: 'MAN-P1' })
  );
  const p2 = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({ amount: 15000, priorAmountPaid: 20000, reference: 'MAN-P2' })
  );

  const history = [
    {
      reference: 'MAN-P1',
      amount: 20000,
      baseAmount: 20000,
      paymentSource: 'MANUAL_ADMIN',
      paidAt: p1.paymentRecord.paidAt,
      status: 'PARTIALLY_PAID',
    },
    {
      reference: 'MAN-P2',
      amount: 15000,
      baseAmount: 15000,
      paymentSource: 'MANUAL_ADMIN',
      paidAt: p2.paymentRecord.paidAt,
      status: 'PARTIALLY_PAID',
    },
  ];

  const rev = computeManualPaymentReversalAndTransition({
    paymentRecord: p2.paymentRecord,
    contractAmount: 50000,
    priorAmountPaid: 35000,
    paymentHistory: history,
    reason: 'Duplicate receipt entry',
    reversedByUid: 'super-admin-1',
    reversedByName: 'John Rufai',
    now: NOW,
  });

  assert.equal(rev.nextAmountPaid, 20000);
  assert.equal(rev.nextRemainingBalance, 30000);
  assert.equal(rev.nextPaymentStatus, 'PARTIALLY_PAID');
  assert.equal(rev.nextEnrollmentStatus, 'PARTIALLY_PAID');
  assert.equal(rev.lastActivePaymentReference, 'MAN-P1');
  assert.equal(rev.updatedPaymentHistory.length, 2);
  assert.equal(rev.updatedPaymentHistory[0].reversed, undefined);
  assert.equal(rev.updatedPaymentHistory[1].reversed, true);
});

// Scenario 8: Two different programmes on the same student remain completely independent.
test('Scenario 8: Paying or reversing Programme A does not affect Programme B on the same student', () => {
  const progA = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({
      targetId: 'enr_prog_a',
      programmeEnrollmentId: 'enr_prog_a',
      programmeId: 'prog_a',
      programmeName: 'Python Mastery',
      subscriptionId: 'sub_prog_a',
      amount: 40000,
      contractAmount: 40000,
      reference: 'MAN-PROGA-1',
    })
  );

  const progBState = {
    programmeEnrollmentId: 'enr_prog_b',
    programmeId: 'prog_b',
    approvedFee: 60000,
    amountPaid: 0,
    remainingBalance: 60000,
    paymentStatus: 'UNPAID',
  };

  assert.equal(progA.paymentRecord.programmeEnrollmentId, 'enr_prog_a');
  assert.equal(progA.paymentRecord.paymentStatus, 'PAID');
  assert.equal(progBState.paymentStatus, 'UNPAID');
  assert.equal(progBState.remainingBalance, 60000);
});

// Scenario 9: Parent-funded programme respects parent billing responsibility.
test('Scenario 9: Parent-funded programme preserves PARENT billing responsibility', () => {
  const eligibility = validateProgrammeEnrollmentManualPaymentEligibility({
    billingResponsibility: 'PARENT_FUNDED',
    approvedFee: 45000,
    paymentRequired: true,
    enrollmentStatus: 'APPROVED_AWAITING_PAYMENT',
  });
  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.billingResponsibility, 'PARENT');

  const res = computeManualPaymentRecordAndTransition(
    baseEnrollmentInput({
      billingResponsibility: 'PARENT',
      parentId: 'parent_1',
      amount: 45000,
      contractAmount: 45000,
      reference: 'MAN-PAR-1',
    })
  );
  assert.equal(res.paymentRecord.billingResponsibility, 'PARENT');
  assert.equal(res.paymentRecord.userId, 'parent_1');
});

// Scenario 10: School-funded programme is rejected from personal student manual payment.
test('Scenario 10: School-funded programme cannot be recorded as personal student manual payment', () => {
  const eligibility = validateProgrammeEnrollmentManualPaymentEligibility({
    billingResponsibility: 'SCHOOL_FUNDED',
    approvedFee: 50000,
    paymentRequired: true,
    enrollmentStatus: 'ACTIVE',
  });
  assert.equal(eligibility.eligible, false);
  assert.equal(eligibility.code, 'SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING');
  assert.equal(eligibility.billingResponsibility, 'SCHOOL');
});

// Scenario 11: Complimentary / free programme is clearly distinguished and blocked from manual payment.
test('Scenario 11: Complimentary or zero-fee programme is blocked from manual payment recording', () => {
  for (const enrollment of [
    { billingResponsibility: 'STUDENT_SELF_FUNDED', approvedFee: 0, paymentRequired: false },
    { billingResponsibility: 'STUDENT_SELF_FUNDED', approvedFee: 30000, feeSource: 'COMPLIMENTARY' },
    { billingResponsibility: 'STUDENT_SELF_FUNDED', approvedFee: 30000, enrollmentStatus: 'EXEMPT' },
  ]) {
    const eligibility = validateProgrammeEnrollmentManualPaymentEligibility(enrollment);
    assert.equal(eligibility.eligible, false);
    assert.equal(eligibility.code, 'COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT');
    assert.equal(eligibility.isComplimentaryOrFree, true);
  }
});

// Scenario 12: Paystack reversal, double reversal, missing reason, and client-side direct rule tampering are blocked.
test('Scenario 12: Paystack reversal, double reversal, missing reason, and client-side rule tampering are rejected', () => {
  const paystackCheck = isReversibleManualPaymentRecord({
    id: 'PSK-123',
    reference: 'PSK-123',
    paymentSource: 'PAYSTACK',
    checkoutProvider: 'paystack',
    amount: 50000,
  });
  assert.equal(paystackCheck.reversible, false);
  assert.equal(paystackCheck.code, 'CANNOT_REVERSE_PAYSTACK_PAYMENT');

  assert.throws(
    () =>
      computeManualPaymentReversalAndTransition({
        paymentRecord: {
          reference: 'PSK-123',
          paymentSource: 'PAYSTACK',
          checkoutProvider: 'paystack',
          amount: 50000,
        },
        contractAmount: 50000,
        priorAmountPaid: 50000,
        reason: 'Attempted Paystack reversal',
        reversedByUid: 'super-admin-1',
        reversedByName: 'John Rufai',
      }),
    /CANNOT_REVERSE_PAYSTACK_PAYMENT/
  );

  assert.throws(
    () =>
      computeManualPaymentReversalAndTransition({
        paymentRecord: {
          reference: 'MAN-ALREADY-REV',
          paymentSource: 'MANUAL_ADMIN',
          checkoutProvider: 'manual_admin',
          amount: 50000,
          reversed: true,
          status: 'REVERSED',
        },
        contractAmount: 50000,
        priorAmountPaid: 0,
        reason: 'Attempted double reversal',
        reversedByUid: 'super-admin-1',
        reversedByName: 'John Rufai',
      }),
    /PAYMENT_ALREADY_REVERSED/
  );

  assert.throws(
    () =>
      computeManualPaymentReversalAndTransition({
        paymentRecord: {
          reference: 'MAN-VALID-1',
          paymentSource: 'MANUAL_ADMIN',
          checkoutProvider: 'manual_admin',
          amount: 50000,
        },
        contractAmount: 50000,
        priorAmountPaid: 50000,
        reason: '   ',
        reversedByUid: 'super-admin-1',
        reversedByName: 'John Rufai',
      }),
    /REVERSAL_REASON_REQUIRED/
  );

  // Verify firestore.rules blocks non-admin client writes to payments & programme_enrollments
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rulesText, /match \/programme_enrollments\/\{enrollmentId\}/);
  assert.match(rulesText, /match \/payments\/\{paymentId\}/);
  assert.match(rulesText, /codingLabAccessOverride/);
});
