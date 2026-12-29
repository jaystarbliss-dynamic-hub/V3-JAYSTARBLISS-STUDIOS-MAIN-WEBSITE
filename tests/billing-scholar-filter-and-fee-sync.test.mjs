import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractBestAccountContact,
  extractBestStudentName,
  getCanonicalStudentDedupKeys,
  hasStructuredEmbeddedEnrollments,
  isApprovedEnrollmentRequestForBilling,
  isApprovedIndependentScholarForBilling,
  isGhostOrNamelessStudentRecord,
  shouldSynthesizeActiveConfiguredProgramme,
} from '../api/_lib/billing-account-hygiene.ts';
import {
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveStudentCanonicalBillingItems,
} from '../api/_lib/parent-billing-resolver.ts';

test('Unapproved independent scholars (submitted, under_review, changes_requested, pending, rejected, restricted) are excluded from Billing', () => {
  const unapprovedCases = [
    {
      fullName: 'Adaeze Nwosu',
      email: 'adaeze@example.com',
      applicationStatus: 'submitted',
      status: 'PENDING_APPROVAL',
      accountStatus: 'RESTRICTED',
      onboardingManaged: true,
    },
    {
      fullName: 'Tunde Bello',
      email: 'tunde@example.com',
      applicationStatus: 'under_review',
      status: 'ACTIVE',
      onboardingManaged: true,
    },
    {
      fullName: 'Chidi Okafor',
      email: 'chidi@example.com',
      applicationStatus: 'changes_requested',
      onboardingManaged: true,
    },
    {
      fullName: 'Kemi Adeyemi',
      email: 'kemi@example.com',
      applicationStatus: 'rejected',
      status: 'REJECTED',
    },
    {
      fullName: 'Femi Ogunleye',
      email: 'femi@example.com',
      onboardingManaged: true,
      // Missing approved applicationStatus
      status: 'ACTIVE',
    },
    {
      fullName: 'Seyi Balogun',
      email: 'seyi@example.com',
      portalAccessStatus: 'restricted',
    },
    {
      fullName: 'Bola Musa',
      email: 'bola@example.com',
      deleted: true,
      applicationStatus: 'approved',
    },
  ];

  for (const rec of unapprovedCases) {
    assert.equal(
      isApprovedIndependentScholarForBilling(rec),
      false,
      `Expected unapproved scholar "${rec.fullName}" to be excluded from Billing`
    );
  }
});

test('Approved independent scholars (including those suspended only for billing arrears) ARE included with real contact info', () => {
  const approvedScholar = {
    fullName: 'Efua Akahomen',
    email: 'efua@example.com',
    phone: '09020511988',
    applicationStatus: 'approved',
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    onboardingManaged: true,
  };
  assert.equal(isApprovedIndependentScholarForBilling(approvedScholar), true);

  const overdueApprovedScholar = {
    fullName: 'Damilola Abiona',
    email: 'damilola@example.com',
    applicationStatus: 'approved',
    status: 'SUSPENDED',
    accountStatus: 'SUSPENDED',
  };
  assert.equal(isApprovedIndependentScholarForBilling(overdueApprovedScholar), true);

  const contact = extractBestAccountContact(approvedScholar, { isParentAccount: false });
  assert.equal(contact.email, 'efua@example.com');
  assert.equal(contact.phone, '09020511988');
});

test('Ghost / nameless stub docs and literal "Scholar" placeholders are rejected and cross-collection duplicates collapse cleanly', () => {
  const ghostStub = {
    pathwayStatus: 'CONFIGURED',
    selectedProgramIds: ['prog_dev_early'],
    agreedFee: 0,
  };
  assert.equal(isGhostOrNamelessStudentRecord(ghostStub), true);
  assert.equal(isApprovedIndependentScholarForBilling(ghostStub), false);
  assert.equal(extractBestStudentName(ghostStub), '');

  const literalScholarStub = {
    fullName: 'Scholar',
    status: 'ACTIVE',
  };
  assert.equal(isGhostOrNamelessStudentRecord(literalScholarStub), true);
  assert.equal(isApprovedIndependentScholarForBilling(literalScholarStub), false);

  // Enrollment requests that are PENDING or ghost are excluded
  assert.equal(isApprovedEnrollmentRequestForBilling({ studentName: 'Zainab', status: 'PENDING' }), false);
  assert.equal(isApprovedEnrollmentRequestForBilling({ studentName: 'Zainab', status: 'REJECTED' }), false);
  assert.equal(isApprovedEnrollmentRequestForBilling({ studentName: 'Zainab', status: 'APPROVED' }), true);

  // Cross-collection deduplication keys match across different doc IDs sharing firebaseUid or email
  const indKeys = getCanonicalStudentDedupKeys(
    { fullName: 'Stephen Okoh', firebaseUid: 'uid_stephen_1', email: 'Stephen@Example.com' },
    'ind_doc_1'
  );
  const stuKeys = getCanonicalStudentDedupKeys(
    { fullName: 'Stephen Okoh', uid: 'uid_stephen_1', studentEmail: 'stephen@example.com' },
    'stu_doc_99'
  );
  assert.ok(indKeys.some((k) => stuKeys.includes(k)), 'Expected cross-collection student docs to share a dedup key');
});

test('ANIEBIET UDOFIA scenario: string enrolledPrograms + configured stage resolves active billable programme, original ₦25,000 catalogue fee, and 2 Feb 2027 due date', () => {
  const zoeChild = {
    id: 'child_zoe',
    fullName: 'ZOE UDOFIA',
    parentId: 'parent_aniebiet',
    programId: 'prog_dev_early',
    currentBillableProgramId: 'prog_dev_early',
    programTitle: 'Developers — Early Stage',
    // Exactly what saveStudentPathwayConfiguration writes when no prior structured objects existed:
    enrolledPrograms: ['Developers — Early Stage'],
    selectedProgramIds: ['prog_dev_early'],
    deliveryType: 'PUBLIC_GROUP',
    feeAgreementSource: 'CATALOG_DEFAULT',
    nextDueDate: '2027-02-02',
    cycle: 'monthly',
  };

  assert.equal(hasStructuredEmbeddedEnrollments(zoeChild.enrolledPrograms), false);
  assert.equal(
    shouldSynthesizeActiveConfiguredProgramme({
      hadAnyStructuredExplicitEnrolment: false,
      childIsNonBillableOrHistorical: false,
      activeStageId: 'prog_dev_early',
      activeStageName: 'Developers — Early Stage',
      child: zoeChild,
    }),
    true
  );

  const resolved = resolveStudentCanonicalBillingItems({
    child: zoeChild,
    programmeEnrollments: [],
    subscriptionByEnrollmentId: new Map(),
    childSubscription: null,
    catalogLookup: (progId) => (progId === 'prog_dev_early' ? 25000 : 0),
    forParentResponse: false,
    now: new Date('2026-12-29T12:00:00Z'),
  });

  assert.equal(resolved.parentPayableItems.length, 1);
  assert.equal(resolved.parentPayableItems[0].programName, 'Developers — Early Stage');
  assert.equal(resolved.parentPayableItems[0].agreedFee, 25000);
  assert.equal(resolved.parentPayableItems[0].remainingBalance, 25000);
  assert.equal(resolved.parentPayableItems[0].feeSource, 'CATALOG_DEFAULT');
  assert.equal(resolved.parentPayableItems[0].isCustomAgreement, false);
  assert.equal(resolved.parentPayableItems[0].nextDueDate, '2027-02-02T00:00:00.000Z');

  const earliestDue = resolveEarliestPayableDueDate(
    resolved.parentPayableItems.map((p) => ({
      billingSource: p.billingSource,
      nextDueDate: p.nextDueDate,
      status: p.status,
      amount: p.remainingBalance,
    }))
  );
  assert.equal(earliestDue, '2027-02-02T00:00:00.000Z');
});

test('Completed older programme + newly configured active stage synthesizes ONLY the active stage, never resurrecting completed ones', () => {
  const childWithNewStage = {
    id: 'child_joanna',
    fullName: 'JOANNA UDOFIA',
    parentId: 'parent_aniebiet',
    programId: 'prog_predev_late',
    currentBillableProgramId: 'prog_predev_late',
    programTitle: 'Pre-Developers — Late Stage',
    completedProgramIds: ['prog_predev_early'],
    nextDueDate: '2027-02-02',
  };

  const oldCompletedEnrollment = {
    id: 'enr_old_1',
    programId: 'prog_predev_early',
    programTitle: 'Pre-Developers — Early Stage',
    enrollmentStatus: 'COMPLETED',
    isCompleted: true,
    agreedFee: 20000,
  };

  const resolved = resolveStudentCanonicalBillingItems({
    child: childWithNewStage,
    programmeEnrollments: [oldCompletedEnrollment],
    subscriptionByEnrollmentId: new Map(),
    childSubscription: null,
    catalogLookup: (progId) => (progId === 'prog_predev_late' ? 25000 : 20000),
    forParentResponse: false,
    now: new Date('2026-12-29T12:00:00Z'),
  });

  assert.equal(resolved.excludedHistoricalCount, 1);
  assert.equal(resolved.parentPayableItems.length, 1);
  assert.equal(resolved.parentPayableItems[0].programId, 'prog_predev_late');
  assert.equal(resolved.parentPayableItems[0].agreedFee, 25000);

  // If the child's current stage IS also completed, do NOT resurrect it
  const fullyCompletedChild = {
    ...childWithNewStage,
    completedProgramIds: ['prog_predev_early', 'prog_predev_late'],
  };
  const resolvedCompleted = resolveStudentCanonicalBillingItems({
    child: fullyCompletedChild,
    programmeEnrollments: [oldCompletedEnrollment],
    subscriptionByEnrollmentId: new Map(),
    childSubscription: null,
    catalogLookup: () => 25000,
    forParentResponse: false,
    now: new Date('2026-12-29T12:00:00Z'),
  });
  assert.equal(resolvedCompleted.parentPayableItems.length, 0);
});

test('Reverting from custom fee back to original configured catalogue fee (₦25,000) resolves ₦25,000 everywhere', () => {
  const catalogDefaultRecord = {
    feeAgreementSource: 'CATALOG_DEFAULT',
    agreedFeeSetByAdmin: false,
    agreedFee: 25000,
    tuitionFee: 25000,
    amount: 25000,
  };
  const res = resolveCanonicalProgrammeFee({
    record: catalogDefaultRecord,
    catalogFee: 25000,
    billingSource: 'PARENT_FUNDED',
  });
  assert.equal(res.agreedFee, 25000);
  assert.equal(res.feeSource, 'CATALOG_DEFAULT');
  assert.equal(res.isCustomAgreement, false);
});
