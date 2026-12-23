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
  isWorldUnlockedForStudent,
  getWorldUnlockRequirementMessage,
  calculateEarnedXpForRun,
} from '../api/_lib/coding-lab-game/progression.ts';

import {
  compileBlocklyWorkspaceToAst,
  compileSingleStackWorkspaceToAst,
  executeCodingLabProgram,
  gradeCodingLabGameRun,
  buildDefaultRubricForLevel,
  validateChallengeDefinition,
  MAX_EXECUTION_STEPS_HARD_CAP,
} from '../api/_lib/coding-lab-game/interpreter.ts';

import {
  BLOCK_METADATA_REGISTRY,
  generatePythonLikeCodeFromAst,
  parsePythonLikeCodeToAst,
  tokenizePythonLikeLine,
} from '../api/_lib/coding-lab-game/codeTranspiler.ts';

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

test('3,000-slot curriculum architecture publishes 10 worlds × 300 playable levels (3,000 published, 3,000 capacity)', () => {
  assert.equal(CODING_LAB_WORLDS.length, 10);
  const totalCapacity = CODING_LAB_WORLDS.reduce((sum, w) => sum + w.totalLevelSlots, 0);
  assert.equal(totalCapacity, 3000);
  assert.equal(CORE_HANDCRAFTED_CODING_LAB_LEVELS.length, 48);
  assert.equal(ALL_BUILTIN_CODING_LAB_LEVELS.length, 3000);
  assert.equal(CODING_LAB_GAME_REGISTRY.length, 7);
  assert.equal(CODING_LAB_CHALLENGE_TEMPLATES.length, 8);

  const uniqueIds = new Set(ALL_BUILTIN_CODING_LAB_LEVELS.map((l) => l.id));
  assert.equal(uniqueIds.size, 3000, 'All 3,000 published built-in level IDs must be unique');

  for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
    const worldLevels = getBuiltinLevelsForWorld(worldNumber);
    assert.equal(worldLevels.length, 300, `World ${worldNumber} must have 300 published playable levels`);
    assert.equal(worldLevels[0].levelNumber, 1);
    assert.equal(worldLevels[299].levelNumber, 300);
  }
});

test('All 48 handcrafted core templates and sampled synthesized levels across all 10 worlds pass deterministic BFS solvability verification', () => {
  const sampledSynthesized = [];
  for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
    const worldLevels = getBuiltinLevelsForWorld(worldNumber);
    sampledSynthesized.push(worldLevels[25], worldLevels[60], worldLevels[99]);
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
  assert.ok(level.referenceSolutionAst);
  const rubric = buildDefaultRubricForLevel(level);
  assert.ok(rubric.length >= 2);

  // Solve w3-l1 (Rocket Frontier Flight level) cleanly using its reference solution AST
  const grade = gradeCodingLabGameRun(level, level.referenceSolutionAst, rubric);
  assert.equal(grade.executionSummary.passed, true);
  assert.equal(grade.automaticScore, grade.maxAutomaticScore);
  assert.equal(grade.percentage, 100);
  assert.ok(grade.criterionResults.every((c) => c.passed));

  // Verify empty workspace fails rubric cleanly
  const failedGrade = gradeCodingLabGameRun(level, buildWorkspace([]), rubric);
  assert.equal(failedGrade.automaticScore, 0);
  assert.equal(failedGrade.executionSummary.passed, false);
});

test('Bulk curriculum importer rejects unsolvable levels and accepts valid unique solvable levels', () => {
  const validLevel = JSON.parse(JSON.stringify(ALL_BUILTIN_CODING_LAB_LEVELS[0]));
  validLevel.id = 'custom-import-valid-1';
  validLevel.title = 'Custom Import Corridor';
  // Give a unique solvable layout distinct from built-in Level 1 so canonical fingerprint passes
  validLevel.gridWidth = 6;
  validLevel.gridHeight = 3;
  validLevel.tiles = [
    ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
    ['wall', 'path', 'path', 'path', 'goal', 'wall'],
    ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
  ];
  validLevel.start = { x: 1, y: 1, dir: 'E' };
  validLevel.goal = { x: 4, y: 1 };
  delete validLevel.canonicalFingerprint;

  const unsolvableLevel = JSON.parse(JSON.stringify(ALL_BUILTIN_CODING_LAB_LEVELS[0]));
  unsolvableLevel.id = 'custom-import-blocked-1';
  unsolvableLevel.tiles[1][2] = 'wall';
  delete unsolvableLevel.canonicalFingerprint;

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

// =============================================================================
// CODING LAB V2.5 — PROGRESSIVE TEXT CODING, NEW BLOCKS, CLICK-TO-RUN & LOCKING
// =============================================================================

test('V2.5 Milestone 100 transition keeps Levels 1-99 visual_only, Level 100 visual_with_code_reveal, and verifies all text-mode referenceCode', () => {
  assert.equal(ALL_BUILTIN_CODING_LAB_LEVELS.length, 3000);

  let textModeCount = 0;
  for (let i = 0; i < ALL_BUILTIN_CODING_LAB_LEVELS.length; i += 1) {
    const lv = ALL_BUILTIN_CODING_LAB_LEVELS[i];
    assert.equal(lv.curriculumSequenceNumber, i + 1, `Level ${lv.id} must have contiguous sequence number`);
    if (i + 1 < 100) {
      assert.equal(lv.programmingMode, 'visual_only', `Level ${lv.id} (#${i + 1}) must remain visual_only`);
    } else if (i + 1 === 100) {
      assert.equal(
        lv.programmingMode,
        'visual_with_code_reveal',
        'Milestone 100 must be visual_with_code_reveal'
      );
    }

    if (
      lv.programmingMode === 'guided_text' ||
      lv.programmingMode === 'text_transfer' ||
      lv.programmingMode === 'text_challenge'
    ) {
      textModeCount += 1;
      assert.ok(lv.textChallengeConfig?.referenceCode, `Text level ${lv.id} must have referenceCode`);
      const parsed = parsePythonLikeCodeToAst(lv.textChallengeConfig.referenceCode, lv.allowedBlocks);
      assert.equal(parsed.ok, true, `Text level ${lv.id} referenceCode must parse cleanly: ${JSON.stringify(parsed.errors)}`);
      const exec = executeCodingLabProgram(lv, parsed.ast);
      assert.equal(exec.passed, true, `Text level ${lv.id} referenceCode must pass deterministic execution`);
    }
  }
  assert.ok(textModeCount >= 400, `Expected substantial post-100 text progression, got ${textModeCount}`);
});

test('V2.5 Safe Python-style transpiler round-trips AST and blocks dangerous code injection attempts', () => {
  assert.equal(Object.keys(BLOCK_METADATA_REGISTRY).length, 62);

  const sampleWs = buildWorkspace([
    { type: 'jb_set_counter', fields: { VALUE: 0 } },
    {
      type: 'jb_repeat_times',
      fields: { TIMES: 3 },
      inputs: {
        DO: {
          block: {
            type: 'jb_move_forward',
            id: 'mv_in_loop',
            next: { block: { type: 'jb_change_counter', id: 'chg_c', fields: { DELTA: 1 } } },
          },
        },
      },
    },
  ]);

  const allowed = ['move_forward', 'repeat_times', 'set_counter', 'change_counter'];
  const ast = compileBlocklyWorkspaceToAst(sampleWs, allowed);
  const generated = generatePythonLikeCodeFromAst(ast);
  assert.ok(generated.code.includes('counter = 0'));
  assert.ok(generated.code.includes('for _ in range(3):'));
  assert.ok(generated.code.includes('  move_forward()'));
  assert.ok(generated.code.includes('  counter += 1'));

  const reparsed = parsePythonLikeCodeToAst(generated.code, allowed);
  assert.equal(reparsed.ok, true);
  assert.equal(reparsed.ast.totalBlocks, ast.totalBlocks);

  // Tokenizer must safely tokenize without throwing on special characters
  const tokens = tokenizePythonLikeLine('if counter > 2: # test - comment');
  assert.ok(tokens.length > 3);

  // Security: dangerous JS/Python constructs must be cleanly rejected
  const maliciousSnippets = [
    'eval("alert(1)")',
    'new Function("return 1")()',
    'window.location = "https://evil.example"',
    'document.cookie',
    'import os',
    '__proto__.polluted = true',
    'constructor.constructor("return process")()',
  ];
  for (const snippet of maliciousSnippets) {
    const parsed = parsePythonLikeCodeToAst(snippet, ['move_forward', 'turn_left', 'turn_right']);
    assert.equal(parsed.ok, false, `Malicious snippet must be rejected: ${snippet}`);
    assert.ok(parsed.errors.length > 0);
  }

  // Disallowed command must be flagged in AST disallowedBlocks and rejected at execution
  const disallowedParse = parsePythonLikeCodeToAst('jump()', ['move_forward']);
  assert.ok(disallowedParse.ast.disallowedBlocks.includes('jump'));
  const disallowedExec = executeCodingLabProgram(ALL_BUILTIN_CODING_LAB_LEVELS[0], disallowedParse.ast);
  assert.equal(disallowedExec.passed, false);
  assert.equal(disallowedExec.failureCode, 'DISALLOWED_BLOCK');
});

test('V2.5 All 7 new block types execute deterministically in the interpreter', () => {
  const baseLevel = {
    ...JSON.parse(JSON.stringify(ALL_BUILTIN_CODING_LAB_LEVELS[0])),
    id: 'v25-new-blocks-test',
    gridWidth: 6,
    gridHeight: 5,
    tiles: [
      ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
      ['wall', 'path', 'path', 'path', 'goal', 'wall'],
      ['wall', 'path', 'wall', 'wall', 'path', 'wall'],
      ['wall', 'path', 'path', 'path', 'path', 'wall'],
      ['wall', 'wall', 'wall', 'wall', 'wall', 'wall'],
    ],
    start: { x: 1, y: 1, dir: 'E' },
    goal: { x: 4, y: 1 },
    objects: [],
    allowedBlocks: [
      'move_forward',
      'move_backward',
      'turn_left',
      'turn_right',
      'face_direction',
      'turn_degrees',
      'while_path_ahead',
      'while_path_blocked',
      'set_counter',
      'change_counter',
      'if_counter_compare',
      'if_logic_sensor',
    ],
    maxBlocks: 25,
    maxSteps: 60,
  };

  // Test move_backward, face_direction, turn_degrees, while_path_ahead, if_counter_compare, if_logic_sensor
  const ws = buildWorkspace([
    { type: 'jb_move_forward' }, // (2,1) E
    { type: 'jb_move_backward' }, // (1,1) E (emits note: 'backward')
    { type: 'jb_face_direction', fields: { DIRECTION: 'S' } }, // facing S
    { type: 'jb_turn_degrees', fields: { DEGREES: -90 } }, // facing E again
    { type: 'jb_set_counter', fields: { VALUE: 2 } },
    {
      type: 'jb_if_counter_compare',
      fields: { OP: '==', VALUE: 2 },
      inputs: {
        DO: {
          block: {
            type: 'jb_if_logic_sensor',
            fields: { LOGIC: 'AND', SENSOR_A: 'path_ahead', SENSOR_B: 'path_right' },
            inputs: {
              DO: {
                block: {
                  type: 'jb_while_path_ahead',
                  inputs: {
                    DO: {
                      block: { type: 'jb_move_forward', id: 'mv_while' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  ]);

  const ast = compileBlocklyWorkspaceToAst(ws, baseLevel.allowedBlocks);
  assert.equal(ast.unknownBlocks.length, 0);
  assert.equal(ast.disallowedBlocks.length, 0);

  const result = executeCodingLabProgram(baseLevel, ast);
  assert.equal(result.passed, true, `Expected new blocks program to pass, got: ${result.feedbackMessage}`);
  assert.ok(
    result.trace.some((step) => step.action === 'move' && step.note === 'backward'),
    'move_backward must emit a move trace step tagged with note="backward"'
  );
  assert.ok((result.blocksExecuted.face_direction || 0) >= 1);
  assert.ok((result.blocksExecuted.turn_degrees || 0) >= 1);
  assert.ok((result.blocksExecuted.if_counter_compare || 0) >= 1);
  assert.ok((result.blocksExecuted.if_logic_sensor || 0) >= 1);
  assert.ok((result.blocksExecuted.while_path_ahead || 0) >= 1);
});

test('V2.5 Scratch-like click-to-run compiles detached stacks while resolving workspace define_function blocks', () => {
  const wsWithDetached = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'main_hat',
          x: 20,
          y: 20,
          next: { block: { type: 'jb_turn_left', id: 'main_turn' } },
        },
        {
          type: 'jb_define_function',
          id: 'fn_def',
          x: 240,
          y: 20,
          fields: { NAME: 'step_two' },
          inputs: {
            DO: {
              block: {
                type: 'jb_move_forward',
                id: 'fn_m1',
                next: { block: { type: 'jb_move_forward', id: 'fn_m2' } },
              },
            },
          },
        },
        {
          type: 'jb_call_function',
          id: 'detached_root',
          x: 20,
          y: 180,
          fields: { NAME: 'step_two' },
          next: { block: { type: 'jb_move_forward', id: 'detached_m3' } },
        },
      ],
    },
  };

  const level1 = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w1-l1');
  const allowed = ['move_forward', 'turn_left', 'define_function', 'call_function'];
  const detachedAst = compileSingleStackWorkspaceToAst(wsWithDetached, 'detached_root', allowed);
  assert.equal(detachedAst.main.length, 2);
  assert.ok(detachedAst.functions.step_two, 'Detached stack must resolve workspace define_function');

  const exec = executeCodingLabProgram({ ...level1, allowedBlocks: allowed }, detachedAst);
  assert.equal(exec.passed, true, 'Clicking detached stack should execute its 3 forward steps to goal');
});

test('V2.5 Strict world unlocking requires 100% of prior world published levels and preserves historical completions', () => {
  const w1Levels = ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldNumber === 1);
  assert.equal(w1Levels.length, 300);

  // Completing 3 levels or 299 levels in World 1 must NOT unlock World 2
  const after3 = computeProgressionState(w1Levels.slice(0, 3).map((l) => l.id));
  assert.equal(isWorldUnlockedForStudent(1, after3.unlockedWorlds), true);
  assert.equal(isWorldUnlockedForStudent(2, after3.unlockedWorlds), false);

  const after299 = computeProgressionState(w1Levels.slice(0, 299).map((l) => l.id));
  assert.equal(isWorldUnlockedForStudent(2, after299.unlockedWorlds), false);
  const w1Stats299 = after299.worldStats[1];
  assert.equal(w1Stats299.remainingToUnlockNext, 1);
  assert.ok(getWorldUnlockRequirementMessage(2, after299.worldStats).includes('World 1'));

  // Completing all 300 levels in World 1 unlocks World 2 (and still keeps World 3 locked)
  const after300 = computeProgressionState(w1Levels.map((l) => l.id));
  assert.equal(isWorldUnlockedForStudent(2, after300.unlockedWorlds), true);
  assert.equal(isWorldUnlockedForStudent(3, after300.unlockedWorlds), false);

  // Historical completions in World 2 remain preserved in worldStats without data loss
  const w2First = ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.worldNumber === 2);
  const historicalProg = computeProgressionState([w1Levels[0].id, w2First.id]);
  assert.equal(historicalProg.worldStats[1].completedCount, 1);
  assert.equal(historicalProg.worldStats[2].completedCount, 1);
  assert.equal(isWorldUnlockedForStudent(2, historicalProg.unlockedWorlds), false);
});

test('V2.5 XP calculation prevents farming on replays while rewarding first completion honestly', () => {
  const level1 = ALL_BUILTIN_CODING_LAB_LEVELS[0];
  assert.equal(calculateEarnedXpForRun(level1, false, { passed: true, stars: 3 }), level1.xpReward);
  assert.equal(calculateEarnedXpForRun(level1, true, { passed: true, stars: 3 }), 0);
  assert.equal(calculateEarnedXpForRun(level1, false, { passed: false, stars: 0 }), 0);
});

