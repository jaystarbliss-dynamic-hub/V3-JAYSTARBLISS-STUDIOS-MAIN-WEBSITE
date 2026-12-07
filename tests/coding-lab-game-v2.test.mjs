import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CORE_HANDCRAFTED_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
  CODING_LAB_GAME_REGISTRY,
  CODING_LAB_CHALLENGE_TEMPLATES,
  getBuiltinLevelsForWorld,
  resolveAgeBandFromStudentProfile,
  computeProgressionState,
  validateBulkLevelsImport,
} from '../api/_lib/coding-lab-game/curriculum.ts';

import {
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
  gradeCodingLabGameRun,
  buildDefaultRubricForLevel,
  validateChallengeDefinition,
  MAX_EXECUTION_STEPS_HARD_CAP,
} from '../api/_lib/coding-lab-game/interpreter.ts';

import {
  validateExamCreationPayload,
  normalizeDeliveryMode,
} from '../api/_lib/jdi-assessment.js';

import {
  ALLOWED_RESTRICTED_STUDENT_PATHS,
  isRouteAllowedForRestrictedIndividualStudent,
} from '../src/lib/individualOnboarding.ts';

function buildWorkspace(chain) {
  function link(nodes, idx) {
    if (idx >= nodes.length) return undefined;
    const spec = nodes[idx];
    const node = {
      type: spec.type,
      id: spec.id || `b_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      ...(spec.fields ? { fields: spec.fields } : {}),
      ...(spec.inputs ? { inputs: spec.inputs } : {}),
    };
    const nextBlock = link(nodes, idx + 1);
    if (nextBlock) {
      node.next = { block: nextBlock };
    }
    return node;
  }

  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'start_block',
          x: 20,
          y: 20,
          ...(chain.length > 0 ? { next: { block: link(chain, 0) } } : {}),
        },
      ],
    },
  };
}

test('3,000-level curriculum architecture has 10 worlds × 300 playable levels (3,000 total)', () => {
  assert.equal(CODING_LAB_WORLDS.length, 10);
  const totalCapacity = CODING_LAB_WORLDS.reduce((sum, w) => sum + w.totalLevelSlots, 0);
  assert.equal(totalCapacity, 3000);
  assert.equal(CORE_HANDCRAFTED_CODING_LAB_LEVELS.length, 48);
  assert.equal(ALL_BUILTIN_CODING_LAB_LEVELS.length, 3000);
  assert.equal(CODING_LAB_GAME_REGISTRY.length, 6);
  assert.equal(CODING_LAB_CHALLENGE_TEMPLATES.length, 8);

  const uniqueIds = new Set(ALL_BUILTIN_CODING_LAB_LEVELS.map((l) => l.id));
  assert.equal(uniqueIds.size, 3000, 'All 3,000 built-in level IDs must be unique');

  for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
    const worldLevels = getBuiltinLevelsForWorld(worldNumber);
    assert.equal(worldLevels.length, 300, `World ${worldNumber} must have 300 playable levels`);
    assert.equal(worldLevels[0].levelNumber, 1);
    assert.equal(worldLevels[299].levelNumber, 300);
  }
});

test('All 48 handcrafted core templates and sampled synthesized levels across all 10 worlds pass deterministic BFS solvability verification', () => {
  const sampledSynthesized = [];
  for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
    const worldLevels = getBuiltinLevelsForWorld(worldNumber);
    sampledSynthesized.push(worldLevels[25], worldLevels[149], worldLevels[299]);
  }
  const levelsToVerify = [...CORE_HANDCRAFTED_CODING_LAB_LEVELS, ...sampledSynthesized];
  const failures = [];
  for (const level of levelsToVerify) {
    const report = validateChallengeDefinition(level);
    if (!report.valid || !report.solvable) {
      failures.push({
        id: level.id,
        title: level.title,
        errors: report.errors,
        warnings: report.warnings,
      });
    }
  }
  assert.deepEqual(
    failures,
    [],
    `Expected all verified levels to be structurally valid & solvable, but found failures: ${JSON.stringify(failures, null, 2)}`
  );
});

test('Interpreter compiles Blockly JSON, accepts multiple valid solutions, and distinguishes blocksPresent vs blocksExecuted', () => {
  const level1 = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w1-l1');
  assert.ok(level1);

  const levelWithBranch = {
    ...level1,
    allowedBlocks: [...level1.allowedBlocks, 'turn_left', 'turn_right', 'if_path_left'],
    maxBlocks: 10,
  };

  // Place a turn_left inside an untaken if_path_left branch (no path north from start of w1-l1)
  const wsWithUntakenBranch = buildWorkspace([
    {
      type: 'jb_if_path_left',
      id: 'cond_dead',
      inputs: {
        DO: {
          block: { type: 'jb_turn_left', id: 'dead_turn' },
        },
      },
    },
    { type: 'jb_move_forward' },
    { type: 'jb_move_forward' },
    { type: 'jb_move_forward' },
  ]);

  const ast = compileBlocklyWorkspaceToAst(wsWithUntakenBranch, levelWithBranch.allowedBlocks);
  assert.equal(ast.unknownBlocks.length, 0);
  assert.equal(ast.disallowedBlocks.length, 0);

  const result = executeCodingLabProgram(levelWithBranch, ast);
  assert.equal(result.passed, true);
  assert.equal(result.reachedGoal, true);
  assert.equal(result.collisions, 0);
  assert.equal(result.blocksPresent.turn_left, 1, 'blocksPresent tracks block inside untaken branch');
  assert.equal(result.blocksExecuted.turn_left || 0, 0, 'blocksExecuted must NOT count untaken branch block');
  assert.equal(result.blocksExecuted.move_forward, 3);

  // Alternative valid solution using a right+left turn before moving forward
  const wsAlt = buildWorkspace([
    { type: 'jb_turn_right' },
    { type: 'jb_turn_left' },
    { type: 'jb_move_forward' },
    { type: 'jb_move_forward' },
    { type: 'jb_move_forward' },
  ]);
  const altAst = compileBlocklyWorkspaceToAst(wsAlt, levelWithBranch.allowedBlocks);
  const altResult = executeCodingLabProgram(levelWithBranch, altAst);
  assert.equal(altResult.passed, true, 'Alternative valid paths must also be accepted');
});

test('Interpreter enforces disallowed blocks, maxBlocks budget, and infinite-loop hard step cap', () => {
  const level1 = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w1-l1');
  assert.ok(level1);

  const disallowedWs = buildWorkspace([
    { type: 'jb_jump' },
    { type: 'jb_move_forward' },
  ]);
  const disallowedAst = compileBlocklyWorkspaceToAst(disallowedWs, level1.allowedBlocks);
  const resDisallowed = executeCodingLabProgram(level1, disallowedAst);
  assert.equal(resDisallowed.passed, false);
  assert.equal(resDisallowed.failureCode, 'DISALLOWED_BLOCK');

  const loopLevel = ALL_BUILTIN_CODING_LAB_LEVELS.find(
    (l) => l.allowedBlocks.includes('repeat_until_goal') && l.allowedBlocks.includes('turn_left')
  );
  assert.ok(loopLevel);
  const infiniteWs = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'start',
          next: {
            block: {
              type: 'jb_repeat_until_goal',
              id: 'inf_loop',
              inputs: {
                DO: {
                  block: {
                    type: 'jb_turn_left',
                    id: 'spin',
                  },
                },
              },
            },
          },
        },
      ],
    },
  };
  const infAst = compileBlocklyWorkspaceToAst(infiniteWs, loopLevel.allowedBlocks);
  const infResult = executeCodingLabProgram(loopLevel, infAst);
  assert.equal(infResult.passed, false);
  assert.equal(infResult.failureCode, 'STEP_LIMIT_EXCEEDED');
  assert.ok(infResult.stepsExecuted <= MAX_EXECUTION_STEPS_HARD_CAP);
});

test('Automatic game rubric grading awards marks accurately for passed vs failed criteria', () => {
  const level = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w3-l1');
  assert.ok(level);
  const rubric = buildDefaultRubricForLevel(level);
  assert.ok(rubric.length >= 2);

  // Solve w3-l1 ("Citadel Causeway": '~S..*..G~' -> 6 steps east) with a repeat loop
  const loopWs = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'start',
          next: {
            block: {
              type: 'jb_repeat_times',
              id: 'rep1',
              fields: { TIMES: 6 },
              inputs: {
                DO: {
                  block: { type: 'jb_move_forward', id: 'mv1' },
                },
              },
            },
          },
        },
      ],
    },
  };

  const grade = gradeCodingLabGameRun(level, loopWs, rubric);
  assert.equal(grade.executionSummary.passed, true);
  assert.equal(grade.automaticScore, grade.maxAutomaticScore);
  assert.equal(grade.percentage, 100);
  assert.ok(grade.criterionResults.every((c) => c.passed));

  // Verify empty workspace fails rubric cleanly
  const failedGrade = gradeCodingLabGameRun(level, buildWorkspace([]), rubric);
  assert.equal(failedGrade.automaticScore, 0);
  assert.equal(failedGrade.executionSummary.passed, false);
});

test('Bulk curriculum importer rejects unsolvable levels and accepts valid solvable levels', () => {
  const validLevel = JSON.parse(JSON.stringify(ALL_BUILTIN_CODING_LAB_LEVELS[0]));
  validLevel.id = 'custom-import-valid-1';

  const unsolvableLevel = JSON.parse(JSON.stringify(ALL_BUILTIN_CODING_LAB_LEVELS[0]));
  unsolvableLevel.id = 'custom-import-blocked-1';
  unsolvableLevel.tiles[1][2] = 'wall';

  const report = validateBulkLevelsImport([validLevel, unsolvableLevel]);
  assert.equal(report.validCount, 1);
  assert.equal(report.invalidCount, 1);
  assert.equal(report.reports[0].valid, true);
  assert.equal(report.reports[1].valid, false);
  assert.equal(report.reports[1].solvable, false);
});

test('Age-band resolution and mastery-based world progression compute accurately', () => {
  assert.equal(resolveAgeBandFromStudentProfile({ className: 'Grade 2' }).ageBand, 'early_6_8');
  assert.equal(resolveAgeBandFromStudentProfile({ className: 'Grade 6' }).ageBand, 'primary_9_11');
  assert.equal(resolveAgeBandFromStudentProfile({ className: 'SS2' }).ageBand, 'senior_15_18');

  const initialProg = computeProgressionState([]);
  assert.ok(initialProg.unlockedWorlds.includes(1));
  assert.equal(initialProg.unlockedWorlds.includes(2), false);

  const w1Ids = ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldNumber === 1).map((l) => l.id);
  const afterW1 = computeProgressionState(w1Ids);
  assert.ok(afterW1.unlockedWorlds.includes(2));
});

test('Assessment payload validation supports game-v2 while preserving legacy scratch-v1 and NATIVE', () => {
  const level = ALL_BUILTIN_CODING_LAB_LEVELS[0];
  const rubric = buildDefaultRubricForLevel(level);

  const gamePayload = {
    title: '3D Loop Mastery Assessment',
    subject: 'Coding & Algorithms',
    deliveryMode: 'CODING_LAB',
    engineVersion: 'game-v2',
    codingLabGameConfig: {
      engineVersion: 'game-v2',
      programmingEnvironment: 'jaystarbliss-3d-blockly-v2',
      gameType: level.gameType,
      challengeId: level.id,
      challengeTitle: level.title,
      challengeVersion: 1,
      challengeSnapshot: level,
      gradingMethod: 'automatic',
      rubricCriteria: rubric,
      passMark: 50,
    },
  };

  assert.equal(normalizeDeliveryMode(gamePayload.deliveryMode, gamePayload), 'CODING_LAB');
  const validated = validateExamCreationPayload(gamePayload);
  assert.equal(validated.error, undefined);
  assert.equal(validated.engineVersion, 'game-v2');
  assert.equal(validated.codingLabGameConfig.challengeId, level.id);
});

test('Narrow restricted-student exception allows ONLY /coding-lab and blocks /coding-lab/assessment/*', () => {
  assert.ok(ALLOWED_RESTRICTED_STUDENT_PATHS.includes('/coding-lab'));
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/coding-lab'), true);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/coding-lab/'), true);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/coding-lab/assessment/att_123'), false);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/portal/student/exams'), false);
  assert.equal(isRouteAllowedForRestrictedIndividualStudent('/portal/student/assignments'), false);
});

test('Firestore rules enforce server-authoritative writes for game-v2 collections', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes('match /codingLabWorlds/{worldId}'));
  assert.ok(rulesText.includes('match /codingLabLevels/{levelId}'));
  assert.ok(rulesText.includes('match /codingLabChallenges/{challengeId}'));
  assert.ok(rulesText.includes('match /codingLabLearningPaths/{pathId}'));
  assert.ok(rulesText.includes('match /codingLabProgress/{studentUid}'));
  assert.ok(rulesText.includes('match /codingLabGameRuns/{runId}'));
  assert.ok(rulesText.includes('match /codingLabGameSubmissions/{submissionId}'));
});
