import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeParentBillingTotals,
  filterGenuinePendingParentEnrollmentRequests,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveEarliestPayableDueDate,
  resolveStudentCanonicalBillingItems,
} from '../api/_lib/parent-billing-resolver.ts';
import {
  buildStudentRenewalAlignmentPatch,
  dedupeAndFilterParentChildren,
  normalizeRenewalAlignmentDate,
  shouldAlignBillingSubscriptionRecord,
  shouldAlignProgrammeEnrollmentRecord,
  shouldSynthesizeActiveConfiguredProgramme,
} from '../api/_lib/billing-account-hygiene.ts';
import {
  isHistoricalOrNonBillableProgrammeEntry,
} from '../api/_lib/subscription-core.ts';

const readWorkspaceFile = (relPath) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

const emptyCatalogLookup = () => 0;

// =========================================================================
// 1. Two-Child Family Totals — Immune to Cumulative Paystack Sums & Fallback Prices
// =========================================================================

test('Two-child family: ₦35k + ₦25k = ₦60k agreed total (never leaks cumulative Paystack gateway totals)', () => {
  const feeItemsBothDue = [
    {
      id: 'child_1::tutor_1::dev_early',
      childId: 'child_1',
      programId: 'dev_early',
      programName: 'Developers — Early Stage',
      contractAmount: 35000,
      agreedFee: 35000,
      amount: 35000,
      amountPaid: 0,
      status: 'DUE',
    },
    {
      id: 'child_2::tutor_2::predev_late',
      childId: 'child_2',
      programId: 'predev_late',
      programName: 'Pre-Developers — Late Stage',
      contractAmount: 25000,
      agreedFee: 25000,
      amount: 25000,
      amountPaid: 0,
      status: 'DUE',
    },
  ];
  const totalsBothDue = computeParentBillingTotals(feeItemsBothDue);
  assert.equal(totalsBothDue.totalAgreedFees, 60000);
  assert.equal(totalsBothDue.totalAmountPaid, 0);
  assert.equal(totalsBothDue.totalOutstandingBalance, 60000);
  assert.equal(totalsBothDue.progressPercent, 0);

  // Child 1 paid (₦35k), Child 2 still due (₦25k)
  const feeItemsOnePaid = [
    {
      ...feeItemsBothDue[0],
      amount: 0,
      amountPaid: 35000,
      status: 'PAID',
    },
    feeItemsBothDue[1],
  ];
  const totalsOnePaid = computeParentBillingTotals(feeItemsOnePaid);
  assert.equal(totalsOnePaid.totalAgreedFees, 60000);
  assert.equal(totalsOnePaid.totalAmountPaid, 35000);
  assert.equal(totalsOnePaid.totalOutstandingBalance, 25000);
  assert.equal(totalsOnePaid.progressPercent, 58);

  // Both children paid (even if cumulative historical Paystack customerTotal was ₦105,786.81)
  const feeItemsBothPaid = [
    {
      ...feeItemsBothDue[0],
      amount: 0,
      amountPaid: 0, // Settled via nextDueDate / PAID status without per-period amountPaid counter
      status: 'PAID',
    },
    {
      ...feeItemsBothDue[1],
      amount: 0,
      amountPaid: 25000,
      status: 'PAID',
    },
  ];
  const totalsBothPaid = computeParentBillingTotals(feeItemsBothPaid);
  assert.equal(totalsBothPaid.totalAgreedFees, 60000);
  assert.equal(totalsBothPaid.totalAmountPaid, 60000);
  assert.equal(totalsBothPaid.totalOutstandingBalance, 0);
  assert.equal(totalsBothPaid.progressPercent, 100);
});

test('Two-child family: partial payment and zero/exempt child fee compute exact totals', () => {
  const partialTotals = computeParentBillingTotals([
    {
      id: 'c1::p1',
      childId: 'c1',
      contractAmount: 35000,
      amountPaid: 15000,
      amount: 20000,
      status: 'PARTIALLY_PAID',
    },
    {
      id: 'c2::p2',
      childId: 'c2',
      contractAmount: 25000,
      amountPaid: 25000,
      amount: 0,
      status: 'PAID',
    },
  ]);
  assert.equal(partialTotals.totalAgreedFees, 60000);
  assert.equal(partialTotals.totalAmountPaid, 40000);
  assert.equal(partialTotals.totalOutstandingBalance, 20000);
  assert.equal(partialTotals.progressPercent, 67);

  // Exempt / explicit zero agreed fee on sibling 2
  const exemptTotals = computeParentBillingTotals([
    {
      id: 'c1::p1',
      childId: 'c1',
      contractAmount: 35000,
      amountPaid: 0,
      amount: 35000,
      status: 'DUE',
    },
    {
      id: 'c2::p2',
      childId: 'c2',
      contractAmount: 0,
      amountPaid: 0,
      amount: 0,
      status: 'PAID',
    },
  ]);
  assert.equal(exemptTotals.totalAgreedFees, 35000);
  assert.equal(exemptTotals.totalAmountPaid, 0);
  assert.equal(exemptTotals.totalOutstandingBalance, 35000);

  // Empty active programmes returns strictly 0 (never falls back to historical Paystack sum)
  const emptyTotals = computeParentBillingTotals([]);
  assert.equal(emptyTotals.totalAgreedFees, 0);
  assert.equal(emptyTotals.totalAmountPaid, 0);
  assert.equal(emptyTotals.totalOutstandingBalance, 0);
  assert.equal(emptyTotals.progressPercent, 0);
});

// =========================================================================
// 2. Historical endDate vs Active Future nextDueDate & Completed Earlier Stages
// =========================================================================

test('Active child with legacy past endDate and future nextDueDate (2027-02-02) is NOT dropped into Fees & Billing (0)', () => {
  const nowMs = Date.parse('2026-12-30T10:00:00.000Z');
  const childWithRenewedDueDate = {
    id: 'child_1',
    fullName: 'Child One',
    programId: 'dev_early',
    programName: 'Developers — Early Stage',
    agreedFee: 35000,
    endDate: '2025-10-01T00:00:00.000Z', // stale cohort endDate from previous year
    nextDueDate: '2027-02-02T00:00:00.000Z', // renewed active access
    enrolledPrograms: ['Developers — Early Stage'],
  };

  assert.equal(
    isNonBillableOrHistoricalProgramme(childWithRenewedDueDate, {
      nowMs,
      child: childWithRenewedDueDate,
    }),
    false
  );
  assert.equal(
    isHistoricalOrNonBillableProgrammeEntry(childWithRenewedDueDate, [], [], new Date(nowMs)),
    false
  );
  assert.equal(
    shouldSynthesizeActiveConfiguredProgramme({
      child: childWithRenewedDueDate,
      hasActiveProgrammeEntries: false,
      hasStructuredEmbeddedProgrammes: false,
      childIsNonBillableOrHistorical: false,
      activeStageId: 'dev_early',
      activeProgramName: 'Developers — Early Stage',
      historicalDedupKeys: new Set(),
    }),
    true
  );
});

test('Child who completed an earlier stage but has an active current stage still synthesizes cleanly', () => {
  const nowMs = Date.parse('2026-12-30T10:00:00.000Z');
  const progressedChild = {
    id: 'child_2',
    fullName: 'Child Two',
    programId: 'predev_early', // legacy field still points to earlier completed stage
    currentBillableProgramId: 'predev_late',
    programName: 'Pre-Developers — Late Stage',
    selectedProgramIds: ['predev_early', 'predev_late'],
    completedProgramIds: ['predev_early'],
    agreedFee: 25000,
    nextDueDate: '2027-02-02T00:00:00.000Z',
  };

  assert.equal(
    isNonBillableOrHistoricalProgramme(progressedChild, {
      nowMs,
      child: progressedChild,
    }),
    false
  );
  assert.equal(
    shouldSynthesizeActiveConfiguredProgramme({
      child: progressedChild,
      hasActiveProgrammeEntries: false,
      hasStructuredEmbeddedProgrammes: false,
      childIsNonBillableOrHistorical: false,
      activeStageId: 'predev_late',
      activeProgramName: 'Pre-Developers — Late Stage',
      historicalDedupKeys: new Set(['pid:predev_early', 'id:predev_early']),
    }),
    true
  );
});

test('Canonical resolver keeps both enrolled siblings and deduplicates programme_enrollments + embedded entries cleanly', () => {
  const nowMs = Date.parse('2026-12-30T10:00:00.000Z');
  const child1 = {
    id: 'child_1',
    fullName: 'Learner Alpha',
    programId: 'dev_early',
    programName: 'Developers — Early Stage',
    parentAgreedFee: 35000,
    feeSource: 'ADMIN_CUSTOM',
    nextDueDate: '2027-02-02T00:00:00.000Z',
    paymentStatus: 'PAID',
    tutorName: 'Tutor One',
    enrolledPrograms: [
      {
        id: 'dev_early',
        programId: 'dev_early',
        name: 'Developers — Early Stage',
        agreedFee: 35000,
        status: 'active',
        nextDueDate: '2027-02-02T00:00:00.000Z',
      },
    ],
  };
  const child2 = {
    id: 'child_2',
    fullName: 'Learner Beta',
    programId: 'predev_late',
    programName: 'Pre-Developers — Late Stage',
    parentAgreedFee: 25000,
    feeSource: 'ADMIN_CUSTOM',
    nextDueDate: '2027-02-02T00:00:00.000Z',
    paymentStatus: 'PAID',
    tutorName: 'Tutor Two',
  };

  const res1 = resolveStudentCanonicalBillingItems({
    child: child1,
    programmeEnrollments: [
      {
        id: 'pe_1',
        studentId: 'child_1',
        programId: 'dev_early',
        programTitle: 'Developers — Early Stage',
        approvedFee: 35000,
        parentAgreedFee: 35000,
        amountPaid: 35000,
        remainingBalance: 0,
        paymentStatus: 'paid',
        enrollmentStatus: 'active',
        nextDueDate: '2027-02-02T00:00:00.000Z',
      },
    ],
    catalogLookup: emptyCatalogLookup,
    now: new Date(nowMs),
  });

  const res2 = resolveStudentCanonicalBillingItems({
    child: child2,
    programmeEnrollments: [],
    catalogLookup: emptyCatalogLookup,
    now: new Date(nowMs),
  });

  // Child 1 should have exactly 1 deduplicated item (not 2) at ₦35,000
  assert.equal(res1.parentPayableItems.length, 1);
  assert.equal(res1.parentPayableItems[0].contractAmount, 35000);
  // Child 2 should have exactly 1 active item at ₦25,000
  assert.equal(res2.parentPayableItems.length, 1);
  assert.equal(res2.parentPayableItems[0].contractAmount, 25000);

  const combinedTotals = computeParentBillingTotals([
    res1.parentPayableItems[0],
    res2.parentPayableItems[0],
  ]);
  assert.equal(combinedTotals.totalAgreedFees, 60000);
  assert.equal(combinedTotals.totalAmountPaid, 60000);
  assert.equal(combinedTotals.totalOutstandingBalance, 0);
});

// =========================================================================
// 3. Pending Enrollment Request Filtering — No Stale Pending Requests for Enrolled Children
// =========================================================================

test('filterGenuinePendingParentEnrollmentRequests excludes stale pending requests for already-enrolled children while retaining genuine new requests', () => {
  const linkedChildren = [
    {
      id: 'stu_1',
      fullName: 'Learner Alpha',
      programId: 'dev_early',
      programName: 'Developers — Early Stage',
      status: 'active',
    },
    {
      id: 'stu_2',
      fullName: 'Learner Beta',
      programId: 'predev_late',
      programName: 'Pre-Developers — Late Stage',
      enrollmentRequestId: 'req_linked_id',
      status: 'active',
    },
  ];

  const requests = [
    // Stale pending request matching already-enrolled child by name (different case/extra spaces)
    {
      id: 'req_stale_by_name',
      studentName: '  learner   beta ',
      plan: 'Pre-Developers — Late Stage',
      status: 'pending',
    },
    // Stale pending request linked directly via enrollmentRequestId
    {
      id: 'req_linked_id',
      studentName: 'Different Alias',
      plan: 'Pre-Developers — Late Stage',
      status: 'pending',
    },
    // Already approved request
    {
      id: 'req_already_approved',
      studentName: 'Learner Gamma',
      plan: 'Foundations',
      status: 'approved',
    },
    // Genuine pending request for a brand-new unlinked third child
    {
      id: 'req_genuine_new_child',
      studentName: 'Learner Delta',
      plan: 'Pre-Developers — Early Stage',
      status: 'pending',
    },
    // Explicit additional-programme request for an existing child into a DIFFERENT programme
    {
      id: 'req_explicit_additional_prog',
      studentId: 'stu_1',
      studentName: 'Learner Alpha',
      requestType: 'additional_programme',
      programId: 'robotics_101',
      plan: 'Robotics Lab',
      status: 'pending',
    },
  ];

  const genuine = filterGenuinePendingParentEnrollmentRequests({
    requests,
    linkedChildren,
  });

  const ids = genuine.map((r) => r.id).sort();
  assert.deepEqual(ids, ['req_explicit_additional_prog', 'req_genuine_new_child']);
});

test('mergeNonEmptyStudentDocs preserves agreedFee and nextDueDate when merging sparse students doc with rich individualStudents doc', () => {
  const sparseStudentDoc = {
    id: 'stu_2',
    fullName: 'Learner Beta',
    parentId: 'parent_1',
    agreedFee: 25000,
    programName: 'Pre-Developers — Late Stage',
    nextDueDate: '2027-02-02T00:00:00.000Z',
  };
  const incomingWithBlanks = {
    id: 'stu_2',
    fullName: 'Learner Beta',
    parentId: 'parent_1',
    agreedFee: 0,
    programName: '',
    nextDueDate: null,
    tutorName: 'Academy Tutor',
  };
  const merged = mergeNonEmptyStudentDocs(sparseStudentDoc, incomingWithBlanks);
  assert.equal(merged.agreedFee, 25000);
  assert.equal(merged.programName, 'Pre-Developers — Late Stage');
  assert.equal(merged.nextDueDate, '2027-02-02T00:00:00.000Z');
  assert.equal(merged.tutorName, 'Academy Tutor');
});

// =========================================================================
// 4. Cross-File Architectural Parity Guards
// =========================================================================

test('UI & Backend parity guards: no standardPlans[0] fallback in parent pending enrollments, no verifiedPaidSum fallback for parents, no parentAssignedBase contamination', () => {
  const billingCenterSrc = readWorkspaceFile('src/pages/portal/BillingCenter.tsx');
  const parentDashboardSrc = readWorkspaceFile('src/pages/portal/ParentDashboard.tsx');
  const billingDataSrc = readWorkspaceFile('netlify/functions/billing-data.ts');
  const clientBillingSrc = readWorkspaceFile('src/lib/billing.ts');
  const billingAdminSrc = readWorkspaceFile('netlify/functions/billing-admin.ts');
  const fallbackAdminSrc = readWorkspaceFile('src/lib/billingFirestoreFallback.ts');
  const reconSrc = readWorkspaceFile('api/_lib/payment-reconciliation.ts');

  // BillingCenter uses canonical parent totals & pending enrollment filter
  assert.match(billingCenterSrc, /computeParentBillingTotals\(parentFeeItems\)/);
  assert.match(billingCenterSrc, /filterGenuinePendingParentEnrollmentRequests/);
  assert.doesNotMatch(
    billingCenterSrc,
    /standardPlans\.find\(p => p\.name === req\.plan\) \|\| standardPlans\[0\]/,
    'Pending enrollment requests must never fall back to standardPlans[0] (₦45,000)'
  );

  // ParentDashboard uses canonical pending enrollment filter
  assert.match(parentDashboardSrc, /filterGenuinePendingParentEnrollmentRequests/);

  // billing-data & src/lib/billing filter enrollments and do not contaminate per-child fees with parentAssignedBase
  assert.match(billingDataSrc, /filterGenuinePendingParentEnrollmentRequests/);
  assert.match(billingDataSrc, /computeParentBillingTotals/);
  assert.doesNotMatch(billingDataSrc, /parentAssignedBase > 0/);
  assert.match(clientBillingSrc, /filterGenuinePendingParentEnrollmentRequests/);
  assert.match(clientBillingSrc, /mergeNonEmptyStudentDocs/);
  assert.doesNotMatch(clientBillingSrc, /parentAssignedBase > 0/);

  // Admin & fallback parent child discovery check all parent linkage fields
  assert.match(billingAdminSrc, /where\("parentUserId", "==", parentUid\)/);
  assert.match(billingAdminSrc, /where\("guardianId", "==", parentUid\)/);
  assert.match(fallbackAdminSrc, /where\('parentUserId', '==', parentUid\)/);
  assert.match(fallbackAdminSrc, /where\('guardianId', '==', parentUid\)/);

  // Reconciliation preserves per-child agreed fee on multi-item checkouts
  assert.match(reconSrc, /const childContractAmt = Number/);
});

// =========================================================================
// 5. Ghost / Nameless Stub Elimination & Cross-Collection Deduplication
// =========================================================================

test('dedupeAndFilterParentChildren strictly rejects nameless ghost student stubs so a 2-child family never shows a 3rd "Student / Standard" row', () => {
  const candidates = [
    {
      docId: 'child_a',
      sourceCollection: 'individualStudents',
      data: {
        fullName: 'Learner Alpha',
        grade: 'Grade 7',
        parentId: 'parent_1',
        programId: 'dev_early',
        programName: 'Developers — Early Stage',
        tutorName: 'Academy Tutor',
        agreedFee: 35000,
        paymentStatus: 'PAID',
        remainingBalance: 0,
        paidThrough: '2027-02-01T09:00:00.000Z',
        nextDueDate: '2027-02-01T09:00:00.000Z',
      },
    },
    {
      docId: 'child_b',
      sourceCollection: 'individualStudents',
      data: {
        fullName: 'Learner Beta',
        grade: 'Grade 5',
        parentId: 'parent_1',
        programId: 'predev_late',
        programName: 'Pre-Developers — Late Stage',
        tutorName: 'Academy Tutor',
        agreedFee: 25000,
        paymentStatus: 'PAID',
        remainingBalance: 0,
        paidThrough: '2027-02-01T09:00:00.000Z',
        nextDueDate: '2027-02-01T09:00:00.000Z',
      },
    },
    {
      // Nameless mirror stub doc containing only stale billing metadata (no fullName/name/grade)
      docId: 'orphan_uid_mirror_stub',
      sourceCollection: 'students',
      allowExplicitLinkFallback: true,
      data: {
        parentId: 'parent_1',
        programId: 'dev_early',
        programName: 'Developers — Early Stage',
        tutorName: 'Academy Tutor',
        agreedFee: 35000,
        remainingBalance: 35000,
        paymentStatus: 'UNPAID',
        nextDueDate: '2026-12-29T00:00:00.000Z',
      },
    },
    {
      // Placeholder literal "Student" stub with no real human name
      docId: 'placeholder_student_stub',
      sourceCollection: 'students',
      allowExplicitLinkFallback: true,
      data: {
        fullName: 'Student',
        parentId: 'parent_1',
        agreedFee: 35000,
      },
    },
  ];

  const verified = dedupeAndFilterParentChildren(candidates, {
    parentUid: 'parent_1',
    parentEmail: 'parent@example.com',
    mergeDocs: mergeNonEmptyStudentDocs,
  });

  assert.equal(verified.length, 2, 'Only the 2 real named children should survive');
  assert.deepEqual(
    verified.map((c) => c.fullName).sort(),
    ['Learner Alpha', 'Learner Beta']
  );
  assert.equal(
    verified.reduce((sum, c) => sum + Number(c.remainingBalance || 0), 0),
    0,
    'Ghost stub balance (₦35,000) must not leak into family payable balance'
  );
});

test('dedupeAndFilterParentChildren collapses cross-collection students + individualStudents copies sharing firebaseUid or same-parent name', () => {
  const candidates = [
    {
      docId: 'std_doc_legacy',
      sourceCollection: 'students',
      data: {
        fullName: 'Learner Alpha',
        firebaseUid: 'fb_uid_alpha',
        parentId: 'parent_1',
        grade: 'Grade 7',
        agreedFee: 35000,
      },
    },
    {
      docId: 'ind_doc_primary',
      sourceCollection: 'individualStudents',
      data: {
        fullName: 'Learner Alpha',
        firebaseUid: 'fb_uid_alpha',
        parentId: 'parent_1',
        paymentStatus: 'PAID',
        remainingBalance: 0,
        paidThrough: '2027-02-01T09:00:00.000Z',
        nextDueDate: '2027-02-01T09:00:00.000Z',
      },
    },
  ];

  const verified = dedupeAndFilterParentChildren(candidates, {
    parentUid: 'parent_1',
    mergeDocs: mergeNonEmptyStudentDocs,
  });

  assert.equal(verified.length, 1);
  assert.equal(verified[0].fullName, 'Learner Alpha');
  assert.equal(verified[0].grade, 'Grade 7');
  assert.equal(verified[0].agreedFee, 35000);
  assert.equal(verified[0].paymentStatus, 'PAID');
  assert.ok(verified[0]._docAliases.includes('std_doc_legacy'));
  assert.ok(verified[0]._docAliases.includes('ind_doc_primary'));
  assert.ok(verified[0]._docAliases.includes('fb_uid_alpha'));
});

test('resolveEarliestPayableDueDate returns configured next renewal date even when all children are PAID (₦0 outstanding)', () => {
  const earliest = resolveEarliestPayableDueDate([
    {
      billingSource: 'PARENT_FUNDED',
      nextDueDate: '2027-02-01T09:00:00.000Z',
      status: 'PAID',
      amount: 0,
    },
    {
      billingSource: 'PARENT_FUNDED',
      nextDueDate: '2027-02-02T09:00:00.000Z',
      status: 'PAID',
      amount: 0,
    },
  ]);

  assert.equal(earliest, '2027-02-01T09:00:00.000Z');
});

// =========================================================================
// 6. Renewal Cycle Alignment (Paid Through 1 Feb 2027) Pure Logic
// =========================================================================

test('normalizeRenewalAlignmentDate produces timezone-safe 09:00 UTC ISO timestamp for YYYY-MM-DD', () => {
  assert.equal(normalizeRenewalAlignmentDate('2027-02-01'), '2027-02-01T09:00:00.000Z');
  assert.equal(normalizeRenewalAlignmentDate('not-a-date'), null);
  assert.equal(normalizeRenewalAlignmentDate('2027-02-31'), null);
});

test('buildStudentRenewalAlignmentPatch marks real active learners PAID through 2027-02-01, preserves agreed fees, and skips ghost stubs & school-funded learners', () => {
  const targetIso = '2027-02-01T09:00:00.000Z';
  const nowIso = '2026-12-30T15:00:00.000Z';

  // Real active learner with overdue status and custom agreed fee
  const realLearner = {
    fullName: 'Learner Alpha',
    parentId: 'parent_1',
    programId: 'dev_early',
    programName: 'Developers — Early Stage',
    agreedFee: 35000,
    status: 'OVERDUE',
    paymentStatus: 'UNPAID',
    remainingBalance: 35000,
    enrolledPrograms: [
      {
        programId: 'dev_early',
        programName: 'Developers — Early Stage',
        agreedFee: 35000,
        status: 'ACTIVE',
        paymentStatus: 'UNPAID',
        remainingBalance: 35000,
      },
      {
        programId: 'old_completed',
        programName: 'Legacy Foundation',
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        remainingBalance: 0,
      },
    ],
  };

  const res = buildStudentRenewalAlignmentPatch(realLearner, targetIso, 'superadmin_1', nowIso);
  assert.equal(res.skip, false);
  if (!res.skip) {
    assert.equal(res.patch.paymentStatus, 'PAID');
    assert.equal(res.patch.status, 'ACTIVE');
    assert.equal(res.patch.remainingBalance, 0);
    assert.equal(res.patch.paidThrough, targetIso);
    assert.equal(res.patch.nextDueDate, targetIso);
    // Must NEVER overwrite configured agreedFee on the student doc
    assert.equal('agreedFee' in res.patch, false);
    assert.equal(res.patch.enrolledPrograms[0].agreedFee, 35000);
    assert.equal(res.patch.enrolledPrograms[0].paymentStatus, 'PAID');
    assert.equal(res.patch.enrolledPrograms[0].remainingBalance, 0);
    assert.equal(res.patch.enrolledPrograms[0].nextDueDate, targetIso);
    // Historical completed entry untouched
    assert.equal(res.patch.enrolledPrograms[1].status, 'COMPLETED');
  }

  // Nameless ghost stub must be strictly skipped
  const ghostRes = buildStudentRenewalAlignmentPatch(
    { parentId: 'parent_1', programName: 'Developers — Early Stage', agreedFee: 35000 },
    targetIso,
    'superadmin_1',
    nowIso
  );
  assert.deepEqual(ghostRes, { skip: true, reason: 'ghost_or_nameless' });

  // Pure school-funded learner must be skipped
  const schoolRes = buildStudentRenewalAlignmentPatch(
    { fullName: 'School Learner', schoolId: 'sch_1', programName: 'STEM Track' },
    targetIso,
    'superadmin_1',
    nowIso
  );
  assert.deepEqual(schoolRes, { skip: true, reason: 'school_funded' });

  // Enrollment & subscription filters skip school-funded & historical records
  assert.equal(shouldAlignProgrammeEnrollmentRecord({ status: 'ACTIVE', billingSource: 'PARENT_FUNDED', approvedFee: 25000 }), true);
  assert.equal(shouldAlignProgrammeEnrollmentRecord({ status: 'ACTIVE', billingSource: 'SCHOOL_FUNDED' }), false);
  assert.equal(shouldAlignProgrammeEnrollmentRecord({ status: 'COMPLETED', billingSource: 'PARENT_FUNDED' }), false);
  assert.equal(shouldAlignBillingSubscriptionRecord({ status: 'OVERDUE', accountType: 'PARENT', billingResponsibility: 'PARENT_FUNDED' }), true);
  assert.equal(shouldAlignBillingSubscriptionRecord({ status: 'OVERDUE', accountType: 'SCHOOL', billingResponsibility: 'SCHOOL_FUNDED' }), false);
});

test('Architectural guards: all 4 parent child loaders use dedupeAndFilterParentChildren, payment reconciliation guards doc existence, and align_active_billing_cycle is wired end-to-end', () => {
  const billingAdminSrc = readWorkspaceFile('netlify/functions/billing-admin.ts');
  const fallbackAdminSrc = readWorkspaceFile('src/lib/billingFirestoreFallback.ts');
  const billingDataSrc = readWorkspaceFile('netlify/functions/billing-data.ts');
  const clientBillingSrc = readWorkspaceFile('src/lib/billing.ts');
  const reconSrc = readWorkspaceFile('api/_lib/payment-reconciliation.ts');
  const workspaceSrc = readWorkspaceFile('src/components/admin/billing/ParentAccountWorkspace.tsx');
  const adminBillingPageSrc = readWorkspaceFile('src/pages/admin/AdminBilling.tsx');

  // Canonical child hygiene across all 4 parent loaders
  assert.match(billingAdminSrc, /dedupeAndFilterParentChildren\(/);
  assert.match(fallbackAdminSrc, /dedupeAndFilterParentChildren\(/);
  assert.match(billingDataSrc, /dedupeAndFilterParentChildren\(/);
  assert.match(clientBillingSrc, /dedupeAndFilterParentChildren\(/);

  // Payment reconciliation checks doc existence before writing mirror student docs
  assert.match(reconSrc, /indExistsSnap\.exists/);
  assert.match(reconSrc, /stdExistsSnap\.exists/);

  // Earliest Next Payment Due parity in fallback + ParentAccountWorkspace
  assert.match(fallbackAdminSrc, /billingStatus:[\s\S]*?earliestNextDueDate,/);
  assert.match(workspaceSrc, /details\?\.earliestNextDueDate/);

  // Align Billing Cycle wired in server, fallback, and AdminBilling UI
  assert.match(billingAdminSrc, /action === "align_active_billing_cycle"/);
  assert.match(fallbackAdminSrc, /action === 'align_active_billing_cycle'/);
  assert.match(adminBillingPageSrc, /action: 'align_active_billing_cycle'/);
  assert.match(adminBillingPageSrc, /Align Billing Cycle/);
});

