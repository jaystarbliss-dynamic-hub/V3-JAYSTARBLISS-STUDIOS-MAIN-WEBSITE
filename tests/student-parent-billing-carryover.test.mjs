import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCarryoverSubscriptionAndBillingPatch,
  doesChildSubCoverProgramme,
  extractRecordPeriodEndIso,
  isSubscriptionRecordCurrentlyCovered,
  selectPreferredStudentSubscription,
} from '../api/_lib/billing-responsibility.ts';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const FUTURE_END = '2027-01-18T12:00:00.000Z';
const PAST_END = '2026-11-18T12:00:00.000Z';

test('isSubscriptionRecordCurrentlyCovered recognizes active paid subscriptions and rejects expired/unpaid/partial records', () => {
  // Active paid canonical subscription with zero remaining balance and future period end
  assert.equal(
    isSubscriptionRecordCurrentlyCovered(
      {
        id: 'student_stu-1',
        status: 'ACTIVE',
        amount: 35000,
        amountPaid: 35000,
        remainingBalance: 0,
        currentPeriodEndAt: FUTURE_END,
      },
      NOW
    ),
    true
  );

  // Explicit PAID record without expiry (one-time settlement)
  assert.equal(
    isSubscriptionRecordCurrentlyCovered(
      {
        paymentStatus: 'PAID',
        amount: 35000,
        amountPaid: 35000,
        remainingBalance: 0,
        billingCycle: 'ONE_TIME',
      },
      NOW
    ),
    true
  );

  // Expired period must NOT be treated as covered
  assert.equal(
    isSubscriptionRecordCurrentlyCovered(
      {
        status: 'ACTIVE',
        paymentStatus: 'PAID',
        amountPaid: 35000,
        remainingBalance: 0,
        currentPeriodEndAt: PAST_END,
      },
      NOW
    ),
    false
  );

  // Unpaid skeleton with status ACTIVE and balance > 0 must NOT be covered
  assert.equal(
    isSubscriptionRecordCurrentlyCovered(
      {
        id: 'parent_p1_child_stu-1',
        status: 'ACTIVE',
        amount: 35000,
        amountPaid: 0,
        remainingBalance: 35000,
        currentPeriodEndAt: FUTURE_END,
      },
      NOW
    ),
    false
  );

  // Partial payment must NOT be treated as full coverage
  assert.equal(
    isSubscriptionRecordCurrentlyCovered(
      {
        status: 'PARTIALLY_PAID',
        amount: 35000,
        amountPaid: 15000,
        remainingBalance: 20000,
        currentPeriodEndAt: FUTURE_END,
      },
      NOW
    ),
    false
  );
});

test('selectPreferredStudentSubscription prevents empty parent_*_child_* skeleton from masking active student_* subscription', () => {
  const unpaidParentStub = {
    id: 'parent_p1_child_stu-1',
    status: 'DUE_SOON',
    amount: 35000,
    amountPaid: 0,
    remainingBalance: 35000,
  };
  const activeStudentSub = {
    id: 'student_stu-1',
    status: 'ACTIVE',
    amount: 35000,
    amountPaid: 35000,
    remainingBalance: 0,
    currentPeriodEndAt: FUTURE_END,
  };

  const chosen = selectPreferredStudentSubscription([unpaidParentStub, activeStudentSub], NOW);
  assert.equal(chosen?.id, 'student_stu-1');
});

test('doesChildSubCoverProgramme covers matching or carried-over programme but does not waive brand-new unpaid parent add-ons created later', () => {
  const activeStudentSub = {
    id: 'student_stu-1',
    status: 'ACTIVE',
    programmeId: 'prog-coding',
    amount: 35000,
    amountPaid: 35000,
    remainingBalance: 0,
    lastSuccessfulPaymentAt: '2026-12-10T10:00:00.000Z',
    currentPeriodEndAt: FUTURE_END,
  };

  // Matches the programme the student already paid for
  assert.equal(
    doesChildSubCoverProgramme(
      activeStudentSub,
      { id: 'enr-1', programId: 'prog-coding', createdAt: '2026-12-09T10:00:00.000Z' },
      NOW
    ),
    true
  );

  // Different programme is NOT waived by another programme's sub
  assert.equal(
    doesChildSubCoverProgramme(
      activeStudentSub,
      { id: 'enr-2', programId: 'prog-robotics', createdAt: '2026-12-12T10:00:00.000Z' },
      NOW
    ),
    false
  );

  // Generic subscription without programmeId covers existing programme, but NOT a brand-new unpaid parent add-on created days later
  const genericSub = {
    id: 'student_stu-2',
    status: 'ACTIVE',
    amount: 35000,
    amountPaid: 35000,
    remainingBalance: 0,
    lastSuccessfulPaymentAt: '2026-12-10T10:00:00.000Z',
    currentPeriodEndAt: FUTURE_END,
  };
  assert.equal(
    doesChildSubCoverProgramme(
      genericSub,
      {
        id: 'enr-addon',
        programId: 'prog-new',
        parentSelected: true,
        paymentStatus: 'UNPAID',
        createdAt: '2026-12-15T10:00:00.000Z',
      },
      NOW
    ),
    false
  );
});

test('buildCarryoverSubscriptionAndBillingPatch builds parent & student carryover patches for active individual student billing', () => {
  const result = buildCarryoverSubscriptionAndBillingPatch({
    childId: 'stu-ind-1',
    childFirebaseUid: 'fb-ind-1',
    childName: 'Zainab Bello',
    parentUid: 'parent-1',
    parentName: 'Mrs Bello',
    parentEmail: 'bello@example.com',
    studentDocs: [
      {
        id: 'stu-ind-1',
        fullName: 'Zainab Bello',
        programId: 'prog-python',
        programTitle: 'Python Explorers',
        tuitionFee: 40000,
      },
    ],
    userBilling: null,
    existingSubs: [
      {
        id: 'student_fb-ind-1',
        studentId: 'stu-ind-1',
        status: 'ACTIVE',
        amount: 40000,
        amountPaid: 40000,
        remainingBalance: 0,
        billingCycle: 'monthly',
        durationWeeks: 4,
        programmeId: 'prog-python',
        programmeName: 'Python Explorers',
        currentPeriodStartAt: '2026-12-01T00:00:00.000Z',
        currentPeriodEndAt: FUTURE_END,
        lastSuccessfulPaymentAt: '2026-12-01T00:00:00.000Z',
        lastPaymentReference: 'PSK_REF_123',
      },
    ],
    paidEnrollments: [],
    now: NOW,
  });

  assert.equal(result.hasCarryover, true);
  assert.equal(result.isCurrentlyCovered, true);
  assert.equal(result.amount, 40000);
  assert.equal(result.amountPaid, 40000);
  assert.equal(result.remainingBalance, 0);
  assert.equal(result.paidThroughIso, FUTURE_END);
  assert.equal(result.lastPaymentReference, 'PSK_REF_123');
  assert.equal(result.studentBillingPatch?.paymentStatus, 'PAID');
  assert.equal(result.studentBillingPatch?.remainingBalance, 0);
  assert.equal(result.studentBillingPatch?.carriedOverBillingFromStudent, true);
  assert.equal(result.parentChildSubscriptionPatch?.id, 'parent_parent-1_child_stu-ind-1');
  assert.equal(result.parentChildSubscriptionPatch?.status, 'ACTIVE');
  assert.equal(result.parentChildSubscriptionPatch?.remainingBalance, 0);
  assert.equal(result.parentChildSubscriptionPatch?.carriedOverFromSubscriptionId, 'student_fb-ind-1');

  assert.equal(
    extractRecordPeriodEndIso(result.parentChildSubscriptionPatch),
    FUTURE_END
  );
});

test('buildCarryoverSubscriptionAndBillingPatch returns hasCarryover false when student has no prior active payment', () => {
  const result = buildCarryoverSubscriptionAndBillingPatch({
    childId: 'stu-unpaid-1',
    childName: 'Tunde Ade',
    parentUid: 'parent-1',
    parentName: 'Mrs Ade',
    parentEmail: 'ade@example.com',
    studentDocs: [
      {
        id: 'stu-unpaid-1',
        fullName: 'Tunde Ade',
        tuitionFee: 35000,
        paymentStatus: 'UNPAID',
        remainingBalance: 35000,
      },
    ],
    existingSubs: [],
    paidEnrollments: [],
    now: NOW,
  });

  assert.equal(result.hasCarryover, false);
  assert.equal(result.isCurrentlyCovered, false);
  assert.equal(result.studentBillingPatch, null);
  assert.equal(result.parentChildSubscriptionPatch, null);
});
