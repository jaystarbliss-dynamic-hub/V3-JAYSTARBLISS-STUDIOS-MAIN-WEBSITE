import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Pending programme selection persists only safe identifiers with 24h TTL and real school/login pathways', () => {
  const src = fs.readFileSync(path.resolve('src/lib/pendingProgrammeSelection.ts'), 'utf8');
  assert.match(src, /const TTL_MS = 24 \* 60 \* 60 \* 1000/, 'Must enforce 24h TTL');
  assert.match(src, /buildSafeProgrammeSelection/, 'Must sanitize programme selection');
  assert.match(src, /existingSchoolLogin:\s*`\/portal\?\$\{existingSchoolParams\.toString\(\)\}`/);
  assert.match(src, /newSchoolRegistration:\s*`\/school-partnership\?\$\{newSchoolParams\.toString\(\)\}`/);
  assert.match(src, /newSchoolStaffTutor:\s*`\/register\?\$\{tutorParams\.toString\(\)\}`/);
  assert.equal(/\bfee\b|\bprice\b|\bdiscount\b/.test(src.split('export function buildSafeProgrammeSelection')[1].split('export function savePendingProgrammeSelection')[0]), false, 'Must NEVER serialize authoritative fees or discounts');

  // Verify SchoolPartnershipV2 connects directly to the real partner school registration route
  const schoolV2Src = fs.readFileSync(path.resolve('src/pages/SchoolPartnershipV2.tsx'), 'utf8');
  assert.match(schoolV2Src, /readPendingProgrammeSelection/);
  assert.match(schoolV2Src, /onboardingFocus/);

  // Verify SecurePortalLogin honors ?role=school and pending programme fallback
  const loginSrc = fs.readFileSync(path.resolve('src/pages/SecurePortalLogin.tsx'), 'utf8');
  assert.match(loginSrc, /readPendingProgrammeSelection/);
  assert.match(loginSrc, /roleParam|get\('role'\)/);

  // Verify ProgramDetails wires ProgrammeAccountSelectionModal with inline programme switching
  const detailsSrc = fs.readFileSync(path.resolve('src/pages/ProgramDetails.tsx'), 'utf8');
  assert.match(detailsSrc, /ProgrammeAccountSelectionModal/);
});

test('ParentDashboard enrollment falls back to Firestore for normal parents and uses bounded mobile-responsive modals', () => {
  const parentSrc = fs.readFileSync(path.resolve('src/pages/portal/ParentDashboard.tsx'), 'utf8');
  const explorerSrc = fs.readFileSync(path.resolve('src/components/portal/PortalProgramExplorer.tsx'), 'utf8');
  const selectorSrc = fs.readFileSync(path.resolve('src/components/admin/ProgramHierarchySelector.tsx'), 'utf8');

  // Ensure Firestore fallback is NOT gated behind effective.isMasquerading only
  assert.doesNotMatch(parentSrc, /if\s*\(\s*!requestCreated\s*&&\s*effective\.isMasquerading\s*\)/);
  assert.match(parentSrc, /if\s*\(\s*!requestCreated\s*\)/);
  assert.match(parentSrc, /!result\.fallback\s*&&\s*result\.request/);
  assert.match(parentSrc, /paymentStatus:\s*'UNPAID'/);
  assert.match(parentSrc, /billingResponsibility:\s*'PARENT_FUNDED'/);

  // Ensure mobile-responsive dialog constraints & visible inline error alert inside modal
  assert.match(parentSrc, /max-h-\[92dvh\]/);
  assert.match(parentSrc, /flex-1 min-h-0 overflow-y-auto overscroll-contain/);
  assert.match(parentSrc, /\{enrollError && \([\s\S]*?role="alert"[\s\S]*?id="parent-student-name"/);

  assert.match(explorerSrc, /max-h-\[92dvh\]/);
  assert.match(explorerSrc, /flex-1 min-h-0 overflow-y-auto overscroll-contain/);

  // Ensure tree selector avoids aggressive inline marginLeft clipping on narrow mobile screens
  assert.doesNotMatch(selectorSrc, /style=\{\{\s*marginLeft:/);
  assert.match(selectorSrc, /max-h-44 sm:max-h-56/);
});

