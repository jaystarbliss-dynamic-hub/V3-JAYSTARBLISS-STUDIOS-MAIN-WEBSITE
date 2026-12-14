import type {
  CodingLabLevelDefinition,
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from '../../api/_lib/coding-lab-game/types.ts';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
} from '../../api/_lib/coding-lab-game/curriculum.ts';

export type TutorStudentCategory = 'school' | 'private';
export type TutorStudentCategoryFilter = 'all' | TutorStudentCategory;

export interface TutorAssignedStudentProfile {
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

export interface TutorStudentLessonMetric {
  levelId: string;
  title: string;
  worldNumber: number;
  worldName: string;
  chapterNumber: number;
  levelNumber: number;
  completed: boolean;
  mastered: boolean;
  bestStars: number;
  bestBlocks: number;
  bestSteps: number;
  attempts: number;
  retries: number;
  durationSeconds: number | null;
  bestDurationSeconds: number | null;
  avgDurationSeconds: number | null;
  firstCompletedAt: string | null;
  lastCompletedAt: string | null;
}

export interface TutorStudentWorldProgress {
  worldNumber: number;
  worldName: string;
  completedCount: number;
  totalPublished: number;
  percent: number;
  unlocked: boolean;
}

export interface TutorStudentCodingLabReport {
  learner: TutorAssignedStudentProfile;
  /** Matched `codingLabProgress/{docId}` document ID, if progress exists in Firestore. */
  progressDocId: string | null;
  /** Whether the per-lesson `completedLevels` subcollection has been hydrated for this student. */
  detailsLoaded: boolean;
  hasActivity: boolean;
  completedCount: number;
  masteredCount: number;
  totalPublishedLevels: number;
  completionPercent: number;
  totalXp: number;
  totalStars: number;
  unlockedWorldsCount: number;
  currentWorldNumber: number;
  totalAttempts: number;
  totalRetries: number;
  avgRetriesPerLesson: number;
  firstTryPassRate: number | null;
  avgDurationSeconds: number | null;
  fastestDurationSeconds: number | null;
  slowestDurationSeconds: number | null;
  timedLessonsCount: number;
  lastActiveAt: string | null;
  lastCompletedAt: string | null;
  lastCompletedLevelTitle: string | null;
  lessons: TutorStudentLessonMetric[];
  worldProgress: TutorStudentWorldProgress[];
}

export interface TutorCohortCodingLabSummary {
  totalStudents: number;
  schoolStudentsCount: number;
  privateStudentsCount: number;
  activeStudentsCount: number;
  avgLevelsCompleted: number;
  avgDurationSeconds: number | null;
  avgRetriesPerLesson: number;
  totalLevelsCleared: number;
}

const LEVEL_LOOKUP = new Map<string, CodingLabLevelDefinition>();
const PUBLISHED_COUNT_BY_WORLD = new Map<number, number>();
for (const lvl of ALL_BUILTIN_CODING_LAB_LEVELS) {
  LEVEL_LOOKUP.set(lvl.id, lvl);
  PUBLISHED_COUNT_BY_WORLD.set(
    lvl.worldNumber,
    (PUBLISHED_COUNT_BY_WORLD.get(lvl.worldNumber) || 0) + 1
  );
}

const WORLD_NAME_BY_NUMBER = new Map<number, string>();
for (const world of CODING_LAB_WORLDS) {
  WORLD_NAME_BY_NUMBER.set(world.worldNumber, world.name);
}

const PRIVATE_SENTINEL_VALUES = new Set([
  '',
  'private',
  'individual',
  'individual_student',
  'private_student',
  'private_track',
  'none',
  'n/a',
  'null',
  'undefined',
  'self',
]);

/**
 * Classifies an assigned learner into 'school' or 'private' (individual) cohort.
 */
export function classifyTutorLearnerCategory(input: {
  isPrivate?: boolean;
  isSchoolStudent?: boolean;
  schoolId?: string | null;
  schoolName?: string | null;
  registrationType?: string | null;
  studentType?: string | null;
  sourceCollection?: string | null;
  collection?: string | null;
}): TutorStudentCategory {
  if (input.isPrivate === true) return 'private';
  const coll = String(input.sourceCollection || input.collection || '')
    .trim()
    .toLowerCase();
  if (coll === 'individualstudents' || coll === 'individual_students') {
    return 'private';
  }
  const regType = String(input.registrationType || input.studentType || '')
    .trim()
    .toLowerCase();
  if (regType.includes('private') || regType.includes('individual')) {
    return 'private';
  }

  const normalizedSchoolId = String(input.schoolId || '')
    .trim()
    .toLowerCase();
  const normalizedSchoolName = String(input.schoolName || '')
    .trim()
    .toLowerCase();

  if (
    !PRIVATE_SENTINEL_VALUES.has(normalizedSchoolId) &&
    !normalizedSchoolId.startsWith('private') &&
    !normalizedSchoolId.startsWith('individual')
  ) {
    return 'school';
  }
  if (
    !PRIVATE_SENTINEL_VALUES.has(normalizedSchoolName) &&
    !normalizedSchoolName.includes('private') &&
    !normalizedSchoolName.includes('individual')
  ) {
    return 'school';
  }
  if (input.isSchoolStudent === true) {
    return 'school';
  }
  return 'private';
}

/**
 * Normalizes ISO strings, numbers, Date objects, or Firestore Timestamp-like objects into an ISO string.
 */
export function normalizeTimestampToIso(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString() : null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        if (d instanceof Date && Number.isFinite(d.getTime())) {
          return d.toISOString();
        }
      } catch {
        return null;
      }
    }
    const sec =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
          ? obj._seconds
          : null;
    if (sec !== null && Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return null;
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const rounded = Math.round(seconds);
  if (rounded < 60) {
    return `${rounded}s`;
  }
  const mins = Math.floor(rounded / 60);
  const remSec = rounded % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

/**
 * Formats an exact completion timestamp with BOTH date and exact time (hours:minutes:seconds AM/PM)
 * so tutors can verify precisely when a student finished each level.
 */
export function formatExactCompletionTimestamp(
  iso: string | null | undefined,
  options?: { nowMs?: number; includeSeconds?: boolean; timeZone?: string }
): {
  dateLabel: string;
  timeLabel: string;
  fullLabel: string;
  relativeLabel: string;
} {
  const normalized = normalizeTimestampToIso(iso);
  if (!normalized) {
    return {
      dateLabel: '—',
      timeLabel: '—',
      fullLabel: '—',
      relativeLabel: '',
    };
  }

  const date = new Date(normalized);
  const nowMs = options?.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);
  const includeSeconds = options?.includeSeconds !== false;
  const tzOpt = options?.timeZone ? { timeZone: options.timeZone } : {};

  const sameDayFmt = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...tzOpt,
  });
  const isToday = sameDayFmt.format(date) === sameDayFmt.format(nowDate);
  const yesterdayDate = new Date(nowMs - 86_400_000);
  const isYesterday = sameDayFmt.format(date) === sameDayFmt.format(yesterdayDate);

  const dateLabel = isToday
    ? 'Today'
    : isYesterday
      ? 'Yesterday'
      : new Intl.DateTimeFormat('en-US', {
          month: 'short',
          day: 'numeric',
          year: date.getFullYear() === nowDate.getFullYear() ? undefined : 'numeric',
          ...tzOpt,
        }).format(date);

  const timeLabel = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: true,
    ...tzOpt,
  }).format(date);

  const diffSec = Math.round((nowMs - date.getTime()) / 1000);
  let relativeLabel = '';
  if (diffSec >= 0 && diffSec < 15) {
    relativeLabel = 'Just now';
  } else if (diffSec >= 15 && diffSec < 60) {
    relativeLabel = `${diffSec}s ago`;
  } else if (diffSec >= 60 && diffSec < 3600) {
    relativeLabel = `${Math.floor(diffSec / 60)}m ago`;
  } else if (diffSec >= 3600 && diffSec < 86400) {
    relativeLabel = `${Math.floor(diffSec / 3600)}h ago`;
  } else if (diffSec >= 86400 && diffSec < 7 * 86400) {
    relativeLabel = `${Math.floor(diffSec / 86400)}d ago`;
  }

  return {
    dateLabel,
    timeLabel,
    fullLabel: `${dateLabel} · ${timeLabel}`,
    relativeLabel,
  };
}

export function formatShortLessonLabel(
  lesson: Pick<TutorStudentLessonMetric, 'worldNumber' | 'levelNumber' | 'title'>
): string {
  return `W${lesson.worldNumber}·L${lesson.levelNumber}`;
}

/**
 * Deduplicates and slices document IDs into chunks of at most `chunkSize` (default 30,
 * Firestore's max for `where(documentId(), 'in', chunk)`), optionally capping total IDs
 * so live listeners stay well within Firestore's daily read/listener quotas.
 */
export function chunkIdsForFirestoreInQuery(
  ids: Array<string | null | undefined>,
  options?: { chunkSize?: number; maxIds?: number }
): string[][] {
  const chunkSize = Math.max(1, Math.min(30, options?.chunkSize ?? 30));
  const unique = Array.from(
    new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))
  );
  const bounded =
    options?.maxIds && options.maxIds > 0 ? unique.slice(0, options.maxIds) : unique;
  const chunks: string[][] = [];
  for (let i = 0; i < bounded.length; i += chunkSize) {
    chunks.push(bounded.slice(i, i + chunkSize));
  }
  return chunks;
}

export function buildStudentCodingLabReport(params: {
  learner: TutorAssignedStudentProfile;
  progress: StudentCodingLabProgressSummary | null;
  completedRecords?: StudentLevelCompletionRecord[];
  detailsLoaded?: boolean;
  progressDocId?: string | null;
}): TutorStudentCodingLabReport {
  const { learner, progress } = params;
  const completedRecords = Array.isArray(params.completedRecords) ? params.completedRecords : [];
  const detailsLoaded = Boolean(params.detailsLoaded);
  const totalPublishedLevels = ALL_BUILTIN_CODING_LAB_LEVELS.length;

  const recordById = new Map<string, StudentLevelCompletionRecord>();
  for (const rec of completedRecords) {
    if (!rec?.levelId) continue;
    recordById.set(rec.levelId, rec);
  }

  // Include any completedLevelIds from summary doc so world breakdown & counts stay accurate
  // even before the per-lesson `completedLevels` subcollection is lazily fetched.
  const summaryIds = Array.isArray(progress?.completedLevelIds) ? progress.completedLevelIds : [];
  for (const lid of summaryIds) {
    if (!recordById.has(lid)) {
      const meta = LEVEL_LOOKUP.get(lid);
      recordById.set(lid, {
        levelId: lid,
        levelTitle: meta?.title,
        worldNumber: meta?.worldNumber || 1,
        chapterNumber: meta?.chapterNumber || 1,
        levelNumber: meta?.levelNumber || 1,
        completed: true,
        mastered: false,
        bestStars: 1,
        bestBlocks: 0,
        bestSteps: 0,
        attempts: 1,
        retries: 0,
      });
    }
  }

  const lessons: TutorStudentLessonMetric[] = Array.from(recordById.values())
    .map((rec) => {
      const meta = LEVEL_LOOKUP.get(rec.levelId);
      const worldNumber = Number(rec.worldNumber || meta?.worldNumber || 1);
      const chapterNumber = Number(rec.chapterNumber || meta?.chapterNumber || 1);
      const levelNumber = Number(rec.levelNumber || meta?.levelNumber || 1);
      const attempts = Math.max(1, Number(rec.attempts || 1));
      const retries =
        rec.retries !== undefined && rec.retries !== null && Number.isFinite(Number(rec.retries))
          ? Math.max(0, Math.floor(Number(rec.retries)))
          : Math.max(0, attempts - 1);

      const rawBest = Number(rec.bestDurationSeconds || 0);
      const rawLast = Number(rec.lastDurationSeconds || 0);
      const rawAvg = Number(rec.avgDurationSeconds || 0);
      const bestDurationSeconds =
        Number.isFinite(rawBest) && rawBest > 0 ? Math.round(rawBest) : null;
      const lastDurationSeconds =
        Number.isFinite(rawLast) && rawLast > 0 ? Math.round(rawLast) : null;
      const avgDurationSeconds =
        Number.isFinite(rawAvg) && rawAvg > 0
          ? Math.round(rawAvg)
          : lastDurationSeconds ?? bestDurationSeconds;
      const effectiveDuration = lastDurationSeconds ?? avgDurationSeconds ?? bestDurationSeconds;

      const lastCompletedAt = normalizeTimestampToIso(rec.lastCompletedAt);
      const firstCompletedAt = normalizeTimestampToIso(rec.firstCompletedAt) || lastCompletedAt;

      return {
        levelId: rec.levelId,
        title: String(rec.levelTitle || meta?.title || `World ${worldNumber} Lesson ${levelNumber}`),
        worldNumber,
        worldName: WORLD_NAME_BY_NUMBER.get(worldNumber) || `World ${worldNumber}`,
        chapterNumber,
        levelNumber,
        completed: Boolean(rec.completed),
        mastered: Boolean(rec.mastered || Number(rec.bestStars || 0) >= 2),
        bestStars: Math.max(0, Math.min(3, Number(rec.bestStars || 0))),
        bestBlocks: Math.max(0, Number(rec.bestBlocks || 0)),
        bestSteps: Math.max(0, Number(rec.bestSteps || 0)),
        attempts,
        retries,
        durationSeconds: effectiveDuration,
        bestDurationSeconds,
        avgDurationSeconds,
        firstCompletedAt,
        lastCompletedAt,
      };
    })
    .sort((a, b) => {
      if (a.lastCompletedAt && b.lastCompletedAt) {
        return new Date(b.lastCompletedAt).getTime() - new Date(a.lastCompletedAt).getTime();
      }
      if (a.lastCompletedAt) return -1;
      if (b.lastCompletedAt) return 1;
      if (a.worldNumber !== b.worldNumber) return a.worldNumber - b.worldNumber;
      return a.levelNumber - b.levelNumber;
    });

  const completedLessons = lessons.filter((l) => l.completed);
  const completedCount = Math.max(
    completedLessons.length,
    Number(progress?.completedCount || 0),
    summaryIds.length
  );
  const masteredCount = Math.max(
    completedLessons.filter((l) => l.mastered).length,
    Number(progress?.masteredCount || 0)
  );
  const totalStars = completedLessons.reduce((acc, l) => acc + l.bestStars, 0);

  const totalAttemptsFromLessons = lessons.reduce((acc, l) => acc + l.attempts, 0);
  const totalRetriesFromLessons = lessons.reduce((acc, l) => acc + l.retries, 0);
  const totalAttempts = Math.max(totalAttemptsFromLessons, Number(progress?.totalAttempts || 0));
  const totalRetries = Math.max(totalRetriesFromLessons, Number(progress?.totalRetries || 0));

  const avgRetriesPerLesson =
    completedCount > 0 ? Number((totalRetries / completedCount).toFixed(1)) : 0;

  const firstTryCount = completedLessons.filter((l) => l.retries === 0).length;
  const firstTryPassRate =
    detailsLoaded && completedLessons.length > 0
      ? Math.round((firstTryCount / completedLessons.length) * 100)
      : !detailsLoaded && completedRecords.length > 0 && completedLessons.length > 0
        ? Math.round((firstTryCount / completedLessons.length) * 100)
        : null;

  const timedValues = completedLessons
    .map((l) => l.durationSeconds)
    .filter((v): v is number => v !== null && v > 0);

  const avgDurationSeconds =
    timedValues.length > 0
      ? Math.round(timedValues.reduce((sum, v) => sum + v, 0) / timedValues.length)
      : progress?.avgCompletionSeconds && progress.avgCompletionSeconds > 0
        ? Math.round(progress.avgCompletionSeconds)
        : null;

  const fastestDurationSeconds = timedValues.length > 0 ? Math.min(...timedValues) : null;
  const slowestDurationSeconds = timedValues.length > 0 ? Math.max(...timedValues) : null;

  const unlockedSet = new Set<number>(
    Array.isArray(progress?.unlockedWorlds) && progress.unlockedWorlds.length > 0
      ? progress.unlockedWorlds
      : [1]
  );

  const worldProgress: TutorStudentWorldProgress[] = CODING_LAB_WORLDS.map((w) => {
    const done = completedLessons.filter((l) => l.worldNumber === w.worldNumber).length;
    const total = PUBLISHED_COUNT_BY_WORLD.get(w.worldNumber) || 100;
    return {
      worldNumber: w.worldNumber,
      worldName: w.name,
      completedCount: done,
      totalPublished: total,
      percent: total > 0 ? Math.round((done / total) * 100) : 0,
      unlocked: unlockedSet.has(w.worldNumber),
    };
  });

  const latestLesson = lessons.find((l) => l.lastCompletedAt) || null;
  const summaryLastCompletedAt = normalizeTimestampToIso(progress?.lastCompletedAt);
  const summaryUpdatedAt = normalizeTimestampToIso(progress?.updatedAt);

  const lastCompletedAt =
    latestLesson?.lastCompletedAt && summaryLastCompletedAt
      ? Date.parse(latestLesson.lastCompletedAt) >= Date.parse(summaryLastCompletedAt)
        ? latestLesson.lastCompletedAt
        : summaryLastCompletedAt
      : latestLesson?.lastCompletedAt || summaryLastCompletedAt || summaryUpdatedAt;

  const lastCompletedLevelTitle =
    (progress?.lastCompletedLevelTitle && String(progress.lastCompletedLevelTitle).trim()) ||
    latestLesson?.title ||
    (progress?.lastCompletedLevelId ? LEVEL_LOOKUP.get(progress.lastCompletedLevelId)?.title : null) ||
    null;

  const lastActiveAt = lastCompletedAt || summaryUpdatedAt;

  return {
    learner,
    progressDocId: params.progressDocId ?? progress?.studentUid ?? null,
    detailsLoaded,
    hasActivity: completedCount > 0 || Number(progress?.totalXp || 0) > 0,
    completedCount,
    masteredCount,
    totalPublishedLevels,
    completionPercent:
      totalPublishedLevels > 0 ? Math.round((completedCount / totalPublishedLevels) * 100) : 0,
    totalXp: Number(progress?.totalXp || 0),
    totalStars,
    unlockedWorldsCount: unlockedSet.size,
    currentWorldNumber: Number(progress?.currentWorldNumber || 1),
    totalAttempts,
    totalRetries,
    avgRetriesPerLesson,
    firstTryPassRate,
    avgDurationSeconds,
    fastestDurationSeconds,
    slowestDurationSeconds,
    timedLessonsCount: timedValues.length,
    lastActiveAt,
    lastCompletedAt,
    lastCompletedLevelTitle,
    lessons,
    worldProgress,
  };
}

export function filterTutorStudentReports(
  reports: TutorStudentCodingLabReport[],
  options: {
    category: TutorStudentCategoryFilter;
    searchQuery?: string;
    schoolFilter?: string;
  }
): TutorStudentCodingLabReport[] {
  const q = String(options.searchQuery || '')
    .trim()
    .toLowerCase();
  const school = String(options.schoolFilter || '')
    .trim()
    .toLowerCase();

  return reports.filter((r) => {
    if (options.category !== 'all' && r.learner.learnerCategory !== options.category) {
      return false;
    }
    if (
      school &&
      school !== 'all' &&
      r.learner.schoolName.toLowerCase() !== school &&
      r.learner.schoolId.toLowerCase() !== school
    ) {
      return false;
    }
    if (q) {
      const haystack = [
        r.learner.fullName,
        r.learner.className,
        r.learner.schoolName,
        r.learner.programName,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function summarizeTutorCohort(
  reports: TutorStudentCodingLabReport[]
): TutorCohortCodingLabSummary {
  const totalStudents = reports.length;
  const schoolStudentsCount = reports.filter((r) => r.learner.learnerCategory === 'school').length;
  const privateStudentsCount = reports.filter((r) => r.learner.learnerCategory === 'private').length;
  const activeReports = reports.filter((r) => r.hasActivity);
  const activeStudentsCount = activeReports.length;
  const totalLevelsCleared = reports.reduce((sum, r) => sum + r.completedCount, 0);
  const avgLevelsCompleted =
    totalStudents > 0 ? Number((totalLevelsCleared / totalStudents).toFixed(1)) : 0;

  const timedReports = activeReports.filter(
    (r) => r.avgDurationSeconds !== null && r.avgDurationSeconds > 0
  );
  const avgDurationSeconds =
    timedReports.length > 0
      ? Math.round(
          timedReports.reduce((sum, r) => sum + (r.avgDurationSeconds || 0), 0) /
            timedReports.length
        )
      : null;

  const totalRetries = reports.reduce((sum, r) => sum + r.totalRetries, 0);
  const avgRetriesPerLesson =
    totalLevelsCleared > 0 ? Number((totalRetries / totalLevelsCleared).toFixed(1)) : 0;

  return {
    totalStudents,
    schoolStudentsCount,
    privateStudentsCount,
    activeStudentsCount,
    avgLevelsCompleted,
    avgDurationSeconds,
    avgRetriesPerLesson,
    totalLevelsCleared,
  };
}
