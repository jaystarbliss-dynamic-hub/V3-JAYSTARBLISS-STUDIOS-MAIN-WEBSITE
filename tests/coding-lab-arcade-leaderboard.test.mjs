import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  computeProgressionState,
  getBuiltinLevelsForWorld,
  isLevelSequentiallyUnlocked,
} from '../api/_lib/coding-lab-game/curriculum.ts';
import {
  ARCADE_BONUS_STAGES,
  ARCADE_GAME_BY_ID,
  ARCADE_GAME_CATALOG,
  TOTAL_ARCADE_BONUS_STAGES,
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
} from '../api/_lib/coding-lab-game/arcade.ts';

const EXPECTED_14_GAMES = [
  'highway_racing',
  'robot_run',
  'sky_hopper',
  'jungle_dash',
  'space_dodge',
  'snowboard_sprint',
  'dino_dash',
  'fruit_catch_frenzy',
  'balloon_burst',
  'basketball_flick',
  'penalty_shootout',
  'treasure_sub',
  'stack_tower',
  'mini_golf',
];

test('All 14 playable 2D cartoon arcade games exist with valid anti-cheat bounds and unique IDs', () => {
  assert.equal(ARCADE_GAME_CATALOG.length, 14);
  const ids = ARCADE_GAME_CATALOG.map((g) => g.id);
  assert.deepEqual(ids, EXPECTED_14_GAMES);
  assert.equal(new Set(ids).size, 14);

  for (const game of ARCADE_GAME_CATALOG) {
    assert.equal(isValidArcadeGameId(game.id), true);
    assert.equal(ARCADE_GAME_BY_ID[game.id].title, game.title);
    assert.ok(game.minRunDurationMs >= 1000, `${game.id} must enforce minRunDurationMs`);
    assert.ok(game.maxPointsPerSecond > 0, `${game.id} must enforce maxPointsPerSecond`);
    assert.ok(game.maxSingleRunScore > 0, `${game.id} must enforce maxSingleRunScore`);
    assert.ok(game.desktopControls.length > 5);
    assert.ok(game.mobileControls.length > 5);
  }
  assert.equal(isValidArcadeGameId('fake_game_999'), false);
});

test('300 Arcade Bonus Stages unlock strictly at every 10th coding level (10 -> 3000) with zero unlocks before Level 10', () => {
  assert.equal(TOTAL_ARCADE_BONUS_STAGES, 300);
  assert.equal(ARCADE_BONUS_STAGES.length, 300);

  // Zero bonus stages before Level 10 or on non-multiples of 10
  for (const nonMilestone of [0, 1, 5, 9, 11, 19, 25, 2999, 3010]) {
    assert.equal(getArcadeBonusStageForMilestone(nonMilestone), null);
  }

  // Exact deterministic schedule checks
  const s1 = getArcadeBonusStageForMilestone(10);
  assert.equal(s1?.bonusStageId, 'bonus_001');
  assert.equal(s1?.stageNumber, 1);
  assert.equal(s1?.gameId, 'highway_racing');
  assert.equal(s1?.worldNumber, 1);

  const s2 = getArcadeBonusStageForMilestone(20);
  assert.equal(s2?.bonusStageId, 'bonus_002');
  assert.equal(s2?.gameId, 'robot_run');

  const s14 = getArcadeBonusStageForMilestone(140);
  assert.equal(s14?.bonusStageId, 'bonus_014');
  assert.equal(s14?.gameId, 'mini_golf');
  assert.equal(s14?.cycleTier, 1);

  // Stage 15 wraps cleanly back to game #1 in cycle tier 2
  const s15 = getArcadeBonusStageForMilestone(150);
  assert.equal(s15?.bonusStageId, 'bonus_015');
  assert.equal(s15?.gameId, 'highway_racing');
  assert.equal(s15?.cycleTier, 2);

  // Final stage at Level 3,000
  const s300 = getArcadeBonusStageForMilestone(3000);
  assert.equal(s300?.bonusStageId, 'bonus_300');
  assert.equal(s300?.stageNumber, 300);
  assert.equal(s300?.worldNumber, 10);
});

test('Bonus stage unlocks are idempotent and skipping a bonus stage NEVER blocks coding Level 11', () => {
  const world1 = getBuiltinLevelsForWorld(1);
  const levels1To9 = world1.slice(0, 9).map((l) => l.id);
  assert.equal(computeUnlockedArcadeBonusStages(levels1To9, ALL_BUILTIN_CODING_LAB_LEVELS).length, 0);

  // Completing Level 10 (even with duplicate replay IDs) unlocks exactly bonus_001 once
  const levels1To10WithDupes = [...world1.slice(0, 10).map((l) => l.id), world1[9].id, world1[9].id];
  const unlockedAfter10 = computeUnlockedArcadeBonusStages(
    levels1To10WithDupes,
    ALL_BUILTIN_CODING_LAB_LEVELS
  );
  assert.equal(unlockedAfter10.length, 1);
  assert.equal(unlockedAfter10[0].bonusStageId, 'bonus_001');

  // Without ever playing bonus_001, coding Level 11 is strictly unlocked!
  const prog = computeProgressionState(world1.slice(0, 10).map((l) => l.id));
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: world1[10], // Level 11
      worldLevels: world1,
      completedLevelIds: world1.slice(0, 10).map((l) => l.id),
      unlockedWorlds: prog.unlockedWorlds,
    }),
    true
  );
  // Global numbering remains untouched (10 -> 11)
  assert.equal(world1[9].globalLevelNumber, 10);
  assert.equal(world1[10].globalLevelNumber, 11);
});

test('Leaderboard progress metrics accurately distinguish highestCompletedGlobalLevel vs currentGlobalLevel', () => {
  const fresh = computeProgressMetricsForLeaderboard([], ALL_BUILTIN_CODING_LAB_LEVELS);
  assert.equal(fresh.highestCompletedGlobalLevel, 0);
  assert.equal(fresh.currentGlobalLevel, 1);
  assert.equal(fresh.totalCompletedLevels, 0);

  const first20 = getBuiltinLevelsForWorld(1)
    .slice(0, 20)
    .map((l) => l.id);
  const after20 = computeProgressMetricsForLeaderboard(first20, ALL_BUILTIN_CODING_LAB_LEVELS);
  assert.equal(after20.highestCompletedGlobalLevel, 20);
  assert.equal(after20.currentGlobalLevel, 21);
  assert.equal(after20.totalCompletedLevels, 20);
});

test('XP and Level leaderboard comparators sort deterministically and compute exact gap to rank above (including outside Top 10)', () => {
  const entries = [
    {
      userId: 'stu_b',
      displayName: 'Tolu A.',
      avatarId: 'explorer_bot',
      totalCodingXP: 1500,
      highestCompletedGlobalLevel: 12,
      currentGlobalLevel: 13,
      totalCompletedLevels: 12,
      accountType: 'student',
    },
    {
      userId: 'stu_a',
      displayName: 'Ada O.',
      avatarId: 'space_cadet',
      totalCodingXP: 1500,
      highestCompletedGlobalLevel: 15,
      currentGlobalLevel: 16,
      totalCompletedLevels: 15,
      accountType: 'student',
    },
    {
      userId: 'stu_c',
      displayName: 'Chidi K.',
      avatarId: 'arcade_hero',
      totalCodingXP: 2400,
      highestCompletedGlobalLevel: 11,
      currentGlobalLevel: 12,
      totalCompletedLevels: 11,
      accountType: 'student',
    },
  ];

  // Primary XP sort: Chidi (2400) -> Ada (1500, lvl 15) -> Tolu (1500, lvl 12)
  const byXp = [...entries].sort(compareXpLeaderboardEntries);
  assert.deepEqual(
    byXp.map((e) => e.userId),
    ['stu_c', 'stu_a', 'stu_b']
  );

  // Secondary Level sort: Ada (lvl 15) -> Tolu (lvl 12) -> Chidi (lvl 11)
  const byLvl = [...entries].sort(compareLevelLeaderboardEntries);
  assert.deepEqual(
    byLvl.map((e) => e.userId),
    ['stu_a', 'stu_b', 'stu_c']
  );

  // Exact gap calculation even for a student ranked #42 outside Top 10
  const rank41 = { ...entries[0], rank: 41, totalCodingXP: 1850, highestCompletedGlobalLevel: 18 };
  const rank42 = { ...entries[1], rank: 42, totalCodingXP: 1710, highestCompletedGlobalLevel: 15 };
  assert.deepEqual(computeGapToNextRank(rank42, rank41, 'xp'), {
    amount: 140,
    unit: 'XP',
    targetRank: 41,
  });
  assert.deepEqual(computeGapToNextRank(rank42, rank41, 'level'), {
    amount: 3,
    unit: 'level',
    targetRank: 41,
  });

  // Tied XP still shows +1 XP needed to overtake rank above
  const tiedBelow = { ...rank42, totalCodingXP: 1850 };
  assert.deepEqual(computeGapToNextRank(tiedBelow, rank41, 'xp'), {
    amount: 1,
    unit: 'XP',
    targetRank: 41,
  });

  // Rank #1 has null gap
  assert.equal(computeGapToNextRank({ ...rank41, rank: 1 }, null, 'xp'), null);
});

test('Leaderboard privacy & student-only eligibility strip emails/phones/UIDs and exclude non-student roles', () => {
  assert.equal(isEligibleForStudentLeaderboard('student'), true);
  assert.equal(isEligibleForStudentLeaderboard('individual_student'), true);
  assert.equal(isEligibleForStudentLeaderboard(''), true);

  for (const excluded of [
    'admin',
    'super_admin',
    'superadmin',
    'platform_admin',
    'tutor',
    'teacher',
    'staff',
    'school_admin',
    'parent',
    'guest',
  ]) {
    assert.equal(
      isEligibleForStudentLeaderboard(excluded),
      false,
      `Role ${excluded} must be excluded from global student leaderboard`
    );
  }

  // Real student name becomes child-safe First Name + Last Initial
  assert.equal(sanitizePublicLeaderboardName('Amara Okafor', 'uid_12345'), 'Amara O.');
  assert.equal(sanitizePublicLeaderboardName('Zainab', 'uid_12345'), 'Zainab');

  // Emails, phone numbers, raw UIDs, and generic placeholders NEVER leak
  const fromEmail = sanitizePublicLeaderboardName('child.secret@gmail.com', 'uid_abc987');
  assert.equal(fromEmail.includes('@'), false);
  assert.equal(fromEmail.includes('secret'), false);

  const fromPhone = sanitizePublicLeaderboardName('+2348012345678', 'uid_abc987');
  assert.equal(/\d{5,}/.test(fromPhone), false);

  const fromUid = sanitizePublicLeaderboardName('uid_raw_secret_99', 'uid_raw_secret_99');
  assert.notEqual(fromUid, 'uid_raw_secret_99');

  // Weekly ISO UTC key format check
  assert.match(getCurrentLeaderboardWeekKey(new Date('2026-12-23T10:00:00Z')), /^\d{4}-W\d{2}$/);
});

test('Anti-cheat arcade score validation accepts plausible runs and rejects tampered or speedhacked runs', () => {
  const valid = validateArcadeScoreSubmission({
    gameId: 'highway_racing',
    score: 2450,
    distance: 420,
    durationMs: 18500,
    runId: 'run_valid_123456',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.sanitized?.score, 2450);

  // Reject negative score
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'highway_racing',
      score: -10,
      durationMs: 12000,
      runId: 'run_neg_123456',
    }).valid,
    false
  );

  // Reject float score
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'robot_run',
      score: 120.5,
      durationMs: 12000,
      runId: 'run_float_123456',
    }).valid,
    false
  );

  // Reject impossible score velocity (speedhack / console edit)
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'highway_racing',
      score: 99999,
      durationMs: 3000,
      runId: 'run_cheat_123456',
    }).valid,
    false
  );

  // Reject sub-minimum duration
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'mini_golf',
      score: 500,
      durationMs: 400,
      runId: 'run_fast_123456',
    }).valid,
    false
  );

  // Reject invalid runId
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'sky_hopper',
      score: 500,
      durationMs: 10000,
      runId: '../bad',
    }).valid,
    false
  );

  // Reject unknown gameId
  assert.equal(
    validateArcadeScoreSubmission({
      gameId: 'hacked_game',
      score: 500,
      durationMs: 10000,
      runId: 'run_unknown_1234',
    }).valid,
    false
  );
});

test('Firestore security rules enforce strict server-only writes for leaderboard and arcade collections', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  for (const coll of [
    'codingLabLeaderboard',
    'codingLabArcadeRecords',
    'codingLabArcadeBonusUnlocks',
    'codingLabArcadeRuns',
  ]) {
    const blockRegex = new RegExp(`match\\s+/${coll}/\\{[^}]+\\}[\\s\\S]{0,400}allow\\s+write:\\s*if\\s+false;`);
    assert.match(
      rulesText,
      blockRegex,
      `firestore.rules must block all client writes on /${coll}/{docId}`
    );
  }
});
