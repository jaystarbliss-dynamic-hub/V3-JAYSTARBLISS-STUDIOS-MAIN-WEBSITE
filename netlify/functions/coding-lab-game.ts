/**
 * Server-verified Coding Lab (game-v2) Netlify Function.
 *
 * Security & Integrity Guarantees:
 * - Verifies Firebase ID token on every request via Firebase Admin SDK.
 * - Rejects suspended/disabled accounts.
 * - Never trusts client-supplied pass/fail flags, stars, XP, or scores.
 * - Re-compiles and re-simulates every program server-side using the exact shared deterministic
 *   interpreter (`api/_lib/coding-lab-game/interpreter.ts`) against authoritative level/challenge data.
 * - Runs BFS solvability validation before publishing any custom challenge or bulk-importing levels.
 */

import crypto from 'node:crypto';
import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb } from '../../api/_lib/firebase-admin';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  computeProgressionState,
  validateBulkLevelsImport,
} from '../../api/_lib/coding-lab-game/curriculum';
import {
  buildDefaultRubricForLevel,
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
  gradeCodingLabGameRun,
  validateChallengeDefinition,
} from '../../api/_lib/coding-lab-game/interpreter';
import type {
  CodingLabLearningPath,
  CodingLabLevelDefinition,
  HeroStyleId,
} from '../../api/_lib/coding-lab-game/types';
import { isPlatformAdminRole, isTutorRole } from '../../api/_lib/jdi-assessment.js';
import { resolveEntitlementForUser } from '../../api/_lib/subscription-service';

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const VALID_HEROES = new Set<HeroStyleId>(['explorer_bot', 'autonomous_rover', 'hover_drone']);

function json(statusCode: number, body: Record<string, unknown>) {
  return { statusCode, headers: HEADERS, body: JSON.stringify(body) };
}

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

async function resolveCaller(uid: string) {
  const [userSnap, adminSnap] = await Promise.all([
    adminDb.collection('users').doc(uid).get().catch(() => null),
    adminDb.collection('admins').doc(uid).get().catch(() => null),
  ]);
  const uData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};
  const accountStatus = String(uData.accountStatus || uData.status || '').toUpperCase();
  if (accountStatus === 'SUSPENDED' || accountStatus === 'DISABLED' || accountStatus === 'BANNED') {
    throw new Error('ACCOUNT_INACTIVE');
  }
  const role = adminSnap?.exists
    ? String(adminSnap.data()?.role || 'ADMIN')
    : String(uData.role || 'student');
  const name = String(uData.fullName || uData.name || uData.displayName || 'Learner');
  const schoolId = String(uData.schoolId || uData.school_id || '').trim();
  return { role, name, schoolId, userData: uData };
}

async function verifyStudentCodingLabEntitlement(params: {
  uid: string;
  email: string;
  caller: { role: string; userData: Record<string, any> };
}) {
  if (isTutorRole(params.caller.role) || isPlatformAdminRole(params.caller.role)) {
    return null;
  }
  const entitlement = await resolveEntitlementForUser({
    uid: params.uid,
    email: params.email,
  });
  const isRestrictedOnboarding =
    String(params.caller.userData?.portalAccessStatus || '').toLowerCase() === 'restricted';

  if (isRestrictedOnboarding) {
    if (entitlement.hasNonPaymentRestriction || entitlement.isManuallyLocked) {
      return json(423, {
        ok: false,
        code: 'PORTAL_LOCKED',
        error: entitlement.message || 'Your account access is currently restricted.',
      });
    }
    return null;
  }

  if (entitlement.isLocked) {
    return json(423, {
      ok: false,
      code: 'PORTAL_LOCKED',
      error:
        entitlement.message ||
        'Portal access is currently locked due to an active billing or account restriction.',
    });
  }

  if (
    entitlement.basicHistoricalOnlyMode ||
    (entitlement.effectiveCapabilities && !entitlement.effectiveCapabilities.hasCodingLab)
  ) {
    return json(403, {
      ok: false,
      code: 'CAPABILITY_RESTRICTED',
      error:
        'Coding Lab is not enabled for your currently active programme(s). Please enrol in or renew a programme with Coding Lab access.',
    });
  }

  return null;
}

async function resolveAuthoritativeLevel(
  levelId: string,
  challengeId?: string
): Promise<CodingLabLevelDefinition | null> {
  const builtin = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === levelId);
  if (builtin) return builtin;

  const lookupId = challengeId || levelId;
  if (!lookupId) return null;

  const [lvlSnap, chalSnap] = await Promise.all([
    adminDb.collection('codingLabLevels').doc(lookupId).get().catch(() => null),
    adminDb.collection('codingLabChallenges').doc(lookupId).get().catch(() => null),
  ]);

  if (lvlSnap?.exists) {
    return { ...(lvlSnap.data() as CodingLabLevelDefinition), id: lvlSnap.id };
  }
  if (chalSnap?.exists) {
    return { ...(chalSnap.data() as CodingLabLevelDefinition), id: chalSnap.id, isCustom: true };
  }
  return null;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: 'Method not allowed.' });
  }
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, { ok: false, error: 'Firebase Admin SDK is not configured on this server.' });
  }

  const authHeader = event.headers.authorization || event.headers.Authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    return json(401, { ok: false, error: 'Authentication required.' });
  }

  let uid = '';
  let email = '';
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    uid = decoded.uid;
    email = String(decoded.email || '');
  } catch {
    return json(401, { ok: false, error: 'Invalid or expired authentication token.' });
  }

  let caller;
  try {
    caller = await resolveCaller(uid);
  } catch (err) {
    if (err instanceof Error && err.message === 'ACCOUNT_INACTIVE') {
      return json(403, { ok: false, error: 'Your account is not active.' });
    }
    return json(403, { ok: false, error: 'Unable to verify caller profile.' });
  }

  let body: Record<string, any> = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { ok: false, error: 'Invalid JSON request body.' });
  }

  const action = String(body.action || '').trim();

  if (
    action === 'verify_and_record_run' ||
    action === 'update_hero_preference' ||
    action === 'submit_assignment_game_evidence'
  ) {
    const deniedResponse = await verifyStudentCodingLabEntitlement({ uid, email, caller });
    if (deniedResponse) return deniedResponse;
  }

  // =========================================================================
  // 1. VERIFY & RECORD GAMEPLAY RUN (SERVER-AUTHORITATIVE)
  // =========================================================================
  if (action === 'verify_and_record_run') {
    const levelId = String(body.levelId || '').trim();
    const challengeId = body.challengeId ? String(body.challengeId).trim() : undefined;
    const heroStyle: HeroStyleId = VALID_HEROES.has(body.heroStyle)
      ? body.heroStyle
      : 'explorer_bot';

    if (!levelId) {
      return json(400, { ok: false, error: 'levelId is required.' });
    }

    const level = await resolveAuthoritativeLevel(levelId, challengeId);
    if (!level) {
      return json(404, { ok: false, error: 'Authoritative level definition not found.' });
    }

    const rawSource =
      body.workspaceJson && typeof body.workspaceJson === 'object' && Object.keys(body.workspaceJson).length > 0
        ? body.workspaceJson
        : body.compiledAst;

    const compiledAst = compileBlocklyWorkspaceToAst(rawSource, level.allowedBlocks);
    const execution = executeCodingLabProgram(level, compiledAst);

    const hashPayload = JSON.stringify({
      uid,
      levelId: level.id,
      version: level.version || 1,
      main: compiledAst.main,
      functions: compiledAst.functions,
      passed: execution.passed,
      stepsExecuted: execution.stepsExecuted,
    });
    const integrityHash = crypto.createHash('sha256').update(hashPayload).digest('hex');

    const runRef = adminDb.collection('codingLabGameRuns').doc();
    const progressRef = adminDb.collection('codingLabProgress').doc(uid);
    const completedRef = progressRef.collection('completedLevels').doc(level.id);

    let xpAwarded = 0;
    let updatedProgress: Record<string, any> | null = null;

    await adminDb.runTransaction(async (tx) => {
      const [progSnap, compSnap] = await Promise.all([tx.get(progressRef), tx.get(completedRef)]);
      const prevProg = progSnap.exists ? (progSnap.data() as Record<string, any>) : {};
      const prevComp = compSnap.exists ? (compSnap.data() as Record<string, any>) : null;
      const alreadyCompleted = Boolean(prevComp?.completed);

      const prevCompletedIds: string[] = Array.isArray(prevProg.completedLevelIds)
        ? prevProg.completedLevelIds
        : [];
      const nextCompletedIds = execution.passed
        ? Array.from(new Set([...prevCompletedIds, level.id]))
        : prevCompletedIds;

      const progression = computeProgressionState(nextCompletedIds);
      xpAwarded = execution.passed && !alreadyCompleted ? Number(level.xpReward || 50) : 0;
      const nextTotalXp = Number(prevProg.totalXp || 0) + xpAwarded;

      tx.set(runRef, {
        runId: runRef.id,
        studentUid: uid,
        studentName: caller.name,
        schoolId: caller.schoolId || null,
        levelId: level.id,
        challengeId: challengeId || level.id,
        worldNumber: level.worldNumber,
        levelNumber: level.levelNumber,
        heroStyle,
        passed: execution.passed,
        reachedGoal: execution.reachedGoal,
        stars: execution.stars,
        stepsExecuted: execution.stepsExecuted,
        totalBlocks: execution.totalBlocks,
        failureCode: execution.failureCode || null,
        integrityHash,
        compiledAst: stripUndefined(compiledAst),
        createdAt: FieldValue.serverTimestamp(),
      });

      if (execution.passed) {
        tx.set(
          completedRef,
          {
            levelId: level.id,
            worldNumber: level.worldNumber,
            levelNumber: level.levelNumber,
            completed: true,
            bestStars: Math.max(Number(prevComp?.bestStars || 0), execution.stars),
            bestBlocks:
              prevComp?.bestBlocks && prevComp.bestBlocks > 0
                ? Math.min(Number(prevComp.bestBlocks), execution.totalBlocks)
                : execution.totalBlocks,
            bestSteps:
              prevComp?.bestSteps && prevComp.bestSteps > 0
                ? Math.min(Number(prevComp.bestSteps), execution.stepsExecuted)
                : execution.stepsExecuted,
            attempts: Number(prevComp?.attempts || 0) + 1,
            lastRunId: runRef.id,
            lastCompletedAt: new Date().toISOString(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      updatedProgress = {
        studentUid: uid,
        studentName: caller.name,
        schoolId: caller.schoolId || null,
        totalXp: nextTotalXp,
        completedCount: nextCompletedIds.length,
        completedLevelIds: nextCompletedIds,
        masteredConcepts: progression.masteredConcepts,
        unlockedWorlds: progression.unlockedWorlds,
        currentWorldNumber:
          progression.unlockedWorlds[progression.unlockedWorlds.length - 1] || 1,
        selectedHero: heroStyle,
        activeLearningPathIds: Array.isArray(prevProg.activeLearningPathIds)
          ? prevProg.activeLearningPathIds
          : [],
        updatedAt: new Date().toISOString(),
      };

      tx.set(
        progressRef,
        {
          ...updatedProgress,
          updatedAtServer: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });

    return json(200, {
      ok: true,
      runId: runRef.id,
      integrityHash,
      execution,
      xpAwarded,
      progress: updatedProgress,
    });
  }

  // =========================================================================
  // 2. UPDATE HERO PREFERENCE
  // =========================================================================
  if (action === 'update_hero_preference') {
    const heroStyle: HeroStyleId = VALID_HEROES.has(body.heroStyle)
      ? body.heroStyle
      : 'explorer_bot';
    await adminDb
      .collection('codingLabProgress')
      .doc(uid)
      .set(
        {
          studentUid: uid,
          selectedHero: heroStyle,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    return json(200, { ok: true, heroStyle });
  }

  // =========================================================================
  // 3. SAVE OR PUBLISH TUTOR CUSTOM CHALLENGE (WITH BFS SOLVABILITY GATE)
  // =========================================================================
  if (action === 'save_challenge') {
    if (!isTutorRole(caller.role) && !isPlatformAdminRole(caller.role)) {
      return json(403, { ok: false, error: 'Only authorized tutors or admins can author challenges.' });
    }
    const raw = (body.challenge || {}) as CodingLabLevelDefinition;
    const publish = Boolean(body.publish);

    const validation = validateChallengeDefinition(raw);
    if (publish && (!validation.valid || !validation.solvable)) {
      return json(400, {
        ok: false,
        error: `Challenge failed solvability check: ${validation.errors.join(' ')}`,
        validation,
      });
    }

    const existingId = String(raw.id || '').trim();
    const docRef =
      existingId && /^[a-zA-Z0-9_-]{3,120}$/.test(existingId)
        ? adminDb.collection('codingLabChallenges').doc(existingId)
        : adminDb.collection('codingLabChallenges').doc();

    const prevSnap = await docRef.get().catch(() => null);
    const prevData = prevSnap?.exists ? (prevSnap.data() as Record<string, any>) : null;
    if (
      prevData &&
      !isPlatformAdminRole(caller.role) &&
      prevData.createdByUid &&
      prevData.createdByUid !== uid
    ) {
      return json(403, { ok: false, error: 'You cannot overwrite another tutor’s custom challenge.' });
    }

    const nextVersion = prevData ? Number(prevData.version || 1) + 1 : 1;
    const cleanChallenge: CodingLabLevelDefinition = {
      ...raw,
      schemaVersion: 'game-v2',
      id: docRef.id,
      title: String(raw.title || 'Custom Coding Challenge').trim().slice(0, 140),
      objective: String(raw.objective || 'Guide your hero to the goal beacon.').trim().slice(0, 800),
      published: publish,
      isCustom: true,
      version: nextVersion,
      createdByUid: prevData?.createdByUid || uid,
      createdByName: prevData?.createdByName || caller.name,
      schoolId: String(raw.schoolId || caller.schoolId || ''),
    };

    await docRef.set(
      {
        ...stripUndefined(cleanChallenge),
        solvabilityShortestSteps: validation.shortestSteps ?? null,
        updatedAt: FieldValue.serverTimestamp(),
        ...(prevData ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true }
    );

    return json(200, {
      ok: true,
      id: docRef.id,
      version: nextVersion,
      challenge: cleanChallenge,
      validation,
    });
  }

  // =========================================================================
  // 4. ADMIN BULK IMPORT LEVELS (3,000-LEVEL PIPELINE)
  // =========================================================================
  if (action === 'bulk_import_levels') {
    if (!isPlatformAdminRole(caller.role)) {
      return json(403, { ok: false, error: 'Only platform administrators can bulk import curriculum levels.' });
    }
    const levels = Array.isArray(body.levels) ? body.levels : [];
    if (levels.length === 0 || levels.length > 200) {
      return json(400, { ok: false, error: 'Provide between 1 and 200 levels per bulk import batch.' });
    }

    const report = validateBulkLevelsImport(levels);
    const validLevels = levels.filter((_lvl, idx) => report.reports[idx]?.valid);
    const rejectedReports = report.reports.filter((r) => !r.valid);

    if (validLevels.length === 0) {
      return json(400, {
        ok: false,
        error: 'No valid solvable levels found in import batch.',
        rejected: rejectedReports,
      });
    }

    const batch = adminDb.batch();
    for (const lvl of validLevels) {
      const ref = adminDb.collection('codingLabLevels').doc(lvl.id);
      batch.set(
        ref,
        {
          ...lvl,
          schemaVersion: 'game-v2',
          published: lvl.published !== false,
          importedByUid: uid,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
    await batch.commit();

    return json(200, {
      ok: true,
      importedCount: validLevels.length,
      rejected: rejectedReports,
    });
  }

  // =========================================================================
  // 5. SAVE LEARNING PATH
  // =========================================================================
  if (action === 'save_learning_path') {
    if (!isTutorRole(caller.role) && !isPlatformAdminRole(caller.role)) {
      return json(403, { ok: false, error: 'Only authorized tutors or admins can manage learning paths.' });
    }
    const raw = (body.path || {}) as Partial<CodingLabLearningPath>;
    const title = String(raw.title || '').trim().slice(0, 140);
    const challengeIds = Array.isArray(raw.challengeIds)
      ? raw.challengeIds.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 50)
      : [];
    if (!title || challengeIds.length === 0) {
      return json(400, { ok: false, error: 'Learning path title and at least one challenge are required.' });
    }

    const docRef = raw.id
      ? adminDb.collection('codingLabLearningPaths').doc(String(raw.id))
      : adminDb.collection('codingLabLearningPaths').doc();

    const savedPath: CodingLabLearningPath = {
      id: docRef.id,
      title,
      description: String(raw.description || '').trim().slice(0, 1000),
      concepts: Array.isArray(raw.concepts) ? raw.concepts.slice(0, 20) : [],
      challengeIds,
      challengeSnapshots: Array.isArray(raw.challengeSnapshots) ? raw.challengeSnapshots : [],
      masteryThresholdPercent: Math.max(50, Math.min(100, Number(raw.masteryThresholdPercent) || 80)),
      createdByUid: uid,
      createdByName: caller.name,
      schoolId: String(raw.schoolId || caller.schoolId || ''),
      targetClass: raw.targetClass ? String(raw.targetClass).trim() : undefined,
      studentIds: Array.isArray(raw.studentIds) ? raw.studentIds : [],
      published: raw.published !== false,
      version: Number(raw.version || 1),
      updatedAt: new Date().toISOString(),
    };

    await docRef.set(
      {
        ...stripUndefined(savedPath),
        updatedAtServer: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return json(200, { ok: true, id: docRef.id, path: savedPath });
  }

  // =========================================================================
  // 6. SUBMIT CODING LAB GAME EVIDENCE TO AN ASSIGNMENT
  // =========================================================================
  if (action === 'submit_assignment_game_evidence') {
    const assignmentId = String(body.assignmentId || '').trim();
    const challengeId = String(body.challengeId || '').trim();
    const heroStyle: HeroStyleId = VALID_HEROES.has(body.heroStyle)
      ? body.heroStyle
      : 'explorer_bot';

    if (!assignmentId) {
      return json(400, { ok: false, error: 'assignmentId is required.' });
    }

    const assignmentRef = adminDb.collection('assignments').doc(assignmentId);
    const assignmentSnap = await assignmentRef.get();
    if (!assignmentSnap.exists) {
      return json(404, { ok: false, error: 'Assignment not found.' });
    }

    const assignment = assignmentSnap.data() as Record<string, any>;
    const ownsAssignment =
      String(assignment.studentUserId || '') === uid ||
      String(assignment.studentId || '') === uid ||
      String(caller.userData.studentDocId || '') === String(assignment.studentId || '');

    if (!ownsAssignment) {
      return json(403, { ok: false, error: 'You are not authorized to submit this assignment.' });
    }

    const taskCfg = assignment.codingLabTask || {};
    const authoritativeLevel: CodingLabLevelDefinition | null =
      taskCfg.challengeSnapshot ||
      (await resolveAuthoritativeLevel(taskCfg.challengeId || challengeId));

    if (!authoritativeLevel) {
      return json(400, { ok: false, error: 'No Coding Lab challenge is attached to this assignment.' });
    }

    const rawSource =
      body.workspaceJson && typeof body.workspaceJson === 'object'
        ? body.workspaceJson
        : body.compiledAst;
    const compiledAst = compileBlocklyWorkspaceToAst(rawSource, authoritativeLevel.allowedBlocks);
    const execution = executeCodingLabProgram(authoritativeLevel, compiledAst);

    const rubric =
      Array.isArray(taskCfg.rubricCriteria) && taskCfg.rubricCriteria.length > 0
        ? taskCfg.rubricCriteria
        : buildDefaultRubricForLevel(authoritativeLevel);
    const autoGrade = gradeCodingLabGameRun(authoritativeLevel, compiledAst, rubric);

    const integrityHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ uid, assignmentId, main: compiledAst.main, functions: compiledAst.functions }))
      .digest('hex');

    const runRef = adminDb.collection('codingLabGameRuns').doc();
    const submittedAt = new Date().toISOString();

    const evidence = {
      engineVersion: 'game-v2' as const,
      runId: runRef.id,
      challengeId: authoritativeLevel.id,
      challengeVersion: authoritativeLevel.version || 1,
      passed: execution.passed,
      stars: execution.stars,
      stepsExecuted: execution.stepsExecuted,
      totalBlocks: execution.totalBlocks,
      automaticScore: autoGrade.automaticScore,
      maxAutomaticScore: autoGrade.maxAutomaticScore,
      integrityHash,
      workspaceJson: body.workspaceJson || {},
      compiledAst,
      criterionResults: autoGrade.criterionResults,
      heroStyle,
      submittedAt,
    };

    const isAutoOnly = taskCfg.gradingMethod === 'automatic';
    const nextStatus = isAutoOnly ? 'COMPLETED' : 'SUBMITTED';

    const sanitizedEvidence = stripUndefined(evidence);

    await Promise.all([
      runRef.set({
        ...sanitizedEvidence,
        studentUid: uid,
        studentName: caller.name,
        assignmentId,
        createdAt: FieldValue.serverTimestamp(),
      }),
      assignmentRef.update({
        codingLabEvidence: sanitizedEvidence,
        submissionText: `Coding Lab 3D Submission (${execution.passed ? 'Mission Cleared' : 'Attempt Submitted'} • ${autoGrade.automaticScore}/${autoGrade.maxAutomaticScore})`,
        submittedAt: new Date(),
        status: nextStatus,
        reviewStatus: isAutoOnly ? 'COMPLETED' : 'AWAITING_REVIEW',
        ...(isAutoOnly ? { grade: autoGrade.percentage, reviewedAt: new Date() } : {}),
        updatedAt: new Date(),
      }),
    ]);

    // Notify tutor (and parent when auto-graded)
    const tutorId = String(assignment.tutorId || assignment.staffId || '');
    if (tutorId) {
      await adminDb.collection('notifications').add({
        recipientId: tutorId,
        title: 'Coding Lab assignment submitted',
        message: `${caller.name} submitted ${assignment.title || 'Coding Lab assignment'} (${autoGrade.percentage}%).`,
        type: 'broadcast',
        read: false,
        assignmentId,
        studentId: assignment.studentId || null,
        createdAt: new Date(),
        timestamp: new Date(),
      });
    }

    return json(200, { ok: true, evidence, execution, autoGrade });
  }

  return json(400, { ok: false, error: 'Unknown Coding Lab game action.' });
};
