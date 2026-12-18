import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  classifyProgrammeBillingSource,
  computeParentPayableSummary,
  doesStudentDocBelongToParentStrict,
  isPaymentVisibleInParentHistory,
  isPaymentVisibleInSchoolHistory,
  isSchoolStudentRecord,
  isValidHttpUrl,
} from '../api/_lib/billing-responsibility.ts';
import { buildFamilyLinkUpdatePlan } from '../src/lib/familyLinkingPlanner.ts';

test('School student linked to parent keeps core programmes SCHOOL_FUNDED and never transfers dues to parent', () => {
  const schoolStudent = {
    id: 'std-sch-1',
    fullName: 'Abduljabbar Adeniyi',
    studentType: 'school',
    registrationType: 'school',
    schoolId: 'sch-sapphire',
    schoolName: 'Sapphire Explorer Montessori School',
    parentId: 'parent-aminat',
    parentUid: 'parent-aminat',
    programId: 'prog-school-core',
    programName: 'School Robotics & Coding',
    tuitionFee: 75000,
  };

  assert.equal(isSchoolStudentRecord(schoolStudent), true);
  assert.equal(classifyProgrammeBillingSource(null, schoolStudent), 'SCHOOL_FUNDED');
  assert.equal(
    classifyProgrammeBillingSource(
      { programId: 'prog-school-core', title: 'School Robotics & Coding' },
      schoolStudent
    ),
    'SCHOOL_FUNDED'
  );

  const linkPlan = buildFamilyLinkUpdatePlan({
    learner: schoolStudent,
    parent: { uid: 'parent-aminat', fullName: 'Aminat', email: 'aminat@example.com' },
  });
  assert.equal(linkPlan.learnerScope, 'SCHOOL');
  assert.equal(linkPlan.learnerPatch.billingResponsibility, 'SCHOOL_FUNDED');
  assert.equal(linkPlan.learnerPatch.schoolId, 'sch-sapphire');
  assert.equal(linkPlan.shouldTransferOpenEnrollmentsToParent, false);
});

test('School student with additional parent-selected programme separates SCHOOL_FUNDED vs PARENT_FUNDED cleanly', () => {
  const schoolStudent = {
    id: 'std-sch-2',
    studentType: 'school',
    registrationType: 'school',
    schoolId: 'sch-sapphire',
    schoolName: 'Sapphire Explorer Montessori School',
    parentId: 'parent-aminat',
  };

  const schoolProg = { programId: 'prog-a', title: 'Core School Track' };
  const parentExtraProg = {
    programId: 'prog-b',
    title: 'Weekend Coding Lab',
    billingResponsibility: 'PARENT_FUNDED',
    parentSelected: true,
    source: 'parent_enrollment',
  };

  assert.equal(classifyProgrammeBillingSource(schoolProg, schoolStudent), 'SCHOOL_FUNDED');
  assert.equal(classifyProgrammeBillingSource(parentExtraProg, schoolStudent), 'PARENT_FUNDED');

  const summary = computeParentPayableSummary(
    [
      {
        childId: 'std-sch-2',
        programmes: [
          { id: 'prog-a', billingSource: 'SCHOOL_FUNDED', feeAmount: 80000, remainingBalance: 80000 },
          { id: 'prog-b', billingSource: 'PARENT_FUNDED', feeAmount: 45000, remainingBalance: 45000 },
        ],
      },
      {
        childId: 'std-priv-1',
        programmes: [
          { id: 'prog-c', billingSource: 'PARENT_FUNDED', feeAmount: 50000, remainingBalance: 30000 },
          { id: 'prog-free', billingSource: 'COMPLIMENTARY', feeAmount: 20000, remainingBalance: 20000 },
        ],
      },
      {
        childId: 'std-sch-3',
        programmes: [
          { id: 'prog-d', billingSource: 'SCHOOL_FUNDED', feeAmount: 60000, remainingBalance: 60000 },
        ],
      },
    ],
    ['std-sch-2', 'std-sch-3']
  );

  assert.equal(summary.totalParentPayable, 75000);
  assert.equal(summary.selectedTotalPayable, 45000);
  assert.equal(summary.schoolSponsoredCount, 2);
  assert.equal(summary.parentFundedCount, 2);
  assert.deepEqual(summary.eligibleChildIds.sort(), ['std-priv-1', 'std-sch-2'].sort());
});

test('Payment histories stay strictly separated between school and parent billing', () => {
  const childIds = new Set(['std-sch-1', 'std-priv-1']);

  const schoolPayment = {
    id: 'pay-school-1',
    targetType: 'SCHOOL',
    schoolId: 'sch-sapphire',
    studentId: 'std-sch-1',
    billingResponsibility: 'SCHOOL',
    amount: 120000,
  };
  const legacySchoolPayment = {
    id: 'pay-school-2',
    schoolId: 'sch-sapphire',
    studentId: 'std-sch-1',
    amount: 90000,
  };
  const parentPayment = {
    id: 'pay-parent-1',
    targetType: 'PARENT',
    parentId: 'parent-aminat',
    studentId: 'std-sch-1',
    billingResponsibility: 'PARENT',
    schoolId: null,
    amount: 45000,
  };
  const unrelatedSelfPayment = {
    id: 'pay-self-1',
    billingResponsibility: 'STUDENT_SELF_FUNDED',
    studentId: 'std-priv-1',
    amount: 25000,
  };

  assert.equal(isPaymentVisibleInParentHistory(schoolPayment, { parentUid: 'parent-aminat', childIds }), false);
  assert.equal(isPaymentVisibleInParentHistory(legacySchoolPayment, { parentUid: 'parent-aminat', childIds }), false);
  assert.equal(isPaymentVisibleInParentHistory(unrelatedSelfPayment, { parentUid: 'parent-aminat', childIds }), false);
  assert.equal(isPaymentVisibleInParentHistory(parentPayment, { parentUid: 'parent-aminat', childIds }), true);

  assert.equal(isPaymentVisibleInSchoolHistory(schoolPayment, 'sch-sapphire'), true);
  assert.equal(isPaymentVisibleInSchoolHistory(parentPayment, 'sch-sapphire'), false);
  assert.equal(isPaymentVisibleInSchoolHistory(unrelatedSelfPayment, 'sch-sapphire'), false);
});

test('Strict ownership helper rejects conflicting parent UIDs and deleted records', () => {
  assert.equal(doesStudentDocBelongToParentStrict({ parentId: 'parent-a', status: 'ACTIVE' }, 'parent-a'), true);
  assert.equal(doesStudentDocBelongToParentStrict({ parentId: 'parent-b', status: 'ACTIVE' }, 'parent-a'), false);
  assert.equal(doesStudentDocBelongToParentStrict({ parentId: 'parent-a', parentUid: 'parent-b' }, 'parent-a'), false);
  assert.equal(doesStudentDocBelongToParentStrict({ parentId: 'parent-a', status: 'DELETED' }, 'parent-a'), false);
  assert.equal(doesStudentDocBelongToParentStrict({ parentEmail: 'parent@example.com' }, 'parent-a'), false);
});

test('Proof URL validator allows safe http/https URLs and empty values only', () => {
  assert.equal(isValidHttpUrl(''), true);
  assert.equal(isValidHttpUrl('https://storage.example.com/receipt.pdf'), true);
  assert.equal(isValidHttpUrl('http://example.com/proof.png'), true);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpUrl('not-a-url'), false);
});

test('Backend & Admin UI wiring safeguards are present for school/parent billing separation and batch manual payment', () => {
  const billingAdminSrc = fs.readFileSync(path.resolve('netlify/functions/billing-admin.ts'), 'utf8');
  const billingDataSrc = fs.readFileSync(path.resolve('netlify/functions/billing-data.ts'), 'utf8');
  const paystackInitSrc = fs.readFileSync(path.resolve('netlify/functions/paystack-initialize.ts'), 'utf8');
  const familyLinkingSrc = fs.readFileSync(path.resolve('src/lib/familyLinkingService.ts'), 'utf8');
  const adminLayoutSrc = fs.readFileSync(path.resolve('src/components/admin/AdminLayout.tsx'), 'utf8');

  assert.match(billingAdminSrc, /action === "get_account_billing_details"/);
  assert.match(billingAdminSrc, /action === "record_manual_payment_batch"/);
  assert.match(billingAdminSrc, /SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING/);
  assert.match(billingAdminSrc, /CHILD_NOT_LINKED_TO_PARENT/);
  assert.match(billingDataSrc, /schoolSponsoredItems/);
  assert.match(billingDataSrc, /isPaymentVisibleInParentHistory/);
  assert.match(paystackInitSrc, /SCHOOL_FUNDED_PROGRAMME/);
  assert.match(paystackInitSrc, /doesStudentDocBelongToParentStrict/);
  assert.match(familyLinkingSrc, /explicitSource === 'SCHOOL_FUNDED'/);
  assert.match(adminLayoutSrc, /\/admin\/billing\?view=subscriptions/);
});

test('Regression guards for Guardrails details inspector, Family Accounts school children, and safe search', () => {
  const billingAdminSrc = fs.readFileSync(path.resolve('netlify/functions/billing-admin.ts'), 'utf8');
  const fallbackSrc = fs.readFileSync(path.resolve('src/lib/billingFirestoreFallback.ts'), 'utf8');
  const adminBillingSrc = fs.readFileSync(path.resolve('src/pages/admin/AdminBilling.tsx'), 'utf8');
  const linkingPanelSrc = fs.readFileSync(path.resolve('src/components/admin/AdminFamilyLinkingPanel.tsx'), 'utf8');

  // Must never pass string nowIso into isRestrictionActiveAt (expects Date)
  assert.doesNotMatch(billingAdminSrc, /isRestrictionActiveAt\([^)]*nowIso\)/);

  // Client fallback must support both get_account_billing_details and record_manual_payment_batch
  assert.match(fallbackSrc, /action === 'get_account_billing_details'/);
  assert.match(fallbackSrc, /action === 'record_manual_payment_batch'/);
  assert.match(fallbackSrc, /School-sponsored programmes must be billed under School Billing/);

  // AdminBilling must include explicitly linked school children without adding school tuition to parent total
  assert.match(adminBillingSrc, /hasExplicitParentUid/);
  assert.match(adminBillingSrc, /if \(!student\.isSchoolStudent\) \{\s*grp\.totalBilled \+= Number\(student\.amount \|\| 0\);/);
  assert.match(adminBillingSrc, /School-Sponsored/);
  assert.match(adminBillingSrc, /Billed to School \(₦0 Parent Due\)/);
  assert.match(adminBillingSrc, /normalizePlanText/);

  // Search predicates must never call .toLowerCase() directly on potentially non-string fields
  assert.doesNotMatch(adminBillingSrc, /c\.plan && c\.plan\.toLowerCase\(\)/);
  assert.doesNotMatch(adminBillingSrc, /g\.parentName\.toLowerCase\(\)/);
  assert.doesNotMatch(linkingPanelSrc, /\bp\.fullName\.toLowerCase\(\)/);
  assert.doesNotMatch(linkingPanelSrc, /\bl\.fullName\.toLowerCase\(\)/);
});

