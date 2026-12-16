import type {
  CodingLabLevelDefinition,
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from '../../api/_lib/coding-lab-game/types.ts';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
  LEVELS_PER_CHAPTER,
  PUBLISHED_LEVELS_PER_WORLD,
} from '../../api/_lib/coding-lab-game/curriculum.ts';
import {
  buildStudentCodingLabReport,
  classifyTutorLearnerCategory,
  type TutorAssignedStudentProfile,
  type TutorStudentCodingLabReport,
} from './tutorCodingLabAnalytics.ts';

export type AdminCodingLabSegment = 'school' | 'private_individual' | 'private_parent';

export type AdminCodingLabAudienceFilter =
  | 'all'
  | 'school'
  | 'private_all'
  | 'private_individual'
  | 'private_parent';

export interface AdminCodingLabLearnerProfile extends TutorAssignedStudentProfile {
  segment: AdminCodingLabSegment;
  hasParent: boolean;
  email?: string;
  parentId?: string;
  parentName?: string;
  parentEmail?: string;
  lastActiveAtHint?: string | null;
}

export interface AdminCodingLabReportRecord {
  report: TutorStudentCodingLabReport;
  segment: AdminCodingLabSegment;
  hasParent: boolean;
  email?: string;
  parentId?: string;
  parentName?: string;
  parentEmail?: string;
  activeMonthKeys: string[];
}

export interface AdminCodingLabGameRunMetric {
  runId: string;
  studentUid: string;
  studentName?: string;
  levelId: string;
  levelTitle: string;
  worldNumber: number;
  chapterNumber: number;
  levelNumber: number;
  passed: boolean;
  stars: number;
  durationSeconds: number | null;
  retriesBeforePass: number;
  createdAtIso: string | null;
  dateKey: string | null;
  monthKey: string | null;
}

export interface AdminCodingLabDailyPoint {
  day: number;
  dayLabel: string;
  dateKey: string;
  runs: number;
  passedRuns: number;
  activeLearners: number;
}

export interface AdminCodingLabSegmentBreakdown {
  segment: AdminCodingLabSegment;
  label: string;
  learnersCount: number;
  activeLearnersCount: number;
  monthlyActiveLearnersCount: number;
  levelsCleared: number;
  highestGlobalLevel: number;
}

export interface AdminCodingLabWorldBreakdown {
  worldNumber: number;
  worldName: string;
  learnersReached: number;
  levelsCompletedSum: number;
}

export interface AdminHighestLevelLeader {
  globalLevelNumber: number;
  worldNumber: number;
  chapterNumber: number;
  levelNumber: number;
  levelTitle: string;
  learnerId: string;
  learnerName: string;
  segment: AdminCodingLabSegment;
  completedCount: number;
}

export interface AdminMonthlyCodingLabAnalytics {
  monthKey: string;
  monthLabel: string;
  totalLearners: number;
  allTimeActiveLearners: number;
  monthlyUsageCount: number;
  monthlyPassedRunsCount: number;
  monthlyActiveLearnersCount: number;
  totalLevelsCleared: number;
  avgLevelsCompleted: number;
  avgDurationSeconds: number | null;
  avgRetriesPerLesson: number;
  highestLevelReached: AdminHighestLevelLeader | null;
  dailyActivitySeries: AdminCodingLabDailyPoint[];
  segmentBreakdown: AdminCodingLabSegmentBreakdown[];
  worldDistribution: AdminCodingLabWorldBreakdown[];
  topLearners: AdminCodingLabReportRecord[];
}

const LEVEL_META_BY_ID = new Map<
  string,
  { level: CodingLabLevelDefinition; globalLevelNumber: number }
>();

ALL_BUILTIN_CODING_LAB_LEVELS.forEach((lvl, idx) => {
  LEVEL_META_BY_ID.set(lvl.id, {
    level: lvl,
    globalLevelNumber: idx + 1,
  });
});

const WORLD_NAME_BY_NUMBER = new Map<number, string>();
for (const w of CODING_LAB_WORLDS) {
  WORLD_NAME_BY_NUMBER.set(w.worldNumber, w.name);
}

export function normalizeTimestampToIso(val: unknown): string | null {
  if (!val) return null;
  if (typeof (val as { toDate?: () => Date })?.toDate === 'function') {
    try {
      const d = (val as { toDate: () => Date }).toDate();
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    } catch {
      return null;
    }
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val.trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export function extractDateKeyFromIso(iso: string | null | undefined): string | null {
  if (!iso || typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

export function extractMonthKeyFromIso(iso: string | null | undefined): string | null {
  const dateKey = extractDateKeyFromIso(iso);
  return dateKey ? dateKey.slice(0, 7) : null;
}

export function getMonthDateBounds(monthKey: string): {
  monthKey: string;
  year: number;
  month: number;
  daysInMonth: number;
  label: string;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || '').trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const month = match ? Math.max(1, Math.min(12, Number(match[2]))) : now.getUTCMonth() + 1;
  const normalizedKey = `${year}-${String(month).padStart(2, '0')}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return { monthKey: normalizedKey, year, month, daysInMonth, label };
}

export function getRecentMonthOptions(
  count = 12,
  nowDate = new Date()
): Array<{ monthKey: string; label: string }> {
  const options: Array<{ monthKey: string; label: string }> = [];
  const startYear = nowDate.getUTCFullYear();
  const startMonthIndex = nowDate.getUTCMonth();

  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(startYear, startMonthIndex - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    options.push({ monthKey: key, label });
  }
  return options;
}

export function classifyAdminCodingLabSegment(input: {
  isPrivate?: boolean;
  isSchoolStudent?: boolean;
  schoolId?: string | null;
  schoolName?: string | null;
  registrationType?: string | null;
  studentType?: string | null;
  sourceCollection?: string | null;
  collection?: string | null;
  parentId?: string | null;
  parentUid?: string | null;
  linkedParentId?: string | null;
  parentEmail?: string | null;
  guardianEmail?: string | null;
  managedByParent?: boolean;
}): { segment: AdminCodingLabSegment; hasParent: boolean } {
  const category = classifyTutorLearnerCategory(input);
  const hasParent = Boolean(
    input.managedByParent === true ||
      String(input.parentId || '').trim() ||
      String(input.parentUid || '').trim() ||
      String(input.linkedParentId || '').trim() ||
      String(input.parentEmail || '').trim() ||
      String(input.guardianEmail || '').trim() ||
      ['parent', 'parent_enrolled', 'parent-enrolled'].includes(
        String(input.registrationType || '').trim().toLowerCase()
      )
  );

  if (category === 'school') {
    return { segment: 'school', hasParent };
  }
  return {
    segment: hasParent ? 'private_parent' : 'private_individual',
    hasParent,
  };
}

export function resolveLevelOrdinalInfo(input: {
  levelId?: string | null;
  worldNumber?: number | null;
  chapterNumber?: number | null;
  levelNumber?: number | null;
  levelTitle?: string | null;
}): {
  globalLevelNumber: number;
  worldNumber: number;
  chapterNumber: number;
  levelNumber: number;
  levelTitle: string;
} {
  const id = String(input.levelId || '').trim();
  const meta = id ? LEVEL_META_BY_ID.get(id) : undefined;
  if (meta) {
    return {
      globalLevelNumber: meta.globalLevelNumber,
      worldNumber: meta.level.worldNumber,
      chapterNumber: meta.level.chapterNumber ?? 1,
      levelNumber: meta.level.levelNumber,
      levelTitle: String(input.levelTitle || meta.level.title || id),
    };
  }

  // Fallback for archetype IDs like v2-w2-c3-l4 or custom levels
  const v2Match = /^v2-w(\d+)-c(\d+)-l(\d+)$/i.exec(id);
  const worldNumber = Math.max(
    1,
    Number(input.worldNumber || (v2Match ? Number(v2Match[1]) : 1)) || 1
  );
  const chapterNumber = Math.max(
    1,
    Number(input.chapterNumber || (v2Match ? Number(v2Match[2]) : 1)) || 1
  );
  const levelNumber = Math.max(
    1,
    Number(input.levelNumber || (v2Match ? Number(v2Match[3]) : 1)) || 1
  );
  const globalLevelNumber =
    (worldNumber - 1) * PUBLISHED_LEVELS_PER_WORLD +
    (chapterNumber - 1) * LEVELS_PER_CHAPTER +
    levelNumber;

  return {
    globalLevelNumber,
    worldNumber,
    chapterNumber,
    levelNumber,
    levelTitle: String(input.levelTitle || id || `World ${worldNumber} Level ${levelNumber}`),
  };
}

export function getHighestLevelForReport(
  report: TutorStudentCodingLabReport
): Omit<AdminHighestLevelLeader, 'learnerId' | 'learnerName' | 'segment' | 'completedCount'> | null {
  let best: ReturnType<typeof resolveLevelOrdinalInfo> | null = null;

  for (const lesson of report.lessons) {
    if (!lesson.completed) continue;
    const info = resolveLevelOrdinalInfo({
      levelId: lesson.levelId,
      worldNumber: lesson.worldNumber,
      chapterNumber: lesson.chapterNumber,
      levelNumber: lesson.levelNumber,
      levelTitle: lesson.title,
    });
    if (!best || info.globalLevelNumber > best.globalLevelNumber) {
      best = info;
    }
  }

  if (best) return best;

  if (report.completedCount > 0) {
    const worldNum = Math.max(1, report.currentWorldNumber || 1);
    const estLevelInWorld = Math.max(1, report.completedCount - (worldNum - 1) * PUBLISHED_LEVELS_PER_WORLD);
    return {
      globalLevelNumber: Math.max(report.completedCount, (worldNum - 1) * PUBLISHED_LEVELS_PER_WORLD + estLevelInWorld),
      worldNumber: worldNum,
      chapterNumber: Math.min(10, Math.ceil(estLevelInWorld / LEVELS_PER_CHAPTER)),
      levelNumber: ((estLevelInWorld - 1) % LEVELS_PER_CHAPTER) + 1,
      levelTitle: report.lastCompletedLevelTitle || `Level ${report.completedCount}`,
    };
  }

  return null;
}

export function buildAdminCodingLabReportRecord(params: {
  learner: AdminCodingLabLearnerProfile;
  progress: StudentCodingLabProgressSummary | null;
  completedRecords?: StudentLevelCompletionRecord[];
  detailsLoaded?: boolean;
  progressDocId?: string | null;
  gameRunsForLearner?: AdminCodingLabGameRunMetric[];
}): AdminCodingLabReportRecord {
  const report = buildStudentCodingLabReport({
    learner: params.learner,
    progress: params.progress,
    completedRecords: params.completedRecords,
    detailsLoaded: params.detailsLoaded,
    progressDocId: params.progressDocId,
  });

  const monthSet = new Set<string>();
  const lastCompletedMonth = extractMonthKeyFromIso(report.lastCompletedAt);
  const lastActiveMonth = extractMonthKeyFromIso(report.lastActiveAt);
  if (lastCompletedMonth) monthSet.add(lastCompletedMonth);
  if (lastActiveMonth) monthSet.add(lastActiveMonth);

  for (const run of params.gameRunsForLearner || []) {
    if (run.monthKey) monthSet.add(run.monthKey);
  }

  return {
    report,
    segment: params.learner.segment,
    hasParent: params.learner.hasParent,
    email: params.learner.email,
    parentId: params.learner.parentId,
    parentName: params.learner.parentName,
    parentEmail: params.learner.parentEmail,
    activeMonthKeys: Array.from(monthSet).sort(),
  };
}

export function filterAdminCodingLabReports(
  records: AdminCodingLabReportRecord[],
  filters: {
    audience: AdminCodingLabAudienceFilter;
    schoolFilter?: string;
    searchQuery?: string;
  }
): AdminCodingLabReportRecord[] {
  const school = String(filters.schoolFilter || 'all').trim().toLowerCase();
  const q = String(filters.searchQuery || '').trim().toLowerCase();

  return records.filter((rec) => {
    if (filters.audience === 'school' && rec.segment !== 'school') return false;
    if (filters.audience === 'private_all' && rec.segment === 'school') return false;
    if (filters.audience === 'private_individual' && rec.segment !== 'private_individual') {
      return false;
    }
    if (filters.audience === 'private_parent' && rec.segment !== 'private_parent') return false;

    if (school && school !== 'all') {
      const sId = rec.report.learner.schoolId.toLowerCase();
      const sName = rec.report.learner.schoolName.toLowerCase();
      if (sId !== school && sName !== school) return false;
    }

    if (q) {
      const haystack = [
        rec.report.learner.fullName,
        rec.email,
        rec.report.learner.schoolName,
        rec.report.learner.className,
        rec.report.learner.programName,
        rec.parentName,
        rec.parentEmail,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function computeAdminMonthlyCodingLabAnalytics(params: {
  records: AdminCodingLabReportRecord[];
  gameRuns: AdminCodingLabGameRunMetric[];
  monthKey: string;
}): AdminMonthlyCodingLabAnalytics {
  const { monthKey: normalizedMonthKey, daysInMonth, label: monthLabel } = getMonthDateBounds(
    params.monthKey
  );

  // Map every candidate ID (uid & docId) -> filtered report record so only runs for visible cohort count
  const recordByCandidateId = new Map<string, AdminCodingLabReportRecord>();
  for (const rec of params.records) {
    if (rec.report.learner.uid) recordByCandidateId.set(rec.report.learner.uid, rec);
    if (rec.report.learner.id) recordByCandidateId.set(rec.report.learner.id, rec);
    if (rec.report.progressDocId) recordByCandidateId.set(rec.report.progressDocId, rec);
  }

  // Initialize every day of the selected month
  const dayBuckets = new Map<
    string,
    { runs: number; passedRuns: number; learners: Set<string> }
  >();
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dk = `${normalizedMonthKey}-${String(d).padStart(2, '0')}`;
    dayBuckets.set(dk, { runs: 0, passedRuns: 0, learners: new Set() });
  }

  const monthRuns = params.gameRuns.filter(
    (run) => run.monthKey === normalizedMonthKey && recordByCandidateId.has(run.studentUid)
  );

  const monthlyActiveLearnerIds = new Set<string>();
  let monthlyPassedRunsCount = 0;

  for (const run of monthRuns) {
    const rec = recordByCandidateId.get(run.studentUid)!;
    const canonicalLearnerId = rec.report.learner.id;
    monthlyActiveLearnerIds.add(canonicalLearnerId);
    if (run.passed) monthlyPassedRunsCount += 1;

    if (run.dateKey && dayBuckets.has(run.dateKey)) {
      const bucket = dayBuckets.get(run.dateKey)!;
      bucket.runs += 1;
      if (run.passed) bucket.passedRuns += 1;
      bucket.learners.add(canonicalLearnerId);
    }
  }

  // Also capture learners whose `lastCompletedAt` or `lastActiveAt` fell in the selected month
  // even when their individual `codingLabGameRuns` were older than the bounded run window or recorded offline.
  let fallbackUsageAdditions = 0;
  for (const rec of params.records) {
    const canonicalId = rec.report.learner.id;
    if (monthlyActiveLearnerIds.has(canonicalId)) continue;
    const completedDate = extractDateKeyFromIso(rec.report.lastCompletedAt);
    const activeDate = extractDateKeyFromIso(rec.report.lastActiveAt);
    const candidateDate =
      (completedDate && completedDate.startsWith(normalizedMonthKey) ? completedDate : null) ||
      (activeDate && activeDate.startsWith(normalizedMonthKey) ? activeDate : null);

    if (candidateDate && rec.report.hasActivity) {
      monthlyActiveLearnerIds.add(canonicalId);
      fallbackUsageAdditions += 1;
      const bucket = dayBuckets.get(candidateDate);
      if (bucket) {
        bucket.runs += 1;
        if (completedDate === candidateDate) {
          bucket.passedRuns += 1;
          monthlyPassedRunsCount += 1;
        }
        bucket.learners.add(canonicalId);
      }
    }
  }

  const dailyActivitySeries: AdminCodingLabDailyPoint[] = Array.from(dayBuckets.entries()).map(
    ([dateKey, bucket], index) => ({
      day: index + 1,
      dayLabel: String(index + 1),
      dateKey,
      runs: bucket.runs,
      passedRuns: bucket.passedRuns,
      activeLearners: bucket.learners.size,
    })
  );

  const totalLearners = params.records.length;
  const activeRecords = params.records.filter((r) => r.report.hasActivity);
  const totalLevelsCleared = params.records.reduce((sum, r) => sum + r.report.completedCount, 0);
  const avgLevelsCompleted =
    totalLearners > 0 ? Number((totalLevelsCleared / totalLearners).toFixed(1)) : 0;

  const timedRecords = activeRecords.filter(
    (r) => r.report.avgDurationSeconds !== null && r.report.avgDurationSeconds > 0
  );
  const avgDurationSeconds =
    timedRecords.length > 0
      ? Math.round(
          timedRecords.reduce((sum, r) => sum + (r.report.avgDurationSeconds || 0), 0) /
            timedRecords.length
        )
      : null;

  const totalRetries = params.records.reduce((sum, r) => sum + r.report.totalRetries, 0);
  const avgRetriesPerLesson =
    totalLevelsCleared > 0 ? Number((totalRetries / totalLevelsCleared).toFixed(1)) : 0;

  // Highest level reached across the filtered cohort
  let highestLevelReached: AdminHighestLevelLeader | null = null;
  for (const rec of params.records) {
    const info = getHighestLevelForReport(rec.report);
    if (!info) continue;
    if (
      !highestLevelReached ||
      info.globalLevelNumber > highestLevelReached.globalLevelNumber ||
      (info.globalLevelNumber === highestLevelReached.globalLevelNumber &&
        rec.report.completedCount > highestLevelReached.completedCount)
    ) {
      highestLevelReached = {
        ...info,
        learnerId: rec.report.learner.id,
        learnerName: rec.report.learner.fullName,
        segment: rec.segment,
        completedCount: rec.report.completedCount,
      };
    }
  }

  // Cohort breakdown across the 3 main segments
  const segmentDefs: Array<{ segment: AdminCodingLabSegment; label: string }> = [
    { segment: 'school', label: 'School Learners' },
    { segment: 'private_individual', label: 'Individual Private' },
    { segment: 'private_parent', label: 'Parent-Linked Private' },
  ];

  const segmentBreakdown: AdminCodingLabSegmentBreakdown[] = segmentDefs.map((def) => {
    const subset = params.records.filter((r) => r.segment === def.segment);
    let maxGlobal = 0;
    let levelsSum = 0;
    let allTimeActive = 0;
    let monthlyActive = 0;

    for (const r of subset) {
      levelsSum += r.report.completedCount;
      if (r.report.hasActivity) allTimeActive += 1;
      if (monthlyActiveLearnerIds.has(r.report.learner.id)) monthlyActive += 1;
      const top = getHighestLevelForReport(r.report);
      if (top && top.globalLevelNumber > maxGlobal) {
        maxGlobal = top.globalLevelNumber;
      }
    }

    return {
      segment: def.segment,
      label: def.label,
      learnersCount: subset.length,
      activeLearnersCount: allTimeActive,
      monthlyActiveLearnersCount: monthlyActive,
      levelsCleared: levelsSum,
      highestGlobalLevel: maxGlobal,
    };
  });

  // World distribution across all worlds (up to 10)
  const worldMap = new Map<number, { learnersReached: number; levelsCompletedSum: number }>();
  for (const w of CODING_LAB_WORLDS) {
    worldMap.set(w.worldNumber, { learnersReached: 0, levelsCompletedSum: 0 });
  }
  for (const rec of params.records) {
    for (const wp of rec.report.worldProgress) {
      const bucket = worldMap.get(wp.worldNumber);
      if (!bucket) continue;
      if (wp.completedCount > 0 || wp.unlocked) {
        if (wp.completedCount > 0) bucket.learnersReached += 1;
        bucket.levelsCompletedSum += wp.completedCount;
      }
    }
  }

  const worldDistribution: AdminCodingLabWorldBreakdown[] = CODING_LAB_WORLDS.map((w) => {
    const bucket = worldMap.get(w.worldNumber) || { learnersReached: 0, levelsCompletedSum: 0 };
    return {
      worldNumber: w.worldNumber,
      worldName: WORLD_NAME_BY_NUMBER.get(w.worldNumber) || `World ${w.worldNumber}`,
      learnersReached: bucket.learnersReached,
      levelsCompletedSum: bucket.levelsCompletedSum,
    };
  });

  const topLearners = [...params.records]
    .sort((a, b) => {
      if (b.report.completedCount !== a.report.completedCount) {
        return b.report.completedCount - a.report.completedCount;
      }
      return b.report.totalXp - a.report.totalXp;
    })
    .slice(0, 12);

  return {
    monthKey: normalizedMonthKey,
    monthLabel,
    totalLearners,
    allTimeActiveLearners: activeRecords.length,
    monthlyUsageCount: monthRuns.length + fallbackUsageAdditions,
    monthlyPassedRunsCount,
    monthlyActiveLearnersCount: monthlyActiveLearnerIds.size,
    totalLevelsCleared,
    avgLevelsCompleted,
    avgDurationSeconds,
    avgRetriesPerLesson,
    highestLevelReached,
    dailyActivitySeries,
    segmentBreakdown,
    worldDistribution,
    topLearners,
  };
}
