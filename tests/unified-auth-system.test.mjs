import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  UNIFIED_AUTH_MESSAGES,
  classifyLoginIdentifier,
  sanitizeInternalReturnPath,
  isReturnPathAllowedForWorkspace,
  resolveAuthorizedWorkspaces,
  evaluateUnifiedGoogleSignIn,
  resolveDestinationForWorkspace,
  userHasAlternativeSignInMethod,
  pickValidatedPreferredWorkspace,
} from '../api/_lib/unified-auth-core.ts';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

// ============================================================================
// PART A: IDENTIFIER CLASSIFICATION (PASSWORD vs STUDENT ACCESS-CODE ROUTING)
// ============================================================================

test('classifyLoginIdentifier accurately separates real emails from student usernames/IDs/handles', () => {
  assert.deepEqual(classifyLoginIdentifier('parent@example.com'), {
    cleaned: 'parent@example.com',
    isRealEmail: true,
    looksLikeAccessCodeCandidate: false,
  });

  assert.deepEqual(classifyLoginIdentifier('  ADA_CODER_2026  '), {
    cleaned: 'ADA_CODER_2026',
    isRealEmail: false,
    looksLikeAccessCodeCandidate: true,
  });

  assert.deepEqual(classifyLoginIdentifier('@jaystar_kid'), {
    cleaned: '@jaystar_kid',
    isRealEmail: false,
    looksLikeAccessCodeCandidate: true,
  });

  assert.deepEqual(classifyLoginIdentifier('JBS–2026–001'), {
    cleaned: 'JBS-2026-001',
    isRealEmail: false,
    looksLikeAccessCodeCandidate: true,
  });

  // Synthetic .local emails must not be treated as real user emails
  const synthetic = classifyLoginIdentifier('student-42@jbs-portal.local');
  assert.equal(synthetic.isRealEmail, false);
  assert.equal(synthetic.looksLikeAccessCodeCandidate, true);
});

// ============================================================================
// PART B: ROLE & WORKSPACE RESOLUTION ACROSS EVERY ACCOUNT CATEGORY
// ============================================================================

test('resolveAuthorizedWorkspaces resolves every single-role account category accurately', () => {
  const cases = [
    {
      name: 'Platform Super Admin',
      input: { uid: 'u_admin', authEmail: 'admin@jaystarbliss.com', userDoc: { role: 'SUPER_ADMIN', status: 'ACTIVE', name: 'Chief Admin' } },
      expectedType: 'admin',
      expectedRoute: '/admin',
    },
    {
      name: 'Finance Sub-Admin',
      input: { uid: 'u_fin', authEmail: 'finance@jaystarbliss.com', userDoc: { role: 'FINANCE_ADMIN', status: 'ACTIVE' } },
      expectedType: 'admin',
      expectedRoute: '/admin',
    },
    {
      name: 'School Administrator',
      input: {
        uid: 'u_sch',
        authEmail: 'principal@crestview.edu',
        userDoc: { role: 'SCHOOL', schoolId: 'sch_01', schoolName: 'Crestview Academy', status: 'ACTIVE' },
        schoolDoc: { id: 'sch_01', name: 'Crestview Academy', adminUid: 'u_sch', status: 'ACTIVE' },
      },
      expectedType: 'school',
      expectedRoute: '/portal/school',
    },
    {
      name: 'Tutor / Staff',
      input: {
        uid: 'u_tutor',
        authEmail: 'tutor@jaystarbliss.com',
        userDoc: { role: 'TUTOR', status: 'ACTIVE' },
        tutorDoc: { name: 'Ms. Ada', status: 'ACTIVE' },
      },
      expectedType: 'staff',
      expectedRoute: '/portal/staff',
    },
    {
      name: 'Parent',
      input: {
        uid: 'u_parent',
        authEmail: 'parent@family.com',
        userDoc: { role: 'PARENT', status: 'ACTIVE' },
        parentDoc: { fullName: 'Mr. Bello', status: 'ACTIVE' },
      },
      expectedType: 'parent',
      expectedRoute: '/portal/parent',
    },
    {
      name: 'Individual Student',
      input: {
        uid: 'u_ind_stu',
        authEmail: 'learner@gmail.com',
        userDoc: { role: 'INDIVIDUAL_STUDENT', status: 'ACTIVE', isIndependent: true },
        studentDoc: { id: 'ind_1', username: 'learner_01', isIndependent: true, status: 'ACTIVE' },
      },
      expectedType: 'student',
      expectedRoute: '/portal/student',
      expectedRegType: 'individual',
    },
    {
      name: 'School Student (strictly separated from School Admin)',
      input: {
        uid: 'u_sch_stu',
        authEmail: 'student-77@jbs-portal.local',
        userDoc: { role: 'STUDENT', schoolId: 'sch_01', schoolName: 'Crestview Academy', studentDocId: 'stu_77', status: 'ACTIVE' },
        studentDoc: { id: 'stu_77', schoolId: 'sch_01', schoolName: 'Crestview Academy', username: 'kemi_jbs', status: 'ACTIVE' },
        // Even if a schoolDoc is accidentally passed without adminUid/SCHOOL role, student MUST NOT get school admin workspace
        schoolDoc: { id: 'sch_01', name: 'Crestview Academy', adminUid: 'u_sch' },
      },
      expectedType: 'student',
      expectedRoute: '/portal/student',
      expectedRegType: 'school',
    },
  ];

  for (const c of cases) {
    const res = resolveAuthorizedWorkspaces(c.input);
    assert.equal(res.ok, true, `${c.name} should resolve ok`);
    assert.equal(res.workspaces.length, 1, `${c.name} should have exactly 1 workspace`);
    assert.equal(res.workspaces[0].type, c.expectedType, `${c.name} workspace type`);
    assert.equal(res.workspaces[0].route, c.expectedRoute, `${c.name} workspace route`);
    if (c.expectedRegType) {
      assert.equal(res.workspaces[0].studentRegistrationType, c.expectedRegType);
    }
  }
});

test('resolveAuthorizedWorkspaces supports multi-role accounts and prioritizes primary role', () => {
  const adminAndParent = resolveAuthorizedWorkspaces({
    uid: 'u_multi_1',
    authEmail: 'director@jaystarbliss.com',
    userDoc: { role: 'SUPER_ADMIN', status: 'ACTIVE', fullName: 'Director Tunde' },
    parentDoc: { fullName: 'Director Tunde', status: 'ACTIVE' },
  });
  assert.equal(adminAndParent.ok, true);
  assert.equal(adminAndParent.workspaces.length, 2);
  assert.equal(adminAndParent.workspaces[0].type, 'admin');
  assert.equal(adminAndParent.workspaces[1].type, 'parent');

  const tutorAndParent = resolveAuthorizedWorkspaces({
    uid: 'u_multi_2',
    authEmail: 'tutor.parent@jaystarbliss.com',
    userDoc: { role: 'STAFF', status: 'ACTIVE' },
    tutorDoc: { status: 'ACTIVE' },
    parentDoc: { status: 'ACTIVE' },
  });
  assert.equal(tutorAndParent.ok, true);
  assert.deepEqual(
    tutorAndParent.workspaces.map((w) => w.type),
    ['staff', 'parent']
  );
});

test('resolveAuthorizedWorkspaces blocks suspended, disabled, portalAccessEnabled=false, and expired temp password accounts', () => {
  // Disabled in Firebase Auth
  const disabledRes = resolveAuthorizedWorkspaces({
    uid: 'u_dis',
    authDisabled: true,
    userDoc: { role: 'PARENT', status: 'ACTIVE' },
  });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.code, 'ACCOUNT_RESTRICTED');

  // Suspended in Firestore
  const suspendedRes = resolveAuthorizedWorkspaces({
    uid: 'u_susp',
    userDoc: { role: 'STUDENT', accountStatus: 'SUSPENDED' },
  });
  assert.equal(suspendedRes.ok, false);
  assert.equal(suspendedRes.code, 'ACCOUNT_RESTRICTED');

  // Student portalAccessEnabled === false
  const portalDisabledRes = resolveAuthorizedWorkspaces({
    uid: 'u_no_portal',
    userDoc: { role: 'STUDENT', status: 'ACTIVE' },
    studentDoc: { id: 'stu_x', status: 'ACTIVE', portalAccessEnabled: false },
  });
  assert.equal(portalDisabledRes.ok, false);
  assert.equal(portalDisabledRes.code, 'ACCOUNT_RESTRICTED');

  // Expired temporary school activation password
  const expiredTempRes = resolveAuthorizedWorkspaces({
    uid: 'u_temp_exp',
    userDoc: {
      role: 'SCHOOL',
      status: 'ACTIVE',
      forcePasswordReset: true,
      tempPasswordExpiresAt: '2020-01-01T00:00:00.000Z',
    },
  });
  assert.equal(expiredTempRes.ok, false);
  assert.equal(expiredTempRes.code, 'TEMP_PASSWORD_EXPIRED');
  assert.equal(expiredTempRes.error, UNIFIED_AUTH_MESSAGES.TEMP_PASSWORD_EXPIRED);
});

// ============================================================================
// PART C: UNIFIED GOOGLE SIGN-IN & ONE TAP ANTI-DUPLICATION / ANTI-AUTO-MERGE
// ============================================================================

test('evaluateUnifiedGoogleSignIn permits explicitly linked accounts across all roles (One Tap & Popup)', () => {
  const linkedParent = evaluateUnifiedGoogleSignIn({
    uid: 'u_p_linked',
    tokenEmail: 'parent.linked@gmail.com',
    tokenEmailVerified: true,
    viaOneTap: true,
    providerData: [
      { providerId: 'password', email: 'parent.linked@gmail.com' },
      { providerId: 'google.com', email: 'parent.linked@gmail.com' },
    ],
    userDoc: {
      role: 'PARENT',
      status: 'ACTIVE',
      googleAuthLinked: true,
      googleEmail: 'parent.linked@gmail.com',
    },
  });
  assert.equal(linkedParent.allowed, true);
  if (linkedParent.allowed) {
    assert.equal(linkedParent.resolution.workspaces[0].type, 'parent');
  }

  const linkedStudent = evaluateUnifiedGoogleSignIn({
    uid: 'u_s_linked',
    tokenEmail: 'student.linked@gmail.com',
    tokenEmailVerified: true,
    viaOneTap: true,
    providerData: [{ providerId: 'google.com', email: 'student.linked@gmail.com' }],
    userDoc: {
      role: 'STUDENT',
      status: 'ACTIVE',
      googleAuthLinked: true,
      googleEmail: 'student.linked@gmail.com',
    },
    studentDoc: {
      id: 'stu_1',
      status: 'ACTIVE',
      googleAuthLinked: true,
      googleEmail: 'student.linked@gmail.com',
    },
  });
  assert.equal(linkedStudent.allowed, true);
  if (linkedStudent.allowed) {
    assert.equal(linkedStudent.resolution.workspaces[0].type, 'student');
  }
});

test('evaluateUnifiedGoogleSignIn blocks unlinked email match without auto-merging and flags silent popup attach for unlink', () => {
  const unlinkedPopup = evaluateUnifiedGoogleSignIn({
    uid: 'u_pw_only',
    tokenEmail: 'tutor.unlinked@gmail.com',
    tokenEmailVerified: true,
    viaOneTap: false,
    providerData: [
      { providerId: 'password', email: 'tutor.unlinked@gmail.com' },
      { providerId: 'google.com', email: 'tutor.unlinked@gmail.com' },
    ],
    userDoc: {
      role: 'TUTOR',
      status: 'ACTIVE',
      email: 'tutor.unlinked@gmail.com',
      // Never explicitly linked Google
    },
  });
  assert.equal(unlinkedPopup.allowed, false);
  if (!unlinkedPopup.allowed) {
    assert.equal(unlinkedPopup.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal(unlinkedPopup.error, UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED);
    assert.equal(unlinkedPopup.shouldUnlinkSilentGoogleProvider, true);
    assert.equal(unlinkedPopup.shouldDeleteOrphanAuthUser, false);
  }
});

test('evaluateUnifiedGoogleSignIn rejects unknown Google users and marks freshly created popup orphans for deletion (never One Tap)', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const popupOrphan = evaluateUnifiedGoogleSignIn({
    uid: 'orphan_1',
    tokenEmail: 'brandnew@gmail.com',
    tokenEmailVerified: true,
    viaOneTap: false,
    authCreationTime: '2026-12-27T11:59:58Z',
    authLastSignInTime: '2026-12-27T11:59:58Z',
    providerData: [{ providerId: 'google.com', email: 'brandnew@gmail.com' }],
    userDoc: null,
    nowMs: now,
  });
  assert.equal(popupOrphan.allowed, false);
  if (!popupOrphan.allowed) {
    assert.equal(popupOrphan.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal(popupOrphan.shouldDeleteOrphanAuthUser, true);
  }

  const oneTapUnknown = evaluateUnifiedGoogleSignIn({
    uid: 'orphan_2',
    tokenEmail: 'brandnew@gmail.com',
    tokenEmailVerified: true,
    viaOneTap: true,
    authCreationTime: '2026-12-27T11:59:58Z',
    authLastSignInTime: '2026-12-27T11:59:58Z',
    providerData: [{ providerId: 'google.com', email: 'brandnew@gmail.com' }],
    userDoc: null,
    nowMs: now,
  });
  assert.equal(oneTapUnknown.allowed, false);
  if (!oneTapUnknown.allowed) {
    assert.equal(oneTapUnknown.shouldDeleteOrphanAuthUser, false);
  }
});

test('evaluateUnifiedGoogleSignIn preserves legacy Google-only non-student accounts while still requiring explicit link for students', () => {
  const legacyAdmin = evaluateUnifiedGoogleSignIn({
    uid: 'legacy_admin',
    tokenEmail: 'founder@gmail.com',
    tokenEmailVerified: true,
    providerData: [{ providerId: 'google.com', email: 'founder@gmail.com' }],
    userDoc: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
  });
  assert.equal(legacyAdmin.allowed, true);

  const unlinkedStudent = evaluateUnifiedGoogleSignIn({
    uid: 'student_no_flag',
    tokenEmail: 'kid@gmail.com',
    tokenEmailVerified: true,
    providerData: [{ providerId: 'google.com', email: 'kid@gmail.com' }],
    userDoc: { role: 'STUDENT', status: 'ACTIVE' },
    studentDoc: { id: 'stu_9', status: 'ACTIVE' },
  });
  assert.equal(unlinkedStudent.allowed, false);
});

// ============================================================================
// PART D: SAFE POST-LOGIN REDIRECTS & WORKSPACE PREFERENCE VALIDATION
// ============================================================================

test('sanitizeInternalReturnPath blocks open redirects and cross-role deep links', () => {
  assert.equal(sanitizeInternalReturnPath('https://evil.example/phish'), null);
  assert.equal(sanitizeInternalReturnPath('//evil.example/phish'), null);
  assert.equal(sanitizeInternalReturnPath('/javascript:alert(1)'), null);
  assert.equal(sanitizeInternalReturnPath('/portal/parent/billing?tab=invoices'), '/portal/parent/billing?tab=invoices');

  const parentWs = {
    id: 'parent',
    type: 'parent',
    role: 'PARENT',
    label: 'Parent Portal',
    description: '',
    route: '/portal/parent',
  };
  const adminWs = {
    id: 'admin',
    type: 'admin',
    role: 'SUPER_ADMIN',
    label: 'Platform Administration',
    description: '',
    route: '/admin',
  };

  assert.equal(isReturnPathAllowedForWorkspace('/portal/parent/billing', parentWs), true);
  assert.equal(isReturnPathAllowedForWorkspace('/portal/student/exams', parentWs), false);
  assert.equal(isReturnPathAllowedForWorkspace('/admin/settings', parentWs), false);
  assert.equal(isReturnPathAllowedForWorkspace('/portal', parentWs), false);
  assert.equal(resolveDestinationForWorkspace(parentWs, '/admin/settings'), '/portal/parent');
  assert.equal(resolveDestinationForWorkspace(parentWs, '/portal/parent/billing'), '/portal/parent/billing');
  assert.equal(resolveDestinationForWorkspace(adminWs, '/admin/students'), '/admin/students');
});

test('pickValidatedPreferredWorkspace never grants access to a revoked workspace', () => {
  const authorized = [
    { id: 'parent', type: 'parent', role: 'PARENT', label: 'Parent Portal', description: '', route: '/portal/parent' },
  ];
  assert.equal(pickValidatedPreferredWorkspace(authorized, 'admin'), null);
  assert.equal(pickValidatedPreferredWorkspace(authorized, 'parent')?.type, 'parent');
});

test('userHasAlternativeSignInMethod protects all roles against locking themselves out when disconnecting Google', () => {
  assert.equal(
    userHasAlternativeSignInMethod({
      providerData: [
        { providerId: 'password', email: 'u@example.com' },
        { providerId: 'google.com', email: 'u@example.com' },
      ],
    }),
    true
  );
  assert.equal(
    userHasAlternativeSignInMethod({
      providerData: [{ providerId: 'google.com', email: 'u@example.com' }],
      studentDoc: { username: 'ada', accessCodeHash: 'abc' },
    }),
    true
  );
  assert.equal(
    userHasAlternativeSignInMethod({
      providerData: [{ providerId: 'google.com', email: 'u@example.com' }],
      userDoc: { role: 'PARENT' },
    }),
    false
  );
});

// ============================================================================
// PART E: END-TO-END SOURCE CONTRACTS (UI, BACKEND ONE TAP, ROUTING, LOGOUT)
// ============================================================================

test('Unified Login Page uses split-screen reference layout with sticky community hero, no pre-login role selector, and exact shared credential copy', () => {
  const loginSrc = readSource('src/pages/SecurePortalLogin.tsx');
  const registerSrc = readSource('src/pages/Register.tsx');
  const workspaceSrc = readSource('src/components/auth/WorkspaceSelector.tsx');

  // Split-screen reference layout + swapped hero artwork + persistent full-height desktop split
  assert.ok(loginSrc.includes('register_studio_illustration_1798317169032.jpg'));
  assert.ok(loginSrc.includes('lg:h-screen lg:overflow-hidden'));
  assert.ok(loginSrc.includes('lg:overflow-y-auto'));
  assert.ok(registerSrc.includes('login_community_hub_1798393991823.jpg'));
  assert.ok(registerSrc.includes('lg:h-screen lg:overflow-hidden'));
  assert.ok(workspaceSrc.includes('register_studio_illustration_1798317169032.jpg'));
  assert.ok(workspaceSrc.includes('lg:h-screen lg:overflow-hidden'));
  assert.ok(loginSrc.includes('Welcome'));
  assert.ok(!loginSrc.includes('Sign in to continue to your Jaystarbliss workspace.'));
  assert.ok(loginSrc.includes('Continue with Google'));
  assert.ok(loginSrc.includes('Email, Username or Student ID'));
  assert.ok(loginSrc.includes('Password or Access Code'));
  assert.ok(
    loginSrc.includes('Students: enter your access code. Parents, tutors, staff and administrators: enter your password.'),
    'Must include exact supporting text for shared Password or Access Code field'
  );
  assert.ok(loginSrc.includes('Forgot password?'));
  assert.ok(loginSrc.includes('Create an account'));

  // Must NOT contain pre-login role tabs/selectors
  assert.ok(!loginSrc.includes('instituteTab'));
  assert.ok(!loginSrc.includes('Select your role'));

  // Must wire Google One Tap and multi-role WorkspaceSelector
  assert.ok(loginSrc.includes('initializeAndPromptGoogleOneTap'));
  assert.ok(loginSrc.includes('WorkspaceSelector'));
});

test('Backend unified-google-auth endpoint verifies One Tap RS256 JWKS tokens and never creates or auto-links accounts', () => {
  const backendSrc = readSource('netlify/functions/unified-google-auth.ts');

  assert.ok(backendSrc.includes('https://www.googleapis.com/oauth2/v3/certs'));
  assert.ok(backendSrc.includes('RSA-SHA256'));
  assert.ok(backendSrc.includes('verify_one_tap_credential'));
  assert.ok(backendSrc.includes('getUserByProviderUid("google.com"'));
  assert.ok(backendSrc.includes('createCustomToken'));
  assert.ok(backendSrc.includes('verifyIdToken(idToken, true)'));
  assert.ok(!backendSrc.includes('createUser('), 'One Tap / unified Google auth must NEVER auto-create Firebase users');
});

test('App.tsx wraps routes in AuthProvider and safely redirects all legacy login routes preserving query params', () => {
  const appSrc = readSource('src/App.tsx');
  assert.ok(appSrc.includes('<AuthProvider>'));
  const legacyRoutes = [
    '/login',
    '/portal/login',
    '/admin/login',
    '/student/login',
    '/parent/login',
    '/tutor/login',
    '/staff/login',
    '/school/login',
  ];
  for (const r of legacyRoutes) {
    assert.ok(appSrc.includes(`path="${r}"`), `Legacy login route ${r} must redirect safely to /portal`);
  }
});

test('Account & Sign-in Methods Google linking is exposed across ALL roles (PortalSettings + AdminSettings)', () => {
  const portalSettings = readSource('src/pages/portal/PortalSettings.tsx');
  const adminSettings = readSource('src/pages/admin/AdminSettings.tsx');
  assert.ok(portalSettings.includes('<AccountSignInMethods'));
  assert.ok(adminSettings.includes('<AccountSignInMethods'));
});

test('Logout suppresses Google One Tap auto-select and synchronizes across open browser tabs', () => {
  const oneTapSrc = readSource('src/lib/googleOneTap.ts');
  const authSvcSrc = readSource('src/lib/unifiedAuthService.ts');
  const portalLayout = readSource('src/components/portal/PortalLayout.tsx');
  const adminLayout = readSource('src/components/admin/AdminLayout.tsx');
  const timeoutCtx = readSource('src/contexts/SessionTimeoutContext.tsx');
  const protectedRoute = readSource('src/components/admin/ProtectedRoute.tsx');

  assert.ok(oneTapSrc.includes('disableAutoSelect'));
  assert.ok(oneTapSrc.includes('use_fedcm_for_prompt: true'));
  assert.ok(authSvcSrc.includes('suppressGoogleOneTapAutoSelect'));
  assert.ok(authSvcSrc.includes('LOGOUT_BROADCAST_KEY'));
  assert.ok(portalLayout.includes('performUnifiedLogout'));
  assert.ok(portalLayout.includes('Switch workspace'));
  assert.ok(adminLayout.includes('performUnifiedLogout'));
  assert.ok(adminLayout.includes('Switch workspace'));
  assert.ok(timeoutCtx.includes('suppressGoogleOneTapAutoSelect'));
  assert.ok(timeoutCtx.includes('broadcastMultiTabLogout'));
  assert.ok(protectedRoute.includes('LOGOUT_BROADCAST_KEY'));
});
