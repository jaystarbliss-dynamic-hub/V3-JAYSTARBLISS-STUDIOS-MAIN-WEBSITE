/**
 * Archetype-Based Deterministic Procedural Challenge Generator for Coding Lab (v2.0-progressive).
 *
 * Replaces clone-based seed copying (`synthesizeFull3000LevelCurriculum`) with genuine,
 * first-principles challenge synthesis across 30+ distinct structural archetypes.
 *
 * Key Guarantees:
 * - Every generated level constructs an independent tile grid, orientation, object layout,
 *   block palette, constraint profile, educational objective, and a deterministic
 *   `referenceSolutionAst` verified against the real interpreter (`executeCodingLabProgram`).
 * - Supports 4-way geometric rotation (0°, 90°, 180°, 270°) + horizontal mirroring so that
 *   relative Blockly programs remain exact while topologies stay richly varied.
 * - Debugging challenges (World 9 & World 10 debugging capstones) construct real broken
 *   `starterWorkspace` JSON programs guaranteed to FAIL before repair and PASS after repair.
 * - Zero dependency on copying or spreading the 48 handcrafted seed definitions.
 */

import {
  calculateCalibratedXpReward,
  evaluateChallengeComplexity,
} from './complexity.ts';
import {
  ACTIVE_CURRICULUM_VERSION,
  getChapterForSlot,
  resolveCurriculumTierForSlot,
} from './chapters.ts';
import {
  executeCodingLabProgram,
  validateChallengeDefinition,
} from './interpreter.ts';
import type {
  AgeBandId,
  CardinalDirection,
  ChallengeArchetypeId,
  CodingLabBlockType,
  CodingLabLevelDefinition,
  CurriculumTierId,
  CodingLabWorldDefinition,
  CommandNode,
  CompiledProgramAst,
  MazeLevelObject,
  MazeTileType,
  StageType,
} from './types.ts';
import { computeCanonicalGameplayFingerprint, computeChallengeSimilarity } from './validator.ts';

// Deterministic PRNG (Mulberry32)
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

const DIR_VEC: Record<CardinalDirection, { dx: number; dy: number }> = {
  N: { dx: 0, dy: -1 },
  E: { dx: 1, dy: 0 },
  S: { dx: 0, dy: 1 },
  W: { dx: -1, dy: 0 },
};

const CW_ORDER: CardinalDirection[] = ['N', 'E', 'S', 'W'];

function rotateDirCW(dir: CardinalDirection, turnsCW: number): CardinalDirection {
  const idx = CW_ORDER.indexOf(dir);
  return CW_ORDER[(idx + ((turnsCW % 4) + 4)) % 4];
}

function mirrorDirHoriz(dir: CardinalDirection): CardinalDirection {
  if (dir === 'E') return 'W';
  if (dir === 'W') return 'E';
  return dir;
}

function turnLeftDir(dir: CardinalDirection): CardinalDirection {
  return rotateDirCW(dir, 3);
}

function turnRightDir(dir: CardinalDirection): CardinalDirection {
  return rotateDirCW(dir, 1);
}

// ============================================================================
// AST & Blockly Workspace Builders
// ============================================================================

let nodeCounter = 0;
function mkNode(
  type: CodingLabBlockType,
  extras?: Partial<Omit<CommandNode, 'id' | 'type'>>
): CommandNode {
  nodeCounter += 1;
  return { id: `n_${nodeCounter}`, type, ...extras };
}

function countAstNodes(nodes: CommandNode[], counts: Record<string, number>): number {
  let total = 0;
  for (const n of nodes) {
    total += 1;
    counts[n.type] = (counts[n.type] || 0) + 1;
    if (n.body) total += countAstNodes(n.body, counts);
    if (n.elseBody) total += countAstNodes(n.elseBody, counts);
  }
  return total;
}

export function buildAstFromCommands(
  main: CommandNode[],
  functions: Record<string, CommandNode[]> = {}
): CompiledProgramAst {
  const blocksPresent: Record<string, number> = {};
  let totalBlocks = countAstNodes(main, blocksPresent);
  for (const fnName of Object.keys(functions)) {
    totalBlocks += 1; // define_function header
    blocksPresent['define_function'] = (blocksPresent['define_function'] || 0) + 1;
    totalBlocks += countAstNodes(functions[fnName], blocksPresent);
  }
  return {
    schemaVersion: 'game-v2',
    main,
    functions,
    totalBlocks,
    blocksPresent,
    disallowedBlocks: [],
    unknownBlocks: [],
  };
}

function mirrorAstNodes(nodes: CommandNode[]): CommandNode[] {
  return nodes.map((n) => {
    let nextType = n.type;
    if (n.type === 'turn_left') nextType = 'turn_right';
    else if (n.type === 'turn_right') nextType = 'turn_left';
    else if (n.type === 'if_path_left') nextType = 'if_path_right';
    else if (n.type === 'if_path_right') nextType = 'if_path_left';
    return {
      ...n,
      type: nextType,
      body: n.body ? mirrorAstNodes(n.body) : undefined,
      elseBody: n.elseBody ? mirrorAstNodes(n.elseBody) : undefined,
    };
  });
}

function mirrorAst(ast: CompiledProgramAst): CompiledProgramAst {
  const nextFns: Record<string, CommandNode[]> = {};
  for (const [k, v] of Object.entries(ast.functions)) {
    nextFns[k] = mirrorAstNodes(v);
  }
  return buildAstFromCommands(mirrorAstNodes(ast.main), nextFns);
}

/**
 * Converts a CommandNode array into genuine Blockly serialization JSON
 * (compatible with BlocklyWorkspacePanel & compileBlocklyWorkspaceToAst).
 */
export function commandNodesToBlocklyWorkspace(
  main: CommandNode[],
  functions: Record<string, CommandNode[]> = {}
): Record<string, unknown> {
  let bIdx = 0;
  const serializeChain = (nodes: CommandNode[]): Record<string, unknown> | null => {
    let head: Record<string, unknown> | null = null;
    let tail: Record<string, unknown> | null = null;
    for (const node of nodes) {
      bIdx += 1;
      const blk: Record<string, unknown> = {
        type: node.type,
        id: `sw_${bIdx}`,
      };
      const fields: Record<string, unknown> = {};
      if (node.type === 'move_steps') fields.STEPS = node.count ?? 2;
      if (node.type === 'repeat_times') fields.TIMES = node.count ?? 2;
      if (node.type === 'set_counter') fields.VALUE = node.value ?? 1;
      if (node.type === 'change_counter') fields.DELTA = node.delta ?? 1;
      if (node.type === 'define_function' || node.type === 'call_function') {
        fields.NAME = node.fnName || 'routine_1';
      }
      if (Object.keys(fields).length > 0) blk.fields = fields;

      const inputs: Record<string, unknown> = {};
      if (node.body && node.body.length > 0) {
        const sub = serializeChain(node.body);
        if (sub) inputs.DO = { block: sub };
      }
      if (node.elseBody && node.elseBody.length > 0) {
        const subElse = serializeChain(node.elseBody);
        if (subElse) inputs.ELSE = { block: subElse };
      }
      if (Object.keys(inputs).length > 0) blk.inputs = inputs;

      if (!head) {
        head = blk;
        tail = blk;
      } else if (tail) {
        tail.next = { block: blk };
        tail = blk;
      }
    }
    return head;
  };

  const blocks: Record<string, unknown>[] = [];
  const mainHead = serializeChain(main);
  if (mainHead) {
    blocks.push({ ...mainHead, x: 36, y: 36 });
  }
  let fnY = 36;
  for (const [fnName, fnBody] of Object.entries(functions)) {
    bIdx += 1;
    const sub = serializeChain(fnBody);
    blocks.push({
      type: 'define_function',
      id: `sw_fn_${bIdx}`,
      x: 340,
      y: fnY,
      fields: { NAME: fnName },
      ...(sub ? { inputs: { DO: { block: sub } } } : {}),
    });
    fnY += 160;
  }

  return { blocks: { languageVersion: 0, blocks } };
}

// ============================================================================
// Grid Canvas Builder + Rotation/Mirroring Transforms
// ============================================================================

interface GridDraft {
  width: number;
  height: number;
  tiles: MazeTileType[][];
  start: { x: number; y: number; dir: CardinalDirection };
  goal: { x: number; y: number };
  objects: MazeLevelObject[];
}

function createFilledGrid(
  width: number,
  height: number,
  fill: MazeTileType = 'wall'
): MazeTileType[][] {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => fill));
}

function setTileSafe(tiles: MazeTileType[][], x: number, y: number, tile: MazeTileType) {
  if (y >= 0 && y < tiles.length && x >= 0 && x < tiles[0].length) {
    tiles[y][x] = tile;
  }
}

function carveWalk(
  tiles: MazeTileType[][],
  x0: number,
  y0: number,
  dir: CardinalDirection,
  steps: number,
  tile: MazeTileType = 'path'
): { x: number; y: number } {
  let x = x0;
  let y = y0;
  setTileSafe(tiles, x, y, tile);
  const { dx, dy } = DIR_VEC[dir];
  for (let i = 0; i < steps; i += 1) {
    x += dx;
    y += dy;
    setTileSafe(tiles, x, y, tile);
  }
  return { x, y };
}

/**
 * Rotates a GridDraft 90° clockwise `turnsCW` times (0..3) and optionally mirrors horizontally.
 * Keeps every coordinate and starting direction 100% consistent.
 */
function transformGrid(draft: GridDraft, turnsCW: number, mirrorX: boolean): GridDraft {
  let cur: GridDraft = {
    width: draft.width,
    height: draft.height,
    tiles: draft.tiles.map((r) => [...r]),
    start: { ...draft.start },
    goal: { ...draft.goal },
    objects: draft.objects.map((o) => ({ ...o })),
  };

  if (mirrorX) {
    const w = cur.width;
    cur = {
      width: cur.width,
      height: cur.height,
      tiles: cur.tiles.map((row) => [...row].reverse()),
      start: { x: w - 1 - cur.start.x, y: cur.start.y, dir: mirrorDirHoriz(cur.start.dir) },
      goal: { x: w - 1 - cur.goal.x, y: cur.goal.y },
      objects: cur.objects.map((o) => ({ ...o, x: w - 1 - o.x })),
    };
  }

  const rotations = ((turnsCW % 4) + 4) % 4;
  for (let r = 0; r < rotations; r += 1) {
    const oldW = cur.width;
    const oldH = cur.height;
    const newW = oldH;
    const newH = oldW;
    const nextTiles: MazeTileType[][] = Array.from({ length: newH }, () =>
      Array.from({ length: newW }, () => 'void' as MazeTileType)
    );
    for (let y = 0; y < oldH; y += 1) {
      for (let x = 0; x < oldW; x += 1) {
        const nx = oldH - 1 - y;
        const ny = x;
        nextTiles[ny][nx] = cur.tiles[y][x];
      }
    }
    cur = {
      width: newW,
      height: newH,
      tiles: nextTiles,
      start: {
        x: oldH - 1 - cur.start.y,
        y: cur.start.x,
        dir: rotateDirCW(cur.start.dir, 1),
      },
      goal: {
        x: oldH - 1 - cur.goal.y,
        y: cur.goal.x,
      },
      objects: cur.objects.map((o) => ({
        ...o,
        x: oldH - 1 - o.y,
        y: o.x,
      })),
    };
  }

  return cur;
}

/**
 * Adds harmless decorative/decoy dead-end branches to a maze (never breaking the main path
 * and carefully keeping sensors/wall-followers valid when `allowJunctions` is true).
 */
function addDecoyBranches(
  draft: GridDraft,
  rng: () => number,
  branchCount: number,
  maxBranchLen: number
) {
  const candidates: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < draft.height - 1; y += 1) {
    for (let x = 1; x < draft.width - 1; x += 1) {
      if (draft.tiles[y][x] === 'path') {
        candidates.push({ x, y });
      }
    }
  }
  let added = 0;
  for (let tries = 0; tries < 40 && added < branchCount && candidates.length > 0; tries += 1) {
    const base = pick(rng, candidates);
    const dir = pick(rng, CW_ORDER);
    const { dx, dy } = DIR_VEC[dir];
    const len = randInt(rng, 1, maxBranchLen);
    let ok = true;
    const cells: Array<{ x: number; y: number }> = [];
    for (let step = 1; step <= len; step += 1) {
      const cx = base.x + dx * step;
      const cy = base.y + dy * step;
      if (cx <= 0 || cy <= 0 || cx >= draft.width - 1 || cy >= draft.height - 1) {
        ok = false;
        break;
      }
      if (draft.tiles[cy][cx] !== 'wall' && draft.tiles[cy][cx] !== 'void') {
        ok = false;
        break;
      }
      // Ensure we don't accidentally create a shortcut loop by touching another path cell
      let adjPaths = 0;
      for (const d2 of CW_ORDER) {
        const ax = cx + DIR_VEC[d2].dx;
        const ay = cy + DIR_VEC[d2].dy;
        const t = draft.tiles[ay]?.[ax];
        if (t === 'path' || t === 'goal' || t === 'bridge') adjPaths += 1;
      }
      if (step === 1 && adjPaths > 1) {
        ok = false;
        break;
      }
      if (step > 1 && adjPaths > 0) {
        ok = false;
        break;
      }
      cells.push({ x: cx, y: cy });
    }
    if (ok && cells.length > 0) {
      for (const c of cells) draft.tiles[c.y][c.x] = 'path';
      added += 1;
    }
  }
}

function addBackdropVariety(draft: GridDraft, rng: () => number, themeTile: MazeTileType) {
  // Replace selected outer border walls with water/void/wall motifs for distinct visual silhouettes
  const mode = randInt(rng, 0, 2);
  if (mode === 0) return;
  for (let y = 0; y < draft.height; y += 1) {
    for (let x = 0; x < draft.width; x += 1) {
      const isBorder = x === 0 || y === 0 || x === draft.width - 1 || y === draft.height - 1;
      if (!isBorder) continue;
      if (draft.tiles[y][x] === 'wall') {
        if (mode === 1) draft.tiles[y][x] = themeTile;
        else if ((x + y) % 2 === 0) draft.tiles[y][x] = themeTile;
      }
    }
  }
}

// ============================================================================
// Archetype Blueprint Output
// ============================================================================

interface RawGeneratedBlueprint {
  title: string;
  objective: string;
  learningObjective: string;
  archetype: ChallengeArchetypeId;
  conceptsTaught: string[];
  conceptsAssessed: string[];
  draft: GridDraft;
  allowedBlocks: CodingLabBlockType[];
  requiredBlocksExecuted: CodingLabBlockType[];
  maxBlocks: number;
  maxSteps: number;
  referenceSolutionAst: CompiledProgramAst;
  starterWorkspace?: Record<string, unknown> | null;
  debuggingFaultCount?: number;
  hints: string[];
  /** If false, skip mirror transform (e.g. if starterWorkspace or specific turn bias shouldn't mirror). */
  allowMirror?: boolean;
  allowRotate?: boolean;
}

interface GenContext {
  world: CodingLabWorldDefinition;
  chapterNumber: number;
  levelNumber: number;
  slotInChapter: number; // 1..10
  stageType: StageType;
  rng: () => number;
  seedOffset: number;
}

const BIOME_ADJECTIVES: Record<number, string[]> = {
  1: ['Sunlit', 'Emerald', 'Terrace', 'Botanical', 'Stone', 'Courtyard', 'Amber', 'Meadow', 'Archway', 'Pavilion'],
  2: ['Canyon', 'Redrock', 'Ravine', 'Mesa', 'Outpost', 'Ridge', 'Switchback', 'Basalt', 'Summit', 'Frontier'],
  3: ['Citadel', 'Clockwork', 'Rampart', 'Bastion', 'Colonnade', 'Spire', 'Arcade', 'Vanguard', 'Pendulum', 'Keep'],
  4: ['Archipelago', 'Coral', 'Tessellation', 'Mosaic', 'Atoll', 'Prism', 'Lattice', 'Lagoon', 'Terraced', 'Symmetric'],
  5: ['Tidal', 'Drawbridge', 'Beacon', 'Harbour', 'Sanctuary', 'Signal', 'Causeway', 'Channel', 'Relay', 'Lockgate'],
  6: ['Canopy', 'Savanna', 'Radar', 'Trailblazer', 'Scout', 'Outback', 'Tracker', 'Wilderness', 'Survey', 'Compass'],
  7: ['Orbital', 'Vector', 'Chrono', 'Skyway', 'Dataway', 'Matrix', 'Quantum', 'Telemetry', 'Dynamo', 'Accumulator'],
  8: ['Assembly', 'Foundry', 'Conveyor', 'Modular', 'Turbine', 'Blueprint', 'Automation', 'Pipeline', 'Fabricator', 'Servo'],
  9: ['Diagnostic', 'Patchwork', 'Trace', 'Breaker', 'Firewall', 'Recovery', 'Forensic', 'Hotfix', 'Sandbox', 'Audit'],
  10: ['Cosmic', 'Celestial', 'Nebula', 'Apex', 'Starforge', 'Singularity', 'Sovereign', 'Odyssey', 'Nexus', 'Genesis'],
};

const MISSION_NOUNS: Record<number, string[]> = {
  1: ['Walkway', 'Corridor', 'Pathway', 'Crossing', 'Garden', 'Promenade', 'Trail', 'Passage', 'Lane', 'Route'],
  2: ['Crossing', 'Vault', 'Bridgehead', 'Expedition', 'Pass', 'Gorge', 'Checkpoint', 'Bypass', 'Trench', 'Run'],
  3: ['Sprint', 'Stairway', 'Hurdle', 'Circuit', 'Patrol', 'Cycle', 'Ascent', 'Cadence', 'Loopway', 'Gauntlet'],
  4: ['Grid', 'Ring', 'Spiral', 'Cluster', 'Bay', 'Array', 'Matrix', 'Terrace', 'Mosaic', 'Circuit'],
  5: ['Gate', 'Bridge', 'Junction', 'Switchyard', 'Crossing', 'Relay', 'Channel', 'Detour', 'Path', 'Lock'],
  6: ['Patrol', 'Sweep', 'Corridor', 'Safari', 'Labyrinth', 'Trail', 'Sector', 'Run', 'Navigator', 'Rover'],
  7: ['Dock', 'Spiral', 'Escalator', 'Tower', 'Conduit', 'Deck', 'Corridor', 'Track', 'Array', 'Labyrinth'],
  8: ['Routine', 'Module', 'Line', 'Bay', 'Cell', 'Pipeline', 'Unit', 'Protocol', 'Stage', 'Station'],
  9: ['Repair', 'Patch', 'Audit', 'Trace', 'Fix', 'Recovery', 'Overhaul', 'Rescue', 'Debug', 'Cleanup'],
  10: ['Capstone', 'Heist', 'Protocol', 'Gauntlet', 'Trial', 'Synthesis', 'Engine', 'Command', 'Challenge', 'Finale'],
};

function makeDistinctTitle(ctx: GenContext, suffixWord: string): string {
  const adjs = BIOME_ADJECTIVES[ctx.world.worldNumber] || BIOME_ADJECTIVES[1];
  const nouns = MISSION_NOUNS[ctx.world.worldNumber] || MISSION_NOUNS[1];
  const adj = adjs[(ctx.chapterNumber * 3 + ctx.slotInChapter + ctx.seedOffset) % adjs.length];
  const noun = nouns[(ctx.levelNumber * 7 + ctx.chapterNumber * 2) % nouns.length];
  return `${adj} ${suffixWord} ${noun}`;
}

// Helper to create exact movement blocks for straight segments
function moveSegmentNodes(dist: number, useMoveSteps: boolean): CommandNode[] {
  if (dist <= 0) return [];
  if (useMoveSteps && dist >= 2) {
    return [mkNode('move_steps', { count: dist })];
  }
  return Array.from({ length: dist }, () => mkNode('move_forward'));
}

// ============================================================================
// WORLD 1–10 PROCEDURAL ARCHETYPE GENERATORS
// ============================================================================

function genWorld1Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;
  const ch = ctx.chapterNumber;
  const tier = resolveCurriculumTierForSlot(ctx.levelNumber);
  const useSteps = ch >= 4 || archetype === 'compact_step_optimizer';
  const fillTile: MazeTileType = pick(rng, ['wall', 'water']);

  if (archetype === 'straight_corridor' && tier === 'core_foundation') {
    const len = randInt(rng, 3, Math.min(7, 3 + Math.floor(ch / 2)));
    const w = len + 3;
    const h = randInt(rng, 3, 5);
    const sy = Math.floor(h / 2);
    const tiles = createFilledGrid(w, h, fillTile);
    const end = carveWalk(tiles, 1, sy, 'E', len);
    tiles[end.y][end.x] = 'goal';
    const objects: MazeLevelObject[] = [];
    if (len >= 4) {
      const gx = randInt(rng, 2, len);
      objects.push({ id: `gem_1`, type: 'gem', x: gx, y: sy, color: 'cyan', required: true });
    }
    const main = moveSegmentNodes(len, useSteps);
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Direct'),
      objective:
        objects.length > 0
          ? `Guide your bot ${len} tiles forward, collect the crystal, and reach the beacon.`
          : `Move ${len} tiles straight ahead to reach the destination beacon.`,
      learningObjective: 'Sequence exact forward commands to cover a measured straight distance.',
      archetype,
      conceptsTaught: ['Sequencing', 'Forward movement'],
      conceptsAssessed: ['Execution order'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: sy, dir: 'E' }, goal: end, objects },
      allowedBlocks: useSteps ? ['move_forward', 'move_steps'] : ['move_forward'],
      requiredBlocksExecuted: [],
      maxBlocks: ast.totalBlocks + (ch <= 3 ? 2 : 1),
      maxSteps: len + 4,
      referenceSolutionAst: ast,
      hints: [`Count the ${len} path tiles between start and beacon.`],
    };
  }

  if (
    (archetype === 'l_bend_corner' || archetype === 's_curve_detour') &&
    !(archetype === 'l_bend_corner' && tier === 'mastery')
  ) {
    const seg1 = tier === 'core_foundation' ? randInt(rng, 2, 5) : randInt(rng, 3, 6);
    const seg2 = tier === 'core_foundation' ? randInt(rng, 2, 4) : randInt(rng, 3, 5);
    const seg3 =
      archetype === 's_curve_detour' || tier !== 'core_foundation'
        ? randInt(rng, 2, tier === 'mastery' ? 5 : 4)
        : 0;
    const w = seg1 + seg3 + 3;
    const h = seg2 + 3;
    const tiles = createFilledGrid(w, h, 'wall');
    let pos = carveWalk(tiles, 1, 1, 'E', seg1);
    const objects: MazeLevelObject[] = [];
    if (seg1 >= 2) {
      objects.push({ id: 'gem_a', type: 'gem', x: 1 + Math.max(1, Math.floor(seg1 / 2)), y: 1, color: 'cyan', required: true });
    }
    pos = carveWalk(tiles, pos.x, pos.y, 'S', seg2);
    if (seg3 > 0) {
      objects.push({ id: 'gem_b', type: 'gem', x: pos.x, y: pos.y, color: 'emerald', required: true });
      pos = carveWalk(tiles, pos.x, pos.y, 'E', seg3);
    }
    if (tier !== 'core_foundation' && seg3 >= 2) {
      objects.push({ id: 'gem_c', type: 'gem', x: pos.x - 1, y: pos.y, color: 'gold', required: true });
    }
    tiles[pos.y][pos.x] = 'goal';
    const draft: GridDraft = { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects };
    if (ch >= 4) addDecoyBranches(draft, rng, tier === 'core_foundation' ? 1 : 2, tier === 'core_foundation' ? 2 : 3);
    addBackdropVariety(draft, rng, 'water');

    const main: CommandNode[] = [
      ...moveSegmentNodes(seg1, useSteps),
      mkNode('turn_right'),
      ...moveSegmentNodes(seg2, useSteps),
      ...(seg3 > 0 ? [mkNode('turn_left'), ...moveSegmentNodes(seg3, useSteps)] : []),
    ];
    const ast = buildAstFromCommands(main);
    const totalMove = seg1 + seg2 + seg3 + (seg3 > 0 ? 2 : 1);
    return {
      title: makeDistinctTitle(ctx, seg3 > 0 ? 'Switchback' : 'Corner'),
      objective:
        seg3 > 0
          ? 'Navigate the S-curve, collect every glowing crystal, and dock at the beacon.'
          : 'Follow the L-shaped corridor, make a clean corner turn, and reach the beacon.',
      learningObjective:
        seg3 > 0
          ? 'Coordinate opposite left and right turns in sequence without losing orientation.'
          : 'Combine forward movement with an accurate 90-degree corner turn.',
      archetype,
      conceptsTaught: seg3 > 0 ? ['Sequencing', 'Opposite turns', 'Orientation'] : ['Sequencing', 'Relative turning'],
      conceptsAssessed: ['Orientation', 'Execution order'],
      draft,
      allowedBlocks: useSteps
        ? ['move_forward', 'move_steps', 'turn_left', 'turn_right']
        : ['move_forward', 'turn_left', 'turn_right'],
      requiredBlocksExecuted: tier !== 'core_foundation' && useSteps ? ['move_steps'] : [],
      maxBlocks: ast.totalBlocks + (ch <= 4 ? 2 : 1),
      maxSteps: totalMove + 5,
      referenceSolutionAst: ast,
      hints: ['Trace each corner from the robot’s own forward direction before picking Left or Right.'],
    };
  }

  // multi_turn_maze | ordered_gem_harvest | decoy_branch_route | compact_step_optimizer (and Expedition/Mastery upgrades)
  const seg1 = tier === 'mastery' ? randInt(rng, 3, 5) : randInt(rng, 2, 4);
  const seg2 = tier === 'mastery' ? randInt(rng, 2, 4) : randInt(rng, 2, 3);
  const seg3 = tier === 'mastery' ? randInt(rng, 3, 5) : randInt(rng, 2, 4);
  const seg4 = tier === 'mastery' ? randInt(rng, 2, 4) : randInt(rng, 2, 3);
  const seg5 = tier === 'mastery' ? randInt(rng, 2, 3) : 0;
  const w = seg1 + seg3 + seg5 + 4;
  const h = seg2 + seg4 + 4;
  const tiles = createFilledGrid(w, h, 'wall');
  let pos = { x: 1, y: 1 };
  pos = carveWalk(tiles, pos.x, pos.y, 'E', seg1);
  const corner1 = { ...pos };
  pos = carveWalk(tiles, pos.x, pos.y, 'S', seg2);
  const corner2 = { ...pos };
  pos = carveWalk(tiles, pos.x, pos.y, 'E', seg3);
  const corner3 = { ...pos };
  pos = carveWalk(tiles, pos.x, pos.y, 'S', seg4);
  const corner4 = { ...pos };
  if (seg5 > 0) {
    pos = carveWalk(tiles, pos.x, pos.y, 'E', seg5);
  }
  tiles[pos.y][pos.x] = 'goal';

  const objects: MazeLevelObject[] = [
    { id: 'gem_1', type: 'gem', x: corner1.x, y: corner1.y, color: 'cyan', required: true },
  ];
  if (archetype === 'ordered_gem_harvest' || ch >= 5) {
    objects.push({ id: 'gem_2', type: 'gem', x: corner2.x, y: corner2.y, color: 'gold', required: true });
  }
  if ((archetype === 'ordered_gem_harvest' && ch >= 6) || tier !== 'core_foundation') {
    objects.push({ id: 'gem_3', type: 'gem', x: corner3.x, y: corner3.y, color: 'emerald', required: true });
  }
  if (seg5 > 0) {
    objects.push({ id: 'gem_4', type: 'gem', x: corner4.x, y: corner4.y, color: 'crimson', required: true });
  }

  const draft: GridDraft = { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects };
  const decoys =
    tier === 'mastery'
      ? randInt(rng, 3, 5)
      : archetype === 'decoy_branch_route' || tier === 'expedition'
        ? randInt(rng, 2, 4)
        : randInt(rng, 1, 2);
  addDecoyBranches(draft, rng, decoys, tier === 'mastery' ? 3 : 2);
  addBackdropVariety(draft, rng, 'water');

  const mustCompress = archetype === 'compact_step_optimizer' || ch >= 6;
  const main: CommandNode[] = [
    ...moveSegmentNodes(seg1, mustCompress),
    mkNode('turn_right'),
    ...moveSegmentNodes(seg2, mustCompress),
    mkNode('turn_left'),
    ...moveSegmentNodes(seg3, mustCompress),
    mkNode('turn_right'),
    ...moveSegmentNodes(seg4, mustCompress),
    ...(seg5 > 0 ? [mkNode('turn_left'), ...moveSegmentNodes(seg5, mustCompress)] : []),
  ];
  const ast = buildAstFromCommands(main);
  const totalSteps = seg1 + seg2 + seg3 + seg4 + 3;

  return {
    title: makeDistinctTitle(
      ctx,
      archetype === 'decoy_branch_route'
        ? 'Labyrinth'
        : archetype === 'compact_step_optimizer'
          ? 'Compact'
          : 'Terrace'
    ),
    objective:
      archetype === 'compact_step_optimizer'
        ? `Reach the beacon and collect all crystals using at most ${ast.totalBlocks + 1} blocks.`
        : 'Ignore decoy dead ends, gather every required crystal, and finish at the beacon.',
    learningObjective:
      archetype === 'compact_step_optimizer'
        ? 'Compress multi-leg routes with Move Steps to satisfy tight instruction budgets.'
        : 'Plan a multi-turn route through branching corridors while collecting ordered objectives.',
    archetype,
    conceptsTaught:
      archetype === 'compact_step_optimizer'
        ? ['Command compression', 'Instruction budgets', 'Problem decomposition']
        : ['Spatial pathfinding', 'Dead-end avoidance', 'Ordered objectives'],
    conceptsAssessed: ['Sequencing', 'Orientation', 'Problem decomposition'],
    draft,
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    requiredBlocksExecuted: archetype === 'compact_step_optimizer' ? ['move_steps'] : [],
    maxBlocks: archetype === 'compact_step_optimizer' ? ast.totalBlocks + 1 : ast.totalBlocks + 3,
    maxSteps: totalSteps + 6,
    referenceSolutionAst: ast,
    hints: [
      mustCompress
        ? 'Use Move Steps on each straight leg instead of repeating single Move Forward blocks.'
        : 'Trace the main path to the beacon first, then check every crystal lies along your route.',
    ],
  };
}

function genWorld2Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;
  const ch = ctx.chapterNumber;

  if (archetype === 'hazard_jump_gauntlet' || archetype === 'ravine_leap_collector') {
    const jumps = randInt(rng, 2, 3);
    const legDown = randInt(rng, 2, 3);
    const w = jumps * 3 + 4;
    const h = legDown + 4;
    const tiles = createFilledGrid(w, h, 'wall');
    let cx = 1;
    const cy = 1;
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    const main: CommandNode[] = [];
    const hazardKind: MazeTileType = archetype === 'ravine_leap_collector' ? 'water' : 'hazard';

    for (let j = 0; j < jumps; j += 1) {
      tiles[cy][cx + 1] = hazardKind;
      tiles[cy][cx + 2] = 'path';
      main.push(mkNode('jump'));
      cx += 2;
      objects.push({ id: `gem_j${j}`, type: 'gem', x: cx, y: cy, color: 'cyan', required: true });
      if (j < jumps - 1) {
        tiles[cy][cx + 1] = 'path';
        main.push(mkNode('move_forward'));
        cx += 1;
      }
    }
    const end = carveWalk(tiles, cx, cy, 'S', legDown);
    tiles[end.y][end.x] = 'goal';
    main.push(mkNode('turn_right'), mkNode('move_steps', { count: legDown }));
    const ast = buildAstFromCommands(main);
    const draft: GridDraft = { width: w, height: h, tiles, start: { x: 1, y: cy, dir: 'E' }, goal: end, objects };
    addDecoyBranches(draft, rng, 1, 2);

    return {
      title: makeDistinctTitle(ctx, hazardKind === 'water' ? 'Ravine' : 'Hazard'),
      objective: `Leap safely across ${jumps} ${hazardKind === 'water' ? 'water chasms' : 'laser hazards'}, grab every crystal, and turn onto the exit ledge.`,
      learningObjective: 'Combine Jump actions with landing alignment and directional turns.',
      archetype,
      conceptsTaught: ['Hazard jumping', 'Action selection', 'Landing alignment'],
      conceptsAssessed: ['Hazard jumping', 'Orientation'],
      draft,
      allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right', 'jump'],
      requiredBlocksExecuted: ['jump'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: jumps * 2 + legDown + 8,
      referenceSolutionAst: ast,
      hints: ['Jump leaps 2 tiles forward—land directly on the crystal tile beyond each hazard.'],
    };
  }

  if (archetype === 'twin_color_vault' || archetype === 'multi_gate_expedition') {
    // 2 color-coded keys (gold & crimson) unlocking 2 distinct doors in sequence + optional hazard jump
    const s1 = randInt(rng, 2, 3);
    const s2 = randInt(rng, 2, 3);
    const s3 = randInt(rng, 2, 3);
    const hasJump = archetype === 'multi_gate_expedition' || ch >= 6;
    const w = s1 + s3 + (hasJump ? 5 : 4);
    const h = s2 + 5;
    const tiles = createFilledGrid(w, h, 'wall');

    let x = 1;
    let y = 1;
    // Leg 1 East to Gold Key
    const p1 = carveWalk(tiles, x, y, 'E', s1);
    const objects: MazeLevelObject[] = [
      { id: 'key_gold', type: 'key', x: p1.x, y: p1.y, color: 'gold', required: true },
    ];
    // Leg 2 South through Gold Door to Crimson Key
    const p2 = carveWalk(tiles, p1.x, p1.y, 'S', s2 + 1);
    objects.push({ id: 'door_gold', type: 'door', x: p1.x, y: p1.y + 1, color: 'gold' });
    objects.push({ id: 'key_crimson', type: 'key', x: p2.x, y: p2.y, color: 'crimson', required: true });

    const main: CommandNode[] = [
      mkNode('move_steps', { count: s1 }),
      mkNode('turn_right'),
      mkNode('move_steps', { count: s2 + 1 }),
      mkNode('turn_left'),
    ];

    // Leg 3 East: optional jump over hazard, then Crimson Door, then Goal
    let curX = p2.x;
    const curY = p2.y;
    if (hasJump) {
      tiles[curY][curX + 1] = 'hazard';
      tiles[curY][curX + 2] = 'path';
      main.push(mkNode('jump'));
      curX += 2;
    }
    const p3 = carveWalk(tiles, curX, curY, 'E', s3);
    objects.push({ id: 'door_crimson', type: 'door', x: curX + 1, y: curY, color: 'crimson' });
    objects.push({ id: 'gem_vault', type: 'gem', x: p3.x - 1, y: curY, color: 'emerald', required: true });
    tiles[p3.y][p3.x] = 'goal';
    main.push(mkNode('move_steps', { count: s3 }));

    const draft: GridDraft = { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: p3, objects };
    addDecoyBranches(draft, rng, randInt(rng, 1, 3), 2);
    const ast = buildAstFromCommands(main);

    return {
      title: makeDistinctTitle(ctx, hasJump ? 'Fortified' : 'Twin-Vault'),
      objective: hasJump
        ? 'Retrieve the gold key, pass the gold gate, claim the crimson key, jump the hazard, and unlock the crimson vault.'
        : 'Collect the gold and crimson keys in order to unlock both color-matched vault doors.',
      learningObjective: 'Sequence multi-color key and door dependencies along a multi-turn canyon route.',
      archetype,
      conceptsTaught: hasJump
        ? ['Multi-key matching', 'Combined terrain-state planning', 'Hazard jumping']
        : ['Multi-key matching', 'Dependency ordering'],
      conceptsAssessed: ['Key-door dependency', 'Multi-objective scheduling'],
      draft,
      allowedBlocks: hasJump
        ? ['move_forward', 'move_steps', 'turn_left', 'turn_right', 'jump']
        : ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
      requiredBlocksExecuted: hasJump ? ['jump'] : [],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: s1 + s2 + s3 + 12,
      referenceSolutionAst: ast,
      hints: ['Each colored door only opens after collecting its matching colored key.'],
    };
  }

  // key_door_detour | cardinal_orientation_turn
  const arm = randInt(rng, 2, 4);
  const stem = randInt(rng, 3, 5);
  const w = stem + 4;
  const h = arm + 4;
  const tiles = createFilledGrid(w, h, 'wall');
  const startY = arm + 1;
  // Detour up to pick up key, return, then proceed east through locked door to goal
  carveWalk(tiles, 1, startY, 'N', arm);
  const end = carveWalk(tiles, 1, startY, 'E', stem);
  tiles[end.y][end.x] = 'goal';

  const objects: MazeLevelObject[] = [
    { id: 'key_gold', type: 'key', x: 1, y: 1, color: 'gold', required: true },
    { id: 'door_gold', type: 'door', x: 3, y: startY, color: 'gold' },
    { id: 'gem_1', type: 'gem', x: Math.min(end.x - 1, 4), y: startY, color: 'cyan', required: true },
  ];
  const draft: GridDraft = { width: w, height: h, tiles, start: { x: 1, y: startY, dir: 'E' }, goal: end, objects };
  addDecoyBranches(draft, rng, 1, 2);

  const main: CommandNode[] = [
    mkNode('turn_left'),
    mkNode('move_steps', { count: arm }),
    mkNode('turn_right'),
    mkNode('turn_right'),
    mkNode('move_steps', { count: arm }),
    mkNode('turn_left'),
    mkNode('move_steps', { count: stem }),
  ];
  const ast = buildAstFromCommands(main);

  return {
    title: makeDistinctTitle(ctx, 'Keystone'),
    objective: 'Detour north to claim the golden key, return to the junction, unlock the gate, and reach the beacon.',
    learningObjective: 'Plan a turnaround detour to satisfy a key-before-door prerequisite.',
    archetype,
    conceptsTaught: ['Key-door dependency', 'Cardinal directions', 'Heading alignment'],
    conceptsAssessed: ['State prerequisites', 'Orientation'],
    draft,
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    requiredBlocksExecuted: [],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: arm * 2 + stem + 10,
    referenceSolutionAst: ast,
    hints: ['Turn left toward the key alcove, make a 180-degree U-turn, return, then head through the gate.'],
  };
}

function genWorld3Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'counted_corridor_loop' || archetype === 'until_goal_runner') {
    const dist = randInt(rng, 5, 10);
    const w = dist + 3;
    const h = randInt(rng, 3, 5);
    const sy = Math.floor(h / 2);
    const tiles = createFilledGrid(w, h, pick(rng, ['water', 'wall']));
    const end = carveWalk(tiles, 1, sy, 'E', dist);
    tiles[end.y][end.x] = 'goal';
    const objects: MazeLevelObject[] = [];
    for (let x = 2; x < end.x; x += 2) {
      objects.push({ id: `gem_${x}`, type: 'gem', x, y: sy, color: 'cyan', required: true });
    }
    const isUntil = archetype === 'until_goal_runner';
    const main: CommandNode[] = isUntil
      ? [mkNode('repeat_until_goal', { body: [mkNode('move_forward')] })]
      : [mkNode('repeat_times', { count: dist, body: [mkNode('move_forward')] })];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, isUntil ? 'Until-Goal' : 'Counted'),
      objective: isUntil
        ? 'Use Repeat Until Goal so your rover traverses the entire bridge automatically.'
        : `Use a Repeat block (${dist} times) to sweep the crystal corridor in just 2 blocks.`,
      learningObjective: isUntil
        ? 'Use goal-terminated loops instead of hardcoded step counts.'
        : 'Replace repetitive forward commands with a counted Repeat loop.',
      archetype,
      conceptsTaught: isUntil ? ['Repeat-until loops', 'Termination conditions'] : ['Counted loops', 'Iteration'],
      conceptsAssessed: ['Loops', 'Instruction budgets'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: sy, dir: 'E' }, goal: end, objects },
      allowedBlocks: isUntil
        ? ['move_forward', 'repeat_until_goal']
        : ['move_forward', 'repeat_times'],
      requiredBlocksExecuted: [isUntil ? 'repeat_until_goal' : 'repeat_times'],
      maxBlocks: 3,
      maxSteps: dist + 5,
      referenceSolutionAst: ast,
      hints: [isUntil ? 'Place Move Forward inside Repeat Until Goal.' : `Set Repeat to ${dist} with Move Forward inside.`],
    };
  }

  if (archetype === 'hurdle_jump_loop') {
    const cycles = randInt(rng, 3, 5);
    const w = cycles * 3 + 3;
    const h = 5;
    const sy = 2;
    const tiles = createFilledGrid(w, h, 'wall');
    let cx = 1;
    tiles[sy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    for (let c = 0; c < cycles; c += 1) {
      tiles[sy][cx + 1] = c % 2 === 0 ? 'hazard' : 'water';
      tiles[sy][cx + 2] = 'path';
      tiles[sy][cx + 3] = 'path';
      objects.push({ id: `gem_h${c}`, type: 'gem', x: cx + 2, y: sy, color: 'gold', required: true });
      cx += 3;
    }
    tiles[sy][cx] = 'goal';
    const main: CommandNode[] = [
      mkNode('repeat_times', { count: cycles, body: [mkNode('jump'), mkNode('move_forward')] }),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Hurdle-Loop'),
      objective: `Repeat a Jump + Move Forward cycle ${cycles} times to vault every hazard and claim the crystals.`,
      learningObjective: 'Encode repeating obstacle-vaulting cycles inside a counted loop.',
      archetype,
      conceptsTaught: ['Periodic obstacle loops', 'Loop bodies', 'Hazard jumping'],
      conceptsAssessed: ['Counted loops', 'Action selection'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: sy, dir: 'E' }, goal: { x: cx, y: sy }, objects },
      allowedBlocks: ['move_forward', 'jump', 'repeat_times'],
      requiredBlocksExecuted: ['repeat_times', 'jump'],
      maxBlocks: 4,
      maxSteps: cycles * 3 + 4,
      referenceSolutionAst: ast,
      hints: [`One cycle is Jump then Move Forward; repeat it ${cycles} times.`],
    };
  }

  if (archetype === 'repeated_staircase_loop') {
    const stairs = randInt(rng, 3, 5);
    const w = stairs + 3;
    const h = stairs + 3;
    const tiles = createFilledGrid(w, h, 'water');
    let cx = 1;
    let cy = h - 2;
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    for (let s = 0; s < stairs; s += 1) {
      cx += 1;
      tiles[cy][cx] = 'path';
      cy -= 1;
      tiles[cy][cx] = 'path';
      objects.push({ id: `gem_st${s}`, type: 'gem', x: cx, y: cy, color: 'cyan', required: true });
    }
    tiles[cy][cx] = 'goal';
    const main: CommandNode[] = [
      mkNode('repeat_times', {
        count: stairs,
        body: [mkNode('move_forward'), mkNode('turn_left'), mkNode('move_forward'), mkNode('turn_right')],
      }),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Staircase'),
      objective: `Climb ${stairs} repeating citadel steps using a single Repeat loop.`,
      learningObjective: 'Identify a 4-instruction staircase unit and loop it cleanly.',
      archetype,
      conceptsTaught: ['Loop bodies', 'Pattern abstraction', 'Counted loops'],
      conceptsAssessed: ['Counted loops', 'Orientation'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: h - 2, dir: 'E' }, goal: { x: cx, y: cy }, objects },
      allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
      requiredBlocksExecuted: ['repeat_times'],
      maxBlocks: 6,
      maxSteps: stairs * 4 + 4,
      referenceSolutionAst: ast,
      hints: ['Each stair step is: Move Forward, Turn Left, Move Forward, Turn Right.'],
    };
  }

  // perimeter_loop_patrol | loop_block_optimizer
  const side = randInt(rng, 3, 5);
  const w = side + 3;
  const h = side + 3;
  const tiles = createFilledGrid(w, h, 'wall');
  // 3 full sides of a square + optional extra 1-step tail
  let pos = carveWalk(tiles, 1, 1, 'E', side);
  const objects: MazeLevelObject[] = [{ id: 'gem_c1', type: 'gem', x: pos.x, y: pos.y, color: 'cyan', required: true }];
  pos = carveWalk(tiles, pos.x, pos.y, 'S', side);
  objects.push({ id: 'gem_c2', type: 'gem', x: pos.x, y: pos.y, color: 'gold', required: true });
  pos = carveWalk(tiles, pos.x, pos.y, 'W', side);
  objects.push({ id: 'gem_c3', type: 'gem', x: pos.x, y: pos.y, color: 'emerald', required: true });
  const tail = archetype === 'loop_block_optimizer' ? randInt(rng, 1, 2) : 0;
  if (tail > 0) {
    pos = carveWalk(tiles, pos.x, pos.y, 'N', tail);
  }
  tiles[pos.y][pos.x] = 'goal';

  const main: CommandNode[] = [
    mkNode('repeat_times', {
      count: 3,
      body: [mkNode('move_steps', { count: side }), mkNode('turn_right')],
    }),
    ...(tail > 0 ? moveSegmentNodes(tail, tail >= 2) : []),
  ];
  const ast = buildAstFromCommands(main);
  return {
    title: makeDistinctTitle(ctx, tail > 0 ? 'Bound-Loop' : 'Perimeter'),
    objective:
      tail > 0
        ? `Sweep three equal sides (${side} tiles each) with a loop, then add the final ${tail}-step finishing move.`
        : `Patrol three equal ${side}-tile sides around the courtyard using a single Repeat loop.`,
    learningObjective:
      tail > 0
        ? 'Separate repeating loop cycles from non-repeating post-loop finishing steps.'
        : 'Model symmetric perimeter turns inside a compact loop body.',
    archetype,
    conceptsTaught: tail > 0 ? ['Loop bounds', 'Pre/post-loop framing', 'Loop optimisation'] : ['Symmetric loop decomposition', 'Counted loops'],
    conceptsAssessed: ['Loops', 'Instruction budgets'],
    draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects },
    allowedBlocks: ['move_forward', 'move_steps', 'turn_right', 'turn_left', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: ast.totalBlocks + 1,
    maxSteps: side * 3 + 3 + tail + 5,
    referenceSolutionAst: ast,
    hints: [`Repeat (Move ${side} steps + Turn Right) 3 times${tail > 0 ? `, then move ${tail} more.` : '.'}`],
  };
}

function genWorld4Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'nested_square_circuit' || archetype === 'asymmetric_pattern_hybrid') {
    const side = randInt(rng, 3, 5);
    const extraTail = archetype === 'asymmetric_pattern_hybrid' ? randInt(rng, 2, 3) : 0;
    const w = side + 4;
    const h = side + 4;
    const tiles = createFilledGrid(w, h, 'water');
    let pos = carveWalk(tiles, 1, 1, 'E', side);
    const objects: MazeLevelObject[] = [{ id: 'gem_1', type: 'gem', x: pos.x, y: pos.y, color: 'cyan', required: true }];
    pos = carveWalk(tiles, pos.x, pos.y, 'S', side);
    objects.push({ id: 'gem_2', type: 'gem', x: pos.x, y: pos.y, color: 'gold', required: true });
    pos = carveWalk(tiles, pos.x, pos.y, 'W', side);
    objects.push({ id: 'gem_3', type: 'gem', x: pos.x, y: pos.y, color: 'emerald', required: true });
    if (extraTail > 0) {
      pos = carveWalk(tiles, pos.x, pos.y, 'N', Math.min(side - 1, extraTail));
    }
    tiles[pos.y][pos.x] = 'goal';

    const main: CommandNode[] = [
      mkNode('repeat_times', {
        count: 3,
        body: [
          mkNode('repeat_times', { count: side, body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
        ],
      }),
      ...(extraTail > 0
        ? [mkNode('repeat_times', { count: Math.min(side - 1, extraTail), body: [mkNode('move_forward')] })]
        : []),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, extraTail > 0 ? 'Hybrid-Ring' : 'Nested-Ring'),
      objective: `Use nested Repeat loops (without Move Steps) to trace the ${side}×${side} archipelago ring and collect all crystals.`,
      learningObjective: 'Nest an inner forward-step loop inside an outer side-turn loop.',
      archetype,
      conceptsTaught: extraTail > 0 ? ['Nested loops', 'Irregular pattern extraction'] : ['Nested loops', '2D repetition'],
      conceptsAssessed: ['Nested loops', 'Algorithmic compression'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects },
      allowedBlocks: ['move_forward', 'turn_right', 'turn_left', 'repeat_times'],
      requiredBlocksExecuted: ['repeat_times'],
      maxBlocks: ast.totalBlocks + 1,
      maxSteps: side * 3 + 3 + extraTail + 6,
      referenceSolutionAst: ast,
      hints: [`Outer loop repeats 3 sides; inner loop repeats Move Forward ${side} times.`],
    };
  }

  if (archetype === 'multi_bay_collector') {
    const bays = randInt(rng, 2, 4);
    const bayDepth = randInt(rng, 2, 3);
    const w = bays * 2 + 4;
    const h = bayDepth + 4;
    const tiles = createFilledGrid(w, h, 'wall');
    const spineY = 1;
    const objects: MazeLevelObject[] = [];
    tiles[spineY][1] = 'path';
    let cx = 1;
    for (let b = 0; b < bays; b += 1) {
      // Advance 2 along spine, dip south into bay, grab gem, return north, face east
      carveWalk(tiles, cx, spineY, 'E', 2);
      cx += 2;
      const tip = carveWalk(tiles, cx, spineY, 'S', bayDepth);
      objects.push({ id: `gem_b${b}`, type: 'gem', x: tip.x, y: tip.y, color: 'cyan', required: true });
    }
    tiles[spineY][cx + 1] = 'goal';

    const main: CommandNode[] = [
      mkNode('repeat_times', {
        count: bays,
        body: [
          mkNode('move_steps', { count: 2 }),
          mkNode('turn_right'),
          mkNode('repeat_times', { count: bayDepth, body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
          mkNode('turn_right'),
          mkNode('repeat_times', { count: bayDepth, body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
        ],
      }),
      mkNode('move_forward'),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Multi-Bay'),
      objective: `Sweep ${bays} identical side bays (depth ${bayDepth}) using a nested loop, then step onto the beacon.`,
      learningObjective: 'Use nested loops to enter, harvest, and exit repeating side alcoves while preserving heading.',
      archetype,
      conceptsTaught: ['Nested loops', 'Sub-pattern return symmetry'],
      conceptsAssessed: ['Nested loops', 'Pattern decomposition'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: spineY, dir: 'E' }, goal: { x: cx + 1, y: spineY }, objects },
      allowedBlocks: ['move_forward', 'move_steps', 'turn_right', 'turn_left', 'repeat_times'],
      requiredBlocksExecuted: ['repeat_times'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: bays * (bayDepth * 2 + 6) + 8,
      referenceSolutionAst: ast,
      hints: ['Each bay cycle moves east 2, turns south, loops down, U-turns, loops back up, and turns east again.'],
    };
  }

  if (archetype === 'terraced_jump_pattern') {
    const terraces = randInt(rng, 2, 3);
    const jumpsPerTerrace = randInt(rng, 2, 3);
    const w = jumpsPerTerrace * 2 + 4;
    const h = terraces * 2 + 4;
    const tiles = createFilledGrid(w, h, 'water');
    let cx = 1;
    let cy = 1;
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    // Repeat `terraces` times: jump east `jumpsPerTerrace` times across hazards, then step south 2 and turn
    // Actually keep clean alternating direction or step-down staircase:
    // Let's do stair-cluster with jump: each cluster jumps east twice, turns right, moves south 2, turns left
    const w2 = terraces * (jumpsPerTerrace * 2) + 3;
    const h2 = terraces * 2 + 3;
    const t2 = createFilledGrid(w2, h2, 'water');
    cx = 1;
    cy = 1;
    t2[cy][cx] = 'path';
    for (let t = 0; t < terraces; t += 1) {
      for (let j = 0; j < jumpsPerTerrace; j += 1) {
        t2[cy][cx + 1] = 'hazard';
        t2[cy][cx + 2] = 'path';
        cx += 2;
      }
      objects.push({ id: `gem_t${t}`, type: 'gem', x: cx, y: cy, color: 'gold', required: true });
      t2[cy + 1][cx] = 'path';
      t2[cy + 2][cx] = 'path';
      cy += 2;
    }
    t2[cy][cx] = 'goal';

    const main: CommandNode[] = [
      mkNode('repeat_times', {
        count: terraces,
        body: [
          mkNode('repeat_times', { count: jumpsPerTerrace, body: [mkNode('jump')] }),
          mkNode('turn_right'),
          mkNode('move_steps', { count: 2 }),
          mkNode('turn_left'),
        ],
      }),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Terrace-Jump'),
      objective: `Cross ${terraces} terraced hazard bridges with ${jumpsPerTerrace} consecutive jumps each using nested loops.`,
      learningObjective: 'Combine nested repetition with consecutive Jump instructions.',
      archetype,
      conceptsTaught: ['Nested hazard patterns', 'Nested loops', 'Hierarchical decomposition'],
      conceptsAssessed: ['Nested loops', 'Hazard jumping'],
      draft: { width: w2, height: h2, tiles: t2, start: { x: 1, y: 1, dir: 'E' }, goal: { x: cx, y: cy }, objects },
      allowedBlocks: ['move_forward', 'move_steps', 'jump', 'turn_left', 'turn_right', 'repeat_times'],
      requiredBlocksExecuted: ['repeat_times', 'jump'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: terraces * (jumpsPerTerrace + 5) + 6,
      referenceSolutionAst: ast,
      hints: [`Nest a ${jumpsPerTerrace}-count Jump loop inside a ${terraces}-count terrace loop.`],
    };
  }

  // zigzag_relay_pattern | nested_stair_cluster
  const cycles = randInt(rng, 2, 3);
  const runLen = randInt(rng, 2, 3);
  const w = cycles * runLen * 2 + 3;
  const h = runLen + 4;
  const tiles = createFilledGrid(w, h, 'wall');
  let cx = 1;
  let cy = 1;
  const objects: MazeLevelObject[] = [];
  tiles[cy][cx] = 'path';
  for (let c = 0; c < cycles; c += 1) {
    const p1 = carveWalk(tiles, cx, cy, 'E', runLen);
    objects.push({ id: `gem_za${c}`, type: 'gem', x: p1.x, y: p1.y, color: 'cyan', required: true });
    const p2 = carveWalk(tiles, p1.x, p1.y, 'S', runLen);
    const p3 = carveWalk(tiles, p2.x, p2.y, 'E', runLen);
    objects.push({ id: `gem_zb${c}`, type: 'gem', x: p3.x, y: p3.y, color: 'emerald', required: true });
    const p4 = carveWalk(tiles, p3.x, p3.y, 'N', runLen);
    cx = p4.x;
    cy = p4.y;
  }
  tiles[cy][cx] = 'goal';

  const main: CommandNode[] = [
    mkNode('repeat_times', {
      count: cycles,
      body: [
        mkNode('repeat_times', { count: runLen, body: [mkNode('move_forward')] }),
        mkNode('turn_right'),
        mkNode('repeat_times', { count: runLen, body: [mkNode('move_forward')] }),
        mkNode('turn_left'),
        mkNode('repeat_times', { count: runLen, body: [mkNode('move_forward')] }),
        mkNode('turn_left'),
        mkNode('repeat_times', { count: runLen, body: [mkNode('move_forward')] }),
        mkNode('turn_right'),
      ],
    }),
  ];
  const ast = buildAstFromCommands(main);
  return {
    title: makeDistinctTitle(ctx, 'Wave-Pattern'),
    objective: `Trace ${cycles} repeating square-wave arches (leg length ${runLen}) using nested loops.`,
    learningObjective: 'Decompose alternating directional waves into outer and inner Repeat loops.',
    archetype,
    conceptsTaught: ['Alternating symmetry', 'Nested loops', 'Pattern decomposition'],
    conceptsAssessed: ['Nested loops', 'Orientation'],
    draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: { x: cx, y: cy }, objects },
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: cycles * (runLen * 4 + 4) + 8,
    referenceSolutionAst: ast,
    hints: [`One full wave arch uses four ${runLen}-step legs with Right, Left, Left, Right turns.`],
  };
}

function genWorld5Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'switch_bridge_crossing' || archetype === 'multi_switch_lagoon') {
    const pre = randInt(rng, 2, 4);
    const bridgeLen = randInt(rng, 2, 3);
    const post = randInt(rng, 2, 3);
    const down = randInt(rng, 2, 3);
    const hasKey = archetype === 'multi_switch_lagoon';
    const w = pre + bridgeLen + post + 4;
    const h = down + 4;
    const tiles = createFilledGrid(w, h, 'water');
    let pos = carveWalk(tiles, 1, 1, 'E', pre);
    const objects: MazeLevelObject[] = [
      { id: 'sw_1', type: 'switch', x: pos.x, y: pos.y, color: 'cyan', targetId: 'all' },
    ];
    for (let b = 1; b <= bridgeLen; b += 1) {
      tiles[1][pos.x + b] = 'bridge';
    }
    pos = { x: pos.x + bridgeLen, y: 1 };
    const afterBridge = carveWalk(tiles, pos.x + 1, 1, 'E', post - 1);
    if (hasKey) {
      objects.push({ id: 'key_gold', type: 'key', x: afterBridge.x, y: 1, color: 'gold', required: true });
    } else {
      objects.push({ id: 'gem_1', type: 'gem', x: afterBridge.x, y: 1, color: 'cyan', required: true });
    }
    const end = carveWalk(tiles, afterBridge.x, 1, 'S', down);
    if (hasKey) {
      objects.push({ id: 'door_gold', type: 'door', x: afterBridge.x, y: 2, color: 'gold' });
      objects.push({ id: 'gem_2', type: 'gem', x: end.x, y: end.y - 1, color: 'emerald', required: true });
    }
    tiles[end.y][end.x] = 'goal';

    const main: CommandNode[] = [
      mkNode('move_steps', { count: pre }),
      mkNode('activate_switch'),
      mkNode('move_steps', { count: bridgeLen + post }),
      mkNode('turn_right'),
      mkNode('move_steps', { count: down }),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, hasKey ? 'Lagoon-Lock' : 'Drawbridge'),
      objective: hasKey
        ? 'Activate the switch to raise the drawbridge, grab the key across the water, and unlock the southern gate.'
        : 'Step onto the switch, activate the sunken drawbridge, cross the lagoon, and reach the beacon.',
      learningObjective: 'Enforce environmental state preconditions by activating switches before traversing bridges.',
      archetype,
      conceptsTaught: hasKey
        ? ['Chained state dependencies', 'Switch-bridge preconditions', 'Key-door dependency']
        : ['State triggers', 'Switch-bridge preconditions'],
      conceptsAssessed: ['State triggers', 'Sequencing'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: end, objects },
      allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right', 'activate_switch', 'repeat_times'],
      requiredBlocksExecuted: ['activate_switch'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: pre + bridgeLen + post + down + 8,
      referenceSolutionAst: ast,
      hints: ['Run Activate Switch while standing directly on the glowing switch pad.'],
    };
  }

  // conditional_corner_turn | left_right_junction_sense | blocked_detour_sensor | logic_gate_circuit
  // Build a guaranteed single-corridor winding maze solvable by sensor loop!
  const bends = randInt(rng, 3, 5);
  const segLens: number[] = Array.from({ length: bends + 1 }, () => randInt(rng, 2, 3));
  const turnSeq: Array<'L' | 'R'> =
    archetype === 'conditional_corner_turn' || archetype === 'blocked_detour_sensor'
      ? Array.from({ length: bends }, () => 'R')
      : Array.from({ length: bends }, (_, i) => (i % 2 === 0 ? 'R' : 'L'));

  const w = 13;
  const h = 13;
  const tiles = createFilledGrid(w, h, 'wall');
  // Place start safely so winding path never self-intersects
  let cx = 2;
  let cy = 2;
  let dir: CardinalDirection = 'E';
  const visited = new Set<string>([`${cx},${cy}`]);
  tiles[cy][cx] = 'path';
  const objects: MazeLevelObject[] = [];

  for (let leg = 0; leg < segLens.length; leg += 1) {
    const len = segLens[leg];
    let moved = 0;
    for (let s = 0; s < len; s += 1) {
      const nx = cx + DIR_VEC[dir].dx;
      const ny = cy + DIR_VEC[dir].dy;
      if (nx <= 1 || ny <= 1 || nx >= w - 2 || ny >= h - 2) break;
      // Avoid touching any earlier non-parent path cell so corridor stays crisp 1-wide
      let touchesOther = false;
      for (const d of CW_ORDER) {
        const ax = nx + DIR_VEC[d].dx;
        const ay = ny + DIR_VEC[d].dy;
        if (ax === cx && ay === cy) continue;
        if (visited.has(`${ax},${ay}`)) touchesOther = true;
      }
      if (touchesOther) break;
      cx = nx;
      cy = ny;
      tiles[cy][cx] = 'path';
      visited.add(`${cx},${cy}`);
      moved += 1;
    }
    if (moved > 0 && leg < segLens.length - 1 && leg % 2 === 0) {
      objects.push({ id: `gem_s${leg}`, type: 'gem', x: cx, y: cy, color: 'cyan', required: true });
    }
    if (leg < turnSeq.length) {
      dir = turnSeq[leg] === 'R' ? turnRightDir(dir) : turnLeftDir(dir);
    }
  }
  tiles[cy][cx] = 'goal';

  const usesBothSides = archetype === 'left_right_junction_sense' || archetype === 'logic_gate_circuit';
  const main: CommandNode[] = usesBothSides
    ? [
        mkNode('repeat_until_goal', {
          body: [
            mkNode('if_path_ahead', { body: [mkNode('move_forward')] }),
            mkNode('if_path_blocked', {
              body: [
                mkNode('if_path_right', { body: [mkNode('turn_right')] }),
                mkNode('if_path_left', { body: [mkNode('turn_left')] }),
              ],
            }),
          ],
        }),
      ]
    : [
        mkNode('repeat_until_goal', {
          body: [
            mkNode('if_path_blocked', { body: [mkNode('turn_right')] }),
            mkNode('move_forward'),
          ],
        }),
      ];

  const ast = buildAstFromCommands(main);
  const reqBlocks: CodingLabBlockType[] = usesBothSides
    ? ['if_path_blocked', 'if_path_right', 'if_path_left', 'repeat_until_goal']
    : ['if_path_blocked', 'repeat_until_goal'];

  return {
    title: makeDistinctTitle(ctx, usesBothSides ? 'Junction-Sense' : 'Path-Sensor'),
    objective: usesBothSides
      ? 'Write a sensor loop using If Path Blocked, If Path Left, and If Path Right to steer through every bend.'
      : 'Use If Path Blocked inside Repeat Until Goal to pivot automatically at every blocked corner.',
    learningObjective: usesBothSides
      ? 'Evaluate multiple directional path sensors to handle both left and right turns.'
      : 'Use conditional obstacle checks inside a loop to navigate variable-length corridors.',
    archetype,
    conceptsTaught: usesBothSides
      ? ['Multi-condition checks', 'Boolean reasoning', 'Path sensing']
      : ['Conditionals', 'Negated predicates', 'Obstacle sensing'],
    conceptsAssessed: ['Conditionals', 'Repeat-until loops'],
    draft: { width: w, height: h, tiles, start: { x: 2, y: 2, dir: 'E' }, goal: { x: cx, y: cy }, objects },
    allowedBlocks: usesBothSides
      ? ['move_forward', 'turn_left', 'turn_right', 'if_path_ahead', 'if_path_blocked', 'if_path_left', 'if_path_right', 'repeat_until_goal']
      : ['move_forward', 'turn_right', 'if_path_blocked', 'if_path_ahead', 'repeat_until_goal'],
    requiredBlocksExecuted: reqBlocks,
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: 65,
    referenceSolutionAst: ast,
    hints: [
      usesBothSides
        ? 'Inside Repeat Until Goal: move when path is ahead; when blocked, check If Path Right and If Path Left.'
        : 'Inside Repeat Until Goal: If Path Blocked → Turn Right, then Move Forward.',
    ],
  };
}

function genWorld6Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;
  const tier = resolveCurriculumTierForSlot(ctx.levelNumber);
  const isRightOnly =
    archetype === 'ifelse_wall_follower' || archetype === 'autonomous_u_bend_patrol';
  const hasExplicitCollect =
    archetype === 'object_sensor_harvester' || archetype === 'dual_sensor_safari' || tier === 'mastery';
  const useBlockedBranch = archetype === 'adaptive_obstacle_loop';

  // Carve a guaranteed crisp 1-tile-wide corridor scaled cleanly across Core / Expedition / Mastery
  const w = tier === 'core_foundation' ? randInt(rng, 10, 12) : tier === 'expedition' ? randInt(rng, 11, 14) : randInt(rng, 12, 15);
  const h = tier === 'core_foundation' ? randInt(rng, 10, 12) : tier === 'expedition' ? randInt(rng, 11, 14) : randInt(rng, 12, 15);
  const borderTile: MazeTileType = rng() > 0.5 ? 'wall' : 'water';
  const tiles = createFilledGrid(w, h, borderTile);
  const startX = randInt(rng, 1, 3);
  const startY = randInt(rng, 1, 3);
  let cx = startX;
  let cy = startY;
  let dir: CardinalDirection = 'E';
  const visited = new Set<string>([`${cx},${cy}`]);
  tiles[cy][cx] = 'path';
  const objects: MazeLevelObject[] = [];
  const maxCollectibles = tier === 'core_foundation' ? 3 : tier === 'expedition' ? 4 : 5;

  const legs = isRightOnly ? (tier === 'mastery' ? 5 : 4) : tier === 'core_foundation' ? randInt(rng, 5, 6) : tier === 'expedition' ? randInt(rng, 6, 7) : randInt(rng, 7, 8);
  for (let leg = 0; leg < legs; leg += 1) {
    const len = isRightOnly ? Math.max(2, randInt(rng, 4, 6) - Math.floor(leg / 2)) : randInt(rng, 2, 4);
    for (let s = 0; s < len; s += 1) {
      const nx = cx + DIR_VEC[dir].dx;
      const ny = cy + DIR_VEC[dir].dy;
      if (nx <= 0 || ny <= 0 || nx >= w - 1 || ny >= h - 1) break;
      let touchesOther = false;
      for (const d of CW_ORDER) {
        const ax = nx + DIR_VEC[d].dx;
        const ay = ny + DIR_VEC[d].dy;
        if (ax === cx && ay === cy) continue;
        if (visited.has(`${ax},${ay}`)) touchesOther = true;
      }
      if (touchesOther) break;
      cx = nx;
      cy = ny;
      tiles[cy][cx] = 'path';
      visited.add(`${cx},${cy}`);
      if (s === 1 && objects.length < maxCollectibles) {
        objects.push({
          id: `gem_saf_${leg}_${s}`,
          type: leg % 2 === 0 ? 'gem' : 'battery',
          x: cx,
          y: cy,
          color: leg % 2 === 0 ? 'cyan' : 'emerald',
          required: true,
        });
      }
    }
    if (leg < legs - 1) {
      const turnRight = isRightOnly ? true : leg % 2 === 0;
      dir = turnRight ? turnRightDir(dir) : turnLeftDir(dir);
    }
  }
  tiles[cy][cx] = 'goal';

  const body: CommandNode[] = [];
  if (hasExplicitCollect) {
    body.push(mkNode('if_object_here', { body: [mkNode('collect_item')] }));
  }

  if (isRightOnly) {
    body.push(
      mkNode('if_else_path_ahead', {
        body: [mkNode('move_forward')],
        elseBody: [mkNode('turn_right')],
      })
    );
  } else if (useBlockedBranch) {
    body.push(
      mkNode('if_else_path_blocked', {
        body: [
          mkNode('if_path_right', { body: [mkNode('turn_right')] }),
          mkNode('if_path_left', { body: [mkNode('turn_left')] }),
        ],
        elseBody: [mkNode('move_forward')],
      })
    );
  } else {
    body.push(
      mkNode('if_else_path_ahead', {
        body: [mkNode('move_forward')],
        elseBody: [
          mkNode('if_path_right', { body: [mkNode('turn_right')] }),
          mkNode('if_path_left', { body: [mkNode('turn_left')] }),
        ],
      })
    );
  }

  const main: CommandNode[] = [mkNode('repeat_until_goal', { body })];
  const ast = buildAstFromCommands(main);

  const allowedBlocks: CodingLabBlockType[] = [
    'move_forward',
    'turn_left',
    'turn_right',
    'repeat_until_goal',
    useBlockedBranch ? 'if_else_path_blocked' : 'if_else_path_ahead',
    ...(isRightOnly ? [] : (['if_path_left', 'if_path_right'] as CodingLabBlockType[])),
    ...(hasExplicitCollect ? (['if_object_here', 'collect_item'] as CodingLabBlockType[]) : []),
  ];
  const reqExec: CodingLabBlockType[] = [
    'repeat_until_goal',
    useBlockedBranch ? 'if_else_path_blocked' : 'if_else_path_ahead',
    ...(hasExplicitCollect ? (['if_object_here', 'collect_item'] as CodingLabBlockType[]) : []),
  ];

  return {
    title: makeDistinctTitle(
      ctx,
      hasExplicitCollect ? 'Harvester' : useBlockedBranch ? 'Adaptive' : 'Autonomous'
    ),
    objective: hasExplicitCollect
      ? 'Build an autonomous safari rover that detects items with If Object Here, collects them, and steers with If/Else.'
      : 'Steer autonomously through the twisting safari corridor using If/Else branching inside Repeat Until Goal.',
    learningObjective: hasExplicitCollect
      ? 'Coordinate reactive object harvesting with autonomous If/Else obstacle avoidance.'
      : 'Use nested decision trees and If/Else branching for autonomous maze traversal.',
    archetype,
    conceptsTaught: hasExplicitCollect
      ? ['If/else branching', 'Object sensing', 'Multi-sensor coordination']
      : ['If/else branching', 'Decision trees', 'Autonomous navigation'],
    conceptsAssessed: ['If/else branching', 'Autonomous navigation'],
    draft: { width: w, height: h, tiles, start: { x: startX, y: startY, dir: 'E' }, goal: { x: cx, y: cy }, objects },
    allowedBlocks,
    requiredBlocksExecuted: reqExec,
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: 90,
    referenceSolutionAst: ast,
    hints: [
      hasExplicitCollect
        ? 'Check If Object Here → Collect Item at the top of Repeat Until Goal, then steer with If/Else.'
        : 'Move forward in the open branch and check side paths inside the blocked branch.',
    ],
  };
}

function genWorld7Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'counter_bridge_sprint') {
    const startVal = randInt(rng, 4, 8);
    const leg2 = randInt(rng, 2, 5);
    const w = startVal + 4;
    const h = leg2 + 4;
    const tiles = createFilledGrid(w, h, 'water');
    const p1 = carveWalk(tiles, 1, 1, 'E', startVal);
    const p2 = carveWalk(tiles, p1.x, p1.y, 'S', leg2);
    tiles[p2.y][p2.x] = 'goal';
    const objects: MazeLevelObject[] = [
      { id: 'gem_1', type: 'gem', x: p1.x, y: p1.y, color: 'cyan', required: true },
      { id: 'gem_2', type: 'gem', x: p2.x, y: Math.max(2, p2.y - 1), color: 'gold', required: true },
    ];
    const main: CommandNode[] = [
      mkNode('set_counter', { value: startVal }),
      mkNode('repeat_counter', { body: [mkNode('move_forward')] }),
      mkNode('turn_right'),
      mkNode('set_counter', { value: leg2 }),
      mkNode('repeat_counter', { body: [mkNode('move_forward')] }),
    ];
    const ast = buildAstFromCommands(main);
    return {
      title: makeDistinctTitle(ctx, 'Counter-Deck'),
      objective: `Set your counter to ${startVal}, cross the deck with Repeat Counter, turn, and reassign to ${leg2} for the final docking leg.`,
      learningObjective: 'Initialize and reassign a counter variable to drive multi-phase loops.',
      archetype,
      conceptsTaught: ['Variables', 'Counter initialization', 'Variable reinitialization'],
      conceptsAssessed: ['Variables', 'Counter-controlled loops'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: p2, objects },
      allowedBlocks: ['move_forward', 'turn_right', 'turn_left', 'set_counter', 'repeat_counter'],
      requiredBlocksExecuted: ['set_counter', 'repeat_counter'],
      maxBlocks: ast.totalBlocks + 1,
      maxSteps: startVal + leg2 + 8,
      referenceSolutionAst: ast,
      hints: [`Use Set Counter (${startVal}) → Repeat Counter, turn right, then Set Counter (${leg2}) → Repeat Counter.`],
    };
  }

  if (archetype === 'variable_collector_relay') {
    // Distinct alternating step-ladder with growing counter lengths + mid-leg crystals/batteries + optional decoy pockets
    const initVal = randInt(rng, 2, 4);
    const legs = randInt(rng, 3, 5);
    const delta = pick(rng, [1, 2] as const);
    const w = 15;
    const h = 15;
    const tiles = createFilledGrid(w, h, 'wall');
    const turnRightFirst = rng() > 0.5;
    let cx = randInt(rng, 1, 2);
    let cy = turnRightFirst ? randInt(rng, 1, 2) : randInt(rng, h - 3, h - 2);
    const start = { x: cx, y: cy, dir: 'E' as CardinalDirection };
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    let curLen = initVal;
    let dir: CardinalDirection = 'E';

    for (let i = 0; i < legs; i += 1) {
      const len = Math.min(curLen, 5);
      const end = carveWalk(tiles, cx, cy, dir, len);
      if (end.x !== cx || end.y !== cy) {
        const midX = cx + DIR_VEC[dir].dx * Math.max(1, Math.floor(len / 2));
        const midY = cy + DIR_VEC[dir].dy * Math.max(1, Math.floor(len / 2));
        if (tiles[midY]?.[midX] === 'path' && (midX !== start.x || midY !== start.y)) {
          objects.push({
            id: `bat_rel_${i}`,
            type: i % 2 === 0 ? 'battery' : 'gem',
            x: midX,
            y: midY,
            color: i % 2 === 0 ? 'emerald' : 'cyan',
            required: true,
          });
        }
      }
      cx = end.x;
      cy = end.y;
      const shouldTurnRight: boolean = i % 2 === 0 ? turnRightFirst : !turnRightFirst;
      dir = shouldTurnRight ? turnRightDir(dir) : turnLeftDir(dir);
      curLen += delta;
    }
    tiles[cy][cx] = 'goal';

    // Exact alternating counter-driven program
    const main: CommandNode[] = [mkNode('set_counter', { value: initVal })];
    let simLen = initVal;
    for (let i = 0; i < legs; i += 1) {
      const clamped = Math.min(simLen, 5);
      if (clamped !== simLen) {
        main.push(mkNode('set_counter', { value: clamped }));
      }
      main.push(mkNode('repeat_counter', { body: [mkNode('move_forward')] }));
      if (i < legs - 1) {
        const shouldTurnRight = i % 2 === 0 ? turnRightFirst : !turnRightFirst;
        main.push(mkNode(shouldTurnRight ? 'turn_right' : 'turn_left'));
        main.push(mkNode('change_counter', { delta }));
      }
      simLen += delta;
    }
    const ast = buildAstFromCommands(main);
    const totalDist = Array.from({ length: legs }, (_, i) => Math.min(5, initVal + i * delta)).reduce((a, b) => a + b, 0);

    return {
      title: makeDistinctTitle(ctx, 'Relay-Counter'),
      objective: `Initialize counter to ${initVal} and update by +${delta} across ${legs} alternating relay legs to harvest every power cell.`,
      learningObjective: 'Coordinate variable counter updates across alternating directional relay segments.',
      archetype,
      conceptsTaught: ['Stateful variable relays', 'Accumulation', 'Dynamic iteration'],
      conceptsAssessed: ['Variables', 'Counter-controlled loops'],
      draft: { width: w, height: h, tiles, start, goal: { x: cx, y: cy }, objects },
      allowedBlocks: ['move_forward', 'turn_right', 'turn_left', 'set_counter', 'change_counter', 'repeat_counter', 'repeat_times'],
      requiredBlocksExecuted: ['set_counter', 'change_counter', 'repeat_counter'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: totalDist + legs * 4 + 12,
      referenceSolutionAst: ast,
      hints: [`Set Counter to ${initVal}, run Repeat Counter (Move Forward), turn along each bend, and increment counter by +${delta}.`],
    };
  }

  // growing_spiral_counter | shrinking_corridor_counter | counter_step_accumulator | dynamic_counter_labyrinth
  const isShrinking = archetype === 'shrinking_corridor_counter';
  const delta = isShrinking ? -1 : archetype === 'counter_step_accumulator' ? 2 : 1;
  const initVal = isShrinking ? randInt(rng, 4, 7) : randInt(rng, 1, 3);
  const legs = isShrinking ? randInt(rng, 3, Math.min(4, initVal)) : delta === 2 ? 3 : randInt(rng, 3, 5);
  const hasSwitch = archetype === 'dynamic_counter_labyrinth';
  const extraLeadSteps = randInt(rng, 0, 2);

  const w = randInt(rng, 13, 15);
  const h = randInt(rng, 13, 15);
  const tiles = createFilledGrid(w, h, 'wall');
  let cx = isShrinking ? randInt(rng, 1, 2) : randInt(rng, 4, 6);
  let cy = isShrinking ? randInt(rng, 1, 2) : randInt(rng, 4, 6);
  let dir: CardinalDirection = 'E';
  const start = { x: cx, y: cy, dir };
  tiles[cy][cx] = 'path';
  const objects: MazeLevelObject[] = [];

  if (extraLeadSteps > 0) {
    const lead = carveWalk(tiles, cx, cy, dir, extraLeadSteps);
    cx = lead.x;
    cy = lead.y;
    dir = turnRightDir(dir);
  }

  let curLen = initVal;
  for (let i = 0; i < legs; i += 1) {
    const end = carveWalk(tiles, cx, cy, dir, curLen);
    if (i === 0 && hasSwitch) {
      objects.push({ id: 'sw_var', type: 'switch', x: end.x, y: end.y, color: 'cyan', targetId: 'all' });
    } else if (i < legs - 1) {
      objects.push({
        id: `gem_v${i}`,
        type: i % 2 === 0 ? 'gem' : 'battery',
        x: end.x,
        y: end.y,
        color: i % 2 === 0 ? 'cyan' : 'emerald',
        required: true,
      });
    }
    if (i === 1 && hasSwitch) {
      const midX = cx + DIR_VEC[dir].dx;
      const midY = cy + DIR_VEC[dir].dy;
      tiles[midY][midX] = 'bridge';
    } else if (curLen >= 3 && rng() > 0.45) {
      const midX = cx + DIR_VEC[dir].dx * Math.floor(curLen / 2);
      const midY = cy + DIR_VEC[dir].dy * Math.floor(curLen / 2);
      if (tiles[midY]?.[midX] === 'path' && !objects.some((o) => o.x === midX && o.y === midY)) {
        objects.push({
          id: `gem_mid_${i}`,
          type: 'gem',
          x: midX,
          y: midY,
          color: 'gold',
          required: true,
        });
      }
    }
    cx = end.x;
    cy = end.y;
    dir = turnRightDir(dir);
    curLen += delta;
  }
  tiles[cy][cx] = 'goal';

  const loopBody: CommandNode[] = [
    mkNode('repeat_counter', { body: [mkNode('move_forward')] }),
    ...(hasSwitch ? [mkNode('if_object_here', { body: [mkNode('activate_switch')] })] : []),
    mkNode('turn_right'),
    mkNode('change_counter', { delta }),
  ];

  const main: CommandNode[] = [
    ...(extraLeadSteps > 0
      ? [
          ...(extraLeadSteps === 1 ? [mkNode('move_forward')] : [mkNode('move_steps', { count: extraLeadSteps })]),
          mkNode('turn_right'),
        ]
      : []),
    mkNode('set_counter', { value: initVal }),
    mkNode('repeat_times', { count: legs, body: loopBody }),
  ];
  const ast = buildAstFromCommands(main);
  const totalDist =
    extraLeadSteps +
    Array.from({ length: legs }, (_, i) => initVal + i * delta).reduce((a, b) => a + b, 0);

  return {
    title: makeDistinctTitle(
      ctx,
      isShrinking ? 'Contracting' : delta === 2 ? 'Stride-2' : hasSwitch ? 'Switch-Spiral' : 'Escalating'
    ),
    objective: hasSwitch
      ? `Drive a growing spiral from counter=${initVal} (delta ${delta > 0 ? `+${delta}` : delta}), activating the bridge switch along the way.`
      : `Initialize counter to ${initVal} and update it by ${delta > 0 ? `+${delta}` : delta} after each of the ${legs} turns.`,
    learningObjective: isShrinking
      ? 'Apply negative counter deltas inside a loop to converge inward along a shrinking spiral.'
      : 'Mutate a counter variable dynamically inside a nested loop to match growing corridor lengths.',
    archetype,
    conceptsTaught: hasSwitch
      ? ['Variable-state integration', 'Dynamic iteration', 'Switch-bridge preconditions']
      : isShrinking
        ? ['Counter decrement', 'Inward convergence', 'Dynamic iteration']
        : ['Counter increment', 'Variable strides', 'Dynamic iteration'],
    conceptsAssessed: ['Variables', 'Dynamic iteration', 'Nested loops'],
    draft: { width: w, height: h, tiles, start, goal: { x: cx, y: cy }, objects },
    allowedBlocks: [
      'move_forward',
      'move_steps',
      'turn_right',
      'turn_left',
      'repeat_times',
      'set_counter',
      'change_counter',
      'repeat_counter',
      ...(hasSwitch ? (['if_object_here', 'activate_switch'] as CodingLabBlockType[]) : []),
    ],
    requiredBlocksExecuted: [
      'set_counter',
      'change_counter',
      'repeat_counter',
      ...(hasSwitch ? (['activate_switch'] as CodingLabBlockType[]) : []),
    ],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: totalDist + legs * 4 + 14,
    referenceSolutionAst: ast,
    hints: [`Start with Set Counter = ${initVal}, then inside Repeat ${legs} times run Repeat Counter, Turn Right, and Change Counter by ${delta}.`],
  };
}

function genWorld8Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'delivery_bay_procedure' || archetype === 'modular_factory_pipeline') {
    const bays = randInt(rng, 2, 4);
    const depth = randInt(rng, 2, 3);
    const spacing = randInt(rng, 2, 3);
    const hasSwitch = archetype === 'modular_factory_pipeline';
    const w = bays * spacing + 4;
    const h = depth + 4;
    const tiles = createFilledGrid(w, h, 'wall');
    const spineY = 1;
    let cx = 1;
    tiles[spineY][cx] = 'path';
    const objects: MazeLevelObject[] = [];

    for (let b = 0; b < bays; b += 1) {
      carveWalk(tiles, cx, spineY, 'E', spacing);
      if (hasSwitch && b > 0) {
        tiles[spineY][cx + 1] = 'bridge';
      }
      cx += spacing;
      const tip = carveWalk(tiles, cx, spineY, 'S', depth);
      if (hasSwitch && b === 0) {
        objects.push({ id: 'sw_bay', type: 'switch', x: tip.x, y: tip.y, color: 'cyan', targetId: 'all' });
      } else {
        objects.push({ id: `gem_bay_${b}`, type: 'gem', x: tip.x, y: tip.y, color: 'emerald', required: true });
      }
    }
    tiles[spineY][cx + 1] = 'goal';

    const fnBody: CommandNode[] = [
      mkNode('move_steps', { count: spacing }),
      mkNode('turn_right'),
      mkNode('move_steps', { count: depth }),
      ...(hasSwitch ? [mkNode('if_object_here', { body: [mkNode('activate_switch')] })] : []),
      mkNode('turn_right'),
      mkNode('turn_right'),
      mkNode('move_steps', { count: depth }),
      mkNode('turn_right'),
    ];
    const main: CommandNode[] = [
      mkNode('repeat_times', { count: bays, body: [mkNode('call_function', { fnName: 'service_bay' })] }),
      mkNode('move_forward'),
    ];
    const ast = buildAstFromCommands(main, { service_bay: fnBody });
    return {
      title: makeDistinctTitle(ctx, hasSwitch ? 'Pipeline' : 'Bay-Module'),
      objective: `Define a reusable "service_bay" function to visit all ${bays} assembly bays (depth ${depth}) and invoke it in a loop.`,
      learningObjective: 'Build an invariant-preserving subroutine that services side bays and restores heading.',
      archetype,
      conceptsTaught: hasSwitch
        ? ['Stateful procedures', 'Functions', 'Modular architecture']
        : ['Functions', 'Subroutine invariants', 'Loop-function composition'],
      conceptsAssessed: ['Functions', 'Modularity'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: spineY, dir: 'E' }, goal: { x: cx + 1, y: spineY }, objects },
      allowedBlocks: [
        'move_forward',
        'move_steps',
        'turn_left',
        'turn_right',
        'repeat_times',
        'define_function',
        'call_function',
        ...(hasSwitch ? (['if_object_here', 'activate_switch'] as CodingLabBlockType[]) : []),
      ],
      requiredBlocksExecuted: ['call_function', 'repeat_times', ...(hasSwitch ? (['activate_switch'] as CodingLabBlockType[]) : [])],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: bays * (spacing + depth * 2 + 6) + 10,
      referenceSolutionAst: ast,
      hints: ['Inside Define Function: advance to the bay, dip down, interact/collect, U-turn back up, and face east again.'],
    };
  }

  if (archetype === 'hazard_clear_subroutine') {
    const segments = randInt(rng, 3, 4);
    const w = segments * 4 + 3;
    const h = 5;
    const sy = 2;
    const tiles = createFilledGrid(w, h, 'wall');
    let cx = 1;
    tiles[sy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    for (let s = 0; s < segments; s += 1) {
      tiles[sy][cx + 1] = 'path';
      tiles[sy][cx + 2] = 'hazard';
      tiles[sy][cx + 3] = 'path';
      tiles[sy][cx + 4] = 'path';
      objects.push({ id: `gem_hc${s}`, type: 'gem', x: cx + 3, y: sy, color: 'gold', required: true });
      cx += 4;
    }
    tiles[sy][cx] = 'goal';
    const fnBody = [mkNode('move_forward'), mkNode('jump'), mkNode('move_forward')];
    const main = [mkNode('repeat_times', { count: segments, body: [mkNode('call_function', { fnName: 'vault_unit' })] })];
    const ast = buildAstFromCommands(main, { vault_unit: fnBody });
    return {
      title: makeDistinctTitle(ctx, 'Vault-Unit'),
      objective: `Package Move → Jump → Move into a reusable function and call it ${segments} times across the conveyor.`,
      learningObjective: 'Abstract a multi-action hazard maneuver into a clean reusable subroutine.',
      archetype,
      conceptsTaught: ['Action-bundle abstraction', 'Functions', 'Loop-function composition'],
      conceptsAssessed: ['Functions', 'Hazard jumping'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: sy, dir: 'E' }, goal: { x: cx, y: sy }, objects },
      allowedBlocks: ['move_forward', 'jump', 'repeat_times', 'define_function', 'call_function'],
      requiredBlocksExecuted: ['call_function', 'jump', 'repeat_times'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: segments * 5 + 6,
      referenceSolutionAst: ast,
      hints: ['Define a function with Move Forward, Jump, Move Forward, then call it in a Repeat block.'],
    };
  }

  if (archetype === 'sensor_function_module') {
    const w = 11;
    const h = 9;
    const tiles = createFilledGrid(w, h, 'wall');
    const s1 = randInt(rng, 4, 6);
    const s2 = randInt(rng, 3, 5);
    const s3 = randInt(rng, 3, 5);
    let pos = carveWalk(tiles, 1, 1, 'E', s1);
    const objects: MazeLevelObject[] = [
      { id: 'gem_sf1', type: 'gem', x: 3, y: 1, color: 'cyan', required: true },
    ];
    pos = carveWalk(tiles, pos.x, pos.y, 'S', s2);
    objects.push({ id: 'gem_sf2', type: 'gem', x: pos.x, y: pos.y - 1, color: 'emerald', required: true });
    pos = carveWalk(tiles, pos.x, pos.y, 'W', s3);
    tiles[pos.y][pos.x] = 'goal';

    const fnBody: CommandNode[] = [
      mkNode('if_object_here', { body: [mkNode('collect_item')] }),
      mkNode('if_else_path_ahead', {
        body: [mkNode('move_forward')],
        elseBody: [mkNode('turn_right')],
      }),
    ];
    const main: CommandNode[] = [
      mkNode('repeat_until_goal', { body: [mkNode('call_function', { fnName: 'smart_step' })] }),
    ];
    const ast = buildAstFromCommands(main, { smart_step: fnBody });
    return {
      title: makeDistinctTitle(ctx, 'Smart-Module'),
      objective: 'Encapsulate sensor steering and item collection inside a "smart_step" function called by Repeat Until Goal.',
      learningObjective: 'Encapsulate conditional reactive logic inside a modular function.',
      archetype,
      conceptsTaught: ['Conditional functions', 'Functions', 'Object sensing'],
      conceptsAssessed: ['Functions', 'If/else branching'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects },
      allowedBlocks: [
        'move_forward',
        'turn_right',
        'collect_item',
        'if_object_here',
        'if_else_path_ahead',
        'repeat_until_goal',
        'define_function',
        'call_function',
      ],
      requiredBlocksExecuted: ['call_function', 'if_else_path_ahead', 'collect_item'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: 60,
      referenceSolutionAst: ast,
      hints: ['Put If Object Here (Collect) and If Path Ahead (Move) / Else (Turn Right) inside your function.'],
    };
  }

  // reusable_segment_function | stair_subroutine_loop
  const steps = randInt(rng, 3, 5);
  const run = randInt(rng, 1, 2);
  const w = steps * run + 4;
  const h = steps * run + 4;
  const tiles = createFilledGrid(w, h, 'water');
  let cx = 1;
  let cy = h - 2;
  tiles[cy][cx] = 'path';
  const objects: MazeLevelObject[] = [];
  for (let s = 0; s < steps; s += 1) {
    const p1 = carveWalk(tiles, cx, cy, 'E', run);
    const p2 = carveWalk(tiles, p1.x, p1.y, 'N', run);
    cx = p2.x;
    cy = p2.y;
    objects.push({ id: `gem_fs${s}`, type: 'gem', x: cx, y: cy, color: 'cyan', required: true });
  }
  tiles[cy][cx] = 'goal';
  const fnBody: CommandNode[] = [
    ...moveSegmentNodes(run, run >= 2),
    mkNode('turn_left'),
    ...moveSegmentNodes(run, run >= 2),
    mkNode('turn_right'),
  ];
  const main: CommandNode[] = [
    mkNode('repeat_times', { count: steps, body: [mkNode('call_function', { fnName: 'climb_step' })] }),
  ];
  const ast = buildAstFromCommands(main, { climb_step: fnBody });
  return {
    title: makeDistinctTitle(ctx, 'Subroutine'),
    objective: `Define a "climb_step" function (step size ${run}) and call it ${steps} times in a loop to ascend the factory stairs.`,
    learningObjective: 'Combine reusable procedures with counted loops to eliminate repetitive stair code.',
    archetype,
    conceptsTaught: ['Functions', 'Loop-function composition', 'Procedural abstraction'],
    conceptsAssessed: ['Functions', 'Counted loops'],
    draft: { width: w, height: h, tiles, start: { x: 1, y: h - 2, dir: 'E' }, goal: { x: cx, y: cy }, objects },
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right', 'repeat_times', 'define_function', 'call_function'],
    requiredBlocksExecuted: ['call_function', 'repeat_times'],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: steps * (run * 2 + 3) + 8,
    referenceSolutionAst: ast,
    hints: ['Define one stair cycle inside Define Function, then invoke it inside a Repeat loop.'],
  };
}

function genWorld9Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;

  if (archetype === 'debug_precondition_order') {
    const pre = randInt(rng, 2, 4);
    const bridgeLen = randInt(rng, 1, 2);
    const post = randInt(rng, 2, 3);
    const w = pre + bridgeLen + post + 3;
    const h = 5;
    const sy = 2;
    const tiles = createFilledGrid(w, h, 'water');
    const swPos = carveWalk(tiles, 1, sy, 'E', pre);
    for (let b = 1; b <= bridgeLen; b += 1) tiles[sy][swPos.x + b] = 'bridge';
    const end = carveWalk(tiles, swPos.x + bridgeLen + 1, sy, 'E', post - 1);
    tiles[end.y][end.x] = 'goal';
    const objects: MazeLevelObject[] = [
      { id: 'sw_dbg', type: 'switch', x: swPos.x, y: sy, color: 'cyan', targetId: 'all' },
      { id: 'gem_dbg', type: 'gem', x: end.x - 1, y: sy, color: 'gold', required: true },
    ];
    const fixedMain = [
      mkNode('move_steps', { count: pre }),
      mkNode('activate_switch'),
      mkNode('move_steps', { count: bridgeLen + post }),
    ];
    // Planted bug: steps onto bridge BEFORE activating switch!
    const brokenMain = [
      mkNode('move_steps', { count: pre + 1 }),
      mkNode('activate_switch'),
      mkNode('move_steps', { count: bridgeLen + post - 1 }),
    ];
    const ast = buildAstFromCommands(fixedMain);
    return {
      title: makeDistinctTitle(ctx, 'Precondition'),
      objective: 'Run the starter code to see why the drone falls into the water, then fix the switch activation timing.',
      learningObjective: 'Identify and repair a state-precondition ordering bug.',
      archetype,
      conceptsTaught: ['Precondition debugging', 'Debugging', 'Execution tracing'],
      conceptsAssessed: ['Debugging', 'Switch-bridge preconditions'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: sy, dir: 'E' }, goal: end, objects },
      allowedBlocks: ['move_forward', 'move_steps', 'activate_switch'],
      requiredBlocksExecuted: ['activate_switch'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: pre + bridgeLen + post + 6,
      referenceSolutionAst: ast,
      starterWorkspace: commandNodesToBlocklyWorkspace(brokenMain),
      debuggingFaultCount: 1,
      hints: ['Step through the program—Activate Switch executes one tile too late.'],
      allowMirror: false,
    };
  }

  if (archetype === 'debug_swapped_conditional') {
    const s1 = randInt(rng, 3, 5);
    const s2 = randInt(rng, 2, 4);
    const s3 = randInt(rng, 3, 5);
    const w = Math.max(s1, s3) + 4;
    const h = s2 + 4;
    const tiles = createFilledGrid(w, h, 'wall');
    let pos = carveWalk(tiles, 1, 1, 'E', s1);
    const objects: MazeLevelObject[] = [{ id: 'gem_sc1', type: 'gem', x: pos.x, y: pos.y, color: 'cyan', required: true }];
    pos = carveWalk(tiles, pos.x, pos.y, 'S', s2);
    objects.push({ id: 'gem_sc2', type: 'gem', x: pos.x, y: pos.y, color: 'emerald', required: true });
    pos = carveWalk(tiles, pos.x, pos.y, 'W', s3);
    tiles[pos.y][pos.x] = 'goal';

    const fixedMain: CommandNode[] = [
      mkNode('repeat_until_goal', {
        body: [
          mkNode('if_else_path_ahead', {
            body: [mkNode('move_forward')],
            elseBody: [mkNode('turn_right')],
          }),
        ],
      }),
    ];
    // Planted bug: branches swapped (turns right when open, moves forward into wall!)
    const brokenMain: CommandNode[] = [
      mkNode('repeat_until_goal', {
        body: [
          mkNode('if_else_path_ahead', {
            body: [mkNode('turn_right')],
            elseBody: [mkNode('move_forward')],
          }),
        ],
      }),
    ];
    const ast = buildAstFromCommands(fixedMain);
    return {
      title: makeDistinctTitle(ctx, 'Inverted-Branch'),
      objective: 'The starter If/Else branches are inverted! Trace the run and swap the actions to steer safely.',
      learningObjective: 'Diagnose and repair an inverted conditional If/Else branch.',
      archetype,
      conceptsTaught: ['Branch fault repair', 'Debugging', 'If/else branching'],
      conceptsAssessed: ['Debugging', 'Conditionals'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects },
      allowedBlocks: ['move_forward', 'turn_right', 'turn_left', 'if_else_path_ahead', 'repeat_until_goal'],
      requiredBlocksExecuted: ['if_else_path_ahead', 'repeat_until_goal'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: s1 + s2 + s3 + 16,
      referenceSolutionAst: ast,
      starterWorkspace: commandNodesToBlocklyWorkspace(brokenMain),
      debuggingFaultCount: 1,
      hints: ['Check what happens when the path ahead is open versus blocked.'],
      allowMirror: false,
    };
  }

  if (archetype === 'debug_counter_drift') {
    const initVal = randInt(rng, 2, 3);
    const legs = 4;
    const w = 13;
    const h = 13;
    const tiles = createFilledGrid(w, h, 'wall');
    let cx = 5;
    let cy = 5;
    let dir: CardinalDirection = 'E';
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    for (let i = 0; i < legs; i += 1) {
      const end = carveWalk(tiles, cx, cy, dir, initVal + i);
      if (i < legs - 1) objects.push({ id: `gem_cd${i}`, type: 'gem', x: end.x, y: end.y, color: 'cyan', required: true });
      cx = end.x;
      cy = end.y;
      dir = turnRightDir(dir);
    }
    tiles[cy][cx] = 'goal';
    const fixedMain: CommandNode[] = [
      mkNode('set_counter', { value: initVal }),
      mkNode('repeat_times', {
        count: legs,
        body: [
          mkNode('repeat_counter', { body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
          mkNode('change_counter', { delta: 1 }),
        ],
      }),
    ];
    // Planted bug: delta is -1 instead of +1 AND initial value off by 1!
    const brokenMain: CommandNode[] = [
      mkNode('set_counter', { value: initVal + 1 }),
      mkNode('repeat_times', {
        count: legs,
        body: [
          mkNode('repeat_counter', { body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
          mkNode('change_counter', { delta: -1 }),
        ],
      }),
    ];
    const ast = buildAstFromCommands(fixedMain);
    return {
      title: makeDistinctTitle(ctx, 'Counter-Drift'),
      objective: 'Two counter defects break this expanding spiral. Trace both the initial counter and its update delta to repair it.',
      learningObjective: 'Diagnose interacting variable initialization and update-sign defects.',
      archetype,
      conceptsTaught: ['State-drift debugging', 'Multi-fault debugging', 'Variables'],
      conceptsAssessed: ['Debugging', 'Dynamic iteration'],
      draft: { width: w, height: h, tiles, start: { x: 5, y: 5, dir: 'E' }, goal: { x: cx, y: cy }, objects },
      allowedBlocks: ['move_forward', 'turn_right', 'repeat_times', 'set_counter', 'change_counter', 'repeat_counter'],
      requiredBlocksExecuted: ['set_counter', 'change_counter', 'repeat_counter'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: 45,
      referenceSolutionAst: ast,
      starterWorkspace: commandNodesToBlocklyWorkspace(brokenMain),
      debuggingFaultCount: 2,
      hints: [`First leg needs ${initVal} steps, and each following leg grows by +1 rather than shrinking.`],
      allowMirror: false,
    };
  }

  // debug_wrong_turn | debug_off_by_one_loop | debug_multi_fault_trace
  const isMulti = archetype === 'debug_multi_fault_trace';
  const s1 = randInt(rng, 3, 5);
  const s2 = randInt(rng, 2, 4);
  const s3 = randInt(rng, 2, 4);
  const w = s1 + s3 + 4;
  const h = s2 + 4;
  const tiles = createFilledGrid(w, h, 'wall');
  let pos = carveWalk(tiles, 1, 1, 'E', s1);
  const objects: MazeLevelObject[] = [{ id: 'gem_m1', type: 'gem', x: pos.x, y: pos.y, color: 'cyan', required: true }];
  pos = carveWalk(tiles, pos.x, pos.y, 'S', s2);
  objects.push({ id: 'gem_m2', type: 'gem', x: pos.x, y: pos.y, color: 'gold', required: true });
  pos = carveWalk(tiles, pos.x, pos.y, 'E', s3);
  tiles[pos.y][pos.x] = 'goal';

  const fixedMain: CommandNode[] = [
    mkNode('repeat_times', { count: s1, body: [mkNode('move_forward')] }),
    mkNode('turn_right'),
    mkNode('repeat_times', { count: s2, body: [mkNode('move_forward')] }),
    mkNode('turn_left'),
    mkNode('repeat_times', { count: s3, body: [mkNode('move_forward')] }),
  ];
  const brokenMain: CommandNode[] = isMulti
    ? [
        // 2 interacting bugs: off-by-one loop count AND inverted second turn!
        mkNode('repeat_times', { count: Math.max(1, s1 - 1), body: [mkNode('move_forward')] }),
        mkNode('turn_right'),
        mkNode('repeat_times', { count: s2, body: [mkNode('move_forward')] }),
        mkNode('turn_right'),
        mkNode('repeat_times', { count: s3, body: [mkNode('move_forward')] }),
      ]
    : archetype === 'debug_off_by_one_loop'
      ? [
          mkNode('repeat_times', { count: s1 + 1, body: [mkNode('move_forward')] }),
          mkNode('turn_right'),
          mkNode('repeat_times', { count: s2, body: [mkNode('move_forward')] }),
          mkNode('turn_left'),
          mkNode('repeat_times', { count: s3, body: [mkNode('move_forward')] }),
        ]
      : [
          mkNode('repeat_times', { count: s1, body: [mkNode('move_forward')] }),
          mkNode('turn_left'),
          mkNode('repeat_times', { count: s2, body: [mkNode('move_forward')] }),
          mkNode('turn_left'),
          mkNode('repeat_times', { count: s3, body: [mkNode('move_forward')] }),
        ];

  const ast = buildAstFromCommands(fixedMain);
  return {
    title: makeDistinctTitle(ctx, isMulti ? 'Multi-Fault' : archetype === 'debug_off_by_one_loop' ? 'Loop-Bound' : 'Turn-Fault'),
    objective: isMulti
      ? 'This program hides two separate bugs—one loop count and one turn direction. Trace and repair both.'
      : 'Use Step mode to locate the exact instruction where Hover Drone goes off-track and repair it.',
    learningObjective: isMulti
      ? 'Isolate and resolve multiple interacting faults across loops and turns.'
      : 'Trace program execution to fix off-by-one loop counts or inverted turns.',
    archetype,
    conceptsTaught: isMulti
      ? ['Multi-fault debugging', 'Off-by-one diagnosis', 'Execution tracing']
      : ['Debugging', 'Execution tracing', 'Off-by-one diagnosis'],
    conceptsAssessed: ['Debugging', 'Loop bounds'],
    draft: { width: w, height: h, tiles, start: { x: 1, y: 1, dir: 'E' }, goal: pos, objects },
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: s1 + s2 + s3 + 10,
    referenceSolutionAst: ast,
    starterWorkspace: commandNodesToBlocklyWorkspace(brokenMain),
    debuggingFaultCount: isMulti ? 2 : 1,
    hints: [
      isMulti
        ? 'Fix the first loop length so the drone reaches the first crystal, then check the second corner turn.'
        : 'Press Step repeatedly to see the exact block that causes the collision.',
    ],
    allowMirror: false,
  };
}

function genWorld10Blueprint(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  const rng = ctx.rng;
  const ch = ctx.chapterNumber;

  if (archetype === 'capstone_debug_mastery') {
    // High-complexity debugging capstone combining switch, bridge, jump, loop, key, door + 3 planted faults!
    const pre = randInt(rng, 2, 3);
    const afterBridge = randInt(rng, 2, 3);
    const down = randInt(rng, 2, 3);
    const back = randInt(rng, 3, 4);
    const w = pre + afterBridge + 7;
    const h = down + 5;
    const tiles = createFilledGrid(w, h, 'water');
    // Start at (1,1) E: jump hazard onto path, step to switch, activate, cross bridge, grab key, turn south, cross door, turn west through gem to goal
    let cx = 1;
    const cy = 1;
    tiles[cy][cx] = 'path';
    tiles[cy][cx + 1] = 'hazard';
    tiles[cy][cx + 2] = 'path';
    cx += 2;
    const swPos = carveWalk(tiles, cx, cy, 'E', pre);
    tiles[cy][swPos.x + 1] = 'bridge';
    tiles[cy][swPos.x + 2] = 'bridge';
    const keyPos = carveWalk(tiles, swPos.x + 3, cy, 'E', afterBridge - 1);
    const cornerS = carveWalk(tiles, keyPos.x, cy, 'S', down);
    const goalPos = carveWalk(tiles, cornerS.x, cornerS.y, 'W', back);
    tiles[goalPos.y][goalPos.x] = 'goal';

    const objects: MazeLevelObject[] = [
      { id: 'gem_c0', type: 'gem', x: 3, y: cy, color: 'cyan', required: true },
      { id: 'sw_cap', type: 'switch', x: swPos.x, y: cy, color: 'cyan', targetId: 'all' },
      { id: 'key_cap', type: 'key', x: keyPos.x, y: cy, color: 'gold', required: true },
      { id: 'door_cap', type: 'door', x: keyPos.x, y: cy + 1, color: 'gold' },
      { id: 'gem_c1', type: 'gem', x: cornerS.x - 1, y: cornerS.y, color: 'emerald', required: true },
    ];

    const fixedMain: CommandNode[] = [
      mkNode('jump'),
      mkNode('repeat_times', { count: pre, body: [mkNode('move_forward')] }),
      mkNode('activate_switch'),
      mkNode('repeat_times', { count: afterBridge + 2, body: [mkNode('move_forward')] }),
      mkNode('turn_right'),
      mkNode('repeat_times', { count: down, body: [mkNode('move_forward')] }),
      mkNode('turn_right'),
      mkNode('repeat_times', { count: back, body: [mkNode('move_forward')] }),
    ];
    // 3 realistic planted faults: missing jump (move_forward into hazard), off-by-one pre loop, wrong turn at south corner!
    const brokenMain: CommandNode[] = [
      mkNode('move_forward'),
      mkNode('repeat_times', { count: pre + 1, body: [mkNode('move_forward')] }),
      mkNode('activate_switch'),
      mkNode('repeat_times', { count: afterBridge + 2, body: [mkNode('move_forward')] }),
      mkNode('turn_right'),
      mkNode('repeat_times', { count: down, body: [mkNode('move_forward')] }),
      mkNode('turn_left'),
      mkNode('repeat_times', { count: back, body: [mkNode('move_forward')] }),
    ];
    const ast = buildAstFromCommands(fixedMain);

    return {
      title: makeDistinctTitle(ctx, 'Capstone-Debug'),
      objective: 'Repair three interacting faults (hazard jump, switch loop bound, and vault turn) to complete the orbital heist.',
      learningObjective: 'Diagnose and repair multi-fault programs across jumps, switches, loops, and locked vaults.',
      archetype,
      conceptsTaught: ['Capstone diagnostics', 'Systemic fault analysis', 'State machines'],
      conceptsAssessed: ['Debugging', 'Loops', 'Switches', 'Keys'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: cy, dir: 'E' }, goal: goalPos, objects },
      allowedBlocks: ['move_forward', 'jump', 'turn_left', 'turn_right', 'activate_switch', 'repeat_times'],
      requiredBlocksExecuted: ['jump', 'activate_switch', 'repeat_times'],
      maxBlocks: ast.totalBlocks + 1,
      maxSteps: pre + afterBridge + down + back + 14,
      referenceSolutionAst: ast,
      starterWorkspace: commandNodesToBlocklyWorkspace(brokenMain),
      debuggingFaultCount: 3,
      hints: ['Check the opening hazard, the exact step count to the switch, and the final vault turn.'],
      allowMirror: false,
    };
  }

  if (archetype === 'capstone_counter_function_grid' || archetype === 'capstone_grand_algorithm') {
    // True Legendary-tier integrated capstone:
    // Function + Counter Variable + Nested Loop + Switch/Bridge + Color Keys + Doors + Explicit Collect + Hazard Jump!
    const isGrand = archetype === 'capstone_grand_algorithm' || ch >= 7;
    const legs = randInt(rng, 3, 4);
    const initVal = randInt(rng, 2, 3);
    const w = randInt(rng, 14, 15);
    const h = randInt(rng, 14, 15);
    const tiles = createFilledGrid(w, h, 'wall');
    let cx = randInt(rng, 4, 5);
    let cy = randInt(rng, 4, 5);
    let dir: CardinalDirection = 'E';
    const start = { x: cx, y: cy, dir };
    tiles[cy][cx] = 'path';
    const objects: MazeLevelObject[] = [];
    const leadStep = rng() > 0.55 ? 1 : 0;

    if (leadStep === 1) {
      const leadEnd = carveWalk(tiles, cx, cy, dir, 1);
      cx = leadEnd.x;
      cy = leadEnd.y;
      dir = turnRightDir(dir);
    }

    // Build an expanding spiral where each leg ends on a collectible/switch/key and leg 2 crosses a bridge + leg 3 opens a gold door!
    for (let i = 0; i < legs; i += 1) {
      const len = initVal + i;
      const end = carveWalk(tiles, cx, cy, dir, len);
      if (i === 0) {
        objects.push({ id: 'sw_grand', type: 'switch', x: end.x, y: end.y, color: 'cyan', targetId: 'all' });
      } else if (i === 1) {
        const bx = cx + DIR_VEC[dir].dx;
        const by = cy + DIR_VEC[dir].dy;
        tiles[by][bx] = 'bridge';
        objects.push({ id: 'key_grand', type: 'key', x: end.x, y: end.y, color: 'gold', required: true });
      } else if (i === 2) {
        const dx1 = cx + DIR_VEC[dir].dx;
        const dy1 = cy + DIR_VEC[dir].dy;
        objects.push({ id: 'door_grand', type: 'door', x: dx1, y: dy1, color: 'gold' });
        objects.push({ id: 'gem_grand', type: 'gem', x: end.x, y: end.y, color: 'emerald', required: true });
      } else {
        objects.push({ id: `gem_g${i}`, type: 'gem', x: end.x, y: end.y, color: 'cyan', required: true });
      }
      // Optional bonus collectible at leg midpoint for extra variety
      if (i >= 1 && len >= 4 && rng() > 0.4) {
        const mx = cx + DIR_VEC[dir].dx * 2;
        const my = cy + DIR_VEC[dir].dy * 2;
        if (tiles[my]?.[mx] === 'path' && !objects.some((o) => o.x === mx && o.y === my)) {
          objects.push({ id: `bat_g${i}`, type: 'battery', x: mx, y: my, color: 'emerald', required: true });
        }
      }
      cx = end.x;
      cy = end.y;
      dir = turnRightDir(dir);
    }

    // Optional grand finale hazard jump right before the goal!
    let finalGoal = { x: cx, y: cy };
    const extraJumpNodes: CommandNode[] = [];
    if (isGrand) {
      const { dx, dy } = DIR_VEC[dir];
      const hx = cx + dx;
      const hy = cy + dy;
      const gx = cx + dx * 2;
      const gy = cy + dy * 2;
      if (gx > 0 && gy > 0 && gx < w - 1 && gy < h - 1 && tiles[gy][gx] === 'wall') {
        tiles[hy][hx] = 'hazard';
        tiles[gy][gx] = 'goal';
        finalGoal = { x: gx, y: gy };
        extraJumpNodes.push(mkNode('jump'));
      } else {
        tiles[cy][cx] = 'goal';
      }
    } else {
      tiles[cy][cx] = 'goal';
    }

    const fnBody: CommandNode[] = [
      mkNode('repeat_counter', {
        body: [
          mkNode('move_forward'),
          mkNode('if_object_here', {
            body: [mkNode('activate_switch'), mkNode('collect_item')],
          }),
        ],
      }),
      mkNode('turn_right'),
      mkNode('change_counter', { delta: 1 }),
    ];

    const main: CommandNode[] = [
      ...(leadStep === 1 ? [mkNode('move_forward'), mkNode('turn_right')] : []),
      mkNode('set_counter', { value: initVal }),
      mkNode('repeat_times', {
        count: legs,
        body: [mkNode('call_function', { fnName: 'expand_leg' })],
      }),
      ...extraJumpNodes,
    ];
    const ast = buildAstFromCommands(main, { expand_leg: fnBody });
    const reqExec: CodingLabBlockType[] = [
      'set_counter',
      'change_counter',
      'repeat_counter',
      'call_function',
      'if_object_here',
      'activate_switch',
      'collect_item',
      ...(extraJumpNodes.length > 0 ? (['jump'] as CodingLabBlockType[]) : []),
    ];

    return {
      title: makeDistinctTitle(ctx, isGrand ? 'Grand-Synthesis' : 'Parametric'),
      objective: isGrand
        ? 'Unite a reusable procedure, dynamic counter spiral, sensor-triggered switch & collection, locked gold vault, and final hazard jump.'
        : 'Combine a custom subroutine with an incrementing counter spiral to trigger the bridge, harvest the key, and unlock the vault.',
      learningObjective:
        'Synthesize functions, variables, nested loops, conditionals, switches, keys, and hazards into one unified algorithm.',
      archetype,
      conceptsTaught: [
        'Full-curriculum synthesis',
        'Parametric modular design',
        'State machines',
        'Extreme algorithmic optimisation',
      ],
      conceptsAssessed: ['Functions', 'Variables', 'Conditionals', 'Switches', 'Keys'],
      draft: { width: w, height: h, tiles, start, goal: finalGoal, objects },
      allowedBlocks: [
        'move_forward',
        'turn_left',
        'turn_right',
        'jump',
        'repeat_times',
        'if_object_here',
        'if_else_path_ahead',
        'activate_switch',
        'collect_item',
        'set_counter',
        'change_counter',
        'repeat_counter',
        'define_function',
        'call_function',
      ],
      requiredBlocksExecuted: reqExec,
      maxBlocks: ast.totalBlocks + 1,
      maxSteps: 85,
      referenceSolutionAst: ast,
      hints: ch >= 9 ? [] : ['Define an expand_leg function that runs Repeat Counter, interacts with objects/switches, turns right, and increments the counter.'],
    };
  }

  // capstone_switch_key_vault | capstone_loop_jump_relay | capstone_autonomous_harvester
  const isAutonomous = archetype === 'capstone_autonomous_harvester';
  if (isAutonomous) {
    // Autonomous sensor loop with switch + bridge + key + door + explicit collect!
    const swOffset = randInt(rng, 2, 3);
    const postBridge = randInt(rng, 2, 4);
    const s1 = swOffset + 1 + postBridge;
    const s2 = randInt(rng, 3, 5);
    const s3 = randInt(rng, 3, 6);
    const w = Math.max(s1, s3) + 5;
    const h = s2 + 5;
    const tiles = createFilledGrid(w, h, 'water');
    const cx = 1;
    const cy = 1;
    const objects: MazeLevelObject[] = [];

    const p1 = carveWalk(tiles, cx, cy, 'E', s1);
    objects.push({ id: 'sw_a', type: 'switch', x: cx + swOffset, y: cy, color: 'cyan', targetId: 'all' });
    tiles[cy][cx + swOffset + 1] = 'bridge';
    objects.push({ id: 'key_a', type: 'key', x: p1.x, y: cy, color: 'gold', required: true });
    const p2 = carveWalk(tiles, p1.x, cy, 'S', s2);
    objects.push({ id: 'door_a', type: 'door', x: p1.x, y: cy + 1, color: 'gold' });
    objects.push({ id: 'gem_a', type: 'gem', x: p2.x, y: p2.y, color: 'emerald', required: true });
    const p3 = carveWalk(tiles, p2.x, p2.y, 'W', s3);
    if (s3 >= 4 && rng() > 0.4) {
      objects.push({ id: 'bat_a', type: 'battery', x: p2.x - 2, y: p2.y, color: 'cyan', required: true });
    }
    tiles[p3.y][p3.x] = 'goal';

    const fnBody: CommandNode[] = [
      mkNode('if_object_here', { body: [mkNode('activate_switch'), mkNode('collect_item')] }),
      mkNode('if_else_path_ahead', {
        body: [mkNode('move_forward')],
        elseBody: [mkNode('turn_right')],
      }),
    ];
    const main: CommandNode[] = [
      mkNode('repeat_until_goal', { body: [mkNode('call_function', { fnName: 'auto_step' })] }),
    ];
    const ast = buildAstFromCommands(main, { auto_step: fnBody });
    return {
      title: makeDistinctTitle(ctx, 'Autonomous-Vault'),
      objective: 'Create a reactive function inside Repeat Until Goal that triggers switches, harvests keys/crystals, and steers autonomously.',
      learningObjective: 'Combine modular functions, If/Else steering, and object/switch sensors.',
      archetype,
      conceptsTaught: ['Autonomous system synthesis', 'Modular autonomy', 'State machines'],
      conceptsAssessed: ['Functions', 'If/else branching', 'Switches', 'Keys'],
      draft: { width: w, height: h, tiles, start: { x: 1, y: cy, dir: 'E' }, goal: p3, objects },
      allowedBlocks: [
        'move_forward',
        'turn_right',
        'turn_left',
        'activate_switch',
        'collect_item',
        'if_object_here',
        'if_else_path_ahead',
        'repeat_until_goal',
        'define_function',
        'call_function',
      ],
      requiredBlocksExecuted: ['call_function', 'if_else_path_ahead', 'activate_switch', 'collect_item'],
      maxBlocks: ast.totalBlocks + 2,
      maxSteps: 95,
      referenceSolutionAst: ast,
      hints: ['Inside your function: handle any switch or collectible underfoot first, then move forward or turn right.'],
    };
  }

  // capstone_switch_key_vault | capstone_loop_jump_relay
  // Multi-hazard jump loop -> switch -> bridge -> twin keys -> twin doors -> beacon!
  const preSteps = randInt(rng, 0, 2);
  const jumps = randInt(rng, 2, 3);
  const downLen = randInt(rng, 3, 5);
  const backLen = randInt(rng, 3, 6);
  const w3 = preSteps + jumps * 2 + 8;
  const h3 = downLen + 4;
  const t3 = createFilledGrid(w3, h3, 'water');
  const objects: MazeLevelObject[] = [];
  let x3 = 1;
  const y3 = 1;
  t3[y3][x3] = 'path';
  if (preSteps > 0) {
    const pPre = carveWalk(t3, x3, y3, 'E', preSteps);
    x3 = pPre.x;
  }
  for (let j = 0; j < jumps; j += 1) {
    t3[y3][x3 + 1] = 'hazard';
    t3[y3][x3 + 2] = 'path';
    x3 += 2;
  }
  objects.push({ id: 'sw_v', type: 'switch', x: x3, y: y3, color: 'cyan', targetId: 'all' });
  t3[y3][x3 + 1] = 'bridge';
  t3[y3][x3 + 2] = 'path';
  t3[y3][x3 + 3] = 'path';
  objects.push({ id: 'key_g', type: 'key', x: x3 + 2, y: y3, color: 'gold', required: true });
  objects.push({ id: 'key_c', type: 'key', x: x3 + 3, y: y3, color: 'crimson', required: true });
  const pDown = carveWalk(t3, x3 + 3, y3, 'S', downLen);
  objects.push({ id: 'door_g', type: 'door', x: x3 + 3, y: y3 + 1, color: 'gold' });
  const pBack = carveWalk(t3, pDown.x, pDown.y, 'W', backLen);
  objects.push({ id: 'door_c', type: 'door', x: pDown.x - 1, y: pDown.y, color: 'crimson' });
  objects.push({ id: 'gem_v', type: 'gem', x: pDown.x - 2, y: pDown.y, color: 'emerald', required: true });
  if (downLen >= 4) {
    objects.push({ id: 'bat_v', type: 'battery', x: x3 + 3, y: y3 + 3, color: 'cyan', required: true });
  }
  t3[pBack.y][pBack.x] = 'goal';

  const fnVault: CommandNode[] = [
    ...(preSteps > 0 ? [preSteps === 1 ? mkNode('move_forward') : mkNode('move_steps', { count: preSteps })] : []),
    mkNode('repeat_times', { count: jumps, body: [mkNode('jump')] }),
    mkNode('activate_switch'),
  ];
  const main: CommandNode[] = [
    mkNode('call_function', { fnName: 'breach_bridge' }),
    mkNode('move_steps', { count: 3 }),
    mkNode('turn_right'),
    mkNode('move_steps', { count: downLen }),
    mkNode('turn_right'),
    mkNode('move_steps', { count: backLen }),
  ];
  const ast = buildAstFromCommands(main, { breach_bridge: fnVault });

  return {
    title: makeDistinctTitle(ctx, 'Vault-Gauntlet'),
    objective: 'Jump the laser sequence inside a subroutine, raise the drawbridge, claim both gold and crimson keys, and unlock the twin vaults.',
    learningObjective: 'Coordinate subroutines, hazard loops, bridges, and multi-color vault keys.',
    archetype,
    conceptsTaught: ['Multi-system integration', 'Compound algorithmic control', 'Multi-key matching'],
    conceptsAssessed: ['Functions', 'Loops', 'Switches', 'Keys', 'Hazard jumping'],
    draft: { width: w3, height: h3, tiles: t3, start: { x: 1, y: y3, dir: 'E' }, goal: pBack, objects },
    allowedBlocks: [
      'move_forward',
      'move_steps',
      'jump',
      'turn_left',
      'turn_right',
      'activate_switch',
      'repeat_times',
      'define_function',
      'call_function',
    ],
    requiredBlocksExecuted: ['call_function', 'jump', 'activate_switch', 'repeat_times'],
    maxBlocks: ast.totalBlocks + 2,
    maxSteps: preSteps + jumps + downLen + backLen + 18,
    referenceSolutionAst: ast,
    hints: ['Put the Jump loop + Activate Switch in a subroutine, then claim both keys before turning through the twin doors.'],
  };
}

// ============================================================================
// Master Dispatcher & Validated Assembly Pipeline
// ============================================================================

function pickStageTypeForSlot(slotInChapter: number, tier: CurriculumTierId): StageType {
  if (tier === 'expedition') {
    const map: Record<number, StageType> = {
      1: 'applied',
      2: 'combined',
      3: 'independent',
      4: 'applied',
      5: 'combined',
      6: 'optimisation',
      7: 'independent',
      8: 'advanced',
      9: 'optimisation',
      10: 'mastery',
    };
    return map[slotInChapter] || 'independent';
  }
  if (tier === 'mastery') {
    const map: Record<number, StageType> = {
      1: 'combined',
      2: 'optimisation',
      3: 'advanced',
      4: 'optimisation',
      5: 'combined',
      6: 'advanced',
      7: 'special_mission',
      8: 'optimisation',
      9: 'advanced',
      10: 'mastery',
    };
    return map[slotInChapter] || 'advanced';
  }
  // Core Foundation: progressive guided -> independent -> mastery rhythm
  const map: Record<number, StageType> = {
    1: 'introduction',
    2: 'guided_practice',
    3: 'independent',
    4: 'applied',
    5: 'reinforcement',
    6: 'combined',
    7: 'applied',
    8: 'optimisation',
    9: 'advanced',
    10: 'mastery',
  };
  return map[slotInChapter] || 'independent';
}

function resolveAgeAndGradeBands(worldNumber: number): { ageBands: AgeBandId[]; gradeBands: string[] } {
  if (worldNumber <= 2) {
    return {
      ageBands: ['early_6_8', 'primary_9_11', 'junior_12_14', 'senior_15_18'],
      gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    };
  }
  if (worldNumber <= 5) {
    return {
      ageBands: ['primary_9_11', 'junior_12_14', 'senior_15_18'],
      gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    };
  }
  if (worldNumber <= 8) {
    return {
      ageBands: ['junior_12_14', 'senior_15_18'],
      gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    };
  }
  return {
    ageBands: ['junior_12_14', 'senior_15_18'],
    gradeBands: ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'],
  };
}

function dispatchArchetype(archetype: ChallengeArchetypeId, ctx: GenContext): RawGeneratedBlueprint {
  switch (ctx.world.worldNumber) {
    case 1:
      return genWorld1Blueprint(archetype, ctx);
    case 2:
      return genWorld2Blueprint(archetype, ctx);
    case 3:
      return genWorld3Blueprint(archetype, ctx);
    case 4:
      return genWorld4Blueprint(archetype, ctx);
    case 5:
      return genWorld5Blueprint(archetype, ctx);
    case 6:
      return genWorld6Blueprint(archetype, ctx);
    case 7:
      return genWorld7Blueprint(archetype, ctx);
    case 8:
      return genWorld8Blueprint(archetype, ctx);
    case 9:
      return genWorld9Blueprint(archetype, ctx);
    default:
      return genWorld10Blueprint(archetype, ctx);
  }
}

/**
 * Generates a single independently authored, deterministically verified v2.0 challenge
 * for a given `(world, levelNumber)` slot, ensuring:
 * - Zero canonical fingerprint collision against `existingFingerprints`
 * - Guaranteed BFS solvability AND reference AST execution pass
 * - Debugging starterWorkspace verified to fail before repair
 * - Calibrated multi-dimensional complexity score & quality-based XP reward
 */
export function generateValidatedArchetypeLevel(params: {
  world: CodingLabWorldDefinition;
  levelNumber: number;
  previousLevelId?: string;
  existingFingerprints: Set<string>;
  previousArchetype?: ChallengeArchetypeId;
  chapterLevelsSoFar?: CodingLabLevelDefinition[];
  worldLevelsSoFar?: CodingLabLevelDefinition[];
}): CodingLabLevelDefinition {
  const {
    world,
    levelNumber,
    previousLevelId,
    existingFingerprints,
    previousArchetype,
    chapterLevelsSoFar = [],
    worldLevelsSoFar = [],
  } = params;
  const chapter = getChapterForSlot(world.worldNumber, levelNumber);
  const chapterNumber = chapter?.chapterNumber ?? Math.ceil(levelNumber / 10);
  const chapterTitle = chapter?.title ?? `Chapter ${chapterNumber}`;
  const chapterId = chapter?.id ?? `w${world.worldNumber}-ch${chapterNumber}`;
  const tier = chapter?.curriculumTier || resolveCurriculumTierForSlot(levelNumber);
  const slotInChapter = ((levelNumber - 1) % 10) + 1;
  const stageType = pickStageTypeForSlot(slotInChapter, tier);
  const archetypePool = chapter?.archetypes?.length ? chapter.archetypes : (['multi_turn_maze'] as ChallengeArchetypeId[]);

  // Ensure adjacent levels rotate archetypes cleanly
  let chosenArchetype = archetypePool[(slotInChapter - 1) % archetypePool.length];
  if (previousArchetype && chosenArchetype === previousArchetype && archetypePool.length > 1) {
    chosenArchetype = archetypePool[slotInChapter % archetypePool.length];
  }

  const { ageBands, gradeBands } = resolveAgeAndGradeBands(world.worldNumber);

  const fallbackArchetypes: ChallengeArchetypeId[] =
    world.worldNumber === 1
      ? [
          'multi_turn_maze',
          'ordered_gem_harvest',
          'decoy_branch_route',
          's_curve_detour',
          'collect_and_branch',
          'l_bend_corner',
        ]
      : [
          'dual_sensor_safari',
          'autonomous_u_bend_patrol',
          'object_sensor_harvester',
          'adaptive_obstacle_loop',
          'ifelse_wall_follower',
          'multi_turn_maze',
        ];
  const extendedPool = Array.from(new Set<ChallengeArchetypeId>([...archetypePool, ...fallbackArchetypes]));

  // Try deterministic seed variants until we get a 100% unique, validated, executable challenge
  for (let attempt = 0; attempt < 160; attempt += 1) {
    const seed =
      world.worldNumber * 100003 +
      chapterNumber * 7919 +
      levelNumber * 997 +
      attempt * 31337;
    const rng = mulberry32(seed);
    const activeArchetype =
      attempt < 10
        ? chosenArchetype
        : attempt < 32
          ? archetypePool[(slotInChapter + attempt) % archetypePool.length]
          : extendedPool[(slotInChapter + attempt) % extendedPool.length];

    const raw = dispatchArchetype(activeArchetype, {
      world,
      chapterNumber,
      levelNumber,
      slotInChapter,
      stageType,
      rng,
      seedOffset: attempt,
    });

    // Apply deterministic geometric rotation & optional mirroring to maximize spatial diversity
    const turnsCW = raw.allowRotate === false ? 0 : (levelNumber + attempt * 3) % 4;
    const mirrorX = raw.allowMirror === false ? false : (levelNumber + chapterNumber + attempt) % 2 === 1;
    const transformedGrid = transformGrid(raw.draft, turnsCW, mirrorX);
    const transformedAst = mirrorX ? mirrorAst(raw.referenceSolutionAst) : raw.referenceSolutionAst;

    const globalLevelNumber = (world.worldNumber - 1) * world.totalLevelSlots + levelNumber;
    const id = `v2-w${world.worldNumber}-c${chapterNumber}-l${levelNumber}`;
    const conceptsTaught = Array.from(
      new Set([...(chapter?.conceptsIntroduced || []), ...raw.conceptsTaught])
    );
    const conceptsReinforced = Array.from(new Set(chapter?.conceptsReinforced || []));
    const concepts = Array.from(
      new Set([...conceptsTaught, ...raw.conceptsAssessed])
    );

    const refBlocks = transformedAst.totalBlocks;
    const tierMaxBlocks =
      tier === 'core_foundation'
        ? Math.max(raw.maxBlocks, refBlocks)
        : tier === 'expedition'
          ? Math.max(refBlocks + 2, Math.min(raw.maxBlocks, refBlocks + 4))
          : Math.max(refBlocks + 1, Math.min(raw.maxBlocks, refBlocks + 2));

    const tierHints =
      tier === 'core_foundation'
        ? raw.hints
        : tier === 'expedition'
          ? [
              raw.hints[0]
                ? `Expedition Transfer (${chapter?.practicalApplication || 'Applied Mission'}): ${raw.hints[0]}`
                : `Apply your strategy to ${chapter?.practicalApplication || 'this Expedition trail'} within ${tierMaxBlocks} blocks.`,
            ]
          : slotInChapter === 10
            ? []
            : [
                `Mastery Checkpoint (${chapter?.problemSolvingFocus || 'optimisation'}): Solve independently within ${tierMaxBlocks} blocks.`,
              ];

    const baseLO = raw.learningObjective.trim().replace(/\.$/, '');
    const tierLearningObjective =
      tier === 'core_foundation'
        ? raw.learningObjective
        : tier === 'expedition'
          ? `${baseLO} — transferred to ${chapter?.practicalApplication || `Expedition Ch ${chapterNumber}`} under reduced guidance.`
          : `${baseLO} — engineered independently for ${chapter?.practicalApplication || `Mastery Ch ${chapterNumber}`} with ${chapter?.problemSolvingFocus || 'optimisation'} discipline.`;

    const candidate: CodingLabLevelDefinition = {
      schemaVersion: 'game-v2',
      curriculumVersion: ACTIVE_CURRICULUM_VERSION,
      id,
      worldId: world.id,
      worldNumber: world.worldNumber,
      chapterId,
      chapterNumber,
      chapterTitle,
      levelNumber,
      globalLevelNumber,
      curriculumTier: tier,
      stageGroup: `Ch ${chapterNumber}: ${chapterTitle}`,
      stageType,
      masteryGroup: `${world.id}-ch${chapterNumber}`,
      archetype: raw.archetype,
      gameType: world.gameType,
      title: raw.title,
      objective: raw.objective,
      difficulty: 'beginner', // calibrated below by evaluateChallengeComplexity
      ageBands,
      gradeBands,
      learningObjective: tierLearningObjective,
      practicalApplication: chapter?.practicalApplication,
      independenceLevel: chapter?.independenceLevel,
      problemSolvingFocus: chapter?.problemSolvingFocus,
      concepts,
      conceptsTaught,
      conceptsReinforced,
      conceptsAssessed: raw.conceptsAssessed,
      theme: world.theme,
      defaultHero: world.defaultHero,
      gridWidth: transformedGrid.width,
      gridHeight: transformedGrid.height,
      tiles: transformedGrid.tiles,
      start: transformedGrid.start,
      goal: transformedGrid.goal,
      objects: transformedGrid.objects,
      allowedBlocks: raw.allowedBlocks,
      requiredBlocksExecuted: raw.requiredBlocksExecuted,
      maxBlocks: tierMaxBlocks,
      maxSteps: raw.maxSteps,
      starterWorkspace: raw.starterWorkspace ?? null,
      referenceSolutionAst: transformedAst,
      debuggingFaultCount: raw.debuggingFaultCount,
      hints: tierHints,
      xpReward: 60, // calibrated below from complexity
      prerequisites: previousLevelId ? [previousLevelId] : [],
      masteryRequired:
        stageType === 'mastery' &&
        (chapterNumber === 3 || chapterNumber === 6 || chapterNumber === 10 || chapterNumber === 20 || chapterNumber === 30),
      isOptional: stageType === 'reinforcement',
      published: true,
      publicationStatus: 'published',
      authoringMethod: 'procedural_archetype',
      version: 2,
    };

    const fp = computeCanonicalGameplayFingerprint(candidate);
    if (existingFingerprints.has(fp)) {
      continue;
    }

    // Enforce intra-chapter, cross-chapter, and cross-tier semantic differentiation before accepting
    candidate.canonicalFingerprint = fp;
    if (attempt < 130) {
      let tooSimilar = false;
      const relaxBoost = attempt >= 85 ? 0.05 : 0;
      const comparisonPool = worldLevelsSoFar.length > 0 ? worldLevelsSoFar : chapterLevelsSoFar;
      for (let idx = comparisonPool.length - 1; idx >= 0; idx -= 1) {
        const prev = comparisonPool[idx];
        const isAdjacent = Math.abs(prev.levelNumber - levelNumber) === 1;
        const sameChapter = prev.chapterNumber === chapterNumber;
        const sameArchetype = prev.archetype === candidate.archetype;
        const sameDims = prev.gridWidth === candidate.gridWidth && prev.gridHeight === candidate.gridHeight;
        if (!isAdjacent && !sameChapter && !sameArchetype && !sameDims) {
          continue;
        }
        const prevTier = prev.curriculumTier || resolveCurriculumTierForSlot(prev.levelNumber);
        const isCrossTier = prevTier !== tier;
        const limit = (isAdjacent ? 0.80 : isCrossTier ? 0.78 : 0.82) + relaxBoost;
        if (computeChallengeSimilarity(candidate, prev).score >= limit) {
          tooSimilar = true;
          break;
        }
      }
      if (tooSimilar) {
        continue;
      }
    }

    // Verify deterministic execution of reference solution
    const refExec = executeCodingLabProgram(candidate, transformedAst);
    if (!refExec.passed) {
      continue;
    }

    // Verify debugging starter workspace genuinely fails before repair
    if (candidate.starterWorkspace) {
      const brokenExec = executeCodingLabProgram(candidate, candidate.starterWorkspace);
      if (brokenExec.passed) {
        continue;
      }
    }

    // Verify BFS structural validation & extract topology metrics
    const solvability = validateChallengeDefinition(candidate);
    if (!solvability.valid || !solvability.solvable) {
      continue;
    }

    // Calibrate multi-dimensional complexity and quality-based XP reward
    const complexity = evaluateChallengeComplexity(candidate, solvability.metrics);
    candidate.complexity = complexity;
    candidate.complexityScore = complexity.score;
    candidate.difficulty = complexity.tier;
    candidate.canonicalFingerprint = fp;
    candidate.xpReward = calculateCalibratedXpReward(complexity, {
      conceptCount: concepts.length,
      masteryRequired: candidate.masteryRequired,
      stageType: candidate.stageType,
    });

    existingFingerprints.add(fp);
    return candidate;
  }

  throw new Error(
    `Failed to generate a unique validated challenge for World ${world.worldNumber} Level ${levelNumber}.`
  );
}
