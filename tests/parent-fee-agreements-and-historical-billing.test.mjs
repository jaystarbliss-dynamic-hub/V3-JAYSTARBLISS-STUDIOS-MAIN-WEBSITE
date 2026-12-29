import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_ONLY_PRICING_FIELDS,
  computeFeeAgreementChange,
  isNonBillableOrHistoricalProgramme,
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
  resolveStudentCanonicalBillingItems,
  sanitizeFeeItemForParent,
} from '../api/_lib/parent-billing-resolver.ts';

const readWorkspaceFile = (relPath) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

const emptyCatalogLookup = () => 0;

// =========================================================================
// PART 16.1 — Parent-Specific Agreed Fees & Strict Privacy Isolation
// =========================================================================

test('16.1: Standard catalogue fee applies when no custom parent agreed fee is set', () => {
  const res = resolveCanonicalProgrammeFee({
    record: { programId: 'web_101', title: 'Web Design' },
    catalogFee: 45000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(res.agreedFee, 45000);
  assert.equal(res.feeSource, 'CATALOG_DEFAULT');
  assert.equal(res.isCustomAgreement, false);
});

test('16.1: Lower custom agreed fee overrides catalogue fee cleanly', () => {
  const res = resolveCanonicalProgrammeFee({
    record: {
      programId: 'web_101',
      parentAgreedFee: 30000,
      feeSource: 'ADMIN_CUSTOM',
    },
    catalogFee: 45000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(res.agreedFee, 30000);
  assert.equal(res.standardCatalogFee, 45000);
  assert.equal(res.feeSource, 'ADMIN_CUSTOM');
  assert.equal(res.isCustomAgreement, true);
});

test('16.1: Higher custom agreed fee overrides catalogue fee (e.g. intensive / bespoke 1-on-1)', () => {
  const res = resolveCanonicalProgrammeFee({
    record: {
      programId: 'web_101',
      parentAgreedFee: 75000,
      feeSource: 'ADMIN_CUSTOM',
    },
    catalogFee: 45000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(res.agreedFee, 75000);
  assert.equal(res.standardCatalogFee, 45000);
  assert.equal(res.feeSource, 'ADMIN_CUSTOM');
  assert.equal(res.isCustomAgreement, true);
});

test('16.1: Explicit zero custom agreed fee is distinguished from complimentary/waived', () => {
  const explicitZero = resolveCanonicalProgrammeFee({
    record: {
      programId: 'web_101',
      parentAgreedFee: 0,
      agreedFeeZeroApproved: true,
    },
    catalogFee: 45000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(explicitZero.agreedFee, 0);
  assert.equal(explicitZero.feeSource, 'ADMIN_CUSTOM');
  assert.equal(explicitZero.isExplicitZero, true);

  const complimentary = resolveCanonicalProgrammeFee({
    record: { programId: 'web_101' },
    catalogFee: 45000,
    billingSource: 'COMPLIMENTARY',
  });
  assert.equal(complimentary.agreedFee, 0);
  assert.equal(complimentary.feeSource, 'COMPLIMENTARY');
});

test('16.1: Catalogue price update does NOT overwrite a student with an explicit parentAgreedFee', () => {
  const before = resolveCanonicalProgrammeFee({
    record: { parentAgreedFee: 32000 },
    catalogFee: 45000,
    billingSource: 'PARENT_FUNDED',
  });
  const afterCatalogIncrease = resolveCanonicalProgrammeFee({
    record: { parentAgreedFee: 32000 },
    catalogFee: 60000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(before.agreedFee, 32000);
  assert.equal(afterCatalogIncrease.agreedFee, 32000);
});

test('16.1: Fee agreement change recalculates remaining balance safely for CURRENT_PERIOD and preserves current balance for NEXT_PERIOD', () => {
  // Partial payment of 20,000 against old 50,000 fee -> lowered to 35,000 for CURRENT_PERIOD => remaining 15,000
  const currentPeriodLower = computeFeeAgreementChange({
    existingAgreedFee: 50000,
    newAgreedFee: 35000,
    amountPaid: 20000,
    effectiveScope: 'CURRENT_PERIOD',
    standardCatalogFee: 50000,
  });
  assert.equal(currentPeriodLower.newRemainingBalance, 15000);
  assert.equal(currentPeriodLower.overpaidCredit, 0);
  assert.equal(currentPeriodLower.newPaymentStatus, 'PARTIALLY_PAID');

  // Already paid 35,000 -> lowered to 30,000 for CURRENT_PERIOD => remaining 0, overpaidCredit 5,000, status PAID
  const currentPeriodSettled = computeFeeAgreementChange({
    existingAgreedFee: 50000,
    newAgreedFee: 30000,
    amountPaid: 35000,
    effectiveScope: 'CURRENT_PERIOD',
    standardCatalogFee: 50000,
  });
  assert.equal(currentPeriodSettled.newRemainingBalance, 0);
  assert.equal(currentPeriodSettled.overpaidCredit, 5000);
  assert.equal(currentPeriodSettled.newPaymentStatus, 'PAID');

  // NEXT_PERIOD change keeps current-period remaining balance intact
  const nextPeriod = computeFeeAgreementChange({
    existingAgreedFee: 50000,
    newAgreedFee: 35000,
    amountPaid: 20000,
    effectiveScope: 'NEXT_PERIOD',
    standardCatalogFee: 50000,
  });
  assert.equal(nextPeriod.newRemainingBalance, 30000);
  assert.equal(nextPeriod.nextPeriodAgreedFee, 35000);
});

test('16.1 STRICT PRIVACY: sanitizeFeeItemForParent strips ALL admin-only pricing metadata fields', () => {
  const adminItem = {
    id: 'child1::tutor1::prog1',
    childId: 'child1',
    childName: 'Adaeze',
    programId: 'prog1',
    programName: 'Python Core',
    amount: 30000,
    contractAmount: 30000,
    amountPaid: 0,
    status: 'DUE',
    nextDueDate: '2027-01-15T00:00:00.000Z',
    // Sensitive admin-only fields that MUST NEVER reach parent payloads
    catalogFee: 50000,
    standardCatalogFee: 50000,
    catalogPrice: 50000,
    standardPrice: 50000,
    baseCatalogAmount: 50000,
    feeSource: 'ADMIN_CUSTOM',
    negotiatedReason: 'Sibling scholarship agreed with father',
    negotiatedNotes: 'Internal admin memo',
    discountAmount: 20000,
    discountPercent: 40,
    premiumAmount: 0,
    agreedFeeHistory: [{ previousFee: 50000, newFee: 30000 }],
    agreedByAdminName: 'Super Admin',
  };

  const sanitized = sanitizeFeeItemForParent(adminItem);
  assert.equal(sanitized.amount, 30000);
  assert.equal(sanitized.contractAmount, 30000);
  assert.equal(sanitized.programName, 'Python Core');
  for (const field of ADMIN_ONLY_PRICING_FIELDS) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(sanitized, field),
      false,
      `Parent payload leaked forbidden admin field: ${field}`
    );
  }
});

// =========================================================================
// PART 16.2 — Completed-Programme Exclusion, Pathway Isolation & Deduplication
// =========================================================================

test('16.2: Completed Programme A excluded while Active Programme B is billed', () => {
  const { parentPayableItems, excludedHistoricalCount } = resolveStudentCanonicalBillingItems({
    child: {
      id: 'stu_1',
      fullName: 'Tobi Ade',
      currentProgramId: 'prog_b',
      // Pathway array still lists old completed prog_a and upcoming prog_c — MUST NOT resurrect them as billable!
      selectedProgramIds: ['prog_a', 'prog_b', 'prog_c'],
      assignedProgramIds: ['prog_a', 'prog_b', 'prog_c'],
      enrolledPrograms: [
        {
          id: 'prog_a',
          programId: 'prog_a',
          name: 'Scratch Fundamentals',
          status: 'COMPLETED',
          completed: true,
          completedAt: '2026-08-01T00:00:00.000Z',
          parentAgreedFee: 25000,
        },
        {
          id: 'prog_b',
          programId: 'prog_b',
          name: 'Python Foundations',
          status: 'ACTIVE',
          parentAgreedFee: 40000,
          nextDueDate: '2027-02-01T00:00:00.000Z',
        },
        {
          id: 'prog_c',
          programId: 'prog_c',
          name: 'Web Engineering',
          status: 'UPCOMING',
          parentAgreedFee: 50000,
        },
      ],
    },
    programmeEnrollments: [],
    catalogLookup: emptyCatalogLookup,
    forParentResponse: true,
  });

  assert.equal(parentPayableItems.length, 1);
  assert.equal(parentPayableItems[0].programId, 'prog_b');
  assert.equal(parentPayableItems[0].amount, 40000);
  assert.equal(excludedHistoricalCount, 2);
  // Confirm parent response never leaks catalogFee / feeSource
  assert.equal(Object.prototype.hasOwnProperty.call(parentPayableItems[0], 'catalogFee'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parentPayableItems[0], 'feeSource'), false);
});

test('16.2: Duplicate programme_enrollments + embedded enrolledPrograms deduplicated cleanly', () => {
  const { parentPayableItems } = resolveStudentCanonicalBillingItems({
    child: {
      id: 'stu_2',
      fullName: 'Chidi Obi',
      enrolledPrograms: [
        {
          id: 'prog_py',
          programId: 'prog_py',
          name: 'Python Core',
          status: 'ACTIVE',
          parentAgreedFee: 35000,
        },
      ],
    },
    programmeEnrollments: [
      {
        id: 'enr_doc_1',
        studentId: 'stu_2',
        programId: 'prog_py',
        programName: 'Python Core',
        status: 'ACTIVE',
        parentAgreedFee: 35000,
      },
    ],
    catalogLookup: emptyCatalogLookup,
  });

  assert.equal(parentPayableItems.length, 1);
  assert.equal(parentPayableItems[0].amount, 35000);
});

test('16.2: Two independent active programmes for the same child are each billed once', () => {
  const { parentPayableItems } = resolveStudentCanonicalBillingItems({
    child: {
      id: 'stu_3',
      fullName: 'Amina Bello',
      enrolledPrograms: [
        { id: 'prog_1', programId: 'prog_1', name: 'Robotics Lab', status: 'ACTIVE', parentAgreedFee: 30000 },
        { id: 'prog_2', programId: 'prog_2', name: 'UI/UX Design', status: 'ACTIVE', parentAgreedFee: 25000 },
      ],
    },
    programmeEnrollments: [],
    catalogLookup: emptyCatalogLookup,
  });

  assert.equal(parentPayableItems.length, 2);
  const total = parentPayableItems.reduce((sum, i) => sum + i.amount, 0);
  assert.equal(total, 55000);
});

test('16.2: School-funded and complimentary enrolments never appear in parentPayableItems', () => {
  const { parentPayableItems, schoolSponsoredItems, complimentaryItems } = resolveStudentCanonicalBillingItems({
    child: {
      id: 'stu_4',
      fullName: 'Damilola',
      schoolId: 'sch_1',
      schoolName: 'Horizon Academy',
      enrolledPrograms: [
        {
          id: 'prog_school',
          programId: 'prog_school',
          name: 'School Digital Literacy',
          status: 'ACTIVE',
          billingResponsibility: 'SCHOOL_FUNDED',
          fee: 20000,
        },
        {
          id: 'prog_comp',
          programId: 'prog_comp',
          name: 'Weekend Coding Club',
          status: 'ACTIVE',
          billingResponsibility: 'COMPLIMENTARY',
          fee: 15000,
        },
        {
          id: 'prog_parent',
          programId: 'prog_parent',
          name: 'Private Python Tutoring',
          status: 'ACTIVE',
          billingResponsibility: 'PARENT_FUNDED',
          parentAgreedFee: 38000,
        },
      ],
    },
    programmeEnrollments: [],
    catalogLookup: emptyCatalogLookup,
  });

  assert.equal(parentPayableItems.length, 1);
  assert.equal(parentPayableItems[0].programId, 'prog_parent');
  assert.equal(parentPayableItems[0].amount, 38000);
  assert.equal(schoolSponsoredItems.length, 1);
  assert.equal(schoolSponsoredItems[0].programId, 'prog_school');
  assert.equal(complimentaryItems.length, 1);
  assert.equal(complimentaryItems[0].programId, 'prog_comp');
});

test('16.2: isNonBillableOrHistoricalProgramme excludes locked, upcoming, archived, reassigned, and completed items', () => {
  for (const status of ['COMPLETED', 'ARCHIVED', 'HISTORICAL', 'SUPERSEDED', 'REASSIGNED', 'UPCOMING', 'LOCKED', 'UNACTIVATED']) {
    assert.equal(
      isNonBillableOrHistoricalProgramme({ id: 'p1', status }),
      true,
      `Expected status ${status} to be excluded from billing`
    );
  }
  assert.equal(isNonBillableOrHistoricalProgramme({ id: 'p2', status: 'ACTIVE' }), false);
});

// =========================================================================
// PART 16.4 — Parent Dashboard Due Date & Status Resolution
// =========================================================================

test('16.4: Earliest upcoming payable due date skips paid items and returns null when unconfigured', () => {
  const earliest = resolveEarliestPayableDueDate([
    { status: 'PAID', amount: 0, nextDueDate: '2026-12-01T00:00:00.000Z' },
    { status: 'DUE', amount: 30000, nextDueDate: '2027-03-10T00:00:00.000Z' },
    { status: 'PARTIALLY_PAID', amount: 15000, nextDueDate: '2027-02-05T00:00:00.000Z' },
  ]);
  assert.equal(earliest, '2027-02-05T00:00:00.000Z');

  const unconfigured = resolveEarliestPayableDueDate([
    { status: 'DUE', amount: 30000, nextDueDate: null },
  ]);
  assert.equal(unconfigured, null);
});

test('16.4: Parent display status accurately classifies PAID, PARTIALLY_PAID, OVERDUE, UPCOMING, DUE_NOW', () => {
  assert.equal(
    resolveParentDisplayPaymentStatus({
      billingSource: 'PARENT_FUNDED',
      isPaid: true,
      remainingBalance: 0,
      amountPaid: 30000,
      rawStatus: 'PAID',
      nextDueDate: null,
    }),
    'PAID'
  );
  assert.equal(
    resolveParentDisplayPaymentStatus({
      billingSource: 'PARENT_FUNDED',
      isPaid: false,
      remainingBalance: 10000,
      amountPaid: 20000,
      rawStatus: 'PARTIALLY_PAID',
      nextDueDate: '2027-05-01T00:00:00.000Z',
    }),
    'PARTIALLY_PAID'
  );
  assert.equal(
    resolveParentDisplayPaymentStatus({
      billingSource: 'PARENT_FUNDED',
      isPaid: false,
      remainingBalance: 30000,
      amountPaid: 0,
      rawStatus: 'DUE',
      nextDueDate: '2020-01-01T00:00:00.000Z',
    }),
    'OVERDUE'
  );
  assert.equal(
    resolveParentDisplayPaymentStatus({
      billingSource: 'PARENT_FUNDED',
      isPaid: false,
      remainingBalance: 30000,
      amountPaid: 0,
      rawStatus: 'DUE',
      nextDueDate: '2099-01-01T00:00:00.000Z',
    }),
    'UPCOMING'
  );
  assert.equal(
    resolveParentDisplayPaymentStatus({
      billingSource: 'PARENT_FUNDED',
      isPaid: false,
      remainingBalance: 30000,
      amountPaid: 0,
      rawStatus: 'DUE',
      nextDueDate: null,
    }),
    'DUE_NOW'
  );
});

test('16.4: BillingCenter.tsx never attaches catalogFee or uses selectedProgramIds in parent fallback', () => {
  const src = readWorkspaceFile('src/pages/portal/BillingCenter.tsx');
  assert.doesNotMatch(src, /\.\.\.\(Array\.isArray\(child\.selectedProgramIds\)/);
  assert.doesNotMatch(src, /amountPaid:\s*Math\.max\(0,\s*epPaid\),\s*\n\s*catalogFee,/);
});

test('16.3: ParentLearningTracks initializes expandedNodes empty and uses student-scoped toggle key only', () => {
  const src = readWorkspaceFile('src/components/portal/ParentLearningTracks.tsx');
  assert.doesNotMatch(src, /expandedNodes\.has\(expandKey\)\s*\|\|\s*expandedNodes\.has\(p\.id\)/);
  assert.match(src, /const isExpanded = expandedNodes\.has\(expandKey\)/);
  assert.match(src, /View Current Pathway/);
  assert.match(src, /Previous Programmes/);
  assert.match(src, /Up Next in Pathway/);
});

test('16.5: Regression — mergeNonEmptyStudentDocs preserves non-empty tutor, programme, due date, and structured enrolledPrograms', async () => {
  const {
    mergeNonEmptyStudentDocs,
    resolveAuthoritativeNextDueDate,
    resolveCatalogProgramFee,
  } = await import('../api/_lib/parent-billing-resolver.ts');

  const primary = {
    id: 'child_1',
    fullName: 'Emeka',
    programTitle: 'Fullstack Web Development',
    tutorId: 'tutor_1',
    tutorName: 'Mr. David',
    nextDueDate: '2026-10-15T00:00:00.000Z',
    enrolledPrograms: [
      { id: 'prog_fs', programId: 'prog_fs', name: 'Fullstack Web Development', status: 'ACTIVE' },
    ],
  };
  const emptyMirror = {
    id: 'child_1',
    programTitle: '',
    tutorName: 'Unassigned',
    nextDueDate: null,
    enrolledPrograms: ['Fullstack Web Development'],
    tuitionFee: 0,
  };

  const merged = mergeNonEmptyStudentDocs(primary, emptyMirror);
  assert.equal(merged.programTitle, 'Fullstack Web Development');
  assert.equal(merged.tutorName, 'Mr. David');
  assert.equal(merged.nextDueDate, '2026-10-15T00:00:00.000Z');
  assert.equal(Array.isArray(merged.enrolledPrograms), true);
  assert.equal(typeof merged.enrolledPrograms[0], 'object');

  // Unpaid enrolment with configured nextDueDate still surfaces nextDueDate
  const resolvedDue = resolveAuthoritativeNextDueDate({
    record: { status: 'ACTIVE', paymentStatus: 'UNPAID', nextDueDate: '2026-11-01T00:00:00.000Z' },
    subscription: null,
    childFallback: null,
  });
  assert.equal(resolvedDue, '2026-11-01T00:00:00.000Z');

  // Private 1-on-1 mentorship fee must be resolved separately from public group fee
  const catalogProgram = {
    publicGroupPricing: { amount: 35000 },
    privateMentorshipPricing: { amount: 85000 },
  };
  assert.equal(resolveCatalogProgramFee(catalogProgram, 'PUBLIC_GROUP'), 35000);
  assert.equal(resolveCatalogProgramFee(catalogProgram, 'PRIVATE_MENTORSHIP'), 85000);
});
