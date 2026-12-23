import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
  calculateEarnedXpForRun,
  computeProgressionState,
  getBuiltinLevelsForWorld,
  getLevelUnlockRequirementMessage,
  isLevelSequentiallyUnlocked,
  resolveCurrentAdventureLevel,
} from '../api/_lib/coding-lab-game/curriculum.ts';
import {
  buildAuthoritativePublishedLevelOrder,
  buildSmoothVerticalCatmullRomPath,
  computeWindingX,
  resolveMilestoneForLevel,
  UPCOMING_HORIZON_REALMS,
  WORLD_PATH_ARCHETYPES,
} from '../src/components/coding-lab/game/map/adventureMapGeometry.ts';
import { getContinuousGlobalLevelNumber } from '../api/_lib/coding-lab-game/progression.ts';

test('New student starts with ONLY World 1 Level 1 unlocked; Level 2, Level 3, and all Worlds 2-10 are strictly locked', () => {
  const completed = [];
  const progression = computeProgressionState(completed);
  assert.deepEqual(progression.unlockedWorlds, [1]);

  const w1 = getBuiltinLevelsForWorld(1);
  const current = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds: completed,
    unlockedWorlds: progression.unlockedWorlds,
  });

  assert.equal(current?.id, w1[0].id);
  assert.equal(current?.worldNumber, 1);
  assert.equal(current?.levelNumber, 1);

  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[0],
      worldLevels: w1,
      completedLevelIds: completed,
      unlockedWorlds: progression.unlockedWorlds,
    }),
    true
  );

  for (const lockedIdx of [1, 2, 19, 99]) {
    assert.equal(
      isLevelSequentiallyUnlocked({
        level: w1[lockedIdx],
        worldLevels: w1,
        completedLevelIds: completed,
        unlockedWorlds: progression.unlockedWorlds,
      }),
      false,
      `World 1 Level ${lockedIdx + 1} must be locked for a brand-new student`
    );
  }

  const msgL2 = getLevelUnlockRequirementMessage({
    level: w1[1],
    worldLevels: w1,
    completedLevelIds: completed,
    unlockedWorlds: progression.unlockedWorlds,
    worldStats: progression.worldStats,
  });
  assert.match(msgL2, /Level 1/);

  for (let w = 2; w <= 10; w += 1) {
    const wLevels = getBuiltinLevelsForWorld(w);
    assert.equal(
      isLevelSequentiallyUnlocked({
        level: wLevels[0],
        worldLevels: wLevels,
        completedLevelIds: completed,
        unlockedWorlds: progression.unlockedWorlds,
      }),
      false,
      `World ${w} Level 1 must be locked for a brand-new student`
    );
  }
});

test('Sequential unlocking advances strictly one level at a time and replaying completed levels awards 0 duplicate XP', () => {
  const w1 = getBuiltinLevelsForWorld(1);

  // After completing Level 1 -> Level 2 unlocks, Level 3 remains locked
  const afterL1 = [w1[0].id];
  const prog1 = computeProgressionState(afterL1);
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[1],
      worldLevels: w1,
      completedLevelIds: afterL1,
      unlockedWorlds: prog1.unlockedWorlds,
    }),
    true
  );
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[2],
      worldLevels: w1,
      completedLevelIds: afterL1,
      unlockedWorlds: prog1.unlockedWorlds,
    }),
    false
  );
  assert.equal(
    resolveCurrentAdventureLevel({
      allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
      completedLevelIds: afterL1,
      unlockedWorlds: prog1.unlockedWorlds,
    })?.id,
    w1[1].id
  );

  // After completing Level 1 & Level 2 -> Level 3 unlocks, Level 4 remains locked
  const afterL2 = [w1[0].id, w1[1].id];
  const prog2 = computeProgressionState(afterL2);
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[2],
      worldLevels: w1,
      completedLevelIds: afterL2,
      unlockedWorlds: prog2.unlockedWorlds,
    }),
    true
  );
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[3],
      worldLevels: w1,
      completedLevelIds: afterL2,
      unlockedWorlds: prog2.unlockedWorlds,
    }),
    false
  );

  // Revisiting completed Level 1 stays allowed and yields 0 duplicate XP
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w1[0],
      worldLevels: w1,
      completedLevelIds: afterL2,
      unlockedWorlds: prog2.unlockedWorlds,
    }),
    true
  );
  assert.ok(calculateEarnedXpForRun(w1[0], false, { passed: true, stars: 3 }) > 0);
  assert.equal(calculateEarnedXpForRun(w1[0], true, { passed: true, stars: 3 }), 0);
});

test('Partial World 1 progress resolves exact current level (15 and 57) while keeping World 2 locked', () => {
  const w1 = getBuiltinLevelsForWorld(1);
  const w2 = getBuiltinLevelsForWorld(2);

  for (const completedCount of [14, 56]) {
    const doneIds = w1.slice(0, completedCount).map((l) => l.id);
    const prog = computeProgressionState(doneIds);
    assert.deepEqual(prog.unlockedWorlds, [1]);

    const current = resolveCurrentAdventureLevel({
      allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
      completedLevelIds: doneIds,
      unlockedWorlds: prog.unlockedWorlds,
    });
    assert.equal(current?.worldNumber, 1);
    assert.equal(current?.levelNumber, completedCount + 1);

    assert.equal(
      isLevelSequentiallyUnlocked({
        level: w2[0],
        worldLevels: w2,
        completedLevelIds: doneIds,
        unlockedWorlds: prog.unlockedWorlds,
      }),
      false
    );
    const w2Msg = getLevelUnlockRequirementMessage({
      level: w2[0],
      worldLevels: w2,
      completedLevelIds: doneIds,
      unlockedWorlds: prog.unlockedWorlds,
      worldStats: prog.worldStats,
    });
    assert.match(w2Msg, /World 1/);
    assert.match(w2Msg, /World 2/);
  }
});

test('Completing all 100 levels in World 1 unlocks World 2 Level 1 while keeping World 2 Level 2 and World 3 locked', () => {
  const w1 = getBuiltinLevelsForWorld(1);
  const w2 = getBuiltinLevelsForWorld(2);
  const w3 = getBuiltinLevelsForWorld(3);

  const allW1Ids = w1.map((l) => l.id);
  const prog = computeProgressionState(allW1Ids);
  assert.deepEqual(prog.unlockedWorlds, [1, 2]);

  const current = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds: allW1Ids,
    unlockedWorlds: prog.unlockedWorlds,
  });
  assert.equal(current?.worldNumber, 2);
  assert.equal(current?.levelNumber, 1);

  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w2[0],
      worldLevels: w2,
      completedLevelIds: allW1Ids,
      unlockedWorlds: prog.unlockedWorlds,
    }),
    true
  );
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w2[1],
      worldLevels: w2,
      completedLevelIds: allW1Ids,
      unlockedWorlds: prog.unlockedWorlds,
    }),
    false
  );
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w3[0],
      worldLevels: w3,
      completedLevelIds: allW1Ids,
      unlockedWorlds: prog.unlockedWorlds,
    }),
    false
  );
});

test('Historical completions in later worlds remain revisit-able without losing records', () => {
  const w1 = getBuiltinLevelsForWorld(1);
  const w3 = getBuiltinLevelsForWorld(3);
  const historical = [w1[0].id, w3[4].id];
  const prog = computeProgressionState(historical);

  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w3[4],
      worldLevels: w3,
      completedLevelIds: historical,
      unlockedWorlds: prog.unlockedWorlds,
    }),
    true
  );
  assert.equal(
    isLevelSequentiallyUnlocked({
      level: w3[5],
      worldLevels: w3,
      completedLevelIds: historical,
      unlockedWorlds: prog.unlockedWorlds,
    }),
    false
  );
});

test('Milestone checkpoints resolve accurately across all 300 levels in each of the 10 worlds', () => {
  assert.equal(CODING_LAB_WORLDS.length, 10);
  for (let w = 1; w <= 10; w += 1) {
    const levels = getBuiltinLevelsForWorld(w);
    assert.equal(levels.length, 300);
    for (const lvl of levels) {
      const m = resolveMilestoneForLevel(lvl);
      if (lvl.levelNumber === 300) {
        assert.equal(m?.kind, 'world_finale');
      } else if (lvl.levelNumber % 60 === 0) {
        assert.equal(m?.kind, 'major_build');
      } else if (lvl.levelNumber % 20 === 0) {
        assert.equal(m?.kind, 'mini_build');
      } else {
        assert.equal(m, null);
      }
    }
  }
});

test('Smooth Catmull-Rom path geometry and winding X coordinates stay valid and within viewport margins', () => {
  for (const isCompact of [false, true]) {
    const pts = [];
    for (let i = 0; i < 120; i += 1) {
      const worldNumber = Math.min(10, Math.floor(i / 12) + 1);
      const x = computeWindingX(i, worldNumber, isCompact);
      assert.ok(x >= 180 && x <= 820, `Winding X ${x} out of safe horizontal band`);
      pts.push({ x, y: i * 110 + 100 });
    }
    const d = buildSmoothVerticalCatmullRomPath(pts);
    assert.ok(d.startsWith('M '), 'Path must start with M command');
    assert.equal(d.includes('NaN'), false, 'Path must never contain NaN');
    const cubicCount = (d.match(/ C /g) || []).length;
    assert.equal(cubicCount, pts.length - 1, 'Each segment must be a smooth cubic Bézier curve');
  }
});

test('Multi-world or admin accounts with 0 completions MUST start at World 1 Level 1 (Global Level 1), never World 10', () => {
  const current = resolveCurrentAdventureLevel({
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
    completedLevelIds: [],
    unlockedWorlds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  });
  assert.ok(current, 'Current level must resolve');
  assert.equal(current.worldNumber, 1);
  assert.equal(current.levelNumber, 1);
  assert.equal(getContinuousGlobalLevelNumber(current), 1);
});

test('Continuous global numbering spans 1..3,000 monotonically with zero resets and zero placeholder Horizon Realms', () => {
  const ordered = buildAuthoritativePublishedLevelOrder(ALL_BUILTIN_CODING_LAB_LEVELS);
  assert.equal(ordered.length, 3000);
  const seen = new Set();
  for (let i = 0; i < ordered.length; i += 1) {
    const expected = i + 1;
    assert.equal(
      ordered[i].globalNumber,
      expected,
      `Expected continuous global level ${expected} at index ${i}, got ${ordered[i].globalNumber}`
    );
    assert.equal(seen.has(expected), false, `Duplicate global level ${expected}`);
    seen.add(expected);
  }
  assert.equal(UPCOMING_HORIZON_REALMS.length, 0);
});

test('Worlds use varied distinct path archetypes rather than one generic repeating wave', () => {
  const archetypes = new Set(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((w) => WORLD_PATH_ARCHETYPES[w])
  );
  assert.ok(archetypes.size >= 8, `Expected at least 8 distinct path archetypes, got ${archetypes.size}`);
});

