/**
 * Deterministic Multi-Engine Runtime Evaluators for Jaystarbliss Coding Lab 3.0.
 *
 * Implements Engines 2 through 7 alongside Engine 1 (Navigation & Bird Rescue in interpreter.ts):
 *   - Engine 2: Flight & Space (`flight`) — heading, thrust/boost, fuel cells, altitude bands, asteroids, landing pad.
 *   - Engine 3: Pattern & Matching (`pattern`) — color/shape brush, cursor movement, stamping, symmetry & match validation.
 *   - Engine 4: Construction & Engineering (`construction`) — crane placement of pillars/beams/decks/walls + structural load test.
 *   - Engine 5: Simulation & Factory Automation (`automation`) — conveyor belts, color sensors, processing, diverter gates & sorting bins.
 *   - Engine 6: Arcade & Interactive Game (`arcade`) — bounded event-driven gameplay (keys, coins, hazards, score, lives, win/lose).
 *   - Engine 7: Game Creator (`creator`) — design brief validation + customizable interactive game simulation accepting multiple solutions.
 *
 * Security & Determinism Guarantees:
 * - Zero `eval()`, zero `new Function()`, zero arbitrary JS execution.
 * - Strict bounded execution step limit (MAX_ENGINE_STEPS = 250) and recursion depth limit (12).
 * - Identical results on client preview and server verification.
 */

import type {
  ArcadeEngineConfig,
  ArcadeInputEvent,
  ArcadeKeyDirection,
  CardinalDirection,
  CodingLabLevelDefinition,
  CommandNode,
  CompiledProgramAst,
  ConstructionPartSpec,
  ConstructionPartType,
  CreatorSystemRequirement,
  EngineExecutionTelemetry,
  ExecutionFailureCode,
  ExecutionResult,
  ExecutionStep,
  FactoryItemColor,
  PatternCellSpec,
  PatternColorId,
  PatternShapeId,
  RequirementCheckResult,
} from './types.ts';

export const MAX_ENGINE_STEPS = 250;
const MAX_RECURSION_DEPTH = 12;

export interface EngineRuntimeOptions {
  /** Optional interactive player key inputs for Arcade / Creator playtesting. */
  arcadeInputs?: ArcadeInputEvent[];
  /** Optional student-customized arena settings in Game Creator mode. */
  customArcadeConfig?: Partial<ArcadeEngineConfig>;
  /** Selected template ID in Game Creator mode. */
  selectedTemplateId?: string;
}

const DIR_ORDER: CardinalDirection[] = ['N', 'E', 'S', 'W'];
const DIR_DELTA: Record<CardinalDirection, { dx: number; dy: number }> = {
  N: { dx: 0, dy: -1 },
  E: { dx: 1, dy: 0 },
  S: { dx: 0, dy: 1 },
  W: { dx: -1, dy: 0 },
};

function turnLeft(dir: CardinalDirection): CardinalDirection {
  return DIR_ORDER[(DIR_ORDER.indexOf(dir) + 3) % 4];
}

function turnRight(dir: CardinalDirection): CardinalDirection {
  return DIR_ORDER[(DIR_ORDER.indexOf(dir) + 1) % 4];
}

function turnByDegrees(dir: CardinalDirection, degrees: number): CardinalDirection {
  const steps = (((Math.round(degrees / 90) % 4) + 4) % 4);
  return DIR_ORDER[(DIR_ORDER.indexOf(dir) + steps) % 4];
}

function makeEmptyFailureResult(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst,
  code: ExecutionFailureCode,
  message: string
): ExecutionResult {
  return {
    passed: false,
    reachedGoal: false,
    failureCode: code,
    feedbackMessage: message,
    stepsExecuted: 0,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted: {},
    collectedIds: [],
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions: 0,
    finalPosition: { ...level.start },
    trace: [],
    requirementChecks: [
      { id: 'preflight', label: 'Program Check', passed: false, detail: message },
    ],
    stars: 0,
    engineTelemetry: {
      engineType: level.engineType || 'navigation',
      conceptDemonstrated: level.concepts?.[0] || 'programming',
    },
  };
}

function runPreflightChecks(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst
): ExecutionResult | null {
  if (ast.unknownBlocks.length > 0) {
    return makeEmptyFailureResult(
      level,
      ast,
      'UNKNOWN_BLOCK',
      `Unsupported block detected: ${ast.unknownBlocks.join(', ')}.`
    );
  }
  if (ast.disallowedBlocks.length > 0) {
    return makeEmptyFailureResult(
      level,
      ast,
      'DISALLOWED_BLOCK',
      `Block not allowed in this mission: ${ast.disallowedBlocks.join(', ')}.`
    );
  }
  if (ast.totalBlocks === 0 || (ast.main.length === 0 && Object.keys(ast.functions).length === 0)) {
    return makeEmptyFailureResult(
      level,
      ast,
      'EMPTY_PROGRAM',
      'Snap at least one command block into your workspace before running!'
    );
  }
  if (level.maxBlocks > 0 && ast.totalBlocks > level.maxBlocks) {
    return makeEmptyFailureResult(
      level,
      ast,
      'MAX_BLOCKS_EXCEEDED',
      `You used ${ast.totalBlocks} blocks, but this mission allows up to ${level.maxBlocks}. Try using a loop or cleaner sequence!`
    );
  }
  return null;
}

function checkBlockRequirements(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst,
  blocksExecuted: Record<string, number>,
  checks: RequirementCheckResult[]
): ExecutionFailureCode {
  let fail: ExecutionFailureCode = 'NONE';
  for (const req of level.requiredBlocksPresent || []) {
    const ok = (ast.blocksPresent[req] || 0) > 0;
    checks.push({
      id: `req_present_${req}`,
      label: `Use ${req.replace(/_/g, ' ')}`,
      passed: ok,
      detail: ok ? 'Included in workspace.' : `Include the "${req.replace(/_/g, ' ')}" block.`,
    });
    if (!ok && fail === 'NONE') fail = 'MISSING_REQUIRED_BLOCK_PRESENT';
  }
  for (const req of level.requiredBlocksExecuted || []) {
    const ok = (blocksExecuted[req] || 0) > 0;
    checks.push({
      id: `req_exec_${req}`,
      label: `Run ${req.replace(/_/g, ' ')}`,
      passed: ok,
      detail: ok ? 'Executed cleanly.' : `Make sure "${req.replace(/_/g, ' ')}" actually runs.`,
    });
    if (!ok && fail === 'NONE') fail = 'MISSING_REQUIRED_BLOCK_EXECUTED';
  }
  return fail;
}

function computeStars(
  passed: boolean,
  totalBlocks: number,
  maxBlocks: number,
  collisions: number
): 0 | 1 | 2 | 3 {
  if (!passed) return 0;
  if (collisions === 0 && (maxBlocks <= 0 || totalBlocks <= Math.max(2, Math.ceil(maxBlocks * 0.85)))) {
    return 3;
  }
  if (collisions === 0) return 2;
  return 1;
}

function compareCounter(counter: number, op: '>' | '<' | '==' | undefined, value: number): boolean {
  if (op === '>') return counter > value;
  if (op === '<') return counter < value;
  return counter === value;
}

// ============================================================================
// ENGINE 2 — FLIGHT & SPACE (`flight`)
// ============================================================================

export function executeFlightProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const cfg = level.flightConfig || {
    startingFuel: 12,
    maxFuel: 14,
    startAltitude: 1,
    targetAltitude: 1,
    targetPad: { ...level.goal },
    fuelCells: [],
    boostRings: [],
    asteroids: [],
  };

  let x = level.start.x;
  let y = level.start.y;
  let dir: CardinalDirection = level.start.dir;
  let altitude = cfg.startAltitude;
  let fuel = cfg.startingFuel;
  let counter = 0;
  let stepsExecuted = 0;
  let collisions = 0;
  let landedOnPad = false;
  let failureCode: ExecutionFailureCode = 'NONE';
  let failureNote = '';

  const collectedIds: string[] = [];
  const collectedSet = new Set<string>();
  const usedRingSet = new Set<string>();
  const blocksExecuted: Record<string, number> = {};
  const trace: ExecutionStep[] = [];
  const stepLimit = Math.min(MAX_ENGINE_STEPS, Math.max(20, level.maxSteps || 80));

  const recordExec = (type: string) => {
    blocksExecuted[type] = (blocksExecuted[type] || 0) + 1;
  };

  const hasAsteroidAt = (tx: number, ty: number, alt: number) =>
    cfg.asteroids.some(
      (a) => a.x === tx && a.y === ty && (a.altitude === undefined || a.altitude === alt)
    );

  const isInBounds = (tx: number, ty: number) =>
    tx >= 0 && tx < level.gridWidth && ty >= 0 && ty < level.gridHeight;

  const isBlockedAhead = () => {
    const { dx, dy } = DIR_DELTA[dir];
    const nx = x + dx;
    const ny = y + dy;
    return !isInBounds(nx, ny) || hasAsteroidAt(nx, ny, altitude);
  };

  const hasFuelCellHere = () =>
    cfg.fuelCells.some((f) => f.x === x && f.y === y && !collectedSet.has(f.id));

  const pushStep = (
    node: CommandNode,
    action: ExecutionStep['action'],
    extra?: Partial<ExecutionStep>
  ) => {
    stepsExecuted += 1;
    trace.push({
      stepIndex: stepsExecuted,
      blockId: node.id,
      blockType: node.type,
      action,
      x,
      y,
      dir,
      altitude,
      fuel,
      counterValue: counter,
      ...extra,
    });
  };

  const moveOneTile = (node: CommandNode, action: 'thrust' | 'boost'): boolean => {
    if (fuel <= 0) {
      failureCode = 'OUT_OF_FUEL';
      failureNote = 'Fuel tank ran dry! Collect a glowing fuel cell or use a shorter flight path.';
      pushStep(node, 'hazard', { note: failureNote });
      return false;
    }
    const { dx, dy } = DIR_DELTA[dir];
    const nx = x + dx;
    const ny = y + dy;
    if (!isInBounds(nx, ny)) {
      collisions += 1;
      failureCode = 'OUT_OF_BOUNDS';
      failureNote = 'Your rocket drifted outside the orbital sector boundaries!';
      pushStep(node, 'collision', { note: failureNote });
      return false;
    }
    fuel -= 1;
    if (hasAsteroidAt(nx, ny, altitude)) {
      collisions += 1;
      failureCode = 'HIT_HAZARD';
      failureNote = `Asteroid impact at (${nx}, ${ny}) at altitude ${altitude}! Steer around or change altitude.`;
      pushStep(node, 'hazard', { x: nx, y: ny, note: failureNote });
      return false;
    }
    x = nx;
    y = ny;

    // Boost ring grants +1 fuel recharge when flying through it
    const ring = cfg.boostRings.find((r) => r.x === x && r.y === y && !usedRingSet.has(r.id));
    let note = `Thrust to (${x}, ${y}) · Fuel ${fuel}`;
    if (ring) {
      usedRingSet.add(ring.id);
      fuel = Math.min(cfg.maxFuel, fuel + 1);
      note = `Boost ring! Recharged +1 fuel (${fuel}/${cfg.maxFuel}).`;
    }
    pushStep(node, action, { note });
    return true;
  };

  const evalNodes = (nodes: CommandNode[], depth: number): boolean => {
    if (depth > MAX_RECURSION_DEPTH) {
      failureCode = 'STEP_LIMIT_EXCEEDED';
      failureNote = 'Function recursion limit reached.';
      return false;
    }
    for (const node of nodes) {
      if (stepsExecuted >= stepLimit) {
        failureCode = 'STEP_LIMIT_EXCEEDED';
        failureNote = `Flight computer reached the ${stepLimit}-step safety limit.`;
        return false;
      }
      recordExec(node.type);

      switch (node.type) {
        case 'thrust_forward':
        case 'move_forward': {
          if (!moveOneTile(node, 'thrust')) return false;
          break;
        }
        case 'move_steps': {
          const steps = Math.max(1, Math.min(8, Number(node.count || 1)));
          for (let i = 0; i < steps; i++) {
            if (!moveOneTile(node, 'thrust')) return false;
          }
          break;
        }
        case 'boost_thrust': {
          for (let i = 0; i < 2; i++) {
            if (!moveOneTile(node, 'boost')) return false;
          }
          break;
        }
        case 'steer_left':
        case 'turn_left': {
          dir = turnLeft(dir);
          pushStep(node, 'turn', { note: `Steered left to face ${dir}.` });
          break;
        }
        case 'steer_right':
        case 'turn_right': {
          dir = turnRight(dir);
          pushStep(node, 'turn', { note: `Steered right to face ${dir}.` });
          break;
        }
        case 'face_direction': {
          if (node.direction) dir = node.direction;
          pushStep(node, 'turn', { note: `Aligned heading to ${dir}.` });
          break;
        }
        case 'turn_degrees': {
          dir = turnByDegrees(dir, Number(node.degrees || 90));
          pushStep(node, 'turn', { note: `Rotated heading to ${dir}.` });
          break;
        }
        case 'change_altitude': {
          if (fuel <= 0) {
            failureCode = 'OUT_OF_FUEL';
            failureNote = 'Not enough fuel to change altitude!';
            pushStep(node, 'hazard', { note: failureNote });
            return false;
          }
          const delta = Number(node.altitudeDelta ?? node.delta ?? 1);
          altitude = Math.max(1, Math.min(3, altitude + (delta >= 0 ? 1 : -1)));
          fuel -= 1;
          pushStep(node, 'altitude', {
            note: `Adjusted altitude to Band ${altitude} · Fuel ${fuel}.`,
          });
          break;
        }
        case 'refuel_cell':
        case 'collect_item': {
          const cell = cfg.fuelCells.find(
            (f) => f.x === x && f.y === y && !collectedSet.has(f.id)
          );
          if (cell) {
            collectedSet.add(cell.id);
            collectedIds.push(cell.id);
            fuel = Math.min(cfg.maxFuel, fuel + cell.amount);
            pushStep(node, 'refuel', {
              collectedId: cell.id,
              note: `Refueled +${cell.amount} (Fuel ${fuel}/${cfg.maxFuel}).`,
            });
          } else {
            pushStep(node, 'wait', { note: 'No fuel cell at this coordinate.' });
          }
          break;
        }
        case 'land_pad': {
          if (x === cfg.targetPad.x && y === cfg.targetPad.y) {
            if (altitude === cfg.targetAltitude) {
              landedOnPad = true;
              pushStep(node, 'land', { note: 'Touchdown confirmed on orbital landing pad!' });
            } else {
              failureCode = 'WRONG_ALTITUDE';
              failureNote = `You are above the pad at altitude ${altitude}, but docking requires altitude ${cfg.targetAltitude}!`;
              pushStep(node, 'collision', { note: failureNote });
              return false;
            }
          } else {
            pushStep(node, 'wait', { note: 'Not aligned over the orbital landing pad yet.' });
          }
          break;
        }
        case 'repeat_times': {
          const times = Math.max(0, Math.min(30, Number(node.count || 0)));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
            if (landedOnPad) return true;
          }
          break;
        }
        case 'repeat_until_goal': {
          let guard = 0;
          while (!(x === cfg.targetPad.x && y === cfg.targetPad.y) && guard < 40) {
            guard += 1;
            if (!evalNodes(node.body || [], depth + 1)) return false;
            if (landedOnPad) return true;
          }
          break;
        }
        case 'set_counter': {
          counter = Number(node.value ?? 0);
          pushStep(node, 'counter', { note: `Counter set to ${counter}.` });
          break;
        }
        case 'change_counter': {
          counter += Number(node.delta ?? 1);
          pushStep(node, 'counter', { note: `Counter changed to ${counter}.` });
          break;
        }
        case 'repeat_counter': {
          const times = Math.max(0, Math.min(30, counter));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_path_ahead': {
          if (!isBlockedAhead()) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_path_blocked': {
          if (isBlockedAhead()) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_else_path_blocked': {
          const branch = isBlockedAhead() ? node.body || [] : node.elseBody || [];
          if (!evalNodes(branch, depth + 1)) return false;
          break;
        }
        case 'if_object_here': {
          if (hasFuelCellHere()) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_counter_compare': {
          if (compareCounter(counter, node.compareOp, Number(node.value ?? 0))) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'myRoutine'];
          if (fnBody) {
            pushStep(node, 'call_function', { note: `Calling ${node.fnName || 'myRoutine'}().` });
            if (!evalNodes(fnBody, depth + 1)) return false;
          }
          break;
        }
        case 'wait': {
          pushStep(node, 'wait', { note: 'Holding orbital hover.' });
          break;
        }
        default:
          break;
      }
    }
    return true;
  };

  evalNodes(ast.main, 0);

  const atPad = x === cfg.targetPad.x && y === cfg.targetPad.y;
  const altitudeOk = altitude === cfg.targetAltitude;
  const requiresExplicitLand = (level.requiredBlocksExecuted || []).includes('land_pad');
  const reachedGoal = atPad && altitudeOk && (!requiresExplicitLand || landedOnPad);

  const checks: RequirementCheckResult[] = [
    {
      id: 'pad_dock',
      label: 'Reach Orbital Landing Pad',
      passed: atPad,
      detail: atPad
        ? `Docked at pad (${cfg.targetPad.x}, ${cfg.targetPad.y}).`
        : `Stopped at (${x}, ${y}); target pad is (${cfg.targetPad.x}, ${cfg.targetPad.y}).`,
    },
    {
      id: 'altitude_check',
      label: `Match Landing Altitude (Band ${cfg.targetAltitude})`,
      passed: altitudeOk,
      detail: altitudeOk
        ? `Altitude matched Band ${altitude}.`
        : `Current altitude is Band ${altitude}; target is Band ${cfg.targetAltitude}.`,
    },
    {
      id: 'fuel_check',
      label: 'Maintain Fuel Reserve',
      passed: (failureCode as ExecutionFailureCode) !== 'OUT_OF_FUEL',
      detail: `Fuel remaining: ${fuel}/${cfg.maxFuel}.`,
    },
  ];

  const reqBlockFail = checkBlockRequirements(level, ast, blocksExecuted, checks);
  if (failureCode === 'NONE') {
    if (!atPad) {
      failureCode = 'GOAL_NOT_REACHED';
      failureNote = 'Your rocket has not reached the orbital landing pad yet. Add more thrust or adjust your heading!';
    } else if (!altitudeOk) {
      failureCode = 'WRONG_ALTITUDE';
      failureNote = `You reached the pad coordinates, but at altitude ${altitude}. Adjust altitude to Band ${cfg.targetAltitude}!`;
    } else if (reqBlockFail !== 'NONE') {
      failureCode = reqBlockFail;
      failureNote = 'Mission reached the pad, but check the required coding blocks.';
    }
  }

  const passed = failureCode === 'NONE' && reachedGoal && checks.every((c) => c.passed);
  if (passed) {
    trace.push({
      stepIndex: stepsExecuted + 1,
      blockId: 'goal',
      blockType: 'land_pad',
      action: 'goal_reached',
      x,
      y,
      dir,
      altitude,
      fuel,
      note: 'Orbital docking complete!',
    });
  }

  return {
    passed,
    reachedGoal,
    failureCode,
    feedbackMessage: passed
      ? `Touchdown! Your rocket docked cleanly with ${fuel} fuel remaining.`
      : failureNote || 'Adjust your flight path and try launching again.',
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds,
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions,
    finalPosition: { x, y, dir },
    trace,
    requirementChecks: checks,
    stars: computeStars(passed, ast.totalBlocks, level.maxBlocks, collisions),
    engineTelemetry: {
      engineType: 'flight',
      fuelRemaining: fuel,
      maxFuel: cfg.maxFuel,
      altitude,
      targetAltitude: cfg.targetAltitude,
      landedOnPad: passed,
      conceptDemonstrated: level.concepts?.[0] || 'spaceflight loops',
    },
  };
}

// ============================================================================
// ENGINE 3 — PATTERN & MATCHING (`pattern`)
// ============================================================================

export function executePatternProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const cfg = level.patternConfig || {
    boardWidth: level.gridWidth,
    boardHeight: level.gridHeight,
    targetCells: [],
    starterCells: [],
    paletteColors: ['coral', 'sky', 'gold', 'mint', 'violet'],
    paletteShapes: ['square', 'circle', 'star', 'diamond'],
    symmetryRule: 'none',
    matchThresholdPercent: 100,
  };

  let x = level.start.x;
  let y = level.start.y;
  let dir: CardinalDirection = level.start.dir;
  let brushColor: PatternColorId = cfg.paletteColors[0] || 'coral';
  let brushShape: PatternShapeId = cfg.paletteShapes[0] || 'square';
  let counter = 0;
  let stepsExecuted = 0;
  let collisions = 0;
  let failureCode: ExecutionFailureCode = 'NONE';
  let failureNote = '';

  const board = new Map<string, PatternCellSpec>();
  for (const starter of cfg.starterCells || []) {
    board.set(`${starter.x},${starter.y}`, { ...starter });
  }

  const blocksExecuted: Record<string, number> = {};
  const trace: ExecutionStep[] = [];
  const stepLimit = Math.min(MAX_ENGINE_STEPS, Math.max(30, level.maxSteps || 100));

  const pushStep = (
    node: CommandNode,
    action: ExecutionStep['action'],
    extra?: Partial<ExecutionStep>
  ) => {
    stepsExecuted += 1;
    trace.push({
      stepIndex: stepsExecuted,
      blockId: node.id,
      blockType: node.type,
      action,
      x,
      y,
      dir,
      tileColor: brushColor,
      tileShape: brushShape,
      counterValue: counter,
      ...extra,
    });
  };

  const stampCell = (
    node: CommandNode,
    tx: number,
    ty: number,
    color: PatternColorId,
    shape: PatternShapeId,
    note: string
  ) => {
    if (tx < 0 || tx >= cfg.boardWidth || ty < 0 || ty >= cfg.boardHeight) return;
    board.set(`${tx},${ty}`, { x: tx, y: ty, color, shape });
    pushStep(node, 'stamp', { x: tx, y: ty, tileColor: color, tileShape: shape, note });
  };

  const moveCursorBy = (node: CommandNode, moveDir: CardinalDirection, count: number): boolean => {
    const { dx, dy } = DIR_DELTA[moveDir];
    for (let i = 0; i < count; i++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= cfg.boardWidth || ny < 0 || ny >= cfg.boardHeight) {
        collisions += 1;
        failureCode = 'OUT_OF_BOUNDS';
        failureNote = `Pattern cursor moved off the ${cfg.boardWidth}×${cfg.boardHeight} mosaic board!`;
        pushStep(node, 'collision', { note: failureNote });
        return false;
      }
      x = nx;
      y = ny;
      dir = moveDir;
      pushStep(node, 'move', { note: `Moved cursor to (${x}, ${y}).` });
    }
    return true;
  };

  const evalNodes = (nodes: CommandNode[], depth: number): boolean => {
    if (depth > MAX_RECURSION_DEPTH) {
      failureCode = 'STEP_LIMIT_EXCEEDED';
      failureNote = 'Pattern routine recursion limit reached.';
      return false;
    }
    for (const node of nodes) {
      if (stepsExecuted >= stepLimit) {
        failureCode = 'STEP_LIMIT_EXCEEDED';
        failureNote = `Pattern studio reached the ${stepLimit}-step limit.`;
        return false;
      }
      blocksExecuted[node.type] = (blocksExecuted[node.type] || 0) + 1;

      switch (node.type) {
        case 'set_brush_color': {
          if (node.color) brushColor = node.color as PatternColorId;
          if (node.shape) brushShape = node.shape as PatternShapeId;
          pushStep(node, 'counter', { note: `Brush set to ${brushColor} ${brushShape}.` });
          break;
        }
        case 'stamp_tile': {
          const c = (node.color as PatternColorId) || brushColor;
          const s = (node.shape as PatternShapeId) || brushShape;
          stampCell(node, x, y, c, s, `Stamped ${c} ${s} at (${x}, ${y}).`);
          break;
        }
        case 'mirror_stamp': {
          const c = (node.color as PatternColorId) || brushColor;
          const s = (node.shape as PatternShapeId) || brushShape;
          stampCell(node, x, y, c, s, `Stamped ${c} ${s} at (${x}, ${y}).`);
          const mx = cfg.symmetryRule === 'mirror_y' ? x : cfg.boardWidth - 1 - x;
          const my = cfg.symmetryRule === 'mirror_y' ? cfg.boardHeight - 1 - y : y;
          if (mx !== x || my !== y) {
            stampCell(node, mx, my, c, s, `Mirrored ${c} ${s} at (${mx}, ${my}).`);
          }
          break;
        }
        case 'move_cursor': {
          const targetDir = node.direction || dir;
          const count = Math.max(1, Math.min(8, Number(node.count || 1)));
          if (!moveCursorBy(node, targetDir, count)) return false;
          break;
        }
        case 'move_forward': {
          if (!moveCursorBy(node, dir, 1)) return false;
          break;
        }
        case 'move_steps': {
          if (!moveCursorBy(node, dir, Math.max(1, Math.min(8, Number(node.count || 1))))) return false;
          break;
        }
        case 'turn_left': {
          dir = turnLeft(dir);
          pushStep(node, 'turn', { note: `Turned cursor left (${dir}).` });
          break;
        }
        case 'turn_right': {
          dir = turnRight(dir);
          pushStep(node, 'turn', { note: `Turned cursor right (${dir}).` });
          break;
        }
        case 'face_direction': {
          if (node.direction) dir = node.direction;
          pushStep(node, 'turn', { note: `Cursor facing ${dir}.` });
          break;
        }
        case 'repeat_times': {
          const times = Math.max(0, Math.min(30, Number(node.count || 0)));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'set_counter': {
          counter = Number(node.value ?? 0);
          pushStep(node, 'counter', { note: `Counter set to ${counter}.` });
          break;
        }
        case 'change_counter': {
          counter += Number(node.delta ?? 1);
          pushStep(node, 'counter', { note: `Counter updated to ${counter}.` });
          break;
        }
        case 'repeat_counter': {
          const times = Math.max(0, Math.min(30, counter));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_counter_compare': {
          if (compareCounter(counter, node.compareOp, Number(node.value ?? 0))) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'myPattern'];
          if (fnBody) {
            pushStep(node, 'call_function', { note: `Running ${node.fnName || 'myPattern'}().` });
            if (!evalNodes(fnBody, depth + 1)) return false;
          }
          break;
        }
        default:
          break;
      }
    }
    return true;
  };

  evalNodes(ast.main, 0);

  const targetCount = cfg.targetCells.length;
  let matchedCount = 0;
  for (const target of cfg.targetCells) {
    const placed = board.get(`${target.x},${target.y}`);
    if (placed && placed.color === target.color && placed.shape === target.shape) {
      matchedCount += 1;
    }
  }
  const matchPercent = targetCount > 0 ? Math.round((matchedCount / targetCount) * 100) : 100;
  const threshold = cfg.matchThresholdPercent ?? 100;
  const patternMatched = matchPercent >= threshold;

  const checks: RequirementCheckResult[] = [
    {
      id: 'pattern_match',
      label: 'Match Target Pattern',
      passed: patternMatched,
      detail: `${matchedCount}/${targetCount} target tiles matched (${matchPercent}%).`,
    },
  ];
  const reqFail = checkBlockRequirements(level, ast, blocksExecuted, checks);
  if (failureCode === 'NONE') {
    if (!patternMatched) {
      failureCode = 'PATTERN_MISMATCH';
      failureNote = `Matched ${matchedCount} of ${targetCount} pattern tiles (${matchPercent}%). Check your brush colors and stamp positions!`;
    } else if (reqFail !== 'NONE') {
      failureCode = reqFail;
      failureNote = 'Pattern matched, but include all required coding blocks.';
    }
  }

  const passed = failureCode === 'NONE' && patternMatched && checks.every((c) => c.passed);
  if (passed) {
    trace.push({
      stepIndex: stepsExecuted + 1,
      blockId: 'goal',
      blockType: 'stamp_tile',
      action: 'goal_reached',
      x,
      y,
      dir,
      note: 'Mosaic pattern complete!',
    });
  }

  return {
    passed,
    reachedGoal: patternMatched,
    failureCode,
    feedbackMessage: passed
      ? `Brilliant mosaic! ${matchedCount}/${targetCount} tiles matched the target pattern.`
      : failureNote || 'Keep refining your pattern sequence!',
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds: [],
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions,
    finalPosition: { x, y, dir },
    trace,
    requirementChecks: checks,
    stars: computeStars(passed, ast.totalBlocks, level.maxBlocks, collisions),
    engineTelemetry: {
      engineType: 'pattern',
      placedTiles: Array.from(board.values()),
      matchedCellCount: matchedCount,
      targetCellCount: targetCount,
      matchPercent,
      conceptDemonstrated: level.concepts?.[0] || 'pattern recognition',
    },
  };
}

// ============================================================================
// ENGINE 4 — CONSTRUCTION & ENGINEERING (`construction`)
// ============================================================================

function evaluateStructuralIntegrity(
  parts: ConstructionPartSpec[],
  terrainProfile: Array<'ground' | 'gap' | 'water'>
): { supportedCount: number; unsupportedParts: ConstructionPartSpec[]; integrityPercent: number } {
  if (parts.length === 0) {
    return { supportedCount: 0, unsupportedParts: [], integrityPercent: 0 };
  }
  const partMap = new Map<string, ConstructionPartSpec>();
  for (const p of parts) partMap.set(`${p.x},${p.y}`, p);

  // Iterative grounded support propagation
  const grounded = new Set<string>();
  let changed = true;
  let iter = 0;
  while (changed && iter < 25) {
    changed = false;
    iter += 1;
    for (const p of parts) {
      const key = `${p.x},${p.y}`;
      if (grounded.has(key)) continue;

      if (p.y === 0) {
        // Ground-level pillars/walls/decks directly on solid ground are grounded
        if (terrainProfile[p.x] === 'ground') {
          grounded.add(key);
          changed = true;
        }
      } else {
        // Resting directly on a grounded part below
        if (grounded.has(`${p.x},${p.y - 1}`)) {
          grounded.add(key);
          changed = true;
        }
      }

      // Horizontal structural beams & decks can cantilever up to span 2 from grounded supports
      if (!grounded.has(key) && (p.part === 'beam' || p.part === 'deck')) {
        for (const offset of [-1, 1, -2, 2]) {
          const neighbor = partMap.get(`${p.x + offset},${p.y}`);
          if (neighbor && grounded.has(`${p.x + offset},${p.y}`)) {
            // For span 2, verify continuous beam/deck bridge at offset/2
            if (Math.abs(offset) === 2) {
              const midKey = `${p.x + offset / 2},${p.y}`;
              if (!partMap.has(midKey)) continue;
            }
            grounded.add(key);
            changed = true;
            break;
          }
        }
      }
    }
  }

  const unsupportedParts = parts.filter((p) => !grounded.has(`${p.x},${p.y}`));
  const supportedCount = parts.length - unsupportedParts.length;
  const integrityPercent = Math.round((supportedCount / parts.length) * 100);
  return { supportedCount, unsupportedParts, integrityPercent };
}

export function executeConstructionProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const cfg = level.constructionConfig || {
    siteWidth: level.gridWidth,
    siteHeight: Math.max(2, level.gridHeight),
    terrainProfile: Array.from({ length: level.gridWidth }, () => 'ground' as const),
    targets: [],
    starterParts: [],
    requiredSpan: 2,
    budgetParts: 16,
    loadWeight: 10,
    requireLoadTest: true,
  };

  let x = level.start.x;
  let y = level.start.y;
  let dir: CardinalDirection = level.start.dir;
  let counter = 0;
  let stepsExecuted = 0;
  let collisions = 0;
  let loadTestRun = false;
  let loadTestPassed = false;
  let failureCode: ExecutionFailureCode = 'NONE';
  let failureNote = '';

  const placedMap = new Map<string, ConstructionPartSpec>();
  for (const starter of cfg.starterParts || []) {
    placedMap.set(`${starter.x},${starter.y}`, { ...starter });
  }

  const blocksExecuted: Record<string, number> = {};
  const trace: ExecutionStep[] = [];
  const stepLimit = Math.min(MAX_ENGINE_STEPS, Math.max(30, level.maxSteps || 100));

  const pushStep = (
    node: CommandNode,
    action: ExecutionStep['action'],
    extra?: Partial<ExecutionStep>
  ) => {
    stepsExecuted += 1;
    trace.push({
      stepIndex: stepsExecuted,
      blockId: node.id,
      blockType: node.type,
      action,
      x,
      y,
      dir,
      counterValue: counter,
      ...extra,
    });
  };

  const placePart = (node: CommandNode, part: ConstructionPartType): boolean => {
    if (placedMap.size >= cfg.budgetParts && !placedMap.has(`${x},${y}`)) {
      collisions += 1;
      failureCode = 'MAX_BLOCKS_EXCEEDED';
      failureNote = `Engineering material budget reached (${cfg.budgetParts} parts max).`;
      pushStep(node, 'collision', { note: failureNote });
      return false;
    }
    placedMap.set(`${x},${y}`, { x, y, part });
    pushStep(node, 'build', { partType: part, note: `Placed ${part} at (${x}, ${y}).` });
    return true;
  };

  const moveCrane = (node: CommandNode, moveDir: CardinalDirection, count: number): boolean => {
    // For side-view / isometric construction sites: E/W moves X, N moves up (+1 layer), S moves down (-1 layer)
    const dx = moveDir === 'E' ? 1 : moveDir === 'W' ? -1 : 0;
    const dy = moveDir === 'N' ? 1 : moveDir === 'S' ? -1 : 0;
    for (let i = 0; i < count; i++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= cfg.siteWidth || ny < 0 || ny >= cfg.siteHeight) {
        collisions += 1;
        failureCode = 'OUT_OF_BOUNDS';
        failureNote = `Builder crane reached the boundary of the ${cfg.siteWidth}×${cfg.siteHeight} site!`;
        pushStep(node, 'collision', { note: failureNote });
        return false;
      }
      x = nx;
      y = ny;
      dir = moveDir;
      pushStep(node, 'move', { note: `Moved crane to (${x}, level ${y}).` });
    }
    return true;
  };

  const evalNodes = (nodes: CommandNode[], depth: number): boolean => {
    if (depth > MAX_RECURSION_DEPTH) {
      failureCode = 'STEP_LIMIT_EXCEEDED';
      failureNote = 'Construction routine recursion limit reached.';
      return false;
    }
    for (const node of nodes) {
      if (stepsExecuted >= stepLimit) {
        failureCode = 'STEP_LIMIT_EXCEEDED';
        failureNote = `Construction sequence exceeded ${stepLimit} steps.`;
        return false;
      }
      blocksExecuted[node.type] = (blocksExecuted[node.type] || 0) + 1;

      switch (node.type) {
        case 'move_crane': {
          const targetDir = node.direction || dir;
          const count = Math.max(1, Math.min(8, Number(node.count || 1)));
          if (!moveCrane(node, targetDir, count)) return false;
          break;
        }
        case 'move_forward': {
          if (!moveCrane(node, dir, 1)) return false;
          break;
        }
        case 'move_backward': {
          const opp: Record<CardinalDirection, CardinalDirection> = { N: 'S', S: 'N', E: 'W', W: 'E' };
          if (!moveCrane(node, opp[dir], 1)) return false;
          break;
        }
        case 'turn_left': {
          dir = turnLeft(dir);
          pushStep(node, 'turn', { note: `Crane aligned ${dir}.` });
          break;
        }
        case 'turn_right': {
          dir = turnRight(dir);
          pushStep(node, 'turn', { note: `Crane aligned ${dir}.` });
          break;
        }
        case 'face_direction': {
          if (node.direction) dir = node.direction;
          pushStep(node, 'turn', { note: `Crane aligned ${dir}.` });
          break;
        }
        case 'place_pillar': {
          if (!placePart(node, 'pillar')) return false;
          break;
        }
        case 'place_beam': {
          if (!placePart(node, 'beam')) return false;
          break;
        }
        case 'place_deck': {
          if (!placePart(node, 'deck')) return false;
          break;
        }
        case 'place_wall': {
          if (!placePart(node, 'wall')) return false;
          break;
        }
        case 'run_load_test': {
          loadTestRun = true;
          const integrity = evaluateStructuralIntegrity(
            Array.from(placedMap.values()),
            cfg.terrainProfile
          );
          const targetsCovered = cfg.targets.every((t) => {
            const p = placedMap.get(`${t.x},${t.y}`);
            return p && p.part === t.part;
          });
          loadTestPassed = integrity.integrityPercent === 100 && targetsCovered;
          pushStep(node, 'load_test', {
            note: loadTestPassed
              ? `Load test passed! Structure holds ${cfg.loadWeight}t cleanly.`
              : `Load test failed — integrity ${integrity.integrityPercent}%. Check grounded supports!`,
          });
          break;
        }
        case 'repeat_times': {
          const times = Math.max(0, Math.min(25, Number(node.count || 0)));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'set_counter': {
          counter = Number(node.value ?? 0);
          pushStep(node, 'counter', { note: `Counter set to ${counter}.` });
          break;
        }
        case 'change_counter': {
          counter += Number(node.delta ?? 1);
          pushStep(node, 'counter', { note: `Counter updated to ${counter}.` });
          break;
        }
        case 'repeat_counter': {
          const times = Math.max(0, Math.min(25, counter));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'buildSection'];
          if (fnBody) {
            pushStep(node, 'call_function', { note: `Running ${node.fnName || 'buildSection'}().` });
            if (!evalNodes(fnBody, depth + 1)) return false;
          }
          break;
        }
        default:
          break;
      }
    }
    return true;
  };

  evalNodes(ast.main, 0);

  const allParts = Array.from(placedMap.values());
  const integrity = evaluateStructuralIntegrity(allParts, cfg.terrainProfile);
  let matchedTargets = 0;
  for (const t of cfg.targets) {
    const p = placedMap.get(`${t.x},${t.y}`);
    if (p && p.part === t.part) matchedTargets += 1;
  }
  const blueprintComplete = matchedTargets === cfg.targets.length;
  const finalLoadPassed = cfg.requireLoadTest
    ? loadTestRun && loadTestPassed
    : integrity.integrityPercent === 100 && blueprintComplete;

  const checks: RequirementCheckResult[] = [
    {
      id: 'blueprint_parts',
      label: 'Complete Engineering Blueprint',
      passed: blueprintComplete,
      detail: `${matchedTargets}/${cfg.targets.length} blueprint components placed.`,
    },
    {
      id: 'structural_support',
      label: 'Structural Stability & Ground Support',
      passed: integrity.integrityPercent === 100 && allParts.length > 0,
      detail: `Integrity ${integrity.integrityPercent}% (${integrity.supportedCount}/${allParts.length} parts supported).`,
    },
    {
      id: 'load_test',
      label: cfg.requireLoadTest ? 'Run & Pass Structural Load Test' : 'Verify Load Capacity',
      passed: finalLoadPassed,
      detail: finalLoadPassed
        ? `Passed ${cfg.loadWeight}t structural load test.`
        : cfg.requireLoadTest && !loadTestRun
          ? 'Add the "Run Load Test" block at the end of your build!'
          : 'Structure needs grounded pillars supporting every span.',
    },
  ];

  const reqFail = checkBlockRequirements(level, ast, blocksExecuted, checks);
  if (failureCode === 'NONE') {
    if (integrity.integrityPercent < 100) {
      failureCode = 'STRUCTURE_UNSUPPORTED';
      failureNote = `Some parts are unsupported (${integrity.integrityPercent}% stability). Anchor pillars on solid ground before spanning beams/decks!`;
    } else if (!blueprintComplete) {
      failureCode = 'GOAL_NOT_REACHED';
      failureNote = `Placed ${matchedTargets}/${cfg.targets.length} required structure parts. Finish the full blueprint!`;
    } else if (!finalLoadPassed) {
      failureCode = 'LOAD_TEST_FAILED';
      failureNote = cfg.requireLoadTest && !loadTestRun
        ? 'Great build! Now add "Run Load Test" to certify the structure.'
        : 'The structure could not pass the load test. Reinforce supports and retest!';
    } else if (reqFail !== 'NONE') {
      failureCode = reqFail;
      failureNote = 'Structure passed, but check the required coding blocks.';
    }
  }

  const passed = failureCode === 'NONE' && finalLoadPassed && blueprintComplete && checks.every((c) => c.passed);
  if (passed) {
    trace.push({
      stepIndex: stepsExecuted + 1,
      blockId: 'goal',
      blockType: 'run_load_test',
      action: 'goal_reached',
      x,
      y,
      dir,
      note: 'Bridge / structure certified safe!',
    });
  }

  return {
    passed,
    reachedGoal: blueprintComplete && finalLoadPassed,
    failureCode,
    feedbackMessage: passed
      ? `Engineering success! Your ${allParts.length}-part structure passed the ${cfg.loadWeight}t load test.`
      : failureNote || 'Refine your supports and run the load test again.',
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds: [],
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions,
    finalPosition: { x, y, dir },
    trace,
    requirementChecks: checks,
    stars: computeStars(passed, ast.totalBlocks, level.maxBlocks, collisions),
    engineTelemetry: {
      engineType: 'construction',
      placedParts: allParts,
      supportedPartCount: integrity.supportedCount,
      loadTestRun,
      loadTestPassed: finalLoadPassed,
      structuralIntegrityPercent: integrity.integrityPercent,
      conceptDemonstrated: level.concepts?.[0] || 'structural engineering',
    },
  };
}

// ============================================================================
// ENGINE 5 — SIMULATION & FACTORY AUTOMATION (`automation`)
// ============================================================================

export function executeAutomationProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const cfg = level.automationConfig || {
    beltLength: 5,
    stations: [],
    spawnQueue: [
      { id: 'item-1', color: 'red', kind: 'crate' },
      { id: 'item-2', color: 'blue', kind: 'crate' },
    ],
    requiredSortedCount: 2,
    maxMisroutes: 0,
    requireProcessing: false,
  };

  let itemIdx = 0;
  let activeItem = cfg.spawnQueue[0] ? { ...cfg.spawnQueue[0], processed: false } : null;
  let beltPos = 0;
  let diverterOpen = false;
  let sortedCount = 0;
  let misroutedCount = 0;
  let processedCount = 0;
  let counter = 0;
  let stepsExecuted = 0;
  let collisions = 0;
  let failureCode: ExecutionFailureCode = 'NONE';
  let failureNote = '';

  const collectedIds: string[] = [];
  const blocksExecuted: Record<string, number> = {};
  const trace: ExecutionStep[] = [];
  const stepLimit = Math.min(MAX_ENGINE_STEPS, Math.max(40, level.maxSteps || 120));

  const pushStep = (
    node: CommandNode,
    action: ExecutionStep['action'],
    extra?: Partial<ExecutionStep>
  ) => {
    stepsExecuted += 1;
    trace.push({
      stepIndex: stepsExecuted,
      blockId: node.id,
      blockType: node.type,
      action,
      x: beltPos,
      y: diverterOpen ? 1 : 0,
      dir: 'E',
      beltItemColor: activeItem ? activeItem.color : null,
      diverterOpen,
      counterValue: counter,
      ...extra,
    });
  };

  const loadNextItem = () => {
    itemIdx += 1;
    beltPos = 0;
    activeItem = cfg.spawnQueue[itemIdx] ? { ...cfg.spawnQueue[itemIdx], processed: false } : null;
  };

  const routeActiveItem = (node: CommandNode, targetColor: FactoryItemColor) => {
    if (!activeItem) {
      pushStep(node, 'wait', { note: 'Conveyor belt has no remaining items.' });
      return;
    }
    const needsProc = Boolean(cfg.requireProcessing || activeItem.needsProcessing);
    const matchesColor = activeItem.color === targetColor;
    const procOk = !needsProc || activeItem.processed;

    if (matchesColor && procOk) {
      sortedCount += 1;
      collectedIds.push(activeItem.id);
      pushStep(node, 'divert', {
        collectedId: activeItem.id,
        note: `Sorted ${activeItem.color} ${activeItem.kind} into ${targetColor} bin (${sortedCount}/${cfg.requiredSortedCount}).`,
      });
    } else {
      misroutedCount += 1;
      collisions += 1;
      const reason = !matchesColor
        ? `Misrouted ${activeItem.color} item into ${targetColor} bin!`
        : `Sent unprocessed ${activeItem.color} item to bin before running the factory machine!`;
      pushStep(node, 'collision', { note: reason });
      if (misroutedCount > cfg.maxMisroutes && failureCode === 'NONE') {
        failureCode = 'FACTORY_MISROUTE';
        failureNote = reason;
      }
    }
    loadNextItem();
  };

  const evalNodes = (nodes: CommandNode[], depth: number): boolean => {
    if (depth > MAX_RECURSION_DEPTH) {
      failureCode = 'STEP_LIMIT_EXCEEDED';
      failureNote = 'Factory controller recursion limit reached.';
      return false;
    }
    for (const node of nodes) {
      if (stepsExecuted >= stepLimit) {
        failureCode = 'STEP_LIMIT_EXCEEDED';
        failureNote = `Factory line reached the ${stepLimit}-step cycle limit.`;
        return false;
      }
      blocksExecuted[node.type] = (blocksExecuted[node.type] || 0) + 1;

      switch (node.type) {
        case 'advance_belt': {
          if (!activeItem) {
            pushStep(node, 'wait', { note: 'All items in the batch have been dispatched.' });
          } else {
            beltPos = Math.min(cfg.beltLength - 1, beltPos + 1);
            pushStep(node, 'conveyor', {
              note: `Advanced ${activeItem.color} ${activeItem.kind} to station ${beltPos}.`,
            });
          }
          break;
        }
        case 'toggle_diverter': {
          diverterOpen = !diverterOpen;
          pushStep(node, 'divert', {
            note: diverterOpen ? 'Diverter gate switched OPEN.' : 'Diverter gate switched CLOSED.',
          });
          break;
        }
        case 'process_item': {
          if (activeItem) {
            activeItem.processed = true;
            processedCount += 1;
            pushStep(node, 'process', {
              note: `Processed ${activeItem.color} ${activeItem.kind} at assembly station.`,
            });
          } else {
            pushStep(node, 'wait', { note: 'No item under the processing arm.' });
          }
          break;
        }
        case 'route_to_bin': {
          const targetBin = (node.binName || node.color || 'red') as FactoryItemColor;
          routeActiveItem(node, targetBin);
          if (failureCode === 'FACTORY_MISROUTE') return false;
          break;
        }
        case 'if_item_color': {
          const expectedColor = (node.color || 'red') as FactoryItemColor;
          const match = Boolean(activeItem && activeItem.color === expectedColor);
          pushStep(node, 'condition', {
            note: `Sensor checked ${expectedColor}: ${match ? 'MATCH' : 'NO MATCH'}.`,
          });
          const branch = match ? node.body || [] : node.elseBody || [];
          if (!evalNodes(branch, depth + 1)) return false;
          break;
        }
        case 'repeat_times': {
          const times = Math.max(0, Math.min(30, Number(node.count || 0)));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'set_counter': {
          counter = Number(node.value ?? 0);
          pushStep(node, 'counter', { note: `Factory counter = ${counter}.` });
          break;
        }
        case 'change_counter': {
          counter += Number(node.delta ?? 1);
          pushStep(node, 'counter', { note: `Factory counter = ${counter}.` });
          break;
        }
        case 'repeat_counter': {
          const times = Math.max(0, Math.min(30, counter));
          for (let i = 0; i < times; i++) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'if_counter_compare': {
          if (compareCounter(counter, node.compareOp, Number(node.value ?? 0))) {
            if (!evalNodes(node.body || [], depth + 1)) return false;
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'sortCycle'];
          if (fnBody) {
            pushStep(node, 'call_function', { note: `Calling ${node.fnName || 'sortCycle'}().` });
            if (!evalNodes(fnBody, depth + 1)) return false;
          }
          break;
        }
        case 'wait': {
          pushStep(node, 'wait', { note: 'Paused conveyor line.' });
          break;
        }
        default:
          break;
      }
    }
    return true;
  };

  evalNodes(ast.main, 0);

  const throughputMet = sortedCount >= cfg.requiredSortedCount;
  const zeroMisrouteOk = misroutedCount <= cfg.maxMisroutes;

  const checks: RequirementCheckResult[] = [
    {
      id: 'factory_throughput',
      label: `Sort ${cfg.requiredSortedCount} Items Correctly`,
      passed: throughputMet,
      detail: `Sorted ${sortedCount}/${cfg.requiredSortedCount} items.`,
    },
    {
      id: 'factory_accuracy',
      label: `Keep Misroutes <= ${cfg.maxMisroutes}`,
      passed: zeroMisrouteOk,
      detail: `Misroutes: ${misroutedCount}.`,
    },
  ];
  const reqFail = checkBlockRequirements(level, ast, blocksExecuted, checks);
  if (failureCode === 'NONE') {
    if (!zeroMisrouteOk) {
      failureCode = 'FACTORY_MISROUTE';
      failureNote = `Factory line had ${misroutedCount} misrouted item(s). Check your color sensor branches!`;
    } else if (!throughputMet) {
      failureCode = 'FACTORY_UNDER_TARGET';
      failureNote = `Sorted ${sortedCount}/${cfg.requiredSortedCount} items. Loop through all packages on the conveyor!`;
    } else if (reqFail !== 'NONE') {
      failureCode = reqFail;
      failureNote = 'All packages sorted, but check the required coding blocks.';
    }
  }

  const passed = failureCode === 'NONE' && throughputMet && zeroMisrouteOk && checks.every((c) => c.passed);
  if (passed) {
    trace.push({
      stepIndex: stepsExecuted + 1,
      blockId: 'goal',
      blockType: 'route_to_bin',
      action: 'goal_reached',
      x: beltPos,
      y: 0,
      dir: 'E',
      note: 'Production batch sorted with 100% accuracy!',
    });
  }

  return {
    passed,
    reachedGoal: throughputMet && zeroMisrouteOk,
    failureCode,
    feedbackMessage: passed
      ? `Factory line certified! Sorted ${sortedCount}/${cfg.requiredSortedCount} packages cleanly.`
      : failureNote || 'Check your conveyor loop and color sensors.',
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds,
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions,
    finalPosition: { x: beltPos, y: 0, dir: 'E' },
    trace,
    requirementChecks: checks,
    stars: computeStars(passed, ast.totalBlocks, level.maxBlocks, collisions),
    engineTelemetry: {
      engineType: 'automation',
      sortedCount,
      requiredSortedCount: cfg.requiredSortedCount,
      misroutedCount,
      processedCount,
      diverterOpen,
      conceptDemonstrated: level.concepts?.[0] || 'factory automation',
    },
  };
}

// ============================================================================
// ENGINE 6 — ARCADE & INTERACTIVE GAME (`arcade`)
// ENGINE 7 — GAME CREATOR (`creator`)
// ============================================================================

const ARCADE_KEY_DELTA: Record<ArcadeKeyDirection, { dx: number; dy: number; dir: CardinalDirection }> = {
  up: { dx: 0, dy: -1, dir: 'N' },
  down: { dx: 0, dy: 1, dir: 'S' },
  left: { dx: -1, dy: 0, dir: 'W' },
  right: { dx: 1, dy: 0, dir: 'E' },
};

export function executeArcadeProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst,
  options?: EngineRuntimeOptions
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const baseCfg: ArcadeEngineConfig = level.arcadeConfig ||
    level.creatorConfig?.starterArcadeConfig || {
      arenaWidth: Math.max(5, level.gridWidth),
      arenaHeight: Math.max(5, level.gridHeight),
      playerStart: { x: level.start.x, y: level.start.y },
      coins: [{ id: 'coin-1', x: level.goal.x, y: level.goal.y, value: 10 }],
      hazards: [],
      goalScore: 10,
      initialLives: 3,
      timeLimitTicks: 24,
      scriptedInputs: [],
    };

  const cfg: ArcadeEngineConfig = {
    ...baseCfg,
    ...(options?.customArcadeConfig || {}),
    coins: (options?.customArcadeConfig?.coins || baseCfg.coins).map((c) => ({ ...c })),
    hazards: (options?.customArcadeConfig?.hazards || baseCfg.hazards).map((h) => ({ ...h })),
    scriptedInputs: options?.arcadeInputs ?? baseCfg.scriptedInputs ?? [],
  };

  let x = cfg.playerStart.x;
  let y = cfg.playerStart.y;
  let dir: CardinalDirection = 'E';
  let score = 0;
  let lives = cfg.initialLives;
  let winScore = cfg.goalScore;
  let counter = 0;
  let stepsExecuted = 0;
  let collisions = 0;
  let playerMoved = false;

  const coins = cfg.coins.map((c) => ({ ...c, collected: false }));
  const hazards = cfg.hazards.map((h) => ({
    ...h,
    baseX: h.x,
    baseY: h.y,
    curX: h.x,
    curY: h.y,
  }));

  const keyHandlers: Array<{ key?: ArcadeKeyDirection; node: CommandNode }> = [];
  const collectHandlers: CommandNode[] = [];
  const hazardHandlers: CommandNode[] = [];
  const setupNodes: CommandNode[] = [];
  const blocksExecuted: Record<string, number> = {};
  const collectedIds: string[] = [];
  const trace: ExecutionStep[] = [];

  for (const node of ast.main) {
    if (node.type === 'on_key_move') {
      keyHandlers.push({ key: node.keyName, node });
    } else if (node.type === 'on_collect_coin') {
      collectHandlers.push(node);
    } else if (node.type === 'on_hit_hazard') {
      hazardHandlers.push(node);
    } else {
      setupNodes.push(node);
    }
  }

  const pushStep = (
    node: CommandNode,
    action: ExecutionStep['action'],
    extra?: Partial<ExecutionStep>
  ) => {
    stepsExecuted += 1;
    trace.push({
      stepIndex: stepsExecuted,
      blockId: node.id,
      blockType: node.type,
      action,
      x,
      y,
      dir,
      score,
      lives,
      counterValue: counter,
      ...extra,
    });
  };

  const runActionNodes = (nodes: CommandNode[], activeKey?: ArcadeKeyDirection, depth = 0) => {
    if (depth > MAX_RECURSION_DEPTH || stepsExecuted >= MAX_ENGINE_STEPS) return;
    for (const node of nodes) {
      if (stepsExecuted >= MAX_ENGINE_STEPS) return;
      blocksExecuted[node.type] = (blocksExecuted[node.type] || 0) + 1;
      switch (node.type) {
        case 'set_win_score': {
          winScore = Math.max(5, Math.min(500, Number(node.value ?? cfg.goalScore)));
          pushStep(node, 'counter', { note: `Win score target set to ${winScore}.` });
          break;
        }
        case 'add_score': {
          const delta = Number(node.delta ?? node.value ?? 10);
          score = Math.max(0, score + delta);
          pushStep(node, 'arcade_score', { note: `Score ${delta >= 0 ? '+' : ''}${delta} (Total: ${score}).` });
          break;
        }
        case 'lose_life': {
          const loss = Math.max(1, Number(node.count ?? node.value ?? 1));
          lives = Math.max(0, lives - loss);
          collisions += 1;
          pushStep(node, 'arcade_hit', { note: `Lost ${loss} life (Lives left: ${lives}).` });
          break;
        }
        case 'spawn_coin': {
          const sx = Math.max(0, Math.min(cfg.arenaWidth - 1, Number(node.x ?? Math.floor(cfg.arenaWidth / 2))));
          const sy = Math.max(0, Math.min(cfg.arenaHeight - 1, Number(node.y ?? Math.floor(cfg.arenaHeight / 2))));
          coins.push({ id: `spawned-${coins.length + 1}`, x: sx, y: sy, value: 10, collected: false });
          pushStep(node, 'collect', { x: sx, y: sy, note: `Spawned coin at (${sx}, ${sy}).` });
          break;
        }
        case 'move_forward':
        case 'move_cursor': {
          const moveDir = activeKey
            ? ARCADE_KEY_DELTA[activeKey].dir
            : node.direction || dir;
          const { dx, dy } = DIR_DELTA[moveDir];
          const nx = Math.max(0, Math.min(cfg.arenaWidth - 1, x + dx));
          const ny = Math.max(0, Math.min(cfg.arenaHeight - 1, y + dy));
          if (nx !== x || ny !== y) playerMoved = true;
          x = nx;
          y = ny;
          dir = moveDir;
          pushStep(node, 'arcade_move', { note: `Player moved ${moveDir} to (${x}, ${y}).` });
          break;
        }
        case 'set_counter': {
          counter = Number(node.value ?? 0);
          pushStep(node, 'counter', { note: `Counter = ${counter}.` });
          break;
        }
        case 'change_counter': {
          counter += Number(node.delta ?? 1);
          pushStep(node, 'counter', { note: `Counter = ${counter}.` });
          break;
        }
        case 'repeat_times': {
          const times = Math.max(0, Math.min(20, Number(node.count || 0)));
          for (let i = 0; i < times; i++) {
            runActionNodes(node.body || [], activeKey, depth + 1);
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'gameRule'];
          if (fnBody) runActionNodes(fnBody, activeKey, depth + 1);
          break;
        }
        default:
          break;
      }
    }
  };

  // 1. Run setup blocks
  runActionNodes(setupNodes);

  // 2. Simulate deterministic tick loop over input trace
  const inputByTick = new Map<number, ArcadeInputEvent[]>();
  for (const evt of cfg.scriptedInputs) {
    const list = inputByTick.get(evt.tick) || [];
    list.push(evt);
    inputByTick.set(evt.tick, list);
  }

  let arcadeWon = false;
  let arcadeLost = false;
  const maxTicks = Math.min(60, Math.max(10, cfg.timeLimitTicks || 24));

  for (let tick = 0; tick < maxTicks; tick++) {
    if (arcadeWon || arcadeLost || stepsExecuted >= MAX_ENGINE_STEPS) break;

    // Move patrolling hazards deterministically
    for (const hz of hazards) {
      if (hz.patrolAxis && (hz.range || 0) > 0) {
        const range = hz.range || 1;
        const cycle = range * 2;
        const phase = tick % cycle;
        const offset = phase <= range ? phase : cycle - phase;
        hz.curX = hz.patrolAxis === 'x' ? Math.min(cfg.arenaWidth - 1, hz.baseX + offset) : hz.baseX;
        hz.curY = hz.patrolAxis === 'y' ? Math.min(cfg.arenaHeight - 1, hz.baseY + offset) : hz.baseY;
      }
    }

    // Handle player inputs on this tick
    const tickInputs = inputByTick.get(tick) || [];
    for (const evt of tickInputs) {
      for (const handler of keyHandlers) {
        if (!handler.key || handler.key === evt.key) {
          blocksExecuted[handler.node.type] = (blocksExecuted[handler.node.type] || 0) + 1;
          if (handler.node.body && handler.node.body.length > 0) {
            runActionNodes(handler.node.body, evt.key, 1);
          } else {
            // Default built-in move when on_key_move is used cleanly as a standalone controller block
            const d = ARCADE_KEY_DELTA[evt.key];
            const nx = Math.max(0, Math.min(cfg.arenaWidth - 1, x + d.dx));
            const ny = Math.max(0, Math.min(cfg.arenaHeight - 1, y + d.dy));
            if (nx !== x || ny !== y) playerMoved = true;
            x = nx;
            y = ny;
            dir = d.dir;
            pushStep(handler.node, 'arcade_move', {
              note: `Key ${evt.key.toUpperCase()} moved hero to (${x}, ${y}).`,
            });
          }
        }
      }
    }

    // Check coin pickup collision
    for (const coin of coins) {
      if (!coin.collected && coin.x === x && coin.y === y) {
        coin.collected = true;
        collectedIds.push(coin.id);
        for (const ch of collectHandlers) {
          blocksExecuted[ch.type] = (blocksExecuted[ch.type] || 0) + 1;
          if (ch.body && ch.body.length > 0) {
            runActionNodes(ch.body, undefined, 1);
          } else {
            score += coin.value ?? 10;
            pushStep(ch, 'arcade_score', {
              collectedId: coin.id,
              note: `Collected coin (+${coin.value ?? 10} pts).`,
            });
          }
        }
      }
    }

    // Check hazard collision
    for (const hz of hazards) {
      if (hz.curX === x && hz.curY === y) {
        for (const hh of hazardHandlers) {
          blocksExecuted[hh.type] = (blocksExecuted[hh.type] || 0) + 1;
          if (hh.body && hh.body.length > 0) {
            runActionNodes(hh.body, undefined, 1);
          } else {
            lives = Math.max(0, lives - 1);
            collisions += 1;
            pushStep(hh, 'arcade_hit', { note: `Touched hazard! Lives remaining: ${lives}.` });
          }
        }
      }
    }

    if (lives <= 0) {
      arcadeLost = true;
      break;
    }
    if (score >= winScore && winScore > 0) {
      arcadeWon = true;
      trace.push({
        stepIndex: stepsExecuted + 1,
        blockId: 'goal',
        blockType: 'set_win_score',
        action: 'goal_reached',
        x,
        y,
        dir,
        score,
        lives,
        note: `Arcade Victory! Reached target score ${score}/${winScore}!`,
      });
      break;
    }
  }

  const checks: RequirementCheckResult[] = [
    {
      id: 'arcade_controls',
      label: 'Program Player Controls',
      passed: keyHandlers.length > 0 || playerMoved,
      detail:
        keyHandlers.length > 0
          ? `${keyHandlers.length} control handler(s) active.`
          : 'Add an "On Key Move" event block so players can steer.',
    },
    {
      id: 'arcade_score',
      label: `Reach Win Score (${winScore})`,
      passed: arcadeWon,
      detail: `Score reached: ${score}/${winScore}.`,
    },
    {
      id: 'arcade_lives',
      label: 'Survive With Lives Remaining',
      passed: !arcadeLost && lives > 0,
      detail: `Lives remaining: ${lives}/${cfg.initialLives}.`,
    },
  ];

  const reqFail = checkBlockRequirements(level, ast, blocksExecuted, checks);
  let failureCode: ExecutionFailureCode = 'NONE';
  let failureNote = '';

  if (arcadeLost) {
    failureCode = 'ARCADE_OUT_OF_LIVES';
    failureNote = 'Game over — player ran out of lives! Adjust your dodge path or hazard rules.';
  } else if (!arcadeWon) {
    failureCode = 'ARCADE_GOAL_NOT_MET';
    failureNote = `Score reached ${score}/${winScore}. Connect "On Key Move" and "On Collect Coin" + "Add Score" so collecting coins wins the game!`;
  } else if (reqFail !== 'NONE') {
    failureCode = reqFail;
    failureNote = 'Your arcade game won, but check the required event blocks.';
  }

  const passed = failureCode === 'NONE' && arcadeWon && checks.every((c) => c.passed);

  return {
    passed,
    reachedGoal: arcadeWon,
    failureCode,
    feedbackMessage: passed
      ? `Arcade game works! Score reached ${score}/${winScore} with ${lives} lives remaining.`
      : failureNote || 'Test your arcade rules and try playing again!',
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds,
    openedDoorIds: [],
    activatedSwitchIds: [],
    collisions,
    finalPosition: { x, y, dir },
    trace,
    requirementChecks: checks,
    stars: computeStars(passed, ast.totalBlocks, level.maxBlocks, collisions),
    engineTelemetry: {
      engineType: level.engineType === 'creator' ? 'creator' : 'arcade',
      arcadeScore: score,
      arcadeGoalScore: winScore,
      arcadeLives: lives,
      arcadeWon,
      arcadeLost,
      conceptDemonstrated: level.concepts?.[0] || 'event-driven arcade logic',
    },
  };
}

export function executeCreatorProgram(
  level: CodingLabLevelDefinition,
  ast: CompiledProgramAst,
  options?: EngineRuntimeOptions
): ExecutionResult {
  const preflight = runPreflightChecks(level, ast);
  if (preflight) return preflight;

  const creatorCfg = level.creatorConfig;
  // Run full interactive arcade simulation first
  const sim = executeArcadeProgram(level, ast, options);
  if (!creatorCfg) return sim;

  const requiredSystems = creatorCfg.requiredSystems || ['movement', 'collectible', 'scoring', 'win_condition'];
  const satisfied: CreatorSystemRequirement[] = [];
  const missing: CreatorSystemRequirement[] = [];

  const hasPresent = (b: string) => (ast.blocksPresent[b] || 0) > 0;
  const hasExecuted = (b: string) => (sim.blocksExecuted[b] || 0) > 0;

  for (const sys of requiredSystems) {
    let ok = false;
    if (sys === 'movement') {
      ok = hasPresent('on_key_move') || hasPresent('move_forward') || hasPresent('move_cursor');
    } else if (sys === 'collectible') {
      ok = hasPresent('on_collect_coin') || hasPresent('spawn_coin') || sim.collectedIds.length > 0;
    } else if (sys === 'scoring') {
      ok = (hasPresent('add_score') || hasExecuted('on_collect_coin')) && (sim.engineTelemetry?.arcadeScore || 0) > 0;
    } else if (sys === 'hazard') {
      ok = hasPresent('on_hit_hazard') || hasPresent('lose_life');
    } else if (sys === 'win_condition') {
      ok = Boolean(sim.engineTelemetry?.arcadeWon);
    }
    if (ok) satisfied.push(sys);
    else missing.push(sys);
  }

  const creatorChecks: RequirementCheckResult[] = requiredSystems.map((sys) => ({
    id: `creator_sys_${sys}`,
    label: `Game System: ${sys.replace(/_/g, ' ')}`,
    passed: satisfied.includes(sys),
    detail: satisfied.includes(sys)
      ? 'Implemented and verified during playtest.'
      : `Add blocks for ${sys.replace(/_/g, ' ')} to satisfy the creator brief.`,
  }));

  const briefComplete = missing.length === 0 && Boolean(sim.engineTelemetry?.arcadeWon);
  const failureCode: ExecutionFailureCode = briefComplete
    ? 'NONE'
    : missing.length > 0
      ? 'CREATOR_BRIEF_INCOMPLETE'
      : sim.failureCode;

  return {
    ...sim,
    passed: briefComplete,
    reachedGoal: briefComplete,
    failureCode,
    feedbackMessage: briefComplete
      ? `Your custom game passed every creator brief system (${satisfied.length}/${requiredSystems.length})! Save it to your Student Project Portfolio.`
      : `Your game needs: ${missing.map((m) => m.replace(/_/g, ' ')).join(', ')}. Experiment with your event blocks and test again!`,
    requirementChecks: [...creatorChecks, ...sim.requirementChecks.filter((c) => c.id.startsWith('req_'))],
    stars: computeStars(briefComplete, ast.totalBlocks, level.maxBlocks, sim.collisions),
    engineTelemetry: {
      ...(sim.engineTelemetry || { engineType: 'creator' }),
      engineType: 'creator',
      creatorSystemsSatisfied: satisfied,
      creatorSystemsMissing: missing,
      conceptDemonstrated: 'game design & systems thinking',
    },
  };
}
