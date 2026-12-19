/**
 * Server-verified Coding Lab assessment submission, structural auto-grading,
 * and tutor manual/hybrid grading + override audit trail endpoint.
 *
 * Security & data-integrity guarantees:
 * - Verifies Firebase ID token on every request.
 * - Requires a pre-existing `jdiExamAttempts/{attemptId}` owned by the caller for `assessmentId`.
 * - Verifies `codingLabProjects/{projectId}` ownership AND assessmentId/attemptId binding.
 * - Reads compressed project JSON directly from Firestore (`codingLabProjects/{projectId}` + chunks),
 *   verifies SHA-256 hash, decompresses server-side, and computes automatic structural grade
 *   exclusively on the server (NEVER trusts client-supplied scores).
 * - Uses an atomic Firestore transaction (`adminDb.runTransaction`) with idempotent duplicate
 *   submission handling (identical hash returns existing authoritative record; conflicting revision
 *   returns 409 Conflict).
 */

import zlib from 'node:zlib';
import crypto from 'node:crypto';
import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { gradeScratchProject } from '../../api/_lib/coding-lab-grader.js';
import {
  calculateScorePercentage,
  canManageExamRecord,
  isPlatformAdminRole,
  isTutorRole,
} from '../../api/_lib/jdi-assessment.js';
import {
  buildDefaultRubricForLevel,
  compileBlocklyWorkspaceToAst,
  gradeCodingLabGameRun,
} from '../../api/_lib/coding-lab-game/interpreter';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  resolveChallengeByIdAndVersion,
} from '../../api/_lib/coding-lab-game/curriculum';
import type { CodingLabLevelDefinition, HeroStyleId } from '../../api/_lib/coding-lab-game/types';
import { resolveEntitlementForUser } from '../../api/_lib/subscription-service';

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function toBuffer(val: any): Buffer | null {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val.toUint8Array === 'function') return Buffer.from(val.toUint8Array());
  if (typeof val === 'string') return Buffer.from(val, 'base64');
  return null;
}

async function loadAndVerifyProjectJsonServer(projectId: string) {
  const projectRef = adminDb.collection('codingLabProjects').doc(projectId);
  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new Error('Saved Coding Lab project not found. Please save your progress before submitting.');
  }

  const data = projectSnap.data() as Record<string, any>;
  let compressedBuf: Buffer | null = null;

  if (data.payloadStorageMode === 'chunked' || (!data.payloadBytes && Number(data.chunkCount || 0) > 0)) {
    const chunksSnap = await projectRef.collection('payloadChunks').get();
    const ordered = chunksSnap.docs
      .map((d) => ({
        index: Number(d.data().chunkIndex ?? d.id),
        buf: toBuffer(d.data().payloadBytes),
      }))
      .filter((c): c is { index: number; buf: Buffer } => c.buf !== null)
      .sort((a, b) => a.index - b.index);

    if (ordered.length !== Number(data.chunkCount || ordered.length)) {
      throw new Error('Project payload chunks are incomplete. Please retry saving before submitting.');
    }
    compressedBuf = Buffer.concat(ordered.map((c) => c.buf));
  } else {
    compressedBuf = toBuffer(data.payloadBytes);
  }

  if (!compressedBuf || compressedBuf.byteLength === 0) {
    throw new Error('Stored Coding Lab project payload is empty.');
  }

  const actualHash = crypto.createHash('sha256').update(compressedBuf).digest('hex');
  if (data.payloadHash && actualHash !== data.payloadHash) {
    throw new Error('Project payload integrity hash verification failed.');
  }

  const rawJsonBuf =
    data.payloadCompression === 'gzip' ? zlib.gunzipSync(compressedBuf) : compressedBuf;
  const projectJson = JSON.parse(rawJsonBuf.toString('utf8'));

  return {
    projectRef,
    projectData: data,
    projectJson,
    verifiedHash: actualHash,
  };
}

async function resolveCallerProfile(uid: string) {
  const [userSnap, adminSnap] = await Promise.all([
    adminDb.collection('users').doc(uid).get().catch(() => null),
    adminDb.collection('admins').doc(uid).get().catch(() => null),
  ]);
  const uData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};
  const role = adminSnap?.exists
    ? String(adminSnap.data()?.role || 'ADMIN')
    : String(uData.role || 'student');
  const name = String(uData.fullName || uData.name || uData.displayName || 'User');
  const schoolId = String(uData.schoolId || uData.school_id || '').trim();
  return { role, name, schoolId };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ error: 'Method not allowed.' }) };
  }

  if (!hasAdminAuth() || !hasAdminDb()) {
    return {
      statusCode: 503,
      headers: HEADERS,
      body: JSON.stringify({ error: 'Firebase Admin SDK is not configured on this server.' }),
    };
  }

  const authHeader = event.headers.authorization || event.headers.Authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'Authentication required.' }) };
  }

  let uid = '';
  let email = '';
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    uid = decoded.uid;
    email = String(decoded.email || '');
  } catch {
    return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'Invalid or expired auth token.' }) };
  }

  let body: Record<string, any> = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON request body.' }) };
  }

  const action = String(body.action || '').trim();
  const caller = await resolveCallerProfile(uid);

  const checkCodingAssessmentEntitlement = async () => {
    if (isTutorRole(caller.role) || isPlatformAdminRole(caller.role)) return null;
    const entitlement = await resolveEntitlementForUser({ uid, email });
    const codingLabDecision = entitlement.effectiveCapabilities?.codingLabAccess;
    const hasExplicitRevokeOrBlock =
      codingLabDecision?.source === 'STUDENT_REVOKE_OVERRIDE' ||
      codingLabDecision?.source === 'ACCOUNT_BLOCKED';
    const hasActiveCodingLabOverride =
      codingLabDecision?.allowed === true &&
      (codingLabDecision.source === 'STUDENT_GRANT_OVERRIDE' ||
        codingLabDecision.source === 'SCHOOL_OPEN_OVERRIDE');

    if (hasExplicitRevokeOrBlock) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({
          ok: false,
          code: codingLabDecision?.source === 'ACCOUNT_BLOCKED' ? 'PORTAL_LOCKED' : 'CAPABILITY_RESTRICTED',
          error:
            codingLabDecision?.reason ||
            'Coding Lab assessment access has been restricted for your account.',
        }),
      };
    }

    if (entitlement.hasNonPaymentRestriction || entitlement.isManuallyLocked) {
      return {
        statusCode: 423,
        headers: HEADERS,
        body: JSON.stringify({
          ok: false,
          code: 'PORTAL_LOCKED',
          error: entitlement.message || 'Portal access is restricted. Coding Lab assessments cannot be submitted.',
        }),
      };
    }

    if (hasActiveCodingLabOverride) {
      return null;
    }

    if (entitlement.isLocked) {
      return {
        statusCode: 423,
        headers: HEADERS,
        body: JSON.stringify({
          ok: false,
          code: 'PORTAL_LOCKED',
          error: entitlement.message || 'Portal access is restricted. Coding Lab assessments cannot be submitted.',
        }),
      };
    }
    if (
      entitlement.effectiveCapabilities &&
      !entitlement.effectiveCapabilities.hasCodingLab &&
      !entitlement.effectiveCapabilities.hasAssessments
    ) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({
          ok: false,
          code: 'CAPABILITY_RESTRICTED',
          error:
            codingLabDecision?.reason ||
            'Your currently active programme(s) do not include Coding Lab or Assessment access.',
        }),
      };
    }
    return null;
  };

  // =========================================================================
  // ACTION 1: LEARNER SUBMITS CODING LAB ASSESSMENT (TRANSACTIONAL + IDEMPOTENT)
  // =========================================================================
  if (action === 'submit_coding_assessment') {
    const assessmentId = String(body.assessmentId || '').trim();
    const attemptId = String(body.attemptId || '').trim();
    const projectId = String(body.projectId || '').trim();
    const expectedPayloadHash = String(body.expectedPayloadHash || '').trim().toLowerCase();

    if (!assessmentId || !attemptId || !projectId) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ error: 'assessmentId, attemptId, and projectId are required.' }),
      };
    }

    const examRef = adminDb.collection('jdiExams').doc(assessmentId);
    const attemptRef = adminDb.collection('jdiExamAttempts').doc(attemptId);
    const submissionId = `clsub_${attemptId}`;
    const submissionRef = adminDb.collection('codingLabSubmissions').doc(submissionId);

    const [examSnap, initialAttemptSnap] = await Promise.all([examRef.get(), attemptRef.get()]);

    if (!examSnap.exists) {
      return { statusCode: 404, headers: HEADERS, body: JSON.stringify({ error: 'Assessment not found.' }) };
    }
    if (!initialAttemptSnap.exists) {
      return {
        statusCode: 404,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Assessment attempt not found. Please relaunch from your portal.' }),
      };
    }

    const exam = examSnap.data() as Record<string, any>;
    const initialAttempt = initialAttemptSnap.data() as Record<string, any>;

    // Ownership & binding checks
    const attemptOwner = String(initialAttempt.studentUid || initialAttempt.userId || '');
    if (attemptOwner !== uid) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'You cannot submit another learner’s attempt.' }),
      };
    }
    if (String(initialAttempt.examId || '') !== assessmentId) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Attempt does not match the specified assessment.' }),
      };
    }

    const entDenied = await checkCodingAssessmentEntitlement();
    if (entDenied) return entDenied;

    // Load & SHA-256 verify project payload outside transaction (chunks subcollection read)
    let loaded;
    try {
      loaded = await loadAndVerifyProjectJsonServer(projectId);
    } catch (err) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      };
    }

    if (String(loaded.projectData.ownerUid || '') !== uid) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Project ownership verification failed.' }),
      };
    }
    if (
      String(loaded.projectData.assessmentId || '') !== assessmentId ||
      String(loaded.projectData.attemptId || '') !== attemptId
    ) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Project does not belong to this assessment attempt.' }),
      };
    }

    const candidateHash = expectedPayloadHash || loaded.verifiedHash;
    if (expectedPayloadHash && expectedPayloadHash !== loaded.verifiedHash) {
      return {
        statusCode: 409,
        headers: HEADERS,
        body: JSON.stringify({
          error: 'Saved project hash did not match expected revision. Please save progress and retry.',
        }),
      };
    }

    // Server-side structural rubric grading
    const codingConfig = exam.codingLabConfig || {};
    const gradingMethod: 'automatic' | 'manual' | 'hybrid' =
      codingConfig.gradingMethod === 'manual'
        ? 'manual'
        : codingConfig.gradingMethod === 'hybrid'
        ? 'hybrid'
        : 'automatic';

    const rubricCriteria = Array.isArray(codingConfig.rubricCriteria) ? codingConfig.rubricCriteria : [];
    const autoResult =
      gradingMethod === 'automatic' || gradingMethod === 'hybrid'
        ? gradeScratchProject(loaded.projectJson, rubricCriteria)
        : null;

    const configuredMaxScore = Number(exam.maxScore || 0);
    const maxScore =
      configuredMaxScore > 0
        ? configuredMaxScore
        : autoResult && autoResult.maxAutomaticScore > 0
        ? autoResult.maxAutomaticScore
        : 100;

    const automaticScore = autoResult ? autoResult.automaticScore : null;
    const isAutoOnly = gradingMethod === 'automatic' && rubricCriteria.length > 0;
    const finalScore = isAutoOnly ? automaticScore : null;
    const percentage = finalScore !== null ? calculateScorePercentage(finalScore, maxScore) : null;
    const releaseImmediately =
      isAutoOnly && String(exam.releaseGradesPolicy || 'immediate').toLowerCase() !== 'manual';

    const examStatus = String(exam.status || '').toLowerCase();
    const allowFinish = Boolean(exam.allowInProgressFinish);

    try {
      const txResult = await adminDb.runTransaction(async (tx) => {
        const [txAttemptSnap, txProjectSnap, txSubSnap] = await Promise.all([
          tx.get(attemptRef),
          tx.get(loaded.projectRef),
          tx.get(submissionRef),
        ]);

        if (!txAttemptSnap.exists || !txProjectSnap.exists) {
          return { status: 404, error: 'Assessment attempt or project record no longer exists.' };
        }

        const txAttempt = txAttemptSnap.data() as Record<string, any>;
        const txProject = txProjectSnap.data() as Record<string, any>;

        // Idempotent duplicate submission handling
        if (txSubSnap.exists) {
          const existingSub = txSubSnap.data() as Record<string, any>;
          if (
            String(existingSub.learnerUid || '') === uid &&
            String(existingSub.submissionHash || '') === candidateHash
          ) {
            return { status: 200, submission: existingSub, idempotent: true };
          }
          return {
            status: 409,
            error: 'This assessment attempt has already been submitted with a different revision.',
          };
        }

        if (['submitted', 'graded', 'released'].includes(String(txAttempt.status || '').toLowerCase())) {
          return { status: 409, error: 'This attempt has already been submitted.' };
        }
        if (String(txProject.status || '') === 'submitted') {
          return { status: 409, error: 'This coding project revision has already been submitted.' };
        }

        if (examStatus !== 'active' && !(examStatus === 'completed' && allowFinish)) {
          return {
            status: 403,
            error: 'This assessment is currently closed and cannot accept new submissions.',
          };
        }

        const submittedIso = new Date().toISOString();
        const submissionDoc = {
          id: submissionId,
          projectId,
          assessmentId,
          learnerUid: uid,
          learnerName: String(txAttempt.studentName || caller.name || 'Learner'),
          schoolId: String(txAttempt.schoolId || exam.schoolId || caller.schoolId || ''),
          attemptId,
          attemptNumber: Number(txAttempt.attemptNumber || 1),
          projectRevision: Number(txProject.revision || 1),
          submittedAt: submittedIso,
          submissionHash: loaded.verifiedHash,
          payloadHash: loaded.verifiedHash,
          immutable: true,
          gradingMethod,
          gradingStatus: isAutoOnly ? 'auto_graded' : 'pending_manual_review',
          automaticScore,
          maxAutomaticScore: autoResult?.maxAutomaticScore ?? 0,
          manualScore: null,
          finalScore,
          maxScore,
          percentage,
          criterionResults: autoResult?.criterionResults || [],
          summaryMetrics: autoResult?.summaryMetrics || null,
          tutorFeedback: '',
          gradeOverrides: [],
          resultReleased: releaseImmediately,
          releasedAt: releaseImmediately ? submittedIso : null,
          assetManifest: Array.isArray(txProject.assetManifest) ? txProject.assetManifest : [],
          expiredAutoSubmit: Boolean(body.expiredAutoSubmit),
          createdAt: FieldValue.serverTimestamp(),
        };

        tx.update(loaded.projectRef, {
          status: 'submitted',
          submittedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(submissionRef, submissionDoc);

        const attemptStatus = releaseImmediately ? 'released' : isAutoOnly ? 'graded' : 'submitted';
        tx.set(
          attemptRef,
          {
            examId: assessmentId,
            studentUid: uid,
            studentName: String(txAttempt.studentName || caller.name || 'Learner'),
            schoolId: String(txAttempt.schoolId || exam.schoolId || caller.schoolId || ''),
            deliveryMode: 'CODING_LAB',
            codingLabProjectId: projectId,
            codingLabSubmissionId: submissionId,
            codingLabSubmissionHash: loaded.verifiedHash,
            codingLabGradingMethod: gradingMethod,
            codingLabAutoScore: automaticScore,
            codingLabCriterionResults: autoResult?.criterionResults || [],
            status: attemptStatus,
            score: finalScore,
            maxScore,
            percentage,
            autoGraded: isAutoOnly,
            resultReleased: releaseImmediately,
            releasedAt: releaseImmediately ? FieldValue.serverTimestamp() : null,
            submittedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        return { status: 200, submission: submissionDoc, idempotent: false };
      });

      if (txResult.status !== 200) {
        return {
          statusCode: txResult.status,
          headers: HEADERS,
          body: JSON.stringify({ error: txResult.error || 'Submission failed.' }),
        };
      }

      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({
          ok: true,
          idempotent: Boolean(txResult.idempotent),
          submission: txResult.submission,
        }),
      };
    } catch (err) {
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({
          error: err instanceof Error ? err.message : 'Transaction failed during submission.',
        }),
      };
    }
  }

  // =========================================================================
  // ACTION 1B: LEARNER SUBMITS GAME-V2 CODING LAB ASSESSMENT (SERVER-VERIFIED)
  // =========================================================================
  if (action === 'submit_coding_game_assessment') {
    const examId = String(body.examId || body.assessmentId || '').trim();
    const attemptId = String(body.attemptId || '').trim();
    if (!examId || !attemptId) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ ok: false, error: 'examId and attemptId are required.' }),
      };
    }

    const examRef = adminDb.collection('jdiExams').doc(examId);
    const attemptRef = adminDb.collection('jdiExamAttempts').doc(attemptId);
    const submissionId = `clgsub_${attemptId}`;
    const submissionRef = adminDb.collection('codingLabGameSubmissions').doc(submissionId);

    const [examSnap, initialAttemptSnap] = await Promise.all([examRef.get(), attemptRef.get()]);
    if (!examSnap.exists || !initialAttemptSnap.exists) {
      return {
        statusCode: 404,
        headers: HEADERS,
        body: JSON.stringify({ ok: false, error: 'Assessment or attempt not found.' }),
      };
    }

    const exam = examSnap.data() as Record<string, any>;
    const initialAttempt = initialAttemptSnap.data() as Record<string, any>;
    const attemptOwner = String(initialAttempt.studentUid || initialAttempt.userId || '');
    if (attemptOwner !== uid) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ ok: false, error: 'You cannot submit another learner’s attempt.' }),
      };
    }
    if (String(initialAttempt.examId || '') !== examId) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ ok: false, error: 'Attempt does not match this assessment.' }),
      };
    }

    const entDenied = await checkCodingAssessmentEntitlement();
    if (entDenied) return entDenied;

    const gameConfig = (exam.codingLabGameConfig || {}) as Record<string, any>;
    const challengeSnapshot: CodingLabLevelDefinition =
      gameConfig.challengeSnapshot ||
      resolveChallengeByIdAndVersion(String(gameConfig.challengeId || ''), {
        curriculumVersion: gameConfig.curriculumVersion,
        allowLegacyHistorical: true,
      }).level ||
      ALL_BUILTIN_CODING_LAB_LEVELS[0];

    const maxScore = Math.max(1, Number(exam.maxScore || initialAttempt.maxScore || 20));
    const gradingMethod = String(gameConfig.gradingMethod || 'automatic').toLowerCase();
    const rubricCriteria =
      Array.isArray(gameConfig.rubricCriteria) && gameConfig.rubricCriteria.length > 0
        ? gameConfig.rubricCriteria
        : buildDefaultRubricForLevel(challengeSnapshot);

    const rawSource =
      body.workspaceJson && typeof body.workspaceJson === 'object'
        ? body.workspaceJson
        : body.compiledAst;
    const compiledAst = compileBlocklyWorkspaceToAst(rawSource, challengeSnapshot.allowedBlocks);
    const autoGrade = gradeCodingLabGameRun(challengeSnapshot, compiledAst, rubricCriteria);

    const integrityHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          uid,
          examId,
          attemptId,
          challengeId: challengeSnapshot.id,
          main: compiledAst.main,
          functions: compiledAst.functions,
        })
      )
      .digest('hex');

    const isAutoOnly = gradingMethod === 'automatic';
    const releaseImmediately =
      isAutoOnly && String(exam.releaseGradesPolicy || 'immediate').toLowerCase() === 'immediate';
    const finalScore = isAutoOnly ? Math.min(maxScore, autoGrade.automaticScore) : null;
    const percentage =
      finalScore !== null ? calculateScorePercentage(finalScore, maxScore) : null;
    const attemptStatus = isAutoOnly
      ? releaseImmediately
        ? 'released'
        : 'graded'
      : 'submitted';
    const submittedAtIso = new Date().toISOString();
    const heroStyle: HeroStyleId =
      body.heroStyle === 'autonomous_rover' || body.heroStyle === 'hover_drone'
        ? body.heroStyle
        : 'explorer_bot';

    try {
      const txResult = await adminDb.runTransaction(async (tx) => {
        const [liveAttemptSnap, existingSubSnap] = await Promise.all([
          tx.get(attemptRef),
          tx.get(submissionRef),
        ]);
        if (existingSubSnap.exists) {
          const existing = existingSubSnap.data() as Record<string, any>;
          if (existing.integrityHash === integrityHash) {
            return { status: 200, submission: existing, idempotent: true };
          }
          return {
            status: 409,
            error: 'A submission for this attempt has already been finalized.',
          };
        }

        const liveStatus = String(liveAttemptSnap.data()?.status || 'in_progress').toLowerCase();
        if (liveStatus !== 'in_progress') {
          return { status: 409, error: 'This assessment attempt is already closed.' };
        }

        const submissionDoc = {
          id: submissionId,
          engineVersion: 'game-v2',
          assessmentId: examId,
          attemptId,
          learnerUid: uid,
          learnerName: String(initialAttempt.studentName || caller.name),
          schoolId: String(initialAttempt.schoolId || exam.schoolId || caller.schoolId || ''),
          tutorId: String(exam.tutorId || ''),
          challengeId: challengeSnapshot.id,
          challengeVersion: challengeSnapshot.version || 1,
          challengeSnapshot,
          heroStyle,
          workspaceJson: body.workspaceJson || {},
          compiledAst,
          integrityHash,
          gradingMethod,
          gradingStatus: isAutoOnly ? 'graded' : 'pending_manual_review',
          automaticScore: autoGrade.automaticScore,
          maxAutomaticScore: autoGrade.maxAutomaticScore,
          manualScore: null,
          finalScore,
          maxScore,
          percentage,
          criterionResults: autoGrade.criterionResults,
          executionSummary: autoGrade.executionSummary,
          autoGrade,
          gradeOverrides: [],
          tutorFeedback: '',
          resultReleased: releaseImmediately,
          releasedAt: releaseImmediately ? submittedAtIso : null,
          submittedAt: submittedAtIso,
          submissionReason: String(body.submissionReason || 'manual_submit'),
        };

        const cleanSubmissionDoc = JSON.parse(JSON.stringify(submissionDoc));

        tx.set(submissionRef, {
          ...cleanSubmissionDoc,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(
          attemptRef,
          {
            engineVersion: 'game-v2',
            codingLabSubmissionId: submissionId,
            codingLabSubmissionCollection: 'codingLabGameSubmissions',
            codingLabCriterionResults: autoGrade.criterionResults,
            codingLabExecutionSummary: autoGrade.executionSummary,
            status: attemptStatus,
            score: finalScore,
            maxScore,
            percentage,
            autoGraded: isAutoOnly,
            resultReleased: releaseImmediately,
            releasedAt: releaseImmediately ? FieldValue.serverTimestamp() : null,
            submittedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        return { status: 200, submission: submissionDoc, idempotent: false };
      });

      if (txResult.status !== 200) {
        return {
          statusCode: txResult.status,
          headers: HEADERS,
          body: JSON.stringify({ ok: false, error: txResult.error || 'Submission failed.' }),
        };
      }

      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({
          ok: true,
          idempotent: Boolean(txResult.idempotent),
          submission: txResult.submission,
        }),
      };
    } catch (err) {
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Submission transaction failed.',
        }),
      };
    }
  }

  // =========================================================================
  // ACTION 2: TUTOR / ADMIN GRADES OR OVERRIDES A CODING LAB SUBMISSION
  // Supports both `codingLabGameSubmissions` (game-v2) and legacy `codingLabSubmissions` (scratch-v1)
  // =========================================================================
  if (action === 'grade_coding_submission') {
    if (!isTutorRole(caller.role) && !isPlatformAdminRole(caller.role)) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Only authorized tutors or administrators can grade submissions.' }),
      };
    }

    const submissionId = String(body.submissionId || '').trim();
    const assessmentId = String(body.assessmentId || '').trim();
    if (!submissionId || !assessmentId) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ error: 'submissionId and assessmentId are required.' }),
      };
    }

    const [examSnap, gameSubSnap, legacySubSnap] = await Promise.all([
      adminDb.collection('jdiExams').doc(assessmentId).get(),
      adminDb.collection('codingLabGameSubmissions').doc(submissionId).get(),
      adminDb.collection('codingLabSubmissions').doc(submissionId).get(),
    ]);

    const targetCollection = gameSubSnap.exists
      ? 'codingLabGameSubmissions'
      : 'codingLabSubmissions';
    const subSnap = gameSubSnap.exists ? gameSubSnap : legacySubSnap;

    if (!examSnap.exists || !subSnap.exists) {
      return { statusCode: 404, headers: HEADERS, body: JSON.stringify({ error: 'Assessment or submission not found.' }) };
    }

    const exam = examSnap.data() as Record<string, any>;
    if (!canManageExamRecord(exam, uid, caller.role, caller.schoolId ? [caller.schoolId] : [])) {
      return {
        statusCode: 403,
        headers: HEADERS,
        body: JSON.stringify({ error: 'You are not authorized to grade submissions for this assessment.' }),
      };
    }

    const existingSub = subSnap.data() as Record<string, any>;
    const maxScore = Math.max(1, Number(existingSub.maxScore || exam.maxScore || 100));
    const manualScore =
      body.manualScore !== undefined && body.manualScore !== null && body.manualScore !== ''
        ? Math.max(0, Math.min(maxScore, Number(body.manualScore)))
        : existingSub.manualScore;
    const requestedFinal =
      body.finalScore !== undefined && body.finalScore !== null && body.finalScore !== ''
        ? Math.max(0, Math.min(maxScore, Number(body.finalScore)))
        : manualScore !== null && manualScore !== undefined
        ? Number(manualScore)
        : Number(existingSub.automaticScore ?? 0);

    if (!Number.isFinite(requestedFinal)) {
      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Provide a valid numeric score.' }) };
    }

    const finalScore = Number(requestedFinal.toFixed(2));
    const percentage = calculateScorePercentage(finalScore, maxScore);
    const tutorFeedback = String(body.tutorFeedback ?? existingSub.tutorFeedback ?? '').trim().slice(0, 4000);
    const overrideReason = String(body.overrideReason || '').trim().slice(0, 600);
    const releaseResult = Boolean(body.releaseResult);

    const existingOverrides = Array.isArray(existingSub.gradeOverrides) ? existingSub.gradeOverrides : [];
    const previousScore =
      existingSub.finalScore !== null && existingSub.finalScore !== undefined
        ? Number(existingSub.finalScore)
        : existingSub.automaticScore !== null && existingSub.automaticScore !== undefined
        ? Number(existingSub.automaticScore)
        : null;

    const nextOverrides = [...existingOverrides];
    if (previousScore !== finalScore || overrideReason) {
      nextOverrides.push({
        actorUid: uid,
        actorName: caller.name,
        actorRole: caller.role,
        previousScore,
        newScore: finalScore,
        reason: overrideReason || 'Tutor grading update',
        timestamp: new Date().toISOString(),
      });
    }

    const releasedAtIso = releaseResult
      ? new Date().toISOString()
      : existingSub.releasedAt || null;

    const batch = adminDb.batch();
    batch.update(adminDb.collection(targetCollection).doc(submissionId), {
      manualScore: manualScore !== undefined ? manualScore : null,
      finalScore,
      percentage,
      gradingStatus: 'graded',
      tutorFeedback,
      gradeOverrides: nextOverrides,
      resultReleased: releaseResult || Boolean(existingSub.resultReleased),
      releasedAt: releasedAtIso,
      gradedByUid: uid,
      gradedByName: caller.name,
      gradedAt: FieldValue.serverTimestamp(),
    });

    if (existingSub.attemptId) {
      batch.set(
        adminDb.collection('jdiExamAttempts').doc(String(existingSub.attemptId)),
        {
          score: finalScore,
          maxScore,
          percentage,
          tutorFeedback,
          feedback: tutorFeedback,
          status: releaseResult || existingSub.resultReleased ? 'released' : 'graded',
          resultReleased: releaseResult || Boolean(existingSub.resultReleased),
          ...(releaseResult ? { releasedAt: FieldValue.serverTimestamp() } : {}),
          gradedByUid: uid,
          gradedByName: caller.name,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    await batch.commit();

    return {
      statusCode: 200,
      headers: HEADERS,
      body: JSON.stringify({
        ok: true,
        finalScore,
        percentage,
        resultReleased: releaseResult || Boolean(existingSub.resultReleased),
        gradeOverrides: nextOverrides,
      }),
    };
  }

  return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Unknown Coding Lab assessment action.' }) };
};
