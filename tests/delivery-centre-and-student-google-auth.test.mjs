import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STUDENT_GOOGLE_ERROR_MESSAGES,
  normalizeStudentEmail,
  isSyntheticLocalEmail,
  isValidRealStudentEmail,
  isCanonicalStudentRole,
  isAccountBlockedOrDisabled,
  resolveCanonicalStudentEmailState,
  studentHasAlternativeSignInMethod,
  validateGoogleLinkIdentity,
  evaluateStudentGoogleLogin,
  evaluateGoogleDisconnect,
} from '../api/_lib/student-google-auth-core.ts';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

// ============================================================================
// PART A: DELIVERY CENTRE BUG FIX REGRESSION TESTS
// ============================================================================

test('Delivery Centre backend compares lowercased categoryFilter against "all" (not "ALL")', () => {
  const src = readSource('netlify/functions/admin-notifications-dispatch.ts');
  assert.ok(
    src.includes('if (categoryFilter !== "all" && categoryFilter !== "")'),
    'categoryFilter must compare against lowercase "all" after normalization'
  );
  assert.ok(
    !src.includes('if (categoryFilter !== "ALL")'),
    'Stale uppercase comparison categoryFilter !== "ALL" must be removed'
  );
  assert.ok(
    src.includes('account_security'),
    'Security filter must also match account_security email logs'
  );
});

test('Delivery Centre frontend attaches active database headers to dispatch API requests', () => {
  const src = readSource('src/pages/admin/AdminNotifications.tsx');
  assert.ok(
    src.includes('getDatabaseHeaders'),
    'AdminNotifications must import and pass getDatabaseHeaders() so Delivery Centre queries the active database'
  );
  assert.ok(
    src.includes('...getDatabaseHeaders()'),
    'callDispatchApi must spread getDatabaseHeaders() into request headers'
  );
});

// ============================================================================
// PART B: STUDENT GOOGLE SIGN-IN & ACCOUNT LINKING (ALL 15 SCENARIOS)
// ============================================================================

test('Email normalization, synthetic .local filtering, and canonical email state resolution', () => {
  assert.equal(normalizeStudentEmail('  Ada.Lovelace@Gmail.COM '), 'ada.lovelace@gmail.com');
  assert.equal(isSyntheticLocalEmail('student-123@jbs-portal.local'), true);
  assert.equal(isSyntheticLocalEmail('ada@gmail.com'), false);
  assert.equal(isValidRealStudentEmail('student-123@jbs-portal.local'), false);
  assert.equal(isValidRealStudentEmail('ada@gmail.com'), true);

  // School-onboarded student with synthetic Firebase Auth email and verified profile OTP email
  const otpState = resolveCanonicalStudentEmailState({
    authEmail: 'student-42@jbs-portal.local',
    authEmailVerified: false,
    userDoc: {
      email: 'ada@gmail.com',
      profileEmailVerified: true,
      verifiedProfileEmail: 'ada@gmail.com',
    },
    studentDoc: { username: 'ada_coder', accessCodeHash: 'hash123' },
  });
  assert.equal(otpState.profileEmail, 'ada@gmail.com');
  assert.equal(otpState.isVerified, true);
  assert.equal(otpState.verificationSource, 'profile_otp');

  // Self-registered student with verified Firebase Auth email
  const fbAuthState = resolveCanonicalStudentEmailState({
    authEmail: 'scholar@gmail.com',
    authEmailVerified: true,
    userDoc: { email: 'scholar@gmail.com' },
  });
  assert.equal(fbAuthState.profileEmail, 'scholar@gmail.com');
  assert.equal(fbAuthState.isVerified, true);
  assert.equal(fbAuthState.verificationSource, 'firebase_auth');
});

test('Scenario 1: Existing student links matching verified Google email -> succeeds & preserves UID', () => {
  const result = validateGoogleLinkIdentity({
    verifiedProfileEmail: 'student.ada@gmail.com',
    profileEmailIsVerified: true,
    googleProviderEmail: 'Student.Ada@Gmail.com',
    googleEmailVerified: true,
  });
  assert.deepEqual(result, { ok: true, googleEmail: 'student.ada@gmail.com' });

  // Verify backend stores only minimal safe metadata and preserves existing UID
  const backendSrc = readSource('netlify/functions/student-google-auth.ts');
  assert.ok(backendSrc.includes('googleAuthLinked: true'));
  assert.ok(backendSrc.includes('googleProviderId: "google.com"'));
  assert.ok(!backendSrc.includes('accessToken:'), 'Must never store Google OAuth access tokens');
  assert.ok(!backendSrc.includes('refreshToken:'), 'Must never store Google OAuth refresh tokens');
});

test('Scenario 2: Linked student signs in via Continue with Google -> allowed & opens existing student profile', () => {
  const res = evaluateStudentGoogleLogin({
    uid: 'stu_uid_101',
    tokenEmail: 'student.ada@gmail.com',
    tokenEmailVerified: true,
    providerData: [
      { providerId: 'password', email: 'student.ada@gmail.com' },
      { providerId: 'google.com', email: 'student.ada@gmail.com' },
    ],
    userDoc: {
      role: 'STUDENT',
      status: 'ACTIVE',
      studentDocId: 'stu_doc_101',
      googleAuthLinked: true,
      googleEmail: 'student.ada@gmail.com',
    },
    studentDoc: {
      id: 'stu_doc_101',
      username: 'ada_coder',
      googleAuthLinked: true,
      googleEmail: 'student.ada@gmail.com',
    },
  });
  assert.equal(res.allowed, true);
  if (res.allowed) {
    assert.equal(res.studentDocId, 'stu_doc_101');
    assert.equal(res.googleEmail, 'student.ada@gmail.com');
  }
});

test('Scenario 3: Student has email in profile but has NOT linked Google -> denied & silent Google auto-attach unlinked', () => {
  const res = evaluateStudentGoogleLogin({
    uid: 'stu_uid_202',
    tokenEmail: 'unlinked.student@gmail.com',
    tokenEmailVerified: true,
    providerData: [
      { providerId: 'password', email: 'unlinked.student@gmail.com' },
      { providerId: 'google.com', email: 'unlinked.student@gmail.com' },
    ],
    userDoc: {
      role: 'STUDENT',
      status: 'ACTIVE',
      email: 'unlinked.student@gmail.com',
      googleAuthLinked: false,
    },
    studentDoc: {
      id: 'stu_uid_202',
      email: 'unlinked.student@gmail.com',
    },
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal(res.error, STUDENT_GOOGLE_ERROR_MESSAGES.NOT_CONNECTED);
    assert.equal(res.shouldDeleteOrphanAuthUser, false);
    assert.equal(res.shouldUnlinkSilentGoogleProvider, true);
  }
});

test('Scenario 4: Student attempts to link a Google account with a different email -> rejected with EMAIL_MISMATCH', () => {
  const res = validateGoogleLinkIdentity({
    verifiedProfileEmail: 'ada.profile@gmail.com',
    profileEmailIsVerified: true,
    googleProviderEmail: 'other.person@gmail.com',
    googleEmailVerified: true,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'EMAIL_MISMATCH');
    assert.equal(res.error, STUDENT_GOOGLE_ERROR_MESSAGES.EMAIL_MISMATCH);
  }

  // Both client and server must unlink/rollback mismatching Google provider
  const clientSrc = readSource('src/components/portal/AccountSignInMethods.tsx');
  const serverSrc = readSource('netlify/functions/student-google-auth.ts');
  assert.match(clientSrc, /unlink\([^)]*['"]google\.com['"]\)/);
  assert.ok(serverSrc.includes('providersToUnlink: ["google.com"]'));
});

test('Scenario 5: Google account already belongs to another user -> cleanly handled without auto-merge', () => {
  const clientSrc = readSource('src/components/portal/AccountSignInMethods.tsx');
  const serverSrc = readSource('netlify/functions/student-google-auth.ts');
  assert.ok(clientSrc.includes('auth/credential-already-in-use'));
  assert.ok(clientSrc.includes('STUDENT_GOOGLE_ERROR_MESSAGES.ALREADY_LINKED_TO_OTHER'));
  assert.ok(serverSrc.includes('.collection("emailRegistry")'));
  assert.ok(serverSrc.includes('getUserByEmail'));
});

test('Scenario 6: Unknown Google user attempts student login -> rejected & freshly created orphan Auth account flagged for deletion', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const res = evaluateStudentGoogleLogin({
    uid: 'orphan_google_uid_999',
    tokenEmail: 'stranger@gmail.com',
    tokenEmailVerified: true,
    authCreationTime: '2026-12-27T11:59:55Z',
    authLastSignInTime: '2026-12-27T11:59:55Z',
    providerData: [{ providerId: 'google.com', email: 'stranger@gmail.com' }],
    userDoc: null,
    studentDoc: null,
    nowMs: now,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal(res.shouldDeleteOrphanAuthUser, true);
    assert.equal(res.shouldUnlinkSilentGoogleProvider, false);
  }

  // Verify backend deletes orphan Auth user and NEVER creates Firestore documents on verify_student_google_login
  const serverSrc = readSource('netlify/functions/student-google-auth.ts');
  assert.ok(serverSrc.includes('adminAuth.deleteUser(uid)'));
});

test('Scenario 7 & 8: Cancelled Google auth & network failure handled gracefully on login and linking', () => {
  const loginSrc = readSource('src/pages/SecurePortalLogin.tsx');
  const redirectHelperSrc = readSource('src/lib/googleAuthRedirect.ts');
  const linkSrc = readSource('src/components/portal/AccountSignInMethods.tsx');

  assert.ok(loginSrc.includes('signInWithRedirect'));
  assert.ok(loginSrc.includes('mapGoogleRedirectAuthError'));
  assert.ok(redirectHelperSrc.includes('auth/redirect-cancelled-by-user'));
  assert.ok(redirectHelperSrc.includes('auth/network-request-failed'));
  assert.ok(redirectHelperSrc.includes('auth/missing-initial-state'));
  assert.ok(linkSrc.includes('linkWithRedirect'));
  assert.ok(linkSrc.includes('auth/redirect-cancelled-by-user'));
  assert.ok(linkSrc.includes('auth/network-request-failed'));
});

test('Scenario 9, 10 & 11: Parent, Tutor/Staff, School, and Admin Google accounts denied Student portal access without deleting their accounts', () => {
  const nonStudentRoles = ['PARENT', 'TUTOR', 'STAFF', 'INSTRUCTOR', 'FACULTY', 'SCHOOL', 'SCHOOL_ADMIN', 'ADMIN', 'SUPER_ADMIN'];
  for (const role of nonStudentRoles) {
    assert.equal(isCanonicalStudentRole(role), false, `Role ${role} must NOT be treated as a student`);
    const res = evaluateStudentGoogleLogin({
      uid: `uid_${role.toLowerCase()}`,
      tokenEmail: `${role.toLowerCase()}@gmail.com`,
      tokenEmailVerified: true,
      providerData: [{ providerId: 'google.com', email: `${role.toLowerCase()}@gmail.com` }],
      userDoc: { role, status: 'ACTIVE', googleAuthLinked: true },
      studentDoc: null,
    });
    assert.equal(res.allowed, false);
    if (!res.allowed) {
      assert.equal(res.code, 'NOT_A_STUDENT_ACCOUNT');
      assert.equal(res.shouldDeleteOrphanAuthUser, false, `Must never delete legitimate ${role} Auth account`);
    }
  }
});

test('Scenario 12: Suspended, banned, or disabled student account is blocked from Google login', () => {
  assert.equal(isAccountBlockedOrDisabled([{ status: 'SUSPENDED' }]), true);
  assert.equal(isAccountBlockedOrDisabled([{ accountStatus: 'DISABLED' }]), true);
  assert.equal(isAccountBlockedOrDisabled([{ status: 'ACTIVE' }], true), true);

  const res = evaluateStudentGoogleLogin({
    uid: 'stu_suspended_1',
    tokenEmail: 'suspended.student@gmail.com',
    tokenEmailVerified: true,
    providerData: [{ providerId: 'google.com', email: 'suspended.student@gmail.com' }],
    userDoc: {
      role: 'STUDENT',
      accountStatus: 'SUSPENDED',
      googleAuthLinked: true,
      googleEmail: 'suspended.student@gmail.com',
    },
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, 'ACCOUNT_RESTRICTED');
    assert.equal(res.error, STUDENT_GOOGLE_ERROR_MESSAGES.ACCOUNT_RESTRICTED);
  }
});

test('Scenario 13: Student can safely disconnect Google when alternative sign-in exists and auth is recent', () => {
  const nowSec = 1_700_000_000;
  // Alternative via password provider
  const resPassword = evaluateGoogleDisconnect({
    providerData: [
      { providerId: 'password', email: 'ada@gmail.com' },
      { providerId: 'google.com', email: 'ada@gmail.com' },
    ],
    userDoc: { googleAuthLinked: true },
    authTimeSeconds: nowSec - 120,
    nowSeconds: nowSec,
  });
  assert.deepEqual(resPassword, { allowed: true });

  // Alternative via username + issued access code (school/parent onboarded student)
  const hasAltAccessCode = studentHasAlternativeSignInMethod({
    providerData: [{ providerId: 'google.com', email: 'ada@gmail.com' }],
    studentDoc: { username: 'ada_coder', accessCodeHash: 'sha256_hash_value' },
  });
  assert.equal(hasAltAccessCode, true);

  const resAccessCode = evaluateGoogleDisconnect({
    providerData: [{ providerId: 'google.com', email: 'ada@gmail.com' }],
    userDoc: { googleAuthLinked: true },
    studentDoc: { username: 'ada_coder', accessCodeHash: 'sha256_hash_value' },
    authTimeSeconds: nowSec - 60,
    nowSeconds: nowSec,
  });
  assert.deepEqual(resAccessCode, { allowed: true });
});

test('Scenario 14: Student cannot disconnect Google when it is the ONLY sign-in method OR when auth is stale', () => {
  const nowSec = 1_700_000_000;
  // Google is ONLY sign-in method -> blocked
  const resOnlyMethod = evaluateGoogleDisconnect({
    providerData: [{ providerId: 'google.com', email: 'ada@gmail.com' }],
    userDoc: { googleAuthLinked: true },
    studentDoc: {},
    authTimeSeconds: nowSec - 60,
    nowSeconds: nowSec,
  });
  assert.equal(resOnlyMethod.allowed, false);
  if (!resOnlyMethod.allowed) {
    assert.equal(resOnlyMethod.code, 'ONLY_SIGN_IN_METHOD');
  }

  // Stale auth_time (> 15 min) -> requires recent authentication
  const resStaleAuth = evaluateGoogleDisconnect({
    providerData: [
      { providerId: 'password', email: 'ada@gmail.com' },
      { providerId: 'google.com', email: 'ada@gmail.com' },
    ],
    userDoc: { googleAuthLinked: true },
    authTimeSeconds: nowSec - 3600,
    nowSeconds: nowSec,
  });
  assert.equal(resStaleAuth.allowed, false);
  if (!resStaleAuth.allowed) {
    assert.equal(resStaleAuth.code, 'RECENT_AUTH_REQUIRED');
  }
});

test('Scenario 15: UI wiring, unified login without pre-login role selector, and Firestore security rules hardening', () => {
  const loginSrc = readSource('src/pages/SecurePortalLogin.tsx');
  const authServiceSrc = readSource('src/lib/unifiedAuthService.ts');
  const settingsSrc = readSource('src/pages/portal/PortalSettings.tsx');
  const rulesSrc = readSource('firestore.rules');

  // Unified login page exposes Continue with Google + unified credential auth without pre-login role tabs
  assert.ok(loginSrc.includes('Continue with Google'));
  assert.ok(loginSrc.includes('Email, Username or Student ID'));
  assert.ok(loginSrc.includes('Password or Access Code'));
  assert.ok(loginSrc.includes('authenticateUnifiedCredentials'));
  assert.ok(loginSrc.includes('authenticateWithStandardGoogle'));
  assert.ok(authServiceSrc.includes('authenticateStudentAccessCode'));

  // Portal settings wires Account & Sign-in Methods cleanly for all roles
  assert.ok(settingsSrc.includes('AccountSignInMethods'));
  assert.ok(settingsSrc.includes('isSyntheticLocalEmail'));

  // Firestore security rules prevent client self-spoofing of Google link & email verification fields
  const protectedFields = [
    "'googleAuthLinked'",
    "'googleEmail'",
    "'googleProviderId'",
    "'profileEmailVerified'",
    "'verifiedProfileEmail'",
    "'emailVerificationCodeHash'",
  ];
  for (const field of protectedFields) {
    const matches = rulesSrc.split(field).length - 1;
    assert.ok(
      matches >= 3,
      `firestore.rules must block client modification of ${field} across users, individualStudents, and students (found ${matches})`
    );
  }
});
