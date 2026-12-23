import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  getBuiltinLevelsForWorld,
} from '../api/_lib/coding-lab-game/curriculum.ts';
import {
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
  MAX_EXECUTION_STEPS_HARD_CAP,
} from '../api/_lib/coding-lab-game/interpreter.ts';
import {
  generatePythonLikeCodeFromAst,
  parsePythonLikeCodeToAst,
} from '../api/_lib/coding-lab-game/codeTranspiler.ts';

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
    if (nextBlock) node.next = { block: nextBlock };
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

test('Engine 1 (Navigation + World 2 Skybound Rescue): fly_forward, swoop_collect, deliver_nest pass and reject incomplete delivery', () => {
  const w2Level = getBuiltinLevelsForWorld(2)[0];
  assert.equal(w2Level.engineType, 'navigation');
  assert.ok(w2Level.birdRescueConfig);
  assert.ok(w2Level.referenceSolutionAst);

  const passRes = executeCodingLabProgram(w2Level, w2Level.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Skybound Rescue ref solution must pass: ${passRes.feedbackMessage}`);
  assert.ok((passRes.blocksExecuted.fly_forward || 0) >= 1);

  const emptyRes = executeCodingLabProgram(w2Level, { main: [], functions: {}, totalBlocks: 0, unknownBlocks: [], disallowedBlocks: [] });
  assert.equal(emptyRes.passed, false);
});

test('Engine 2 (Flight — World 3 Rocket Frontier): valid flight docks cleanly; fuel depletion & wrong altitude fail accurately', () => {
  const w3Levels = getBuiltinLevelsForWorld(3);
  const flightLevel = w3Levels[0];
  assert.equal(flightLevel.engineType, 'flight');
  assert.ok(flightLevel.flightConfig);
  assert.ok(flightLevel.referenceSolutionAst);

  const passRes = executeCodingLabProgram(flightLevel, flightLevel.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Flight ref solution must pass: ${passRes.feedbackMessage}`);
  assert.equal(passRes.engineTelemetry?.landedOnPad, true);

  // Out of fuel failure
  const lowFuelLevel = {
    ...flightLevel,
    flightConfig: { ...flightLevel.flightConfig, startingFuel: 1 },
  };
  const fuelFail = executeCodingLabProgram(lowFuelLevel, flightLevel.referenceSolutionAst);
  assert.equal(fuelFail.passed, false);
  assert.equal(fuelFail.failureCode, 'OUT_OF_FUEL');

  // Wrong altitude failure on landing pad
  const wrongAltLevel = {
    ...flightLevel,
    flightConfig: { ...flightLevel.flightConfig, targetAltitude: 3, startAltitude: 1 },
  };
  const altFail = executeCodingLabProgram(wrongAltLevel, flightLevel.referenceSolutionAst);
  assert.equal(altFail.passed, false);
  assert.equal(altFail.failureCode, 'WRONG_ALTITUDE');
});

test('Engine 3 (Pattern — World 4 Pattern Planet): valid pattern passes at 100% match; wrong colors fail with PATTERN_MISMATCH', () => {
  const w4Level = getBuiltinLevelsForWorld(4)[0];
  assert.equal(w4Level.engineType, 'pattern');
  assert.ok(w4Level.patternConfig);
  assert.ok(w4Level.referenceSolutionAst);

  const passRes = executeCodingLabProgram(w4Level, w4Level.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Pattern ref solution must pass: ${passRes.feedbackMessage}`);
  assert.equal(passRes.engineTelemetry?.matchPercent, 100);

  const wrongWs = buildWorkspace([
    { type: 'jb_set_brush_color', fields: { COLOR: 'purple' } },
    { type: 'jb_stamp_tile' },
  ]);
  const wrongAst = compileBlocklyWorkspaceToAst(wrongWs, w4Level.allowedBlocks);
  const failRes = executeCodingLabProgram(w4Level, wrongAst);
  assert.equal(failRes.passed, false);
  assert.equal(failRes.failureCode, 'PATTERN_MISMATCH');
});

test('Engine 4 (Construction — World 5 Builder\'s Bay): valid structure passes load test; incomplete structure fails cleanly', () => {
  const w5Level = getBuiltinLevelsForWorld(5)[0];
  assert.equal(w5Level.engineType, 'construction');
  assert.ok(w5Level.constructionConfig);
  assert.ok(w5Level.referenceSolutionAst);

  const passRes = executeCodingLabProgram(w5Level, w5Level.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Construction ref solution must pass: ${passRes.feedbackMessage}`);
  assert.equal(passRes.engineTelemetry?.loadTestPassed, true);

  const missingSupportWs = buildWorkspace([
    { type: 'jb_run_load_test' },
  ]);
  const missingAst = compileBlocklyWorkspaceToAst(missingSupportWs, w5Level.allowedBlocks);
  const failRes = executeCodingLabProgram(w5Level, missingAst);
  assert.equal(failRes.passed, false);
  assert.ok(['LOAD_TEST_FAILED', 'STRUCTURE_UNSUPPORTED'].includes(failRes.failureCode || ''));
});

test('Engine 5 (Automation — Worlds 7 & 8 Factory Frontier / Function City): valid sorting passes; wrong bin causes FACTORY_MISROUTE', () => {
  const w7Level = getBuiltinLevelsForWorld(7)[0];
  assert.equal(w7Level.engineType, 'automation');
  assert.ok(w7Level.automationConfig);
  assert.ok(w7Level.referenceSolutionAst);

  const passRes = executeCodingLabProgram(w7Level, w7Level.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Automation ref solution must pass: ${passRes.feedbackMessage}`);
  assert.equal(passRes.engineTelemetry?.misroutedCount, 0);

  const misrouteWs = buildWorkspace([
    { type: 'jb_advance_belt' },
    { type: 'jb_route_to_bin', fields: { BIN: 'bin_z_wrong' } },
  ]);
  const misrouteAst = compileBlocklyWorkspaceToAst(misrouteWs, w7Level.allowedBlocks);
  const failRes = executeCodingLabProgram(w7Level, misrouteAst);
  assert.equal(failRes.passed, false);
  assert.ok(['FACTORY_MISROUTE', 'FACTORY_UNDER_TARGET'].includes(failRes.failureCode || ''));
});

test('Engine 6 (Arcade — World 10 Acts 1–3): scripted & interactive inputs win when scoring rules wired; empty inputs fail', () => {
  const w10Arcade = getBuiltinLevelsForWorld(10).find((l) => l.engineType === 'arcade');
  assert.ok(w10Arcade);
  assert.ok(w10Arcade.arcadeConfig);
  assert.ok(w10Arcade.referenceSolutionAst);

  const passRes = executeCodingLabProgram(w10Arcade, w10Arcade.referenceSolutionAst);
  assert.equal(passRes.passed, true, `Arcade ref solution must pass: ${passRes.feedbackMessage}`);
  assert.ok((passRes.engineTelemetry?.arcadeScore || 0) >= w10Arcade.arcadeConfig.goalScore);

  const noMoveRes = executeCodingLabProgram(w10Arcade, w10Arcade.referenceSolutionAst, {
    arcadeInputs: [],
  });
  assert.equal(noMoveRes.passed, false);
  assert.equal(noMoveRes.failureCode, 'ARCADE_GOAL_NOT_MET');
});

test('Engine 7 (Creator — World 10 Acts 4–5): supports multiple valid solutions & custom arena tuning; rejects incomplete brief', () => {
  const w10Creator = getBuiltinLevelsForWorld(10).find((l) => l.engineType === 'creator');
  assert.ok(w10Creator);
  assert.ok(w10Creator.creatorConfig);
  assert.ok(w10Creator.referenceSolutionAst);

  const passRes1 = executeCodingLabProgram(w10Creator, w10Creator.referenceSolutionAst);
  assert.equal(passRes1.passed, true, `Creator ref solution must pass: ${passRes1.feedbackMessage}`);

  // Alternative valid solution with different win score & extra spawn_coin rule
  const altWs = buildWorkspace([
    { type: 'jb_set_win_score', fields: { VALUE: 15 } },
    { type: 'jb_on_key_move' },
    {
      type: 'jb_on_collect_coin',
      inputs: {
        DO: {
          block: {
            type: 'jb_add_score',
            fields: { DELTA: 15 },
            next: { block: { type: 'jb_spawn_coin' } },
          },
        },
      },
    },
    {
      type: 'jb_on_hit_hazard',
      inputs: {
        DO: {
          block: { type: 'jb_lose_life', fields: { DELTA: 1 } },
        },
      },
    },
  ]);
  const altAst = compileBlocklyWorkspaceToAst(altWs, w10Creator.allowedBlocks);
  const passRes2 = executeCodingLabProgram(w10Creator, altAst, {
    customArcadeConfig: { goalScore: 15 },
  });
  assert.equal(passRes2.passed, true, `Alternative valid Creator solution must pass: ${passRes2.feedbackMessage}`);

  // Incomplete brief (missing movement/scoring) must fail with CREATOR_BRIEF_INCOMPLETE
  const incompleteWs = buildWorkspace([{ type: 'jb_set_win_score', fields: { VALUE: 20 } }]);
  const incompleteAst = compileBlocklyWorkspaceToAst(incompleteWs, w10Creator.allowedBlocks);
  const failRes = executeCodingLabProgram(w10Creator, incompleteAst);
  assert.equal(failRes.passed, false);
  assert.equal(failRes.failureCode, 'CREATOR_BRIEF_INCOMPLETE');
});

test('Safe Python-like transpiler round-trips new Coding Lab 3.0 engine blocks cleanly without eval', () => {
  const multiEngineLevels = [
    getBuiltinLevelsForWorld(2)[0],
    getBuiltinLevelsForWorld(3)[0],
    getBuiltinLevelsForWorld(4)[0],
    getBuiltinLevelsForWorld(5)[0],
    getBuiltinLevelsForWorld(7)[0],
    getBuiltinLevelsForWorld(10)[0],
  ];

  for (const level of multiEngineLevels) {
    assert.ok(level.referenceSolutionAst, `Level ${level.id} must have referenceSolutionAst`);
    const generated = generatePythonLikeCodeFromAst(level.referenceSolutionAst);
    assert.ok(generated.code.trim().length > 0);
    const reparsed = parsePythonLikeCodeToAst(generated.code, level.allowedBlocks);
    assert.equal(
      reparsed.ok,
      true,
      `Level ${level.id} (${level.engineType}) generated Python-like code must re-parse cleanly: ${JSON.stringify(reparsed.errors)}`
    );
    const exec = executeCodingLabProgram(level, reparsed.ast);
    assert.equal(
      exec.passed,
      true,
      `Level ${level.id} (${level.engineType}) reparsed text code must pass execution: ${exec.feedbackMessage}`
    );
    assert.ok(exec.stepsExecuted <= MAX_EXECUTION_STEPS_HARD_CAP);
  }
});
