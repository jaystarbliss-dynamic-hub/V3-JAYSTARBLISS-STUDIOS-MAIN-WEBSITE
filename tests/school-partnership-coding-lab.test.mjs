import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeSchoolProgrammeRecord,
  isSchoolBillingEntitledForOperations,
  resolveSchoolCodingLabEligibility,
  expandCanonicalClassRangeString,
  doesProgrammeCoverClass,
} from '../src/lib/schoolProgrammeEntitlement.ts';

const readSource = (relPath) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('Part A & B: Account-based school partnership registration & admin programme configuration', () => {
  const regSource = readSource('src/pages/SchoolPartnershipV2.tsx');
  assert.ok(regSource.includes('confirmPassword'), 'Registration form includes confirmPassword field');
  assert.ok(regSource.includes('targetClasses'), 'Registration form includes target learner classes');
  assert.ok(
    regSource.includes('createUserWithEmailAndPassword'),
    'Registration form creates Firebase Auth account during submission'
  );
  assert.ok(
    regSource.includes('Authorization: `Bearer ${idToken}`'),
    'Registration form passes verified Firebase ID token in Authorization header'
  );

  const submitFnSource = readSource('netlify/functions/school-partnership-submit.ts');
  assert.ok(
    submitFnSource.includes('adminAuth.verifyIdToken'),
    'Backend verifies applicant Firebase ID token'
  );
  assert.ok(
    submitFnSource.includes('PENDING_APPROVAL'),
    'Backend records PENDING_APPROVAL lifecycle status'
  );

  const approveFnSource = readSource('netlify/functions/admin-approve-school-partnership.ts');
  assert.ok(
    approveFnSource.includes('APPROVED_AWAITING_PAYMENT'),
    'Admin approval sets APPROVED_AWAITING_PAYMENT status'
  );
  assert.ok(
    approveFnSource.includes('initialPaymentRequired: true'),
    'Admin approval initializes billing subscription with initialPaymentRequired: true'
  );
  assert.ok(
    approveFnSource.includes('Boolean(rawProg?.hasCodingLab === true)'),
    'Admin approval requires explicit boolean true for hasCodingLab (default false)'
  );
});

test('Part C: Payment reconciliation transitions school onboardingStatus from APPROVED_AWAITING_PAYMENT to ACTIVE', () => {
  const reconSource = readSource('api/_lib/payment-reconciliation.ts');
  assert.ok(
    reconSource.includes('onboardingStatus: "ACTIVE"'),
    'Paystack payment reconciliation transitions school onboardingStatus to ACTIVE'
  );
  assert.ok(
    reconSource.includes('initialPaymentRequired: false'),
    'Paystack payment reconciliation clears initialPaymentRequired'
  );

  const billingAdminSource = readSource('netlify/functions/billing-admin.ts');
  assert.ok(
    /onboardingStatus:\s*['"]ACTIVE['"]/.test(billingAdminSource),
    'Manual billing admin payment settlement transitions school onboardingStatus to ACTIVE'
  );
});

test('Part D, E, F & G: Programme-scoped Coding Lab entitlement & legacy fallback to false', () => {
  const helperSource = readSource('src/lib/schoolProgrammeEntitlement.ts');
  assert.ok(
    helperSource.includes('hasCodingLab: Boolean(raw.hasCodingLab === true)'),
    'Legacy programme records without hasCodingLab === true default strictly to false'
  );

  const layoutSource = readSource('src/components/portal/PortalLayout.tsx');
  assert.ok(
    layoutSource.includes('CODING_LAB_CONFIG.enabled && studentFeatures.codingLab === true'),
    'Student sidebar only shows Coding Lab when programme entitlement is verified'
  );

  const editorSource = readSource('src/components/assessment/AssessmentEditor.tsx');
  assert.ok(editorSource.includes('Step {setupStep} of 5'), 'AssessmentEditor uses 5-step initial setup flow');
  assert.ok(editorSource.includes('Step 1 — Select School'), 'Step 1 is Select School');
  assert.ok(editorSource.includes('Step 2 — Select Class'), 'Step 2 is Select Class');
  assert.ok(editorSource.includes('Step 3 — Select Assessment Type'), 'Step 3 is Select Assessment Type');
  assert.ok(editorSource.includes('Step 4 — Select Assessment Format'), 'Step 4 is Select Assessment Format');
  assert.ok(editorSource.includes('Step 5 — Configure and Publish'), 'Step 5 is Configure and Publish');
  assert.ok(
    editorSource.includes('CODING_LAB_CONFIG.enabled && codingLabFormatEligibility.eligible'),
    'Option C: Integrated Coding Lab is only rendered when school + class qualify'
  );

  const jdiExamsSource = readSource('netlify/functions/jdi-examinations.ts');
  assert.ok(
    jdiExamsSource.includes('resolveSchoolCodingLabEligibility'),
    'jdi-examinations.ts enforces resolveSchoolCodingLabEligibility on backend'
  );
  const codingLabFnSource = readSource('netlify/functions/coding-lab-assessment.ts');
  assert.ok(
    codingLabFnSource.includes('resolveSchoolCodingLabEligibility'),
    'coding-lab-assessment.ts enforces resolveSchoolCodingLabEligibility on submission'
  );

  // 1. Legacy programme without hasCodingLab defaults strictly to false
  const legacyProg = normalizeSchoolProgrammeRecord({
    id: 'prog_legacy',
    name: 'Digital Literacy',
    status: 'ACTIVE',
    classRange: 'Grade 1 - Grade 6',
  });
  assert.equal(legacyProg.hasCodingLab, false, 'Legacy programme without hasCodingLab must be false');

  // 2. Unpaid / awaiting-payment school is not operationally entitled
  assert.equal(
    isSchoolBillingEntitledForOperations({
      schoolDoc: { id: 'sch_1', onboardingStatus: 'APPROVED_AWAITING_PAYMENT', status: 'Active' },
    }),
    false,
    'School in APPROVED_AWAITING_PAYMENT is locked until initial payment'
  );
  assert.equal(
    isSchoolBillingEntitledForOperations({
      schoolDoc: { id: 'sch_1', onboardingStatus: 'PENDING_APPROVAL', status: 'PENDING_APPROVAL' },
    }),
    false,
    'School in PENDING_APPROVAL is locked'
  );

  // 3. Class range expansion & programme coverage
  const expandedG4G6 = expandCanonicalClassRangeString('Grade 4 - Grade 6');
  assert.deepEqual(expandedG4G6.classes, ['Grade 4', 'Grade 5', 'Grade 6']);

  // 4. Paid active school with Coding Lab enabled for Grade 4 - Grade 6
  const schoolWithCodingLab = {
    id: 'sch_active',
    name: 'Sunrise Academy',
    status: 'Active',
    onboardingStatus: 'ACTIVE',
    programs: [
      {
        id: 'prog_coding_g4_g6',
        name: 'Creative Coding & Robotics',
        status: 'ACTIVE',
        durationMode: 'admin_controlled',
        classRange: 'Grade 4 - Grade 6',
        hasCodingLab: true,
        hasAssessments: true,
        hasResources: true,
      },
      {
        id: 'prog_lit_g1_g3',
        name: 'Primary Digital Skills',
        status: 'ACTIVE',
        durationMode: 'admin_controlled',
        classRange: 'Grade 1 - Grade 3',
        hasCodingLab: false,
      },
    ],
  };

  assert.equal(
    doesProgrammeCoverClass(schoolWithCodingLab.programs[0], 'Grade 5'),
    true
  );
  assert.equal(
    doesProgrammeCoverClass(schoolWithCodingLab.programs[0], 'Grade 2'),
    false
  );

  // Grade 5 qualifies for Coding Lab
  const grade5Check = resolveSchoolCodingLabEligibility({
    schoolDoc: schoolWithCodingLab,
    targetClass: 'Grade 5',
  });
  assert.equal(grade5Check.eligible, true, 'Grade 5 covered by active Coding Lab programme is eligible');
  assert.equal(grade5Check.qualifyingProgrammes[0]?.id, 'prog_coding_g4_g6');

  // Grade 2 does NOT qualify for Coding Lab
  const grade2Check = resolveSchoolCodingLabEligibility({
    schoolDoc: schoolWithCodingLab,
    targetClass: 'Grade 2',
  });
  assert.equal(grade2Check.eligible, false, 'Grade 2 without Coding Lab programme is not eligible');

  // Student in Grade 5 sees Coding Lab; Student in Grade 2 does not
  const studentG5 = resolveSchoolCodingLabEligibility({
    schoolDoc: schoolWithCodingLab,
    studentDoc: { class: 'Grade 5' },
  });
  assert.equal(studentG5.eligible, true);

  const studentG2 = resolveSchoolCodingLabEligibility({
    schoolDoc: schoolWithCodingLab,
    studentDoc: { class: 'Grade 2' },
  });
  assert.equal(studentG2.eligible, false);

  // Private learner never qualifies for Coding Lab
  const privateCheck = resolveSchoolCodingLabEligibility({
    schoolDoc: { id: 'private', name: 'Private Learners' },
    targetClass: 'Grade 5',
  });
  assert.equal(privateCheck.eligible, false);
});
