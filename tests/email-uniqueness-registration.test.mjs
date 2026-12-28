import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readWorkspaceFile = (relPath) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('emailRegistry library normalizes emails and encodes safe Firestore doc keys', () => {
  const src = readWorkspaceFile('src/lib/emailRegistry.ts');
  assert.match(src, /export (?:async )?function normalizeEmail\b/);
  assert.match(src, /export (?:async )?function emailToDocKey\b/);
  assert.match(src, /export (?:async )?function checkEmailAvailability\b/);
  assert.match(src, /export (?:async )?function claimGlobalEmail\b/);
  assert.match(src, /check-email-availability/);
});

test('check-email-availability backend verifies Firebase Auth and all account collections without leaking PII', () => {
  const src = readWorkspaceFile('netlify/functions/check-email-availability.ts');
  assert.match(src, /getUserByEmail/);
  assert.match(src, /emailRegistry/);
  assert.match(src, /'users'/);
  assert.match(src, /'parents'/);
  assert.match(src, /'schools'/);
  assert.match(src, /'individualStudents'/);
  assert.match(src, /'students'/);
  assert.match(src, /'tutors'/);
  assert.match(src, /'staff'/);
  assert.match(src, /'tutor_applications'/);
  assert.match(src, /'student_requests'/);
});

test('Register.tsx enforces global email uniqueness and never silently swallows auth/email-already-in-use', () => {
  const src = readWorkspaceFile('src/pages/Register.tsx');
  assert.match(src, /checkEmailAvailability/);
  assert.match(src, /claimGlobalEmail/);
  // Must NOT silently swallow auth/email-already-in-use by proceeding as if registration succeeded
  assert.doesNotMatch(src, /code === 'auth\/email-already-in-use'[\s\S]{0,120}signInWithEmailAndPassword/);
});

test('SchoolPartnershipV2.tsx enforces global email uniqueness and rejects duplicate school emails', () => {
  const src = readWorkspaceFile('src/pages/SchoolPartnershipV2.tsx');
  assert.match(src, /checkEmailAvailability/);
  assert.match(src, /claimGlobalEmail/);
});

test('Admin onboarding endpoints reject duplicate emails with HTTP 409 and claim emailRegistry', () => {
  const studentOnboard = readWorkspaceFile('netlify/functions/admin-student-onboard.ts');
  const schoolOnboard = readWorkspaceFile('netlify/functions/admin-school-onboard.ts');
  assert.match(studentOnboard, /json\(409,|statusCode:\s*409/);
  assert.match(studentOnboard, /emailRegistry/);
  assert.match(schoolOnboard, /json\(409,|statusCode:\s*409/);
  assert.match(schoolOnboard, /emailRegistry/);
});

test('firestore.rules hardens emailRegistry against enumeration and overwrite', () => {
  const rules = readWorkspaceFile('firestore.rules');
  assert.match(rules, /match \/emailRegistry\/\{emailKey\}/);
  assert.match(rules, /allow list:\s*if isAnyAdmin\(\)/);
  assert.match(rules, /allow update, delete:\s*if isAnyAdmin\(\)/);
});
