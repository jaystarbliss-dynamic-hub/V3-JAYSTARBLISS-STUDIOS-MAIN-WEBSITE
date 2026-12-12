import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_EDCLUB_PORTAL_URL,
  evaluateCodingLabLaunchEligibility,
  evaluateEdClubAccess,
  extractStudentAssignedProgramRefs,
  isPortalRouteAllowedByCapabilities,
  isPortalRouteAllowedDuringLockdown,
  normalizeEdClubPortalUrl,
  resolveLearnerCapabilityUnion,
  resolveProgrammeCapabilityFlags,
} from '../api/_lib/subscription-core.ts';

import {
  buildSchoolCodingLabOverridePayload,
  buildStudentCodingLabOverridePayload,
  resolveEffectiveCodingLabAccess,
} from '../src/lib/codingLabAccessOverride.ts';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const FUTURE = '2026-12-31';

function makeBaseEntitlement(overrides = {}) {
  return {
    role: 'student',
    accountType: 'STUDENT',
    accountId: 'student-doc-1',
    accountName: 'Ada Lovelace',
    billingResponsibility: 'SCHOOL',
    status: 'ACTIVE',
    isLocked: false,
    inGracePeriod: false,
    isDueSoon: false,
    isExempt: false,
    hasActiveOverride: false,
    overrideExpiresAt: null,
    billingConfigIncomplete: false,
    canPay: false,
    payNowPath: null,
    amountDue: 0,
    currency: 'NGN',
    dueDateIso: null,
    dueDateFormatted: null,
    graceEndsAtIso: null,
    graceEndsAtFormatted: null,
    daysUntilDue: null,
    graceDaysRemaining: 0,
    subscriptionId: 'school-sub-1',
    schoolId: 'school-alpha',
    schoolName: 'Alpha Academy',
    headline: '',
    bannerText: '',
    message: '',
    restrictedClickMessage: '',
    affectedChildren: [],
    allChildrenLocked: false,
    lockedChildIds: [],
    selfFundedProgrammes: [],
    basicHistoricalOnlyMode: false,
    hasActiveProgrammes: true,
    hasOnlyExpiredProgrammes: false,
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: false,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      activeProgrammeIds: ['prog-1'],
      activeProgrammeTitles: ['Digital Literacy'],
      expiredProgrammeIds: [],
    },
    evaluatedAtIso: NOW.toISOString(),
    ...overrides,
  };
}

test('extractStudentAssignedProgramRefs extracts string/object entries from programIds, programs, and plans while ignoring placeholders', () => {
  const refs = extractStudentAssignedProgramRefs({
    programId: 'prog-primary',
    programIds: ['prog-a', 'None', 'Pending Programme Confirmation'],
    programs: [
      { id: 'prog-obj-1', title: 'Python Coding Lab' },
      'Digital Literacy Junior',
    ],
    plans: ['Robotics Club', { programId: 'prog-obj-2', name: 'Web Track' }, ''],
    program: 'Scratch Creators',
  });

  const lowerIds = refs.programIds.map((x) => x.toLowerCase());
  const lowerTitles = refs.programTitles.map((x) => x.toLowerCase());

  assert.equal(lowerIds.includes('prog-primary'), true);
  assert.equal(lowerIds.includes('prog-a'), true);
  assert.equal(lowerIds.includes('prog-obj-1'), true);
  assert.equal(lowerIds.includes('prog-obj-2'), true);
  assert.equal(lowerTitles.includes('python coding lab'), true);
  assert.equal(lowerTitles.includes('digital literacy junior'), true);
  assert.equal(lowerTitles.includes('robotics club'), true);
  assert.equal(lowerTitles.includes('web track'), true);
  assert.equal(lowerTitles.includes('scratch creators'), true);
  assert.equal(lowerTitles.includes('none'), false);
  assert.equal(lowerTitles.includes('pending programme confirmation'), false);
});

test('resolveProgrammeCapabilityFlags honors hasEdClub alias and explicit student grant without overriding explicit false when no grant exists', () => {
  const aliasFlags = resolveProgrammeCapabilityFlags({
    programmeId: 'prog-dl',
    programmeName: 'Digital Literacy Cohort',
    programDoc: {
      id: 'prog-dl',
      title: 'Digital Literacy Cohort',
      hasEdClub: true,
      hasCodingLab: false,
    },
  });
  assert.equal(aliasFlags.hasEdclub, true);
  assert.equal(aliasFlags.hasCodingLab, false);

  const disabledFlags = resolveProgrammeCapabilityFlags({
    programmeId: 'prog-web',
    programmeName: 'Web Fundamentals',
    programDoc: {
      id: 'prog-web',
      title: 'Web Fundamentals',
      hasEdclub: false,
      hasCodingLab: false,
    },
  });
  assert.equal(disabledFlags.hasEdclub, false);

  const studentGrantFlags = resolveProgrammeCapabilityFlags({
    programmeId: 'prog-web',
    programmeName: 'Web Fundamentals',
    programDoc: {
      id: 'prog-web',
      title: 'Web Fundamentals',
      hasEdclub: false,
      hasCodingLab: false,
    },
    enrollmentDoc: {
      featureAccess: { edClub: true },
    },
  });
  assert.equal(studentGrantFlags.hasEdclub, true);
});

test('resolveLearnerCapabilityUnion ORs capabilities across active programmes and enters basicHistoricalOnlyMode when all programmes expired', () => {
  const activeCombined = resolveLearnerCapabilityUnion([
    {
      programmeId: 'p1',
      programmeName: 'Digital Literacy',
      isActive: true,
      isExpired: false,
      isExpiredOneOff: false,
      lifecyclePolicy: 'RENEWABLE',
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: true,
    },
    {
      programmeId: 'p2',
      programmeName: '3D Game Coding',
      isActive: true,
      isExpired: false,
      isExpiredOneOff: false,
      lifecyclePolicy: 'RENEWABLE',
      hasResources: true,
      hasAssessments: false,
      hasLiveClasses: true,
      hasCodingLab: true,
      hasEdclub: false,
    },
  ]);

  assert.equal(activeCombined.hasActiveProgrammes, true);
  assert.equal(activeCombined.hasCodingLab, true);
  assert.equal(activeCombined.hasEdclub, true);
  assert.equal(activeCombined.hasLiveClasses, true);
  assert.equal(activeCombined.basicHistoricalOnlyMode, false);

  const expiredOnlyCombined = resolveLearnerCapabilityUnion([
    {
      programmeId: 'p1',
      programmeName: 'Term 1 Coding',
      isActive: false,
      isExpired: true,
      isExpiredOneOff: true,
      lifecyclePolicy: 'ONE_OFF',
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasCodingLab: true,
      hasEdclub: true,
    },
  ]);

  assert.equal(expiredOnlyCombined.hasActiveProgrammes, false);
  assert.equal(expiredOnlyCombined.hasOnlyExpiredProgrammes, true);
  assert.equal(expiredOnlyCombined.basicHistoricalOnlyMode, true);
});

test('evaluateCodingLabLaunchEligibility aligns dashboard, playground guard, and server API gate', () => {
  // 1. Programme includes Coding Lab -> allowed
  const programmeEnabled = makeBaseEntitlement({
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: false,
      hasCodingLab: true,
      hasEdclub: false,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      activeProgrammeIds: ['prog-code'],
      activeProgrammeTitles: ['Coding Lab'],
      expiredProgrammeIds: [],
      codingLabAccess: resolveEffectiveCodingLabAccess({
        studentDoc: { id: 'stu-1', schoolId: 'school-alpha' },
        schoolDoc: { id: 'school-alpha' },
        programmeHasCodingLab: true,
        now: NOW,
      }),
    },
  });
  const res1 = evaluateCodingLabLaunchEligibility(programmeEnabled);
  assert.equal(res1.allowed, true);
  assert.equal(res1.reasonCode, 'PROGRAMME_ENTITLEMENT');

  // 2. Super Admin grant override unlocks Coding Lab even during historical mode when not blocked/revoked
  const adminGrantDecision = resolveEffectiveCodingLabAccess({
    studentDoc: {
      id: 'stu-1',
      schoolId: 'school-alpha',
      codingLabAccessOverride: buildStudentCodingLabOverridePayload({
        mode: 'GRANT',
        reason: 'Special Coding Lab showcase access',
        expiresAt: FUTURE,
        actorUid: 'super-1',
        actorName: 'Super Admin',
        now: NOW,
      }),
    },
    schoolDoc: { id: 'school-alpha' },
    programmeHasCodingLab: false,
    now: NOW,
  });
  const grantEntitlement = makeBaseEntitlement({
    isLocked: true,
    status: 'LOCKED',
    basicHistoricalOnlyMode: true,
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: false,
      hasLiveClasses: false,
      hasCodingLab: true,
      hasEdclub: false,
      hasActiveProgrammes: false,
      hasOnlyExpiredProgrammes: true,
      basicHistoricalOnlyMode: true,
      activeProgrammeIds: [],
      activeProgrammeTitles: [],
      expiredProgrammeIds: ['prog-old'],
      codingLabAccess: adminGrantDecision,
    },
  });
  const res2 = evaluateCodingLabLaunchEligibility(grantEntitlement);
  assert.equal(res2.allowed, true);
  assert.equal(res2.reasonCode, 'STUDENT_GRANT_OVERRIDE');
  assert.equal(isPortalRouteAllowedDuringLockdown('/coding-lab', grantEntitlement), true);

  // 3. Payment restriction / manual lock blocks Coding Lab even with school override
  const schoolOpen = buildSchoolCodingLabOverridePayload({
    mode: 'OPEN',
    reason: 'School term',
    expiresAt: FUTURE,
    actorUid: 'super-1',
    actorName: 'Super Admin',
    now: NOW,
  });
  const blockedEntitlement = makeBaseEntitlement({
    isLocked: true,
    hasPaymentRestriction: true,
    hasNonPaymentRestriction: true,
    isManuallyLocked: true,
    status: 'LOCKED',
    effectiveCapabilities: {
      hasResources: false,
      hasAssessments: false,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: false,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      activeProgrammeIds: ['prog-code'],
      activeProgrammeTitles: ['Coding Lab'],
      expiredProgrammeIds: [],
      codingLabAccess: resolveEffectiveCodingLabAccess({
        studentDoc: { id: 'stu-1', schoolId: 'school-alpha' },
        schoolDoc: { id: 'school-alpha', codingLabAccessOverride: schoolOpen },
        programmeHasCodingLab: true,
        isAccountBlocked: true,
        now: NOW,
      }),
    },
  });
  const res3 = evaluateCodingLabLaunchEligibility(blockedEntitlement);
  assert.equal(res3.allowed, false);
  assert.equal(res3.reasonCode, 'PORTAL_LOCKED');

  // 4. Individual REVOKE wins over Coding Lab programme
  const revokeEntitlement = makeBaseEntitlement({
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: false,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      activeProgrammeIds: ['prog-code'],
      activeProgrammeTitles: ['Coding Lab'],
      expiredProgrammeIds: [],
      codingLabAccess: resolveEffectiveCodingLabAccess({
        studentDoc: {
          id: 'stu-1',
          codingLabAccessOverride: buildStudentCodingLabOverridePayload({
            mode: 'REVOKE',
            reason: 'Individual restriction',
            expiresAt: null,
            actorUid: 'super-1',
            actorName: 'Super Admin',
            now: NOW,
          }),
        },
        programmeHasCodingLab: true,
        now: NOW,
      }),
    },
  });
  const res4 = evaluateCodingLabLaunchEligibility(revokeEntitlement);
  assert.equal(res4.allowed, false);
  assert.equal(res4.reasonCode, 'STUDENT_REVOKE_OVERRIDE');

  // 5. Historical only without override -> expired message
  const historicalEnt = makeBaseEntitlement({
    basicHistoricalOnlyMode: true,
    hasActiveProgrammes: false,
    hasOnlyExpiredProgrammes: true,
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: false,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: false,
      hasActiveProgrammes: false,
      hasOnlyExpiredProgrammes: true,
      basicHistoricalOnlyMode: true,
      activeProgrammeIds: [],
      activeProgrammeTitles: [],
      expiredProgrammeIds: ['prog-old'],
    },
  });
  const res5 = evaluateCodingLabLaunchEligibility(historicalEnt);
  assert.equal(res5.allowed, false);
  assert.equal(res5.reasonCode, 'HISTORICAL_ONLY');

  // 6. Active non-coding-lab programme -> clear non-entitled denial
  const noLabEnt = makeBaseEntitlement();
  const res6 = evaluateCodingLabLaunchEligibility(noLabEnt);
  assert.equal(res6.allowed, false);
  assert.equal(res6.reasonCode, 'NO_CODING_LAB_PROGRAMME');
});

test('evaluateEdClubAccess distinguishes ACTIVE, NOT_INCLUDED_IN_PROGRAMME, HISTORICAL_ONLY, ACCOUNT_LOCKED, INTEGRATION_DISABLED, and MISSING_LAUNCH_CONFIG', () => {
  const entitled = makeBaseEntitlement({
    effectiveCapabilities: {
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: false,
      hasCodingLab: false,
      hasEdclub: true,
      hasActiveProgrammes: true,
      hasOnlyExpiredProgrammes: false,
      basicHistoricalOnlyMode: false,
      activeProgrammeIds: ['dl-1'],
      activeProgrammeTitles: ['Digital Literacy'],
      expiredProgrammeIds: [],
    },
  });

  // Active default URL
  const activeRes = evaluateEdClubAccess({
    entitlement: entitled,
    edclubSettings: { enabled: true, portalUrl: 'https://www.edclub.com', title: 'Typing Club' },
  });
  assert.equal(activeRes.allowed, true);
  assert.equal(activeRes.status, 'ACTIVE');
  assert.equal(activeRes.portalUrl, DEFAULT_EDCLUB_PORTAL_URL);
  assert.equal(isPortalRouteAllowedByCapabilities('/portal/student/edge-club', entitled), true);

  // Programme custom URL normalized
  const customRes = evaluateEdClubAccess({
    entitlement: entitled,
    edclubSettings: { enabled: true },
    programConfig: { edclubUrl: 'alpha-academy.edclub.com' },
  });
  assert.equal(customRes.allowed, true);
  assert.equal(customRes.portalUrl, 'https://alpha-academy.edclub.com');

  // Integration paused
  const pausedRes = evaluateEdClubAccess({
    entitlement: entitled,
    edclubSettings: { enabled: false },
  });
  assert.equal(pausedRes.allowed, false);
  assert.equal(pausedRes.programmeEntitled, true);
  assert.equal(pausedRes.status, 'INTEGRATION_DISABLED');

  // Invalid / non-http launch config URL
  assert.equal(normalizeEdClubPortalUrl('javascript:alert(1)', ''), '');
  const missingUrlRes = evaluateEdClubAccess({
    entitlement: entitled,
    edclubSettings: { enabled: true, portalUrl: 'javascript:alert(1)' },
  });
  assert.equal(missingUrlRes.allowed, false);
  assert.equal(missingUrlRes.programmeEntitled, true);
  assert.equal(missingUrlRes.status, 'MISSING_LAUNCH_CONFIG');

  // Programme does not include Ed Club
  const unentitled = makeBaseEntitlement();
  const notIncludedRes = evaluateEdClubAccess({ entitlement: unentitled });
  assert.equal(notIncludedRes.allowed, false);
  assert.equal(notIncludedRes.status, 'NOT_INCLUDED_IN_PROGRAMME');
  assert.equal(isPortalRouteAllowedByCapabilities('/portal/student/edge-club', unentitled), false);

  // Historical only mode
  const historical = makeBaseEntitlement({
    basicHistoricalOnlyMode: true,
    hasActiveProgrammes: false,
    hasOnlyExpiredProgrammes: true,
    effectiveCapabilities: {
      ...entitled.effectiveCapabilities,
      hasActiveProgrammes: false,
      hasOnlyExpiredProgrammes: true,
      basicHistoricalOnlyMode: true,
    },
  });
  const histRes = evaluateEdClubAccess({ entitlement: historical });
  assert.equal(histRes.allowed, false);
  assert.equal(histRes.status, 'HISTORICAL_ONLY');

  // Account locked
  const locked = makeBaseEntitlement({
    isLocked: true,
    isManuallyLocked: true,
    hasNonPaymentRestriction: true,
  });
  const lockRes = evaluateEdClubAccess({ entitlement: locked });
  assert.equal(lockRes.allowed, false);
  assert.equal(lockRes.status, 'ACCOUNT_LOCKED');

  // Tutor / Admin preview bypasses lock gating for workspace preview
  const staffRes = evaluateEdClubAccess({ entitlement: null, isTutorOrAdmin: true });
  assert.equal(staffRes.allowed, true);
  assert.equal(staffRes.status, 'ACTIVE');
});

test('Coding Lab and Ed Club codebases enforce unified server verification, bounded queries, and zero window.open/stale gates', () => {
  const codingLabPage = fs.readFileSync(
    path.resolve('src/pages/CodingLabPlaygroundPage.tsx'),
    'utf8'
  );
  assert.match(codingLabPage, /resolveAuthoritativePortalEntitlement/);
  assert.match(codingLabPage, /evaluateCodingLabLaunchEligibility/);
  assert.match(codingLabPage, /verificationError/);
  assert.match(codingLabPage, /Retry Verification/);

  const gameService = fs.readFileSync(
    path.resolve('src/services/codingLab/CodingLabGameService.ts'),
    'utf8'
  );
  assert.match(gameService, /CodingLabServerDeniedError/);
  assert.match(gameService, /data\.fallback === true/);
  assert.doesNotMatch(gameService, /evaluateCodingLabAccess\s*\(/);

  const serverFn = fs.readFileSync(
    path.resolve('netlify/functions/coding-lab-game.ts'),
    'utf8'
  );
  assert.match(serverFn, /evaluateCodingLabLaunchEligibility/);

  const edClubBanner = fs.readFileSync(
    path.resolve('src/components/portal/EdClubLaunchBanner.tsx'),
    'utf8'
  );
  assert.match(edClubBanner, /useSubscriptionEntitlement/);
  assert.match(edClubBanner, /evaluateEdClubAccess/);
  assert.match(edClubBanner, /rel="noopener noreferrer"/);
  assert.doesNotMatch(edClubBanner, /window\.open/);

  const typingCard = fs.readFileSync(
    path.resolve('src/components/portal/TypingMastersAcademyCard.tsx'),
    'utf8'
  );
  assert.match(typingCard, /useSubscriptionEntitlement/);
  assert.match(typingCard, /evaluateEdClubAccess/);
  assert.match(typingCard, /limit\(40\)/);
  assert.match(typingCard, /rel="noopener noreferrer"/);
  assert.doesNotMatch(typingCard, /window\.open/);

  const edClubPage = fs.readFileSync(
    path.resolve('src/pages/portal/StudentEdgeClub.tsx'),
    'utf8'
  );
  assert.match(edClubPage, /useSubscriptionEntitlement/);
  assert.match(edClubPage, /PortalLockdownView/);
  assert.match(edClubPage, /TypingMastersAcademyCard/);

  const studentDashboard = fs.readFileSync(
    path.resolve('src/pages/portal/StudentDashboard.tsx'),
    'utf8'
  );
  assert.match(studentDashboard, /buildEntitlementSnapshotFingerprint/);
  assert.match(studentDashboard, /effectiveEdclubAllowed/);
  assert.doesNotMatch(studentDashboard, /isEdclubAllowed && capEdclub/);

  const adminProgramForm = fs.readFileSync(
    path.resolve('src/pages/admin/AdminProgramForm.tsx'),
    'utf8'
  );
  assert.match(adminProgramForm, /hasEdclub:\s*Boolean\(formData\.hasEdclub\)/);
  assert.match(adminProgramForm, /hasEdClub:\s*Boolean\(formData\.hasEdclub\)/);
  assert.match(adminProgramForm, /hasCodingLab:\s*Boolean\(formData\.hasCodingLab\)/);
});
