/**
 * Shared deterministic Blockly-to-AST compiler, sandboxed game interpreter,
 * rubric auto-grader, and BFS solvability validator for Coding Lab (game-v2).
 *
 * Security invariants:
 * - Zero eval(), zero new Function(), zero arbitrary JS execution.
 * - Strict block-type allowlist.
 * - Hard step cap (MAX_EXECUTION_STEPS_HARD_CAP = 250) and recursion guard.
 * - Distinguishes blocks PRESENT in workspace vs blocks actually EXECUTED.
 * - Runs identically in browser (for 3D animation) and Netlify Functions (for trusted verification).
 */

import type {
  ArcadeKeyDirection,
  CardinalDirection,
  CodingLabBlockType,
  CodingLabLevelDefinition,
  CommandNode,
  CompiledProgramAst,
  ComparisonOperator,
  ExecutionFailureCode,
  ExecutionResult,
  ExecutionStep,
  GameAutoGradeResult,
  GameCriterionGradeResult,
  GameRubricCriterion,
  LogicOperator,
  MazeTileType,
  RequirementCheckResult,
  SensorPredicateId,
  SolvabilityReport,
} from './types.ts';
import {
  executeArcadeProgram,
  executeAutomationProgram,
  executeConstructionProgram,
  executeCreatorProgram,
  executeFlightProgram,
  executePatternProgram,
  type EngineRuntimeOptions,
} from './engines.ts';

export const MAX_EXECUTION_STEPS_HARD_CAP = 250;
export const MAX_FUNCTION_DEPTH = 6;
export const MAX_AST_NODES = 180;

export const SUPPORTED_BLOCK_TYPES: ReadonlySet<CodingLabBlockType> = new Set([
  // Engine 1: Navigation & Bird Rescue
  'move_forward',
  'move_backward',
  'turn_left',
  'turn_right',
  'face_direction',
  'turn_degrees',
  'move_steps',
  'jump',
  'fly_forward',
  'swoop_collect',
  'deliver_nest',
  // Engine 2: Flight & Space
  'thrust_forward',
  'boost_thrust',
  'steer_left',
  'steer_right',
  'change_altitude',
  'refuel_cell',
  'land_pad',
  // Engine 3: Pattern & Matching
  'set_brush_color',
  'stamp_tile',
  'move_cursor',
  'mirror_stamp',
  // Engine 4: Construction & Engineering
  'move_crane',
  'place_pillar',
  'place_beam',
  'place_deck',
  'place_wall',
  'run_load_test',
  // Engine 5: Factory Automation
  'advance_belt',
  'toggle_diverter',
  'process_item',
  'if_item_color',
  'route_to_bin',
  // Engines 6 & 7: Arcade & Game Creator
  'on_key_move',
  'on_collect_coin',
  'on_hit_hazard',
  'add_score',
  'lose_life',
  'set_win_score',
  'spawn_coin',
  // Loops
  'repeat_times',
  'repeat_until_goal',
  'while_path_ahead',
  'while_path_blocked',
  // Logic & Sensing
  'if_path_ahead',
  'if_path_left',
  'if_path_right',
  'if_path_blocked',
  'if_object_here',
  'if_else_path_ahead',
  'if_else_path_blocked',
  'if_counter_compare',
  'if_logic_sensor',
  // Actions
  'collect_item',
  'open_door',
  'activate_switch',
  'wait',
  // Data / Variables
  'set_counter',
  'change_counter',
  'repeat_counter',
  // Functions
  'define_function',
  'call_function',
]);

export const LOOP_BLOCK_TYPES: ReadonlySet<CodingLabBlockType> = new Set([
  'repeat_times',
  'repeat_until_goal',
  'while_path_ahead',
  'while_path_blocked',
  'repeat_counter',
]);

export const CONDITION_BLOCK_TYPES: ReadonlySet<CodingLabBlockType> = new Set([
  'if_path_ahead',
  'if_path_left',
  'if_path_right',
  'if_path_blocked',
  'if_object_here',
  'if_else_path_ahead',
  'if_else_path_blocked',
  'if_counter_compare',
  'if_logic_sensor',
  'if_item_color',
]);

const DIR_ORDER: CardinalDirection[] = ['N', 'E', 'S', 'W'];

const DIR_DELTAS: Record<CardinalDirection, { dx: number; dy: number }> = {
  N: { dx: 0, dy: -1 },
  E: { dx: 1, dy: 0 },
  S: { dx: 0, dy: 1 },
  W: { dx: -1, dy: 0 },
};

export function turnDirectionLeft(dir: CardinalDirection): CardinalDirection {
  const idx = DIR_ORDER.indexOf(dir);
  return DIR_ORDER[(idx + 3) % 4];
}

export function turnDirectionRight(dir: CardinalDirection): CardinalDirection {
  const idx = DIR_ORDER.indexOf(dir);
  return DIR_ORDER[(idx + 1) % 4];
}

/**
 * Maps Blockly serialized JSON (from Blockly.serialization.workspaces.save)
 * into a strictly validated, whitelisted CommandNode AST.
 */
export function compileBlocklyWorkspaceToAst(
  workspaceJson: Record<string, unknown> | null | undefined,
  allowedBlocks?: CodingLabBlockType[]
): CompiledProgramAst {
  const allowedSet = allowedBlocks ? new Set<string>(allowedBlocks) : null;
  const blocksPresent: Record<string, number> = {};
  const disallowedBlocks: string[] = [];
  const unknownBlocks: string[] = [];
  let totalBlocks = 0;

  const main: CommandNode[] = [];
  const functions: Record<string, CommandNode[]> = {};

  if (!workspaceJson || typeof workspaceJson !== 'object') {
    return {
      schemaVersion: 'game-v2',
      main,
      functions,
      totalBlocks: 0,
      blocksPresent,
      disallowedBlocks,
      unknownBlocks,
    };
  }

  // Allow passing an already-compiled AST directly (used by tests & server verification)
  if (
    Array.isArray((workspaceJson as any).main) &&
    (workspaceJson.schemaVersion === 'game-v2' || workspaceJson.schemaVersion === undefined)
  ) {
    const rawAst = workspaceJson as unknown as CompiledProgramAst;
    const walkCount = (nodes: CommandNode[]) => {
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        totalBlocks += 1;
        if (!SUPPORTED_BLOCK_TYPES.has(n.type)) {
          unknownBlocks.push(String(n.type));
        } else {
          blocksPresent[n.type] = (blocksPresent[n.type] || 0) + 1;
          if (allowedSet && !allowedSet.has(n.type)) {
            disallowedBlocks.push(n.type);
          }
        }
        if (Array.isArray(n.body)) walkCount(n.body);
        if (Array.isArray(n.elseBody)) walkCount(n.elseBody);
      }
    };
    walkCount(rawAst.main);
    const fnMap = rawAst.functions && typeof rawAst.functions === 'object' ? rawAst.functions : {};
    for (const [fnKey, body] of Object.entries(fnMap)) {
      if (Array.isArray(body)) {
        totalBlocks += 1;
        blocksPresent.define_function = (blocksPresent.define_function || 0) + 1;
        if (allowedSet && !allowedSet.has('define_function')) {
          disallowedBlocks.push('define_function');
        }
        walkCount(body);
        functions[fnKey] = body;
      }
    }
    return {
      schemaVersion: 'game-v2',
      main: rawAst.main,
      functions,
      totalBlocks,
      blocksPresent,
      disallowedBlocks: Array.from(new Set(disallowedBlocks)),
      unknownBlocks: Array.from(new Set(unknownBlocks)),
    };
  }

  const rootBlocks = Array.isArray((workspaceJson as any)?.blocks?.blocks)
    ? ((workspaceJson as any).blocks.blocks as Record<string, any>[])
    : [];

  const parseChain = (startBlock: Record<string, any> | undefined | null): CommandNode[] => {
    const result: CommandNode[] = [];
    let cursor = startBlock;
    let guard = 0;

    while (cursor && typeof cursor === 'object' && guard < MAX_AST_NODES) {
      guard += 1;
      const rawType = String(cursor.type || '').trim();
      const normalizedType = rawType.startsWith('jb_') ? rawType.slice(3) : rawType;
      const blockId = String(cursor.id || `blk_${totalBlocks}_${guard}`);
      const fields = (cursor.fields && typeof cursor.fields === 'object' ? cursor.fields : {}) as Record<string, any>;
      const inputs = (cursor.inputs && typeof cursor.inputs === 'object' ? cursor.inputs : {}) as Record<string, any>;

      // Skip hat/start block wrapper while parsing its attached chain
      if (normalizedType === 'when_run' || normalizedType === 'start_program') {
        cursor = cursor.next?.block || null;
        continue;
      }

      totalBlocks += 1;

      if (!SUPPORTED_BLOCK_TYPES.has(normalizedType as CodingLabBlockType)) {
        unknownBlocks.push(rawType || 'unknown');
        cursor = cursor.next?.block || null;
        continue;
      }

      const typedBlock = normalizedType as CodingLabBlockType;
      blocksPresent[typedBlock] = (blocksPresent[typedBlock] || 0) + 1;
      if (allowedSet && !allowedSet.has(typedBlock)) {
        disallowedBlocks.push(typedBlock);
      }

      const node: CommandNode = {
        id: blockId,
        type: typedBlock,
      };

      if (typedBlock === 'move_steps' || typedBlock === 'repeat_times') {
        const rawCount = Number(fields.TIMES ?? fields.STEPS ?? fields.COUNT ?? 2);
        node.count = Math.max(1, Math.min(20, Math.floor(Number.isFinite(rawCount) ? rawCount : 2)));
      }
      if (typedBlock === 'face_direction') {
        const rawDir = String(fields.DIRECTION ?? 'E').toUpperCase();
        node.direction = (['N', 'E', 'S', 'W'].includes(rawDir) ? rawDir : 'E') as CardinalDirection;
      }
      if (typedBlock === 'turn_degrees') {
        const rawDeg = Number(fields.DEGREES ?? 90);
        node.degrees =
          rawDeg === 180 || rawDeg === 270 || rawDeg === -90 ? rawDeg : 90;
      }
      if (typedBlock === 'set_counter') {
        const rawVal = Number(fields.VALUE ?? 1);
        node.value = Math.max(0, Math.min(20, Math.floor(Number.isFinite(rawVal) ? rawVal : 1)));
      }
      if (typedBlock === 'change_counter') {
        const rawDelta = Number(fields.DELTA ?? 1);
        node.delta = Math.max(-10, Math.min(10, Math.floor(Number.isFinite(rawDelta) ? rawDelta : 1)));
      }
      if (typedBlock === 'if_counter_compare') {
        const rawOp = String(fields.OP ?? '>');
        node.compareOp = (rawOp === '<' || rawOp === '==' ? rawOp : '>') as ComparisonOperator;
        const rawVal = Number(fields.VALUE ?? 1);
        node.value = Math.max(0, Math.min(20, Math.floor(Number.isFinite(rawVal) ? rawVal : 1)));
      }
      if (typedBlock === 'if_logic_sensor') {
        const rawLogic = String(fields.LOGIC ?? 'AND').toUpperCase();
        node.logicOp = (rawLogic === 'OR' || rawLogic === 'NOT' ? rawLogic : 'AND') as LogicOperator;
        const validSensors: SensorPredicateId[] = [
          'path_ahead',
          'path_left',
          'path_right',
          'path_blocked',
          'object_here',
        ];
        const sA = String(fields.SENSOR_A ?? 'path_ahead') as SensorPredicateId;
        const sB = String(fields.SENSOR_B ?? 'object_here') as SensorPredicateId;
        node.sensorA = validSensors.includes(sA) ? sA : 'path_ahead';
        node.sensorB = validSensors.includes(sB) ? sB : 'object_here';
      }
      if (typedBlock === 'define_function' || typedBlock === 'call_function') {
        node.fnName = String(fields.NAME || 'routine_1').trim().slice(0, 32) || 'routine_1';
      }
      if (typedBlock === 'change_altitude') {
        const rawAlt = Number(fields.ALTITUDE_DELTA ?? fields.DELTA ?? 1);
        node.altitudeDelta = rawAlt < 0 ? -1 : 1;
      }
      if (typedBlock === 'set_brush_color' || typedBlock === 'stamp_tile' || typedBlock === 'mirror_stamp') {
        if (fields.COLOR) node.color = String(fields.COLOR).toLowerCase();
        if (fields.SHAPE) node.shape = String(fields.SHAPE).toLowerCase();
      }
      if (typedBlock === 'move_cursor' || typedBlock === 'move_crane') {
        if (fields.DIRECTION) {
          const rawDir = String(fields.DIRECTION).toUpperCase();
          if (['N', 'E', 'S', 'W'].includes(rawDir)) {
            node.direction = rawDir as CardinalDirection;
          }
        }
        if (fields.COUNT !== undefined) {
          const rawCount = Number(fields.COUNT);
          node.count = Math.max(1, Math.min(8, Math.floor(Number.isFinite(rawCount) ? rawCount : 1)));
        }
      }
      if (typedBlock === 'if_item_color') {
        node.color = String(fields.COLOR || 'red').toLowerCase();
      }
      if (typedBlock === 'route_to_bin') {
        const bin = String(fields.BIN || fields.COLOR || 'red').toLowerCase();
        node.binName = bin;
        node.color = bin;
      }
      if (typedBlock === 'on_key_move') {
        const rawKey = String(fields.KEY || 'any').toLowerCase();
        if (rawKey === 'up' || rawKey === 'down' || rawKey === 'left' || rawKey === 'right') {
          node.keyName = rawKey as ArcadeKeyDirection;
        }
      }
      if (typedBlock === 'add_score') {
        const rawDelta = Number(fields.DELTA ?? fields.VALUE ?? 10);
        node.delta = Math.max(-50, Math.min(100, Math.floor(Number.isFinite(rawDelta) ? rawDelta : 10)));
      }
      if (typedBlock === 'lose_life') {
        const rawLoss = Number(fields.COUNT ?? 1);
        node.count = Math.max(1, Math.min(3, Math.floor(Number.isFinite(rawLoss) ? rawLoss : 1)));
      }
      if (typedBlock === 'set_win_score') {
        const rawWin = Number(fields.VALUE ?? 30);
        node.value = Math.max(5, Math.min(500, Math.floor(Number.isFinite(rawWin) ? rawWin : 30)));
      }
      if (typedBlock === 'spawn_coin') {
        if (fields.X !== undefined) node.x = Math.max(0, Math.min(15, Math.floor(Number(fields.X) || 0)));
        if (fields.Y !== undefined) node.y = Math.max(0, Math.min(15, Math.floor(Number(fields.Y) || 0)));
      }

      const doInput = inputs.DO?.block || inputs.SUBSTACK?.block || inputs.BODY?.block || null;
      if (doInput) {
        node.body = parseChain(doInput);
      }
      const elseInput = inputs.ELSE?.block || inputs.SUBSTACK2?.block || null;
      if (elseInput) {
        node.elseBody = parseChain(elseInput);
      }

      if (typedBlock === 'define_function') {
        functions[node.fnName || 'routine_1'] = node.body || [];
      } else {
        result.push(node);
      }

      cursor = cursor.next?.block || null;
    }

    return result;
  };

  // Prioritize explicit `jb_when_run` hat block; otherwise collect standalone top-level chains
  const whenRunBlocks = rootBlocks.filter((b) => {
    const t = String(b?.type || '');
    return t === 'jb_when_run' || t === 'when_run' || t === 'start_program';
  });
  const fnBlocks = rootBlocks.filter((b) => {
    const t = String(b?.type || '');
    return t === 'jb_define_function' || t === 'define_function';
  });
  const otherTopBlocks = rootBlocks.filter(
    (b) => !whenRunBlocks.includes(b) && !fnBlocks.includes(b)
  );

  // Always parse function definitions first so calls resolve
  for (const fnBlk of fnBlocks) {
    parseChain(fnBlk);
  }

  if (whenRunBlocks.length > 0) {
    for (const runBlk of whenRunBlocks) {
      main.push(...parseChain(runBlk));
    }
    // Count detached blocks as "present" in workspace without executing them
    for (const detached of otherTopBlocks) {
      parseChain(detached);
    }
  } else {
    // If no hat block is present, execute top-level blocks sorted top-to-bottom by y position
    const sorted = [...otherTopBlocks].sort((a, b) => Number(a?.y || 0) - Number(b?.y || 0));
    for (const blk of sorted) {
      main.push(...parseChain(blk));
    }
  }

  return {
    schemaVersion: 'game-v2',
    main,
    functions,
    totalBlocks,
    blocksPresent,
    disallowedBlocks: Array.from(new Set(disallowedBlocks)),
    unknownBlocks: Array.from(new Set(unknownBlocks)),
  };
}

/**
 * Compiles ONLY a specific connected or detached root block stack for Scratch-like
 * click-to-run interaction, while still preserving workspace `define_function` routines.
 */
export function compileSingleStackWorkspaceToAst(
  workspaceJson: Record<string, unknown> | null | undefined,
  targetRootBlockId: string,
  allowedBlocks?: CodingLabBlockType[]
): CompiledProgramAst {
  if (!workspaceJson || typeof workspaceJson !== 'object') {
    return compileBlocklyWorkspaceToAst(null, allowedBlocks);
  }
  const rootBlocks = Array.isArray((workspaceJson as any)?.blocks?.blocks)
    ? ((workspaceJson as any).blocks.blocks as Record<string, any>[])
    : [];

  const targetRoot = rootBlocks.find((b) => String(b?.id || '') === targetRootBlockId);
  if (!targetRoot) {
    return compileBlocklyWorkspaceToAst(workspaceJson, allowedBlocks);
  }

  const fnBlocks = rootBlocks.filter((b) => {
    const t = String(b?.type || '');
    return t === 'jb_define_function' || t === 'define_function';
  });

  const isolatedRoots = fnBlocks.includes(targetRoot)
    ? fnBlocks
    : [...fnBlocks, targetRoot];

  const isolatedWorkspace = {
    blocks: {
      languageVersion: 0,
      blocks: isolatedRoots,
    },
  };

  return compileBlocklyWorkspaceToAst(isolatedWorkspace, allowedBlocks);
}

function tileAt(
  level: CodingLabLevelDefinition,
  x: number,
  y: number
): MazeTileType | 'out_of_bounds' {
  if (y < 0 || y >= level.gridHeight || x < 0 || x >= level.gridWidth) {
    return 'out_of_bounds';
  }
  return level.tiles[y]?.[x] ?? 'void';
}

function buildFriendlyFeedback(
  code: ExecutionFailureCode,
  level: CodingLabLevelDefinition,
  missingExecuted?: CodingLabBlockType
): string {
  switch (code) {
    case 'NONE':
      return 'Mission accomplished! Your program navigated every step cleanly.';
    case 'EMPTY_PROGRAM':
      return 'Add at least one programming block to the workspace, then press Run.';
    case 'DISALLOWED_BLOCK':
      return 'Your program includes a block that is not allowed for this challenge.';
    case 'UNKNOWN_BLOCK':
      return 'An unsupported block was detected in the workspace.';
    case 'MAX_BLOCKS_EXCEEDED':
      return `Use ${level.maxBlocks} blocks or fewer. Can you repeat a pattern to make your code shorter?`;
    case 'STEP_LIMIT_EXCEEDED':
      return `The program exceeded the ${level.maxSteps}-step limit. Check your loops so the hero stops at the goal.`;
    case 'COLLISION_WALL':
      return 'Something is blocking the route. Think about the direction your hero is facing and try turning first.';
    case 'COLLISION_LOCKED_DOOR':
      return 'That gate is locked. Collect the matching key first before passing through.';
    case 'FELL_IN_WATER':
      return 'Watch out for the water! Turn onto the path, activate a bridge switch, or jump across.';
    case 'HIT_HAZARD':
      return 'Watch out for the hazard tile! Try another path or jump over it safely.';
    case 'OUT_OF_BOUNDS':
      return 'Your hero stepped off the edge of the island. Check the number of steps forward.';
    case 'GOAL_NOT_REACHED':
      return 'Almost there! Your hero stopped before reaching the goal beacon. Try adding or adjusting a few steps.';
    case 'MISSING_REQUIRED_ITEMS':
      return 'You reached the beacon, but missed a required collectible crystal or key along the way.';
    case 'MISSING_REQUIRED_BLOCK_PRESENT':
      return 'Great route, but this challenge asks you to use a specific programming concept block.';
    case 'MISSING_REQUIRED_BLOCK_EXECUTED':
      return missingExecuted
        ? `Make sure your "${missingExecuted.replace(/_/g, ' ')}" block is connected and actually runs during the mission.`
        : 'A required programming block was placed in the workspace, but never executed.';
    default:
      return 'Try another approach and test your solution again.';
  }
}

/**
 * Deterministic game interpreter for Maze Adventures & themed 3D worlds.
 */
export function executeCodingLabProgram(
  level: CodingLabLevelDefinition,
  workspaceOrAst: Record<string, unknown> | CompiledProgramAst | null | undefined,
  options?: EngineRuntimeOptions
): ExecutionResult {
  const ast = compileBlocklyWorkspaceToAst(
    workspaceOrAst as Record<string, unknown> | null | undefined,
    level.allowedBlocks
  );

  // Route specialized worlds to their dedicated deterministic gameplay engines
  const engineType = level.engineType || 'navigation';
  if (engineType === 'flight') return executeFlightProgram(level, ast);
  if (engineType === 'pattern') return executePatternProgram(level, ast);
  if (engineType === 'construction') return executeConstructionProgram(level, ast);
  if (engineType === 'automation') return executeAutomationProgram(level, ast);
  if (engineType === 'arcade') return executeArcadeProgram(level, ast, options);
  if (engineType === 'creator') return executeCreatorProgram(level, ast, options);

  const trace: ExecutionStep[] = [];
  const blocksExecuted: Record<string, number> = {};
  const collectedIds = new Set<string>();
  const openedDoorIds = new Set<string>();
  const activatedSwitchIds = new Set<string>();
  const activatedBridgeTargets = new Set<string>();

  let x = level.start.x;
  let y = level.start.y;
  let dir: CardinalDirection = level.start.dir;
  let counterValue = 1;
  let stepsExecuted = 0;
  let collisions = 0;
  let failureCode: ExecutionFailureCode = 'NONE';
  let stopped = false;
  let carryingItem: string | null = null;
  let deliveredCount = 0;

  const effectiveStepLimit = Math.min(
    MAX_EXECUTION_STEPS_HARD_CAP,
    Math.max(1, Number(level.maxSteps || 60))
  );

  const usesExplicitCollect =
    level.allowedBlocks.includes('collect_item') || level.allowedBlocks.includes('swoop_collect');
  const usesExplicitDoor = level.allowedBlocks.includes('open_door');
  const usesExplicitSwitch = level.allowedBlocks.includes('activate_switch');

  const markExecuted = (type: CodingLabBlockType) => {
    blocksExecuted[type] = (blocksExecuted[type] || 0) + 1;
  };

  const getObjectAt = (tx: number, ty: number) =>
    level.objects.find(
      (obj) =>
        obj.x === tx &&
        obj.y === ty &&
        !collectedIds.has(obj.id) &&
        !openedDoorIds.has(obj.id)
    );

  const hasKeyForDoor = (doorColor?: string) =>
    level.objects.some(
      (obj) =>
        obj.type === 'key' &&
        collectedIds.has(obj.id) &&
        (!doorColor || !obj.color || obj.color === doorColor)
    );

  const isTileBridgeActive = (tx: number, ty: number) => {
    if (activatedSwitchIds.size === 0) return false;
    if (activatedBridgeTargets.has('all') || activatedBridgeTargets.has(`${tx},${ty}`)) {
      return true;
    }
    return activatedBridgeTargets.size === 0 && activatedSwitchIds.size > 0;
  };

  const canEnterTile = (
    tx: number,
    ty: number
  ): { ok: boolean; reason?: ExecutionFailureCode; doorToAutoOpen?: string } => {
    const t = tileAt(level, tx, ty);
    if (t === 'out_of_bounds' || t === 'void') return { ok: false, reason: 'OUT_OF_BOUNDS' };
    if (t === 'wall') return { ok: false, reason: 'COLLISION_WALL' };
    if (t === 'water') return { ok: false, reason: 'FELL_IN_WATER' };
    if (t === 'hazard') return { ok: false, reason: 'HIT_HAZARD' };
    if (t === 'bridge' && !isTileBridgeActive(tx, ty)) {
      return { ok: false, reason: 'FELL_IN_WATER' };
    }

    const obj = getObjectAt(tx, ty);
    if (obj?.type === 'crate') return { ok: false, reason: 'COLLISION_WALL' };
    if (obj?.type === 'door') {
      if (!usesExplicitDoor && hasKeyForDoor(obj.color)) {
        return { ok: true, doorToAutoOpen: obj.id };
      }
      return { ok: false, reason: 'COLLISION_LOCKED_DOOR' };
    }
    return { ok: true };
  };

  const canSenseDirection = (checkDir: CardinalDirection): boolean => {
    const { dx, dy } = DIR_DELTAS[checkDir];
    return canEnterTile(x + dx, y + dy).ok;
  };

  const autoInteractCurrentTile = (blockId: string, blockType: CodingLabBlockType) => {
    const obj = getObjectAt(x, y);
    if (!obj) return;
    if ((obj.type === 'gem' || obj.type === 'key' || obj.type === 'battery') && !usesExplicitCollect) {
      collectedIds.add(obj.id);
      trace.push({
        stepIndex: stepsExecuted,
        blockId,
        blockType,
        action: 'collect',
        x,
        y,
        dir,
        collectedId: obj.id,
        note: `Collected ${obj.type}`,
      });
    } else if (obj.type === 'switch' && !usesExplicitSwitch && !activatedSwitchIds.has(obj.id)) {
      activatedSwitchIds.add(obj.id);
      activatedBridgeTargets.add(obj.targetId || 'all');
      trace.push({
        stepIndex: stepsExecuted,
        blockId,
        blockType,
        action: 'activate_switch',
        x,
        y,
        dir,
        activatedSwitchId: obj.id,
        bridgesActive: true,
        note: 'Activated bridge switch',
      });
    }
  };

  const checkStepBudget = (): boolean => {
    if (stepsExecuted >= effectiveStepLimit) {
      failureCode = 'STEP_LIMIT_EXCEEDED';
      stopped = true;
      return false;
    }
    return true;
  };

  const stepInDirectionOnce = (
    moveDir: CardinalDirection,
    blockId: string,
    blockType: CodingLabBlockType,
    isBackward = false
  ) => {
    if (!checkStepBudget()) return;
    stepsExecuted += 1;
    const { dx, dy } = DIR_DELTAS[moveDir];
    const nx = x + dx;
    const ny = y + dy;
    const check = canEnterTile(nx, ny);
    if (!check.ok) {
      collisions += 1;
      failureCode = check.reason || 'COLLISION_WALL';
      stopped = true;
      trace.push({
        stepIndex: stepsExecuted,
        blockId,
        blockType,
        action: check.reason === 'HIT_HAZARD' || check.reason === 'FELL_IN_WATER' ? 'hazard' : 'collision',
        x: nx,
        y: ny,
        dir,
        note: failureCode,
      });
      return;
    }

    if (check.doorToAutoOpen) {
      openedDoorIds.add(check.doorToAutoOpen);
      trace.push({
        stepIndex: stepsExecuted,
        blockId,
        blockType,
        action: 'open_door',
        x: nx,
        y: ny,
        dir,
        openedDoorId: check.doorToAutoOpen,
        note: 'Unlocked gate with key',
      });
    }

    x = nx;
    y = ny;
    trace.push({
      stepIndex: stepsExecuted,
      blockId,
      blockType,
      action: 'move',
      x,
      y,
      dir,
      ...(isBackward ? { note: 'backward' } : {}),
    });
    autoInteractCurrentTile(blockId, blockType);

    if (x === level.goal.x && y === level.goal.y) {
      trace.push({
        stepIndex: stepsExecuted,
        blockId,
        blockType,
        action: 'goal_reached',
        x,
        y,
        dir,
        note: 'Reached destination beacon',
      });
    }
  };

  const stepForwardOnce = (blockId: string, blockType: CodingLabBlockType) => {
    stepInDirectionOnce(dir, blockId, blockType, false);
  };

  const stepBackwardOnce = (blockId: string, blockType: CodingLabBlockType) => {
    const oppositeDir = DIR_ORDER[(DIR_ORDER.indexOf(dir) + 2) % 4];
    stepInDirectionOnce(oppositeDir, blockId, blockType, true);
  };

  const evaluateSensorPredicate = (pred: SensorPredicateId): boolean => {
    switch (pred) {
      case 'path_ahead':
        return canSenseDirection(dir);
      case 'path_left':
        return canSenseDirection(turnDirectionLeft(dir));
      case 'path_right':
        return canSenseDirection(turnDirectionRight(dir));
      case 'path_blocked':
        return !canSenseDirection(dir);
      case 'object_here':
        return Boolean(getObjectAt(x, y));
      default:
        return false;
    }
  };

  const runNodes = (nodes: CommandNode[], depth = 0) => {
    for (const node of nodes) {
      if (stopped) return;
      if (depth > MAX_FUNCTION_DEPTH) {
        failureCode = 'STEP_LIMIT_EXCEEDED';
        stopped = true;
        return;
      }

      markExecuted(node.type);

      switch (node.type) {
        case 'move_forward': {
          stepForwardOnce(node.id, node.type);
          break;
        }
        case 'move_backward': {
          stepBackwardOnce(node.id, node.type);
          break;
        }
        case 'move_steps': {
          const count = Math.max(1, Math.min(20, node.count ?? 2));
          for (let i = 0; i < count && !stopped; i += 1) {
            stepForwardOnce(node.id, node.type);
          }
          break;
        }
        case 'turn_left': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          dir = turnDirectionLeft(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'turn', x, y, dir });
          break;
        }
        case 'turn_right': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          dir = turnDirectionRight(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'turn', x, y, dir });
          break;
        }
        case 'face_direction': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          dir = node.direction || 'E';
          trace.push({
            stepIndex: stepsExecuted,
            blockId: node.id,
            blockType: node.type,
            action: 'turn',
            x,
            y,
            dir,
            note: `face_${dir}`,
          });
          break;
        }
        case 'turn_degrees': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const deg = node.degrees ?? 90;
          const quarterTurns = deg === -90 ? 3 : deg === 180 ? 2 : deg === 270 ? 3 : 1;
          dir = DIR_ORDER[(DIR_ORDER.indexOf(dir) + quarterTurns) % 4];
          trace.push({
            stepIndex: stepsExecuted,
            blockId: node.id,
            blockType: node.type,
            action: 'turn',
            x,
            y,
            dir,
            note: `turn_${deg}`,
          });
          break;
        }
        case 'jump': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const { dx, dy } = DIR_DELTAS[dir];
          const midX = x + dx;
          const midY = y + dy;
          const landX = x + dx * 2;
          const landY = y + dy * 2;
          const midTile = tileAt(level, midX, midY);
          const midObj = getObjectAt(midX, midY);
          if (midTile === 'wall' || midObj?.type === 'door') {
            collisions += 1;
            failureCode = midObj?.type === 'door' ? 'COLLISION_LOCKED_DOOR' : 'COLLISION_WALL';
            stopped = true;
            trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'collision', x: midX, y: midY, dir });
            return;
          }
          const landCheck = canEnterTile(landX, landY);
          if (!landCheck.ok) {
            collisions += 1;
            failureCode = landCheck.reason || 'OUT_OF_BOUNDS';
            stopped = true;
            trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'hazard', x: landX, y: landY, dir });
            return;
          }
          x = landX;
          y = landY;
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'jump', x, y, dir });
          autoInteractCurrentTile(node.id, node.type);
          break;
        }
        case 'fly_forward': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const { dx, dy } = DIR_DELTAS[dir];
          const nx = x + dx;
          const ny = y + dy;
          const t = tileAt(level, nx, ny);
          if (t === 'out_of_bounds' || t === 'void') {
            collisions += 1;
            failureCode = 'OUT_OF_BOUNDS';
            stopped = true;
            trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'collision', x: nx, y: ny, dir });
            return;
          }
          if (t === 'wall' || t === 'hazard') {
            collisions += 1;
            failureCode = t === 'hazard' ? 'HIT_HAZARD' : 'COLLISION_WALL';
            stopped = true;
            trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: t === 'hazard' ? 'hazard' : 'collision', x: nx, y: ny, dir });
            return;
          }
          // Bird flight glides cleanly over water & unbridged ravines!
          x = nx;
          y = ny;
          trace.push({
            stepIndex: stepsExecuted,
            blockId: node.id,
            blockType: node.type,
            action: 'fly',
            x,
            y,
            dir,
            altitude: 1,
            carryingItem,
            note: 'Glided forward across the canopy',
          });
          autoInteractCurrentTile(node.id, node.type);
          break;
        }
        case 'swoop_collect': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const obj = getObjectAt(x, y);
          if (
            obj &&
            (obj.type === 'twig' || obj.type === 'chick' || obj.type === 'gem' || obj.type === 'key' || obj.type === 'battery')
          ) {
            collectedIds.add(obj.id);
            carryingItem = obj.type;
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'swoop',
              x,
              y,
              dir,
              collectedId: obj.id,
              carryingItem,
              note: `Swooped to collect ${obj.type}`,
            });
          } else {
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'wait',
              x,
              y,
              dir,
              note: 'No twig or chick to swoop here',
            });
          }
          break;
        }
        case 'deliver_nest': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const nestPos = level.birdRescueConfig?.nestPosition || level.goal;
          const atNest =
            (x === nestPos.x && y === nestPos.y) ||
            (x === level.goal.x && y === level.goal.y) ||
            level.objects.some((o) => o.type === 'nest' && o.x === x && o.y === y);
          if (atNest && (carryingItem || collectedIds.size > deliveredCount)) {
            const batch = Math.max(1, collectedIds.size - deliveredCount);
            deliveredCount += batch;
            carryingItem = null;
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'deliver',
              x,
              y,
              dir,
              carryingItem: null,
              note: `Delivered safely to the nest (${deliveredCount})!`,
            });
          } else {
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'wait',
              x,
              y,
              dir,
              note: atNest ? 'Collect a twig or chick before delivering!' : 'Fly to the nest first before delivering.',
            });
          }
          break;
        }
        case 'collect_item': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const obj = getObjectAt(x, y);
          if (
            obj &&
            (obj.type === 'gem' || obj.type === 'key' || obj.type === 'battery' || obj.type === 'twig' || obj.type === 'chick')
          ) {
            collectedIds.add(obj.id);
            carryingItem = obj.type;
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'collect',
              x,
              y,
              dir,
              collectedId: obj.id,
              carryingItem,
            });
          } else {
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'wait',
              x,
              y,
              dir,
              note: 'No collectible at current tile',
            });
          }
          break;
        }
        case 'open_door': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const { dx, dy } = DIR_DELTAS[dir];
          const door = getObjectAt(x + dx, y + dy);
          if (door?.type === 'door' && hasKeyForDoor(door.color)) {
            openedDoorIds.add(door.id);
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'open_door',
              x: door.x,
              y: door.y,
              dir,
              openedDoorId: door.id,
            });
          } else {
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'wait',
              x,
              y,
              dir,
              note: 'No unlockable door ahead',
            });
          }
          break;
        }
        case 'activate_switch': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          const sw = getObjectAt(x, y);
          if (sw?.type === 'switch') {
            activatedSwitchIds.add(sw.id);
            activatedBridgeTargets.add(sw.targetId || 'all');
            trace.push({
              stepIndex: stepsExecuted,
              blockId: node.id,
              blockType: node.type,
              action: 'activate_switch',
              x,
              y,
              dir,
              activatedSwitchId: sw.id,
              bridgesActive: true,
            });
          } else {
            trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'wait', x, y, dir });
          }
          break;
        }
        case 'wait': {
          if (!checkStepBudget()) return;
          stepsExecuted += 1;
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'wait', x, y, dir });
          break;
        }
        case 'repeat_times': {
          const times = Math.max(1, Math.min(20, node.count ?? 2));
          const body = node.body || [];
          for (let i = 0; i < times && !stopped; i += 1) {
            runNodes(body, depth + 1);
          }
          break;
        }
        case 'repeat_until_goal': {
          const body = node.body || [];
          let iter = 0;
          while (!stopped && !(x === level.goal.x && y === level.goal.y)) {
            iter += 1;
            if (iter > effectiveStepLimit || body.length === 0) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
            const beforeSteps = stepsExecuted;
            runNodes(body, depth + 1);
            if (!stopped && stepsExecuted === beforeSteps) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
          }
          break;
        }
        case 'while_path_ahead': {
          const body = node.body || [];
          let iter = 0;
          while (!stopped && canSenseDirection(dir)) {
            iter += 1;
            if (iter > effectiveStepLimit || body.length === 0) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
            const beforeSteps = stepsExecuted;
            runNodes(body, depth + 1);
            if (!stopped && stepsExecuted === beforeSteps) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
          }
          break;
        }
        case 'while_path_blocked': {
          const body = node.body || [];
          let iter = 0;
          while (!stopped && !canSenseDirection(dir)) {
            iter += 1;
            if (iter > effectiveStepLimit || body.length === 0) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
            const beforeSteps = stepsExecuted;
            runNodes(body, depth + 1);
            if (!stopped && stepsExecuted === beforeSteps) {
              failureCode = 'STEP_LIMIT_EXCEEDED';
              stopped = true;
              break;
            }
          }
          break;
        }
        case 'if_path_ahead': {
          const cond = canSenseDirection(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `path_ahead=${cond}` });
          if (cond) runNodes(node.body || [], depth + 1);
          break;
        }
        case 'if_path_left': {
          const cond = canSenseDirection(turnDirectionLeft(dir));
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `path_left=${cond}` });
          if (cond) runNodes(node.body || [], depth + 1);
          break;
        }
        case 'if_path_right': {
          const cond = canSenseDirection(turnDirectionRight(dir));
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `path_right=${cond}` });
          if (cond) runNodes(node.body || [], depth + 1);
          break;
        }
        case 'if_path_blocked': {
          const cond = !canSenseDirection(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `path_blocked=${cond}` });
          if (cond) runNodes(node.body || [], depth + 1);
          break;
        }
        case 'if_object_here': {
          const cond = Boolean(getObjectAt(x, y));
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `object_here=${cond}` });
          if (cond) runNodes(node.body || [], depth + 1);
          break;
        }
        case 'if_else_path_ahead': {
          const cond = canSenseDirection(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `if_else_ahead=${cond}` });
          runNodes(cond ? node.body || [] : node.elseBody || [], depth + 1);
          break;
        }
        case 'if_else_path_blocked': {
          const cond = !canSenseDirection(dir);
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'condition', x, y, dir, note: `if_else_blocked=${cond}` });
          runNodes(cond ? node.body || [] : node.elseBody || [], depth + 1);
          break;
        }
        case 'if_counter_compare': {
          const op = node.compareOp || '>';
          const target = node.value ?? 1;
          const cond =
            op === '<'
              ? counterValue < target
              : op === '=='
                ? counterValue === target
                : counterValue > target;
          trace.push({
            stepIndex: stepsExecuted,
            blockId: node.id,
            blockType: node.type,
            action: 'condition',
            x,
            y,
            dir,
            counterValue,
            note: `counter_${op}_${target}=${cond}`,
          });
          if (cond) {
            runNodes(node.body || [], depth + 1);
          } else if (node.elseBody && node.elseBody.length > 0) {
            runNodes(node.elseBody, depth + 1);
          }
          break;
        }
        case 'if_logic_sensor': {
          const logicOp = node.logicOp || 'AND';
          const valA = evaluateSensorPredicate(node.sensorA || 'path_ahead');
          const valB = evaluateSensorPredicate(node.sensorB || 'object_here');
          const cond =
            logicOp === 'NOT'
              ? !valA
              : logicOp === 'OR'
                ? valA || valB
                : valA && valB;
          trace.push({
            stepIndex: stepsExecuted,
            blockId: node.id,
            blockType: node.type,
            action: 'condition',
            x,
            y,
            dir,
            note: `logic_${logicOp}=${cond}`,
          });
          if (cond) {
            runNodes(node.body || [], depth + 1);
          } else if (node.elseBody && node.elseBody.length > 0) {
            runNodes(node.elseBody, depth + 1);
          }
          break;
        }
        case 'set_counter': {
          counterValue = Math.max(0, Math.min(20, node.value ?? 1));
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'counter', x, y, dir, counterValue });
          break;
        }
        case 'change_counter': {
          counterValue = Math.max(0, Math.min(20, counterValue + (node.delta ?? 1)));
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'counter', x, y, dir, counterValue });
          break;
        }
        case 'repeat_counter': {
          const times = Math.max(0, Math.min(20, counterValue));
          const body = node.body || [];
          for (let i = 0; i < times && !stopped; i += 1) {
            runNodes(body, depth + 1);
          }
          break;
        }
        case 'call_function': {
          const fnBody = ast.functions[node.fnName || 'routine_1'] || [];
          trace.push({ stepIndex: stepsExecuted, blockId: node.id, blockType: node.type, action: 'call_function', x, y, dir, note: node.fnName });
          runNodes(fnBody, depth + 1);
          break;
        }
        case 'define_function':
          break;
      }
    }
  };

  // Pre-execution static checks
  if (ast.unknownBlocks.length > 0) {
    failureCode = 'UNKNOWN_BLOCK';
    stopped = true;
  } else if (ast.disallowedBlocks.length > 0) {
    failureCode = 'DISALLOWED_BLOCK';
    stopped = true;
  } else if (ast.main.length === 0) {
    failureCode = 'EMPTY_PROGRAM';
    stopped = true;
  } else {
    runNodes(ast.main, 0);
  }

  const reachedGoal = !stopped && x === level.goal.x && y === level.goal.y;
  const requiredObjects = level.objects.filter(
    (obj) =>
      (obj.type === 'gem' ||
        obj.type === 'battery' ||
        obj.type === 'key' ||
        obj.type === 'twig' ||
        obj.type === 'chick') &&
      obj.required !== false
  );
  const allRequiredCollected = requiredObjects.every((obj) => collectedIds.has(obj.id));
  const requiredDeliveries = level.birdRescueConfig?.requiredDeliveries ?? 0;
  const deliveriesMet = requiredDeliveries <= 0 || deliveredCount >= requiredDeliveries;

  const finalFailureCode = failureCode as ExecutionFailureCode;
  const withinBlockBudget = ast.totalBlocks <= level.maxBlocks;
  const withinStepBudget = stepsExecuted <= effectiveStepLimit && finalFailureCode !== 'STEP_LIMIT_EXCEEDED';

  const requiredPresentList = level.requiredBlocksPresent || [];
  const missingPresent = requiredPresentList.find((b) => !(ast.blocksPresent[b] > 0));

  const requiredExecutedList = level.requiredBlocksExecuted || [];
  const missingExecuted = requiredExecutedList.find((b) => !(blocksExecuted[b] > 0));

  if (failureCode === 'NONE') {
    if (!reachedGoal) failureCode = 'GOAL_NOT_REACHED';
    else if (!allRequiredCollected || !deliveriesMet) failureCode = 'MISSING_REQUIRED_ITEMS';
    else if (!withinBlockBudget) failureCode = 'MAX_BLOCKS_EXCEEDED';
    else if (missingPresent) failureCode = 'MISSING_REQUIRED_BLOCK_PRESENT';
    else if (missingExecuted) failureCode = 'MISSING_REQUIRED_BLOCK_EXECUTED';
  }

  const requirementChecks: RequirementCheckResult[] = [
    {
      id: 'reach_goal',
      label: level.birdRescueConfig ? 'Arrive at the sanctuary nest' : 'Reach the destination beacon',
      passed: reachedGoal,
      detail: reachedGoal ? 'Hero arrived safely at the destination.' : 'Hero did not finish on the destination tile.',
    },
  ];

  if (requiredObjects.length > 0) {
    const gotCount = requiredObjects.filter((o) => collectedIds.has(o.id)).length;
    requirementChecks.push({
      id: 'collect_required',
      label: `Collect all required items (${gotCount}/${requiredObjects.length})`,
      passed: allRequiredCollected,
      detail: allRequiredCollected ? 'All mission items collected.' : 'Collect every glowing item before finishing.',
    });
  }

  if (requiredDeliveries > 0) {
    requirementChecks.push({
      id: 'deliver_nest',
      label: `Deliver to nest (${deliveredCount}/${requiredDeliveries})`,
      passed: deliveriesMet,
      detail: deliveriesMet ? 'Nest delivery complete!' : 'Use "deliver to nest" once you arrive at the nest.',
    });
  }

  requirementChecks.push({
    id: 'block_budget',
    label: `Block limit (${ast.totalBlocks}/${level.maxBlocks} blocks)`,
    passed: withinBlockBudget,
    detail: withinBlockBudget ? 'Within block budget.' : `Exceeded limit of ${level.maxBlocks} blocks.`,
  });

  requirementChecks.push({
    id: 'step_budget',
    label: `Step limit (${stepsExecuted}/${effectiveStepLimit} steps)`,
    passed: withinStepBudget,
    detail: withinStepBudget ? 'Completed within step limit.' : `Exceeded limit of ${effectiveStepLimit} steps.`,
  });

  for (const reqBlock of requiredPresentList) {
    const ok = (ast.blocksPresent[reqBlock] || 0) > 0;
    requirementChecks.push({
      id: `present_${reqBlock}`,
      label: `Include "${reqBlock.replace(/_/g, ' ')}" block`,
      passed: ok,
      detail: ok ? 'Block is present in workspace.' : 'Add this required block to your workspace.',
    });
  }

  for (const reqBlock of requiredExecutedList) {
    const ok = (blocksExecuted[reqBlock] || 0) > 0;
    requirementChecks.push({
      id: `executed_${reqBlock}`,
      label: `Execute "${reqBlock.replace(/_/g, ' ')}" block`,
      passed: ok,
      detail: ok
        ? 'Block was executed during the run.'
        : 'Connect this block so it actually executes during the run.',
    });
  }

  const passed =
    failureCode === 'NONE' &&
    reachedGoal &&
    allRequiredCollected &&
    deliveriesMet &&
    withinBlockBudget &&
    withinStepBudget &&
    !missingPresent &&
    !missingExecuted;

  let stars: 0 | 1 | 2 | 3 = 0;
  if (passed) {
    if (ast.totalBlocks <= Math.max(1, Math.floor(level.maxBlocks * 0.85)) && collisions === 0) {
      stars = 3;
    } else if (collisions === 0) {
      stars = 2;
    } else {
      stars = 1;
    }
  }

  return {
    passed,
    reachedGoal,
    failureCode,
    feedbackMessage: buildFriendlyFeedback(failureCode, level, missingExecuted),
    stepsExecuted,
    totalBlocks: ast.totalBlocks,
    blocksPresent: ast.blocksPresent,
    blocksExecuted,
    collectedIds: Array.from(collectedIds),
    openedDoorIds: Array.from(openedDoorIds),
    activatedSwitchIds: Array.from(activatedSwitchIds),
    collisions,
    finalPosition: { x, y, dir },
    trace: trace.slice(0, MAX_EXECUTION_STEPS_HARD_CAP),
    requirementChecks,
    stars,
    engineTelemetry: {
      engineType: 'navigation',
      ...(requiredDeliveries > 0 ? { deliveredCount, requiredDeliveries } : {}),
      conceptDemonstrated: level.concepts?.[0] || 'navigation sequencing',
    },
  };
}

/**
 * Evaluates a game-v2 rubric deterministically against a level and student workspace.
 */
export function gradeCodingLabGameRun(
  level: CodingLabLevelDefinition,
  workspaceOrAst: Record<string, unknown> | CompiledProgramAst | null | undefined,
  rubricCriteria: GameRubricCriterion[]
): GameAutoGradeResult {
  const exec = executeCodingLabProgram(level, workspaceOrAst);
  const criteria = Array.isArray(rubricCriteria) && rubricCriteria.length > 0
    ? rubricCriteria
    : buildDefaultRubricForLevel(level);

  const criterionResults: GameCriterionGradeResult[] = criteria.map((crit) => {
    const maxMarks = Math.max(0, Number(crit.marks || 0));
    let passed = false;
    let feedback = '';

    switch (crit.type) {
      case 'REACH_GOAL':
        passed = exec.reachedGoal;
        feedback = passed ? 'Hero reached the destination beacon.' : 'Hero did not reach the destination.';
        break;
      case 'COLLECT_ALL_REQUIRED': {
        const reqs = level.objects.filter(
          (o) => (o.type === 'gem' || o.type === 'battery' || o.type === 'key') && o.required !== false
        );
        passed = reqs.every((o) => exec.collectedIds.includes(o.id));
        feedback = passed
          ? `Collected all ${reqs.length} required mission item(s).`
          : `Collected ${exec.collectedIds.length} of ${reqs.length} required item(s).`;
        break;
      }
      case 'COLLECT_MIN_ITEMS': {
        const minCount = Math.max(1, Number(crit.minCount ?? 1));
        passed = exec.collectedIds.length >= minCount;
        feedback = `Collected ${exec.collectedIds.length} item(s) (minimum ${minCount}).`;
        break;
      }
      case 'BLOCK_PRESENT': {
        const bt = crit.blockType || 'repeat_times';
        const minCount = Math.max(1, Number(crit.minCount ?? 1));
        const count = exec.blocksPresent[bt] || 0;
        passed = count >= minCount;
        feedback = passed
          ? `Workspace contains ${count} "${bt.replace(/_/g, ' ')}" block(s).`
          : `Expected at least ${minCount} "${bt.replace(/_/g, ' ')}" block(s) in workspace.`;
        break;
      }
      case 'BLOCK_EXECUTED': {
        const bt = crit.blockType || 'repeat_times';
        const minCount = Math.max(1, Number(crit.minCount ?? 1));
        const count = exec.blocksExecuted[bt] || 0;
        passed = count >= minCount;
        feedback = passed
          ? `Executed "${bt.replace(/_/g, ' ')}" ${count} time(s).`
          : `"${bt.replace(/_/g, ' ')}" was not executed (placed blocks must actually run).`;
        break;
      }
      case 'MAX_BLOCKS': {
        const limit = Math.max(1, Number(crit.maxAllowed ?? level.maxBlocks));
        passed = exec.totalBlocks > 0 && exec.totalBlocks <= limit;
        feedback = `Used ${exec.totalBlocks} block(s) (limit ${limit}).`;
        break;
      }
      case 'MAX_STEPS': {
        const limit = Math.max(1, Number(crit.maxAllowed ?? level.maxSteps));
        passed = exec.stepsExecuted > 0 && exec.stepsExecuted <= limit && exec.failureCode !== 'STEP_LIMIT_EXCEEDED';
        feedback = `Finished in ${exec.stepsExecuted} step(s) (limit ${limit}).`;
        break;
      }
      case 'NO_COLLISION':
        passed = exec.collisions === 0 && exec.stepsExecuted > 0;
        feedback = passed ? 'Zero collisions or hazard hits.' : `${exec.collisions} collision/hazard event(s) detected.`;
        break;
      case 'LOOP_EXECUTED': {
        const count = Array.from(LOOP_BLOCK_TYPES).reduce((sum, b) => sum + (exec.blocksExecuted[b] || 0), 0);
        passed = count >= Math.max(1, Number(crit.minCount ?? 1));
        feedback = passed ? 'Loop structure executed during run.' : 'No loop block was executed during the run.';
        break;
      }
      case 'CONDITION_EXECUTED': {
        const count = Array.from(CONDITION_BLOCK_TYPES).reduce((sum, b) => sum + (exec.blocksExecuted[b] || 0), 0);
        passed = count >= Math.max(1, Number(crit.minCount ?? 1));
        feedback = passed ? 'Conditional logic executed during run.' : 'No conditional block was executed.';
        break;
      }
      case 'FUNCTION_EXECUTED': {
        const count = exec.blocksExecuted.call_function || 0;
        passed = count >= Math.max(1, Number(crit.minCount ?? 1));
        feedback = passed ? `Called reusable function ${count} time(s).` : 'No function call was executed.';
        break;
      }
      case 'SWITCH_ACTIVATED':
        passed = exec.activatedSwitchIds.length > 0;
        feedback = passed ? 'Switch activated.' : 'Required switch was not activated.';
        break;
      case 'DOOR_OPENED':
        passed = exec.openedDoorIds.length > 0;
        feedback = passed ? 'Locked gate unlocked.' : 'Required gate was not opened.';
        break;
    }

    return {
      criterionId: crit.id,
      label: crit.label,
      type: crit.type,
      passed,
      awardedMarks: passed ? maxMarks : 0,
      maxMarks,
      feedback,
    };
  });

  const automaticScore = Number(
    criterionResults.reduce((s, r) => s + r.awardedMarks, 0).toFixed(2)
  );
  const maxAutomaticScore = Number(
    criterionResults.reduce((s, r) => s + r.maxMarks, 0).toFixed(2)
  );
  const percentage =
    maxAutomaticScore > 0 ? Math.round((automaticScore / maxAutomaticScore) * 100) : 0;

  return {
    engineVersion: 'game-v2',
    automaticScore,
    maxAutomaticScore,
    percentage,
    criterionResults,
    executionSummary: {
      passed: exec.passed,
      reachedGoal: exec.reachedGoal,
      failureCode: exec.failureCode,
      stepsExecuted: exec.stepsExecuted,
      totalBlocks: exec.totalBlocks,
      collectedCount: exec.collectedIds.length,
      collisions: exec.collisions,
      blocksPresent: exec.blocksPresent,
      blocksExecuted: exec.blocksExecuted,
    },
    gradedAt: new Date().toISOString(),
  };
}

export function buildDefaultRubricForLevel(level: CodingLabLevelDefinition): GameRubricCriterion[] {
  const criteria: GameRubricCriterion[] = [
    {
      id: 'crit_reach_goal',
      label: 'Reach the destination safely',
      type: 'REACH_GOAL',
      marks: 10,
    },
    {
      id: 'crit_no_collision',
      label: 'Zero wall or hazard collisions',
      type: 'NO_COLLISION',
      marks: 4,
    },
    {
      id: 'crit_max_blocks',
      label: `Stay within ${level.maxBlocks} blocks`,
      type: 'MAX_BLOCKS',
      marks: 3,
      maxAllowed: level.maxBlocks,
    },
    {
      id: 'crit_max_steps',
      label: `Finish within ${level.maxSteps} execution steps`,
      type: 'MAX_STEPS',
      marks: 3,
      maxAllowed: level.maxSteps,
    },
  ];

  const reqCollectibles = level.objects.filter(
    (o) => (o.type === 'gem' || o.type === 'battery' || o.type === 'key') && o.required !== false
  );
  if (reqCollectibles.length > 0) {
    criteria.push({
      id: 'crit_collect_required',
      label: 'Collect all required items',
      type: 'COLLECT_ALL_REQUIRED',
      marks: 5,
    });
  }

  for (const reqExec of level.requiredBlocksExecuted || []) {
    criteria.push({
      id: `crit_exec_${reqExec}`,
      label: `Execute "${reqExec.replace(/_/g, ' ')}" block`,
      type: 'BLOCK_EXECUTED',
      blockType: reqExec,
      minCount: 1,
      marks: 5,
    });
  }

  return criteria;
}

/**
 * Validates challenge structure & runs a state-space BFS solvability solver
 * so tutors and bulk-imports cannot publish broken or impossible mazes.
 */
export function validateChallengeDefinition(level: CodingLabLevelDefinition): SolvabilityReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!level || typeof level !== 'object') {
    return { valid: false, solvable: false, shortestSteps: null, errors: ['Missing level definition.'], warnings, metrics: null };
  }
  if (!level.title?.trim()) errors.push('Challenge title is required.');
  if (level.gridWidth < 3 || level.gridWidth > 16 || level.gridHeight < 3 || level.gridHeight > 16) {
    errors.push('Grid dimensions must be between 3x3 and 16x16.');
  }
  if (!Array.isArray(level.tiles) || level.tiles.length !== level.gridHeight) {
    errors.push('Tile grid height does not match gridHeight.');
  } else if (level.tiles.some((row) => !Array.isArray(row) || row.length !== level.gridWidth)) {
    errors.push('Every tile row must match gridWidth.');
  }
  if (!Array.isArray(level.allowedBlocks) || level.allowedBlocks.length === 0) {
    errors.push('At least one allowed programming block must be selected.');
  } else {
    for (const blk of level.allowedBlocks) {
      if (!SUPPORTED_BLOCK_TYPES.has(blk)) {
        errors.push(`Unsupported Blockly block "${String(blk)}" in allowedBlocks.`);
      }
    }
  }
  if (level.maxBlocks < 1 || level.maxBlocks > 120) {
    errors.push('Maximum block count must be between 1 and 120.');
  }
  if (level.maxSteps < 1 || level.maxSteps > MAX_EXECUTION_STEPS_HARD_CAP) {
    errors.push(`Maximum execution steps must be between 1 and ${MAX_EXECUTION_STEPS_HARD_CAP}.`);
  }

  const startTile = tileAt(level, level.start?.x ?? -1, level.start?.y ?? -1);
  const goalTile = tileAt(level, level.goal?.x ?? -1, level.goal?.y ?? -1);
  if (startTile !== 'path' && startTile !== 'goal') {
    errors.push('Start position must sit on a walkable path tile.');
  }
  if (goalTile !== 'goal' && goalTile !== 'path') {
    errors.push('Goal position must sit on a goal or walkable path tile.');
  }
  if (level.start?.x === level.goal?.x && level.start?.y === level.goal?.y) {
    errors.push('Start position and goal destination cannot be on the same tile.');
  }

  for (const req of [...(level.requiredBlocksPresent || []), ...(level.requiredBlocksExecuted || [])]) {
    if (!level.allowedBlocks.includes(req)) {
      errors.push(`Required block "${req}" is not enabled in allowedBlocks.`);
    }
  }

  const objects = Array.isArray(level.objects) ? level.objects : [];
  for (const obj of objects) {
    const t = tileAt(level, obj.x, obj.y);
    if (t === 'out_of_bounds' || t === 'void' || t === 'wall') {
      errors.push(`Object "${obj.id}" (${obj.type}) sits on an invalid tile (${t}) at (${obj.x},${obj.y}).`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, solvable: false, shortestSteps: null, errors, warnings, metrics: null };
  }

  // Specialized non-navigation engines validate via engine config + deterministic reference execution
  const engineType = level.engineType || 'navigation';
  if (engineType !== 'navigation') {
    if (engineType === 'flight' && !level.flightConfig) {
      errors.push('Flight engine level requires a flightConfig definition.');
    }
    if (engineType === 'pattern' && (!level.patternConfig || level.patternConfig.targetCells.length === 0)) {
      errors.push('Pattern engine level requires patternConfig with targetCells.');
    }
    if (engineType === 'construction' && (!level.constructionConfig || level.constructionConfig.targets.length === 0)) {
      errors.push('Construction engine level requires constructionConfig with targets.');
    }
    if (engineType === 'automation' && (!level.automationConfig || level.automationConfig.spawnQueue.length === 0)) {
      errors.push('Automation engine level requires automationConfig with spawnQueue.');
    }
    if (engineType === 'arcade' && !level.arcadeConfig) {
      errors.push('Arcade engine level requires arcadeConfig.');
    }
    if (engineType === 'creator' && !level.creatorConfig) {
      errors.push('Creator engine level requires creatorConfig.');
    }

    let referenceSolutionPassed: boolean | undefined;
    let shortestSteps: number | null = null;
    if (level.referenceSolutionAst) {
      const refExec = executeCodingLabProgram(level, level.referenceSolutionAst);
      referenceSolutionPassed = refExec.passed;
      if (!refExec.passed) {
        errors.push(
          `Reference solution failed ${engineType} engine execution (${refExec.failureCode}: ${refExec.feedbackMessage}).`
        );
      } else {
        shortestSteps = Math.max(1, refExec.stepsExecuted);
      }
    } else if (errors.length === 0) {
      shortestSteps = Math.max(2, Math.min(level.maxSteps, 6));
    }

    const valid = errors.length === 0;
    return {
      valid,
      solvable: valid && shortestSteps !== null,
      shortestSteps,
      errors,
      warnings,
      metrics: shortestSteps !== null
        ? {
            shortestSteps,
            turnsOnOptimalPath: 1,
            junctionCount: 1,
            deadEndCount: 0,
            walkableTileCount: level.gridWidth * level.gridHeight,
          }
        : null,
      referenceSolutionPassed,
    };
  }

  // Compute grid topology metrics (walkable tiles, junctions, dead ends)
  let walkableTileCount = 0;
  let junctionCount = 0;
  let deadEndCount = 0;
  const isTopoWalkable = (tx: number, ty: number) => {
    const t = tileAt(level, tx, ty);
    return t === 'path' || t === 'goal' || t === 'bridge';
  };
  for (let gy = 0; gy < level.gridHeight; gy += 1) {
    for (let gx = 0; gx < level.gridWidth; gx += 1) {
      if (!isTopoWalkable(gx, gy)) continue;
      walkableTileCount += 1;
      let deg = 0;
      if (isTopoWalkable(gx + 1, gy)) deg += 1;
      if (isTopoWalkable(gx - 1, gy)) deg += 1;
      if (isTopoWalkable(gx, gy + 1)) deg += 1;
      if (isTopoWalkable(gx, gy - 1)) deg += 1;
      if (deg >= 3) junctionCount += 1;
      const isEndpoint =
        (gx === level.start.x && gy === level.start.y) ||
        (gx === level.goal.x && gy === level.goal.y);
      if (deg === 1 && !isEndpoint) deadEndCount += 1;
    }
  }

  // BFS solvability over (x, y, dir, collectedMask, switchMask) with color-matched door checking
  const requiredItems = objects.filter(
    (o) => (o.type === 'gem' || o.type === 'battery' || o.type === 'key') && o.required !== false
  );
  const keys = objects.filter((o) => o.type === 'key');
  const trackedCollectibles = Array.from(new Set([...requiredItems, ...keys])).slice(0, 20);
  const itemIdxByCoord = new Map<string, number>();
  trackedCollectibles.forEach((o, i) => itemIdxByCoord.set(`${o.x},${o.y}`, i));

  const requiredMask = requiredItems.reduce((mask, item) => {
    const idx = trackedCollectibles.indexOf(item);
    return idx >= 0 ? mask | (1 << idx) : mask;
  }, 0);

  const keyMasksByColor = new Map<string, number>();
  let anyKeyMask = 0;
  for (const k of keys) {
    const idx = trackedCollectibles.indexOf(k);
    if (idx < 0) continue;
    const bit = 1 << idx;
    anyKeyMask |= bit;
    const col = k.color || 'gold';
    keyMasksByColor.set(col, (keyMasksByColor.get(col) || 0) | bit);
  }

  const doorsByCoord = new Map(objects.filter((o) => o.type === 'door').map((o) => [`${o.x},${o.y}`, o]));
  const cratesByCoord = new Set(objects.filter((o) => o.type === 'crate').map((o) => `${o.x},${o.y}`));
  const switches = objects.filter((o) => o.type === 'switch').slice(0, 8);
  const switchIdxByCoord = new Map<string, number>();
  switches.forEach((sw, i) => switchIdxByCoord.set(`${sw.x},${sw.y}`, i));

  const hasBridgeTile = level.tiles.some((row) => row.includes('bridge'));
  const explicitSwitchRequired = level.allowedBlocks.includes('activate_switch');
  const explicitCollectRequired = level.allowedBlocks.includes('collect_item');

  const canMoveForward =
    level.allowedBlocks.includes('move_forward') ||
    level.allowedBlocks.includes('move_steps') ||
    level.allowedBlocks.includes('fly_forward');
  const canFly = level.allowedBlocks.includes('fly_forward');
  const canMoveBackward = level.allowedBlocks.includes('move_backward');
  const canTurnLeft =
    level.allowedBlocks.includes('turn_left') ||
    level.allowedBlocks.includes('turn_degrees') ||
    level.allowedBlocks.includes('face_direction');
  const canTurnRight =
    level.allowedBlocks.includes('turn_right') ||
    level.allowedBlocks.includes('turn_degrees') ||
    level.allowedBlocks.includes('face_direction');
  const canJump = level.allowedBlocks.includes('jump');

  if (hasBridgeTile && switches.length === 0) {
    errors.push('Level contains bridge tiles but no switch to activate them.');
    return { valid: false, solvable: false, shortestSteps: null, errors, warnings, metrics: null };
  }

  const isPassable = (tx: number, ty: number, cMask: number, swMask: number): boolean => {
    const t = tileAt(level, tx, ty);
    if (t === 'out_of_bounds' || t === 'void' || t === 'wall' || t === 'hazard') {
      return false;
    }
    if (t === 'water' && !canFly) {
      return false;
    }
    if (t === 'bridge' && swMask === 0 && !canFly) return false;
    const coord = `${tx},${ty}`;
    if (cratesByCoord.has(coord)) return false;
    const door = doorsByCoord.get(coord);
    if (door) {
      if (door.color) {
        const neededMask = keyMasksByColor.get(door.color) || 0;
        if ((cMask & neededMask) === 0) return false;
      } else if ((cMask & anyKeyMask) === 0) {
        return false;
      }
    }
    return true;
  };

  interface SearchState {
    x: number;
    y: number;
    dir: CardinalDirection;
    cMask: number;
    swMask: number;
    steps: number;
    turns: number;
  }

  const startCoord = `${level.start.x},${level.start.y}`;
  const initCMask = itemIdxByCoord.has(startCoord) ? 1 << itemIdxByCoord.get(startCoord)! : 0;
  const initSw = switchIdxByCoord.has(startCoord) ? 1 << switchIdxByCoord.get(startCoord)! : 0;

  const queue: SearchState[] = [
    { x: level.start.x, y: level.start.y, dir: level.start.dir, cMask: initCMask, swMask: initSw, steps: 0, turns: 0 },
  ];
  const visited = new Set<string>([`${level.start.x},${level.start.y},${level.start.dir},${initCMask},${initSw}`]);

  let shortestSteps: number | null = null;
  let optimalTurns = 0;
  let head = 0;
  const maxNodes = 26000;

  while (head < queue.length && head < maxNodes) {
    const cur = queue[head++];

    if (cur.x === level.goal.x && cur.y === level.goal.y && (cur.cMask & requiredMask) === requiredMask) {
      shortestSteps = cur.steps;
      optimalTurns = cur.turns;
      break;
    }

    if (cur.steps >= level.maxSteps) continue;

    const enqueue = (
      nx: number,
      ny: number,
      ndir: CardinalDirection,
      ncMask: number,
      nSw: number,
      cost = 1,
      turnDelta = 0
    ) => {
      const nextSteps = cur.steps + cost;
      if (nextSteps > level.maxSteps) return;
      const key = `${nx},${ny},${ndir},${ncMask},${nSw}`;
      if (visited.has(key)) return;
      visited.add(key);
      queue.push({
        x: nx,
        y: ny,
        dir: ndir,
        cMask: ncMask,
        swMask: nSw,
        steps: nextSteps,
        turns: cur.turns + turnDelta,
      });
    };

    if (canMoveForward) {
      const { dx, dy } = DIR_DELTAS[cur.dir];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (isPassable(nx, ny, cur.cMask, cur.swMask)) {
        const coord = `${nx},${ny}`;
        const hasNewItem = itemIdxByCoord.has(coord) && (cur.cMask & (1 << itemIdxByCoord.get(coord)!)) === 0;
        const hasNewSwitch = switchIdxByCoord.has(coord) && (cur.swMask & (1 << switchIdxByCoord.get(coord)!)) === 0;
        const ncMask = itemIdxByCoord.has(coord) ? cur.cMask | (1 << itemIdxByCoord.get(coord)!) : cur.cMask;
        const nSw = switchIdxByCoord.has(coord) ? cur.swMask | (1 << switchIdxByCoord.get(coord)!) : cur.swMask;
        const extraCost = (hasNewItem && explicitCollectRequired ? 1 : 0) + (hasNewSwitch && explicitSwitchRequired ? 1 : 0);
        enqueue(nx, ny, cur.dir, ncMask, nSw, 1 + extraCost, 0);
      }
    }

    if (canMoveBackward) {
      const oppDir = DIR_ORDER[(DIR_ORDER.indexOf(cur.dir) + 2) % 4];
      const { dx, dy } = DIR_DELTAS[oppDir];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (isPassable(nx, ny, cur.cMask, cur.swMask)) {
        const coord = `${nx},${ny}`;
        const hasNewItem = itemIdxByCoord.has(coord) && (cur.cMask & (1 << itemIdxByCoord.get(coord)!)) === 0;
        const hasNewSwitch = switchIdxByCoord.has(coord) && (cur.swMask & (1 << switchIdxByCoord.get(coord)!)) === 0;
        const ncMask = itemIdxByCoord.has(coord) ? cur.cMask | (1 << itemIdxByCoord.get(coord)!) : cur.cMask;
        const nSw = switchIdxByCoord.has(coord) ? cur.swMask | (1 << switchIdxByCoord.get(coord)!) : cur.swMask;
        const extraCost = (hasNewItem && explicitCollectRequired ? 1 : 0) + (hasNewSwitch && explicitSwitchRequired ? 1 : 0);
        enqueue(nx, ny, cur.dir, ncMask, nSw, 1 + extraCost, 0);
      }
    }

    if (canJump) {
      const { dx, dy } = DIR_DELTAS[cur.dir];
      const midTile = tileAt(level, cur.x + dx, cur.y + dy);
      const midDoor = doorsByCoord.has(`${cur.x + dx},${cur.y + dy}`);
      const lx = cur.x + dx * 2;
      const ly = cur.y + dy * 2;
      if (midTile !== 'wall' && !midDoor && isPassable(lx, ly, cur.cMask, cur.swMask)) {
        const coord = `${lx},${ly}`;
        const hasNewItem = itemIdxByCoord.has(coord) && (cur.cMask & (1 << itemIdxByCoord.get(coord)!)) === 0;
        const hasNewSwitch = switchIdxByCoord.has(coord) && (cur.swMask & (1 << switchIdxByCoord.get(coord)!)) === 0;
        const ncMask = itemIdxByCoord.has(coord) ? cur.cMask | (1 << itemIdxByCoord.get(coord)!) : cur.cMask;
        const nSw = switchIdxByCoord.has(coord) ? cur.swMask | (1 << switchIdxByCoord.get(coord)!) : cur.swMask;
        const extraCost = (hasNewItem && explicitCollectRequired ? 1 : 0) + (hasNewSwitch && explicitSwitchRequired ? 1 : 0);
        enqueue(lx, ly, cur.dir, ncMask, nSw, 1 + extraCost, 0);
      }
    }

    if (canTurnLeft) {
      enqueue(cur.x, cur.y, turnDirectionLeft(cur.dir), cur.cMask, cur.swMask, 1, 1);
    }
    if (canTurnRight) {
      enqueue(cur.x, cur.y, turnDirectionRight(cur.dir), cur.cMask, cur.swMask, 1, 1);
    }
  }

  let referenceSolutionPassed: boolean | undefined;
  if (level.referenceSolutionAst) {
    const refExec = executeCodingLabProgram(level, level.referenceSolutionAst);
    referenceSolutionPassed = refExec.passed;
    if (!refExec.passed) {
      errors.push(
        `Reference solution failed deterministic execution (${refExec.failureCode}: ${refExec.feedbackMessage}).`
      );
    } else if (shortestSteps === null) {
      // Reference program proved solvability even when state space exceeded BFS cap
      shortestSteps = refExec.stepsExecuted;
    }
  }

  if (shortestSteps === null) {
    errors.push(
      'This challenge is not solvable within the configured maxSteps and allowed blocks (check blocked paths, missing color-matched keys, or unactivated bridges).'
    );
    return { valid: false, solvable: false, shortestSteps: null, errors, warnings, metrics: null, referenceSolutionPassed };
  }

  if (level.maxSteps < shortestSteps + 1) {
    warnings.push(
      `Tight step limit: shortest path is ${shortestSteps} steps and maxSteps is ${level.maxSteps}.`
    );
  }

  return {
    valid: errors.length === 0,
    solvable: true,
    shortestSteps,
    errors,
    warnings,
    metrics: {
      shortestSteps,
      turnsOnOptimalPath: optimalTurns,
      junctionCount,
      deadEndCount,
      walkableTileCount,
    },
    referenceSolutionPassed,
  };
}
