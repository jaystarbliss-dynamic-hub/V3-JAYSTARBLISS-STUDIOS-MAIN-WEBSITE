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
