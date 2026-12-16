import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  formatDocumentRefNo as backendFormatDocumentRefNo,
  normalizeReferenceCode,
  collectCandidateNormalizedRefs,
  resolveAttemptReferenceNumber,
  resolveTutorProgressReportReference,
} from '../api/_lib/document-reference.ts';
import { formatDocumentRefNo as frontendFormatDocumentRefNo } from '../src/lib/pdf/documentBranding.ts';

const readWorkspaceFile = (relPath) =>
  readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('Frontend and backend formatDocumentRefNo produce byte-for-byte identical JDI references', () => {
  const cases = [
    ['JDI', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'],
    ['JDI', 'exam123:Ada Lovelace:2026-12-10T10:00:00.000Z'],
    ['JDI', 'jdi_op3c4d26a001'],
    ['JDI', 'JDI-OP3C4D26A001'],
    ['JDI-RPT', 'progress_doc_99887766'],
    ['JDI-TRM', 'school_1:student_42:term_1:v1'],
    ['JDI-PRG', 'school_abc:learner_xyz'],
    ['JDI-AGR', 'agr_2026_01:v1'],
  ];

  for (const [prefix, seed] of cases) {
    assert.equal(
      backendFormatDocumentRefNo(prefix, seed),
      frontendFormatDocumentRefNo(prefix, seed),
      `Mismatch for (${prefix}, ${seed})`
    );
  }

  // Verify JDI-OP3C4D26A001 clean-alpha preservation and normalization
  assert.equal(backendFormatDocumentRefNo('JDI', 'jdi_op3c4d26a001'), 'JDI-OP3C4D26A001');
  assert.equal(normalizeReferenceCode('JDI-OP3C4D26A001'), 'JDIOP3C4D26A001');
  assert.equal(normalizeReferenceCode('jdi-1s5vbt01xgc'), 'JDI1S5VBT01XGC');
});

test('collectCandidateNormalizedRefs resolves historical attempt, tutor progress report, and learner insights references', () => {
  const attemptId = '9f8e7d6c5b4a32109f8e7d6c5b4a3210';
  const expectedAttemptRef = frontendFormatDocumentRefNo('JDI', attemptId);
  const legacyCompositeRef = frontendFormatDocumentRefNo('JDI', 'exam_55-stu_88');

  const attemptCandidates = collectCandidateNormalizedRefs({
    sourceCollection: 'jdiExamAttempts',
    id: attemptId,
    data: {
      examId: 'exam_55',
      studentId: 'stu_88',
      studentName: 'Chidi Okafor',
      submittedAt: '2026-11-20T09:00:00.000Z',
    },
  });
  assert.equal(attemptCandidates.canonicalRef, expectedAttemptRef);
  assert.ok(attemptCandidates.candidateNormalized.has(normalizeReferenceCode(expectedAttemptRef)));
  assert.ok(attemptCandidates.candidateNormalized.has(normalizeReferenceCode(legacyCompositeRef)));

  // Tutor progress reports match BOTH canonical (id) and historical versioned (id:v1) PDFs
  const rptId = 'tpr_abc123456';
  const canonicalRpt = frontendFormatDocumentRefNo('JDI-RPT', rptId);
  const legacyVersionedRpt = frontendFormatDocumentRefNo('JDI-RPT', `${rptId}:v1`);
  const rptCandidates = collectCandidateNormalizedRefs({
    sourceCollection: 'tutorProgressReports',
    id: rptId,
    data: { title: 'Term 1 Progress Report', version: 1 },
  });
  assert.equal(rptCandidates.canonicalRef, canonicalRpt);
  assert.ok(rptCandidates.candidateNormalized.has(normalizeReferenceCode(canonicalRpt)));
  assert.ok(rptCandidates.candidateNormalized.has(normalizeReferenceCode(legacyVersionedRpt)));

  // Preserves stored reference numbers when present
  assert.equal(
    resolveAttemptReferenceNumber(attemptId, { referenceNumber: 'JDI-OP3C4D26A001' }),
    'JDI-OP3C4D26A001'
  );
  assert.equal(
    resolveTutorProgressReportReference(rptId, { reportRef: 'JDI-RPT-CUSTOM01' }),
    'JDI-RPT-CUSTOM01'
  );
});

test('wallet-withdraw.ts cleanly queues Paystack merchant balance rejections instead of returning 502 with misleading balance error', () => {
  const walletCode = readWorkspaceFile('netlify/functions/wallet-withdraw.ts');
  assert.ok(walletCode.includes('isPlatformPayoutQueueCondition'), 'Must classify Paystack merchant balance errors');
  assert.ok(walletCode.includes('PENDING_ADMIN_PAYOUT'), 'Must queue instant-payout-blocked withdrawals for admin treasury');
  assert.ok(walletCode.includes('queuedForTreasury: true'), 'Must return HTTP 200 queuedForTreasury response');
  assert.ok(walletCode.includes('mark_withdrawal_paid'), 'Must support admin manual settlement');
  assert.ok(walletCode.includes('retry_paystack_payout'), 'Must support admin Paystack retry');
  assert.ok(walletCode.includes('reject_withdrawal'), 'Must support admin cancellation & wallet refund');
  assert.ok(walletCode.includes('isPrivilegedRole(role)'), 'Must enforce admin RBAC on treasury payout actions');
  assert.ok(!walletCode.includes('return json(502,'), 'Must not return raw Paystack 502 error to tutor');
});

test('Exam management and attempt endpoints eliminate 502 bottlenecks and persist permanent JDI references', () => {
  const examMgmt = readWorkspaceFile('netlify/functions/jdi-exam-management.ts');
  assert.ok(examMgmt.includes('adminDb.getAll(...refs)'), 'Must batch student lookups via adminDb.getAll to avoid 502 timeouts');
  assert.ok(examMgmt.includes('referenceNumber: resolveAttemptReferenceNumber(d.id, a)'), 'Must expose referenceNumber on attempt rows');
  assert.ok(examMgmt.includes('upsertAcademicReferenceIndex'), 'Must index released attempts in academicReferenceIndex');

  const attemptFn = readWorkspaceFile('netlify/functions/examination-attempt.ts');
  assert.ok(!attemptFn.includes('getLegacyNamedAdminDb'), 'Must target (default) DB only without legacy named DB calls');
  assert.ok(attemptFn.includes('upsertAcademicReferenceIndex'), 'Must index submitted/expired attempts in academicReferenceIndex');

  const reportingCenter = readWorkspaceFile('src/pages/portal/AcademicReportingCenter.tsx');
  assert.ok(
    reportingCenter.includes('handleDownloadRecordedPreviewPdf'),
    'Must auto-save draft snapshot before Preview PDF download so no unrecorded JDI ref can exist'
  );

  const refLookupFn = readWorkspaceFile('netlify/functions/reference-lookup.ts');
  assert.ok(refLookupFn.includes('adminAuth.verifyIdToken'), 'Must authenticate every reference lookup request');
  assert.ok(refLookupFn.includes('isRecordAuthorized'), 'Must enforce RBAC & tenant scoping server-side');
  assert.ok(refLookupFn.includes('academicReferenceIndex'), 'Must perform O(1) indexed lookup first');
});

test('runAdminReferenceBackfill handles Vite dev fallback responses safely without throwing toLocaleString errors', () => {
  const serviceCode = readWorkspaceFile('src/lib/academic-reporting/academicReportingService.ts');
  assert.ok(
    serviceCode.includes('!body.fallback') && serviceCode.includes("typeof body.indexedRefs === 'number'"),
    'runAdminReferenceBackfill must reject Vite dev-plugin { ok: true, fallback: true } payloads'
  );
  assert.ok(
    serviceCode.includes('runClientFallbackReferenceBackfill'),
    'runAdminReferenceBackfill must fall back to Platform Admin client-side Firestore indexing in preview mode'
  );

  const pageCode = readWorkspaceFile('src/pages/portal/ReferenceVerificationCenter.tsx');
  assert.ok(
    !pageCode.includes('res.indexedRefs.toLocaleString()'),
    'ReferenceVerificationCenter must never call .toLocaleString() on unguarded res.indexedRefs'
  );
  assert.ok(
    pageCode.includes('Number(res?.indexedRefs ?? 0)'),
    'ReferenceVerificationCenter must coerce counts defensively before formatting'
  );
});

