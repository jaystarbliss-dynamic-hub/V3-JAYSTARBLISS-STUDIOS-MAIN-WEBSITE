import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveEffectiveCodingLabAccess,
  evaluateSchoolCodingLabOverrideStatus,
  buildSchoolCodingLabOverridePayload,
  buildStudentCodingLabOverridePayload,
  pickLatestStudentCodingLabOverride,
} from '../src/lib/codingLabAccessOverride.ts';

import {
  isTrustedSuperAdminCaller,
  prepareSchoolCodingLabOverrideMutation,
  prepareStudentCodingLabOverrideMutation,
} from '../api/_lib/coding-lab-access-admin.ts';

import {
  extractStudentAssignedProgramRefs,
  hasActiveCodingLabOverrideGrant,
  isPortalRouteAllowedByCapabilities,
  isPortalRouteAllowedDuringLockdown,
} from '../api/_lib/subscription-core.ts';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const FUTURE_DATE = '2026-12-31';
const PAST_DATE = '2026-12-01';

const SUPER_ADMIN = {
  uid: 'super-admin-1',
  email: 'johnrufai242@gmail.com',
  name: 'John Rufai',
  role: 'SUPER_ADMIN',
  accountStatus: 'ACTIVE',
};

const EDUCATION_ADMIN = {
  uid: 'edu-admin-1',
  email: 'edu@jaystarblissstudios.com',
  name: 'Edu Admin',
  role: 'EDUCATION_ADMIN',
  accountStatus: 'ACTIVE',
};

const FINANCE_ADMIN = {
  uid: 'fin-admin-1',
  email: 'finance@jaystarblissstudios.com',
  name: 'Finance Admin',
  role: 'FINANCE_ADMIN',
  accountStatus: 'ACTIVE',
};

const SCHOOL_USER = {
  uid: 'school-user-1',
  email: 'principal@schoola.edu.ng',
  name: 'School A Principal',
  role: 'SCHOOL',
  accountStatus: 'ACTIVE',
};

const STUDENT_USER = {
  uid: 'student-user-1',
  email: 'student@schoola.edu.ng',
  name: 'Student One',
  role: 'STUDENT',
  accountStatus: 'ACTIVE',
};

// Scenario 1: School without Coding Lab programme + school-wide OPEN -> active students in that school gain access.
test('Scenario 1: School-wide OPEN grants Coding Lab access to active students in that school without Coding Lab programme', () => {
  const schoolOverride = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'Pilot coding week access',
    expiresAt: FUTURE_DATE,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const decision = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-a1', schoolId: 'school-a', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolOverride },
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.source, 'SCHOOL_OPEN_OVERRIDE');
  assert.equal(decision.isInheritedFromSchool, true);
  assert.equal(decision.schoolOverrideActive, true);
  assert.equal(decision.activeOverrideExpiresAt, FUTURE_DATE);
});

// Scenario 2: Students in another school are unaffected by School A's override.
test('Scenario 2: School A override does not grant Coding Lab access to students in School B', () => {
  const schoolAOverride = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'School A pilot',
    expiresAt: null,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const schoolBDecision = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-b1', schoolId: 'school-b', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolAOverride },
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(schoolBDecision.allowed, false);
  assert.equal(schoolBDecision.source, 'NO_ENTITLEMENT');
  assert.equal(schoolBDecision.schoolOverrideActive, false);
});

// Scenario 3: School-wide OPEN + individual student REVOKE -> that student is denied while peers keep access.
test('Scenario 3: Explicit student REVOKE overrides active school-wide OPEN for that student only', () => {
  const schoolOverride = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'Term open lab',
    expiresAt: FUTURE_DATE,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const studentRevoke = buildStudentCodingLabOverridePayload({
    mode: 'REVOKE',
    reason: 'Temporary lab restriction pending review',
    expiresAt: null,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const revokedStudent = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'stu-a1',
      schoolId: 'school-a',
      accountStatus: 'ACTIVE',
      codingLabAccessOverride: studentRevoke,
    },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolOverride },
    programmeHasCodingLab: false,
    now: NOW,
  });

  const peerStudent = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-a2', schoolId: 'school-a', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolOverride },
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(revokedStudent.allowed, false);
  assert.equal(revokedStudent.source, 'STUDENT_REVOKE_OVERRIDE');
  assert.equal(revokedStudent.isExplicitStudentRevoke, true);

  assert.equal(peerStudent.allowed, true);
  assert.equal(peerStudent.source, 'SCHOOL_OPEN_OVERRIDE');
});

// Scenario 4: Individual non-school (or non-entitled) student + student GRANT -> student gains Coding Lab access.
test('Scenario 4: Individual student GRANT unlocks Coding Lab without school or programme entitlement', () => {
  const studentGrant = buildStudentCodingLabOverridePayload({
    mode: 'GRANT',
    reason: 'Scholarship coding lab trial',
    expiresAt: FUTURE_DATE,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const decision = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'ind-1',
      studentType: 'personal',
      accountStatus: 'ACTIVE',
      codingLabAccessOverride: studentGrant,
    },
    schoolDoc: null,
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.source, 'STUDENT_GRANT_OVERRIDE');
  assert.equal(decision.isExplicitStudentGrant, true);
});

// Scenario 5: Individual student GRANT does not mark unpaid programme as PAID (strict financial isolation).
test('Scenario 5: Granting Coding Lab access never mutates financial or programme payment fields', () => {
  const enrollment = {
    id: 'enr-1',
    approvedFee: 50000,
    amountPaid: 0,
    remainingBalance: 50000,
    paymentStatus: 'UNPAID',
    paymentRequirement: 'REQUIRED',
  };

  const plan = prepareStudentCodingLabOverrideMutation({
    caller: SUPER_ADMIN,
    studentId: 'stu-1',
    studentName: 'Ada Lovelace',
    mode: 'GRANT',
    reason: 'Demo access before tuition payment',
    expiresAt: FUTURE_DATE,
    now: NOW,
  });

  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.deepEqual(Object.keys(plan.docPatch).sort(), ['codingLabAccessOverride', 'updatedAt']);
    assert.equal('paymentStatus' in plan.docPatch, false);
    assert.equal('paymentRequirement' in plan.docPatch, false);
    assert.equal('amountPaid' in plan.docPatch, false);
    assert.equal('remainingBalance' in plan.docPatch, false);
  }
  assert.equal(enrollment.paymentStatus, 'UNPAID');
  assert.equal(enrollment.remainingBalance, 50000);
});

// Scenario 6: Expired school-wide OPEN stops granting access automatically.
test('Scenario 6: Expired school-wide OPEN stops granting access automatically', () => {
  const expiredSchoolOverride = {
    mode: 'OPEN',
    status: 'ACTIVE',
    reason: 'Last month pilot',
    grantedAt: '2026-11-01T10:00:00.000Z',
    grantedByUid: SUPER_ADMIN.uid,
    grantedByName: SUPER_ADMIN.name,
    expiresAt: PAST_DATE,
    updatedAt: '2026-11-01T10:00:00.000Z',
    updatedByUid: SUPER_ADMIN.uid,
  };

  const summary = evaluateSchoolCodingLabOverrideStatus(
    { id: 'school-a', codingLabAccessOverride: expiredSchoolOverride },
    NOW
  );
  assert.equal(summary.isOpen, false);
  assert.equal(summary.isExpired, true);
  assert.equal(summary.status, 'EXPIRED');

  const decision = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-a1', schoolId: 'school-a', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: expiredSchoolOverride },
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(decision.allowed, false);
  assert.equal(decision.source, 'OVERRIDE_EXPIRED_NO_ENTITLEMENT');
  assert.equal(decision.isExpiredOverride, true);
});

// Scenario 7: Expired student-level GRANT stops granting access automatically.
test('Scenario 7: Expired student-level GRANT stops granting access automatically', () => {
  const expiredStudentGrant = {
    mode: 'GRANT',
    status: 'ACTIVE',
    reason: '7-day trial',
    grantedAt: '2026-11-15T10:00:00.000Z',
    grantedByUid: SUPER_ADMIN.uid,
    grantedByName: SUPER_ADMIN.name,
    expiresAt: PAST_DATE,
    updatedAt: '2026-11-15T10:00:00.000Z',
    updatedByUid: SUPER_ADMIN.uid,
  };

  const decision = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'stu-ind-1',
      accountStatus: 'ACTIVE',
      codingLabAccessOverride: expiredStudentGrant,
    },
    schoolDoc: null,
    programmeHasCodingLab: false,
    now: NOW,
  });

  assert.equal(decision.allowed, false);
  assert.equal(decision.source, 'OVERRIDE_EXPIRED_NO_ENTITLEMENT');
  assert.equal(decision.isExpiredOverride, true);
});

// Scenario 8: Suspended/disabled student cannot bypass suspension using school-wide OPEN or student GRANT.
test('Scenario 8: Suspended or disabled student cannot bypass block via school OPEN or student GRANT', () => {
  const schoolOverride = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'School-wide open lab',
    expiresAt: null,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });
  const studentGrant = buildStudentCodingLabOverridePayload({
    mode: 'GRANT',
    reason: 'Individual grant',
    expiresAt: null,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const suspendedDecision = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'stu-sus',
      schoolId: 'school-a',
      accountStatus: 'SUSPENDED',
      codingLabAccessOverride: studentGrant,
    },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolOverride },
    programmeHasCodingLab: true,
    now: NOW,
  });

  const disabledDecision = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'stu-dis',
      schoolId: 'school-a',
      accountStatus: 'ACTIVE',
      codingLabAccessOverride: studentGrant,
    },
    userDoc: { disabled: true },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: schoolOverride },
    programmeHasCodingLab: true,
    now: NOW,
  });

  assert.equal(suspendedDecision.allowed, false);
  assert.equal(suspendedDecision.source, 'ACCOUNT_BLOCKED');
  assert.equal(disabledDecision.allowed, false);
  assert.equal(disabledDecision.source, 'ACCOUNT_BLOCKED');
});

// Scenario 9: Non-Super-Admin users (EDUCATION_ADMIN, FINANCE_ADMIN, SCHOOL, STUDENT) are rejected.
test('Scenario 9: Non-Super-Admin roles cannot mutate school or student Coding Lab overrides', () => {
  assert.equal(isTrustedSuperAdminCaller(SUPER_ADMIN), true);

  for (const caller of [EDUCATION_ADMIN, FINANCE_ADMIN, SCHOOL_USER, STUDENT_USER]) {
    assert.equal(isTrustedSuperAdminCaller(caller), false);

    const schoolRes = prepareSchoolCodingLabOverrideMutation({
      caller,
      schoolId: 'school-a',
      mode: 'OPEN',
      reason: 'Attempted unauthorized grant',
      now: NOW,
    });
    assert.equal(schoolRes.ok, false);
    if (!schoolRes.ok) {
      assert.equal(schoolRes.statusCode, 403);
      assert.equal(schoolRes.code, 'SUPER_ADMIN_REQUIRED');
    }

    const studentRes = prepareStudentCodingLabOverrideMutation({
      caller,
      studentId: 'stu-1',
      mode: 'GRANT',
      reason: 'Attempted unauthorized grant',
      now: NOW,
    });
    assert.equal(studentRes.ok, false);
    if (!studentRes.ok) {
      assert.equal(studentRes.statusCode, 403);
      assert.equal(studentRes.code, 'SUPER_ADMIN_REQUIRED');
    }
  }
});

// Scenario 10: Revoking school-wide OPEN returns non-entitled students to default denied while entitled students keep programme access.
test('Scenario 10: Revoking school-wide OPEN restores default rules (non-entitled denied, programme-entitled allowed)', () => {
  const activeOpen = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'Pilot open',
    expiresAt: FUTURE_DATE,
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: NOW,
  });

  const revokePlan = prepareSchoolCodingLabOverrideMutation({
    caller: SUPER_ADMIN,
    schoolId: 'school-a',
    schoolName: 'School A',
    mode: 'DEFAULT',
    reason: 'Pilot ended; returning to programme defaults',
    previousOverride: activeOpen,
    now: NOW,
  });

  assert.equal(revokePlan.ok, true);
  if (!revokePlan.ok) return;

  assert.equal(revokePlan.override.mode, 'DEFAULT');
  assert.equal(revokePlan.override.status, 'REVOKED');
  assert.equal(revokePlan.auditEntry.action, 'REVOKE_SCHOOL_CODING_LAB_ACCESS');
  assert.equal(revokePlan.auditEntry.previousState?.mode, 'OPEN');

  const nonEntitled = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-1', schoolId: 'school-a', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: revokePlan.override },
    programmeHasCodingLab: false,
    now: NOW,
  });

  const programmeEntitled = resolveEffectiveCodingLabAccess({
    studentDoc: { id: 'stu-2', schoolId: 'school-a', accountStatus: 'ACTIVE' },
    schoolDoc: { id: 'school-a', codingLabAccessOverride: revokePlan.override },
    programmeHasCodingLab: true,
    programmeEligibleReason: 'Included in paid Robotics & Coding track.',
    now: NOW,
  });

  assert.equal(nonEntitled.allowed, false);
  assert.equal(nonEntitled.source, 'NO_ENTITLEMENT');
  assert.equal(programmeEntitled.allowed, true);
  assert.equal(programmeEntitled.source, 'PROGRAMME_ENTITLEMENT');
});

test('Validation: Reason is mandatory and past expiration dates are rejected on new grants', () => {
  const missingReason = prepareStudentCodingLabOverrideMutation({
    caller: SUPER_ADMIN,
    studentId: 'stu-1',
    mode: 'GRANT',
    reason: '   ',
    now: NOW,
  });
  assert.equal(missingReason.ok, false);
  if (!missingReason.ok) assert.equal(missingReason.code, 'OVERRIDE_REASON_REQUIRED');

  const pastExpiry = prepareSchoolCodingLabOverrideMutation({
    caller: SUPER_ADMIN,
    schoolId: 'school-a',
    mode: 'OPEN',
    reason: 'Invalid past date test',
    expiresAt: PAST_DATE,
    now: NOW,
  });
  assert.equal(pastExpiry.ok, false);
  if (!pastExpiry.ok) assert.equal(pastExpiry.code, 'OVERRIDE_EXPIRY_MUST_BE_FUTURE');
});

test('Scenario 11: pickLatestStudentCodingLabOverride keeps newest grant/revoke across linked student/user docs', () => {
  const olderRevoke = buildStudentCodingLabOverridePayload({
    mode: 'REVOKE',
    reason: 'Old temporary restriction',
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: new Date('2026-12-10T10:00:00.000Z'),
  });
  const newerGrant = buildStudentCodingLabOverridePayload({
    mode: 'GRANT',
    reason: 'Super Admin unlocked Coding Lab',
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: new Date('2026-12-12T10:00:00.000Z'),
  });

  // Missing on first doc, older on second, newer grant on third
  const picked = pickLatestStudentCodingLabOverride(null, undefined, olderRevoke, newerGrant);
  assert.ok(picked);
  assert.equal(picked?.mode, 'GRANT');
  assert.equal(picked?.status, 'ACTIVE');
  assert.equal(picked?.reason, 'Super Admin unlocked Coding Lab');

  // If newest has same timestamp, non-DEFAULT wins over DEFAULT
  const sameTsDefault = buildStudentCodingLabOverridePayload({
    mode: 'DEFAULT',
    reason: 'Cleared',
    actorUid: SUPER_ADMIN.uid,
    actorName: SUPER_ADMIN.name,
    now: new Date('2026-12-12T10:00:00.000Z'),
  });
  const tieBreakPicked = pickLatestStudentCodingLabOverride(sameTsDefault, newerGrant);
  assert.equal(tieBreakPicked?.mode, 'GRANT');
});

test('Scenario 12: Active Super Admin Coding Lab override unlocks Coding Lab routes even in historical/lockdown modes while preserving non-payment & revoke blocks', () => {
  const baseStudentEntitlement = {
    role: 'student',
    isLocked: false,
    isManuallyLocked: false,
    hasPaymentRestriction: false,
    hasNonPaymentRestriction: false,
    studentFundingCategory: 'SCHOOL_FUNDED',
    basicHistoricalOnlyMode: true,
    effectiveCapabilities: {
      hasResources: false,
      hasAssessments: false,
      hasLiveClasses: false,
      hasCodingLab: true,
      hasEdclub: false,
      activeProgrammeIds: [],
      expiredProgrammeIds: ['prog-expired-1'],
      hasActiveProgrammes: false,
      hasOnlyExpiredProgrammes: true,
      basicHistoricalOnlyMode: true,
      codingLabAccess: {
        allowed: true,
        source: 'STUDENT_GRANT_OVERRIDE',
        reason: 'Super Admin unlocked access',
        isInheritedFromSchool: false,
        isExplicitStudentGrant: true,
        isExplicitStudentRevoke: false,
        isExpiredOverride: false,
        schoolOverrideActive: false,
        studentOverrideMode: 'GRANT',
        activeOverrideExpiresAt: null,
        activeOverrideGrantedByName: SUPER_ADMIN.name,
        activeOverrideGrantedAt: NOW.toISOString(),
        activeOverrideReason: 'Super Admin unlocked access',
      },
    },
  };

  assert.equal(hasActiveCodingLabOverrideGrant(baseStudentEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities('/coding-lab', baseStudentEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities('/coding-lab/assessment/attempt-1', baseStudentEntitlement), true);

  // Payment-locked student with active Super Admin override can open Coding Lab without clearing billing lock on other routes
  const paymentLockedWithOverride = {
    ...baseStudentEntitlement,
    isLocked: true,
    hasPaymentRestriction: true,
  };
  assert.equal(isPortalRouteAllowedDuringLockdown('/coding-lab', paymentLockedWithOverride), true);
  assert.equal(isPortalRouteAllowedDuringLockdown('/portal/student/courses', paymentLockedWithOverride), false);

  // Explicit administrative / non-payment lock STILL blocks Coding Lab
  const adminLocked = {
    ...baseStudentEntitlement,
    isLocked: true,
    isManuallyLocked: true,
    hasNonPaymentRestriction: true,
  };
  assert.equal(hasActiveCodingLabOverrideGrant(adminLocked), false);
  assert.equal(isPortalRouteAllowedByCapabilities('/coding-lab', adminLocked), false);
  assert.equal(isPortalRouteAllowedDuringLockdown('/coding-lab', adminLocked), false);

  // Explicit student REVOKE override STILL blocks Coding Lab
  const revokedStudent = {
    ...baseStudentEntitlement,
    basicHistoricalOnlyMode: false,
    effectiveCapabilities: {
      ...baseStudentEntitlement.effectiveCapabilities,
      hasCodingLab: false,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      codingLabAccess: {
        ...baseStudentEntitlement.effectiveCapabilities.codingLabAccess,
        allowed: false,
        source: 'STUDENT_REVOKE_OVERRIDE',
        isExplicitStudentGrant: false,
        isExplicitStudentRevoke: true,
        studentOverrideMode: 'REVOKE',
      },
    },
  };
  assert.equal(hasActiveCodingLabOverrideGrant(revokedStudent), false);
  assert.equal(isPortalRouteAllowedByCapabilities('/coding-lab', revokedStudent), false);
});

test('Scenario 13: extractStudentAssignedProgramRefs collects programme IDs and titles from all student & user fields', () => {
  const refs = extractStudentAssignedProgramRefs(
    {
      selectedProgramIds: ['prog-coding-1', 'prog-robotics-2'],
      assignedProgramIds: ['prog-robotics-2', 'prog-web-3'],
      approvedProgramId: 'prog-approved-4',
      enrolledPrograms: ['Scratch & Game Dev', { programId: 'prog-meta-5', title: 'Python Explorers' }],
      track: 'Pending Programme Allocation, Robotics Club, Smart Techie',
    },
    {
      programId: 'prog-user-6',
      programTitle: 'AI & Python Track',
    }
  );

  assert.deepEqual(
    refs.programIds.sort(),
    ['prog-approved-4', 'prog-coding-1', 'prog-meta-5', 'prog-robotics-2', 'prog-user-6', 'prog-web-3'].sort()
  );
  assert.deepEqual(
    refs.programTitles.sort(),
    ['AI & Python Track', 'Python Explorers', 'Robotics Club', 'Scratch & Game Dev', 'Smart Techie'].sort()
  );
});

