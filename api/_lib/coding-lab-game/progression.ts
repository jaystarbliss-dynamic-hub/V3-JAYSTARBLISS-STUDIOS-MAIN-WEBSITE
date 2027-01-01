/**
 * Mastery-Based Progression, Calibrated XP, Smart Recommendations & Safe Legacy Migration
 * for Jaystarbliss Studios Coding Lab (v2.0-progressive).
 */

import { ACTIVE_CURRICULUM_VERSION, LEGACY_CURRICULUM_VERSION } from './chapters.ts';
import { evaluateChallengeComplexity, scoreToDifficultyTier } from './complexity.ts';
import type {
  CodingLabLevelDefinition,
  CodingLabWorldDefinition,
  ConceptMasteryProgress,
  DifficultyTier,
  ExecutionResult,
  LegacyProgressMigrationReport,
  RecommendedNextMission,
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from './types.ts';
import { computeCanonicalGameplayFingerprint } from './validator.ts';

export interface WorldProgressionStats {
  publishedCount: number;
  completedCount: number;
  masteredCount: number;
  masteryCompleted: number;
  masteryRequiredTotal: number;
  chaptersCompleted: number;
  totalChapters: number;
  requiredToUnlockNext: number;
  remainingToUnlockNext: number;
  unlocked: boolean;
}

export interface ComputedProgressionState {
  curriculumVersion: string;
  activePublishedCount: number;
  curriculumCapacity: number;
  unlockedWorlds: number[];
  masteredConcepts: string[];
  conceptProgress: ConceptMasteryProgress[];
  completedChapterIds: string[];
  masteredCount: number;
  highestDifficultyReached: DifficultyTier;
  highestComplexityScore: number;
  recommendedNextMission: RecommendedNextMission | null;
  worldStats: Record<number, WorldProgressionStats>;
}

/**
 * Calculates XP awarded for a verified run.
 * - First completion awards the challenge's complexity-calibrated `xpReward`.
 * - Repeat completions award `0` duplicate first-completion XP (preventing XP farming).
 */
export function calculateEarnedXpForRun(
  level: CodingLabLevelDefinition,
  alreadyCompleted: boolean,
  execution: Pick<ExecutionResult, 'passed' | 'stars'>
): number {
  if (!execution.passed) return 0;
  if (alreadyCompleted) return 0;
  const base = Number.isFinite(level.xpReward) && level.xpReward > 0 ? Math.round(level.xpReward) : 60;
  return base;
}

/**
 * Computes honest, mastery-based progression across worlds, chapters, concepts, and
 * recommended next missions from verified completions.
 *
 * Concept mastery requires demonstrating a concept across:
 *   - >= 2 distinct challenge archetypes, AND
 *   - >= 2 distinct canonical gameplay layouts (fingerprints)
 * so repeated/cloned challenges NEVER falsely trigger mastery.
 */
export function computeProgressionStateFromCatalog(params: {
  worlds: CodingLabWorldDefinition[];
  levelsByWorld: (worldNumber: number) => CodingLabLevelDefinition[];
  completedLevelIds: string[];
  completionRecords?: Record<string, Partial<StudentLevelCompletionRecord>>;
  assignedChallengeIds?: string[];
  totalCapacity?: number;
}): ComputedProgressionState {
  const {
    worlds,
    levelsByWorld,
    completedLevelIds,
    completionRecords = {},
    assignedChallengeIds = [],
    totalCapacity = 3000,
  } = params;

  const doneSet = new Set(completedLevelIds);
  const unlockedWorlds: number[] = [1];
  const worldStats: Record<number, WorldProgressionStats> = {};
  const completedChapterIds: string[] = [];

  // Track concept mastery strictly across distinct archetypes AND distinct canonical fingerprints
  const conceptEvidence = new Map<
    string,
    {
      demonstratedCount: number;
      archetypes: Set<string>;
      fingerprints: Set<string>;
    }
  >();

  let activePublishedCount = 0;
  let masteredCount = 0;
  let highestComplexityScore = 0;
  const allPublishedById = new Map<string, CodingLabLevelDefinition>();

  for (const world of worlds) {
    const worldLevels = levelsByWorld(world.worldNumber).filter(
      (l) => l.published && l.publicationStatus !== 'archived'
    );
    activePublishedCount += worldLevels.length;

    const completed = worldLevels.filter((l) => doneSet.has(l.id));
    const masteryLevels = worldLevels.filter((l) => l.masteryRequired);
    const masteryCompleted = masteryLevels.filter((l) => doneSet.has(l.id)).length;

    let worldMasteredCount = 0;
    for (const lvl of worldLevels) {
      allPublishedById.set(lvl.id, lvl);
    }

    for (const lvl of completed) {
      const rec = completionRecords[lvl.id];
      const isMastered = rec ? (rec.bestStars ?? 2) >= 2 || Boolean(rec.mastered) : true;
      if (isMastered) {
        masteredCount += 1;
        worldMasteredCount += 1;
      }

      const cScore = lvl.complexityScore ?? evaluateChallengeComplexity(lvl).score;
      if (cScore > highestComplexityScore) {
        highestComplexityScore = cScore;
      }

      const fp = lvl.canonicalFingerprint || computeCanonicalGameplayFingerprint(lvl);
      const arch = lvl.archetype || `custom_${lvl.id}`;
      const concepts = Array.from(
        new Set([...(lvl.concepts || []), ...(lvl.conceptsTaught || []), ...(lvl.conceptsAssessed || [])])
      );

      for (const concept of concepts) {
        const entry = conceptEvidence.get(concept) || {
          demonstratedCount: 0,
          archetypes: new Set<string>(),
          fingerprints: new Set<string>(),
        };
        entry.demonstratedCount += 1;
        entry.archetypes.add(arch);
        entry.fingerprints.add(fp);
        conceptEvidence.set(concept, entry);
      }
    }

    // Group world levels into chapters and check chapter completion
    const chaptersMap = new Map<string, CodingLabLevelDefinition[]>();
    for (const lvl of worldLevels) {
      const chId = lvl.chapterId || `w${world.worldNumber}-ch${lvl.chapterNumber || 1}`;
      const arr = chaptersMap.get(chId) || [];
      arr.push(lvl);
      chaptersMap.set(chId, arr);
    }

    let worldChaptersCompleted = 0;
    for (const [chId, chLevels] of chaptersMap.entries()) {
      const requiredChLevels = chLevels.filter((l) => !l.isOptional);
      const target = requiredChLevels.length > 0 ? requiredChLevels : chLevels;
      if (target.length > 0 && target.every((l) => doneSet.has(l.id))) {
        completedChapterIds.push(chId);
        worldChaptersCompleted += 1;
      }
    }

    // Strict sequential world unlocking (Coding Lab V2.5):
    // - World 1 is the only initially unlocked world for students.
    // - World N (N > 1) unlocks ONLY when every published playable level in World N - 1 is completed.
    //   (Historical later-world completions remain preserved in student records without deleting data.)
    let unlocked = world.worldNumber === 1;
    if (world.worldNumber > 1) {
      const prev = worldStats[world.worldNumber - 1];
      if (prev && prev.publishedCount > 0 && prev.completedCount >= prev.publishedCount) {
        unlocked = true;
      }
    }

    if (unlocked && !unlockedWorlds.includes(world.worldNumber)) {
      unlockedWorlds.push(world.worldNumber);
    }

    const requiredToUnlockNext = worldLevels.length;
    const remainingToUnlockNext = Math.max(0, requiredToUnlockNext - completed.length);

    worldStats[world.worldNumber] = {
      publishedCount: worldLevels.length,
      completedCount: completed.length,
      masteredCount: worldMasteredCount,
      masteryCompleted,
      masteryRequiredTotal: masteryLevels.length,
      chaptersCompleted: worldChaptersCompleted,
      totalChapters: chaptersMap.size,
      requiredToUnlockNext,
      remainingToUnlockNext,
      unlocked,
    };
  }

  const conceptProgress: ConceptMasteryProgress[] = Array.from(conceptEvidence.entries())
    .map(([concept, info]) => {
      const distinctArchetypes = Array.from(info.archetypes);
      const distinctLayouts = info.fingerprints.size;
      const mastered =
        info.demonstratedCount >= 2 && distinctArchetypes.length >= 2 && distinctLayouts >= 2;
      return {
        concept,
        introduced: info.demonstratedCount >= 1,
        demonstratedCount: info.demonstratedCount,
        distinctArchetypes,
        distinctLayouts,
        mastered,
      };
    })
    .sort((a, b) => Number(b.mastered) - Number(a.mastered) || b.demonstratedCount - a.demonstratedCount);

  const masteredConcepts = conceptProgress.filter((c) => c.mastered).map((c) => c.concept);

  // Determine Smart Recommended Next Mission
  let recommendedNextMission: RecommendedNextMission | null = null;

  // 1. Assigned learning path challenges take priority
  for (const assignedId of assignedChallengeIds) {
    if (doneSet.has(assignedId)) continue;
    const lvl = allPublishedById.get(assignedId);
    if (lvl) {
      recommendedNextMission = {
        levelId: lvl.id,
        worldNumber: lvl.worldNumber,
        chapterNumber: lvl.chapterNumber ?? 1,
        levelNumber: lvl.levelNumber,
        title: lvl.title,
        reason: 'Assigned in your active learning path.',
        category: 'assigned_path',
      };
      break;
    }
  }

  // 2. Continue active frontier world / chapter or clear next mastery gate
  if (!recommendedNextMission) {
    const frontierWorldNum = unlockedWorlds[unlockedWorlds.length - 1] ?? 1;
    const frontierWorld = worlds.find((w) => w.worldNumber === frontierWorldNum);
    const frontierLevels = levelsByWorld(frontierWorldNum).filter(
      (l) => l.published && l.publicationStatus !== 'archived'
    );
    const frontierStats = worldStats[frontierWorldNum];
    const nextWorld = worlds.find((w) => w.worldNumber === frontierWorldNum + 1);

    // First look for next uncompleted non-optional mission in frontier world whose prerequisites are satisfied
    const nextCore = frontierLevels.find(
      (l) =>
        !l.isOptional &&
        !doneSet.has(l.id) &&
        (l.prerequisites || []).every((p) => doneSet.has(p) || !allPublishedById.has(p))
    );

    if (nextCore) {
      const isFreshWorld = (frontierStats?.completedCount ?? 0) === 0 && frontierWorldNum > 1;
      recommendedNextMission = {
        levelId: nextCore.id,
        worldNumber: nextCore.worldNumber,
        chapterNumber: nextCore.chapterNumber ?? 1,
        levelNumber: nextCore.levelNumber,
        title: nextCore.title,
        reason: isFreshWorld
          ? `Start your newly unlocked world: ${frontierWorld?.name || `World ${frontierWorldNum}`}.`
          : nextWorld && !worldStats[nextWorld.worldNumber]?.unlocked
            ? `Continue Chapter ${nextCore.chapterNumber ?? 1} (${frontierStats?.completedCount ?? 0}/${frontierStats?.publishedCount ?? 300} completed in World ${frontierWorldNum} to unlock ${nextWorld.name}).`
            : `Continue Chapter ${nextCore.chapterNumber ?? 1}: ${nextCore.chapterTitle || nextCore.stageGroup}.`,
        category: isFreshWorld
          ? 'new_world'
          : nextCore.masteryRequired
            ? 'mastery_gate'
            : 'continue_chapter',
      };
    } else {
      // Fallback: check any uncompleted mastery gate in unlocked worlds, then any uncompleted level
      for (const wNum of unlockedWorlds) {
        const wLevels = levelsByWorld(wNum).filter(
          (l) => l.published && l.publicationStatus !== 'archived'
        );
        const uncompletedMastery = wLevels.find((l) => l.masteryRequired && !doneSet.has(l.id));
        if (uncompletedMastery) {
          recommendedNextMission = {
            levelId: uncompletedMastery.id,
            worldNumber: uncompletedMastery.worldNumber,
            chapterNumber: uncompletedMastery.chapterNumber ?? 1,
            levelNumber: uncompletedMastery.levelNumber,
            title: uncompletedMastery.title,
            reason: `Complete this mastery trial to advance your world mastery.`,
            category: 'mastery_gate',
          };
          break;
        }
        const uncompletedAny = wLevels.find((l) => !doneSet.has(l.id));
        if (uncompletedAny) {
          recommendedNextMission = {
            levelId: uncompletedAny.id,
            worldNumber: uncompletedAny.worldNumber,
            chapterNumber: uncompletedAny.chapterNumber ?? 1,
            levelNumber: uncompletedAny.levelNumber,
            title: uncompletedAny.title,
            reason: uncompletedAny.isOptional
              ? `Optional enrichment challenge in ${uncompletedAny.chapterTitle || `Chapter ${uncompletedAny.chapterNumber ?? 1}`}.`
              : `Next available mission in World ${wNum}.`,
            category: uncompletedAny.isOptional ? 'enrichment' : 'continue_chapter',
          };
          break;
        }
      }
    }
  }

  return {
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    activePublishedCount,
    curriculumCapacity: totalCapacity,
    unlockedWorlds,
    masteredConcepts,
    conceptProgress,
    completedChapterIds,
    masteredCount,
    highestDifficultyReached: scoreToDifficultyTier(highestComplexityScore),
    highestComplexityScore,
    recommendedNextMission,
    worldStats,
  };
}

/**
 * Checks whether a student has unlocked the given world number under strict progression.
 */
export function isWorldUnlockedForStudent(
  worldNumber: number,
  unlockedWorlds: number[]
): boolean {
  if (worldNumber <= 1) return true;
  return unlockedWorlds.includes(worldNumber);
}

/**
 * Builds a clear, specific explanation of what a student needs to unlock a locked world.
 */
export function getWorldUnlockRequirementMessage(
  worldNumber: number,
  worldStats: Record<number, WorldProgressionStats>
): string {
  if (worldNumber <= 1) return 'World 1 is unlocked and ready to play.';
  const prevWorldNumber = worldNumber - 1;
  const prev = worldStats[prevWorldNumber];
  if (!prev) {
    return `Complete all published missions in World ${prevWorldNumber} to unlock World ${worldNumber}.`;
  }
  const remaining = Math.max(0, prev.publishedCount - prev.completedCount);
  if (remaining === 0) {
    return `World ${worldNumber} is unlocked!`;
  }
  return `Complete all ${prev.publishedCount} missions in World ${prevWorldNumber} to unlock World ${worldNumber} (${prev.completedCount}/${prev.publishedCount} done · ${remaining} remaining).`;
}

/**
 * Enforces strict sequential level unlocking across all published worlds:
 * - Already-completed historical levels remain revisit-able/replayable.
 * - Level 1 of an unlocked world is unlocked.
 * - Any Level N (N > 1) inside an unlocked world requires Level N - 1 in that world to be completed.
 * - No level inside a locked world can be entered until the world itself is unlocked.
 */
export function isLevelSequentiallyUnlocked(params: {
  level: CodingLabLevelDefinition;
  worldLevels: CodingLabLevelDefinition[];
  completedLevelIds: string[];
  unlockedWorlds: number[];
}): boolean {
  const { level, worldLevels, completedLevelIds, unlockedWorlds } = params;
  const doneSet = new Set(completedLevelIds);

  // Historical completions remain revisit-able without losing records
  if (doneSet.has(level.id)) return true;

  // Enforce strict world unlock gate
  if (!isWorldUnlockedForStudent(level.worldNumber, unlockedWorlds)) {
    return false;
  }

  const ordered = [...worldLevels]
    .filter((l) => l.worldNumber === level.worldNumber && l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => a.levelNumber - b.levelNumber);

  const idx = ordered.findIndex((l) => l.id === level.id);
  if (idx <= 0) {
    // First level of an unlocked world (or standalone custom level)
    return idx === 0 || level.levelNumber <= 1;
  }

  const preceding = ordered[idx - 1];
  return Boolean(preceding && doneSet.has(preceding.id));
}

/**
 * Produces a student-friendly explanation of why a level is locked on the continuous adventure map.
 */
export function getLevelUnlockRequirementMessage(params: {
  level: CodingLabLevelDefinition;
  worldLevels: CodingLabLevelDefinition[];
  completedLevelIds: string[];
  unlockedWorlds: number[];
  worldStats: Record<number, WorldProgressionStats>;
}): string {
  const { level, worldLevels, completedLevelIds, unlockedWorlds, worldStats } = params;
  if (!isWorldUnlockedForStudent(level.worldNumber, unlockedWorlds)) {
    return getWorldUnlockRequirementMessage(level.worldNumber, worldStats);
  }
  const ordered = [...worldLevels]
    .filter((l) => l.worldNumber === level.worldNumber && l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => a.levelNumber - b.levelNumber);
  const idx = ordered.findIndex((l) => l.id === level.id);
  if (idx > 0) {
    const prev = ordered[idx - 1];
    if (!completedLevelIds.includes(prev.id)) {
      const prevGlobal = getContinuousGlobalLevelNumber(prev);
      const currGlobal = getContinuousGlobalLevelNumber(level);
      return `Complete Level ${prevGlobal} (${prev.title}) to unlock Level ${currGlobal}.`;
    }
  }
  return `Level ${getContinuousGlobalLevelNumber(level)} is ready to play.`;
}

/**
 * Returns the continuous, unbroken global level number (1..3,000 across the 10 published worlds)
 * so the Level Map progresses monotonically without resetting at chapter or world boundaries.
 */
export function getContinuousGlobalLevelNumber(
  level: Pick<CodingLabLevelDefinition, 'worldNumber' | 'levelNumber'>
): number {
  const worldIdx = Math.max(0, Number(level.worldNumber || 1) - 1);
  const localLevel = Math.max(1, Number(level.levelNumber || 1));
  return worldIdx * 300 + localLevel;
}

/**
 * Resolves the single current active level for a student along the continuous path:
 * the earliest sequentially unlocked, not-yet-completed level across unlocked worlds
 * in ascending world & level order (always Level 1 of World 1 when starting out).
 */
export function resolveCurrentAdventureLevel(params: {
  allLevels: CodingLabLevelDefinition[];
  completedLevelIds: string[];
  unlockedWorlds: number[];
}): CodingLabLevelDefinition | null {
  const { allLevels, completedLevelIds, unlockedWorlds } = params;
  if (allLevels.length === 0) return null;

  const doneSet = new Set(completedLevelIds);
  const unlockedSet = new Set(unlockedWorlds.length > 0 ? unlockedWorlds : [1]);
  const sortedUnlockedWorlds = Array.from(unlockedSet).sort((a, b) => a - b);

  for (const wNum of sortedUnlockedWorlds) {
    const wLevels = allLevels
      .filter((l) => l.worldNumber === wNum && l.published && l.publicationStatus !== 'archived')
      .sort((a, b) => a.levelNumber - b.levelNumber);
    const firstUncompleted = wLevels.find((l) => !doneSet.has(l.id));
    if (firstUncompleted) return firstUncompleted;
  }

  const orderedPublished = allLevels
    .filter((l) => l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => a.worldNumber - b.worldNumber || a.levelNumber - b.levelNumber);
  return orderedPublished[orderedPublished.length - 1] || allLevels[0];
}

const LEGACY_CLONED_ID_REGEX = /^w([1-9]|10)-l(\d+)$/;

/**
 * Safely migrates a student's progress summary from the legacy clone-based curriculum
 * (`game-v2-legacy-v1`) to `v2.0-progressive`:
 *
 * - Retains all legitimate completions of the 48 retained handcrafted challenges in `completedLevelIds`.
 * - Preserves all previously earned `totalXp` without penalty.
 * - Archives old cloned legacy IDs (`w1-l11`..`w10-l300`) into `legacyCompletedLevelIds`
 *   so historical records are NEVER deleted, while NEVER granting false v2 mastery or completion
 *   for newly authored v2 challenges the learner has not solved.
 */
export function migrateLegacyStudentProgress(params: {
  progress: StudentCodingLabProgressSummary;
  retainedHandcraftedIds: Set<string>;
  activePublishedIds: Set<string>;
}): {
  migrated: boolean;
  progress: StudentCodingLabProgressSummary;
  report: LegacyProgressMigrationReport | null;
} {
  const { progress, retainedHandcraftedIds, activePublishedIds } = params;
  const rawCompleted = Array.isArray(progress.completedLevelIds) ? progress.completedLevelIds : [];
  const existingLegacy = Array.isArray(progress.legacyCompletedLevelIds)
    ? progress.legacyCompletedLevelIds
    : [];

  const retained: string[] = [];
  const activeV2: string[] = [];
  const archivedLegacy: string[] = [...existingLegacy];
  const archivedSet = new Set<string>(existingLegacy);
  let newlyArchivedCount = 0;

  for (const id of rawCompleted) {
    if (retainedHandcraftedIds.has(id)) {
      if (!retained.includes(id)) retained.push(id);
    } else if (activePublishedIds.has(id)) {
      if (!activeV2.includes(id)) activeV2.push(id);
    } else if (LEGACY_CLONED_ID_REGEX.test(id)) {
      if (!archivedSet.has(id)) {
        archivedSet.add(id);
        archivedLegacy.push(id);
        newlyArchivedCount += 1;
      }
    } else {
      // Custom tutor challenge IDs or unknown historical IDs: preserve safely in active list
      if (!activeV2.includes(id)) activeV2.push(id);
    }
  }

  const needsVersionBump =
    progress.curriculumVersion !== ACTIVE_CURRICULUM_VERSION || newlyArchivedCount > 0;

  if (!needsVersionBump) {
    return {
      migrated: false,
      progress,
      report: progress.legacyMigrationReport ?? null,
    };
  }

  const nextCompleted = Array.from(new Set([...retained, ...activeV2]));
  const report: LegacyProgressMigrationReport = {
    migratedAt: new Date().toISOString(),
    sourceCurriculumVersion: progress.curriculumVersion || LEGACY_CURRICULUM_VERSION,
    targetCurriculumVersion: ACTIVE_CURRICULUM_VERSION,
    totalLegacyCompletedCount: rawCompleted.length,
    retainedHandcraftedIds: retained,
    archivedLegacyClonedIds: archivedLegacy,
    preservedTotalXp: Number(progress.totalXp || 0),
    notes: [
      `Retained ${retained.length} verified handcrafted foundation mission completion(s).`,
      archivedLegacy.length > 0
        ? `Archived ${archivedLegacy.length} legacy v1 slot completion(s) into legacy history without deleting records or granting false v2 mastery.`
        : 'No legacy cloned slots required archiving.',
      `Preserved ${Number(progress.totalXp || 0)} historical XP.`,
    ],
  };

  return {
    migrated: true,
    progress: {
      ...progress,
      curriculumVersion: ACTIVE_CURRICULUM_VERSION,
      completedLevelIds: nextCompleted,
      completedCount: nextCompleted.length,
      legacyCompletedLevelIds: archivedLegacy,
      legacyMigrationReport: report,
    },
    report,
  };
}
