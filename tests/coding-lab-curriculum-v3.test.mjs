import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
  getActsForWorld,
  getBuiltinLevelsForWorld,
  getCurriculumQualityReport,
} from '../api/_lib/coding-lab-game/curriculum.ts';

test('All 10 worlds have 300 playable levels each (3,000 total) organized into 5 connected 60-level Acts with milestones every 20/60/300', () => {
  assert.equal(CODING_LAB_WORLDS.length, 10);
  assert.equal(ALL_BUILTIN_CODING_LAB_LEVELS.length, 3000);

  const expectedWorldEngines = {
    1: 'navigation',
    2: 'navigation',
    3: 'flight',
    4: 'pattern',
    5: 'construction',
    6: 'navigation',
    7: 'automation',
    8: 'automation',
    9: 'flight',
    10: 'arcade',
  };

  for (let w = 1; w <= 10; w += 1) {
    const worldDef = CODING_LAB_WORLDS.find((item) => item.worldNumber === w);
    assert.ok(worldDef, `World ${w} definition must exist`);
    assert.equal(worldDef.engineType, expectedWorldEngines[w]);

    const acts = getActsForWorld(w);
    assert.equal(acts.length, 5, `World ${w} must define 5 Acts`);
    assert.equal(acts[0].slotStart, 1);
    assert.equal(acts[4].slotEnd, 300);

    const levels = getBuiltinLevelsForWorld(w);
    assert.equal(levels.length, 300);

    // Verify 5-Act and milestone tags
    for (const lv of levels) {
      assert.ok(lv.actNumber >= 1 && lv.actNumber <= 5, `Level ${lv.id} must have actNumber 1..5`);
      if (lv.levelNumber === 300) {
        assert.equal(lv.milestoneKind, 'world_showcase', `Level ${lv.id} must be world_showcase`);
      } else if (lv.levelNumber % 60 === 0) {
        assert.equal(lv.milestoneKind, 'major_build', `Level ${lv.id} must be major_build`);
      } else if (lv.levelNumber % 20 === 0) {
        assert.equal(lv.milestoneKind, 'mini_build', `Level ${lv.id} must be mini_build`);
      }
    }
  }

  // World 9 Debugging District must cover multiple engines with broken starter code
  const w9Engines = new Set(getBuiltinLevelsForWorld(9).map((l) => l.engineType));
  assert.ok(
    w9Engines.size >= 4,
    `World 9 Debugging District should span multiple engines, got ${Array.from(w9Engines).join(', ')}`
  );

  // World 10 Creator Universe must use Arcade (Acts 1-3: 1..180) and Creator Studio (Acts 4-5: 181..300)
  const w10Levels = getBuiltinLevelsForWorld(10);
  assert.ok(w10Levels.slice(0, 180).every((l) => l.engineType === 'arcade'));
  assert.ok(w10Levels.slice(180).every((l) => l.engineType === 'creator'));
});

test('Full 3,000-level Coding Lab 3.0 curriculum passes ALL quality gates (0 invalid, 0 unsolvable, 0 duplicate fingerprints, 0 flagged clones)', () => {
  const report = getCurriculumQualityReport({ runFullSolvability: true });
  assert.equal(report.capacity.publishedPlayableCount, 3000);
  assert.deepEqual(
    report.invalidChallenges,
    [],
    `Found invalid challenges: ${JSON.stringify(report.invalidChallenges.slice(0, 5), null, 2)}`
  );
  assert.deepEqual(
    report.unsolvableChallenges,
    [],
    `Found unsolvable challenges: ${JSON.stringify(report.unsolvableChallenges.slice(0, 5), null, 2)}`
  );
  assert.deepEqual(
    report.duplicateFingerprints,
    [],
    `Found duplicate fingerprints: ${JSON.stringify(report.duplicateFingerprints.slice(0, 5), null, 2)}`
  );
  assert.deepEqual(
    report.flaggedSimilarPairs,
    [],
    `Found flagged similar pairs (${report.flaggedSimilarPairs.length}): ${JSON.stringify(report.flaggedSimilarPairs.slice(0, 5), null, 2)}`
  );
  assert.equal(
    report.passedAllQualityGates,
    true,
    `Curriculum quality gates failed: warnings=${JSON.stringify(report.progressionWarnings)}`
  );
});
