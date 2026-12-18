import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildProgrammeTutorEarningId,
  buildProgrammeTutorEarningRecords,
  calculateProgrammeTutorEarningsSplit,
  computeProgrammeTutorReversalDelta,
  summarizeProgrammeTutorEarnings,
  validateProgrammeTutorAssignments,
} from '../api/_lib/programme-tutor-earnings-core.ts';

test('calculates exact multi-tutor percentage split matching ₦10,000 example (50% / 30% / 20%)', () => {
  const split = calculateProgrammeTutorEarningsSplit({
    paidAmount: 10000,
    assignments: [
      { tutorId: 'tutor_a', tutorName: 'Tutor A', percentage: 50 },
      { tutorId: 'tutor_b', tutorName: 'Tutor B', percentage: 30 },
      { tutorId: 'tutor_c', tutorName: 'Tutor C', percentage: 20 },
    ],
  });

  assert.equal(split.totalAllocatedPercentage, 100);
  assert.equal(split.remainingPlatformPercentage, 0);
  assert.equal(split.totalTutorPayout, 10000);
  assert.equal(split.platformRetainedAmount, 0);
  assert.deepEqual(
    split.items.map((i) => ({ id: i.tutorId, amount: i.earningAmount })),
    [
      { id: 'tutor_a', amount: 5000 },
      { id: 'tutor_b', amount: 3000 },
      { id: 'tutor_c', amount: 2000 },
    ]
  );
});

test('handles single-tutor and partial allocation (< 100%) with platform remainder', () => {
  const split = calculateProgrammeTutorEarningsSplit({
    paidAmount: 35000,
    assignments: [{ tutorId: 'tutor_solo', tutorName: 'Ada Lovelace', percentage: 40 }],
  });

  assert.equal(split.totalAllocatedPercentage, 40);
  assert.equal(split.remainingPlatformPercentage, 60);
  assert.equal(split.totalTutorPayout, 14000);
  assert.equal(split.platformRetainedAmount, 21000);
  assert.equal(split.items[0].earningAmount, 14000);
});

test('never exceeds paid programme fee under repeating decimal splits (33.34 / 33.33 / 33.33)', () => {
  const split = calculateProgrammeTutorEarningsSplit({
    paidAmount: 10001,
    assignments: [
      { tutorId: 't1', tutorName: 'T1', percentage: 33.34 },
      { tutorId: 't2', tutorName: 'T2', percentage: 33.33 },
      { tutorId: 't3', tutorName: 'T3', percentage: 33.33 },
    ],
  });

  assert.ok(split.totalTutorPayout <= 10001);
  assert.equal(
    Math.round((split.totalTutorPayout + split.platformRetainedAmount) * 100),
    1000100
  );
});

test('validation rejects total > 100%, percentage <= 0, percentage > 100, and duplicate tutors', () => {
  const over100 = validateProgrammeTutorAssignments([
    { tutorId: 't1', tutorName: 'Tutor 1', percentage: 60 },
    { tutorId: 't2', tutorName: 'Tutor 2', percentage: 50 },
  ]);
  assert.equal(over100.valid, false);
  assert.ok(over100.errors.some((e) => e.includes('exceeds the 100%')));

  const zeroOrNeg = validateProgrammeTutorAssignments([
    { tutorId: 't1', tutorName: 'Tutor 1', percentage: 0 },
    { tutorId: 't2', tutorName: 'Tutor 2', percentage: -10 },
  ]);
  assert.equal(zeroOrNeg.valid, false);
  assert.equal(zeroOrNeg.errors.length, 2);

  const duplicate = validateProgrammeTutorAssignments([
    { tutorId: 't1', tutorName: 'Tutor 1', percentage: 30 },
    { tutorId: 't1', tutorName: 'Tutor 1', percentage: 20 },
  ]);
  assert.equal(duplicate.valid, false);
  assert.ok(duplicate.errors.some((e) => e.includes('Duplicate tutor')));
});

test('deterministic idempotency IDs and immutable snapshot records preserve original split', () => {
  const assignments = [
    { tutorId: 'tutor_a', tutorName: 'Tutor A', percentage: 50 },
    { tutorId: 'tutor_b', tutorName: 'Tutor B', percentage: 25 },
  ];

  const { records } = buildProgrammeTutorEarningRecords({
    paymentReference: 'PAY-REF-991',
    programId: 'prog-python',
    programTitle: 'Python Programming',
    studentId: 'stu-1',
    studentName: 'Tobi Ade',
    payerId: 'parent-1',
    payerRole: 'parent',
    paidAmount: 20000,
    paymentSource: 'PAYSTACK_ONLINE',
    assignments,
    paidAt: '2026-05-01T10:00:00.000Z',
    nowIso: '2026-05-01T10:00:01.000Z',
  });

  assert.equal(records.length, 2);
  assert.equal(records[0].id, buildProgrammeTutorEarningId('PAY-REF-991', 'tutor_a'));
  assert.equal(records[0].earningSource, 'PROGRAMME_ENROLMENT');
  assert.equal(records[0].earningAmount, 10000);
  assert.equal(records[1].earningAmount, 5000);

  // Mutating original assignment configuration afterward does NOT alter snapshot records
  assignments[0].percentage = 10;
  assert.equal(records[0].percentage, 50);
  assert.equal(records[0].earningAmount, 10000);
});

test('reversal delta deducts available balance cleanly and flags clawback deficit when already withdrawn', () => {
  const sufficient = computeProgrammeTutorReversalDelta({
    earningAmount: 5000,
    currentAvailableBalance: 12000,
    currentLifetimeEarned: 25000,
    currentProgrammeEarnedTotal: 15000,
  });
  assert.equal(sufficient.newAvailableBalance, 7000);
  assert.equal(sufficient.deductedFromWallet, 5000);
  assert.equal(sufficient.clawbackDeficit, 0);
  assert.equal(sufficient.requiresFinancialReview, false);

  const alreadyWithdrawn = computeProgrammeTutorReversalDelta({
    earningAmount: 5000,
    currentAvailableBalance: 1500,
    currentLifetimeEarned: 25000,
    currentProgrammeEarnedTotal: 15000,
  });
  assert.equal(alreadyWithdrawn.newAvailableBalance, 0);
  assert.equal(alreadyWithdrawn.deductedFromWallet, 1500);
  assert.equal(alreadyWithdrawn.clawbackDeficit, 3500);
  assert.equal(alreadyWithdrawn.requiresFinancialReview, true);
});

test('summarizes programme-based earnings separately from school-based/direct payments without double counting', () => {
  const summary = summarizeProgrammeTutorEarnings({
    programs: [
      {
        id: 'prog-web',
        title: 'Web Dev Track',
        price: 10000,
        tutorAssignments: [
          { tutorId: 'tutor_a', tutorName: 'Tutor A', percentage: 50 },
          { tutorId: 'tutor_b', tutorName: 'Tutor B', percentage: 30 },
        ],
      },
    ],
    staff: [
      { id: 'tutor_a', name: 'Tutor A', email: 'a@example.com' },
      { id: 'tutor_b', name: 'Tutor B', email: 'b@example.com' },
    ],
    earnings: [
      {
        id: 'prog_earn_REF1_tutor_a',
        paymentReference: 'REF1',
        programId: 'prog-web',
        programTitle: 'Web Dev Track',
        tutorId: 'tutor_a',
        tutorName: 'Tutor A',
        percentage: 50,
        earningAmount: 5000,
        grossPaymentAmount: 10000,
        status: 'APPROVED',
      },
      {
        id: 'prog_earn_REF1_tutor_b',
        paymentReference: 'REF1',
        programId: 'prog-web',
        programTitle: 'Web Dev Track',
        tutorId: 'tutor_b',
        tutorName: 'Tutor B',
        percentage: 30,
        earningAmount: 3000,
        grossPaymentAmount: 10000,
        status: 'APPROVED',
      },
      {
        id: 'prog_earn_REF2_tutor_a',
        paymentReference: 'REF2',
        programId: 'prog-web',
        programTitle: 'Web Dev Track',
        tutorId: 'tutor_a',
        tutorName: 'Tutor A',
        percentage: 50,
        earningAmount: 5000,
        grossPaymentAmount: 10000,
        status: 'REVERSED',
      },
    ],
    legacyPayments: [
      // This payment was already allocated via programme split -> must NOT be counted as school/direct
      { id: 'REF1', reference: 'REF1', status: 'PAID', tutorId: 'tutor_a', baseAmount: 10000, programmeTutorEarningsAllocated: true },
      // Separate school/direct payment -> MUST be counted under schoolBasedAndDirectTotal
      { id: 'SCH1', reference: 'SCH1', status: 'PAID', tutorId: 'tutor_a', baseAmount: 40000 },
    ],
  });

  assert.equal(summary.programmeBasedTotal, 8000);
  assert.equal(summary.programmeReversedTotal, 5000);
  assert.equal(summary.schoolBasedAndDirectTotal, 40000);
  assert.equal(summary.configuredProgrammesCount, 1);
  assert.equal(summary.activeProgrammeEnrolmentCount, 1);

  const tutorA = summary.perTutor.find((t) => t.tutorId === 'tutor_a');
  assert.ok(tutorA);
  assert.equal(tutorA.programmeTotalGenerated, 5000);
  assert.equal(tutorA.programmeReversedAmount, 5000);
  assert.equal(tutorA.schoolAndDirectTotal, 40000);
});
