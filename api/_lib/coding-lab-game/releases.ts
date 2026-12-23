/**
 * Curriculum Release Manifest, Safe Student Progress Migration & Updated-Level Replay Logic
 * for Jaystarbliss Coding Lab (Release 3.0 — Multi-World Adventure).
 *
 * Core Guarantees:
 * - Zero data loss: every completed level, XP point, unlocked world, badge/mastery record,
 *   legacy historical completion, attempt counter, and saved project is strictly preserved.
 * - Idempotent migration: running migration 1 time or 100 times produces identical output.
 * - Fair progression: updated-level replay lets returning students enjoy upgraded 3D worlds
 *   while retaining historical completion and NEVER awarding duplicate first-completion XP.
 * - Cross-device once-per-release notification tracking via persisted release version fields.
 */

import type {
  CurriculumReleaseHighlight,
  CurriculumReleaseManifest,
  LegacyLevelEquivalence,
  StudentCodingLabProgressSummary,
  StudentPortfolioVersion,
  UpdatedLevelReplayRecord,
} from './types.ts';

export const ACTIVE_CURRICULUM_RELEASE_ID = '3.0';

export const LEGACY_LEVEL_EQUIVALENCE_MAP: LegacyLevelEquivalence[] = [
  { legacyLevelId: 'w1-l1', activeLevelId: 'w1-l1', worldNumber: 1, reason: 'Upgraded to 3D Explorer Launchpad coastal trail with animated composite hero' },
  { legacyLevelId: 'w1-l2', activeLevelId: 'w1-l2', worldNumber: 1, reason: 'Upgraded to Explorer Launchpad turning plaza' },
  { legacyLevelId: 'w2-l1', activeLevelId: 'w2-l1', worldNumber: 2, reason: 'Upgraded to Skybound Rescue bird-flight and nest delivery mission' },
  { legacyLevelId: 'w3-l1', activeLevelId: 'w3-l1', worldNumber: 3, reason: 'Upgraded to Rocket Frontier orbital flight engine with fuel & altitude' },
  { legacyLevelId: 'w4-l1', activeLevelId: 'w4-l1', worldNumber: 4, reason: 'Upgraded to Pattern Planet tile-stamping & symmetry matching engine' },
  { legacyLevelId: 'w5-l1', activeLevelId: 'w5-l1', worldNumber: 5, reason: 'Upgraded to Builder Bay bridge & structural load-test construction engine' },
  { legacyLevelId: 'w6-l1', activeLevelId: 'w6-l1', worldNumber: 6, reason: 'Upgraded to Logic Wilds emerald sanctuary sensor mission' },
  { legacyLevelId: 'w7-l1', activeLevelId: 'w7-l1', worldNumber: 7, reason: 'Upgraded to Factory Frontier conveyor sorting & gate automation engine' },
  { legacyLevelId: 'w8-l1', activeLevelId: 'w8-l1', worldNumber: 8, reason: 'Upgraded to Function City reusable modular automation & routine missions' },
  { legacyLevelId: 'w9-l1', activeLevelId: 'w9-l1', worldNumber: 9, reason: 'Upgraded to Debugging District multi-engine fault diagnostics' },
  { legacyLevelId: 'w10-l1', activeLevelId: 'w10-l1', worldNumber: 10, reason: 'Upgraded to Creator Universe interactive Arcade & Game Creator Studio' },
];

export const ACTIVE_CURRICULUM_RELEASE_MANIFEST: CurriculumReleaseManifest = {
  releaseId: ACTIVE_CURRICULUM_RELEASE_ID,
  displayName: 'Coding Lab 3.0 — Multi-World 3D Adventure',
  releasedAt: '2026-12-22',
  summary:
    'Every world now features its own 3D environment, animated composite character, 5-Act story journey, and specialized gameplay mechanics — while preserving 100% of your completed missions, XP, and unlocked worlds.',
  changedWorldNumbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  featuredUpdatedLevelIds: ['w1-l1', 'w2-l1', 'w3-l1', 'w4-l1', 'w5-l1', 'w7-l1', 'w10-l1'],
  highlights: [
    {
      id: 'rel3-skybound-bird',
      worldNumber: 2,
      engineType: 'navigation',
      title: 'Skybound Rescue Bird Missions',
      description: 'Guide an animated 3D sky bird through forest canopies, swoop to collect twigs and rescue chicks, and deliver them safely to the nest.',
      sampleLevelId: 'w2-l1',
    },
    {
      id: 'rel3-rocket-frontier',
      worldNumber: 3,
      engineType: 'flight',
      title: 'Rocket Frontier Spaceflight Engine',
      description: 'Pilot a 3D star rocket with real thrust, fuel cells, altitude changes, asteroid avoidance, and orbital pad landings.',
      sampleLevelId: 'w3-l1',
    },
    {
      id: 'rel3-pattern-planet',
      worldNumber: 4,
      engineType: 'pattern',
      title: 'Pattern Planet Mosaic Studio',
      description: 'Program color brushes, symmetry stamps, and geometric sequences on an interactive 3D mosaic board.',
      sampleLevelId: 'w4-l1',
    },
    {
      id: 'rel3-builders-bay',
      worldNumber: 5,
      engineType: 'construction',
      title: "Builder's Bay Engineering & Load Tests",
      description: 'Operate a 3D builder mech to place pillars, beams, and bridge decks over coastal canyons — then run a real structural load test.',
      sampleLevelId: 'w5-l1',
    },
    {
      id: 'rel3-factory-frontier',
      worldNumber: 7,
      engineType: 'automation',
      title: 'Factory Frontier Conveyor Automation',
      description: 'Control conveyor belts, color sensors, processing machines, and diverter gates to sort packages with zero misroutes.',
      sampleLevelId: 'w7-l1',
    },
    {
      id: 'rel3-creator-universe',
      worldNumber: 10,
      engineType: 'creator',
      title: 'Creator Universe Arcade & Game Portfolio',
      description: 'Program playable event-driven arcade games with live controls, design original projects, and save versioned creations to your portfolio.',
      sampleLevelId: 'w10-l1',
    },
  ],
  legacyEquivalences: LEGACY_LEVEL_EQUIVALENCE_MAP,
};

export interface ReleaseUpdateRelevance {
  shouldShowNotification: boolean;
  manifest: CurriculumReleaseManifest;
  completedUpdatedLevelIds: string[];
  recommendedReplayLevelId: string | null;
  relevantHighlights: CurriculumReleaseHighlight[];
}

/**
 * Returns true if the student has not yet seen, dismissed, or explored the active release.
 * Only notifies returning students (students with existing progress or legacy completions)
 * OR first-time returning accounts from an older release version.
 */
export function hasUnseenCurriculumRelease(
  progress: StudentCodingLabProgressSummary | null | undefined,
  manifest: CurriculumReleaseManifest = ACTIVE_CURRICULUM_RELEASE_MANIFEST
): boolean {
  if (!progress) return false;
  const hasExistingProgress =
    (progress.completedLevelIds?.length || 0) > 0 ||
    (progress.legacyCompletedLevelIds?.length || 0) > 0 ||
    (progress.totalXp || 0) > 0;
  if (!hasExistingProgress) return false;

  if (progress.lastSeenReleaseVersion === manifest.releaseId) return false;
  if (progress.dismissedReleaseVersions?.includes(manifest.releaseId)) return false;
  if (progress.exploredReleaseVersions?.includes(manifest.releaseId)) return false;
  return true;
}

/**
 * Computes personalised release details showing which of the student's previously
 * completed levels received upgraded 3D worlds or mechanics and suggesting a safe replay.
 */
export function getRelevantReleaseUpdatesForStudent(
  progress: StudentCodingLabProgressSummary | null | undefined,
  manifest: CurriculumReleaseManifest = ACTIVE_CURRICULUM_RELEASE_MANIFEST
): ReleaseUpdateRelevance {
  const completedSet = new Set(progress?.completedLevelIds || []);
  const unlockedWorlds = new Set(progress?.unlockedWorlds || [1]);

  const completedUpdatedLevelIds = manifest.featuredUpdatedLevelIds.filter((id) =>
    completedSet.has(id)
  );

  // Pick a relevant updated level the student can immediately try:
  // 1. Prefer a featured updated level they already completed (true Replay Updated Level flow)
  // 2. Otherwise pick the first featured updated level in an unlocked world
  const recommendedReplayLevelId =
    completedUpdatedLevelIds[0] ||
    manifest.featuredUpdatedLevelIds.find((id) => {
      const match = /^w(\d+)-/.exec(id);
      const wNum = match ? Number(match[1]) : 1;
      return unlockedWorlds.has(wNum);
    }) ||
    'w1-l1';

  const relevantHighlights = manifest.highlights.filter(
    (h) => !h.worldNumber || unlockedWorlds.has(h.worldNumber) || h.worldNumber <= 5
  );

  return {
    shouldShowNotification: hasUnseenCurriculumRelease(progress, manifest),
    manifest,
    completedUpdatedLevelIds,
    recommendedReplayLevelId,
    relevantHighlights:
      relevantHighlights.length > 0 ? relevantHighlights : manifest.highlights.slice(0, 4),
  };
}

/**
 * Pure, immutable state update when a student interacts with the Coding Lab update notice.
 */
export function applyReleaseNotificationAction(
  progress: StudentCodingLabProgressSummary,
  action:
    | 'seen'
    | 'dismissed'
    | 'explored'
    | 'explore_updates'
    | 'try_updated_level'
    | 'continue_learning'
    | 'maybe_later',
  releaseId: string = ACTIVE_CURRICULUM_RELEASE_ID
): StudentCodingLabProgressSummary {
  const dismissed = new Set(progress.dismissedReleaseVersions || []);
  const explored = new Set(progress.exploredReleaseVersions || []);

  if (action === 'dismissed' || action === 'maybe_later' || action === 'continue_learning') {
    dismissed.add(releaseId);
  } else if (action === 'explored' || action === 'explore_updates' || action === 'try_updated_level') {
    explored.add(releaseId);
    dismissed.add(releaseId);
  }

  return {
    ...progress,
    curriculumReleaseVersion: releaseId,
    lastSeenReleaseVersion: releaseId,
    dismissedReleaseVersions: Array.from(dismissed),
    exploredReleaseVersions: Array.from(explored),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Records a student replaying an updated level after already completing it previously.
 * Strictly preserves historical completion and NEVER awards duplicate XP.
 */
export function recordUpdatedLevelReplayInProgress(
  progress: StudentCodingLabProgressSummary,
  levelId: string,
  stars: number,
  releaseId: string = ACTIVE_CURRICULUM_RELEASE_ID
): StudentCodingLabProgressSummary {
  const existingMap = { ...(progress.updatedLevelReplays || {}) };
  const prev = existingMap[levelId];
  const nowIso = new Date().toISOString();

  const nextRecord: UpdatedLevelReplayRecord = {
    levelId,
    releaseId,
    replayedAt: nowIso,
    bestReplayStars: Math.max(prev?.bestReplayStars || 0, Math.max(0, Math.min(3, stars))),
    replayCount: (prev?.replayCount || 0) + 1,
  };
  existingMap[levelId] = nextRecord;

  const replayedIds = Array.from(new Set([...(progress.replayedUpdatedLevelIds || []), levelId]));

  return {
    ...progress,
    replayedUpdatedLevelIds: replayedIds,
    updatedLevelReplays: existingMap,
    updatedAt: nowIso,
  };
}

export interface ProgressMigrationDryRunEntry {
  studentUid: string;
  changed: boolean;
  preservedCompletedCount: number;
  preservedLegacyCount: number;
  preservedTotalXp: number;
  preservedUnlockedWorlds: number[];
  preservedPortfolioCount: number;
  warnings: string[];
}

export interface ProgressMigrationDryRunReport {
  releaseId: string;
  checkedCount: number;
  changedCount: number;
  zeroDataLossVerified: boolean;
  entries: ProgressMigrationDryRunEntry[];
}

/**
 * Safe, idempotent migration helper for upgrading student progress records to Release 3.0.
 * Never deletes completed levels, legacy IDs, XP, unlocked worlds, mastered concepts,
 * attempt statistics, or saved portfolio projects.
 */
export function migrateStudentProgressToRelease3(
  raw: StudentCodingLabProgressSummary
): { progress: StudentCodingLabProgressSummary; changed: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const completedInput = Array.isArray(raw.completedLevelIds) ? raw.completedLevelIds : [];
  const legacyInput = Array.isArray(raw.legacyCompletedLevelIds) ? raw.legacyCompletedLevelIds : [];

  const dedupedCompleted = Array.from(new Set(completedInput.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  const dedupedLegacy = Array.from(new Set(legacyInput.filter((id) => typeof id === 'string' && id.trim().length > 0)));

  const unlockedSet = new Set<number>([1]);
  for (const w of raw.unlockedWorlds || []) {
    if (Number.isInteger(w) && w >= 1 && w <= 10) unlockedSet.add(w);
  }
  const normalizedUnlocked = Array.from(unlockedSet).sort((a, b) => a - b);

  const totalXp = Math.max(0, Number(raw.totalXp || 0));
  const completedCount = Math.max(dedupedCompleted.length, Number(raw.completedCount || 0));
  if (Number(raw.completedCount || 0) > dedupedCompleted.length) {
    warnings.push(
      `Historical completedCount (${raw.completedCount}) exceeded completedLevelIds length (${dedupedCompleted.length}); preserved maximum count safely.`
    );
  }

  const nextReleaseVersion = raw.curriculumReleaseVersion || ACTIVE_CURRICULUM_RELEASE_ID;
  const changed =
    raw.curriculumReleaseVersion !== ACTIVE_CURRICULUM_RELEASE_ID ||
    dedupedCompleted.length !== completedInput.length ||
    dedupedLegacy.length !== legacyInput.length ||
    normalizedUnlocked.length !== (raw.unlockedWorlds?.length || 0);

  const migrated: StudentCodingLabProgressSummary = {
    ...raw,
    curriculumReleaseVersion: nextReleaseVersion === ACTIVE_CURRICULUM_RELEASE_ID ? nextReleaseVersion : ACTIVE_CURRICULUM_RELEASE_ID,
    totalXp,
    completedCount,
    completedLevelIds: dedupedCompleted,
    legacyCompletedLevelIds: dedupedLegacy,
    unlockedWorlds: normalizedUnlocked,
    currentWorldNumber: Math.max(1, Math.min(10, Number(raw.currentWorldNumber || normalizedUnlocked[normalizedUnlocked.length - 1] || 1))),
    masteredConcepts: Array.isArray(raw.masteredConcepts) ? Array.from(new Set(raw.masteredConcepts)) : [],
    activeLearningPathIds: Array.isArray(raw.activeLearningPathIds) ? Array.from(new Set(raw.activeLearningPathIds)) : [],
    dismissedReleaseVersions: Array.isArray(raw.dismissedReleaseVersions)
      ? Array.from(new Set(raw.dismissedReleaseVersions))
      : [],
    exploredReleaseVersions: Array.isArray(raw.exploredReleaseVersions)
      ? Array.from(new Set(raw.exploredReleaseVersions))
      : [],
    replayedUpdatedLevelIds: Array.isArray(raw.replayedUpdatedLevelIds)
      ? Array.from(new Set(raw.replayedUpdatedLevelIds))
      : [],
    updatedLevelReplays: raw.updatedLevelReplays || {},
    portfolioProjects: Array.isArray(raw.portfolioProjects) ? raw.portfolioProjects : [],
  };

  return { progress: migrated, changed, warnings };
}

/**
 * Runs a non-mutating dry-run migration check over a batch of student progress records
 * and asserts zero data loss across every single record.
 */
export function dryRunProgressMigration(
  records: StudentCodingLabProgressSummary[]
): ProgressMigrationDryRunReport {
  const entries: ProgressMigrationDryRunEntry[] = [];
  let changedCount = 0;
  let zeroDataLossVerified = true;

  for (const record of records) {
    const beforeCompleted = new Set(record.completedLevelIds || []);
    const beforeLegacy = new Set(record.legacyCompletedLevelIds || []);
    const beforeXp = Number(record.totalXp || 0);
    const beforeUnlocked = new Set(record.unlockedWorlds || [1]);
    const beforePortfolioCount = (record.portfolioProjects || []).length;

    const { progress: after, changed, warnings } = migrateStudentProgressToRelease3(record);
    if (changed) changedCount += 1;

    const afterCompleted = new Set(after.completedLevelIds);
    const afterLegacy = new Set(after.legacyCompletedLevelIds || []);
    const afterUnlocked = new Set(after.unlockedWorlds);

    for (const id of beforeCompleted) {
      if (!afterCompleted.has(id)) {
        zeroDataLossVerified = false;
        warnings.push(`DATA LOSS: completedLevelId ${id} missing after migration.`);
      }
    }
    for (const id of beforeLegacy) {
      if (!afterLegacy.has(id)) {
        zeroDataLossVerified = false;
        warnings.push(`DATA LOSS: legacyCompletedLevelId ${id} missing after migration.`);
      }
    }
    if (after.totalXp < beforeXp) {
      zeroDataLossVerified = false;
      warnings.push(`DATA LOSS: totalXp decreased from ${beforeXp} to ${after.totalXp}.`);
    }
    for (const w of beforeUnlocked) {
      if (w >= 1 && w <= 10 && !afterUnlocked.has(w)) {
        zeroDataLossVerified = false;
        warnings.push(`DATA LOSS: unlocked world ${w} missing after migration.`);
      }
    }
    if ((after.portfolioProjects || []).length < beforePortfolioCount) {
      zeroDataLossVerified = false;
      warnings.push(`DATA LOSS: portfolio projects decreased.`);
    }

    entries.push({
      studentUid: record.studentUid,
      changed,
      preservedCompletedCount: after.completedLevelIds.length,
      preservedLegacyCount: (after.legacyCompletedLevelIds || []).length,
      preservedTotalXp: after.totalXp,
      preservedUnlockedWorlds: after.unlockedWorlds,
      preservedPortfolioCount: (after.portfolioProjects || []).length,
      warnings,
    });
  }

  return {
    releaseId: ACTIVE_CURRICULUM_RELEASE_ID,
    checkedCount: records.length,
    changedCount,
    zeroDataLossVerified,
    entries,
  };
}

export interface PortfolioVersionDiffSummary {
  versionA: StudentPortfolioVersion;
  versionB: StudentPortfolioVersion;
  blockDelta: number;
  codeLinesA: number;
  codeLinesB: number;
  playtestStatusChanged: boolean;
  summary: string;
}

export function comparePortfolioVersions(
  vA: StudentPortfolioVersion,
  vB: StudentPortfolioVersion
): PortfolioVersionDiffSummary {
  const blockDelta = (vB.blockCount || 0) - (vA.blockCount || 0);
  const codeLinesA = (vA.sourceCode || '').split('\n').filter((l) => l.trim()).length;
  const codeLinesB = (vB.sourceCode || '').split('\n').filter((l) => l.trim()).length;
  const playtestStatusChanged = Boolean(vA.passedPlaytest) !== Boolean(vB.passedPlaytest);

  const parts: string[] = [];
  if (blockDelta > 0) parts.push(`+${blockDelta} blocks`);
  else if (blockDelta < 0) parts.push(`${blockDelta} blocks`);
  else parts.push('same block count');

  if (playtestStatusChanged) {
    parts.push(vB.passedPlaytest ? 'now passes playtest' : 'playtest needs fixes');
  } else {
    parts.push(vB.passedPlaytest ? 'both versions pass playtest' : 'draft iteration');
  }

  return {
    versionA: vA,
    versionB: vB,
    blockDelta,
    codeLinesA,
    codeLinesB,
    playtestStatusChanged,
    summary: parts.join(' · '),
  };
}
