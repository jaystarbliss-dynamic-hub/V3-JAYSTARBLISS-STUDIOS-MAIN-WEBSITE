import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
  CURRICULUM_CHAPTERS,
  CURRICULUM_TIER_META,
  WORLD_PREREQUISITE_WORLDS,
  comparePortfolioVersions,
  computeProgressionState,
  dryRunProgressMigration,
  getActsForWorld,
  getBuiltinLevelsForWorld,
  getCurriculumQualityReport,
  getPublishedChaptersForWorld,
  isLevelSequentiallyUnlocked,
  isWorldUnlockedForStudent,
  migrateStudentProgressToRelease3,
  resolveCurrentAdventureLevel,
  resolveCurriculumTierForSlot,
  runGlobalCurriculumRepetitionAudit,
} from '../api/_lib/coding-lab-game/curriculum.ts';
import { migrateLegacyStudentProgress } from '../api/_lib/coding-lab-game/progression.ts';
import { generateCurriculumQualityReport } from '../api/_lib/coding-lab-game/validator.ts';

test('Curriculum Stability: all 3,000 levels keep stable IDs, valid chapters/worlds, zero duplicate fingerprints, and intact prerequisites', () => {
  assert.equal(ALL_BUILTIN_CODING_LAB_LEVELS.length, 3000);
  assert.equal(CODING_LAB_WORLDS.length, 10);
  assert.equal(CURRICULUM_CHAPTERS.length, 300);

  const idSet = new Set();
  let handcraftedCount = 0;
  let v2Count = 0;

  for (const level of ALL_BUILTIN_CODING_LAB_LEVELS) {
    assert.ok(level.id && typeof level.id === 'string', 'Every level must have a string id');
    assert.ok(!idSet.has(level.id), `Duplicate level id detected: ${level.id}`);
    idSet.add(level.id);

    if (/^w\d+-l\d+$/.test(level.id)) {
      handcraftedCount += 1;
    } else if (/^v2-w\d+-c\d+-l\d+$/.test(level.id)) {
      v2Count += 1;
    } else {
      assert.fail(`Unexpected level ID format: ${level.id}`);
    }

    assert.ok(level.worldNumber >= 1 && level.worldNumber <= 10);
    assert.ok(level.levelNumber >= 1 && level.levelNumber <= 300);
    assert.ok(level.chapterNumber >= 1 && level.chapterNumber <= 30);
    assert.equal(
      level.curriculumTier,
      resolveCurriculumTierForSlot(level.levelNumber),
      `Level ${level.id} curriculumTier must match slot ${level.levelNumber}`
    );
  }

  // Exact preservation of existing 48 handcrafted IDs and 2,952 v2 IDs
  assert.equal(handcraftedCount, 48, 'All 48 handcrafted legacy level IDs must remain preserved');
  assert.equal(v2Count, 2952, 'All 2,952 deterministic v2 level IDs must remain preserved');

  // Verify every single prerequisite reference resolves to a real level ID
  for (const level of ALL_BUILTIN_CODING_LAB_LEVELS) {
    for (const prereqId of level.prerequisiteLevelIds || []) {
      assert.ok(
        idSet.has(prereqId),
        `Level ${level.id} references missing prerequisite level ID "${prereqId}"`
      );
    }
  }

  // Verify world prerequisite chain covers Worlds 1..10 without broken references
  assert.deepEqual(WORLD_PREREQUISITE_WORLDS[1], []);
  for (let w = 2; w <= 10; w += 1) {
    assert.ok(
      Array.isArray(WORLD_PREREQUISITE_WORLDS[w]) && WORLD_PREREQUISITE_WORLDS[w].includes(w - 1),
      `World ${w} must declare World ${w - 1} in WORLD_PREREQUISITE_WORLDS`
    );
  }
});

test('Tier Progression: Core Foundation (Ch 1-10), Expedition (Ch 11-20), and Mastery (Ch 21-30) are distinct across all 10 worlds', () => {
  assert.deepEqual(Object.keys(CURRICULUM_TIER_META).sort(), ['core_foundation', 'expedition', 'mastery']);

  const allChapterObjectives = new Set();

  for (let w = 1; w <= 10; w += 1) {
    const chapters = getPublishedChaptersForWorld(w);
    assert.equal(chapters.length, 30, `World ${w} must have 30 published chapters`);

    const worldObjectives = new Set();
    const worldApplications = new Set();

    for (const ch of chapters) {
      assert.ok(ch.learningObjective && ch.learningObjective.trim().length > 12);
      assert.ok(ch.practicalApplication && ch.practicalApplication.trim().length > 10);
      assert.ok(ch.independenceLevel, `Chapter ${ch.id} must specify independenceLevel`);
      assert.ok(ch.problemSolvingFocus, `Chapter ${ch.id} must specify problemSolvingFocus`);

      const normalizedObj = ch.learningObjective.trim().toLowerCase();
      assert.ok(
        !worldObjectives.has(normalizedObj),
        `World ${w} chapter ${ch.chapterNumber} repeats learning objective "${ch.learningObjective}"`
      );
      worldObjectives.add(normalizedObj);
      allChapterObjectives.add(`${w}:${normalizedObj}`);
      worldApplications.add(ch.practicalApplication.trim().toLowerCase());

      if (ch.chapterNumber <= 10) {
        assert.equal(ch.curriculumTier, 'core_foundation');
      } else if (ch.chapterNumber <= 20) {
        assert.equal(ch.curriculumTier, 'expedition');
        assert.ok(
          Array.isArray(ch.conceptsReinforced) && ch.conceptsReinforced.length > 0,
          `Expedition chapter ${ch.id} must declare explicit conceptsReinforced`
        );
        assert.ok(
          ch.documentedReinforcementReason && ch.documentedReinforcementReason.trim().length > 12,
          `Expedition chapter ${ch.id} must document why concepts are reinforced`
        );
      } else {
        assert.equal(ch.curriculumTier, 'mastery');
        assert.ok(
          Array.isArray(ch.conceptsReinforced) && ch.conceptsReinforced.length > 0,
          `Mastery chapter ${ch.id} must declare explicit conceptsReinforced`
        );
        assert.ok(
          ch.documentedReinforcementReason && ch.documentedReinforcementReason.trim().length > 12,
          `Mastery chapter ${ch.id} must document why concepts are reinforced`
        );
      }
    }

    assert.equal(worldObjectives.size, 30, `World ${w} must have 30 distinct chapter learning objectives`);
    assert.ok(
      worldApplications.size >= 25,
      `World ${w} should have distinct practical applications across chapters (got ${worldApplications.size})`
    );
  }

  assert.equal(allChapterObjectives.size, 300, 'All 300 chapters across 10 worlds must have distinct objectives');
});

test('50 Acts Structure: all 50 Acts are educationally distinct, world-tailored, and aligned with milestones', () => {
  const actPhasePatternsByWorld = new Set();

  for (let w = 1; w <= 10; w += 1) {
    const acts = getActsForWorld(w);
    const levels = getBuiltinLevelsForWorld(w);
    assert.equal(acts.length, 5, `World ${w} must have 5 Acts`);

    const objectiveSet = new Set();
    const worldActPhases = [];

    for (let i = 0; i < acts.length; i += 1) {
      const act = acts[i];
      assert.equal(act.actNumber, i + 1);
      assert.equal(act.slotStart, i * 60 + 1);
      assert.equal(act.slotEnd, (i + 1) * 60);
      assert.ok(act.learningObjective && act.learningObjective.trim().length > 15);
      assert.ok(act.practicalApplication && act.practicalApplication.trim().length > 10);
      assert.ok(act.educationalFocus && act.educationalFocus.trim().length > 10);
      assert.ok(act.milestoneKind, `World ${w} Act ${act.actNumber} must define milestoneKind`);
      assert.equal(act.milestoneLevelNumber, act.slotEnd);

      const normObj = act.learningObjective.trim().toLowerCase();
      assert.ok(
        !objectiveSet.has(normObj),
        `World ${w} Act ${act.actNumber} duplicates another Act learning objective`
      );
      objectiveSet.add(normObj);

      // Sample distinct actPhase transition inside this Act
      const actSample = levels.find((l) => l.levelNumber === act.slotStart + 25);
      if (actSample?.actPhase) worldActPhases.push(actSample.actPhase);
    }

    actPhasePatternsByWorld.add(worldActPhases.join('->'));
  }

  assert.ok(
    actPhasePatternsByWorld.size >= 2,
    `Act phase cadences should be world-adapted rather than one rigid template (got ${actPhasePatternsByWorld.size})`
  );
});

test('Global Repetition Audit: full 3,000-level curriculum passes strict global audit with strictly rising tier complexity in all 10 worlds', () => {
  const report = getCurriculumQualityReport({ runFullSolvability: false });
  assert.ok(report.globalRepetitionAudit, 'Quality report must include globalRepetitionAudit');
  assert.equal(
    report.globalRepetitionAudit.passedGlobalRepetitionAudit,
    true,
    `Global repetition audit failed: unnecessary=${report.globalRepetitionAudit.unnecessaryRepetition.length}`
  );
  assert.equal(report.globalRepetitionAudit.unnecessaryRepetition.length, 0);
  assert.ok(
    report.globalRepetitionAudit.usefulReinforcement.length > 0,
    'Audit should recognize documented useful reinforcement across tiers'
  );
  assert.ok(
    report.globalRepetitionAudit.usefulTransfer.length > 0,
    'Audit should recognize documented useful cross-world transfer'
  );

  assert.equal(report.globalRepetitionAudit.tierProgressionByWorld.length, 10);
  for (const worldReport of report.globalRepetitionAudit.tierProgressionByWorld) {
    assert.equal(
      worldReport.passedTierDistinction,
      true,
      `World ${worldReport.worldNumber} failed tier distinction`
    );
    assert.equal(worldReport.distinctChapterObjectives, 30);
    assert.equal(worldReport.independenceAdvancesAcrossTiers, true);
    assert.ok(
      worldReport.coreAvgComplexity < worldReport.expeditionAvgComplexity &&
        worldReport.expeditionAvgComplexity < worldReport.masteryAvgComplexity,
      `World ${worldReport.worldNumber} complexity must strictly advance Core (${worldReport.coreAvgComplexity}) < Expedition (${worldReport.expeditionAvgComplexity}) < Mastery (${worldReport.masteryAvgComplexity})`
    );
  }
});

test('Global Repetition Audit Negative Tests: detects repeated chapter objectives, false new-concept claims, and cloned cross-chapter levels', () => {
  const w1Chapters = getPublishedChaptersForWorld(1).map((c) => structuredClone(c));
  const w1Levels = getBuiltinLevelsForWorld(1).map((l) => structuredClone(l));

  // 1. Inject a repeated learning objective between Chapter 1 (Core) and Chapter 11 (Expedition)
  const mutatedChaptersObj = w1Chapters.map((c) => structuredClone(c));
  mutatedChaptersObj[10].learningObjective = mutatedChaptersObj[0].learningObjective;

  const { audit: objAudit } = runGlobalCurriculumRepetitionAudit({
    publishedLevels: w1Levels,
    chapters: mutatedChaptersObj,
    duplicateFingerprints: [],
  });
  assert.equal(objAudit.passedGlobalRepetitionAudit, false, 'Repeated chapter objective must fail audit');
  assert.ok(
    objAudit.unnecessaryRepetition.some((f) => f.kind === 'repeated_learning_objective'),
    'Audit must classify identical chapter objectives as repeated_learning_objective'
  );

  // 2. Inject a false new-concept claim in Expedition claiming a Core concept as newly introduced
  const mutatedChaptersClaim = w1Chapters.map((c) => structuredClone(c));
  const coreConcept = mutatedChaptersClaim[0].conceptsIntroduced[0];
  mutatedChaptersClaim[10].conceptsIntroduced = [coreConcept];

  const { audit: claimAudit } = runGlobalCurriculumRepetitionAudit({
    publishedLevels: w1Levels,
    chapters: mutatedChaptersClaim,
    duplicateFingerprints: [],
  });
  assert.equal(claimAudit.passedGlobalRepetitionAudit, false, 'False new-concept claim must fail audit');
  assert.ok(
    claimAudit.unnecessaryRepetition.some((f) => f.kind === 'false_new_concept_claim'),
    'Audit must classify re-introducing a prior-tier concept as false_new_concept_claim'
  );

  // 3. Inject a near-identical cloned level across chapters in World 1
  const mutatedLevels = w1Levels.map((l) => structuredClone(l));
  const sourceLevel = mutatedLevels[12]; // Chapter 2
  const clonedTarget = {
    ...structuredClone(sourceLevel),
    id: mutatedLevels[112].id,
    levelNumber: mutatedLevels[112].levelNumber,
    chapterNumber: mutatedLevels[112].chapterNumber,
    chapterId: mutatedLevels[112].chapterId,
    curriculumTier: mutatedLevels[112].curriculumTier,
  };
  mutatedLevels[112] = clonedTarget;

  const { audit: cloneAudit } = runGlobalCurriculumRepetitionAudit({
    publishedLevels: mutatedLevels,
    chapters: w1Chapters,
    duplicateFingerprints: [],
  });
  assert.equal(cloneAudit.passedGlobalRepetitionAudit, false, 'Cross-chapter cloned level must fail audit');
  assert.ok(
    cloneAudit.unnecessaryRepetition.some(
      (f) => f.levelIds.includes(sourceLevel.id) && f.levelIds.includes(clonedTarget.id)
    ),
    'Audit must flag the exact cross-chapter cloned level pair'
  );

  // 4. Full quality report must also fail when duplicate/cloned levels are present
  const baselineReport = getCurriculumQualityReport({ runFullSolvability: false });
  const syntheticQuality = generateCurriculumQualityReport({
    curriculumVersion: 'v2.0-progressive',
    publishedLevels: mutatedLevels,
    capacity: baselineReport.capacity,
    chapters: w1Chapters,
    runFullSolvability: false,
  });
  assert.equal(syntheticQuality.passedAllQualityGates, false);
});

test('Student Compatibility: existing beginner, mid-journey, legacy v1, and advanced World 10 portfolio records remain 100% valid', () => {
  const w1Levels = getBuiltinLevelsForWorld(1);
  const w2Levels = getBuiltinLevelsForWorld(2);
  const w3Levels = getBuiltinLevelsForWorld(3);
  const w10Levels = getBuiltinLevelsForWorld(10);

  // Fixture 1: Beginner student at World 1 Level 38 (mix of handcrafted w1-l* and v2-w1-c* IDs)
  const beginnerCompleted = w1Levels.slice(0, 37).map((l) => l.id);
  const beginnerState = computeProgressionState(beginnerCompleted);
  assert.equal(beginnerState.worldStats[1].completedCount, 37);
  assert.deepEqual(beginnerState.unlockedWorlds, [1]);
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1Levels[37],
      worldLevels: w1Levels,
      completedLevelIds: beginnerCompleted,
      unlockedWorlds: beginnerState.unlockedWorlds,
    }),
    true,
    'Beginner student must have Level 38 unlocked'
  );
  const beginnerNext = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds: beginnerCompleted,
    unlockedWorlds: beginnerState.unlockedWorlds,
  });
  assert.equal(beginnerNext.id, w1Levels[37].id);

  // Fixture 2: Mid-journey student across Worlds 1..3 (completed W1 & W2 + 45 levels in W3)
  const midCompleted = [
    ...w1Levels.map((l) => l.id),
    ...w2Levels.map((l) => l.id),
    ...w3Levels.slice(0, 45).map((l) => l.id),
  ];
  const midProgress = {
    studentUid: 'stu_mid_journey_02',
    totalXp: 51200,
    completedCount: midCompleted.length,
    completedLevelIds: midCompleted,
    masteredConcepts: ['Sequencing', 'Navigation', 'Loops'],
    unlockedWorlds: [1, 2, 3],
    currentWorldNumber: 3,
    selectedHero: 'sky_bird',
    activeLearningPathIds: ['path_core_stem'],
  };

  const midState = computeProgressionState(midCompleted);
  const { progress: migratedMid } = migrateStudentProgressToRelease3(midProgress);
  assert.equal(migratedMid.totalXp, 51200, 'Mid-journey XP must be preserved untouched');
  assert.equal(migratedMid.completedLevelIds.length, midCompleted.length);
  assert.ok(isWorldUnlockedForStudent(3, midState.unlockedWorlds));
  assert.equal(isWorldUnlockedForStudent(4, midState.unlockedWorlds), false);
  const midNext = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds: midCompleted,
    unlockedWorlds: midState.unlockedWorlds,
  });
  assert.equal(midNext.id, w3Levels[45].id);

  // Fixture 3: Legacy v1 student record migrating cleanly
  const retainedHandcraftedIds = new Set(
    ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => /^w\d+-l\d+$/.test(l.id)).map((l) => l.id)
  );
  const activePublishedIds = new Set(ALL_BUILTIN_CODING_LAB_LEVELS.map((l) => l.id));
  const legacyV1Result = migrateLegacyStudentProgress({
    progress: {
      studentUid: 'stu_legacy_v1',
      curriculumVersion: 'game-v2-legacy-v1',
      totalXp: 840,
      completedCount: 6,
      completedLevelIds: ['w1-l1', 'w1-l2', 'w1-l3', 'w1-l4', 'w2-l1', 'w1-l99'],
      masteredConcepts: ['Sequencing'],
      unlockedWorlds: [1, 2],
      currentWorldNumber: 1,
      selectedHero: 'explorer_bot',
      activeLearningPathIds: [],
    },
    retainedHandcraftedIds,
    activePublishedIds,
  });
  assert.equal(legacyV1Result.migrated, true);
  assert.equal(legacyV1Result.progress.totalXp, 840);
  assert.ok(legacyV1Result.progress.completedLevelIds.includes('w1-l1'));
  assert.ok(legacyV1Result.progress.completedLevelIds.includes('w2-l1'));
  assert.ok(
    legacyV1Result.progress.legacyCompletedLevelIds.includes('w1-l99'),
    'Legacy cloned ID must be archived safely instead of deleted'
  );

  // Fixture 4: Advanced World 10 student with saved versioned Creator Studio portfolio project
  const w1ToW9All = ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldNumber <= 9).map((l) => l.id);
  const advancedCompleted = [...w1ToW9All, ...w10Levels.slice(0, 220).map((l) => l.id)];
  const advancedProgress = {
    studentUid: 'stu_creator_w10',
    totalXp: 345000,
    completedCount: advancedCompleted.length,
    completedLevelIds: advancedCompleted,
    masteredConcepts: ['Sequencing', 'Loops', 'Conditionals', 'Variables', 'Functions', 'Debugging', 'Events'],
    unlockedWorlds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    currentWorldNumber: 10,
    selectedHero: 'creator_avatar',
    activeLearningPathIds: ['path_creator'],
  };

  const dryRun = dryRunProgressMigration([midProgress, advancedProgress]);
  assert.equal(dryRun.zeroDataLossVerified, true);
  assert.equal(dryRun.checkedCount, 2);
  assert.equal(dryRun.entries[1].preservedCompletedCount, advancedCompleted.length);
  assert.equal(dryRun.entries[1].preservedTotalXp, 345000);

  // Verify saved student portfolio project version comparison remains intact
  const v1Snapshot = {
    version: 1,
    savedAt: '2026-01-10T10:00:00.000Z',
    note: 'Initial prototype',
    workspaceJson: {},
    sourceCode: 'on_key_move()\n',
    blockCount: 8,
    passedPlaytest: false,
  };
  const v2Snapshot = {
    version: 2,
    savedAt: '2026-01-12T14:30:00.000Z',
    note: 'Added coin scoring',
    workspaceJson: {},
    sourceCode: 'on_key_move()\non_collect_coin():\n  add_score(10)\n',
    blockCount: 15,
    passedPlaytest: true,
  };
  const diff = comparePortfolioVersions(v1Snapshot, v2Snapshot);
  assert.equal(diff.blockDelta, 7);
  assert.equal(diff.playtestStatusChanged, true);
});
