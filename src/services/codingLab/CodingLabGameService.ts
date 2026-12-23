import {
  addDoc,
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../../lib/firebase';
import {
  ACTIVE_CURRICULUM_RELEASE_ID,
  ACTIVE_CURRICULUM_VERSION,
  ALL_BUILTIN_CODING_LAB_LEVELS,
  applyReleaseNotificationAction,
  calculateEarnedXpForRun,
  CODING_LAB_WORLDS,
  computeProgressionState,
  getBuiltinLevelById,
  getBuiltinLevelsForChapter,
  getBuiltinLevelsForWorld,
  getCurriculumCapacitySummary,
  getPublishedChaptersForWorld,
  migrateStudentProgressToActiveCurriculum,
  migrateStudentProgressToRelease3,
  recordUpdatedLevelReplayInProgress,
  resolveChallengeByIdAndVersion,
} from '../../../api/_lib/coding-lab-game/curriculum';
import {
  buildDefaultRubricForLevel,
  executeCodingLabProgram,
} from '../../../api/_lib/coding-lab-game/interpreter';
import { fetchAcademicStudentsFallback } from '../../lib/academicFallback';
import {
  createUnifiedAssignmentOrActivity,
  resolveParentLinkedChildren,
} from '../../lib/academicSyncEngine';
import {
  buildStudentCodingLabReport,
  chunkIdsForFirestoreInQuery,
  classifyTutorLearnerCategory,
  type TutorStudentCategory,
  type TutorStudentCodingLabReport,
} from '../../lib/tutorCodingLabAnalytics';
import {
  buildAdminCodingLabReportRecord,
  classifyAdminCodingLabSegment,
  extractDateKeyFromIso,
  extractMonthKeyFromIso,
  normalizeTimestampToIso,
  type AdminCodingLabGameRunMetric,
  type AdminCodingLabLearnerProfile,
  type AdminCodingLabReportRecord,
} from '../../lib/adminCodingLabAnalytics';
import type {
  CodingLabGameEvidence,
  CodingLabLearningPath,
  CodingLabLevelDefinition,
  CompiledProgramAst,
  CurriculumCapacitySummary,
  CurriculumPublicationStatus,
  CurriculumQualityReport,
  ExecutionResult,
  GameAutoGradeResult,
  GameRubricCriterion,
  HeroStyleId,
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from '../../../api/_lib/coding-lab-game/types';

interface LocalCodingLabBackup {
  progress?: Partial<StudentCodingLabProgressSummary>;
  completedMap?: Record<string, StudentLevelCompletionRecord>;
  updatedAt?: string;
}

function getLocalCodingLabStorageKey(uid: string): string {
  return `jdi_coding_lab_progress_${uid}`;
}

function readLocalCodingLabBackup(uid: string): LocalCodingLabBackup | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(getLocalCodingLabStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as LocalCodingLabBackup) : null;
  } catch {
    return null;
  }
}

function writeLocalCodingLabBackup(uid: string, backup: LocalCodingLabBackup): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(
      getLocalCodingLabStorageKey(uid),
      JSON.stringify({
        ...backup,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to communicate with Coding Lab services.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...getDatabaseHeaders(),
  };
}

function assertOnline() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are currently offline. Reconnect to the internet to verify progress or submit work.'
    );
  }
}

export class CodingLabServerDeniedError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string = 'CAPABILITY_RESTRICTED') {
    super(message);
    this.name = 'CodingLabServerDeniedError';
    this.status = status;
    this.code = code;
  }
}

async function callCodingLabGameFunction<T = Record<string, any>>(
  action: string,
  payload: Record<string, unknown>
): Promise<T> {
  assertOnline();
  const headers = await getAuthHeaders();
  const res = await fetch('/.netlify/functions/coding-lab-game', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...payload }),
  });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(
      `Coding Lab verification service returned an unexpected response (${res.status}).`
    );
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403 || res.status === 423) {
    throw new CodingLabServerDeniedError(
      String(data?.error || data?.message || 'Coding Lab access is restricted for your account.'),
      res.status,
      String(data?.code || 'CAPABILITY_RESTRICTED')
    );
  }
  if (data && data.fallback === true) {
    return data as T;
  }
  if (!res.ok || !data || data.ok !== true) {
    throw new Error(
      String(data?.error || data?.message || `Coding Lab request failed (${res.status}).`)
    );
  }
  return data as T;
}

export interface CodingLabStudentHubData {
  levels: CodingLabLevelDefinition[];
  customChallenges: CodingLabLevelDefinition[];
  learningPaths: CodingLabLearningPath[];
  progress: StudentCodingLabProgressSummary;
  completedMap: Record<string, StudentLevelCompletionRecord>;
  assignedTasks: Array<{
    id: string;
    source: 'assignment' | 'exam';
    title: string;
    subject: string;
    dueDate?: string;
    status: string;
    challengeId?: string;
    challengeSnapshot?: CodingLabLevelDefinition | null;
    learningPathId?: string | null;
    rubricCriteria?: GameRubricCriterion[];
    examId?: string;
  }>;
}

export async function fetchStudentCodingLabHubData(params: {
  uid: string;
  schoolId?: string;
  studentClass?: string;
  studentDocId?: string;
}): Promise<CodingLabStudentHubData> {
  const { uid, schoolId, studentClass, studentDocId } = params;

  const isGuest = !uid || uid === 'guest_trial';
  const [progressSnap, completedSnap, importedLevelsSnap, customChallengesSnap, pathsSnap] =
    await Promise.all([
      isGuest ? Promise.resolve(null) : getDoc(doc(db, 'codingLabProgress', uid)).catch(() => null),
      isGuest
        ? Promise.resolve(null)
        : getDocs(
            query(collection(db, 'codingLabProgress', uid, 'completedLevels'), limit(250))
          ).catch(() => null),
      getDocs(
        query(collection(db, 'codingLabLevels'), where('published', '==', true), limit(150))
      ).catch(() => null),
      getDocs(
        query(collection(db, 'codingLabChallenges'), where('published', '==', true), limit(100))
      ).catch(() => null),
      isGuest
        ? Promise.resolve(null)
        : getDocs(
            query(collection(db, 'codingLabLearningPaths'), where('published', '==', true), limit(60))
          ).catch(() => null),
    ]);

  // Merge built-in v2 published levels with any admin-imported or status-overridden Firestore levels
  const levelById = new Map<string, CodingLabLevelDefinition>();
  for (const lvl of ALL_BUILTIN_CODING_LAB_LEVELS) {
    levelById.set(lvl.id, lvl);
  }
  if (importedLevelsSnap) {
    for (const d of importedLevelsSnap.docs) {
      const data = d.data() as Partial<CodingLabLevelDefinition>;
      const existing = levelById.get(d.id);
      if (data.published === false || data.publicationStatus === 'archived') {
        levelById.delete(d.id);
        continue;
      }
      if (data?.id && Array.isArray(data.tiles) && data.tiles.length > 0) {
        levelById.set(d.id, { ...(data as CodingLabLevelDefinition), id: d.id });
      } else if (existing) {
        levelById.set(d.id, {
          ...existing,
          published: data.published ?? existing.published,
          publicationStatus: data.publicationStatus ?? existing.publicationStatus,
          version: data.version ?? existing.version,
        });
      }
    }
  }
  const levels = Array.from(levelById.values())
    .filter((l) => l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => a.globalLevelNumber - b.globalLevelNumber);

  const customChallenges: CodingLabLevelDefinition[] = [];
  if (customChallengesSnap) {
    for (const d of customChallengesSnap.docs) {
      const data = d.data() as CodingLabLevelDefinition;
      if (!Array.isArray(data.tiles)) continue;
      // Show school-scoped challenges to matching school + global challenges to all
      if (data.schoolId && schoolId && data.schoolId !== schoolId) continue;
      customChallenges.push({ ...data, id: d.id, isCustom: true });
    }
  }

  const learningPaths: CodingLabLearningPath[] = [];
  if (pathsSnap) {
    for (const d of pathsSnap.docs) {
      const data = d.data() as CodingLabLearningPath;
      const matchesStudent =
        Array.isArray(data.studentIds) &&
        (data.studentIds.includes(uid) ||
          (studentDocId ? data.studentIds.includes(studentDocId) : false));
      const matchesSchool = !data.schoolId || (schoolId && data.schoolId === schoolId);
      const matchesClass =
        !data.targetClass ||
        (studentClass &&
          data.targetClass.trim().toLowerCase() === studentClass.trim().toLowerCase());
      if (matchesStudent || (matchesSchool && matchesClass)) {
        learningPaths.push({ ...data, id: d.id });
      }
    }
  }

  const localBackup = readLocalCodingLabBackup(uid);
  const completedMap: Record<string, StudentLevelCompletionRecord> = {};
  if (localBackup?.completedMap && typeof localBackup.completedMap === 'object') {
    for (const [lvlId, rec] of Object.entries(localBackup.completedMap)) {
      if (rec?.completed) {
        completedMap[lvlId] = { ...rec, levelId: lvlId };
      }
    }
  }

  const firestoreCompletedIds = new Set<string>();
  if (completedSnap) {
    for (const d of completedSnap.docs) {
      const rec = d.data() as StudentLevelCompletionRecord;
      if (rec?.completed) {
        firestoreCompletedIds.add(d.id);
        const existingLocal = completedMap[d.id];
        completedMap[d.id] = {
          ...existingLocal,
          ...rec,
          levelId: d.id,
          bestStars: Math.max(Number(existingLocal?.bestStars || 0), Number(rec.bestStars || 0)),
          attempts: Math.max(Number(existingLocal?.attempts || 0), Number(rec.attempts || 1)),
        };
      }
    }
  }

  const savedProgress = progressSnap?.exists()
    ? (progressSnap.data() as Partial<StudentCodingLabProgressSummary>)
    : null;

  const rawCompletedIds = Array.from(
    new Set([
      ...Object.keys(completedMap),
      ...(Array.isArray(savedProgress?.completedLevelIds) ? savedProgress!.completedLevelIds : []),
      ...(Array.isArray(localBackup?.progress?.completedLevelIds)
        ? localBackup!.progress!.completedLevelIds!
        : []),
    ])
  );

  const rawLegacyCompletedIds = Array.from(
    new Set([
      ...(Array.isArray(savedProgress?.legacyCompletedLevelIds)
        ? savedProgress!.legacyCompletedLevelIds!
        : []),
      ...(Array.isArray(localBackup?.progress?.legacyCompletedLevelIds)
        ? localBackup!.progress!.legacyCompletedLevelIds!
        : []),
    ])
  );

  const rawResolvedXp = Math.max(
    Number(savedProgress?.totalXp || 0),
    Number(localBackup?.progress?.totalXp || 0)
  );

  // Safely migrate any legacy v1 cloned IDs without deleting historical records or granting false v2 mastery
  const migration = migrateStudentProgressToActiveCurriculum({
    studentUid: uid,
    curriculumVersion: savedProgress?.curriculumVersion || localBackup?.progress?.curriculumVersion,
    totalXp: rawResolvedXp,
    completedCount: rawCompletedIds.length,
    completedLevelIds: rawCompletedIds,
    legacyCompletedLevelIds: rawLegacyCompletedIds,
    legacyMigrationReport:
      savedProgress?.legacyMigrationReport ?? localBackup?.progress?.legacyMigrationReport ?? null,
    masteredConcepts: Array.isArray(savedProgress?.masteredConcepts)
      ? savedProgress!.masteredConcepts
      : [],
    unlockedWorlds: Array.isArray(savedProgress?.unlockedWorlds)
      ? savedProgress!.unlockedWorlds
      : [1],
    currentWorldNumber: Number(savedProgress?.currentWorldNumber || 1),
    selectedHero:
      (savedProgress?.selectedHero as HeroStyleId) ||
      (localBackup?.progress?.selectedHero as HeroStyleId) ||
      'explorer_bot',
    activeLearningPathIds: Array.isArray(savedProgress?.activeLearningPathIds)
      ? savedProgress!.activeLearningPathIds
      : [],
    updatedAt: savedProgress?.updatedAt || localBackup?.updatedAt,
  });

  const completedIds = migration.progress.completedLevelIds;

  // Ensure every active completedId has an entry in completedMap
  for (const cId of completedIds) {
    if (!completedMap[cId]) {
      const lvl = levelById.get(cId);
      completedMap[cId] = {
        levelId: cId,
        curriculumVersion: ACTIVE_CURRICULUM_VERSION,
        worldNumber: lvl?.worldNumber || 1,
        chapterNumber: lvl?.chapterNumber || 1,
        levelNumber: lvl?.levelNumber || 1,
        completed: true,
        mastered: true,
        bestStars: 3,
        bestBlocks: lvl?.maxBlocks || 5,
        bestSteps: lvl?.maxSteps || 5,
        attempts: 1,
      };
    }
  }

  const assignedChallengeIds = learningPaths.flatMap((p) => p.challengeIds || []);
  const progression = computeProgressionState(completedIds, {
    completionRecords: completedMap,
    assignedChallengeIds,
  });

  const derivedActiveXp = completedIds.reduce((sum, id) => {
    const lvl = levelById.get(id);
    return sum + Number(lvl?.xpReward || 60);
  }, 0);

  const resolvedTotalXp = Math.max(migration.progress.totalXp, derivedActiveXp);

  const baseProgress: StudentCodingLabProgressSummary = {
    studentUid: uid,
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    curriculumReleaseVersion:
      savedProgress?.curriculumReleaseVersion || localBackup?.progress?.curriculumReleaseVersion,
    lastSeenReleaseVersion:
      savedProgress?.lastSeenReleaseVersion || localBackup?.progress?.lastSeenReleaseVersion,
    dismissedReleaseVersions: Array.from(
      new Set([
        ...(Array.isArray(savedProgress?.dismissedReleaseVersions)
          ? savedProgress!.dismissedReleaseVersions
          : []),
        ...(Array.isArray(localBackup?.progress?.dismissedReleaseVersions)
          ? localBackup!.progress!.dismissedReleaseVersions!
          : []),
      ])
    ),
    exploredReleaseVersions: Array.from(
      new Set([
        ...(Array.isArray(savedProgress?.exploredReleaseVersions)
          ? savedProgress!.exploredReleaseVersions
          : []),
        ...(Array.isArray(localBackup?.progress?.exploredReleaseVersions)
          ? localBackup!.progress!.exploredReleaseVersions!
          : []),
      ])
    ),
    updatedLevelReplays: {
      ...(localBackup?.progress?.updatedLevelReplays || {}),
      ...(savedProgress?.updatedLevelReplays || {}),
    },
    portfolioProjects: Array.isArray(savedProgress?.portfolioProjects)
      ? savedProgress!.portfolioProjects
      : Array.isArray(localBackup?.progress?.portfolioProjects)
        ? localBackup!.progress!.portfolioProjects!
        : [],
    totalXp: resolvedTotalXp,
    completedCount: completedIds.length,
    masteredCount: progression.masteredCount,
    completedLevelIds: completedIds,
    legacyCompletedLevelIds: migration.progress.legacyCompletedLevelIds || [],
    legacyMigrationReport: migration.progress.legacyMigrationReport ?? null,
    masteredConcepts: progression.masteredConcepts,
    conceptProgress: progression.conceptProgress,
    completedChapterIds: progression.completedChapterIds,
    highestDifficultyReached: progression.highestDifficultyReached,
    highestComplexityScore: progression.highestComplexityScore,
    unlockedWorlds: progression.unlockedWorlds,
    currentWorldNumber:
      progression.unlockedWorlds[progression.unlockedWorlds.length - 1] ||
      Number(savedProgress?.currentWorldNumber) ||
      1,
    selectedHero: migration.progress.selectedHero,
    activeLearningPathIds: migration.progress.activeLearningPathIds,
    updatedAt: savedProgress?.updatedAt || localBackup?.updatedAt,
  };

  // Non-destructive, idempotent Coding Lab 3.0 release normalization
  const release3Result = migrateStudentProgressToRelease3(baseProgress);
  const progress = release3Result.progress;

  // Persist merged/migrated state to local backup and backfill Firestore when needed
  writeLocalCodingLabBackup(uid, { progress, completedMap });
  const firestoreIdsCount = Array.isArray(savedProgress?.completedLevelIds)
    ? savedProgress!.completedLevelIds.length
    : 0;
  if (!isGuest && (completedIds.length > firestoreIdsCount || migration.migrated)) {
    void setDoc(
      doc(db, 'codingLabProgress', uid),
      {
        ...progress,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    ).catch(() => null);
    for (const cId of completedIds) {
      if (!firestoreCompletedIds.has(cId) && completedMap[cId]) {
        void setDoc(
          doc(db, 'codingLabProgress', uid, 'completedLevels', cId),
          completedMap[cId],
          { merge: true }
        ).catch(() => null);
      }
    }
  }

  // Load Coding Lab assigned tasks from `assignments` (by both auth uid and studentDocId)
  const assignedTasks: CodingLabStudentHubData['assignedTasks'] = [];
  const seenAssignmentIds = new Set<string>();
  const assignmentSnaps = isGuest
    ? []
    : await Promise.all([
        getDocs(query(collection(db, 'assignments'), where('studentId', '==', uid), limit(40))).catch(
          () => null
        ),
        studentDocId && studentDocId !== uid
          ? getDocs(
              query(collection(db, 'assignments'), where('studentId', '==', studentDocId), limit(40))
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

  for (const snap of assignmentSnaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      if (seenAssignmentIds.has(d.id)) continue;
      seenAssignmentIds.add(d.id);
      const a = d.data() as Record<string, any>;
      if (a.codingLabTask?.engineVersion === 'game-v2') {
        assignedTasks.push({
          id: d.id,
          source: 'assignment',
          title: String(a.title || a.codingLabTask.challengeTitle || 'Coding Lab Assignment'),
          subject: String(a.subject || 'Coding Lab'),
          dueDate: a.dueDate ? String(a.dueDate) : undefined,
          status: String(a.status || 'pending'),
          challengeId: a.codingLabTask.challengeId,
          challengeSnapshot: a.codingLabTask.challengeSnapshot || null,
          learningPathId: a.codingLabTask.learningPathId || null,
          rubricCriteria: a.codingLabTask.rubricCriteria,
        });
      }
    }
  }

  return {
    levels,
    customChallenges,
    learningPaths,
    progress,
    completedMap,
    assignedTasks,
  };
}

async function persistVerifiedRunClientSide(params: {
  uid: string;
  level: CodingLabLevelDefinition;
  execution: ExecutionResult;
  heroStyle: HeroStyleId;
  durationMs?: number;
  durationSeconds?: number;
  retriesBeforePass?: number;
  sessionAttempts?: number;
}): Promise<{
  runId: string;
  xpAwarded: number;
  progress: StudentCodingLabProgressSummary;
}> {
  const { uid, level, execution, heroStyle } = params;
  const nowIso = new Date().toISOString();
  const runId = `clgrun_${uid.slice(0, 8)}_${Date.now()}`;

  const isGuest = !uid || uid === 'guest_trial';
  const localBackup = readLocalCodingLabBackup(uid);
  const progressRef = doc(db, 'codingLabProgress', uid);
  const levelCompRef = doc(db, 'codingLabProgress', uid, 'completedLevels', level.id);

  const [progressSnap, levelCompSnap] = isGuest
    ? [null, null]
    : await Promise.all([
        getDoc(progressRef).catch(() => null),
        getDoc(levelCompRef).catch(() => null),
      ]);

  const prevProgress = (progressSnap?.exists() ? progressSnap.data() : null) as
    | Partial<StudentCodingLabProgressSummary>
    | null;
  const prevComp =
    (levelCompSnap?.exists()
      ? (levelCompSnap.data() as StudentLevelCompletionRecord)
      : null) || localBackup?.completedMap?.[level.id];

  const rawPrevIds = Array.from(
    new Set([
      ...(Array.isArray(prevProgress?.completedLevelIds) ? prevProgress!.completedLevelIds : []),
      ...(Array.isArray(localBackup?.progress?.completedLevelIds)
        ? localBackup!.progress!.completedLevelIds!
        : []),
      ...Object.keys(localBackup?.completedMap || {}),
    ])
  );

  const baseTotalXp = Math.max(
    Number(prevProgress?.totalXp || 0),
    Number(localBackup?.progress?.totalXp || 0)
  );

  const migratedPrev = migrateStudentProgressToActiveCurriculum({
    studentUid: uid,
    curriculumVersion: prevProgress?.curriculumVersion || localBackup?.progress?.curriculumVersion,
    totalXp: baseTotalXp,
    completedCount: rawPrevIds.length,
    completedLevelIds: rawPrevIds,
    legacyCompletedLevelIds: Array.isArray(prevProgress?.legacyCompletedLevelIds)
      ? prevProgress!.legacyCompletedLevelIds
      : localBackup?.progress?.legacyCompletedLevelIds || [],
    legacyMigrationReport:
      prevProgress?.legacyMigrationReport ?? localBackup?.progress?.legacyMigrationReport ?? null,
    masteredConcepts: [],
    unlockedWorlds: [1],
    currentWorldNumber: 1,
    selectedHero: heroStyle || (prevProgress?.selectedHero as HeroStyleId) || 'explorer_bot',
    activeLearningPathIds: Array.isArray(prevProgress?.activeLearningPathIds)
      ? prevProgress!.activeLearningPathIds
      : [],
  }).progress;

  const activeSet = new Set<string>(migratedPrev.completedLevelIds);
  const alreadyCompleted = Boolean(prevComp?.completed || activeSet.has(level.id));
  if (execution.passed) {
    activeSet.add(level.id);
  }

  const completedLevelIds = Array.from(activeSet);
  const updatedCompMap: Record<string, StudentLevelCompletionRecord> = {
    ...(localBackup?.completedMap || {}),
  };

  // Zero duplicate first-completion XP on replays (matches server policy)
  const xpAwarded = calculateEarnedXpForRun(level, alreadyCompleted, execution);
  const totalXp = baseTotalXp + xpAwarded;

  const rawDurationSec = Number(params.durationSeconds || 0);
  const rawDurationMs = Number(params.durationMs || 0);
  const parsedDurationSeconds =
    Number.isFinite(rawDurationSec) && rawDurationSec > 0
      ? Math.max(1, Math.min(7200, Math.round(rawDurationSec)))
      : Number.isFinite(rawDurationMs) && rawDurationMs > 0
        ? Math.max(1, Math.min(7200, Math.round(rawDurationMs / 1000)))
        : null;
  const retriesBeforePass =
    Number.isFinite(Number(params.retriesBeforePass)) && Number(params.retriesBeforePass) >= 0
      ? Math.min(200, Math.floor(Number(params.retriesBeforePass)))
      : 0;
  const sessionAttempts =
    Number.isFinite(Number(params.sessionAttempts)) && Number(params.sessionAttempts) >= 1
      ? Math.min(201, Math.max(retriesBeforePass + 1, Math.floor(Number(params.sessionAttempts))))
      : retriesBeforePass + 1;
  const addedRetries = alreadyCompleted ? sessionAttempts : retriesBeforePass;

  if (execution.passed) {
    const bestStars = Math.max(Number(prevComp?.bestStars || 0), Number(execution.stars || 1));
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

    const newRecord: StudentLevelCompletionRecord = {
      levelId: level.id,
      levelTitle: level.title,
      curriculumVersion: level.curriculumVersion || ACTIVE_CURRICULUM_VERSION,
      worldNumber: level.worldNumber || 1,
      chapterNumber: level.chapterNumber || 1,
      levelNumber: level.levelNumber || 1,
      completed: true,
      mastered: bestStars >= 2,
      bestStars,
      bestBlocks:
        prevComp?.bestBlocks && prevComp.bestBlocks > 0
          ? Math.min(prevComp.bestBlocks, execution.totalBlocks)
          : execution.totalBlocks,
      bestSteps:
        prevComp?.bestSteps && prevComp.bestSteps > 0
          ? Math.min(prevComp.bestSteps, execution.stepsExecuted)
          : execution.stepsExecuted,
      attempts: nextAttempts,
      retries: nextRetries,
      ...(parsedDurationSeconds !== null
        ? { lastDurationSeconds: parsedDurationSeconds }
        : prevComp?.lastDurationSeconds
          ? { lastDurationSeconds: prevComp.lastDurationSeconds }
          : {}),
      ...(nextBestDur !== undefined ? { bestDurationSeconds: nextBestDur } : {}),
      ...(nextDurSum > 0 ? { totalDurationSeconds: nextDurSum } : {}),
      ...(nextTimedCount > 0 ? { timedCompletionCount: nextTimedCount } : {}),
      ...(nextAvgDur !== undefined ? { avgDurationSeconds: nextAvgDur } : {}),
      firstCompletionXpAwarded:
        prevComp?.firstCompletionXpAwarded ?? (alreadyCompleted ? 0 : xpAwarded),
      firstCompletedAt:
        typeof prevComp?.firstCompletedAt === 'string' && prevComp.firstCompletedAt
          ? prevComp.firstCompletedAt
          : typeof prevComp?.lastCompletedAt === 'string' && prevComp.lastCompletedAt
            ? prevComp.lastCompletedAt
            : nowIso,
      lastCompletedAt: nowIso,
      lastRunId: runId,
    };
    updatedCompMap[level.id] = newRecord;
  }

  const progression = computeProgressionState(completedLevelIds, {
    completionRecords: updatedCompMap,
  });

  const nextTotalAttempts = Number(prevProgress?.totalAttempts || 0) + sessionAttempts;
  const nextTotalRetries = Number(prevProgress?.totalRetries || 0) + addedRetries;
  const nextTotalDurationSec =
    Number(prevProgress?.totalDurationSeconds || 0) +
    (execution.passed && parsedDurationSeconds ? parsedDurationSeconds : 0);
  const avgCompletionSeconds =
    completedLevelIds.length > 0 && nextTotalDurationSec > 0
      ? Math.round(nextTotalDurationSec / completedLevelIds.length)
      : Number(prevProgress?.avgCompletionSeconds || 0) || undefined;

  let updatedProgress: StudentCodingLabProgressSummary = {
    studentUid: uid,
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    curriculumReleaseVersion:
      prevProgress?.curriculumReleaseVersion ||
      localBackup?.progress?.curriculumReleaseVersion ||
      ACTIVE_CURRICULUM_RELEASE_ID,
    lastSeenReleaseVersion:
      prevProgress?.lastSeenReleaseVersion || localBackup?.progress?.lastSeenReleaseVersion,
    dismissedReleaseVersions: Array.from(
      new Set([
        ...(prevProgress?.dismissedReleaseVersions || []),
        ...(localBackup?.progress?.dismissedReleaseVersions || []),
      ])
    ),
    exploredReleaseVersions: Array.from(
      new Set([
        ...(prevProgress?.exploredReleaseVersions || []),
        ...(localBackup?.progress?.exploredReleaseVersions || []),
      ])
    ),
    updatedLevelReplays: {
      ...(localBackup?.progress?.updatedLevelReplays || {}),
      ...(prevProgress?.updatedLevelReplays || {}),
    },
    portfolioProjects:
      prevProgress?.portfolioProjects || localBackup?.progress?.portfolioProjects || [],
    totalXp,
    completedCount: completedLevelIds.length,
    masteredCount: progression.masteredCount,
    completedLevelIds,
    legacyCompletedLevelIds: migratedPrev.legacyCompletedLevelIds || [],
    legacyMigrationReport: migratedPrev.legacyMigrationReport ?? null,
    masteredConcepts: progression.masteredConcepts,
    conceptProgress: progression.conceptProgress,
    completedChapterIds: progression.completedChapterIds,
    highestDifficultyReached: progression.highestDifficultyReached,
    highestComplexityScore: progression.highestComplexityScore,
    unlockedWorlds: progression.unlockedWorlds,
    currentWorldNumber:
      progression.unlockedWorlds[progression.unlockedWorlds.length - 1] || 1,
    selectedHero: heroStyle || (prevProgress?.selectedHero as HeroStyleId) || 'explorer_bot',
    activeLearningPathIds: migratedPrev.activeLearningPathIds,
    totalAttempts: nextTotalAttempts,
    totalRetries: nextTotalRetries,
    ...(nextTotalDurationSec > 0 ? { totalDurationSeconds: nextTotalDurationSec } : {}),
    ...(avgCompletionSeconds !== undefined ? { avgCompletionSeconds } : {}),
    ...(execution.passed
      ? {
          lastCompletedAt: nowIso,
          lastCompletedLevelId: level.id,
          lastCompletedLevelTitle: level.title,
        }
      : {
          ...(prevProgress?.lastCompletedAt ? { lastCompletedAt: prevProgress.lastCompletedAt } : {}),
          ...(prevProgress?.lastCompletedLevelId
            ? { lastCompletedLevelId: prevProgress.lastCompletedLevelId }
            : {}),
          ...(prevProgress?.lastCompletedLevelTitle
            ? { lastCompletedLevelTitle: prevProgress.lastCompletedLevelTitle }
            : {}),
        }),
    updatedAt: nowIso,
  };

  if (execution.passed && alreadyCompleted && level.updatedInRelease) {
    updatedProgress = recordUpdatedLevelReplayInProgress(
      updatedProgress,
      level.id,
      execution.stars,
      level.updatedInRelease
    );
  }

  // Save immediately to localStorage so progress is never lost on refresh or sign-out
  writeLocalCodingLabBackup(uid, {
    progress: updatedProgress,
    completedMap: updatedCompMap,
    updatedAt: nowIso,
  });

  // Save directly to Firestore (permitted by firestore.rules for owner, staff, and admin)
  if (!isGuest) {
    await Promise.all([
      setDoc(progressRef, updatedProgress, { merge: true }).catch(() => null),
      execution.passed && updatedCompMap[level.id]
        ? setDoc(levelCompRef, updatedCompMap[level.id], { merge: true }).catch(() => null)
        : Promise.resolve(null),
    ]);
  }

  return {
    runId,
    xpAwarded,
    progress: updatedProgress,
  };
}

export async function verifyAndRecordGameRun(params: {
  levelId: string;
  challengeId?: string;
  challengeSnapshot?: CodingLabLevelDefinition;
  workspaceJson: Record<string, unknown>;
  compiledAst: CompiledProgramAst;
  sourceCode?: string;
  adminPreviewMode?: boolean;
  heroStyle: HeroStyleId;
  durationMs?: number;
  durationSeconds?: number;
  retriesBeforePass?: number;
  sessionAttempts?: number;
  arcadeInputs?: Array<{ tick: number; key: 'up' | 'down' | 'left' | 'right' }>;
  customArcadeConfig?: Record<string, unknown>;
}): Promise<{
  runId: string;
  integrityHash: string;
  execution: ExecutionResult;
  xpAwarded: number;
  progress: StudentCodingLabProgressSummary | null;
  adminPreview?: boolean;
}> {
  const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || 'guest_trial';
  const levelDef =
    params.challengeSnapshot ||
    getBuiltinLevelById(params.levelId) ||
    ALL_BUILTIN_CODING_LAB_LEVELS[0];

  const deterministicExecution = executeCodingLabProgram(levelDef, params.compiledAst, {
    arcadeInputs: params.arcadeInputs,
    customArcadeConfig: params.customArcadeConfig as any,
  });

  // Admin Preview / Test Mode: NEVER awards XP, NEVER mutates localStorage, Firestore, or leaderboards.
  if (params.adminPreviewMode) {
    try {
      const resp = await callCodingLabGameFunction<{
        runId?: string;
        integrityHash?: string;
        execution?: ExecutionResult;
        xpAwarded?: number;
        adminPreview?: boolean;
      }>('verify_and_record_run', {
        ...params,
        adminPreviewMode: true,
      });
      if (resp && resp.execution) {
        return {
          runId: String(resp.runId || `admin_preview_${Date.now()}`),
          integrityHash: String(resp.integrityHash || 'admin-preview-unrecorded'),
          execution: resp.execution,
          xpAwarded: 0,
          progress: null,
          adminPreview: true,
        };
      }
    } catch (err) {
      if (err instanceof CodingLabServerDeniedError) {
        throw err;
      }
      // Fall back to deterministic local preview simulation without persisting any records
    }
    return {
      runId: `admin_preview_${Date.now()}`,
      integrityHash: 'admin-preview-local',
      execution: deterministicExecution,
      xpAwarded: 0,
      progress: null,
      adminPreview: true,
    };
  }

  if (uid === 'guest_trial') {
    const clientSaved = await persistVerifiedRunClientSide({
      uid,
      level: levelDef,
      execution: deterministicExecution,
      heroStyle: params.heroStyle,
      durationMs: params.durationMs,
      durationSeconds: params.durationSeconds,
      retriesBeforePass: params.retriesBeforePass,
      sessionAttempts: params.sessionAttempts,
    });
    return {
      runId: clientSaved.runId,
      integrityHash: `guest_${clientSaved.runId}`,
      execution: deterministicExecution,
      xpAwarded: clientSaved.xpAwarded,
      progress: clientSaved.progress,
    };
  }

  let serverFailedWithDenial = false;
  try {
    const resp = await callCodingLabGameFunction<{
      runId?: string;
      integrityHash?: string;
      execution?: ExecutionResult;
      xpAwarded?: number;
      progress?: StudentCodingLabProgressSummary;
      fallback?: boolean;
    }>('verify_and_record_run', params);
    if (resp && resp.execution && resp.progress) {
      const existingLocal = readLocalCodingLabBackup(uid);
      writeLocalCodingLabBackup(uid, {
        progress: resp.progress,
        completedMap: existingLocal?.completedMap || {},
      });
      return {
        runId: String(resp.runId || ''),
        integrityHash: String(resp.integrityHash || 'verified-server-ast'),
        execution: resp.execution,
        xpAwarded: Number(resp.xpAwarded ?? 0),
        progress: resp.progress,
      };
    }
  } catch (err) {
    if (err instanceof CodingLabServerDeniedError) {
      serverFailedWithDenial = true;
      throw err;
    }
    // Fallback to deterministic client + Firestore persistence when serverless function is offline or Vite preview
  }

  if (serverFailedWithDenial) {
    throw new Error('Coding Lab access is restricted for your account.');
  }

  const clientSaved = await persistVerifiedRunClientSide({
    uid,
    level: levelDef,
    execution: deterministicExecution,
    heroStyle: params.heroStyle,
    durationMs: params.durationMs,
    durationSeconds: params.durationSeconds,
    retriesBeforePass: params.retriesBeforePass,
    sessionAttempts: params.sessionAttempts,
  });

  if (clientSaved) {
    return {
      runId: clientSaved.runId,
      integrityHash: 'verified-firestore-direct',
      execution: deterministicExecution,
      xpAwarded: clientSaved.xpAwarded,
      progress: clientSaved.progress,
    };
  }

  throw new Error('Unable to record Coding Lab run: no authenticated user session found.');
}

export async function updateSelectedHeroPreference(heroStyle: HeroStyleId): Promise<void> {
  const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
  if (uid) {
    const localBackup = readLocalCodingLabBackup(uid) || {};
    writeLocalCodingLabBackup(uid, {
      ...localBackup,
      progress: {
        ...(localBackup.progress || {}),
        studentUid: uid,
        selectedHero: heroStyle,
      },
    });
    void setDoc(
      doc(db, 'codingLabProgress', uid),
      {
        studentUid: uid,
        selectedHero: heroStyle,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    ).catch(() => null);
  }
  try {
    await callCodingLabGameFunction('update_hero_preference', { heroStyle });
  } catch {
    // Non-blocking preference save
  }
}

export async function acknowledgeCurriculumRelease(
  progress: StudentCodingLabProgressSummary,
  releaseAction: 'explore_updates' | 'try_updated_level' | 'continue_learning' | 'maybe_later',
  releaseId: string = ACTIVE_CURRICULUM_RELEASE_ID
): Promise<StudentCodingLabProgressSummary> {
  const uid = progress.studentUid || auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
  const updated = applyReleaseNotificationAction(progress, releaseAction, releaseId);
  if (uid) {
    const localBackup = readLocalCodingLabBackup(uid) || {};
    writeLocalCodingLabBackup(uid, {
      ...localBackup,
      progress: updated,
    });
    if (uid !== 'guest_trial') {
      void setDoc(
        doc(db, 'codingLabProgress', uid),
        {
          studentUid: uid,
          curriculumReleaseVersion: updated.curriculumReleaseVersion,
          lastSeenReleaseVersion: updated.lastSeenReleaseVersion,
          dismissedReleaseVersions: updated.dismissedReleaseVersions || [],
          exploredReleaseVersions: updated.exploredReleaseVersions || [],
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      ).catch(() => null);
      void callCodingLabGameFunction('acknowledge_release', {
        releaseAction,
        releaseId,
      }).catch(() => null);
    }
  }
  return updated;
}

export async function submitAssignmentGameEvidence(params: {
  assignmentId: string;
  challengeId: string;
  workspaceJson: Record<string, unknown>;
  compiledAst: CompiledProgramAst;
  sourceCode?: string;
  heroStyle: HeroStyleId;
}): Promise<{
  evidence: CodingLabGameEvidence;
  execution: ExecutionResult;
  autoGrade: GameAutoGradeResult | null;
}> {
  return callCodingLabGameFunction('submit_assignment_game_evidence', params);
}

export async function submitGameAssessmentAttempt(params: {
  examId: string;
  attemptId: string;
  workspaceJson: Record<string, unknown>;
  compiledAst: CompiledProgramAst;
  heroStyle: HeroStyleId;
  elapsedSeconds?: number;
  submissionReason?: 'manual_submit' | 'timer_expired';
}): Promise<{
  submissionId: string;
  engineVersion: 'game-v2';
  gradingStatus: string;
  automaticScore: number | null;
  finalScore: number | null;
  maxScore: number;
  percentage: number | null;
  resultReleased: boolean;
  submittedAt: string;
  integrityHash: string;
  autoGrade: GameAutoGradeResult;
}> {
  assertOnline();
  const headers = await getAuthHeaders();
  const res = await fetch('/.netlify/functions/coding-lab-assessment', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'submit_coding_game_assessment',
      ...params,
    }),
  });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(
      `Assessment submission service returned an unexpected response (${res.status}).`
    );
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    throw new Error(
      String(data?.error || data?.message || `Assessment submission failed (${res.status}).`)
    );
  }
  return data.submission || data;
}

export async function saveStudioCustomChallenge(params: {
  challenge: Partial<CodingLabLevelDefinition>;
  publish?: boolean;
}): Promise<{ id: string; version: number; challenge: CodingLabLevelDefinition }> {
  return callCodingLabGameFunction('save_challenge', params);
}

export async function bulkImportCurriculumLevels(params: {
  levels: CodingLabLevelDefinition[];
}): Promise<{
  importedCount: number;
  accepted: Array<{ id: string; complexityScore: number; difficulty: string; canonicalFingerprint: string }>;
  rejected: Array<{ id: string; errors: string[] }>;
  flagged: Array<{ id: string; warnings: string[]; similarToId?: string; similarityScore?: number }>;
  duplicateIds?: string[];
  duplicateFingerprints?: string[];
}> {
  return callCodingLabGameFunction('bulk_import_levels', params);
}

export async function fetchAdminCurriculumQualityReport(options?: {
  worldNumber?: number;
  runFullSolvability?: boolean;
}): Promise<{
  capacity: CurriculumCapacitySummary;
  report: CurriculumQualityReport;
}> {
  return callCodingLabGameFunction('get_curriculum_quality_report', options || {});
}

export async function updateAdminCurriculumLevelStatus(params: {
  levelId: string;
  publicationStatus: CurriculumPublicationStatus;
}): Promise<{
  levelId: string;
  publicationStatus: CurriculumPublicationStatus;
  published: boolean;
  version: number;
}> {
  return callCodingLabGameFunction('update_curriculum_level_status', params);
}

export async function saveStudioLearningPath(params: {
  path: Partial<CodingLabLearningPath>;
}): Promise<{ id: string; path: CodingLabLearningPath }> {
  return callCodingLabGameFunction('save_learning_path', params);
}

export async function fetchStudioResources(params: {
  uid: string;
  schoolId?: string;
  isAdmin?: boolean;
  includeProgressList?: boolean;
}): Promise<{
  customChallenges: CodingLabLevelDefinition[];
  learningPaths: CodingLabLearningPath[];
  studentProgressList: Array<StudentCodingLabProgressSummary & { studentName?: string; className?: string }>;
}> {
  const [challengesSnap, pathsSnap, progressSnap] = await Promise.all([
    getDocs(query(collection(db, 'codingLabChallenges'), limit(120))).catch(() => null),
    getDocs(query(collection(db, 'codingLabLearningPaths'), limit(80))).catch(() => null),
    params.includeProgressList
      ? getDocs(query(collection(db, 'codingLabProgress'), limit(80))).catch(() => null)
      : Promise.resolve(null),
  ]);

  const customChallenges: CodingLabLevelDefinition[] = [];
  if (challengesSnap) {
    for (const d of challengesSnap.docs) {
      const item = d.data() as CodingLabLevelDefinition;
      if (
        !params.isAdmin &&
        item.createdByUid &&
        item.createdByUid !== params.uid &&
        item.schoolId &&
        params.schoolId &&
        item.schoolId !== params.schoolId
      ) {
        continue;
      }
      customChallenges.push({ ...item, id: d.id, isCustom: true });
    }
  }

  const learningPaths: CodingLabLearningPath[] = [];
  if (pathsSnap) {
    for (const d of pathsSnap.docs) {
      const item = d.data() as CodingLabLearningPath;
      if (
        !params.isAdmin &&
        item.createdByUid &&
        item.createdByUid !== params.uid &&
        item.schoolId &&
        params.schoolId &&
        item.schoolId !== params.schoolId
      ) {
        continue;
      }
      learningPaths.push({ ...item, id: d.id });
    }
  }

  const studentProgressList: Array<
    StudentCodingLabProgressSummary & { studentName?: string; className?: string }
  > = [];
  if (progressSnap) {
    for (const d of progressSnap.docs) {
      const p = d.data() as StudentCodingLabProgressSummary & {
        studentName?: string;
        className?: string;
      };
      studentProgressList.push({ ...p, studentUid: d.id });
    }
  }

  return { customChallenges, learningPaths, studentProgressList };
}

const PROGRAMMING_KEYWORDS_RE =
  /\b(coding|programming|software|computer\s+science|python|javascript|scratch|blockly|game\s+dev|web\s+dev|robotics|artificial\s+intelligence|fullstack|frontend|backend|app\s+dev)\b/i;

export function hasProgrammingKeywordsInText(raw: unknown): boolean {
  if (!raw) return false;
  if (Array.isArray(raw)) {
    return raw.some((item) => hasProgrammingKeywordsInText(item));
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return (
      hasProgrammingKeywordsInText(obj.title) ||
      hasProgrammingKeywordsInText(obj.name) ||
      hasProgrammingKeywordsInText(obj.subject) ||
      hasProgrammingKeywordsInText(obj.programName)
    );
  }
  return PROGRAMMING_KEYWORDS_RE.test(String(raw));
}

/**
 * Determines whether a teacher / staff user is authorized to use Coding Studio.
 * - Platform admins always have Coding Studio access.
 * - If an admin explicitly granted `codingStudioEnabled: true` on `users/{uid}` or `tutors/{uid}`, returns true.
 * - If an admin explicitly revoked `codingStudioEnabled: false` on `users/{uid}` or `tutors/{uid}`, returns false.
 * - If not explicitly set by admin, returns true ONLY if the teacher's subjects/specialization or assigned learners/schools have programming attached.
 */
export function resolveTeacherCodingStudioAccess(params: {
  role?: string | null;
  userDoc?: Record<string, any> | null;
  tutorDoc?: Record<string, any> | null;
  assignedLearners?: Array<Record<string, any>>;
}): boolean {
  const role = String(params.role || '').toLowerCase();
  if (role === 'admin' || role === 'super_admin') return true;
  if (role !== 'staff' && role !== 'tutor' && role !== 'instructor') return false;

  const u = params.userDoc || {};
  const t = params.tutorDoc || {};

  if (u.codingStudioEnabled === false || t.codingStudioEnabled === false) {
    return false;
  }
  if (u.codingStudioEnabled === true || t.codingStudioEnabled === true) {
    return true;
  }

  const tutorTeachesProgramming =
    hasProgrammingKeywordsInText(u.specialization) ||
    hasProgrammingKeywordsInText(t.specialization) ||
    hasProgrammingKeywordsInText(u.subject) ||
    hasProgrammingKeywordsInText(t.subject) ||
    hasProgrammingKeywordsInText(u.subjects) ||
    hasProgrammingKeywordsInText(t.subjects) ||
    hasProgrammingKeywordsInText(u.assignedPrograms) ||
    hasProgrammingKeywordsInText(t.assignedPrograms) ||
    hasProgrammingKeywordsInText(u.department) ||
    hasProgrammingKeywordsInText(t.department);

  if (tutorTeachesProgramming) return true;

  if (Array.isArray(params.assignedLearners) && params.assignedLearners.length > 0) {
    const anyLearnerInProgramming = params.assignedLearners.some(
      (s) =>
        hasProgrammingKeywordsInText(s.programName) ||
        hasProgrammingKeywordsInText(s.programTitle) ||
        hasProgrammingKeywordsInText(s.track) ||
        hasProgrammingKeywordsInText(s.plan) ||
        hasProgrammingKeywordsInText(s.subjects) ||
        hasProgrammingKeywordsInText(s.enrolledPrograms)
    );
    if (anyLearnerInProgramming) return true;
  }

  return false;
}

const STUDIO_ACCESS_CACHE_TTL_MS = 5 * 60 * 1000;
const studioAccessCache = new Map<string, { allowed: boolean; expiresAt: number }>();

export async function checkCurrentUserCodingStudioAccess(
  uid?: string,
  preloadedLearners?: Array<Record<string, any>>
): Promise<boolean> {
  const resolvedUid = uid || auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
  const role = String(sessionStorage.getItem('userRole') || '').toLowerCase();
  if (role === 'admin' || role === 'super_admin') return true;
  if (!resolvedUid) return false;

  const cached = studioAccessCache.get(resolvedUid);
  if (cached && cached.expiresAt > Date.now() && !preloadedLearners) {
    return cached.allowed;
  }

  try {
    // Check compact 2-doc profile first to avoid unnecessary student roster queries.
    const [userSnap, tutorSnap] = await Promise.all([
      getDoc(doc(db, 'users', resolvedUid)).catch(() => null),
      getDoc(doc(db, 'tutors', resolvedUid)).catch(() => null),
    ]);

    const userDoc = userSnap?.exists() ? (userSnap.data() as Record<string, any>) : null;
    const tutorDoc = tutorSnap?.exists() ? (tutorSnap.data() as Record<string, any>) : null;
    const effectiveRole = String(userDoc?.role || role || 'staff').toLowerCase();

    const explicitOrProfileAllowed = resolveTeacherCodingStudioAccess({
      role: effectiveRole,
      userDoc,
      tutorDoc,
      assignedLearners: preloadedLearners,
    });

    const explicitlyDisabled =
      userDoc?.codingStudioEnabled === false || tutorDoc?.codingStudioEnabled === false;

    if (explicitOrProfileAllowed || explicitlyDisabled || preloadedLearners) {
      studioAccessCache.set(resolvedUid, {
        allowed: explicitOrProfileAllowed,
        expiresAt: Date.now() + STUDIO_ACCESS_CACHE_TTL_MS,
      });
      return explicitOrProfileAllowed;
    }

    // Only fetch assigned students if profile fields did not decisively determine studio access.
    const assignedStudents = await fetchAcademicStudentsFallback({ scope: 'tutor' }).catch(() => []);
    const resolved = resolveTeacherCodingStudioAccess({
      role: effectiveRole,
      userDoc,
      tutorDoc,
      assignedLearners: assignedStudents,
    });
    studioAccessCache.set(resolvedUid, {
      allowed: resolved,
      expiresAt: Date.now() + STUDIO_ACCESS_CACHE_TTL_MS,
    });
    return resolved;
  } catch {
    return false;
  }
}

export interface StudioAssignedLearner {
  id: string;
  uid: string;
  fullName: string;
  className: string;
  schoolId: string;
  schoolName: string;
  programName: string;
  isSchoolStudent: boolean;
  learnerCategory: TutorStudentCategory;
}

export async function fetchTutorAssignedLearnersForStudio(params?: {
  isAdmin?: boolean;
}): Promise<StudioAssignedLearner[]> {
  try {
    const rawStudents = await fetchAcademicStudentsFallback({
      scope: params?.isAdmin ? 'all' : 'tutor',
    });
    const map = new Map<string, StudioAssignedLearner>();
    for (const rawItem of rawStudents) {
      const d = rawItem as Record<string, any>;
      const id = String(d?.id || '').trim();
      if (!id) continue;
      const fullName = String(
        d.fullName ||
          d.studentName ||
          d.name ||
          [d.firstName, d.lastName].filter(Boolean).join(' ') ||
          ''
      ).trim();
      if (!fullName) continue;
      const schoolId = String(d.schoolId || d.school_id || d.schoolDocId || '').trim();
      const schoolName = String(d.schoolName || d.school || '').trim();
      const className = String(d.className || d.class || d.grade || 'General').trim();
      const programName = String(
        d.programName || d.programTitle || d.track || d.plan || 'Coding & Technology'
      ).trim();
      const learnerCategory = classifyTutorLearnerCategory({
        isPrivate: Boolean(d.isPrivate),
        isSchoolStudent: d.isSchoolStudent,
        schoolId,
        schoolName,
        registrationType: d.registrationType,
        studentType: d.studentType || d.type,
        sourceCollection: d.sourceCollection || d._collection,
      });
      const isSchoolStudent = learnerCategory === 'school';
      map.set(id, {
        id,
        uid: String(d.firebaseUid || d.userId || d.uid || id).trim(),
        fullName,
        className,
        schoolId: isSchoolStudent ? schoolId || 'school' : 'private',
        schoolName: isSchoolStudent
          ? schoolName || 'Partner School'
          : 'Private / Individual',
        programName,
        isSchoolStudent,
        learnerCategory,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
  } catch {
    return [];
  }
}

const MAX_LIVE_COHORT_PROGRESS_IDS = 90;

function collectCandidateProgressIds(learners: StudioAssignedLearner[]): string[] {
  const ids: string[] = [];
  for (const learner of learners) {
    const uid = String(learner.uid || '').trim();
    const id = String(learner.id || '').trim();
    if (uid) ids.push(uid);
    if (id && id !== uid) ids.push(id);
  }
  return ids;
}

function buildReportsFromProgressMap(
  learners: StudioAssignedLearner[],
  progressByDocId: Map<string, StudentCodingLabProgressSummary>,
  completedRecordsByDocId?: Map<string, StudentLevelCompletionRecord[]>
): TutorStudentCodingLabReport[] {
  const reports = learners.map((learner) => {
    const uid = String(learner.uid || '').trim();
    const id = String(learner.id || '').trim();
    const matchedDocId =
      (uid && progressByDocId.has(uid) ? uid : null) ||
      (id && progressByDocId.has(id) ? id : null);
    const progress = matchedDocId ? progressByDocId.get(matchedDocId) || null : null;
    const detailsLoaded = Boolean(matchedDocId && completedRecordsByDocId?.has(matchedDocId));
    const completedRecords =
      matchedDocId && completedRecordsByDocId?.has(matchedDocId)
        ? completedRecordsByDocId.get(matchedDocId) || []
        : [];

    return buildStudentCodingLabReport({
      learner,
      progress,
      completedRecords,
      detailsLoaded,
      progressDocId: matchedDocId || uid || id || null,
    });
  });

  return reports.sort((a, b) => {
    if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
    return a.learner.fullName.localeCompare(b.learner.fullName);
  });
}

/**
 * Quota-safe one-time fetch of Coding Lab summary docs for assigned learners using batched
 * `where(documentId(), 'in', chunkOf30)` queries. Never scans `completedLevels` subcollections
 * across the entire cohort — per-lesson details are loaded lazily for the single selected student.
 */
export async function fetchTutorCodingLabSummarySnapshot(params: {
  assignedLearners: StudioAssignedLearner[];
}): Promise<Map<string, StudentCodingLabProgressSummary>> {
  const learners = params.assignedLearners || [];
  const progressByDocId = new Map<string, StudentCodingLabProgressSummary>();
  if (learners.length === 0) return progressByDocId;

  const chunks = chunkIdsForFirestoreInQuery(collectCandidateProgressIds(learners), {
    chunkSize: 30,
  });

  await Promise.all(
    chunks.map(async (chunk) => {
      const snap = await getDocs(
        query(collection(db, 'codingLabProgress'), where(documentId(), 'in', chunk), limit(30))
      ).catch(() => null);
      if (!snap) return;
      for (const d of snap.docs) {
        progressByDocId.set(d.id, {
          ...(d.data() as StudentCodingLabProgressSummary),
          studentUid: d.id,
        });
      }
    })
  );

  return progressByDocId;
}

/**
 * Exam-style real-time listener on `codingLabProgress` summary docs for assigned learners.
 * Uses batched `where(documentId(), 'in', chunkOf30)` queries (max 90 IDs live to protect daily
 * quota; any overflow IDs are fetched once via getDocs). Only existing summary docs are billed on
 * initial attach, and each student level completion pushes just 1 document update (`20 -> 21`).
 */
export function subscribeTutorCodingLabProgressSummaries(params: {
  assignedLearners: StudioAssignedLearner[];
  onUpdate: (progressByDocId: Map<string, StudentCodingLabProgressSummary>, isLiveCapped: boolean) => void;
  onError?: (error: Error) => void;
}): Unsubscribe {
  const learners = params.assignedLearners || [];
  if (learners.length === 0) {
    params.onUpdate(new Map(), false);
    return () => {};
  }

  const allCandidateIds = Array.from(new Set(collectCandidateProgressIds(learners)));
  const liveChunks = chunkIdsForFirestoreInQuery(allCandidateIds, {
    chunkSize: 30,
    maxIds: MAX_LIVE_COHORT_PROGRESS_IDS,
  });
  const overflowIds = allCandidateIds.slice(MAX_LIVE_COHORT_PROGRESS_IDS);
  const isLiveCapped = overflowIds.length > 0;

  const perChunkDocs = new Map<number, Map<string, StudentCodingLabProgressSummary>>();
  const overflowDocs = new Map<string, StudentCodingLabProgressSummary>();
  let active = true;

  const emitMerged = () => {
    if (!active) return;
    const merged = new Map<string, StudentCodingLabProgressSummary>();
    for (const [docId, summary] of overflowDocs.entries()) {
      merged.set(docId, summary);
    }
    for (const chunkMap of perChunkDocs.values()) {
      for (const [docId, summary] of chunkMap.entries()) {
        merged.set(docId, summary);
      }
    }
    params.onUpdate(merged, isLiveCapped);
  };

  if (overflowIds.length > 0) {
    const overflowChunks = chunkIdsForFirestoreInQuery(overflowIds, { chunkSize: 30 });
    void Promise.all(
      overflowChunks.map(async (chunk) => {
        const snap = await getDocs(
          query(collection(db, 'codingLabProgress'), where(documentId(), 'in', chunk), limit(30))
        ).catch(() => null);
        if (!snap) return;
        for (const d of snap.docs) {
          overflowDocs.set(d.id, {
            ...(d.data() as StudentCodingLabProgressSummary),
            studentUid: d.id,
          });
        }
      })
    ).then(() => emitMerged());
  }

  const unsubscribes = liveChunks.map((chunk, chunkIdx) => {
    const q = query(
      collection(db, 'codingLabProgress'),
      where(documentId(), 'in', chunk),
      limit(30)
    );
    return onSnapshot(
      q,
      (snap) => {
        const chunkMap = new Map<string, StudentCodingLabProgressSummary>();
        for (const d of snap.docs) {
          chunkMap.set(d.id, {
            ...(d.data() as StudentCodingLabProgressSummary),
            studentUid: d.id,
          });
        }
        perChunkDocs.set(chunkIdx, chunkMap);
        emitMerged();
      },
      (err) => {
        params.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    );
  });

  return () => {
    active = false;
    for (const unsub of unsubscribes) {
      unsub();
    }
  };
}

/**
 * One-time bounded fetch of a single selected student's `completedLevels` subcollection.
 */
export async function fetchStudentCompletedLevelsOnce(params: {
  progressDocId: string;
}): Promise<StudentLevelCompletionRecord[]> {
  const docId = String(params.progressDocId || '').trim();
  if (!docId) return [];

  const compSnap = await getDocs(
    query(collection(db, 'codingLabProgress', docId, 'completedLevels'), limit(150))
  ).catch(() => null);

  if (!compSnap) return [];
  return compSnap.docs.map((d) => ({
    ...(d.data() as StudentLevelCompletionRecord),
    levelId: d.id,
  }));
}

/**
 * Live bounded listener on a SINGLE selected student's `completedLevels` subcollection.
 * Fires immediately on level completion with exact timestamp (`lastCompletedAt`), duration,
 * and retry count, billing only 1 document push per newly completed level.
 */
export function subscribeStudentCompletedLevels(params: {
  progressDocId: string;
  onUpdate: (records: StudentLevelCompletionRecord[]) => void;
  onError?: (error: Error) => void;
}): Unsubscribe {
  const docId = String(params.progressDocId || '').trim();
  if (!docId) {
    params.onUpdate([]);
    return () => {};
  }

  const q = query(collection(db, 'codingLabProgress', docId, 'completedLevels'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const records: StudentLevelCompletionRecord[] = snap.docs.map((d) => ({
        ...(d.data() as StudentLevelCompletionRecord),
        levelId: d.id,
      }));
      params.onUpdate(records);
    },
    (err) => {
      params.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function buildTutorCodingLabReportsFromProgress(
  assignedLearners: StudioAssignedLearner[],
  progressByDocId: Map<string, StudentCodingLabProgressSummary>,
  completedRecordsByDocId?: Map<string, StudentLevelCompletionRecord[]>
): TutorStudentCodingLabReport[] {
  return buildReportsFromProgressMap(assignedLearners, progressByDocId, completedRecordsByDocId);
}

/**
 * Quota-safe summary-only cohort loader (no N+1 `completedLevels` subcollection scans).
 */
export async function fetchTutorCodingLabStudentProgress(params: {
  assignedLearners: StudioAssignedLearner[];
}): Promise<TutorStudentCodingLabReport[]> {
  const progressByDocId = await fetchTutorCodingLabSummarySnapshot({
    assignedLearners: params.assignedLearners,
  });
  return buildReportsFromProgressMap(params.assignedLearners, progressByDocId);
}

export interface ParentCodingLabChild extends StudioAssignedLearner {
  candidateProgressIds: string[];
}

export async function fetchParentChildrenForCodingLab(
  parentUid?: string,
  parentEmail?: string
): Promise<ParentCodingLabChild[]> {
  try {
    const profiles = await resolveParentLinkedChildren(parentUid, parentEmail);
    return profiles.map((p) => {
      const candidateProgressIds = Array.from(
        new Set(
          [p.studentUid, p.id, ...(Array.isArray(p.allIds) ? p.allIds : [])]
            .map((v) => String(v || '').trim())
            .filter(Boolean)
        )
      ).slice(0, 4);
      const isSchoolStudent = Boolean(p.isSchoolStudent);
      return {
        id: p.id,
        uid: String(p.studentUid || p.id).trim(),
        fullName: p.fullName,
        className: p.className || 'General',
        schoolId: isSchoolStudent ? p.schoolId || 'school' : 'private',
        schoolName: isSchoolStudent ? p.schoolName || 'Partner School' : 'Private / Family Track',
        programName: p.programName || 'Coding & Technology',
        isSchoolStudent,
        learnerCategory: isSchoolStudent ? 'school' : 'private',
        candidateProgressIds,
      };
    });
  } catch {
    return [];
  }
}

export function buildParentChildrenCodingLabReports(
  children: ParentCodingLabChild[],
  progressByDocId: Map<string, StudentCodingLabProgressSummary>,
  completedRecordsByDocId?: Map<string, StudentLevelCompletionRecord[]>
): TutorStudentCodingLabReport[] {
  return children
    .map((child) => {
      const matchedDocId =
        child.candidateProgressIds.find((cid) => progressByDocId.has(cid)) || null;
      const progress = matchedDocId ? progressByDocId.get(matchedDocId) || null : null;
      const detailsLoaded = Boolean(matchedDocId && completedRecordsByDocId?.has(matchedDocId));
      const completedRecords =
        matchedDocId && completedRecordsByDocId?.has(matchedDocId)
          ? completedRecordsByDocId.get(matchedDocId) || []
          : [];

      return buildStudentCodingLabReport({
        learner: child,
        progress,
        completedRecords,
        detailsLoaded,
        progressDocId: matchedDocId || child.uid || child.id || null,
      });
    })
    .sort((a, b) => {
      if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
      return a.learner.fullName.localeCompare(b.learner.fullName);
    });
}

/**
 * Quota-safe direct `getDoc` snapshot for a parent's linked children (uses `allow get` only; no collection scans).
 */
export async function fetchParentChildrenCodingLabSnapshot(params: {
  children: ParentCodingLabChild[];
}): Promise<Map<string, StudentCodingLabProgressSummary>> {
  const uniqueIds = Array.from(
    new Set(params.children.flatMap((c) => c.candidateProgressIds).filter(Boolean))
  ).slice(0, 30);

  const progressByDocId = new Map<string, StudentCodingLabProgressSummary>();
  if (uniqueIds.length === 0) return progressByDocId;

  await Promise.all(
    uniqueIds.map(async (docId) => {
      const snap = await getDoc(doc(db, 'codingLabProgress', docId)).catch(() => null);
      if (snap?.exists()) {
        progressByDocId.set(snap.id, {
          ...(snap.data() as StudentCodingLabProgressSummary),
          studentUid: snap.id,
        });
      }
    })
  );

  return progressByDocId;
}

/**
 * Direct document `onSnapshot` listeners for a parent's linked children (respects `allow get`, quota-safe).
 */
export function subscribeParentChildrenCodingLabProgress(params: {
  children: ParentCodingLabChild[];
  onUpdate: (progressByDocId: Map<string, StudentCodingLabProgressSummary>) => void;
  onError?: (error: Error) => void;
}): Unsubscribe {
  const uniqueIds = Array.from(
    new Set(params.children.flatMap((c) => c.candidateProgressIds).filter(Boolean))
  ).slice(0, 30);

  if (uniqueIds.length === 0) {
    params.onUpdate(new Map());
    return () => {};
  }

  const currentMap = new Map<string, StudentCodingLabProgressSummary>();
  let active = true;
  let settledCount = 0;

  const emit = () => {
    if (!active) return;
    params.onUpdate(new Map(currentMap));
  };

  const unsubscribes = uniqueIds.map((docId) =>
    onSnapshot(
      doc(db, 'codingLabProgress', docId),
      (snap) => {
        if (snap.exists()) {
          currentMap.set(snap.id, {
            ...(snap.data() as StudentCodingLabProgressSummary),
            studentUid: snap.id,
          });
        } else {
          currentMap.delete(docId);
        }
        settledCount += 1;
        if (settledCount >= uniqueIds.length || snap.exists()) {
          emit();
        }
      },
      () => {
        // Ignore individual candidate IDs that do not belong to the parent or do not exist
        settledCount += 1;
        if (settledCount >= uniqueIds.length) {
          emit();
        }
      }
    )
  );

  return () => {
    active = false;
    for (const unsub of unsubscribes) {
      unsub();
    }
  };
}

export interface AdminSystemCodingLabSnapshot {
  records: AdminCodingLabReportRecord[];
  gameRuns: AdminCodingLabGameRunMetric[];
  schools: Array<{ id: string; name: string }>;
}

/**
 * Bounded admin-only system-wide Coding Lab snapshot across partner schools, individual private
 * learners, parent-linked private learners, and any orphan user accounts with Coding Lab activity.
 */
export async function fetchAdminSystemCodingLabSnapshot(): Promise<AdminSystemCodingLabSnapshot> {
  const [studentsSnap, indivSnap, progressSnap, runsSnap, schoolsSnap] = await Promise.all([
    getDocs(query(collection(db, 'students'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'codingLabProgress'), limit(500))).catch(() => null),
    getDocs(
      query(collection(db, 'codingLabGameRuns'), orderBy('createdAt', 'desc'), limit(500))
    ).catch(() =>
      getDocs(query(collection(db, 'codingLabGameRuns'), limit(500))).catch(() => null)
    ),
    getDocs(query(collection(db, 'schools'), limit(150))).catch(() => null),
  ]);

  const schoolNameById = new Map<string, string>();
  const schoolsMap = new Map<string, string>();
  if (schoolsSnap) {
    for (const d of schoolsSnap.docs) {
      const s = d.data() as Record<string, any>;
      const name = String(s.schoolName || s.name || '').trim();
      if (name) {
        schoolNameById.set(d.id, name);
        schoolsMap.set(d.id, name);
      }
    }
  }

  const progressByDocId = new Map<string, StudentCodingLabProgressSummary>();
  if (progressSnap) {
    for (const d of progressSnap.docs) {
      progressByDocId.set(d.id, {
        ...(d.data() as StudentCodingLabProgressSummary),
        studentUid: d.id,
      });
    }
  }

  const gameRuns: AdminCodingLabGameRunMetric[] = [];
  const runsByUid = new Map<string, AdminCodingLabGameRunMetric[]>();
  const runStudentNameByUid = new Map<string, string>();
  if (runsSnap) {
    for (const d of runsSnap.docs) {
      const raw = d.data() as Record<string, any>;
      const studentUid = String(raw.studentUid || raw.uid || '').trim();
      if (!studentUid) continue;
      const createdAtIso = normalizeTimestampToIso(raw.createdAt || raw.timestamp);
      const run: AdminCodingLabGameRunMetric = {
        runId: String(raw.runId || d.id),
        studentUid,
        studentName: raw.studentName ? String(raw.studentName).trim() : undefined,
        levelId: String(raw.levelId || ''),
        levelTitle: String(raw.levelTitle || raw.levelId || ''),
        worldNumber: Number(raw.worldNumber || 1) || 1,
        chapterNumber: Number(raw.chapterNumber || 1) || 1,
        levelNumber: Number(raw.levelNumber || 1) || 1,
        passed: Boolean(raw.passed),
        stars: Number(raw.stars || 0) || 0,
        durationSeconds:
          typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds)
            ? raw.durationSeconds
            : null,
        retriesBeforePass: Number(raw.retriesBeforePass || 0) || 0,
        createdAtIso,
        dateKey: extractDateKeyFromIso(createdAtIso),
        monthKey: extractMonthKeyFromIso(createdAtIso),
      };
      gameRuns.push(run);
      const list = runsByUid.get(studentUid) || [];
      list.push(run);
      runsByUid.set(studentUid, list);
      if (run.studentName && !runStudentNameByUid.has(studentUid)) {
        runStudentNameByUid.set(studentUid, run.studentName);
      }
    }
  }

  const learnersById = new Map<string, AdminCodingLabLearnerProfile>();
  const canonicalIdByAlias = new Map<string, string>();
  const aliasesByCanonicalId = new Map<string, Set<string>>();
  const matchedProgressDocIds = new Set<string>();

  const registerAliases = (canonicalId: string, aliases: string[]) => {
    let bucket = aliasesByCanonicalId.get(canonicalId);
    if (!bucket) {
      bucket = new Set<string>();
      aliasesByCanonicalId.set(canonicalId, bucket);
    }
    bucket.add(canonicalId);
    canonicalIdByAlias.set(canonicalId, canonicalId);
    for (const alias of aliases) {
      const clean = String(alias || '').trim();
      if (!clean) continue;
      bucket.add(clean);
      canonicalIdByAlias.set(clean, canonicalId);
    }
  };

  const registerRosterDoc = (
    docId: string,
    d: Record<string, any>,
    sourceCollection: 'students' | 'individualStudents'
  ) => {
    const cleanDocId = String(docId || '').trim();
    if (!cleanDocId) return;

    const fullName = String(
      d.fullName ||
        d.studentName ||
        d.name ||
        [d.firstName, d.lastName].filter(Boolean).join(' ') ||
        ''
    ).trim();
    if (!fullName) return;

    const explicitUid = String(d.firebaseUid || d.userId || d.uid || d.studentUid || '').trim();
    const uid = explicitUid || cleanDocId;
    const rawSchoolId = String(d.schoolId || d.school_id || d.schoolDocId || '').trim();
    const rawSchoolName = String(
      d.schoolName || d.school || (rawSchoolId ? schoolNameById.get(rawSchoolId) : '') || ''
    ).trim();

    const { segment, hasParent } = classifyAdminCodingLabSegment({
      isPrivate: Boolean(d.isPrivate),
      isSchoolStudent: d.isSchoolStudent,
      schoolId: rawSchoolId,
      schoolName: rawSchoolName,
      registrationType: d.registrationType,
      studentType: d.studentType || d.type,
      sourceCollection,
      parentId: d.parentId,
      parentUid: d.parentUid,
      linkedParentId: d.linkedParentId,
      parentEmail: d.parentEmail,
      guardianEmail: d.guardianEmail,
      managedByParent: d.managedByParent,
    });

    const isSchoolStudent = segment === 'school';
    if (isSchoolStudent && rawSchoolId && rawSchoolName && !schoolsMap.has(rawSchoolId)) {
      schoolsMap.set(rawSchoolId, rawSchoolName);
    }

    const profile: AdminCodingLabLearnerProfile = {
      id: cleanDocId,
      uid,
      fullName,
      className: String(d.className || d.class || d.grade || 'General').trim(),
      schoolId: isSchoolStudent ? rawSchoolId || 'school' : 'private',
      schoolName: isSchoolStudent
        ? rawSchoolName || 'Partner School'
        : segment === 'private_parent'
          ? 'Private · Parent-Linked'
          : 'Private · Individual',
      programName: String(
        d.programName || d.programTitle || d.track || d.plan || 'Coding & Technology'
      ).trim(),
      isSchoolStudent,
      learnerCategory: isSchoolStudent ? 'school' : 'private',
      segment,
      hasParent,
      email: String(d.email || d.studentEmail || '').trim() || undefined,
      parentId: String(d.parentId || d.parentUid || d.linkedParentId || '').trim() || undefined,
      parentName: String(d.parentName || d.guardianName || '').trim() || undefined,
      parentEmail: String(d.parentEmail || d.guardianEmail || '').trim() || undefined,
    };

    const candidateAliases = [
      cleanDocId,
      uid,
      String(d.studentDocId || '').trim(),
      String(d.studentId || '').trim(),
      String(d.firebaseUid || '').trim(),
      String(d.userId || '').trim(),
      String(d.studentUid || '').trim(),
    ].filter(Boolean);

    let existingCanonicalId: string | undefined;
    for (const alias of candidateAliases) {
      const mapped = canonicalIdByAlias.get(alias);
      if (mapped && learnersById.has(mapped)) {
        existingCanonicalId = mapped;
        break;
      }
      if (learnersById.has(alias)) {
        existingCanonicalId = alias;
        break;
      }
    }

    if (existingCanonicalId) {
      const existing = learnersById.get(existingCanonicalId)!;
      const preferIncomingSchool = !existing.isSchoolStudent && profile.isSchoolStudent;
      const existingHasRealUid = Boolean(existing.uid && existing.uid !== existing.id);
      const mergedUid = existingHasRealUid
        ? existing.uid
        : explicitUid || existing.uid || profile.uid;
      const mergedSchoolId =
        preferIncomingSchool || (existing.isSchoolStudent && existing.schoolId === 'school' && profile.schoolId !== 'school')
          ? profile.schoolId
          : existing.schoolId;
      const mergedSchoolName =
        preferIncomingSchool || (existing.isSchoolStudent && existing.schoolName === 'Partner School' && profile.schoolName !== 'Partner School')
          ? profile.schoolName
          : existing.schoolName;
      const mergedIsSchool = existing.isSchoolStudent || profile.isSchoolStudent;
      const mergedHasParent = existing.hasParent || profile.hasParent;
      const mergedSegment: AdminCodingLabLearnerProfile['segment'] = mergedIsSchool
        ? 'school'
        : mergedHasParent
          ? 'private_parent'
          : 'private_individual';

      const mergedProfile: AdminCodingLabLearnerProfile = {
        ...existing,
        id: existingCanonicalId,
        uid: mergedUid,
        fullName: existing.fullName || profile.fullName,
        className:
          existing.className && existing.className !== 'General'
            ? existing.className
            : profile.className,
        schoolId: mergedIsSchool ? mergedSchoolId : 'private',
        schoolName: mergedIsSchool
          ? mergedSchoolName
          : mergedSegment === 'private_parent'
            ? 'Private · Parent-Linked'
            : 'Private · Individual',
        programName:
          existing.programName && existing.programName !== 'Coding & Technology'
            ? existing.programName
            : profile.programName,
        isSchoolStudent: mergedIsSchool,
        learnerCategory: mergedIsSchool ? 'school' : 'private',
        segment: mergedSegment,
        hasParent: mergedHasParent,
        email: existing.email || profile.email,
        parentId: existing.parentId || profile.parentId,
        parentName: existing.parentName || profile.parentName,
        parentEmail: existing.parentEmail || profile.parentEmail,
      };

      learnersById.set(existingCanonicalId, mergedProfile);
      registerAliases(existingCanonicalId, [...candidateAliases, mergedUid]);
      return;
    }

    learnersById.set(cleanDocId, profile);
    registerAliases(cleanDocId, candidateAliases);
  };

  if (studentsSnap) {
    studentsSnap.docs.forEach((d) =>
      registerRosterDoc(d.id, (d.data() || {}) as Record<string, any>, 'students')
    );
  }
  if (indivSnap) {
    indivSnap.docs.forEach((d) =>
      registerRosterDoc(d.id, (d.data() || {}) as Record<string, any>, 'individualStudents')
    );
  }

  // Ensure any user with a `codingLabProgress` doc not in students/individualStudents is still represented
  const unmatchedProgressIds: string[] = [];
  for (const docId of progressByDocId.keys()) {
    if (!learnersById.has(docId) && !canonicalIdByAlias.has(docId)) {
      unmatchedProgressIds.push(docId);
    }
  }

  if (unmatchedProgressIds.length > 0) {
    const userInfoByUid = new Map<string, Record<string, any>>();
    const userChunks = chunkIdsForFirestoreInQuery(unmatchedProgressIds, {
      chunkSize: 30,
      maxIds: 120,
    });
    await Promise.all(
      userChunks.map(async (chunk) => {
        const snap = await getDocs(
          query(collection(db, 'users'), where(documentId(), 'in', chunk), limit(30))
        ).catch(() => null);
        if (!snap) return;
        snap.docs.forEach((u) => {
          userInfoByUid.set(u.id, (u.data() || {}) as Record<string, any>);
        });
      })
    );

    for (const pId of unmatchedProgressIds) {
      const u = userInfoByUid.get(pId) || {};
      const linkedStudentDocId = String(u.studentDocId || u.studentId || '').trim();
      if (linkedStudentDocId && (learnersById.has(linkedStudentDocId) || canonicalIdByAlias.has(linkedStudentDocId))) {
        const targetId = canonicalIdByAlias.get(linkedStudentDocId) || linkedStudentDocId;
        registerAliases(targetId, [pId, linkedStudentDocId]);
        continue;
      }

      const roleStr = String(u.role || '').toLowerCase();
      const fullName = String(
        u.fullName || u.name || u.displayName || runStudentNameByUid.get(pId) || ''
      ).trim();
      if (!fullName && !progressByDocId.get(pId)?.completedCount) continue;

      const { segment, hasParent } = classifyAdminCodingLabSegment({
        schoolId: u.schoolId,
        schoolName: u.schoolName,
        parentId: u.parentId || u.parentUid || u.linkedParentId,
        parentEmail: u.parentEmail,
        managedByParent: u.managedByParent,
        registrationType: u.registrationType,
      });

      learnersById.set(pId, {
        id: pId,
        uid: pId,
        fullName: fullName || `User ${pId.slice(0, 6)}`,
        className: String(
          u.className || u.grade || (roleStr && roleStr !== 'student' ? `Role: ${roleStr}` : 'Individual Track')
        ).trim(),
        schoolId: segment === 'school' ? String(u.schoolId || 'school') : 'private',
        schoolName:
          segment === 'school'
            ? String(u.schoolName || 'Partner School')
            : segment === 'private_parent'
              ? 'Private · Parent-Linked'
              : 'Private · Individual',
        programName: String(u.programName || 'Coding & Technology').trim(),
        isSchoolStudent: segment === 'school',
        learnerCategory: segment === 'school' ? 'school' : 'private',
        segment,
        hasParent,
        email: String(u.email || '').trim() || undefined,
        parentId: String(u.parentId || u.parentUid || u.linkedParentId || '').trim() || undefined,
        parentName: String(u.parentName || '').trim() || undefined,
        parentEmail: String(u.parentEmail || '').trim() || undefined,
      });
      registerAliases(pId, [pId]);
    }
  }

  const records: AdminCodingLabReportRecord[] = Array.from(learnersById.values()).map(
    (learner) => {
      const candidateIds = Array.from(
        new Set([
          learner.uid,
          learner.id,
          ...(aliasesByCanonicalId.get(learner.id) || []),
        ].filter(Boolean))
      );
      const matchedDocId =
        candidateIds.find((cid) => progressByDocId.has(cid)) || null;
      if (matchedDocId) matchedProgressDocIds.add(matchedDocId);
      const progress = matchedDocId ? progressByDocId.get(matchedDocId) || null : null;

      const seenRunIds = new Set<string>();
      const runsForLearner: AdminCodingLabGameRunMetric[] = [];
      for (const cid of candidateIds) {
        for (const run of runsByUid.get(cid) || []) {
          if (seenRunIds.has(run.runId)) continue;
          seenRunIds.add(run.runId);
          runsForLearner.push(run);
        }
      }

      return buildAdminCodingLabReportRecord({
        learner,
        progress,
        progressDocId: matchedDocId || learner.uid || learner.id || null,
        gameRunsForLearner: runsForLearner,
      });
    }
  );

  records.sort((a, b) => {
    if (b.report.completedCount !== a.report.completedCount) {
      return b.report.completedCount - a.report.completedCount;
    }
    return a.report.learner.fullName.localeCompare(b.report.learner.fullName);
  });

  const schools = Array.from(schoolsMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    records,
    gameRuns,
    schools,
  };
}

export async function assignStudioChallengeToLearners(params: {
  challenge: CodingLabLevelDefinition;
  learners: StudioAssignedLearner[];
  deliveryType: 'ASSIGNMENT' | 'ASSESSMENT';
  title?: string;
  instructions?: string;
  dueDate?: string;
  maxMarks?: number;
  durationMinutes?: number;
  allowHints?: boolean;
}): Promise<{ assignedCount: number; deliveryType: 'ASSIGNMENT' | 'ASSESSMENT' }> {
  const { challenge, learners, deliveryType } = params;
  if (!learners.length) {
    throw new Error('Select at least one assigned learner.');
  }

  const cleanSnapshot: CodingLabLevelDefinition = JSON.parse(JSON.stringify(challenge));
  const title = String(params.title || challenge.title || 'Coding Lab 3D Mission').trim();
  const instructions = String(
    params.instructions || challenge.objective || 'Complete the 3D Coding Lab mission and submit your solution.'
  ).trim();
  const maxMarks = Math.max(10, Number(params.maxMarks || 100));
  const dueDateIso = params.dueDate ? new Date(params.dueDate).toISOString() : '';
  const rubricCriteria = buildDefaultRubricForLevel(cleanSnapshot);
  const tutorUid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
  const tutorName =
    auth.currentUser?.displayName || sessionStorage.getItem('userName') || 'Coding Lab Tutor';

  if (deliveryType === 'ASSIGNMENT') {
    for (const learner of learners) {
      await createUnifiedAssignmentOrActivity({
        title,
        instructions,
        subject: 'Coding Lab & Programming',
        programName: learner.programName || 'Coding & Technology',
        activityType: 'ASSIGNMENT',
        targetMode: 'INDIVIDUAL',
        schoolId: learner.schoolId || 'private',
        schoolName: learner.schoolName || 'Private Track',
        targetClass: learner.className || '',
        studentId: learner.id,
        dueDate: dueDateIso,
        maxMarks,
        submissionRequirement: 'none',
        codingLabTask: {
          enabled: true,
          engineVersion: 'game-v2',
          challengeId: cleanSnapshot.id || 'custom-studio-challenge',
          challengeSource: cleanSnapshot.isCustom ? 'custom' : 'builtin',
          challengeTitle: cleanSnapshot.title,
          challengeSnapshot: cleanSnapshot,
          allowHints: params.allowHints !== false,
          gradingMethod: 'hybrid',
          rubricCriteria,
        },
      });
    }
    return { assignedCount: learners.length, deliveryType: 'ASSIGNMENT' };
  }

  // ASSESSMENT: Create active Coding Lab assessment in `jdiExams` for each selected learner
  for (const learner of learners) {
    await addDoc(collection(db, 'jdiExams'), {
      title,
      description: instructions,
      instructions,
      subject: 'Coding Lab & Programming',
      courseName: learner.programName || 'Coding & Technology',
      workType: 'TEST',
      assessmentType: 'TEST',
      deliveryMode: 'CODING_LAB',
      engineVersion: 'game-v2',
      status: 'active',
      targetMode: 'INDIVIDUAL',
      studentId: learner.id,
      studentUid: learner.uid || learner.id,
      studentName: learner.fullName,
      assignedStudentIds: [learner.id, learner.uid].filter(Boolean),
      schoolId: learner.schoolId || 'private',
      schoolName: learner.schoolName || 'Private Track',
      targetClass: learner.className || '',
      className: learner.className || '',
      tutorId: tutorUid,
      tutorName,
      createdBy: tutorUid,
      maxScore: maxMarks,
      totalMarks: maxMarks,
      durationMinutes: Number(params.durationMinutes || 30),
      hasTimeLimit: Boolean(params.durationMinutes && Number(params.durationMinutes) > 0),
      dueDate: dueDateIso || null,
      availableUntil: dueDateIso || null,
      releaseGradesPolicy: 'immediate_auto',
      codingLabGameConfig: {
        engineVersion: 'game-v2',
        challengeId: cleanSnapshot.id || 'custom-studio-challenge',
        challengeSource: cleanSnapshot.isCustom ? 'custom' : 'builtin',
        challengeSnapshot: cleanSnapshot,
        allowHints: Boolean(params.allowHints),
        rubricCriteria,
        gradingMethod: 'hybrid',
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  return { assignedCount: learners.length, deliveryType: 'ASSESSMENT' };
}

export interface StudioLearnerSubmissionRecord {
  id: string;
  sourceType: 'ASSIGNMENT' | 'ASSESSMENT';
  title: string;
  challengeTitle: string;
  studentId: string;
  studentName: string;
  className: string;
  schoolName: string;
  submittedAt: string;
  passed: boolean;
  stars: number;
  stepsExecuted: number;
  totalBlocks: number;
  score: number | null;
  maxScore: number;
  heroStyle: HeroStyleId;
  workspaceJson: Record<string, unknown>;
  challengeSnapshot: CodingLabLevelDefinition;
  assessmentId?: string;
  attemptForModal?: any;
}

export async function fetchStudioLearnerSubmissions(params: {
  uid: string;
  isAdmin?: boolean;
  assignedLearners?: StudioAssignedLearner[];
}): Promise<StudioLearnerSubmissionRecord[]> {
  const learnerIds = new Set<string>();
  const learnerByAnyId = new Map<string, StudioAssignedLearner>();
  for (const l of params.assignedLearners || []) {
    if (l.id) {
      learnerIds.add(l.id);
      learnerByAnyId.set(l.id, l);
    }
    if (l.uid) {
      learnerIds.add(l.uid);
      learnerByAnyId.set(l.uid, l);
    }
  }

  const [assignmentsSnap, gameSubsSnap] = await Promise.all([
    getDocs(query(collection(db, 'assignments'), limit(160))).catch(() => null),
    getDocs(query(collection(db, 'codingLabGameSubmissions'), limit(160))).catch(() => null),
  ]);

  const records: StudioLearnerSubmissionRecord[] = [];

  if (assignmentsSnap) {
    for (const d of assignmentsSnap.docs) {
      const a = d.data() as Record<string, any>;
      const ev = a.codingLabEvidence;
      if (!ev || !ev.workspaceJson) continue;

      const belongsToTutor =
        params.isAdmin ||
        a.tutorId === params.uid ||
        a.staffId === params.uid ||
        a.createdBy === params.uid ||
        learnerIds.has(String(a.studentId || '')) ||
        learnerIds.has(String(a.studentUserId || ''));

      if (!belongsToTutor) continue;

      const matchedLearner =
        learnerByAnyId.get(String(a.studentId || '')) ||
        learnerByAnyId.get(String(a.studentUserId || ''));

      const snapshot: CodingLabLevelDefinition | undefined =
        a.codingLabTask?.challengeSnapshot ||
        resolveChallengeByIdAndVersion(String(ev.challengeId || a.codingLabTask?.challengeId || ''), {
          allowLegacyHistorical: true,
        }).level ||
        ALL_BUILTIN_CODING_LAB_LEVELS[0];

      if (!snapshot) continue;

      records.push({
        id: `ass_${d.id}`,
        sourceType: 'ASSIGNMENT',
        title: String(a.title || a.codingLabTask?.challengeTitle || snapshot.title),
        challengeTitle: String(snapshot.title || '3D Coding Challenge'),
        studentId: String(a.studentId || a.studentUserId || ''),
        studentName: String(
          a.studentName || matchedLearner?.fullName || 'Assigned Learner'
        ),
        className: String(a.targetClass || a.className || matchedLearner?.className || ''),
        schoolName: String(a.schoolName || matchedLearner?.schoolName || ''),
        submittedAt: String(
          ev.submittedAt ||
            (typeof a.submittedAt?.toDate === 'function'
              ? a.submittedAt.toDate().toISOString()
              : a.submittedAt || new Date().toISOString())
        ),
        passed: Boolean(ev.passed),
        stars: Number(ev.stars ?? 0),
        stepsExecuted: Number(ev.stepsExecuted ?? 0),
        totalBlocks: Number(ev.totalBlocks ?? 0),
        score:
          a.grade !== undefined && a.grade !== null
            ? Number(a.grade)
            : ev.automaticScore !== undefined
              ? Number(ev.automaticScore)
              : null,
        maxScore: Number(a.maxMarks || ev.maxAutomaticScore || 100),
        heroStyle: (ev.heroStyle as HeroStyleId) || snapshot.defaultHero || 'explorer_bot',
        workspaceJson: ev.workspaceJson,
        challengeSnapshot: snapshot,
      });
    }
  }

  if (gameSubsSnap) {
    for (const d of gameSubsSnap.docs) {
      const sub = d.data() as Record<string, any>;
      if (!sub || !sub.workspaceJson) continue;

      const belongsToTutor =
        params.isAdmin ||
        sub.tutorId === params.uid ||
        learnerIds.has(String(sub.studentId || '')) ||
        learnerIds.has(String(sub.studentUid || ''));

      if (!belongsToTutor) continue;

      const matchedLearner =
        learnerByAnyId.get(String(sub.studentId || '')) ||
        learnerByAnyId.get(String(sub.studentUid || ''));

      const snapshot: CodingLabLevelDefinition | undefined =
        sub.challengeSnapshot ||
        resolveChallengeByIdAndVersion(String(sub.challengeId || ''), {
          allowLegacyHistorical: true,
        }).level ||
        ALL_BUILTIN_CODING_LAB_LEVELS[0];

      if (!snapshot) continue;

      records.push({
        id: `exam_${d.id}`,
        sourceType: 'ASSESSMENT',
        title: String(sub.assessmentTitle || sub.examTitle || snapshot.title || 'Coding Assessment'),
        challengeTitle: String(snapshot.title || '3D Coding Challenge'),
        studentId: String(sub.studentId || sub.studentUid || ''),
        studentName: String(
          sub.studentName || sub.learnerName || matchedLearner?.fullName || 'Assigned Learner'
        ),
        className: String(sub.className || matchedLearner?.className || ''),
        schoolName: String(sub.schoolName || matchedLearner?.schoolName || ''),
        submittedAt: String(sub.submittedAt || new Date().toISOString()),
        passed: Boolean(sub.executionSummary?.passed),
        stars: Number(sub.executionSummary?.stars ?? 0),
        stepsExecuted: Number(sub.executionSummary?.stepsExecuted ?? 0),
        totalBlocks: Number(sub.executionSummary?.totalBlocks ?? 0),
        score:
          sub.finalScore !== undefined && sub.finalScore !== null
            ? Number(sub.finalScore)
            : sub.automaticScore !== undefined && sub.automaticScore !== null
              ? Number(sub.automaticScore)
              : null,
        maxScore: Number(sub.maxScore || 100),
        heroStyle: (sub.heroStyle as HeroStyleId) || snapshot.defaultHero || 'explorer_bot',
        workspaceJson: sub.workspaceJson,
        challengeSnapshot: snapshot,
        assessmentId: String(sub.examId || sub.assessmentId || ''),
        attemptForModal: {
          id: sub.attemptId || d.id.replace(/^clgsub_/, ''),
          codingLabSubmissionId: d.id,
          codingLabSubmissionCollection: 'codingLabGameSubmissions',
          engineVersion: 'game-v2',
          studentName: sub.studentName || matchedLearner?.fullName || 'Assigned Learner',
          score: sub.finalScore ?? sub.automaticScore ?? 0,
        },
      });
    }
  }

  return records.sort(
    (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
  );
}

export {
  CODING_LAB_WORLDS,
  ALL_BUILTIN_CODING_LAB_LEVELS,
  getCurriculumCapacitySummary,
  getBuiltinLevelsForWorld,
  getBuiltinLevelsForChapter,
  getPublishedChaptersForWorld,
};
