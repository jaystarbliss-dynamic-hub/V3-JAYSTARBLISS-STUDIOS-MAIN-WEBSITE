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
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  ACTIVE_CURRICULUM_RELEASE_ID,
  ACTIVE_CURRICULUM_VERSION,
  ALL_BUILTIN_CODING_LAB_LEVELS,
  applyReleaseNotificationAction,
  calculateEarnedXpForRun,
  computeCanonicalGameplayFingerprint,
  computeProgressionState,
  evaluateChallengeComplexity,
  getBuiltinLevelsForWorld,
  getCurriculumCapacitySummary,
  getCurriculumQualityReport,
  getLevelUnlockRequirementMessage,
  getWorldUnlockRequirementMessage,
  isLevelSequentiallyUnlocked,
  isWorldUnlockedForStudent,
  migrateStudentProgressToActiveCurriculum,
  parsePythonLikeCodeToAst,
  recordUpdatedLevelReplayInProgress,
  resolveChallengeByIdAndVersion,
  validateBulkLevelsImport,
} from '../../api/_lib/coding-lab-game/curriculum';
import {
  ARCADE_BONUS_STAGE_BY_ID,
  ARCADE_GAME_BY_ID,
  compareLevelLeaderboardEntries,
  compareXpLeaderboardEntries,
  computeGapToNextRank,
  computeProgressMetricsForLeaderboard,
  computeUnlockedArcadeBonusStages,
  getArcadeBonusStageForMilestone,
  getCurrentLeaderboardWeekKey,
  isEligibleForStudentLeaderboard,
  isValidArcadeGameId,
  sanitizePublicLeaderboardName,
  validateArcadeScoreSubmission,
  type ArcadeBonusStageDefinition,
  type ArcadeGameId,
  type ArcadeGameLeaderboardEntry,
  type ArcadeLeaderboardPeriod,
  type GlobalLeaderboardEntry,
} from '../../api/_lib/coding-lab-game/arcade';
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
  CurriculumPublicationStatus,
  HeroStyleId,
  StudentCodingLabProgressSummary,
  StudentPortfolioProject,
} from '../../api/_lib/coding-lab-game/types';
import { isPlatformAdminRole, isTutorRole } from '../../api/_lib/jdi-assessment.js';
import { evaluateCodingLabLaunchEligibility } from '../../api/_lib/subscription-core';
import { resolveEntitlementForUser } from '../../api/_lib/subscription-service';

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const VALID_HEROES = new Set<HeroStyleId>([
  'explorer_bot',
  'autonomous_rover',
  'hover_drone',
  'sky_bird',
  'star_rocket',
  'prism_drone',
  'builder_mech',
  'factory_bot',
  'arcade_hero',
]);

function json(statusCode: number, body: Record<string, unknown>) {
  return { statusCode, headers: HEADERS, body: JSON.stringify(body) };
}

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const ARCADE_TOKEN_SECRET =
  process.env.CODING_LAB_ARCADE_SECRET || crypto.randomBytes(32).toString('hex');

function signArcadeRunToken(payload: {
  uid: string;
  runId: string;
  gameId: ArcadeGameId;
  startedAtMs: number;
}): string {
  const raw = `${payload.uid}.${payload.runId}.${payload.gameId}.${payload.startedAtMs}`;
  const sig = crypto.createHmac('sha256', ARCADE_TOKEN_SECRET).update(raw).digest('hex');
  return `${payload.startedAtMs}.${sig}`;
}

function verifyArcadeRunToken(params: {
  uid: string;
  runId: string;
  gameId: ArcadeGameId;
  token: string;
}): { valid: boolean; startedAtMs?: number; reason?: string } {
  const parts = String(params.token || '').split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Missing or malformed arcade session token.' };
  }
  const startedAtMs = Number(parts[0]);
  const providedSig = parts[1];
  if (!Number.isFinite(startedAtMs) || startedAtMs <= 0 || !/^[a-f0-9]{64}$/i.test(providedSig)) {
    return { valid: false, reason: 'Invalid arcade session token.' };
  }
  const raw = `${params.uid}.${params.runId}.${params.gameId}.${startedAtMs}`;
  const expectedSig = crypto.createHmac('sha256', ARCADE_TOKEN_SECRET).update(raw).digest('hex');
  const providedBuf = Buffer.from(providedSig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Arcade session signature verification failed.' };
  }
  const elapsedMs = Date.now() - startedAtMs;
  if (elapsedMs < 0 || elapsedMs > 3600000) {
    return { valid: false, reason: 'Arcade session expired or timestamp out of bounds.' };
  }
  return { valid: true, startedAtMs };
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

  const eligibility = evaluateCodingLabLaunchEligibility(entitlement, {
    isRestrictedOnboarding,
    isTutorOrAdmin: false,
  });

  if (!eligibility.allowed) {
    const isPortalLock = eligibility.reasonCode === 'PORTAL_LOCKED' || eligibility.reasonCode === 'ACCOUNT_BLOCKED';
    return json(isPortalLock ? 423 : 403, {
      ok: false,
      code: isPortalLock ? 'PORTAL_LOCKED' : 'CAPABILITY_RESTRICTED',
      reasonCode: eligibility.reasonCode,
      basicHistoricalOnlyMode: Boolean(entitlement.basicHistoricalOnlyMode),
      hasCodingLab: Boolean(entitlement.effectiveCapabilities?.hasCodingLab),
      error: eligibility.message,
    });
  }

  return null;
}

async function resolveAuthoritativeLevel(
  levelId: string,
  challengeId?: string,
  options?: { allowLegacyHistorical?: boolean; allowUnpublished?: boolean }
): Promise<CodingLabLevelDefinition | null> {
  const lookupId = challengeId || levelId;
  const resolvedBuiltin = resolveChallengeByIdAndVersion(levelId, {
    allowLegacyHistorical: Boolean(options?.allowLegacyHistorical),
  });

  const [lvlSnap, chalSnap] = lookupId
    ? await Promise.all([
        adminDb.collection('codingLabLevels').doc(lookupId).get().catch(() => null),
        adminDb.collection('codingLabChallenges').doc(lookupId).get().catch(() => null),
      ])
    : [null, null];

  if (lvlSnap?.exists) {
    const override = { ...(lvlSnap.data() as CodingLabLevelDefinition), id: lvlSnap.id };
    if (
      !options?.allowUnpublished &&
      (override.published === false || override.publicationStatus === 'archived')
    ) {
      return null;
    }
    if (Array.isArray(override.tiles) && override.tiles.length > 0) {
      return override;
    }
    if (resolvedBuiltin.level) {
      return {
        ...resolvedBuiltin.level,
        published: override.published ?? resolvedBuiltin.level.published,
        publicationStatus: override.publicationStatus ?? resolvedBuiltin.level.publicationStatus,
        version: override.version ?? resolvedBuiltin.level.version,
      };
    }
  }

  if (resolvedBuiltin.level) {
    if (
      !options?.allowUnpublished &&
      resolvedBuiltin.source === 'active_v2' &&
      (!resolvedBuiltin.level.published || resolvedBuiltin.level.publicationStatus === 'archived')
    ) {
      return null;
    }
    return resolvedBuiltin.level;
  }

  if (chalSnap?.exists) {
    return { ...(chalSnap.data() as CodingLabLevelDefinition), id: chalSnap.id, isCustom: true };
  }
  return null;
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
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
    const callerIsAdmin = isPlatformAdminRole(caller.role);
    const requestedAdminPreview = body.adminPreviewMode === true;

    if (requestedAdminPreview && !callerIsAdmin) {
      return json(403, {
        ok: false,
        code: 'ADMIN_ONLY',
        error: 'Admin preview mode is restricted to verified platform administrators.',
      });
    }

    if (!levelId) {
      return json(400, { ok: false, error: 'levelId is required.' });
    }

    const level = await resolveAuthoritativeLevel(levelId, challengeId, {
      allowLegacyHistorical: false,
      allowUnpublished: callerIsAdmin && requestedAdminPreview,
    });
    if (!level) {
      return json(404, { ok: false, error: 'Authoritative published level definition not found.' });
    }

    // Compile either text-mode sourceCode (safe allowlist parser) or Blockly workspace JSON
    let compiledAst;
    if (typeof body.sourceCode === 'string' && body.sourceCode.trim().length > 0) {
      const parsedText = parsePythonLikeCodeToAst(body.sourceCode, level.allowedBlocks);
      if (!parsedText.ok) {
        return json(400, {
          ok: false,
          code: 'SYNTAX_ERROR',
          error: parsedText.errors[0]
            ? `Line ${parsedText.errors[0].lineNumber}: ${parsedText.errors[0].message}`
            : 'Code syntax error.',
          syntaxErrors: parsedText.errors,
        });
      }
      compiledAst = parsedText.ast;
    } else {
      const rawSource =
        body.workspaceJson && typeof body.workspaceJson === 'object' && Object.keys(body.workspaceJson).length > 0
          ? body.workspaceJson
          : body.compiledAst;
      compiledAst = compileBlocklyWorkspaceToAst(rawSource, level.allowedBlocks);
    }

    const runtimeOptions =
      Array.isArray(body.arcadeInputs) || (body.customArcadeConfig && typeof body.customArcadeConfig === 'object')
        ? {
            arcadeInputs: Array.isArray(body.arcadeInputs) ? body.arcadeInputs.slice(0, 60) : undefined,
            customArcadeConfig:
              body.customArcadeConfig && typeof body.customArcadeConfig === 'object'
                ? body.customArcadeConfig
                : undefined,
          }
        : undefined;

    const execution = executeCodingLabProgram(level, compiledAst, runtimeOptions);

    // Verified Admin Preview / Test Mode: return execution cleanly with ZERO DB/XP/leaderboard writes!
    if (callerIsAdmin && requestedAdminPreview) {
      return json(200, {
        ok: true,
        adminPreview: true,
        runId: `admin_preview_${Date.now()}`,
        integrityHash: 'admin-preview-unrecorded',
        execution,
        xpAwarded: 0,
        progress: null,
      });
    }

    const hashPayload = JSON.stringify({
      uid,
      levelId: level.id,
      curriculumVersion: level.curriculumVersion || ACTIVE_CURRICULUM_VERSION,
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
    let newlyUnlockedBonusStage: ArcadeBonusStageDefinition | null = null;

    try {
    await adminDb.runTransaction(async (tx) => {
      const [progSnap, compSnap] = await Promise.all([tx.get(progressRef), tx.get(completedRef)]);
      const rawPrevProg = progSnap.exists ? (progSnap.data() as Record<string, any>) : {};
      const prevComp = compSnap.exists ? (compSnap.data() as Record<string, any>) : null;

      // Non-destructively migrate any legacy v1 cloned IDs before computing active v2 progression
      const migrationResult = migrateStudentProgressToActiveCurriculum({
        studentUid: uid,
        curriculumVersion: rawPrevProg.curriculumVersion,
        totalXp: Number(rawPrevProg.totalXp || 0),
        completedCount: Array.isArray(rawPrevProg.completedLevelIds)
          ? rawPrevProg.completedLevelIds.length
          : 0,
        completedLevelIds: Array.isArray(rawPrevProg.completedLevelIds)
          ? rawPrevProg.completedLevelIds
          : [],
        legacyCompletedLevelIds: Array.isArray(rawPrevProg.legacyCompletedLevelIds)
          ? rawPrevProg.legacyCompletedLevelIds
          : [],
        legacyMigrationReport: rawPrevProg.legacyMigrationReport ?? null,
        masteredConcepts: Array.isArray(rawPrevProg.masteredConcepts)
          ? rawPrevProg.masteredConcepts
          : [],
        unlockedWorlds: Array.isArray(rawPrevProg.unlockedWorlds)
          ? rawPrevProg.unlockedWorlds
          : [1],
        currentWorldNumber: Number(rawPrevProg.currentWorldNumber || 1),
        selectedHero: (rawPrevProg.selectedHero as HeroStyleId) || heroStyle,
        activeLearningPathIds: Array.isArray(rawPrevProg.activeLearningPathIds)
          ? rawPrevProg.activeLearningPathIds
          : [],
      } as StudentCodingLabProgressSummary);

      const prevProg = migrationResult.progress;
      const alreadyCompleted = Boolean(
        prevComp?.completed || prevProg.completedLevelIds.includes(level.id)
      );

      // Strict World & Sequential Level Progression Gate (server-authoritative):
      // Non-admins cannot skip ahead to a locked world or a locked future level unless it is a
      // tutor-assigned task, custom challenge, or an already-completed historical level.
      const isTutorAssignedRun = Boolean(body.assignmentId || body.learningPathId);
      if (!callerIsAdmin && !level.isCustom && !isTutorAssignedRun && !alreadyCompleted) {
        const currentProgression = computeProgressionState(prevProg.completedLevelIds);
        if (
          level.worldNumber > 1 &&
          !isWorldUnlockedForStudent(level.worldNumber, currentProgression.unlockedWorlds)
        ) {
          const lockErr = new Error(
            getWorldUnlockRequirementMessage(level.worldNumber, currentProgression.worldStats)
          );
          (lockErr as any).code = 'WORLD_LOCKED';
          throw lockErr;
        }
        const worldLevels = getBuiltinLevelsForWorld(level.worldNumber);
        const sequentiallyUnlocked = isLevelSequentiallyUnlocked({
          level,
          worldLevels,
          completedLevelIds: prevProg.completedLevelIds,
          unlockedWorlds: currentProgression.unlockedWorlds,
        });
        if (!sequentiallyUnlocked) {
          const lockErr = new Error(
            getLevelUnlockRequirementMessage({
              level,
              worldLevels,
              completedLevelIds: prevProg.completedLevelIds,
              unlockedWorlds: currentProgression.unlockedWorlds,
              worldStats: currentProgression.worldStats,
            })
          );
          (lockErr as any).code = 'LEVEL_LOCKED';
          throw lockErr;
        }
      }

      const nextCompletedIds = execution.passed
        ? Array.from(new Set([...prevProg.completedLevelIds, level.id]))
        : prevProg.completedLevelIds;

      const progression = computeProgressionState(nextCompletedIds);
      xpAwarded = calculateEarnedXpForRun(level, alreadyCompleted, execution);
      const nextTotalXp = Number(prevProg.totalXp || 0) + xpAwarded;

      const rawDurationMs = Number(body.durationMs || 0);
      const rawDurationSec = Number(body.durationSeconds || 0);
      const parsedDurationSeconds =
        Number.isFinite(rawDurationSec) && rawDurationSec > 0
          ? Math.max(1, Math.min(7200, Math.round(rawDurationSec)))
          : Number.isFinite(rawDurationMs) && rawDurationMs > 0
            ? Math.max(1, Math.min(7200, Math.round(rawDurationMs / 1000)))
            : null;
      const rawRetriesBeforePass = Number(body.retriesBeforePass ?? 0);
      const retriesBeforePass =
        Number.isFinite(rawRetriesBeforePass) && rawRetriesBeforePass >= 0
          ? Math.min(200, Math.floor(rawRetriesBeforePass))
          : 0;
      const rawSessionAttempts = Number(body.sessionAttempts ?? 0);
      const sessionAttempts =
        Number.isFinite(rawSessionAttempts) && rawSessionAttempts >= 1
          ? Math.min(201, Math.max(retriesBeforePass + 1, Math.floor(rawSessionAttempts)))
          : retriesBeforePass + 1;

      tx.set(runRef, {
        runId: runRef.id,
        studentUid: uid,
        studentName: caller.name,
        schoolId: caller.schoolId || null,
        curriculumVersion: level.curriculumVersion || ACTIVE_CURRICULUM_VERSION,
        levelId: level.id,
        levelTitle: level.title,
        challengeId: challengeId || level.id,
        worldNumber: level.worldNumber,
        chapterNumber: level.chapterNumber ?? 1,
        levelNumber: level.levelNumber,
        heroStyle,
        passed: execution.passed,
        reachedGoal: execution.reachedGoal,
        stars: execution.stars,
        stepsExecuted: execution.stepsExecuted,
        totalBlocks: execution.totalBlocks,
        durationSeconds: parsedDurationSeconds,
        retriesBeforePass,
        sessionAttempts,
        failureCode: execution.failureCode || null,
        integrityHash,
        compiledAst: stripUndefined(compiledAst),
        createdAt: FieldValue.serverTimestamp(),
      });

      const prevTotalAttempts = Number(rawPrevProg.totalAttempts || 0);
      const prevTotalRetries = Number(rawPrevProg.totalRetries || 0);
      const prevTotalDurationSec = Number(rawPrevProg.totalDurationSeconds || 0);
      const nextTotalAttempts = prevTotalAttempts + sessionAttempts;
      const addedRetries = alreadyCompleted ? sessionAttempts : retriesBeforePass;
      const nextTotalRetries = prevTotalRetries + addedRetries;
      const nextTotalDurationSec =
        prevTotalDurationSec + (execution.passed && parsedDurationSeconds ? parsedDurationSeconds : 0);

      if (execution.passed) {
        const bestStars = Math.max(Number(prevComp?.bestStars || 0), execution.stars);
        const prevAttempts = Number(prevComp?.attempts || 0);
        const nextAttempts = prevAttempts + sessionAttempts;
        const prevRetries = Number(
          prevComp?.retries !== undefined
            ? prevComp.retries
            : Math.max(0, prevAttempts - (prevComp?.completed ? 1 : 0))
        );
        const nextRetries = prevRetries + addedRetries;
        const prevBestDur = Number(prevComp?.bestDurationSeconds || 0);
        const nextBestDur =
          parsedDurationSeconds !== null
            ? prevBestDur > 0
              ? Math.min(prevBestDur, parsedDurationSeconds)
              : parsedDurationSeconds
            : prevBestDur > 0
              ? prevBestDur
              : undefined;
        const prevTimedCount = Number(
          prevComp?.timedCompletionCount ?? (prevComp?.lastDurationSeconds ? 1 : 0)
        );
        const nextTimedCount =
          parsedDurationSeconds !== null ? prevTimedCount + 1 : prevTimedCount;
        const prevDurSum = Number(
          prevComp?.totalDurationSeconds ?? (prevComp?.lastDurationSeconds || 0)
        );
        const nextDurSum =
          parsedDurationSeconds !== null ? prevDurSum + parsedDurationSeconds : prevDurSum;
        const nextAvgDur =
          nextTimedCount > 0 ? Math.round(nextDurSum / nextTimedCount) : undefined;

        tx.set(
          completedRef,
          stripUndefined({
            levelId: level.id,
            levelTitle: level.title,
            curriculumVersion: level.curriculumVersion || ACTIVE_CURRICULUM_VERSION,
            worldNumber: level.worldNumber,
            chapterNumber: level.chapterNumber ?? 1,
            levelNumber: level.levelNumber,
            completed: true,
            mastered: bestStars >= 2,
            bestStars,
            bestBlocks:
              prevComp?.bestBlocks && prevComp.bestBlocks > 0
                ? Math.min(Number(prevComp.bestBlocks), execution.totalBlocks)
                : execution.totalBlocks,
            bestSteps:
              prevComp?.bestSteps && prevComp.bestSteps > 0
                ? Math.min(Number(prevComp.bestSteps), execution.stepsExecuted)
                : execution.stepsExecuted,
            attempts: nextAttempts,
            retries: nextRetries,
            lastDurationSeconds:
              parsedDurationSeconds ?? prevComp?.lastDurationSeconds ?? undefined,
            bestDurationSeconds: nextBestDur,
            totalDurationSeconds: nextDurSum > 0 ? nextDurSum : undefined,
            timedCompletionCount: nextTimedCount > 0 ? nextTimedCount : undefined,
            avgDurationSeconds: nextAvgDur,
            firstCompletionXpAwarded:
              prevComp?.firstCompletionXpAwarded ?? (alreadyCompleted ? 0 : xpAwarded),
            lastRunId: runRef.id,
            firstCompletedAt:
              typeof prevComp?.firstCompletedAt === 'string' && prevComp.firstCompletedAt
                ? prevComp.firstCompletedAt
                : typeof prevComp?.lastCompletedAt === 'string' && prevComp.lastCompletedAt
                  ? prevComp.lastCompletedAt
                  : new Date().toISOString(),
            lastCompletedAt: new Date().toISOString(),
            updatedAt: FieldValue.serverTimestamp(),
          }),
          { merge: true }
        );
      }

      const avgCompletionSeconds =
        nextCompletedIds.length > 0 && nextTotalDurationSec > 0
          ? Math.round(nextTotalDurationSec / nextCompletedIds.length)
          : Number(rawPrevProg.avgCompletionSeconds || 0) || undefined;
      const completedNowIso = new Date().toISOString();

      let nextProgressBase: StudentCodingLabProgressSummary = {
        studentUid: uid,
        studentName: caller.name,
        schoolId: caller.schoolId || null,
        curriculumVersion: ACTIVE_CURRICULUM_VERSION,
        curriculumReleaseVersion:
          rawPrevProg.curriculumReleaseVersion || ACTIVE_CURRICULUM_RELEASE_ID,
        lastSeenReleaseVersion: rawPrevProg.lastSeenReleaseVersion,
        dismissedReleaseVersions: Array.isArray(rawPrevProg.dismissedReleaseVersions)
          ? rawPrevProg.dismissedReleaseVersions
          : [],
        exploredReleaseVersions: Array.isArray(rawPrevProg.exploredReleaseVersions)
          ? rawPrevProg.exploredReleaseVersions
          : [],
        updatedLevelReplays:
          rawPrevProg.updatedLevelReplays && typeof rawPrevProg.updatedLevelReplays === 'object'
            ? rawPrevProg.updatedLevelReplays
            : {},
        portfolioProjects: Array.isArray(rawPrevProg.portfolioProjects)
          ? rawPrevProg.portfolioProjects
          : [],
        totalXp: nextTotalXp,
        completedCount: nextCompletedIds.length,
        masteredCount: progression.masteredCount,
        completedLevelIds: nextCompletedIds,
        legacyCompletedLevelIds: prevProg.legacyCompletedLevelIds || [],
        legacyMigrationReport: prevProg.legacyMigrationReport ?? null,
        masteredConcepts: progression.masteredConcepts,
        conceptProgress: progression.conceptProgress,
        completedChapterIds: progression.completedChapterIds,
        highestDifficultyReached: progression.highestDifficultyReached,
        highestComplexityScore: progression.highestComplexityScore,
        unlockedWorlds: progression.unlockedWorlds,
        currentWorldNumber:
          progression.unlockedWorlds[progression.unlockedWorlds.length - 1] || 1,
        selectedHero: heroStyle,
        activeLearningPathIds: prevProg.activeLearningPathIds || [],
        totalAttempts: nextTotalAttempts,
        totalRetries: nextTotalRetries,
        totalDurationSeconds: nextTotalDurationSec > 0 ? nextTotalDurationSec : undefined,
        avgCompletionSeconds,
        lastCompletedAt: execution.passed
          ? completedNowIso
          : typeof rawPrevProg.lastCompletedAt === 'string'
            ? rawPrevProg.lastCompletedAt
            : undefined,
        lastCompletedLevelId: execution.passed
          ? level.id
          : typeof rawPrevProg.lastCompletedLevelId === 'string'
            ? rawPrevProg.lastCompletedLevelId
            : undefined,
        lastCompletedLevelTitle: execution.passed
          ? level.title
          : typeof rawPrevProg.lastCompletedLevelTitle === 'string'
            ? rawPrevProg.lastCompletedLevelTitle
            : undefined,
        updatedAt: completedNowIso,
      } as StudentCodingLabProgressSummary & Record<string, any>;

      if (execution.passed && alreadyCompleted && level.updatedInRelease) {
        nextProgressBase = recordUpdatedLevelReplayInProgress(
          nextProgressBase,
          level.id,
          level.updatedInRelease,
          execution.stars
        );
      }

      updatedProgress = nextProgressBase;

      const leaderboardMetrics = computeProgressMetricsForLeaderboard(
        nextCompletedIds,
        ALL_BUILTIN_CODING_LAB_LEVELS
      );
      const unlockedBonusStages = computeUnlockedArcadeBonusStages(
        nextCompletedIds,
        ALL_BUILTIN_CODING_LAB_LEVELS
      );
      const unlockedBonusStageIds = unlockedBonusStages.map((s) => s.bonusStageId);

      // Idempotent Arcade Bonus Stage unlock whenever a 10th global coding level is cleared
      const globalLevelNum =
        typeof level.globalLevelNumber === 'number' && level.globalLevelNumber > 0
          ? level.globalLevelNumber
          : (Math.max(1, level.worldNumber) - 1) * 300 + Math.max(1, level.levelNumber);
      const milestoneStage = execution.passed
        ? getArcadeBonusStageForMilestone(globalLevelNum)
        : null;
      if (milestoneStage) {
        const unlockRef = adminDb
          .collection('codingLabArcadeBonusUnlocks')
          .doc(`${uid}__${milestoneStage.bonusStageId}`);
        tx.set(
          unlockRef,
          {
            userId: uid,
            bonusStageId: milestoneStage.bonusStageId,
            stageNumber: milestoneStage.stageNumber,
            milestoneLevel: milestoneStage.milestoneLevel,
            gameId: milestoneStage.gameId,
            worldNumber: milestoneStage.worldNumber,
            unlockedAt: completedNowIso,
            updatedAtServer: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (!alreadyCompleted) {
          newlyUnlockedBonusStage = milestoneStage;
        }
      }

      tx.set(
        progressRef,
        {
          ...stripUndefined(updatedProgress),
          highestCompletedGlobalLevel: leaderboardMetrics.highestCompletedGlobalLevel,
          currentGlobalLevel: leaderboardMetrics.currentGlobalLevel,
          unlockedBonusStageIds,
          updatedAtServer: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Sync public child-safe Global Student Leaderboard projection (eligible students only)
      if (isEligibleForStudentLeaderboard(caller.role)) {
        const lbRef = adminDb.collection('codingLabLeaderboard').doc(uid);
        tx.set(
          lbRef,
          stripUndefined({
            userId: uid,
            displayName: sanitizePublicLeaderboardName(caller.name, uid),
            avatarId: heroStyle,
            totalCodingXP: nextTotalXp,
            highestCompletedGlobalLevel: leaderboardMetrics.highestCompletedGlobalLevel,
            currentGlobalLevel: leaderboardMetrics.currentGlobalLevel,
            totalCompletedLevels: leaderboardMetrics.totalCompletedLevels,
            accountType: 'student',
            schoolId: caller.schoolId || null,
            updatedAt: completedNowIso,
            updatedAtServer: FieldValue.serverTimestamp(),
          }),
          { merge: true }
        );
      }
    });
    } catch (txErr: any) {
      if (txErr?.code === 'WORLD_LOCKED' || txErr?.code === 'LEVEL_LOCKED') {
        return json(403, {
          ok: false,
          code: txErr.code,
          error: String(
            txErr.message ||
              (txErr.code === 'WORLD_LOCKED'
                ? 'Complete all missions in the previous world first.'
                : 'Complete the previous level first to unlock this mission.')
          ),
        });
      }
      throw txErr;
    }

    return json(200, {
      ok: true,
      runId: runRef.id,
      integrityHash,
      execution,
      xpAwarded,
      progress: updatedProgress,
      newlyUnlockedBonusStage,
    });
  }

  // =========================================================================
  // 2. UPDATE HERO PREFERENCE
  // =========================================================================
  if (action === 'update_hero_preference') {
    const heroStyle: HeroStyleId = VALID_HEROES.has(body.heroStyle)
      ? body.heroStyle
      : 'explorer_bot';
    const nowIso = new Date().toISOString();
    const writes: Promise<unknown>[] = [
      adminDb
        .collection('codingLabProgress')
        .doc(uid)
        .set(
          {
            studentUid: uid,
            selectedHero: heroStyle,
            updatedAt: nowIso,
          },
          { merge: true }
        ),
    ];
    if (isEligibleForStudentLeaderboard(caller.role)) {
      const lbRef = adminDb.collection('codingLabLeaderboard').doc(uid);
      const lbSnap = await lbRef.get().catch(() => null);
      if (lbSnap?.exists) {
        writes.push(lbRef.set({ avatarId: heroStyle, updatedAt: nowIso }, { merge: true }));
      }
    }
    await Promise.all(writes);
    return json(200, { ok: true, heroStyle });
  }

  // =========================================================================
  // 2B. ACKNOWLEDGE / DISMISS CURRICULUM RELEASE UPDATE MODAL
  // =========================================================================
  if (action === 'acknowledge_release') {
    const releaseAction = String(body.releaseAction || 'continue_learning') as
      | 'explore_updates'
      | 'try_updated_level'
      | 'continue_learning'
      | 'maybe_later';
    const releaseId = String(body.releaseId || ACTIVE_CURRICULUM_RELEASE_ID).trim();
    const progressRef = adminDb.collection('codingLabProgress').doc(uid);
    const snap = await progressRef.get().catch(() => null);
    const existing = (snap?.exists ? snap.data() : {}) as Partial<StudentCodingLabProgressSummary>;
    const updated = applyReleaseNotificationAction(
      {
        studentUid: uid,
        totalXp: Number(existing.totalXp || 0),
        completedCount: Number(existing.completedCount || 0),
        completedLevelIds: Array.isArray(existing.completedLevelIds) ? existing.completedLevelIds : [],
        masteredConcepts: Array.isArray(existing.masteredConcepts) ? existing.masteredConcepts : [],
        unlockedWorlds: Array.isArray(existing.unlockedWorlds) ? existing.unlockedWorlds : [1],
        currentWorldNumber: Number(existing.currentWorldNumber || 1),
        selectedHero: (existing.selectedHero as HeroStyleId) || 'explorer_bot',
        activeLearningPathIds: Array.isArray(existing.activeLearningPathIds) ? existing.activeLearningPathIds : [],
        ...existing,
      },
      releaseAction,
      releaseId
    );
    await progressRef.set(
      stripUndefined({
        studentUid: uid,
        curriculumReleaseVersion: updated.curriculumReleaseVersion,
        lastSeenReleaseVersion: updated.lastSeenReleaseVersion,
        dismissedReleaseVersions: updated.dismissedReleaseVersions,
        exploredReleaseVersions: updated.exploredReleaseVersions,
        updatedAt: new Date().toISOString(),
      }),
      { merge: true }
    );
    return json(200, { ok: true, releaseId, releaseAction });
  }

  // =========================================================================
  // 2C. SAVE STUDENT PROJECT PORTFOLIO (STRICTLY SCOPED TO OWNER UID)
  // =========================================================================
  if (action === 'save_portfolio_project') {
    const rawProject = body.project as Partial<StudentPortfolioProject> | undefined;
    if (!rawProject || !rawProject.title) {
      return json(400, { ok: false, error: 'Project title and content are required.' });
    }
    const progressRef = adminDb.collection('codingLabProgress').doc(uid);
    const snap = await progressRef.get().catch(() => null);
    const existing = (snap?.exists ? snap.data() : {}) as Partial<StudentCodingLabProgressSummary>;
    const currentList: StudentPortfolioProject[] = Array.isArray(existing.portfolioProjects)
      ? existing.portfolioProjects.filter((p) => p && p.ownerUid === uid)
      : [];

    const nowIso = new Date().toISOString();
    const projectId =
      rawProject.id && /^[a-zA-Z0-9_-]{3,100}$/.test(rawProject.id)
        ? rawProject.id
        : `proj_${uid.slice(0, 8)}_${Date.now()}`;

    const existingIdx = currentList.findIndex((p) => p.id === projectId);
    const prevProj = existingIdx >= 0 ? currentList[existingIdx] : null;
    const nextVersionNum = prevProj ? prevProj.currentVersion + 1 : 1;
    const latestVersion = Array.isArray(rawProject.versions) && rawProject.versions.length > 0
      ? rawProject.versions[rawProject.versions.length - 1]
      : null;

    const newVersionEntry = {
      version: nextVersionNum,
      savedAt: nowIso,
      note: String(latestVersion?.note || `Version ${nextVersionNum}`).slice(0, 140),
      workspaceJson: latestVersion?.workspaceJson || {},
      sourceCode: latestVersion?.sourceCode ? String(latestVersion.sourceCode).slice(0, 12000) : undefined,
      customArcadeConfig: latestVersion?.customArcadeConfig,
      passedPlaytest: Boolean(latestVersion?.passedPlaytest),
      blockCount: Number(latestVersion?.blockCount || 0),
    };

    const updatedProject: StudentPortfolioProject = {
      id: projectId,
      ownerUid: uid,
      ownerName: caller.name,
      title: String(rawProject.title).trim().slice(0, 100),
      description: String(rawProject.description || '').trim().slice(0, 400),
      engineType: rawProject.engineType || 'creator',
      templateId: rawProject.templateId ? String(rawProject.templateId).slice(0, 60) : undefined,
      worldNumber: Number(rawProject.worldNumber || 10),
      sourceLevelId: String(rawProject.sourceLevelId || 'v2-w10-c10-l100'),
      currentVersion: nextVersionNum,
      versions: [...(prevProj?.versions || []), newVersionEntry].slice(-20),
      createdAt: prevProj?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const nextList =
      existingIdx >= 0
        ? currentList.map((p, idx) => (idx === existingIdx ? updatedProject : p))
        : [updatedProject, ...currentList].slice(0, 40);

    await progressRef.set(
      stripUndefined({
        studentUid: uid,
        portfolioProjects: nextList,
        updatedAt: nowIso,
      }),
      { merge: true }
    );
    return json(200, { ok: true, project: updatedProject, projects: nextList });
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
  // 4. ADMIN BULK IMPORT LEVELS (STRICT SOLVABILITY + ANTI-CLONE VALIDATOR)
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
    const validEntries = levels
      .map((lvl, idx) => ({ lvl, rep: report.reports[idx] }))
      .filter((entry) => entry.rep?.valid);

    if (validEntries.length === 0) {
      return json(400, {
        ok: false,
        error: 'No valid, unique, solvable levels found in import batch.',
        accepted: report.accepted,
        rejected: report.rejected,
        flagged: report.flagged,
        duplicateIds: report.duplicateIds,
        duplicateFingerprints: report.duplicateFingerprints,
      });
    }

    const batch = adminDb.batch();
    for (const { lvl, rep } of validEntries) {
      const ref = adminDb.collection('codingLabLevels').doc(lvl.id);
      const complexity = evaluateChallengeComplexity(lvl);
      const isPublished = lvl.published !== false && !rep.flagged;
      batch.set(
        ref,
        stripUndefined({
          ...lvl,
          schemaVersion: 'game-v2',
          curriculumVersion: ACTIVE_CURRICULUM_VERSION,
          complexityScore: complexity.score,
          difficulty: complexity.tier,
          canonicalFingerprint: rep.canonicalFingerprint,
          publicationStatus: isPublished ? 'published' : 'validated',
          authoringMethod: 'admin_import',
          published: isPublished,
          importedByUid: uid,
          importedByName: caller.name,
          updatedAt: FieldValue.serverTimestamp(),
        }),
        { merge: true }
      );
    }
    await batch.commit();

    return json(200, {
      ok: true,
      importedCount: validEntries.length,
      accepted: report.accepted,
      rejected: report.rejected,
      flagged: report.flagged,
      duplicateIds: report.duplicateIds,
      duplicateFingerprints: report.duplicateFingerprints,
    });
  }

  // =========================================================================
  // 4B. ADMIN CURRICULUM QUALITY REPORT & CAPACITY METRICS
  // =========================================================================
  if (action === 'get_curriculum_quality_report') {
    if (!isPlatformAdminRole(caller.role)) {
      return json(403, { ok: false, error: 'Only platform administrators can inspect curriculum QA reports.' });
    }
    const worldNumRaw = Number(body.worldNumber || 0);
    const worldNumber =
      Number.isInteger(worldNumRaw) && worldNumRaw >= 1 && worldNumRaw <= 10
        ? worldNumRaw
        : undefined;
    const report = getCurriculumQualityReport({
      worldNumber,
      runFullSolvability: body.runFullSolvability !== false,
    });
    const capacity = getCurriculumCapacitySummary();
    return json(200, { ok: true, capacity, report });
  }

  // =========================================================================
  // 4C. ADMIN PUBLISH / UNPUBLISH / ARCHIVE CURRICULUM LEVEL
  // =========================================================================
  if (action === 'update_curriculum_level_status') {
    if (!isPlatformAdminRole(caller.role)) {
      return json(403, { ok: false, error: 'Only platform administrators can update global curriculum status.' });
    }
    const levelId = String(body.levelId || '').trim();
    const targetStatus = String(body.publicationStatus || '').trim() as CurriculumPublicationStatus;
    const ALLOWED_STATUSES = new Set<CurriculumPublicationStatus>([
      'draft',
      'validated',
      'approved',
      'published',
      'archived',
    ]);
    if (!levelId || !ALLOWED_STATUSES.has(targetStatus)) {
      return json(400, { ok: false, error: 'Valid levelId and publicationStatus are required.' });
    }

    const level = await resolveAuthoritativeLevel(levelId, undefined, {
      allowLegacyHistorical: false,
      allowUnpublished: true,
    });
    if (!level) {
      return json(404, { ok: false, error: `Curriculum level "${levelId}" was not found.` });
    }

    if (targetStatus === 'published' || targetStatus === 'approved') {
      const check = validateChallengeDefinition(level);
      if (!check.valid || !check.solvable) {
        return json(400, {
          ok: false,
          error: `Cannot publish "${levelId}" — failed validation: ${check.errors.join(' ')}`,
          validation: check,
        });
      }
    }

    const docRef = adminDb.collection('codingLabLevels').doc(levelId);
    const prevSnap = await docRef.get().catch(() => null);
    const prevVersion = prevSnap?.exists
      ? Number(prevSnap.data()?.version || level.version || 2)
      : Number(level.version || 2);
    const nextVersion = prevVersion + 1;
    const isPublished = targetStatus === 'published';

    await docRef.set(
      {
        id: levelId,
        curriculumVersion: ACTIVE_CURRICULUM_VERSION,
        published: isPublished,
        publicationStatus: targetStatus,
        canonicalFingerprint:
          level.canonicalFingerprint || computeCanonicalGameplayFingerprint(level),
        version: nextVersion,
        updatedByUid: uid,
        updatedByName: caller.name,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return json(200, {
      ok: true,
      levelId,
      publicationStatus: targetStatus,
      published: isPublished,
      version: nextVersion,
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
      (await resolveAuthoritativeLevel(taskCfg.challengeId || challengeId, undefined, {
        allowLegacyHistorical: true,
        allowUnpublished: true,
      }));

    if (!authoritativeLevel) {
      return json(400, { ok: false, error: 'No Coding Lab challenge is attached to this assignment.' });
    }

    let compiledAst;
    if (typeof body.sourceCode === 'string' && body.sourceCode.trim().length > 0) {
      const parsedText = parsePythonLikeCodeToAst(body.sourceCode, authoritativeLevel.allowedBlocks);
      if (!parsedText.ok) {
        return json(400, {
          ok: false,
          code: 'SYNTAX_ERROR',
          error: parsedText.errors[0]
            ? `Line ${parsedText.errors[0].lineNumber}: ${parsedText.errors[0].message}`
            : 'Code syntax error.',
          syntaxErrors: parsedText.errors,
        });
      }
      compiledAst = parsedText.ast;
    } else {
      const rawSource =
        body.workspaceJson && typeof body.workspaceJson === 'object'
          ? body.workspaceJson
          : body.compiledAst;
      compiledAst = compileBlocklyWorkspaceToAst(rawSource, authoritativeLevel.allowedBlocks);
    }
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

  // =========================================================================
  // 10. GLOBAL CODING LAB STUDENT LEADERBOARD (XP & LEVEL PROGRESS)
  // =========================================================================
  if (action === 'get_global_leaderboard') {
    const tab: 'xp' | 'level' = body.tab === 'level' ? 'level' : 'xp';
    const pageSize = Math.min(25, Math.max(5, Number(body.pageSize || 10)));
    const cursorUid = typeof body.cursorUid === 'string' && body.cursorUid.trim() ? body.cursorUid.trim() : null;
    const requestedSchoolId = typeof body.schoolId === 'string' && body.schoolId.trim() ? body.schoolId.trim() : null;

    const callerEligible = isEligibleForStudentLeaderboard(caller.role);

    // Ensure eligible caller has an up-to-date leaderboard projection derived from authoritative codingLabProgress
    if (callerEligible) {
      const [lbSnap, progSnap] = await Promise.all([
        adminDb.collection('codingLabLeaderboard').doc(uid).get().catch(() => null),
        adminDb.collection('codingLabProgress').doc(uid).get().catch(() => null),
      ]);
      const progData = progSnap?.exists ? (progSnap.data() as Record<string, any>) : null;
      const completedIds = Array.isArray(progData?.completedLevelIds)
        ? (progData!.completedLevelIds as string[])
        : [];
      const metrics = computeProgressMetricsForLeaderboard(completedIds, ALL_BUILTIN_CODING_LAB_LEVELS);
      const totalCodingXP = Math.max(0, Number(progData?.totalXp || 0));
      const hero = VALID_HEROES.has(progData?.selectedHero) ? (progData!.selectedHero as HeroStyleId) : 'explorer_bot';
      const safeName = sanitizePublicLeaderboardName(caller.name, uid);

      if (!lbSnap?.exists || Number(lbSnap.data()?.totalCodingXP || 0) !== totalCodingXP || Number(lbSnap.data()?.highestCompletedGlobalLevel || 0) !== metrics.highestCompletedGlobalLevel) {
        await adminDb
          .collection('codingLabLeaderboard')
          .doc(uid)
          .set(
            stripUndefined({
              userId: uid,
              displayName: safeName,
              avatarId: hero,
              totalCodingXP,
              highestCompletedGlobalLevel: metrics.highestCompletedGlobalLevel,
              currentGlobalLevel: metrics.currentGlobalLevel,
              totalCompletedLevels: metrics.totalCompletedLevels,
              accountType: 'student',
              schoolId: caller.schoolId || null,
              updatedAt: new Date().toISOString(),
              updatedAtServer: FieldValue.serverTimestamp(),
            }),
            { merge: true }
          );
      }
    }

    const primaryField = tab === 'xp' ? 'totalCodingXP' : 'highestCompletedGlobalLevel';
    const baseQuery = requestedSchoolId
      ? adminDb
          .collection('codingLabLeaderboard')
          .where('accountType', '==', 'student')
          .where('schoolId', '==', requestedSchoolId)
      : adminDb.collection('codingLabLeaderboard').where('accountType', '==', 'student');

    const [totalCountSnap, listSnap] = await Promise.all([
      baseQuery.count().get().catch(() => null),
      baseQuery.orderBy(primaryField, 'desc').limit(1000).get().catch(async () => {
        // Fallback when composite index isn't deployed yet: read student docs cleanly
        return adminDb.collection('codingLabLeaderboard').limit(1000).get();
      }),
    ]);

    const allEntries: GlobalLeaderboardEntry[] = [];
    for (const d of listSnap.docs) {
      const raw = d.data() as Record<string, any>;
      if (raw.accountType !== 'student') continue;
      if (requestedSchoolId && raw.schoolId !== requestedSchoolId) continue;
      allEntries.push({
        userId: d.id,
        displayName: sanitizePublicLeaderboardName(raw.displayName, d.id),
        avatarId: VALID_HEROES.has(raw.avatarId) ? (raw.avatarId as HeroStyleId) : 'explorer_bot',
        totalCodingXP: Math.max(0, Number(raw.totalCodingXP || 0)),
        highestCompletedGlobalLevel: Math.max(0, Number(raw.highestCompletedGlobalLevel || 0)),
        currentGlobalLevel: Math.max(1, Number(raw.currentGlobalLevel || 1)),
        totalCompletedLevels: Math.max(0, Number(raw.totalCompletedLevels || 0)),
        accountType: 'student',
        schoolId: raw.schoolId || null,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      });
    }

    allEntries.sort(tab === 'xp' ? compareXpLeaderboardEntries : compareLevelLeaderboardEntries);
    const ranked = allEntries.map((entry, idx) => ({ ...entry, rank: idx + 1 }));

    let startIdx = 0;
    if (cursorUid) {
      const idx = ranked.findIndex((e) => e.userId === cursorUid);
      if (idx >= 0) startIdx = idx + 1;
    }

    const page = ranked.slice(startIdx, startIdx + pageSize);
    const myIdx = ranked.findIndex((e) => e.userId === uid);
    let myEntry: GlobalLeaderboardEntry | null = myIdx >= 0 ? ranked[myIdx] : null;
    let aboveEntry: GlobalLeaderboardEntry | null = myIdx > 0 ? ranked[myIdx - 1] : null;

    // If scale exceeds 1,000 students and caller is outside the top slice, compute exact rank via Firestore count()
    if (!myEntry && callerEligible) {
      const myDoc = await adminDb.collection('codingLabLeaderboard').doc(uid).get().catch(() => null);
      if (myDoc?.exists) {
        const raw = myDoc.data() as Record<string, any>;
        const myMetric = Math.max(0, Number(raw[primaryField] || 0));
        const higherCountSnap = await baseQuery
          .where(primaryField, '>', myMetric)
          .count()
          .get()
          .catch(() => null);
        const computedRank = (higherCountSnap?.data().count ?? ranked.length) + 1;
        myEntry = {
          userId: uid,
          displayName: sanitizePublicLeaderboardName(raw.displayName, uid),
          avatarId: VALID_HEROES.has(raw.avatarId) ? (raw.avatarId as HeroStyleId) : 'explorer_bot',
          totalCodingXP: Math.max(0, Number(raw.totalCodingXP || 0)),
          highestCompletedGlobalLevel: Math.max(0, Number(raw.highestCompletedGlobalLevel || 0)),
          currentGlobalLevel: Math.max(1, Number(raw.currentGlobalLevel || 1)),
          totalCompletedLevels: Math.max(0, Number(raw.totalCompletedLevels || 0)),
          accountType: 'student',
          schoolId: raw.schoolId || null,
          rank: computedRank,
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
        };
        const justAboveSnap = await baseQuery
          .where(primaryField, '>', myMetric)
          .orderBy(primaryField, 'asc')
          .limit(1)
          .get()
          .catch(() => null);
        if (justAboveSnap && !justAboveSnap.empty) {
          const aRaw = justAboveSnap.docs[0].data() as Record<string, any>;
          aboveEntry = {
            userId: justAboveSnap.docs[0].id,
            displayName: sanitizePublicLeaderboardName(aRaw.displayName, justAboveSnap.docs[0].id),
            avatarId: VALID_HEROES.has(aRaw.avatarId) ? (aRaw.avatarId as HeroStyleId) : 'explorer_bot',
            totalCodingXP: Math.max(0, Number(aRaw.totalCodingXP || 0)),
            highestCompletedGlobalLevel: Math.max(0, Number(aRaw.highestCompletedGlobalLevel || 0)),
            currentGlobalLevel: Math.max(1, Number(aRaw.currentGlobalLevel || 1)),
            totalCompletedLevels: Math.max(0, Number(aRaw.totalCompletedLevels || 0)),
            accountType: 'student',
            rank: Math.max(1, computedRank - 1),
          };
        }
      }
    }

    const totalEligibleStudents = Math.max(
      ranked.length,
      Number(totalCountSnap?.data().count || 0)
    );

    return json(200, {
      ok: true,
      tab,
      entries: page,
      hasMore: startIdx + pageSize < ranked.length,
      nextCursorUid: page.length > 0 ? page[page.length - 1].userId : null,
      myEntry,
      gapToNextRank: myEntry ? computeGapToNextRank(myEntry, aboveEntry, tab) : null,
      totalEligibleStudents,
      eligibleForRanking: callerEligible,
    });
  }

  // =========================================================================
  // 11. START ARCADE RUN SESSION (SERVER-SIGNED RUN TOKEN)
  // =========================================================================
  if (action === 'start_arcade_run') {
    const entitlementErr = await verifyStudentCodingLabEntitlement({ uid, email, caller });
    if (entitlementErr) return entitlementErr;

    if (!isValidArcadeGameId(body.gameId)) {
      return json(400, { ok: false, error: 'Invalid arcade game selected.' });
    }
    const gameId: ArcadeGameId = body.gameId;
    const bonusStageId = typeof body.bonusStageId === 'string' && body.bonusStageId.trim() ? body.bonusStageId.trim() : null;

    if (bonusStageId) {
      const stage = ARCADE_BONUS_STAGE_BY_ID[bonusStageId];
      if (!stage) {
        return json(400, { ok: false, error: 'Unknown Arcade Bonus Stage.' });
      }
      const isPrivilegedPreview = isPlatformAdminRole(caller.role) || isTutorRole(caller.role);
      if (!isPrivilegedPreview) {
        const progSnap = await adminDb.collection('codingLabProgress').doc(uid).get().catch(() => null);
        const completedIds = Array.isArray(progSnap?.data()?.completedLevelIds)
          ? (progSnap!.data()!.completedLevelIds as string[])
          : [];
        const unlocked = computeUnlockedArcadeBonusStages(completedIds, ALL_BUILTIN_CODING_LAB_LEVELS);
        if (!unlocked.some((s) => s.bonusStageId === bonusStageId)) {
          return json(403, {
            ok: false,
            error: `Complete Level ${stage.milestoneLevel} first to unlock ${stage.label}.`,
          });
        }
      }
    }

    const runId = `ar_${crypto.randomBytes(12).toString('hex')}`;
    const startedAtMs = Date.now();
    const runToken = signArcadeRunToken({ uid, runId, gameId, startedAtMs });

    return json(200, {
      ok: true,
      runId,
      runToken,
      startedAtMs,
      gameId,
      bonusStageId,
    });
  }

  // =========================================================================
  // 12. SUBMIT ARCADE RUN SCORE (VALIDATED, IDEMPOTENT, NEVER ALTERS CODING XP)
  // =========================================================================
  if (action === 'submit_arcade_score') {
    const entitlementErr = await verifyStudentCodingLabEntitlement({ uid, email, caller });
    if (entitlementErr) return entitlementErr;

    const validation = validateArcadeScoreSubmission({
      gameId: body.gameId,
      score: body.score,
      distance: body.distance,
      durationMs: body.durationMs,
      runId: body.runId,
    });

    if (!validation.valid || !validation.sanitized) {
      return json(400, {
        ok: false,
        accepted: false,
        reason: validation.reason || 'Invalid arcade run submission.',
      });
    }

    const { gameId, score, distance, durationMs, runId } = validation.sanitized;
    const gameDef = ARCADE_GAME_BY_ID[gameId];
    const tokenCheck = verifyArcadeRunToken({
      uid,
      runId,
      gameId,
      token: String(body.runToken || ''),
    });

    if (!tokenCheck.valid || !tokenCheck.startedAtMs) {
      return json(403, {
        ok: false,
        accepted: false,
        reason: tokenCheck.reason || 'Unverified arcade session.',
      });
    }

    // Verify wall-clock elapsed time is consistent with claimed durationMs (anti-speedhack)
    const wallElapsedMs = Date.now() - tokenCheck.startedAtMs;
    if (wallElapsedMs + 400 < gameDef.minRunDurationMs || durationMs > wallElapsedMs + 4500) {
      return json(400, {
        ok: false,
        accepted: false,
        reason: 'Run timing could not be verified.',
      });
    }

    const effectiveDurationMs = Math.min(durationMs, Math.max(gameDef.minRunDurationMs, wallElapsedMs + 1000));
    const recheck = validateArcadeScoreSubmission({
      gameId,
      score,
      distance,
      durationMs: effectiveDurationMs,
      runId,
    });
    if (!recheck.valid) {
      return json(400, {
        ok: false,
        accepted: false,
        reason: recheck.reason || 'Submitted score exceeds plausible rate.',
      });
    }

    const weekKey = getCurrentLeaderboardWeekKey();
    const nowIso = new Date().toISOString();
    const progSnap = await adminDb.collection('codingLabProgress').doc(uid).get().catch(() => null);
    const hero = VALID_HEROES.has(progSnap?.data()?.selectedHero)
      ? (progSnap!.data()!.selectedHero as HeroStyleId)
      : 'explorer_bot';
    const eligibleStudent = isEligibleForStudentLeaderboard(caller.role);

    const runDocRef = adminDb.collection('codingLabArcadeRuns').doc(runId);
    const recordDocRef = adminDb.collection('codingLabArcadeRecords').doc(`${uid}__${gameId}`);

    let finalBestScore = score;
    let finalWeeklyBest = score;
    let finalGamesPlayed = 1;
    let isNewPersonalBest = false;

    await adminDb.runTransaction(async (tx) => {
      const [existingRunSnap, existingRecSnap] = await Promise.all([
        tx.get(runDocRef),
        tx.get(recordDocRef),
      ]);

      const prevRec = existingRecSnap.exists ? (existingRecSnap.data() as Record<string, any>) : null;
      const prevBest = Math.max(0, Number(prevRec?.bestScore || 0));
      const prevDist = Math.max(0, Number(prevRec?.bestDistance || 0));
      const prevWeekly = prevRec?.weekKey === weekKey ? Math.max(0, Number(prevRec?.weeklyBestScore || 0)) : 0;
      const prevPlayed = Math.max(0, Number(prevRec?.gamesPlayed || 0));

      // Idempotent duplicate runId protection
      if (existingRunSnap.exists) {
        finalBestScore = prevBest;
        finalWeeklyBest = prevWeekly;
        finalGamesPlayed = prevPlayed;
        isNewPersonalBest = false;
        return;
      }

      isNewPersonalBest = score > prevBest;
      finalBestScore = Math.max(prevBest, score);
      finalWeeklyBest = Math.max(prevWeekly, score);
      finalGamesPlayed = prevPlayed + 1;

      tx.set(runDocRef, {
        runId,
        userId: uid,
        gameId,
        bonusStageId: typeof body.bonusStageId === 'string' ? body.bonusStageId : null,
        score,
        distance,
        durationMs: effectiveDurationMs,
        weekKey,
        createdAt: nowIso,
        createdAtServer: FieldValue.serverTimestamp(),
      });

      tx.set(
        recordDocRef,
        stripUndefined({
          userId: uid,
          gameId,
          displayName: sanitizePublicLeaderboardName(caller.name, uid),
          avatarId: hero,
          accountType: eligibleStudent ? 'student' : 'staff',
          bestScore: finalBestScore,
          bestDistance: Math.max(prevDist, distance),
          weeklyBestScore: finalWeeklyBest,
          weekKey,
          gamesPlayed: finalGamesPlayed,
          lastScore: score,
          lastPlayedAt: nowIso,
          updatedAt: nowIso,
          updatedAtServer: FieldValue.serverTimestamp(),
        }),
        { merge: true }
      );
    });

    let rank: number | null = null;
    if (eligibleStudent && finalBestScore > 0) {
      const higherSnap = await adminDb
        .collection('codingLabArcadeRecords')
        .where('gameId', '==', gameId)
        .where('accountType', '==', 'student')
        .where('bestScore', '>', finalBestScore)
        .count()
        .get()
        .catch(() => null);
      if (higherSnap) {
        rank = higherSnap.data().count + 1;
      }
    }

    return json(200, {
      ok: true,
      accepted: true,
      isNewPersonalBest,
      bestScore: finalBestScore,
      weeklyBestScore: finalWeeklyBest,
      gamesPlayed: finalGamesPlayed,
      rank,
    });
  }

  // =========================================================================
  // 13. PER-GAME ARCADE LEADERBOARD (ALL-TIME & WEEKLY)
  // =========================================================================
  if (action === 'get_arcade_leaderboard') {
    if (!isValidArcadeGameId(body.gameId)) {
      return json(400, { ok: false, error: 'Unknown arcade game.' });
    }
    const gameId: ArcadeGameId = body.gameId;
    const period: ArcadeLeaderboardPeriod = body.period === 'weekly' ? 'weekly' : 'all_time';
    const pageSize = Math.min(25, Math.max(5, Number(body.pageSize || 10)));
    const cursorUid = typeof body.cursorUid === 'string' && body.cursorUid.trim() ? body.cursorUid.trim() : null;
    const weekKey = getCurrentLeaderboardWeekKey();

    const snap = await adminDb
      .collection('codingLabArcadeRecords')
      .where('gameId', '==', gameId)
      .limit(1000)
      .get();

    const list: ArcadeGameLeaderboardEntry[] = [];
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, any>;
      if (raw.accountType !== 'student') continue;
      if (period === 'weekly' && raw.weekKey !== weekKey) continue;
      const effectiveScore =
        period === 'weekly'
          ? Math.max(0, Number(raw.weeklyBestScore || 0))
          : Math.max(0, Number(raw.bestScore || 0));
      if (effectiveScore <= 0) continue;
      const userId = String(raw.userId || '');
      if (!userId) continue;
      list.push({
        userId,
        gameId,
        displayName: sanitizePublicLeaderboardName(raw.displayName, userId),
        avatarId: VALID_HEROES.has(raw.avatarId) ? (raw.avatarId as HeroStyleId) : 'explorer_bot',
        bestScore: effectiveScore,
        bestDistance: Math.max(0, Number(raw.bestDistance || 0)),
        weeklyBestScore: Math.max(0, Number(raw.weeklyBestScore || 0)),
        weekKey: typeof raw.weekKey === 'string' ? raw.weekKey : undefined,
        gamesPlayed: Math.max(1, Number(raw.gamesPlayed || 1)),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      });
    }

    list.sort((a, b) =>
      b.bestScore !== a.bestScore ? b.bestScore - a.bestScore : a.userId.localeCompare(b.userId)
    );
    const ranked = list.map((entry, idx) => ({ ...entry, rank: idx + 1 }));

    let startIdx = 0;
    if (cursorUid) {
      const idx = ranked.findIndex((e) => e.userId === cursorUid);
      if (idx >= 0) startIdx = idx + 1;
    }

    const page = ranked.slice(startIdx, startIdx + pageSize);
    const myEntry = ranked.find((e) => e.userId === uid) || null;

    return json(200, {
      ok: true,
      gameId,
      period,
      weekKey,
      entries: page,
      hasMore: startIdx + pageSize < ranked.length,
      nextCursorUid: page.length > 0 ? page[page.length - 1].userId : null,
      myEntry,
      totalRankedPlayers: ranked.length,
    });
  }

  // =========================================================================
  // 14. STUDENT ARCADE STATE (PERSONAL BESTS + UNLOCKED BONUS STAGES)
  // =========================================================================
  if (action === 'get_arcade_state') {
    const [recordsSnap, progSnap] = await Promise.all([
      adminDb
        .collection('codingLabArcadeRecords')
        .where('userId', '==', uid)
        .limit(400)
        .get()
        .catch(() => null),
      adminDb.collection('codingLabProgress').doc(uid).get().catch(() => null),
    ]);

    const personalBests: Record<
      string,
      { bestScore: number; bestDistance: number; gamesPlayed: number; lastPlayedAt?: string }
    > = {};

    if (recordsSnap) {
      for (const d of recordsSnap.docs) {
        const raw = d.data() as Record<string, any>;
        if (!isValidArcadeGameId(raw.gameId)) continue;
        personalBests[raw.gameId] = {
          bestScore: Math.max(0, Number(raw.bestScore || 0)),
          bestDistance: Math.max(0, Number(raw.bestDistance || 0)),
          gamesPlayed: Math.max(0, Number(raw.gamesPlayed || 0)),
          lastPlayedAt: typeof raw.lastPlayedAt === 'string' ? raw.lastPlayedAt : undefined,
        };
      }
    }

    const completedIds = Array.isArray(progSnap?.data()?.completedLevelIds)
      ? (progSnap!.data()!.completedLevelIds as string[])
      : [];
    const unlockedBonusStageIds = computeUnlockedArcadeBonusStages(
      completedIds,
      ALL_BUILTIN_CODING_LAB_LEVELS
    ).map((s) => s.bonusStageId);

    return json(200, {
      ok: true,
      personalBests,
      unlockedBonusStageIds,
    });
  }

  return json(400, { ok: false, error: 'Unknown Coding Lab game action.' });
};
