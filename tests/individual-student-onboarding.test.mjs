import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALLOWED_RESTRICTED_STUDENT_PATHS,
  buildInitialIndividualStudentOnboardingFields,
  evaluateIndividualPaymentEligibility,
  isRouteAllowedForRestrictedIndividualStudent,
  isSelfRegisteredIndividualStudent,
  resolveIndividualOnboardingState,
} from '../src/lib/individualOnboarding.ts';
import { canAccessAgreement } from '../api/_lib/jdi-assessment.js';

const readSource = (relPath) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('Scenario A: Individual student self-registration initializes restricted onboarding state and strictly limits routes', () => {
  const initial = buildInitialIndividualStudentOnboardingFields({
    uid: 'uid_ind_001',
    studentRequestId: 'req_ind_001',
    fullName: 'Adaeze Okafor',
    username: 'adaeze_o',
    email: 'Adaeze.Okafor@Example.com',
    phone: '+2348012345678',
    parentPhone: '+2348099999999',
    dateOfBirth: '2010-05-12',
    age: 16,
    academicLevel: 'SS 2',
    programCategories: ['Coding & Software Engineering'],
    subjects: ['Python', 'Web Development'],
    additionalInfo: 'Interested in weekend mentoring.',
    interestedProgramId: 'prog_fullstack',
    interestedProgramTitle: 'Full-Stack Web Engineering',
  });

  assert.equal(initial.email, 'adaeze.okafor@example.com');
  assert.equal(initial.registrationType, 'individual');
  assert.equal(initial.authMethod, 'email_password');
  assert.equal(initial.onboardingManaged, true);
  assert.equal(initial.applicationStatus, 'submitted');
  assert.equal(initial.agreementStatus, 'not_sent');
  assert.equal(initial.paymentStatus, 'not_ready');
  assert.equal(initial.portalAccessStatus, 'restricted');
  assert.equal(initial.invoiceIssued, false);
  assert.equal(initial.approvedFee, 0);

  const state = resolveIndividualOnboardingState({
    userDoc: { role: 'STUDENT', ...initial },
    studentDoc: { ...initial },
    requestDoc: { status: 'pending', ...initial },
    agreements: [],
    enrollments: [],
  });

  assert.equal(state.isIndividualSelfRegistered, true);
  assert.equal(state.isRestricted, true);
  assert.equal(state.applicationStatus, 'submitted');
  assert.equal(state.agreementStatus, 'not_sent');
  assert.equal(state.paymentStatus, 'not_ready');
  assert.equal(state.portalAccessStatus, 'restricted');
  assert.equal(state.paymentEligibility.canPay, false);

  // Allowed restricted routes ONLY
  for (const allowedPath of ALLOWED_RESTRICTED_STUDENT_PATHS) {
    assert.equal(
      isRouteAllowedForRestrictedIndividualStudent(allowedPath),
      true,
      `Restricted individual student must be allowed to visit ${allowedPath}`
    );
  }
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/portal/student/'), true);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/portal/student/agreements/'), true);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/portal/student/payments?reference=test'), true);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/coding-lab'), true);

  // Blocked learning & operational routes while restricted (note: /coding-lab/assessment/* stays blocked)
  const blockedPaths = [
    '/portal/student/courses',
    '/portal/student/assessments',
    '/portal/student/resources',
    '/portal/student/live-classrooms',
    '/portal/student/schedule',
    '/portal/student/achievements',
    '/portal/student/exams/att_123',
    '/portal/student/support',
    '/portal/student/settings',
    '/coding-lab/assessment/att_123',
  ];
  for (const blockedPath of blockedPaths) {
    assert.equal(
      isRouteAllowedForRestrictedIndividualStudent(blockedPath),
      false,
      `Restricted individual student MUST be blocked from ${blockedPath}`
    );
  }

  // Verify registration, login compatibility, sidebar, and route guards in source
  const registerSource = readSource('src/pages/Register.tsx');
  assert.ok(registerSource.includes('buildInitialIndividualStudentOnboardingFields'));
  assert.ok(registerSource.includes('createUserWithEmailAndPassword'));
  assert.ok(registerSource.includes('parentPhone'));
  assert.ok(registerSource.includes("navigate('/portal/student'"));

  const loginSource = readSource('src/pages/SecurePortalLogin.tsx');
  const unifiedAuthServiceSource = readSource('src/lib/unifiedAuthService.ts');
  const onboardingSource = readSource('src/lib/individualOnboarding.ts');
  assert.ok(loginSource.includes('Password or Access Code'));
  assert.ok(loginSource.includes('authenticateUnifiedCredentials'));
  assert.ok(unifiedAuthServiceSource.includes('signInWithEmailAndPassword'));
  assert.ok(onboardingSource.includes('portalAccessStatus'));
  assert.ok(onboardingSource.includes('onboardingManaged'));

  const accessLoginFn = readSource('netlify/functions/portal-access-login.ts');
  assert.ok(accessLoginFn.includes('email_password'));
  assert.ok(accessLoginFn.includes('onboardingManaged'));

  const layoutSource = readSource('src/components/portal/PortalLayout.tsx');
  assert.ok(layoutSource.includes('isRestrictedIndividualStudent'));
  assert.ok(layoutSource.includes('isRouteAllowedForRestrictedIndividualStudent'));

  const appSource = readSource('src/App.tsx');
  const studentBillingWorkspaceSource = readSource('src/pages/portal/StudentAgreementsBillingWorkspace.tsx');
  assert.ok(appSource.includes('path="agreements"'));
  assert.ok(appSource.includes('<StudentAgreementsBillingWorkspace activeTab="agreements"'));
  assert.ok(studentBillingWorkspaceSource.includes('<AgreementsCenter role="student" />'));
  assert.ok(appSource.includes('path="billing"'));
  assert.ok(appSource.includes('RestrictedStudentRouteGuard'));
});

test('Scenario B: Student agreements are strictly isolated by recipientId and require formal e-signature', () => {
  const studentActor = { uid: 'uid_student_1', role: 'STUDENT' };
  const otherStudent = { uid: 'uid_student_2', role: 'STUDENT' };
  const adminActor = { uid: 'uid_admin', role: 'ADMIN' };

  const publishedStudentAgreement = {
    id: 'agr_1',
    recipientType: 'STUDENT',
    recipientId: 'uid_student_1',
    status: 'PUBLISHED',
  };
  const draftStudentAgreement = {
    id: 'agr_draft',
    recipientType: 'STUDENT',
    recipientId: 'uid_student_1',
    status: 'DRAFT',
  };
  const archivedStudentAgreement = {
    id: 'agr_arch',
    recipientType: 'STUDENT',
    recipientId: 'uid_student_1',
    status: 'ARCHIVED',
  };
  const schoolAgreement = {
    id: 'agr_school',
    recipientType: 'SCHOOL',
    recipientId: 'sch_001',
    status: 'PUBLISHED',
  };

  assert.equal(canAccessAgreement(publishedStudentAgreement, studentActor), true);
  assert.equal(canAccessAgreement(publishedStudentAgreement, otherStudent), false);
  assert.equal(canAccessAgreement(draftStudentAgreement, studentActor), false);
  assert.equal(canAccessAgreement(archivedStudentAgreement, studentActor), false);
  assert.equal(canAccessAgreement(schoolAgreement, studentActor), false);
  assert.equal(canAccessAgreement(draftStudentAgreement, adminActor), true);

  // Verify backend signature validation, immutable audit trail & agreementStatus sync
  const agreementsFn = readSource('netlify/functions/agreements.ts');
  assert.ok(agreementsFn.includes("action === 'SIGN_AGREEMENT'"));
  assert.ok(agreementsFn.includes("action === 'DECLINE_AGREEMENT'"));
  assert.ok(agreementsFn.includes('termsAccepted'));
  assert.ok(agreementsFn.includes('signerName'));
  assert.ok(agreementsFn.includes("collection('signatures')"));
  assert.ok(agreementsFn.includes('signedSnapshots'));
  assert.ok(agreementsFn.includes("agreementStatus: 'signed'"));

  const agreementsUi = readSource('src/pages/portal/AgreementsCenter.tsx');
  assert.ok(agreementsUi.includes("'student'"));
  assert.ok(agreementsUi.includes('SIGN_AGREEMENT'));
  assert.ok(agreementsUi.includes('DECLINE_AGREEMENT'));
});

test('Scenario C: Approval-based billing unlocks Paystack payment ONLY when all 4 gates are satisfied', () => {
  // 1. Unapproved application -> blocked
  const gateUnapproved = evaluateIndividualPaymentEligibility({
    applicationStatus: 'submitted',
    agreementStatus: 'signed',
    paymentStatus: 'not_ready',
    approvedFee: 120000,
    remainingBalance: 120000,
    invoiceIssued: true,
  });
  assert.equal(gateUnapproved.canPay, false);
  assert.equal(gateUnapproved.reasonCode, 'APPLICATION_NOT_APPROVED');

  // 2. Approved application, agreement not signed -> blocked
  const gateUnsigned = evaluateIndividualPaymentEligibility({
    applicationStatus: 'approved',
    agreementStatus: 'sent',
    paymentStatus: 'due',
    approvedFee: 120000,
    remainingBalance: 120000,
    invoiceIssued: true,
  });
  assert.equal(gateUnsigned.canPay, false);
  assert.equal(gateUnsigned.reasonCode, 'AGREEMENT_NOT_SIGNED');

  // 3. Approved + signed, but no issued fee/invoice -> blocked
  const gateNoInvoice = evaluateIndividualPaymentEligibility({
    applicationStatus: 'approved',
    agreementStatus: 'signed',
    paymentStatus: 'due',
    approvedFee: 0,
    remainingBalance: 0,
    invoiceIssued: false,
  });
  assert.equal(gateNoInvoice.canPay, false);
  assert.equal(gateNoInvoice.reasonCode, 'FEE_NOT_ISSUED');

  // 4. All 4 conditions met -> unlocked
  const gateUnlocked = evaluateIndividualPaymentEligibility({
    applicationStatus: 'approved',
    agreementStatus: 'signed',
    paymentStatus: 'due',
    approvedFee: 120000,
    remainingBalance: 120000,
    invoiceIssued: true,
  });
  assert.equal(gateUnlocked.canPay, true);
  assert.equal(gateUnlocked.reasonCode, 'ELIGIBLE');

  // 5. Rejected application -> blocked
  const gateRejected = evaluateIndividualPaymentEligibility({
    applicationStatus: 'rejected',
    agreementStatus: 'not_sent',
    paymentStatus: 'not_ready',
    approvedFee: 0,
    remainingBalance: 0,
    invoiceIssued: false,
  });
  assert.equal(gateRejected.canPay, false);
  assert.equal(gateRejected.reasonCode, 'REJECTED');

  // Verify server-side payment gates helper & Paystack endpoint enforce all 4 gates
  const serverOnboardingHelper = readSource('api/_lib/individual-onboarding.ts');
  assert.ok(serverOnboardingHelper.includes("code: 'APPLICATION_NOT_APPROVED'"));
  assert.ok(serverOnboardingHelper.includes("code: 'AGREEMENT_NOT_SIGNED'"));
  assert.ok(serverOnboardingHelper.includes("code: 'INVOICE_NOT_ISSUED'"));
  assert.ok(serverOnboardingHelper.includes("code: 'ALREADY_PAID'"));
  assert.ok(serverOnboardingHelper.includes('syncIndividualStudentOnboardingAcrossDocs'));

  const billingUi = readSource('src/pages/portal/BillingCenter.tsx');
  assert.ok(billingUi.includes('useIndividualStudentOnboarding'));
  assert.ok(billingUi.includes('isManagedIndividualStudent'));
  assert.ok(billingUi.includes('paymentEligibility.canPay'));

  const paystackInit = readSource('netlify/functions/paystack-initialize.ts');
  assert.ok(paystackInit.includes('checkIndividualStudentPaymentGates'));
  assert.ok(paystackInit.includes('isSelfRegisteredIndividualStudentRecord'));
});

test('Scenario D: Verified payment transitions restricted student to active full portal across all documents', () => {
  const paidState = resolveIndividualOnboardingState({
    userDoc: {
      role: 'STUDENT',
      registrationType: 'individual',
      onboardingManaged: true,
      applicationStatus: 'approved',
      agreementStatus: 'signed',
      paymentStatus: 'paid',
      portalAccessStatus: 'active',
      approvedProgrammeTitle: 'Full-Stack Web Engineering',
      approvedFee: 120000,
      amountPaid: 120000,
      invoiceIssued: true,
    },
    studentDoc: {
      registrationType: 'individual',
      onboardingManaged: true,
      applicationStatus: 'approved',
      agreementStatus: 'signed',
      paymentStatus: 'paid',
      portalAccessStatus: 'active',
    },
    requestDoc: {
      status: 'approved',
      applicationStatus: 'approved',
      agreementStatus: 'signed',
      paymentStatus: 'paid',
      portalAccessStatus: 'active',
    },
    agreements: [{ id: 'agr_1', recipientType: 'STUDENT', recipientId: 'u1', status: 'SIGNED' }],
    enrollments: [
      {
        id: 'ind_onboard_1',
        enrollmentStatus: 'ACTIVE',
        paymentStatus: 'PAID',
        approvedFee: 120000,
        amountPaid: 120000,
        remainingBalance: 0,
      },
    ],
  });

  assert.equal(paidState.isIndividualSelfRegistered, true);
  assert.equal(paidState.portalAccessStatus, 'active');
  assert.equal(paidState.isRestricted, false);
  assert.equal(paidState.paymentEligibility.reasonCode, 'ALREADY_PAID');

  const reconSource = readSource('api/_lib/payment-reconciliation.ts');
  assert.ok(reconSource.includes('portalAccessStatus: "active"'));
  assert.ok(reconSource.includes('paymentStatus: "paid"'));
  assert.ok(reconSource.includes('student_requests'));
  assert.ok(reconSource.includes('onboardingActivatedAt'));
});

test('Scenario E: Legacy active students stay unrestricted and Firestore rules block privilege tampering', () => {
  // Legacy active student with no onboardingManaged / portalAccessStatus fields
  const legacyStudent = {
    role: 'STUDENT',
    name: 'Legacy Active Learner',
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    studentDocId: 'stu_legacy_1',
  };
  assert.equal(isSelfRegisteredIndividualStudent(legacyStudent), false);

  const legacyState = resolveIndividualOnboardingState({
    userDoc: legacyStudent,
    studentDoc: { name: 'Legacy Active Learner', status: 'ACTIVE' },
  });
  assert.equal(legacyState.isIndividualSelfRegistered, false);
  assert.equal(legacyState.portalAccessStatus, 'active');
  assert.equal(legacyState.isRestricted, false);

  // School-affiliated student is never treated as self-registered individual onboarding
  const schoolStudent = {
    role: 'STUDENT',
    schoolId: 'easystars',
    registrationType: 'school',
    status: 'ACTIVE',
  };
  assert.equal(isSelfRegisteredIndividualStudent(schoolStudent), false);

  // Parent-managed student is never treated as self-registered individual onboarding
  const parentStudent = {
    role: 'STUDENT',
    parentId: 'parent_123',
    registrationType: 'parent',
    status: 'ACTIVE',
  };
  assert.equal(isSelfRegisteredIndividualStudent(parentStudent), false);

  // Firestore rules hardening checks
  const rules = readSource('firestore.rules');
  assert.ok(rules.includes('function isValidInitialIndividualStudentOnboarding(data)'));
  assert.ok(rules.includes("'applicationStatus'"));
  assert.ok(rules.includes("'agreementStatus'"));
  assert.ok(rules.includes("'portalAccessStatus'"));
  assert.ok(rules.includes("'approvedFee'"));
  assert.ok(rules.includes("'invoiceIssued'"));
  assert.ok(rules.includes('match /signatures/{signatureId}'));
  assert.ok(rules.includes('allow create, update, delete: if false;'));

  // Admin approval workflow updates existing records in-place without duplicate user creation
  const adminFn = readSource('netlify/functions/individual-student-admin.ts');
  assert.ok(adminFn.includes('APPROVE_AND_ASSIGN'));
  assert.ok(adminFn.includes('SEND_AGREEMENT'));
  assert.ok(adminFn.includes('syncIndividualStudentOnboardingAcrossDocs'));
  assert.ok(!adminFn.includes('createUser('), 'Admin approval must not create duplicate Firebase Auth users');
});
