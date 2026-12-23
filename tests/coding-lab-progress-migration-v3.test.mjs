import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIVE_CURRICULUM_RELEASE_ID,
  ACTIVE_CURRICULUM_RELEASE_MANIFEST,
  ALL_BUILTIN_CODING_LAB_LEVELS,
  applyReleaseNotificationAction,
  comparePortfolioVersions,
  computeProgressionState,
  dryRunProgressMigration,
  getRelevantReleaseUpdatesForStudent,
  hasUnseenCurriculumRelease,
  migrateStudentProgressToRelease3,
  recordUpdatedLevelReplayInProgress,
} from '../api/_lib/coding-lab-game/curriculum.ts';

test('Progress Migration 3.0 preserves partial progress, extensive progress, and legacy v1 records with zero data loss and idempotent re-runs', () => {
  const w1All = ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldNumber === 1).map((l) => l.id);
  const w2First10 = ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldNumber === 2)
    .slice(0, 10)
    .map((l) => l.id);

  const legacyStudent = {
    studentUid: 'stu_existing_001',
    totalXp: 4850,
    completedCount: w1All.length + w2First10.length,
    completedLevelIds: [...w1All, ...w2First10],
    legacyCompletedLevelIds: ['w1-l1', 'w1-l2', 'w2-l1'],
    masteredConcepts: ['Sequencing', 'Navigation'],
    unlockedWorlds: [1, 2],
    currentWorldNumber: 2,
    selectedHero: 'autonomous_rover',
    activeLearningPathIds: ['path_stem_1'],
  };

  // Dry-run reports exact preservation with zero data loss
  const dryRun = dryRunProgressMigration([legacyStudent]);
  assert.equal(dryRun.zeroDataLossVerified, true);
  assert.equal(dryRun.checkedCount, 1);
  assert.equal(dryRun.entries[0].preservedCompletedCount, legacyStudent.completedLevelIds.length);
  assert.equal(dryRun.entries[0].preservedTotalXp, 4850);
  assert.ok(dryRun.entries[0].preservedUnlockedWorlds.includes(1));
  assert.ok(dryRun.entries[0].preservedUnlockedWorlds.includes(2));

  // Real migration preserves every single field
  const { progress: migratedOnce } = migrateStudentProgressToRelease3(legacyStudent);
  assert.equal(migratedOnce.totalXp, 4850);
  assert.equal(migratedOnce.completedLevelIds.length, legacyStudent.completedLevelIds.length);
  assert.deepEqual(migratedOnce.legacyCompletedLevelIds, legacyStudent.legacyCompletedLevelIds);
  assert.equal(migratedOnce.selectedHero, 'autonomous_rover');
  assert.deepEqual(migratedOnce.activeLearningPathIds, ['path_stem_1']);
  assert.equal(migratedOnce.curriculumReleaseVersion, ACTIVE_CURRICULUM_RELEASE_ID);

  // Idempotent second run produces identical preserved counts & XP
  const { progress: migratedTwice, changed: secondChanged } =
    migrateStudentProgressToRelease3(migratedOnce);
  assert.equal(secondChanged, false);
  assert.equal(migratedTwice.totalXp, migratedOnce.totalXp);
  assert.deepEqual(migratedTwice.completedLevelIds, migratedOnce.completedLevelIds);
  assert.deepEqual(migratedTwice.unlockedWorlds, migratedOnce.unlockedWorlds);
});

test('Release 3.0 notification modal triggers ONCE per release, handles all 4 real actions, and stays dismissed on reload', () => {
  const existingProgress = {
    studentUid: 'stu_modal_test',
    totalXp: 650,
    completedCount: 5,
    completedLevelIds: ['w1-l1', 'w1-l2', 'w1-l3', 'w1-l4', 'w1-l5'],
    masteredConcepts: ['Sequencing'],
    unlockedWorlds: [1],
    currentWorldNumber: 1,
    selectedHero: 'explorer_bot',
    activeLearningPathIds: [],
  };

  assert.equal(hasUnseenCurriculumRelease(existingProgress), true);

  const relevant = getRelevantReleaseUpdatesForStudent(
    existingProgress,
    ACTIVE_CURRICULUM_RELEASE_MANIFEST
  );
  assert.ok(relevant.recommendedReplayLevelId);
  assert.ok(relevant.completedUpdatedLevelIds.includes('w1-l1'));
  assert.ok(relevant.relevantHighlights.length > 0);

  // Verify each of the 4 actions marks the release as seen and prevents repeat popup
  for (const action of ['explore_updates', 'try_updated_level', 'continue_learning', 'maybe_later']) {
    const updated = applyReleaseNotificationAction(existingProgress, action);
    assert.equal(
      hasUnseenCurriculumRelease(updated),
      false,
      `Action ${action} must suppress repeat popup`
    );
    assert.equal(updated.lastSeenReleaseVersion, ACTIVE_CURRICULUM_RELEASE_ID);
    assert.ok(updated.dismissedReleaseVersions?.includes(ACTIVE_CURRICULUM_RELEASE_ID));
    assert.equal(updated.totalXp, existingProgress.totalXp, `Action ${action} must never alter XP`);
    assert.deepEqual(
      updated.completedLevelIds,
      existingProgress.completedLevelIds,
      `Action ${action} must never alter completed levels`
    );
  }
});

test('Updated-Level Replay preserves historical completion, increments replayCount, and NEVER awards duplicate XP', () => {
  const initialProgress = {
    studentUid: 'stu_replay_test',
    totalXp: 1200,
    completedCount: 2,
    completedLevelIds: ['w1-l1', 'w2-l1'],
    masteredConcepts: ['Sequencing'],
    unlockedWorlds: [1, 2],
    currentWorldNumber: 2,
    selectedHero: 'sky_bird',
    activeLearningPathIds: [],
  };

  const afterReplay1 = recordUpdatedLevelReplayInProgress(initialProgress, 'w2-l1', 3);

  assert.equal(afterReplay1.totalXp, 1200, 'Replaying updated level must award 0 duplicate XP');
  assert.deepEqual(afterReplay1.completedLevelIds, ['w1-l1', 'w2-l1']);
  assert.equal(afterReplay1.updatedLevelReplays?.['w2-l1']?.replayCount, 1);
  assert.equal(afterReplay1.updatedLevelReplays?.['w2-l1']?.bestReplayStars, 3);

  const afterReplay2 = recordUpdatedLevelReplayInProgress(afterReplay1, 'w2-l1', 2);
  assert.equal(afterReplay2.totalXp, 1200);
  assert.equal(afterReplay2.updatedLevelReplays?.['w2-l1']?.replayCount, 2);
  assert.equal(
    afterReplay2.updatedLevelReplays?.['w2-l1']?.bestReplayStars,
    3,
    'Must preserve highest replay star rating'
  );

  // Strict sequential world unlocking remains intact
  const prog = computeProgressionState(afterReplay2.completedLevelIds);
  assert.ok(prog.unlockedWorlds.includes(1));
});

test('Student Portfolio version comparison accurately computes block deltas, code lines, and playtest status changes', () => {
  const v1 = {
    version: 1,
    savedAt: '2026-12-20T10:00:00.000Z',
    note: 'First draft',
    workspaceJson: {},
    sourceCode: 'set_win_score(20)\non_key_move()\n',
    passedPlaytest: false,
    blockCount: 2,
  };
  const v2 = {
    version: 2,
    savedAt: '2026-12-20T10:15:00.000Z',
    note: 'Added coin scoring & hazard rule',
    workspaceJson: {},
    sourceCode: 'set_win_score(20)\non_key_move()\non_collect_coin():\n  add_score(10)\n',
    passedPlaytest: true,
    blockCount: 5,
  };

  const diff = comparePortfolioVersions(v1, v2);
  assert.equal(diff.blockDelta, 3);
  assert.equal(diff.codeLinesA, 2);
  assert.equal(diff.codeLinesB, 4);
  assert.equal(diff.playtestStatusChanged, true);
  assert.ok(diff.summary.includes('+3 blocks'));
  assert.ok(diff.summary.includes('now passes playtest'));
});
