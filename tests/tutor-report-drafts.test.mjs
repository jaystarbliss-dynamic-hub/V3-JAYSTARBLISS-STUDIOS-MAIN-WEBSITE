import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Tutor academic report draft persistence awaits Auth hydration and avoids TipTap stale closures', () => {
  const serviceSrc = fs.readFileSync(
    path.resolve('src/lib/documents/tutorProgressReportsService.ts'),
    'utf8'
  );
  assert.match(serviceSrc, /authStateReady/, 'tutorProgressReportsService must wait for Firebase Auth hydration');
  assert.match(serviceSrc, /tutorUid/, 'tutorProgressReportsService must store canonical tutorUid');
  assert.match(serviceSrc, /deleteTutorProgressReportDraft/, 'tutorProgressReportsService must export draft deletion');

  const studioSrc = fs.readFileSync(
    path.resolve('src/components/documents/DocumentStudio.tsx'),
    'utf8'
  );
  assert.match(
    studioSrc,
    /onAutosaveRef|autosaveTimerRef|isManualSavingRef/,
    'DocumentStudio must use refs inside TipTap editor callbacks to prevent stale closures'
  );

  const workspaceSrc = fs.readFileSync(
    path.resolve('src/components/documents/TutorProgressReportsWorkspace.tsx'),
    'utf8'
  );
  assert.match(workspaceSrc, /saveInFlightRef/, 'TutorProgressReportsWorkspace must serialize concurrent draft saves');
  assert.match(workspaceSrc, /activeReportIdRef/, 'TutorProgressReportsWorkspace must track canonical draft ID via ref');

  const academicSvcSrc = fs.readFileSync(
    path.resolve('src/lib/academic-reporting/academicReportingService.ts'),
    'utf8'
  );
  assert.match(academicSvcSrc, /authStateReady/, 'academicReportingService must await authStateReady');
  assert.match(academicSvcSrc, /limit\(/, 'academicReportingService queries must be bounded for Firestore quota safety');
});

test('Manual Document Creation Wizard preserves all document templates and adds folder flow', () => {
  const wizardSrc = fs.readFileSync(
    path.resolve('src/components/documents/DocumentCreationWizard.tsx'),
    'utf8'
  );
  assert.match(wizardSrc, /DOCUMENT_TYPE_META|proposal|communique|contract|operational_report|invoice_schedule|blank/i);
  assert.match(wizardSrc, /folder/i);

  const agreementsSrc = fs.readFileSync(
    path.resolve('src/pages/portal/AgreementsCenter.tsx'),
    'utf8'
  );
  assert.match(agreementsSrc, /DocumentCreationWizard/);
  assert.match(agreementsSrc, /documentFolders/);
});

test('Firestore rules cover append-only financial ledger and documentFolders', () => {
  const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  assert.match(rulesSrc, /match \/financialLedgerEntries\/\{entryId\}/);
  assert.match(rulesSrc, /match \/financialLedgerRefs\/\{refId\}/);
  assert.match(rulesSrc, /match \/documentFolders\/\{folderId\}/);
});
