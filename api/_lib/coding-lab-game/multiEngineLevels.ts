/**
 * Multi-Engine Deterministic Curriculum Builders for Jaystarbliss Coding Lab 3.0.
 *
 * Generates genuinely playable, structurally unique, deterministically verified
 * levels across all specialized gameplay engines:
 *   - World 2: Skybound Rescue (`navigation` + Bird Rescue canopy flight, twigs, chicks & nest)
 *   - World 3: Rocket Frontier (`flight` — orbital thrust, boost, fuel cells, altitude bands, docking pad)
 *   - World 4: Pattern Planet (`pattern` — color/shape brush, cursor stamping, mirror symmetry & loops)
 *   - World 5: Builder's Bay (`construction` — crane placement, grounded pillars, beams, decks & load tests)
 *   - World 7: Factory Frontier (`automation` — conveyors, color sensors, assembly processing & sorting bins)
 *   - World 8: Function City (`automation` — reusable factory subroutines & modular sorting pipelines)
 *   - World 9: Debugging District (multi-engine broken starter code across navigation, flight, pattern, construction & automation)
 *   - World 10: Creator Universe (`arcade` Acts 1–3 + `creator` Game Creator Studio Acts 4–5)
 */

import type {
  ActPhaseId,
  AgeBandId,
  ArcadeEngineConfig,
  ArcadeInputEvent,
  ArcadeKeyDirection,
  AutomationEngineConfig,
  BirdRescueConfig,
  CardinalDirection,
  CodingLabBlockType,
  CodingLabLevelDefinition,
  CodingLabWorldDefinition,
  CommandNode,
  CompiledProgramAst,
  ConstructionEngineConfig,
  ConstructionPartSpec,
  CreatorEngineConfig,
  CreatorSystemRequirement,
  FactoryItemColor,
  FlightEngineConfig,
  MazeLevelObject,
  MazeTileType,
  MilestoneKind,
  PatternCellSpec,
  PatternColorId,
  PatternEngineConfig,
  PatternShapeId,
  StageType,
} from './types.ts';
import { getChapterForSlot, LEVELS_PER_CHAPTER, resolveCurriculumTierForSlot } from './chapters.ts';
import { calculateCalibratedXpReward, evaluateChallengeComplexity } from './complexity.ts';
import { computeCanonicalGameplayFingerprint, computeChallengeSimilarity } from './validator.ts';
import { ACTIVE_CURRICULUM_RELEASE_ID } from './releases.ts';

const ALL_AGES: AgeBandId[] = ['early_6_8', 'primary_9_11', 'junior_12_14', 'senior_15_18'];
const PRIMARY_UP: AgeBandId[] = ['primary_9_11', 'junior_12_14', 'senior_15_18'];
const JUNIOR_UP: AgeBandId[] = ['junior_12_14', 'senior_15_18'];

/** 5-Act Metadata & Milestone Assignment for every 300-level world (60 levels per Act). */
export const WORLD_ACT_TITLES: Record<number, [string, string, string, string, string]> = {
  1: [
    'Act 1: First Steps & Commands',
    'Act 2: Turns & Crystal Trails',
    'Act 3: Step Compression & Detours',
    'Act 4: Terrace Route Planning',
    'Act 5: Launchpad Mastery Showcase',
  ],
  2: [
    'Act 1: Canopy Takeoff & Swoops',
    'Act 2: Winding River Rescues',
    'Act 3: Multi-Twig Nest Building',
    'Act 4: Storm-Ridge Chick Rescue',
    'Act 5: Skybound Sanctuary Finale',
  ],
  3: [
    'Act 1: Orbital Ignition & Thrust',
    'Act 2: Asteroid Slalom & Steering',
    'Act 3: Altitude Bands & Refueling',
    'Act 4: Boost-Ring Relay Loops',
    'Act 5: Deep-Space Docking Mastery',
  ],
  4: [
    'Act 1: Brush Strokes & Color Rows',
    'Act 2: Repeating Mosaic Borders',
    'Act 3: Mirror Symmetry Gardens',
    'Act 4: Nested Loop Tapestries',
    'Act 5: Prism Planet Masterworks',
  ],
  5: [
    'Act 1: Grounded Piers & Supports',
    'Act 2: Canyon Bridge Spans',
    'Act 3: Reinforced Shelter Walls',
    'Act 4: Looped Multi-Span Viaducts',
    'Act 5: Bay Harbor Mega-Bridge',
  ],
  6: [
    'Act 1: Sensor Trails & Corner Checks',
    'Act 2: If/Else Canopy Steering',
    'Act 3: Object-Sensing Harvesters',
    'Act 4: Multi-Sensor Decision Trees',
    'Act 5: Autonomous Wilds Expedition',
  ],
  7: [
    'Act 1: Conveyor Belt Fundamentals',
    'Act 2: Color Sensor Branching',
    'Act 3: Assembly Processing Loops',
    'Act 4: High-Speed Batch Counters',
    'Act 5: Zero-Misroute Factory Line',
  ],
  8: [
    'Act 1: Naming Reusable Routines',
    'Act 2: Modular Sort & Process Calls',
    'Act 3: Looped Assembly Subroutines',
    'Act 4: Counter-Driven Pipelines',
    'Act 5: Function City Grand Factory',
  ],
  9: [
    'Act 1: Tracing Navigation & Turn Bugs',
    'Act 2: Flight Fuel & Altitude Repairs',
    'Act 3: Pattern & Bridge Blueprint Fixes',
    'Act 4: Factory Sensor & Loop Diagnostics',
    'Act 5: Multi-Engine Systems Recovery',
  ],
  10: [
    'Act 1: Arcade Controls & Coin Scoring',
    'Act 2: Hazards, Lives & Win Rules',
    'Act 3: Multi-Hazard Arcade Arenas',
    'Act 4: Game Creator Studio Prototypes',
    'Act 5: Creator Universe World Showcase',
  ],
};

export function resolveActIndex(levelNumber: number): 1 | 2 | 3 | 4 | 5 {
  const actIdx = Math.min(4, Math.max(0, Math.floor((levelNumber - 1) / 60)));
  return (actIdx + 1) as 1 | 2 | 3 | 4 | 5;
}

export function resolveActAndMilestone(worldNumber: number, levelNumber: number): {
  actNumber: 1 | 2 | 3 | 4 | 5;
  actTitle: string;
  actPhase: ActPhaseId;
  milestoneKind?: MilestoneKind;
  stageType: StageType;
} {
  const actNumber = resolveActIndex(levelNumber);
  const actIdx = actNumber - 1;
  const posInAct60 = ((levelNumber - 1) % 60) + 1;
  const posInBlock20 = ((levelNumber - 1) % 20) + 1;
  const tier = resolveCurriculumTierForSlot(levelNumber);
  const actTitle = (WORLD_ACT_TITLES[worldNumber] || WORLD_ACT_TITLES[1])[actIdx];

  let milestoneKind: MilestoneKind | undefined;
  if (levelNumber === 300) {
    milestoneKind = 'world_showcase';
  } else if (levelNumber % 60 === 0) {
    milestoneKind = 'major_build';
  } else if (levelNumber % 20 === 0) {
    milestoneKind = 'mini_build';
  }

  // World-tailored and tier-adapted Act phase cadence (eliminating identical 20-level loops across worlds & tiers)
  let actPhase: ActPhaseId;
  if (posInAct60 === 60 || posInBlock20 === 20) {
    actPhase = 'act_finale';
  } else if (worldNumber === 9) {
    // Debugging District: trace -> experiment -> test_improve -> combine -> build
    if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 4 ? 'discover' : posInBlock20 <= 10 ? 'test_improve' : posInBlock20 <= 15 ? 'experiment' : 'combine';
    } else if (tier === 'expedition') {
      actPhase = posInBlock20 <= 5 ? 'experiment' : posInBlock20 <= 12 ? 'test_improve' : posInBlock20 <= 16 ? 'combine' : 'build';
    } else {
      actPhase = posInBlock20 <= 6 ? 'test_improve' : posInBlock20 <= 13 ? 'combine' : 'build';
    }
  } else if (worldNumber === 10) {
    // Creator Universe: arcade wiring early -> build-test-iterate heavy in Creator Studio (181..300)
    if (levelNumber > 180) {
      actPhase = posInBlock20 <= 4 ? 'combine' : posInBlock20 <= 12 ? 'build' : 'test_improve';
    } else if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 4 ? 'discover' : posInBlock20 <= 9 ? 'experiment' : posInBlock20 <= 14 ? 'build' : 'test_improve';
    } else {
      actPhase = posInBlock20 <= 5 ? 'combine' : posInBlock20 <= 13 ? 'build' : 'test_improve';
    }
  } else if (worldNumber === 3 || worldNumber === 4) {
    // Iterative & Pattern Worlds: rapid discovery -> pattern combination -> compression testing
    if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 3 ? 'discover' : posInBlock20 <= 8 ? 'experiment' : posInBlock20 <= 14 ? 'combine' : posInBlock20 <= 17 ? 'build' : 'test_improve';
    } else if (tier === 'expedition') {
      actPhase = posInBlock20 <= 6 ? 'experiment' : posInBlock20 <= 12 ? 'combine' : posInBlock20 <= 16 ? 'build' : 'test_improve';
    } else {
      actPhase = posInBlock20 <= 6 ? 'combine' : posInBlock20 <= 13 ? 'build' : 'test_improve';
    }
  } else if (worldNumber === 5 || worldNumber === 6) {
    // Structural & Reactive Worlds: build-verify and conditional-combine cycles
    if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 4 ? 'discover' : posInBlock20 <= 9 ? 'experiment' : posInBlock20 <= 14 ? 'build' : posInBlock20 <= 17 ? 'combine' : 'test_improve';
    } else if (tier === 'expedition') {
      actPhase = posInBlock20 <= 5 ? 'experiment' : posInBlock20 <= 11 ? 'combine' : posInBlock20 <= 16 ? 'build' : 'test_improve';
    } else {
      actPhase = posInBlock20 <= 5 ? 'combine' : posInBlock20 <= 12 ? 'build' : 'test_improve';
    }
  } else if (worldNumber === 7 || worldNumber === 8) {
    // State & Modular Worlds: stateful build & DRY refactor cycles
    if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 3 ? 'discover' : posInBlock20 <= 8 ? 'experiment' : posInBlock20 <= 13 ? 'build' : posInBlock20 <= 17 ? 'combine' : 'test_improve';
    } else if (tier === 'expedition') {
      actPhase = posInBlock20 <= 5 ? 'combine' : posInBlock20 <= 12 ? 'build' : 'test_improve';
    } else {
      actPhase = posInBlock20 <= 7 ? 'build' : posInBlock20 <= 14 ? 'test_improve' : 'combine';
    }
  } else {
    // Worlds 1 & 2 (Sequential & Directional Navigation): strong guided discovery in Foundation, transfer in Expedition, synthesis in Mastery
    if (tier === 'core_foundation') {
      actPhase = posInBlock20 <= 5 ? 'discover' : posInBlock20 <= 10 ? 'experiment' : posInBlock20 <= 14 ? 'combine' : posInBlock20 <= 17 ? 'build' : 'test_improve';
    } else if (tier === 'expedition') {
      actPhase = posInBlock20 <= 5 ? 'experiment' : posInBlock20 <= 11 ? 'combine' : posInBlock20 <= 16 ? 'build' : 'test_improve';
    } else {
      actPhase = posInBlock20 <= 6 ? 'combine' : posInBlock20 <= 13 ? 'build' : 'test_improve';
    }
  }

  // Tier-aware stageType so Expedition and Mastery genuinely advance cognitive & independence demands
  let stageType: StageType;
  if (actPhase === 'act_finale' || milestoneKind) {
    stageType = 'mastery';
  } else if (tier === 'core_foundation') {
    stageType =
      actPhase === 'discover'
        ? posInBlock20 <= 2
          ? 'introduction'
          : 'guided_practice'
        : actPhase === 'experiment'
          ? 'guided_practice'
          : actPhase === 'combine'
            ? 'reinforcement'
            : actPhase === 'build'
              ? 'independent'
              : 'optimisation';
  } else if (tier === 'expedition') {
    stageType =
      actPhase === 'experiment'
        ? 'applied'
        : actPhase === 'combine'
          ? 'combined'
          : actPhase === 'build'
            ? 'independent'
            : 'optimisation';
  } else {
    stageType =
      actPhase === 'combine'
        ? 'combined'
        : actPhase === 'build'
          ? posInAct60 >= 45
            ? 'special_mission'
            : 'advanced'
          : 'optimisation';
  }

  return { actNumber, actTitle, actPhase, milestoneKind, stageType };
}

/** Deterministic PRNG (Mulberry32) so every level builds identically across client & server. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

let nodeUid = 0;
function makeNode(
  type: CodingLabBlockType,
  extra?: Partial<Omit<CommandNode, 'id' | 'type'>>
): CommandNode {
  nodeUid += 1;
  return { id: `me_${nodeUid}`, type, ...(extra || {}) };
}

function countAstMetrics(
  main: CommandNode[],
  functions: Record<string, CommandNode[]> = {}
): CompiledProgramAst {
  const blocksPresent: Record<string, number> = {};
  let totalBlocks = 0;

  const walk = (nodes: CommandNode[]) => {
    for (const n of nodes) {
      totalBlocks += 1;
      blocksPresent[n.type] = (blocksPresent[n.type] || 0) + 1;
      if (n.body) walk(n.body);
      if (n.elseBody) walk(n.elseBody);
    }
  };
  walk(main);
  for (const fnName of Object.keys(functions)) {
    totalBlocks += 1;
    blocksPresent.define_function = (blocksPresent.define_function || 0) + 1;
    walk(functions[fnName]);
  }

  return {
    schemaVersion: 'game-v2',
    main,
    functions,
    totalBlocks,
    blocksPresent,
    unknownBlocks: [],
    disallowedBlocks: [],
  };
}

/** Converts a simple AST into a valid Blockly JSON workspace (used for Debugging starter workspaces). */
function astNodesToBlocklyWorkspace(nodes: CommandNode[]): Record<string, unknown> {
  const convertNode = (node: CommandNode, nextNode?: Record<string, unknown>): Record<string, unknown> => {
    const fields: Record<string, unknown> = {};
    if (node.count !== undefined) {
      if (node.type === 'repeat_times') fields.TIMES = node.count;
      else if (node.type === 'move_steps' || node.type === 'move_cursor' || node.type === 'move_crane') fields.STEPS = node.count;
    }
    if (node.direction) fields.DIR = node.direction;
    if (node.color) fields.COLOR = node.color;
    if (node.shape) fields.SHAPE = node.shape;
    if (node.binName) fields.BIN = node.binName;
    if (node.altitudeDelta !== undefined) fields.ALT_DIR = node.altitudeDelta >= 0 ? 'UP' : 'DOWN';
    if (node.value !== undefined) {
      if (node.type === 'set_win_score') fields.SCORE = node.value;
      else fields.VALUE = node.value;
    }
    if (node.delta !== undefined) fields.DELTA = node.delta;
    if (node.keyName) fields.KEY = node.keyName;

    const inputs: Record<string, unknown> = {};
    if (node.body && node.body.length > 0) {
      inputs.DO = { block: buildChain(node.body) };
    }
    if (node.elseBody && node.elseBody.length > 0) {
      inputs.ELSE = { block: buildChain(node.elseBody) };
    }

    return {
      type: `jb_${node.type}`,
      id: `dbg_${node.id}`,
      ...(Object.keys(fields).length > 0 ? { fields } : {}),
      ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
      ...(nextNode ? { next: { block: nextNode } } : {}),
    };
  };

  const buildChain = (list: CommandNode[]): Record<string, unknown> | undefined => {
    let acc: Record<string, unknown> | undefined;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      acc = convertNode(list[i], acc);
    }
    return acc;
  };

  const first = buildChain(nodes);
  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'dbg_when_run',
          x: 28,
          y: 28,
          ...(first ? { next: { block: first } } : {}),
        },
      ],
    },
  };
}

function makeFlatTiles(w: number, h: number, fill: MazeTileType = 'path'): MazeTileType[][] {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function finalizeSpecializedLevel(params: {
  world: CodingLabWorldDefinition;
  levelNumber: number;
  id: string;
  authoringMethod: 'handcrafted' | 'procedural_archetype';
  title: string;
  objective: string;
  learningObjective: string;
  concepts: string[];
  engineType: CodingLabLevelDefinition['engineType'];
  gridWidth: number;
  gridHeight: number;
  tiles: MazeTileType[][];
  start: { x: number; y: number; dir: CardinalDirection };
  goal: { x: number; y: number };
  objects?: MazeLevelObject[];
  allowedBlocks: CodingLabBlockType[];
  requiredBlocksPresent?: CodingLabBlockType[];
  requiredBlocksExecuted?: CodingLabBlockType[];
  maxBlocks: number;
  maxSteps: number;
  hints: string[];
  referenceSolutionAst: CompiledProgramAst;
  starterWorkspace?: Record<string, unknown> | null;
  debuggingFaultCount?: number;
  previousLevelId?: string;
  birdRescueConfig?: BirdRescueConfig;
  flightConfig?: FlightEngineConfig;
  patternConfig?: PatternEngineConfig;
  constructionConfig?: ConstructionEngineConfig;
  automationConfig?: AutomationEngineConfig;
  arcadeConfig?: ArcadeEngineConfig;
  creatorConfig?: CreatorEngineConfig;
  archetype: CodingLabLevelDefinition['archetype'];
  ageBands?: AgeBandId[];
}): CodingLabLevelDefinition {
  const chNum = Math.ceil(params.levelNumber / LEVELS_PER_CHAPTER);
  const chapter = getChapterForSlot(params.world.worldNumber, params.levelNumber);
  const actMeta = resolveActAndMilestone(params.world.worldNumber, params.levelNumber);
  const tier = chapter?.curriculumTier || resolveCurriculumTierForSlot(params.levelNumber);

  // Calibrate instruction budgets by tier while ALWAYS guaranteeing the reference AST passes cleanly
  const refBlocks = params.referenceSolutionAst.totalBlocks;
  const tierMaxBlocks =
    tier === 'core_foundation'
      ? Math.max(params.maxBlocks, refBlocks)
      : tier === 'expedition'
        ? Math.max(refBlocks + 2, Math.min(params.maxBlocks, refBlocks + 4))
        : Math.max(refBlocks + 1, Math.min(params.maxBlocks, refBlocks + 2));

  // Calibrate guidance scaffolding by tier so students progressively earn true independence
  const tierHints =
    tier === 'core_foundation'
      ? params.hints
      : tier === 'expedition'
        ? [
            params.hints[0]
              ? `Expedition Transfer (${chapter?.practicalApplication || 'Applied Mission'}): ${params.hints[0]}`
              : `Apply prior skills to ${chapter?.practicalApplication || 'this mission'} within ${tierMaxBlocks} blocks.`,
          ]
        : actMeta.milestoneKind || params.levelNumber % 10 === 0
          ? []
          : [
              `Mastery Checkpoint (${chapter?.problemSolvingFocus || 'synthesis'}): Verify invariants and keep your solution within ${tierMaxBlocks} blocks.`,
            ];

  // Differentiate learningObjective cleanly by tier + practical application without repeating verbatim across tiers
  const baseObjective = params.learningObjective.trim().replace(/\.$/, '');
  const tierLearningObjective =
    tier === 'core_foundation'
      ? params.learningObjective
      : tier === 'expedition'
        ? `${baseObjective} — transferred to ${chapter?.practicalApplication || `Expedition Ch ${chNum}`} under tighter constraints.`
        : `${baseObjective} — engineered independently for ${chapter?.practicalApplication || `Mastery Ch ${chNum}`} with ${chapter?.problemSolvingFocus || 'synthesis'} discipline.`;

  const conceptsTaught = Array.from(
    new Set([...(chapter?.conceptsIntroduced || []), ...params.concepts.slice(0, 2)])
  );
  const conceptsReinforced = Array.from(new Set(chapter?.conceptsReinforced || []));
  const combinedConcepts = Array.from(
    new Set([...conceptsTaught, ...params.concepts])
  );

  const draft: CodingLabLevelDefinition = {
    schemaVersion: 'game-v2',
    curriculumVersion: 'v2.0-progressive',
    id: params.id,
    worldId: params.world.id,
    worldNumber: params.world.worldNumber,
    levelNumber: params.levelNumber,
    globalLevelNumber: (params.world.worldNumber - 1) * 300 + params.levelNumber,
    curriculumTier: tier,
    chapterId: chapter?.id || `w${params.world.worldNumber}-ch${chNum}`,
    chapterNumber: chNum,
    chapterTitle: chapter?.title || actMeta.actTitle,
    actNumber: actMeta.actNumber,
    actTitle: actMeta.actTitle,
    actPhase: actMeta.actPhase,
    milestoneKind: actMeta.milestoneKind,
    updatedInRelease: ACTIVE_CURRICULUM_RELEASE_ID,
    stageGroup: `Act ${actMeta.actNumber} · Ch ${chNum}: ${chapter?.title || actMeta.actTitle}`,
    stageType: actMeta.stageType,
    masteryGroup: `w${params.world.worldNumber}_act_${actMeta.actNumber}`,
    gameType: params.world.gameType,
    engineType: params.engineType,
    archetype: params.archetype,
    title: params.title,
    objective: params.objective,
    difficulty: 'builder',
    ageBands: params.ageBands || PRIMARY_UP,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    learningObjective: tierLearningObjective,
    practicalApplication: chapter?.practicalApplication,
    independenceLevel: chapter?.independenceLevel,
    problemSolvingFocus: chapter?.problemSolvingFocus,
    concepts: combinedConcepts,
    conceptsTaught,
    conceptsReinforced,
    conceptsAssessed: combinedConcepts,
    theme: params.world.theme,
    defaultHero: params.world.defaultHero,
    gridWidth: params.gridWidth,
    gridHeight: params.gridHeight,
    tiles: params.tiles,
    start: params.start,
    goal: params.goal,
    objects: params.objects || [],
    allowedBlocks: params.allowedBlocks,
    requiredBlocksPresent: params.requiredBlocksPresent || [],
    requiredBlocksExecuted: params.requiredBlocksExecuted || [],
    maxBlocks: tierMaxBlocks,
    maxSteps: params.maxSteps,
    starterWorkspace: params.starterWorkspace ?? null,
    debuggingFaultCount: params.debuggingFaultCount,
    hints: tierHints,
    xpReward: 100,
    prerequisites: params.previousLevelId ? [params.previousLevelId] : [],
    masteryRequired: actMeta.actPhase === 'act_finale' || Boolean(actMeta.milestoneKind),
    published: true,
    publicationStatus: 'published',
    authoringMethod: params.authoringMethod,
    referenceSolutionAst: params.referenceSolutionAst,
    birdRescueConfig: params.birdRescueConfig,
    flightConfig: params.flightConfig,
    patternConfig: params.patternConfig,
    constructionConfig: params.constructionConfig,
    automationConfig: params.automationConfig,
    arcadeConfig: params.arcadeConfig,
    creatorConfig: params.creatorConfig,
    legacyEquivalentIds: [params.id],
    version: 3,
  };

  const complexity = evaluateChallengeComplexity(draft);
  const xpReward = calculateCalibratedXpReward(complexity, {
    conceptCount: combinedConcepts.length,
    masteryRequired: draft.masteryRequired,
    stageType: draft.stageType,
  });
  const canonicalFingerprint = computeCanonicalGameplayFingerprint(draft);

  return {
    ...draft,
    complexity,
    complexityScore: complexity.score,
    difficulty: complexity.tier,
    xpReward,
    canonicalFingerprint,
  };
}

// ============================================================================
// WORLD 2 — SKYBOUND RESCUE (Engine 1 + Bird Flight & Nest Delivery)
// ============================================================================

const BIRD_MISSION_PREFIXES = [
  'Canopy Glide', 'Sunbeam Swoop', 'River Twig Run', 'Nesting Ridge',
  'Breeze Flight', 'Treetop Drift', 'Cedar Crossing', 'Hollow Rescue',
  'Feather Loop', 'Sanctuary Return',
];

function buildBirdRescueLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32(20000 + levelNumber * 197 + levelNumber * levelNumber * 13 + variantSalt * 31337);
  const act = resolveActIndex(levelNumber);
  const tier = resolveCurriculumTierForSlot(levelNumber);

  // Genuine tier-differentiated canopy flight geometry:
  // Core (1..100): 2-leg L-shape flights; Expedition (101..200): 3-leg Z-shape canopy flights; Mastery (201..300): 3-leg multi-waypoint loop flights
  const w =
    tier === 'core_foundation'
      ? 6 + Math.floor(rng() * 4) // 6..9
      : tier === 'expedition'
        ? 8 + Math.floor(rng() * 4) // 8..11
        : 9 + Math.floor(rng() * 4); // 9..12
  const h =
    tier === 'core_foundation'
      ? 5 + Math.floor(rng() * 3) // 5..7
      : tier === 'expedition'
        ? 6 + Math.floor(rng() * 3) // 6..8
        : 7 + Math.floor(rng() * 3); // 7..9
  const tiles = makeFlatTiles(w, h, 'water');

  const isThreeLeg = tier !== 'core_foundation';
  const startTop = rng() > 0.5;
  const startX = Math.floor(rng() * Math.min(3, Math.max(1, w - 5)));
  const startY = startTop ? 1 + Math.floor(rng() * Math.max(1, Math.min(2, h - 4))) : h - 2 - Math.floor(rng() * Math.max(1, Math.min(2, h - 4)));
  const vertDir = startTop ? 1 : -1;

  const availX = w - 1 - startX;
  const leg1 = isThreeLeg
    ? Math.max(2, Math.min(Math.floor(availX / 2), 2 + Math.floor(rng() * 3)))
    : Math.max(2, Math.min(availX - 1, 2 + Math.floor(rng() * Math.max(2, availX - 2))));
  const cornerX = startX + leg1;

  const maxVert = vertDir > 0 ? h - 2 - startY : startY - 1;
  const leg2 = Math.max(2, Math.min(maxVert, 2 + Math.floor(rng() * Math.max(1, maxVert - 1))));
  const midY = startY + vertDir * leg2;

  const availLeg3 = w - 1 - cornerX;
  const leg3 = isThreeLeg && availLeg3 >= 2 ? Math.max(2, Math.min(availLeg3, 2 + Math.floor(rng() * Math.max(1, availLeg3 - 1)))) : 0;
  const goalX = cornerX + leg3;
  const goalY = midY;

  // Track flight corridor so landmarks never overlap perches or route
  const corridor = new Set<string>();
  for (let x = startX; x <= cornerX; x++) corridor.add(`${x},${startY}`);
  for (let s = 0; s <= leg2; s++) corridor.add(`${cornerX},${startY + vertDir * s}`);
  for (let x = cornerX; x <= goalX; x++) corridor.add(`${x},${midY}`);

  tiles[startY][startX] = 'path';
  tiles[startY][cornerX] = 'path';
  if (leg3 > 0) tiles[midY][cornerX] = 'path';
  tiles[goalY][goalX] = 'goal';

  // Deterministic unique canopy landmarks off the flight corridor
  const safeWallSlots: Array<[number, number]> = [];
  for (let wy = 0; wy < h; wy++) {
    for (let wx = 0; wx < w; wx++) {
      if (!corridor.has(`${wx},${wy}`)) {
        safeWallSlots.push([wx, wy]);
      }
    }
  }
  const wallCount = Math.min(safeWallSlots.length, 3 + Math.floor(rng() * 5));
  for (let i = 0; i < wallCount; i++) {
    const pick = Math.floor(rng() * safeWallSlots.length);
    const [wx, wy] = safeWallSlots.splice(pick, 1)[0];
    tiles[wy][wx] = 'wall';
  }

  const objects: MazeLevelObject[] = [];
  const twig1X = startX + Math.max(1, Math.min(leg1 - 1, 1 + Math.floor(rng() * Math.max(1, leg1 - 1))));
  tiles[startY][twig1X] = 'path';
  objects.push({ id: `twig_${levelNumber}_1`, type: 'twig', x: twig1X, y: startY, required: true });
  let twigsRequired = 1;

  const hasChick = tier !== 'core_foundation' || act >= 2 || levelNumber % 2 === 0;
  const chickStep = Math.max(1, Math.min(leg2 - 1, 1 + Math.floor(rng() * Math.max(1, leg2 - 1))));
  const chickY = startY + vertDir * chickStep;
  let chicksRequired = 0;
  if (hasChick && (cornerX !== goalX || chickY !== goalY)) {
    tiles[chickY][cornerX] = 'path';
    objects.push({ id: `chick_${levelNumber}_1`, type: 'chick', x: cornerX, y: chickY, required: true });
    chicksRequired = 1;
  }

  let twig2X = -1;
  if (leg3 >= 2 && (tier === 'mastery' || rng() > 0.35)) {
    twig2X = cornerX + Math.max(1, Math.min(leg3 - 1, 1 + Math.floor(rng() * Math.max(1, leg3 - 1))));
    tiles[midY][twig2X] = 'path';
    objects.push({ id: `twig_${levelNumber}_2`, type: 'twig', x: twig2X, y: midY, required: true });
    twigsRequired += 1;
  }
  objects.push({ id: `nest_${levelNumber}`, type: 'nest', x: goalX, y: goalY, required: false });

  // Build exact deterministic reference solution
  const nodes: CommandNode[] = [];
  const startDirIdx = Math.floor(rng() * 4);
  const startDir: CardinalDirection = startDirIdx === 1 ? 'N' : startDirIdx === 3 ? 'S' : startDirIdx === 2 ? 'W' : 'E';
  if (startDir === 'N') nodes.push(makeNode('turn_right'));
  if (startDir === 'S') nodes.push(makeNode('turn_left'));
  if (startDir === 'W') {
    nodes.push(makeNode('turn_right'));
    nodes.push(makeNode('turn_right'));
  }

  const pushFlyRun = (steps: number, allowLoop: boolean) => {
    if (steps <= 0) return;
    if (allowLoop && steps >= 2) {
      nodes.push(makeNode('repeat_times', { count: steps, body: [makeNode('fly_forward')] }));
    } else {
      for (let i = 0; i < steps; i++) nodes.push(makeNode('fly_forward'));
    }
  };

  const useLoopInAst = tier === 'mastery' || (tier === 'expedition' && (levelNumber + variantSalt) % 2 === 0);
  // Leg 1: startX -> twig1X -> cornerX
  pushFlyRun(twig1X - startX, useLoopInAst && twig1X - startX >= 2);
  nodes.push(makeNode('swoop_collect'));
  pushFlyRun(cornerX - twig1X, useLoopInAst && cornerX - twig1X >= 2);

  // Turn toward midY
  nodes.push(makeNode(vertDir > 0 ? 'turn_right' : 'turn_left'));

  // Leg 2: startY -> (chickY) -> midY
  if (chicksRequired > 0) {
    pushFlyRun(chickStep, useLoopInAst && chickStep >= 2);
    nodes.push(makeNode('swoop_collect'));
    pushFlyRun(leg2 - chickStep, useLoopInAst && leg2 - chickStep >= 2);
  } else {
    pushFlyRun(leg2, useLoopInAst && leg2 >= 2);
  }

  // Leg 3 (Expedition / Mastery Z-flight): turn back East toward sanctuary nest
  if (leg3 > 0) {
    nodes.push(makeNode(vertDir > 0 ? 'turn_left' : 'turn_right'));
    if (twig2X > 0) {
      pushFlyRun(twig2X - cornerX, useLoopInAst && twig2X - cornerX >= 2);
      nodes.push(makeNode('swoop_collect'));
      pushFlyRun(goalX - twig2X, useLoopInAst && goalX - twig2X >= 2);
    } else {
      pushFlyRun(leg3, useLoopInAst && leg3 >= 2);
    }
  }
  nodes.push(makeNode('deliver_nest'));

  const refAst = countAstMetrics(nodes);
  const usedRepeat = Boolean(refAst.blocksPresent.repeat_times);
  const allowedBlocks: CodingLabBlockType[] =
    usedRepeat || act >= 3 || tier !== 'core_foundation'
      ? ['fly_forward', 'swoop_collect', 'deliver_nest', 'turn_left', 'turn_right', 'repeat_times']
      : ['fly_forward', 'swoop_collect', 'deliver_nest', 'turn_left', 'turn_right'];

  const birdArchetypes: Array<CodingLabLevelDefinition['archetype']> = [
    'ravine_leap_collector',
    'cardinal_orientation_turn',
    'collect_and_branch',
    'counted_corridor_loop',
  ];
  const birdLearningObjectives = [
    'Align sky-bird headings and soar cleanly across canopy river gaps to gather nest twigs.',
    'Coordinate mid-flight turns and swoop pickups before returning to the sanctuary nest.',
    'Plan multi-leg aerial rescues collecting both nest twigs and stranded chicks safely.',
    'Combine precise bird flight vectors with loop-ready canopy paths for nest delivery.',
  ];
  const birdVarIdx = (levelNumber + act * 3 + variantSalt) % 4;
  const requiredBlocksExecuted: CodingLabBlockType[] = ['fly_forward', 'swoop_collect', 'deliver_nest'];
  if (usedRepeat && tier === 'mastery') requiredBlocksExecuted.push('repeat_times');

  const prefix = BIRD_MISSION_PREFIXES[(levelNumber - 1 + variantSalt) % BIRD_MISSION_PREFIXES.length];
  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title: `${prefix} ${levelNumber}`,
    objective:
      leg3 > 0
        ? `Plot a 3-leg canopy rescue from (${startX}, ${startY}), swoop for ${twigsRequired} twig(s)${chicksRequired ? ' and the stranded chick' : ''}, and deliver safely to the nest at (${goalX}, ${goalY}).`
        : hasChick
          ? `Fly from (${startX}, ${startY}) over the canopy river, swoop to gather the twig and lost chick, then deliver them to the sanctuary nest at (${goalX}, ${goalY}).`
          : `Fly from (${startX}, ${startY}) over the sunlit water gap, swoop down for the twig, and deliver it to the sanctuary nest at (${goalX}, ${goalY}).`,
    learningObjective: birdLearningObjectives[birdVarIdx],
    concepts:
      tier === 'mastery'
        ? ['Multi-waypoint flight', 'Loop compression', 'Sanctuary nest delivery']
        : tier === 'expedition'
          ? ['3-leg aerial routing', 'Swoop & rescue', 'Heading transfer']
          : hasChick
            ? ['Flight sequencing', 'Swoop & rescue', 'Nest delivery']
            : ['Flight sequencing', 'Orientation', 'Nest delivery'],
    engineType: 'navigation',
    archetype: birdArchetypes[birdVarIdx],
    gridWidth: w,
    gridHeight: h,
    tiles,
    start: { x: startX, y: startY, dir: startDir },
    goal: { x: goalX, y: goalY },
    objects,
    allowedBlocks,
    requiredBlocksExecuted,
    maxBlocks: refAst.totalBlocks + 4,
    maxSteps: Math.max(24, refAst.totalBlocks * 2 + 12),
    hints: [
      'Use Fly Forward to soar safely over water gaps between tree perches.',
      'Run Swoop & Collect when directly above a twig or lost chick, then Deliver to Nest at the sanctuary.',
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    birdRescueConfig: {
      twigsRequired,
      chicksRequired,
      nestCoord: { x: goalX, y: goalY },
      requireNestDelivery: true,
    },
    ageBands: ALL_AGES,
  });
}

// ============================================================================
// WORLD 3 — ROCKET FRONTIER (Engine 2: Flight & Space)
// ============================================================================

const FLIGHT_PREFIXES = [
  'Orbital Launch', 'Starlight Slalom', 'Nebula Drift', 'Fuel Cell Relay',
  'Altitude Climb', 'Meteor Corridor', 'Comet Vector', 'Boost Ring Dash',
  'Lunar Approach', 'Docking Mastery',
];

function buildFlightLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32(30000 + levelNumber * 239 + levelNumber * levelNumber * 7 + variantSalt * 3571);
  const act = resolveActIndex(levelNumber);
  const tier = resolveCurriculumTierForSlot(levelNumber);
  const w =
    tier === 'core_foundation'
      ? 6 + Math.floor(rng() * 4) // 6..9
      : tier === 'expedition'
        ? 7 + Math.floor(rng() * 4) // 7..10
        : 8 + Math.floor(rng() * 4); // 8..11
  const h =
    tier === 'core_foundation'
      ? 5 + Math.floor(rng() * 3) // 5..7
      : 6 + Math.floor(rng() * 3); // 6..8
  const tiles = makeFlatTiles(w, h, 'path');

  const startX = Math.floor(rng() * Math.min(2, Math.max(1, w - 5)));
  const startY = Math.floor(rng() * h);
  const dyStep =
    tier === 'core_foundation' && act === 1
      ? 0
      : rng() < 0.25 && tier === 'core_foundation'
        ? 0
        : rng() > 0.5
          ? 1
          : -1;
  const maxDyMag = Math.max(1, Math.min(3, dyStep > 0 ? h - 1 - startY : startY));
  const dyMag = dyStep === 0 ? 0 : 1 + Math.floor(rng() * maxDyMag);
  const clampedTargetY = Math.max(0, Math.min(h - 1, startY + dyStep * dyMag));
  const maxLegX = w - 1 - startX;
  const legX = Math.max(3, Math.min(maxLegX, 3 + Math.floor(rng() * Math.max(1, maxLegX - 2))));
  const targetX = startX + legX;

  const startAltitude = 1;
  const needsAltitudeShift = tier !== 'core_foundation' || act >= 2 || levelNumber % 3 === 0;
  const targetAltitude = needsAltitudeShift ? 1 + Math.floor(rng() * 3) : 1;

  const fuelCells: FlightEngineConfig['fuelCells'] = [];
  const boostRings: FlightEngineConfig['boostRings'] = [];
  const asteroids: FlightEngineConfig['asteroids'] = [];

  const nodes: CommandNode[] = [];
  const visited = new Set<string>([`${startX},${startY}`]);

  // If we need to jump over an asteroid at altitude 1, climb first!
  const midX = startX + Math.max(1, Math.floor(legX / 2));
  const useAltitudeDodge = needsAltitudeShift && legX >= 3;
  let curAlt = startAltitude;

  if (useAltitudeDodge) {
    asteroids.push({ id: `ast_${levelNumber}_mid`, x: midX, y: startY, altitude: 1 });
    nodes.push(makeNode('change_altitude', { altitudeDelta: 1 }));
    curAlt = 2;
  }

  // Place a fuel cell or boost ring along the east corridor
  const fuelX = Math.max(startX + 1, midX - (useAltitudeDodge ? 1 : 0));
  const needsRefuel = tier !== 'core_foundation' || act >= 2 || levelNumber % 2 === 1;
  if (needsRefuel && fuelX > startX && fuelX < targetX) {
    fuelCells.push({ id: `fc_${levelNumber}_1`, x: fuelX, y: startY, amount: 4 + Math.floor(rng() * 4) });
  }
  if ((tier !== 'core_foundation' || act >= 3) && legX >= 4 && fuelX + 1 < targetX) {
    boostRings.push({ id: `br_${levelNumber}_1`, x: fuelX + 1, y: startY });
  }

  // Move east along startY (Mastery & Expedition compress straight runs cleanly with repeat_times!)
  const useLoop =
    (tier === 'mastery' && legX >= 3) ||
    (act >= 3 && !needsRefuel && legX >= 3);
  if (useLoop && (!needsRefuel || fuelX <= startX || fuelX >= targetX)) {
    nodes.push(makeNode('repeat_times', { count: legX, body: [makeNode('thrust_forward')] }));
    for (let x = startX + 1; x <= targetX; x++) visited.add(`${x},${startY}`);
  } else if (useLoop && needsRefuel && fuelX > startX && fuelX < targetX) {
    const preFuel = fuelX - startX;
    const postFuel = targetX - fuelX;
    if (preFuel >= 2) {
      nodes.push(makeNode('repeat_times', { count: preFuel, body: [makeNode('thrust_forward')] }));
    } else {
      for (let i = 0; i < preFuel; i++) nodes.push(makeNode('thrust_forward'));
    }
    nodes.push(makeNode('refuel_cell'));
    if (postFuel >= 2) {
      nodes.push(makeNode('repeat_times', { count: postFuel, body: [makeNode('thrust_forward')] }));
    } else {
      for (let i = 0; i < postFuel; i++) nodes.push(makeNode('thrust_forward'));
    }
    for (let x = startX + 1; x <= targetX; x++) visited.add(`${x},${startY}`);
  } else {
    for (let x = startX + 1; x <= targetX; x++) {
      nodes.push(makeNode('thrust_forward'));
      visited.add(`${x},${startY}`);
      if (needsRefuel && x === fuelX) {
        nodes.push(makeNode('refuel_cell'));
      }
    }
  }

  // Turn toward clampedTargetY if needed
  const dy = clampedTargetY - startY;
  if (dy !== 0) {
    nodes.push(makeNode(dy > 0 ? 'steer_right' : 'steer_left'));
    const stepY = dy > 0 ? 1 : -1;
    if (tier === 'mastery' && Math.abs(dy) >= 2) {
      nodes.push(makeNode('repeat_times', { count: Math.abs(dy), body: [makeNode('thrust_forward')] }));
    } else {
      for (let i = 1; i <= Math.abs(dy); i++) {
        nodes.push(makeNode('thrust_forward'));
      }
    }
    for (let i = 1; i <= Math.abs(dy); i++) {
      visited.add(`${targetX},${startY + i * stepY}`);
    }
  }

  // Match target altitude before landing
  while (curAlt < targetAltitude) {
    nodes.push(makeNode('change_altitude', { altitudeDelta: 1 }));
    curAlt += 1;
  }
  while (curAlt > targetAltitude) {
    nodes.push(makeNode('change_altitude', { altitudeDelta: -1 }));
    curAlt -= 1;
  }

  nodes.push(makeNode('land_pad'));

  // Add flanking asteroids off the safe trajectory so every orbital sector is visually & structurally distinct
  for (let i = 0; i < 3 + Math.floor(rng() * 5); i++) {
    const ax = Math.floor(rng() * w);
    const ay = Math.floor(rng() * h);
    if (!visited.has(`${ax},${ay}`) && !asteroids.some((a) => a.x === ax && a.y === ay)) {
      asteroids.push({ id: `ast_${levelNumber}_${i}`, x: ax, y: ay, altitude: 1 + ((i + levelNumber + variantSalt) % 3) });
    }
  }

  const refAst = countAstMetrics(nodes);
  const totalFuelNeeded = legX + Math.abs(dy) + (useAltitudeDodge ? 1 : 0) + Math.abs(targetAltitude - (useAltitudeDodge ? 2 : startAltitude)) + 2;
  const startingFuel = needsRefuel ? Math.max(4, totalFuelNeeded - 2) : totalFuelNeeded + 2 + (levelNumber % 2);
  const maxFuel = startingFuel + 6;

  const requiredBlocksExecuted: CodingLabBlockType[] = ['thrust_forward', 'land_pad'];
  if (needsRefuel && fuelCells.length > 0) requiredBlocksExecuted.push('refuel_cell');
  if (useAltitudeDodge || targetAltitude !== startAltitude) requiredBlocksExecuted.push('change_altitude');
  if (refAst.blocksPresent.repeat_times) requiredBlocksExecuted.push('repeat_times');

  const allowedBlocks: CodingLabBlockType[] = [
    'thrust_forward',
    'boost_thrust',
    'steer_left',
    'steer_right',
    'change_altitude',
    'refuel_cell',
    'land_pad',
    'repeat_times',
  ];

  const flightArchetypes: Array<CodingLabLevelDefinition['archetype']> = [
    'counted_corridor_loop',
    'hurdle_jump_loop',
    'collect_and_branch',
    'sensor_detour_decision',
  ];
  const flightLearningObjectives = [
    'Pilot rocket trajectories with precise thrust sequencing and pad touchdown.',
    'Climb across altitude layers to clear asteroid belts before landing.',
    'Balance onboard fuel cells and boost rings along curved orbital paths.',
    'Compress straight flight legs into counted loops while matching docking bands.',
  ];
  const variantIdx = (levelNumber + act + variantSalt) % 4;

  const prefix = FLIGHT_PREFIXES[(levelNumber - 1 + variantSalt) % FLIGHT_PREFIXES.length];
  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title: `${prefix} ${levelNumber}`,
    objective: useAltitudeDodge
      ? `Climb over the asteroid belt, collect orbital fuel, align with Band ${targetAltitude}, and land on the docking pad at (${targetX}, ${clampedTargetY}).`
      : `Pilot Star Rocket to docking pad (${targetX}, ${clampedTargetY}) at Band ${targetAltitude} while managing fuel and avoiding asteroids.`,
    learningObjective: flightLearningObjectives[variantIdx],
    concepts: useAltitudeDodge
      ? ['Flight loops', 'Altitude bands', 'Fuel management']
      : ['Spaceflight navigation', 'Fuel efficiency', 'Docking'],
    engineType: 'flight',
    archetype: refAst.blocksPresent.repeat_times ? 'counted_corridor_loop' : flightArchetypes[variantIdx],
    gridWidth: w,
    gridHeight: h,
    tiles,
    start: { x: startX, y: startY, dir: 'E' },
    goal: { x: targetX, y: clampedTargetY },
    allowedBlocks,
    requiredBlocksExecuted,
    maxBlocks: refAst.totalBlocks + 4,
    maxSteps: Math.max(24, refAst.totalBlocks * 2 + 12),
    hints: [
      'Thrust Forward moves 1 sector and uses 1 fuel. Collect glowing fuel cells with Refuel Cell.',
      `Finish directly over the docking pad at Altitude Band ${targetAltitude} and run Land on Pad!`,
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    flightConfig: {
      startingFuel,
      maxFuel,
      startAltitude,
      targetAltitude,
      targetPad: { x: targetX, y: clampedTargetY },
      fuelCells,
      boostRings,
      asteroids,
    },
    ageBands: ALL_AGES,
  });
}

// ============================================================================
// WORLD 4 — PATTERN PLANET (Engine 3: Pattern & Matching)
// ============================================================================

const PATTERN_COLORS: PatternColorId[] = ['coral', 'sky', 'gold', 'mint', 'violet'];
const PATTERN_SHAPES: PatternShapeId[] = ['square', 'circle', 'star', 'diamond'];
const PATTERN_PREFIXES = [
  'Mosaic Ribbon', 'Prism Row', 'Crystal Crest', 'Mirror Wings',
  'Symmetry Tile', 'Starlight Band', 'Radiant Frame', 'Tapestry Loop',
  'Chroma Grid', 'Prism Masterwork',
];

function buildPatternLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32(40000 + levelNumber * 263 + levelNumber * levelNumber * 17 + variantSalt * 4099);
  const act = resolveActIndex(levelNumber);
  const boardW = 5 + Math.floor(rng() * 4); // 5..8
  const boardH = 5 + Math.floor(rng() * 3); // 5..7
  const tiles = makeFlatTiles(boardW, boardH, 'path');

  // Distinct deterministic palette triple (c1, c2, c3) & shapes (s1, s2, s3)
  const colorStart = Math.floor(rng() * PATTERN_COLORS.length);
  const colorStepA = 1 + Math.floor(rng() * (PATTERN_COLORS.length - 1));
  const colorStepB = 1 + ((colorStepA + Math.floor(rng() * 2)) % (PATTERN_COLORS.length - 1));
  const c1 = PATTERN_COLORS[colorStart];
  const c2 = PATTERN_COLORS[(colorStart + colorStepA) % PATTERN_COLORS.length];
  const c3 = PATTERN_COLORS[(colorStart + colorStepB + 1) % PATTERN_COLORS.length];

  const shapeStart = Math.floor(rng() * PATTERN_SHAPES.length);
  const s1 = PATTERN_SHAPES[shapeStart];
  const s2 = PATTERN_SHAPES[(shapeStart + 1 + Math.floor(rng() * 3)) % PATTERN_SHAPES.length];
  const s3 = PATTERN_SHAPES[(shapeStart + 2 + Math.floor(rng() * 2)) % PATTERN_SHAPES.length];

  const useMirror = act >= 3 || levelNumber % 3 === 0;
  const symmetryRule: PatternEngineConfig['symmetryRule'] = useMirror
    ? levelNumber % 2 === 0
      ? 'mirror_x'
      : 'mirror_y'
    : 'none';

  const targetMap = new Map<string, PatternCellSpec>();
  const nodes: CommandNode[] = [];
  const maxStartX = useMirror
    ? Math.max(0, Math.min(2, Math.floor(boardW / 2) - 1))
    : Math.max(0, boardW - 5);
  const maxStartY = Math.max(0, boardH - 4);
  const startX = maxStartX > 0 ? Math.floor(rng() * (maxStartX + 1)) : 0;
  const startY = maxStartY > 0 ? Math.floor(rng() * (maxStartY + 1)) : 0;

  let cx = startX;
  let cy = startY;

  const recordStamp = (color: PatternColorId, shape: PatternShapeId, mirror: boolean) => {
    targetMap.set(`${cx},${cy}`, { x: cx, y: cy, color, shape });
    if (mirror) {
      const mx = symmetryRule === 'mirror_y' ? cx : boardW - 1 - cx;
      const my = symmetryRule === 'mirror_y' ? boardH - 1 - cy : cy;
      targetMap.set(`${mx},${my}`, { x: mx, y: my, color, shape });
    }
  };

  if (useMirror) {
    // Symmetric mosaic crest using mirror_stamp with varied stride, accent crest, and optional corner wing
    const stepDir: CardinalDirection = symmetryRule === 'mirror_x' ? 'S' : 'E';
    const dx = stepDir === 'E' ? 1 : 0;
    const dy = stepDir === 'S' ? 1 : 0;
    const maxRun = stepDir === 'E' ? boardW - 1 - cx : boardH - 1 - cy;
    const steps = Math.max(2, Math.min(maxRun, 2 + Math.floor(rng() * 2)));

    nodes.push(makeNode('set_brush_color', { color: c1, shape: s1 }));
    nodes.push(makeNode('mirror_stamp'));
    recordStamp(c1, s1, true);

    if (act >= 4) {
      nodes.push(
        makeNode('repeat_times', {
          count: steps,
          body: [
            makeNode('move_cursor', { direction: stepDir, count: 1 }),
            makeNode('set_brush_color', { color: c2, shape: s2 }),
            makeNode('mirror_stamp'),
          ],
        })
      );
      for (let i = 0; i < steps; i++) {
        cx += dx;
        cy += dy;
        recordStamp(c2, s2, true);
      }
    } else {
      for (let i = 0; i < steps; i++) {
        nodes.push(makeNode('move_cursor', { direction: stepDir, count: 1 }));
        cx += dx;
        cy += dy;
        const col = i % 2 === 0 ? c2 : c3;
        const shp = i % 2 === 0 ? s2 : s3;
        nodes.push(makeNode('set_brush_color', { color: col, shape: shp }));
        nodes.push(makeNode('mirror_stamp'));
        recordStamp(col, shp, true);
      }
    }

    // Optional perpendicular accent wing for unique crest silhouette
    const wingDir: CardinalDirection = stepDir === 'S' ? 'E' : 'S';
    const wingDx = wingDir === 'E' ? 1 : 0;
    const wingDy = wingDir === 'S' ? 1 : 0;
    const wingAvail = wingDir === 'E' ? boardW - 1 - cx : boardH - 1 - cy;
    const wingLen = Math.min(wingAvail, 1 + Math.floor(rng() * 2));
    if (wingLen >= 1 && rng() > 0.25) {
      for (let wStep = 0; wStep < wingLen; wStep++) {
        nodes.push(makeNode('move_cursor', { direction: wingDir, count: 1 }));
        cx += wingDx;
        cy += wingDy;
        const wCol = wStep === 0 ? c3 : c1;
        const wShp = wStep === 0 ? s3 : s1;
        nodes.push(makeNode('set_brush_color', { color: wCol, shape: wShp }));
        nodes.push(makeNode('mirror_stamp'));
        recordStamp(wCol, wShp, true);
      }
    }
  } else {
    // Repeating alternating color/shape mosaic strip + varied corner/tail accent
    const pairs = 2;
    nodes.push(
      makeNode('repeat_times', {
        count: pairs,
        body: [
          makeNode('set_brush_color', { color: c1, shape: s1 }),
          makeNode('stamp_tile'),
          makeNode('move_cursor', { direction: 'E', count: 1 }),
          makeNode('set_brush_color', { color: c2, shape: s2 }),
          makeNode('stamp_tile'),
          makeNode('move_cursor', { direction: 'E', count: 1 }),
        ],
      })
    );
    for (let i = 0; i < pairs; i++) {
      recordStamp(c1, s1, false);
      cx += 1;
      recordStamp(c2, s2, false);
      cx += 1;
    }
    const tailLen = Math.min(boardH - 1 - cy, 1 + Math.floor(rng() * 3));
    if (tailLen >= 1) {
      nodes.push(makeNode('set_brush_color', { color: c3, shape: s3 }));
      nodes.push(makeNode('stamp_tile'));
      recordStamp(c3, s3, false);
      for (let t = 0; t < tailLen; t++) {
        nodes.push(makeNode('move_cursor', { direction: 'S', count: 1 }));
        cy += 1;
        const tCol = t % 2 === 0 ? c1 : c2;
        const tShp = t % 2 === 0 ? s2 : s3;
        nodes.push(makeNode('set_brush_color', { color: tCol, shape: tShp }));
        nodes.push(makeNode('stamp_tile'));
        recordStamp(tCol, tShp, false);
      }
      if (cx > 0 && rng() > 0.4) {
        nodes.push(makeNode('move_cursor', { direction: 'W', count: 1 }));
        cx -= 1;
        nodes.push(makeNode('set_brush_color', { color: c3, shape: s1 }));
        nodes.push(makeNode('stamp_tile'));
        recordStamp(c3, s1, false);
      }
    }
  }

  const refAst = countAstMetrics(nodes);
  const targetCells = Array.from(targetMap.values());

  const requiredBlocksExecuted: CodingLabBlockType[] = ['set_brush_color'];
  if (useMirror) requiredBlocksExecuted.push('mirror_stamp');
  else requiredBlocksExecuted.push('stamp_tile', 'repeat_times');

  const prefix = PATTERN_PREFIXES[(levelNumber - 1) % PATTERN_PREFIXES.length];
  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title: `${prefix} ${levelNumber}`,
    objective: useMirror
      ? `Recreate the symmetric ${symmetryRule === 'mirror_x' ? 'left-right' : 'top-bottom'} mosaic blueprint using Mirror Stamp and your brush palette.`
      : `Stamp the alternating ${c1} and ${c2} pattern across the mosaic board with a compact loop.`,
    learningObjective: 'Translate visual color, shape, and symmetry patterns into repeating algorithmic commands.',
    concepts: useMirror ? ['Symmetry rules', 'Pattern loops', 'Color/shape state'] : ['Pattern recognition', 'Repeating loops', 'Brush state'],
    engineType: 'pattern',
    archetype: useMirror ? 'nested_square_circuit' : 'zigzag_relay_pattern',
    gridWidth: boardW,
    gridHeight: boardH,
    tiles,
    start: { x: startX, y: startY, dir: 'E' },
    goal: { x: Math.min(boardW - 1, cx), y: Math.min(boardH - 1, cy) },
    allowedBlocks: [
      'set_brush_color',
      'stamp_tile',
      'mirror_stamp',
      'move_cursor',
      'repeat_times',
    ],
    requiredBlocksExecuted,
    maxBlocks: refAst.totalBlocks + 4,
    maxSteps: Math.max(32, targetCells.length * 4 + 12),
    hints: [
      'Set your brush color and shape first, then stamp the tile or mirror-stamp across the symmetry axis.',
      'Check the glowing ghost blueprint on the 3D mosaic board to match every target tile.',
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    patternConfig: {
      boardWidth: boardW,
      boardHeight: boardH,
      targetCells,
      paletteColors: PATTERN_COLORS,
      paletteShapes: PATTERN_SHAPES,
      symmetryRule,
      matchThresholdPercent: 100,
    },
    ageBands: ALL_AGES,
  });
}

// ============================================================================
// WORLD 5 — BUILDER'S BAY (Engine 4: Construction & Structural Engineering)
// ============================================================================

const BUILDER_PREFIXES = [
  'Harbor Pier', 'Canyon Span', 'Steel Viaduct', 'Coastal Shelter',
  'Truss Bridge', 'Twin-Pillar Deck', 'Crane Tower', 'Bay Causeway',
  'Anchor Arch', 'Mega-Bridge',
];

function buildConstructionLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32(50000 + levelNumber * 317 + levelNumber * levelNumber * 19 + variantSalt * 5237);
  const act = resolveActIndex(levelNumber);
  const tier = resolveCurriculumTierForSlot(levelNumber);

  // Genuine tier-differentiated engineering:
  // Core (1..100): single-chasm coastal bridges; Expedition (101..200): wide reinforced spans + loop decks + trusses;
  // Mastery (201..300): double-chasm 3-pier viaducts & multi-story watchtowers
  const isDoubleChasm = tier === 'mastery';
  const siteWidth =
    tier === 'core_foundation'
      ? 5 + Math.floor(rng() * 4) // 5..8
      : tier === 'expedition'
        ? 7 + Math.floor(rng() * 4) // 7..10
        : 8 + Math.floor(rng() * 4); // 8..11
  const siteHeight =
    tier === 'core_foundation'
      ? 3 + Math.floor(rng() * 2) // 3..4
      : tier === 'expedition'
        ? 4 + Math.floor(rng() * 2) // 4..5
        : 4 + Math.floor(rng() * 3); // 4..6
  const tiles = makeFlatTiles(siteWidth, siteHeight, 'path');

  const hazardKind: 'water' | 'gap' = rng() > 0.5 ? 'water' : 'gap';
  const terrainProfile: Array<'ground' | 'gap' | 'water'> = Array.from({ length: siteWidth }, () => 'ground');

  const targets: ConstructionPartSpec[] = [];
  const nodes: CommandNode[] = [];
  const placedKeys = new Set<string>();

  let leftPillarX = 0;
  let midPillarX = -1;
  let rightPillarX = siteWidth - 1;
  let clampedGapLen = 1;

  if (isDoubleChasm && siteWidth >= 8) {
    // Two distinct chasms separated by a grounded center island pier!
    const gap1Start = 1 + Math.floor(rng() * Math.max(1, siteWidth - 7));
    const gap1Len = 1 + (rng() > 0.45 && gap1Start + 5 < siteWidth ? 1 : 0);
    midPillarX = gap1Start + gap1Len;
    const gap2Start = midPillarX + 1;
    const gap2Len = Math.min(2, Math.max(1, siteWidth - gap2Start - 1));
    for (let x = gap1Start; x < gap1Start + gap1Len; x++) terrainProfile[x] = hazardKind;
    for (let x = gap2Start; x < gap2Start + gap2Len; x++) terrainProfile[x] = hazardKind === 'water' ? 'gap' : 'water';
    leftPillarX = gap1Start - 1;
    rightPillarX = gap2Start + gap2Len;
    clampedGapLen = gap1Len + gap2Len;
  } else {
    const maxGapLen = tier === 'expedition' ? Math.min(3, siteWidth - 3) : Math.min(2, siteWidth - 3);
    clampedGapLen = tier === 'expedition' ? Math.max(2, Math.min(maxGapLen, 2 + Math.floor(rng() * 2))) : 1 + Math.floor(rng() * maxGapLen);
    const maxGapStart = Math.max(1, siteWidth - clampedGapLen - 1);
    const gapStart = 1 + Math.floor(rng() * maxGapStart);
    for (let x = gapStart; x < gapStart + clampedGapLen; x++) terrainProfile[x] = hazardKind;
    leftPillarX = gapStart - 1;
    rightPillarX = gapStart + clampedGapLen;
  }

  const deckY = 1;
  const spanDist = rightPillarX - leftPillarX;
  const styleVariant = Math.floor(rng() * 6);
  const startOnRight = rng() > 0.5;
  const startX = startOnRight ? rightPillarX : leftPillarX;
  const otherX = startOnRight ? leftPillarX : rightPillarX;
  const towardOther: CardinalDirection = startOnRight ? 'W' : 'E';
  const backToStart: CardinalDirection = startOnRight ? 'E' : 'W';
  const spanPart: ConstructionPartSpec['part'] = (levelNumber + styleVariant + variantSalt) % 2 === 0 ? 'beam' : 'deck';
  const spanBlock: CodingLabBlockType = spanPart === 'beam' ? 'place_beam' : 'place_deck';

  let cx = startX;
  let cy = 0;
  const moveCraneTo = (tx: number, ty: number) => {
    while (tx !== cx) {
      const dir: CardinalDirection = tx > cx ? 'E' : 'W';
      const step = Math.min(8, Math.abs(tx - cx));
      nodes.push(makeNode('move_crane', { direction: dir, count: step }));
      cx += tx > cx ? step : -step;
    }
    while (ty !== cy) {
      const dir: CardinalDirection = ty > cy ? 'N' : 'S';
      const step = Math.min(8, Math.abs(ty - cy));
      nodes.push(makeNode('move_crane', { direction: dir, count: step }));
      cy += ty > cy ? step : -step;
    }
  };
  const placeHere = (part: ConstructionPartSpec['part']) => {
    const key = `${cx},${cy}`;
    if (!placedKeys.has(key)) {
      placedKeys.add(key);
      targets.push({ x: cx, y: cy, part });
    }
    const blk: CodingLabBlockType =
      part === 'pillar'
        ? 'place_pillar'
        : part === 'beam'
          ? 'place_beam'
          : part === 'deck'
            ? 'place_deck'
            : 'place_wall';
    nodes.push(makeNode(blk));
  };

  // 1. Anchor grounded pillars on all banks (and center island pier for Mastery double-chasm viaducts)
  placeHere('pillar');
  if (midPillarX >= 0) {
    moveCraneTo(midPillarX, 0);
    placeHere('pillar');
  }
  moveCraneTo(otherX, 0);
  placeHere('pillar');

  const extraPierX =
    midPillarX < 0 && leftPillarX > 0 && styleVariant >= 4
      ? 0
      : midPillarX < 0 && rightPillarX < siteWidth - 1 && styleVariant === 3
        ? siteWidth - 1
        : -1;
  if (extraPierX >= 0 && terrainProfile[extraPierX] === 'ground') {
    moveCraneTo(extraPierX, 0);
    placeHere('pillar');
    moveCraneTo(otherX, 0);
  }

  // 2. Lift crane to deck layer y=1 and span across all chasms
  moveCraneTo(otherX, deckY);
  placeHere('deck');

  const useLoopSpan = tier !== 'core_foundation' || (act >= 3 && spanDist >= 2 && (levelNumber % 3 !== 0));
  if (useLoopSpan) {
    nodes.push(
      makeNode('repeat_times', {
        count: spanDist,
        body: [
          makeNode('move_crane', { direction: backToStart, count: 1 }),
          makeNode(spanBlock),
        ],
      })
    );
    const stepX = backToStart === 'E' ? 1 : -1;
    for (let s = 1; s <= spanDist; s++) {
      cx += stepX;
      const key = `${cx},${deckY}`;
      if (!placedKeys.has(key)) {
        placedKeys.add(key);
        targets.push({ x: cx, y: deckY, part: spanPart });
      }
    }
  } else {
    const stepX = backToStart === 'E' ? 1 : -1;
    for (let s = 1; s <= spanDist; s++) {
      nodes.push(makeNode('move_crane', { direction: backToStart, count: 1 }));
      cx += stepX;
      const p = s === spanDist ? 'deck' : spanPart;
      const key = `${cx},${deckY}`;
      if (!placedKeys.has(key)) {
        placedKeys.add(key);
        targets.push({ x: cx, y: deckY, part: p });
      }
      nodes.push(makeNode(p === 'deck' ? 'place_deck' : spanBlock));
    }
  }

  // 3. Superstructure architecture variant on layers y=2 (and y=3 for tall Expedition/Mastery sites)
  if (styleVariant === 1 && siteHeight >= 3) {
    moveCraneTo(leftPillarX, 2);
    placeHere('wall');
  } else if (styleVariant === 2 && siteHeight >= 3) {
    moveCraneTo(rightPillarX, 2);
    placeHere('wall');
  } else if (styleVariant === 3 && siteHeight >= 3) {
    moveCraneTo(leftPillarX, 2);
    placeHere('wall');
    moveCraneTo(rightPillarX, 2);
    placeHere('wall');
  } else if (styleVariant === 4 && siteHeight >= 3) {
    moveCraneTo(leftPillarX, 2);
    placeHere('wall');
    moveCraneTo(leftPillarX + 1, 2);
    placeHere('beam');
  } else if (styleVariant === 5 && siteHeight >= 3) {
    moveCraneTo(rightPillarX, 2);
    placeHere('wall');
    if (siteHeight >= 4) {
      moveCraneTo(rightPillarX, 3);
      placeHere('wall');
    } else {
      moveCraneTo(rightPillarX - 1, 2);
      placeHere('beam');
    }
  }

  // Additional central mast/truss on Mastery double-chasm viaducts
  if (midPillarX >= 0 && siteHeight >= 3) {
    moveCraneTo(midPillarX, 2);
    placeHere('wall');
    if (siteHeight >= 4 && rng() > 0.35) {
      moveCraneTo(midPillarX, 3);
      placeHere('beam');
    }
  }

  // 4. Run structural load test!
  nodes.push(makeNode('run_load_test'));

  const refAst = countAstMetrics(nodes);
  const loadWeight = (tier === 'mastery' ? 35 : tier === 'expedition' ? 22 : 10) + act * 5 + Math.floor(rng() * 17);
  const budgetParts = targets.length + (tier === 'mastery' ? 1 : 2 + Math.floor(rng() * 3));
  const prefix = BUILDER_PREFIXES[(levelNumber - 1 + variantSalt) % BUILDER_PREFIXES.length];

  const buildArchetypes: Array<CodingLabLevelDefinition['archetype']> = [
    'switch_bridge_crossing',
    'counted_corridor_loop',
    'nested_square_circuit',
    'key_door_dependency',
    'modular_factory_pipeline',
    'capstone_grand_algorithm',
  ];
  const buildLearningObjectives = [
    'Anchor dual ground piers and assemble a load-bearing bridge deck across a coastal bay.',
    'Combine grounded pillars with a left-bank windbreak parapet and verify structural safety.',
    'Reinforce the eastern abutment tower while spanning steel girders over open water.',
    'Balance twin harbor guard-walls over a multi-pier bridge span for heavy cargo.',
    'Construct an overhead cantilever truss beam supported by grounded columns.',
    'Stack multi-story harbor watchtower segments and certify stability under load.',
  ];
  const reqExec: CodingLabBlockType[] = ['place_pillar', 'run_load_test'];
  if (styleVariant >= 1 || midPillarX >= 0) reqExec.push('place_wall');
  if (useLoopSpan) reqExec.push('repeat_times');
  if (spanPart === 'beam' || styleVariant === 4 || (midPillarX >= 0 && siteHeight >= 4 && refAst.blocksPresent.place_beam)) {
    reqExec.push('place_beam');
  }

  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title: `${prefix} ${levelNumber}`,
    objective:
      midPillarX >= 0
        ? `Engineer a double-chasm viaduct with 3 grounded piers (including central island pier at x=${midPillarX}), assemble all ${targets.length} structural parts, and pass the ${loadWeight}t Load Test.`
        : `Anchor ${extraPierX >= 0 ? 'three' : 'twin'} grounded pillars around the ${clampedGapLen}-tile ${hazardKind}, complete the ${styleVariant >= 1 ? 'reinforced ' : ''}span (${targets.length} parts), and pass the ${loadWeight}t Load Test.`,
    learningObjective: buildLearningObjectives[styleVariant],
    concepts:
      midPillarX >= 0
        ? ['Double-chasm viaducts', 'Multi-pier load transfer', 'Looped structural assembly']
        : styleVariant >= 3
          ? ['Structural dependencies', 'Multi-layer reinforcement', 'Load verification']
          : ['Structural sequencing', 'Grounded supports', 'Load testing'],
    engineType: 'construction',
    archetype: buildArchetypes[styleVariant],
    gridWidth: siteWidth,
    gridHeight: siteHeight,
    tiles,
    start: { x: startX, y: 0, dir: towardOther },
    goal: { x: cx, y: cy },
    allowedBlocks: [
      'move_crane',
      'place_pillar',
      'place_beam',
      'place_deck',
      'place_wall',
      'run_load_test',
      'repeat_times',
    ],
    requiredBlocksExecuted: Array.from(new Set(reqExec)),
    maxBlocks: refAst.totalBlocks + 4,
    maxSteps: Math.max(36, refAst.totalBlocks * 2 + 18),
    hints: [
      'Always anchor pillars on solid ground tiles (y = 0) before placing upper beams, bridge decks, or walls.',
      'Finish every Builder’s Bay mission with the Run Load Test block to certify your bridge!',
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    constructionConfig: {
      siteWidth,
      siteHeight,
      terrainProfile,
      targets,
      requiredSpan: spanDist,
      budgetParts,
      loadWeight,
      requireLoadTest: true,
    },
    ageBands: PRIMARY_UP,
  });
}

// ============================================================================
// WORLD 7 & WORLD 8 — FACTORY FRONTIER & FUNCTION CITY (Engine 5: Automation)
// ============================================================================

const FACTORY_COLORS: FactoryItemColor[] = ['red', 'blue', 'green', 'gold'];
const FACTORY_KINDS: Array<'crate' | 'chip' | 'battery' | 'parcel'> = ['crate', 'chip', 'battery', 'parcel'];

function buildAutomationLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  useFunctionsWorld: boolean,
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32((useFunctionsWorld ? 80000 : 70000) + levelNumber * 277 + levelNumber * levelNumber * 11 + variantSalt * 6133);
  const act = resolveActIndex(levelNumber);

  // Pick 2 or 3 active colors for this factory batch
  const useThreeColors = act >= 3 || (useFunctionsWorld && act >= 2) || levelNumber % 4 === 0;
  const offset = (levelNumber + act) % FACTORY_COLORS.length;
  const colA = FACTORY_COLORS[offset];
  const colB = FACTORY_COLORS[(offset + 1 + (levelNumber % 2)) % FACTORY_COLORS.length];
  const colC = FACTORY_COLORS.find((c) => c !== colA && c !== colB) || FACTORY_COLORS[(offset + 2) % FACTORY_COLORS.length];
  const activeColors = useThreeColors ? [colA, colB, colC] : [colA, colB];

  const batchSize = Math.min(7, 3 + ((levelNumber + act) % 5));
  const requireProcessing = act >= 2 || useFunctionsWorld || levelNumber % 3 === 0;
  const beltLength = 5 + ((levelNumber + act * 2) % 5); // 5..9
  const gridH = 3 + (levelNumber % 3); // 3..5
  const beltRowY = 1 + (levelNumber % Math.max(1, gridH - 2));
  const spawnQueue: AutomationEngineConfig['spawnQueue'] = [];
  for (let i = 0; i < batchSize; i++) {
    const color = activeColors[(i + levelNumber + Math.floor(rng() * activeColors.length)) % activeColors.length];
    const kind = FACTORY_KINDS[(levelNumber * 3 + i) % FACTORY_KINDS.length];
    spawnQueue.push({
      id: `pkg_${levelNumber}_${i + 1}`,
      color,
      kind,
      needsProcessing: requireProcessing,
    });
  }

  // Build sorting body for one conveyor item
  const sortOneItemNodes: CommandNode[] = [makeNode('advance_belt')];
  if (requireProcessing) {
    sortOneItemNodes.push(makeNode('process_item'));
  }
  if (useThreeColors) {
    sortOneItemNodes.push(
      makeNode('if_item_color', {
        color: colA,
        body: [makeNode('route_to_bin', { binName: colA })],
        elseBody: [
          makeNode('if_item_color', {
            color: colB,
            body: [makeNode('route_to_bin', { binName: colB })],
            elseBody: [makeNode('route_to_bin', { binName: colC })],
          }),
        ],
      })
    );
  } else {
    sortOneItemNodes.push(
      makeNode('if_item_color', {
        color: colA,
        body: [makeNode('route_to_bin', { binName: colA })],
        elseBody: [makeNode('route_to_bin', { binName: colB })],
      })
    );
  }

  const useCounterLoop = !useFunctionsWorld && (act >= 4 || levelNumber % 5 === 0);
  let refAst: CompiledProgramAst;
  const requiredBlocksExecuted: CodingLabBlockType[] = ['advance_belt', 'if_item_color', 'route_to_bin'];
  if (requireProcessing) requiredBlocksExecuted.push('process_item');

  if (useFunctionsWorld) {
    const fnName = ['sortCycle', 'processBatch', 'routeCargo', 'inspectUnit'][levelNumber % 4];
    requiredBlocksExecuted.push('call_function');
    refAst = countAstMetrics(
      [
        makeNode('repeat_times', {
          count: batchSize,
          body: [makeNode('call_function', { fnName })],
        }),
      ],
      { [fnName]: sortOneItemNodes }
    );
  } else if (useCounterLoop) {
    requiredBlocksExecuted.push('set_counter', 'repeat_counter');
    refAst = countAstMetrics([
      makeNode('set_counter', { value: batchSize }),
      makeNode('repeat_counter', { body: sortOneItemNodes }),
    ]);
  } else {
    requiredBlocksExecuted.push('repeat_times');
    refAst = countAstMetrics([
      makeNode('repeat_times', {
        count: batchSize,
        body: sortOneItemNodes,
      }),
    ]);
  }

  const allowedBlocks: CodingLabBlockType[] = [
    'advance_belt',
    'process_item',
    'toggle_diverter',
    'if_item_color',
    'route_to_bin',
    'repeat_times',
    'set_counter',
    'change_counter',
    'repeat_counter',
    ...(useFunctionsWorld ? (['define_function', 'call_function'] as CodingLabBlockType[]) : []),
  ];

  const tiles = makeFlatTiles(beltLength, gridH, 'path');
  const titlePrefix = useFunctionsWorld
    ? ['Subroutine Line', 'Modular Sorter', 'Function Pipeline', 'Reusable Cell', 'Assembly Hub'][levelNumber % 5]
    : ['Conveyor Sorter', 'Color Sensor Belt', 'Assembly Line', 'Smart Diverter', 'Batch Sorter'][levelNumber % 5];

  const autoArchetypes: Array<CodingLabLevelDefinition['archetype']> = [
    'modular_factory_pipeline',
    'counter_step_accumulator',
    'sensor_detour_decision',
    'function_combo_synthesis',
  ];
  const autoLearningObjectives = useFunctionsWorld
    ? [
        'Encapsulate multi-step conveyor inspection and sorting inside a reusable subroutine.',
        'Refactor repeating assembly-and-divert rules into a clean named factory function.',
        'Compose nested color-sensor branches inside a modular sorting procedure.',
        'Drive high-throughput multi-color shipments using looped function calls.',
      ]
    : [
        'Combine conveyor advances with dual-color optical sensor branches.',
        'Process incoming crates before routing them into color-matched storage bins.',
        'Use counter variables to track batch size across automated sorting pipelines.',
        'Cascade nested color-sensor checks to achieve zero misroutes on busy lines.',
      ];
  const autoVarIdx = (levelNumber + act) % 4;

  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title: `${titlePrefix} ${levelNumber}`,
    objective: useFunctionsWorld
      ? `Define a reusable sorting function and run it ${batchSize} times to process and sort every ${activeColors.join('/')} item along the ${beltLength}-bay belt with zero misroutes.`
      : `Automate the ${beltLength}-bay conveyor line to ${requireProcessing ? 'process and ' : ''}sort all ${batchSize} ${activeColors.join('/')} items into matching bins with 0 misroutes.`,
    learningObjective: autoLearningObjectives[autoVarIdx],
    concepts: useFunctionsWorld
      ? ['Functions', 'Factory automation', 'Color sensors']
      : useCounterLoop
        ? ['Counter loops', 'Factory automation', 'Color branching']
        : ['Factory automation', 'Color sensors', 'Zero-misroute sorting'],
    engineType: 'automation',
    archetype: autoArchetypes[autoVarIdx],
    gridWidth: beltLength,
    gridHeight: gridH,
    tiles,
    start: { x: 0, y: beltRowY, dir: 'E' },
    goal: { x: beltLength - 1, y: beltRowY },
    allowedBlocks,
    requiredBlocksPresent: useFunctionsWorld ? ['define_function'] : [],
    requiredBlocksExecuted,
    maxBlocks: refAst.totalBlocks + 4,
    maxSteps: Math.max(48, batchSize * 12),
    hints: [
      'Advance the belt, run Process Item if assembly is required, then check Item Color to route into the matching bin.',
      useFunctionsWorld
        ? `Put your single-item sorting routine inside Define Function and call it ${batchSize} times inside a Repeat loop!`
        : `Use a Repeat ${batchSize} Times loop so every package on the belt gets sorted automatically.`,
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    automationConfig: {
      beltLength,
      stations: [
        { x: 1, kind: 'sensor', label: 'Color Scanner' },
        { x: Math.min(beltLength - 2, 2), kind: 'machine', label: 'Assembler' },
        { x: Math.min(beltLength - 2, 3), kind: 'gate', label: 'Diverter Gate' },
        { x: beltLength - 1, kind: 'bin', label: 'Sorting Bins', color: colA },
      ],
      spawnQueue,
      requiredSortedCount: batchSize,
      maxMisroutes: 0,
      requireProcessing,
    },
    ageBands: PRIMARY_UP,
  });
}

// ============================================================================
// WORLD 9 — DEBUGGING DISTRICT (Multi-Engine Broken Programs to Repair!)
// ============================================================================

function buildDebuggingDistrictLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  // Rotate cleanly across 4 real engines so students debug Flight, Pattern, Construction, and Automation!
  const engineSlot = (levelNumber - 1) % 4;
  const bugVariant = (Math.floor((levelNumber - 1) / 4) + variantSalt) % 4;
  const chNum = Math.ceil(levelNumber / LEVELS_PER_CHAPTER);
  const chapter = getChapterForSlot(world.worldNumber, levelNumber);
  const actMeta = resolveActAndMilestone(world.worldNumber, levelNumber);
  const tier = chapter?.curriculumTier || resolveCurriculumTierForSlot(levelNumber);
  // Disjoint high-entropy salt so World 9 donor layouts NEVER collide with Worlds 3/4/5/7/8 or other World 9 levels
  const donorSalt = 701 + levelNumber * 17 + variantSalt * 97 + bugVariant * 29;
  const faultCount = tier === 'core_foundation' ? 1 : tier === 'expedition' ? 2 : 2 + (bugVariant % 2);

  const finalizeDebugRebuild = (
    base: CodingLabLevelDefinition,
    override: {
      title: string;
      objective: string;
      baseLearningObjective: string;
      concepts: string[];
      archetype: CodingLabLevelDefinition['archetype'];
      starterWorkspace: Record<string, unknown>;
      baseHints: string[];
    }
  ): CodingLabLevelDefinition => {
    const refBlocks = base.referenceSolutionAst?.totalBlocks || 4;
    const tierMaxBlocks =
      tier === 'core_foundation'
        ? Math.max(base.maxBlocks, refBlocks + 3)
        : tier === 'expedition'
          ? Math.max(refBlocks + 2, Math.min(base.maxBlocks, refBlocks + 3))
          : Math.max(refBlocks + 1, Math.min(base.maxBlocks, refBlocks + 2));

    const tierHints =
      tier === 'core_foundation'
        ? override.baseHints
        : tier === 'expedition'
          ? [
              `Expedition Diagnosis (${chapter?.practicalApplication || 'Multi-Engine Fault'}): ${override.baseHints[0]}`,
            ]
          : actMeta.milestoneKind || levelNumber % 10 === 0
            ? []
            : [
                `Mastery Systems Audit (${chapter?.problemSolvingFocus || 'debugging'}): Isolate all ${faultCount} fault(s) within ${tierMaxBlocks} blocks.`,
              ];

    const cleanBaseLO = override.baseLearningObjective.trim().replace(/\.$/, '');
    const tierLearningObjective =
      tier === 'core_foundation'
        ? override.baseLearningObjective
        : tier === 'expedition'
          ? `${cleanBaseLO} — transferred to ${chapter?.practicalApplication || `Expedition Ch ${chNum}`} under multi-fault diagnostics.`
          : `${cleanBaseLO} — resolved independently for ${chapter?.practicalApplication || `Mastery Ch ${chNum}`} with ${chapter?.problemSolvingFocus || 'debugging'} rigor.`;

    const conceptsTaught = Array.from(
      new Set([...(chapter?.conceptsIntroduced || []), ...override.concepts.slice(0, 2)])
    );
    const conceptsReinforced = Array.from(new Set(chapter?.conceptsReinforced || []));
    const combinedConcepts = Array.from(new Set([...conceptsTaught, ...override.concepts]));

    const rebuilt: CodingLabLevelDefinition = {
      ...base,
      levelNumber,
      globalLevelNumber: (world.worldNumber - 1) * 300 + levelNumber,
      curriculumTier: tier,
      chapterId: chapter?.id || `w${world.worldNumber}-ch${chNum}`,
      chapterNumber: chNum,
      chapterTitle: chapter?.title || actMeta.actTitle,
      actNumber: actMeta.actNumber,
      actTitle: actMeta.actTitle,
      actPhase: actMeta.actPhase,
      milestoneKind: actMeta.milestoneKind,
      stageGroup: `Act ${actMeta.actNumber} · Ch ${chNum}: ${chapter?.title || actMeta.actTitle}`,
      stageType: actMeta.stageType,
      masteryGroup: `w${world.worldNumber}_act_${actMeta.actNumber}`,
      masteryRequired: actMeta.actPhase === 'act_finale' || Boolean(actMeta.milestoneKind),
      title: override.title,
      objective: override.objective,
      learningObjective: tierLearningObjective,
      practicalApplication: chapter?.practicalApplication,
      independenceLevel: chapter?.independenceLevel,
      problemSolvingFocus: chapter?.problemSolvingFocus,
      concepts: combinedConcepts,
      conceptsTaught,
      conceptsReinforced,
      conceptsAssessed: combinedConcepts,
      archetype: override.archetype,
      maxBlocks: tierMaxBlocks,
      starterWorkspace: override.starterWorkspace,
      debuggingFaultCount: faultCount,
      hints: tierHints,
    };

    const complexity = evaluateChallengeComplexity(rebuilt);
    const xpReward = calculateCalibratedXpReward(complexity, {
      conceptCount: combinedConcepts.length,
      masteryRequired: rebuilt.masteryRequired,
      stageType: rebuilt.stageType,
    });
    return {
      ...rebuilt,
      complexity,
      complexityScore: complexity.score,
      difficulty: complexity.tier,
      xpReward,
      canonicalFingerprint: computeCanonicalGameplayFingerprint(rebuilt),
    };
  };

  if (engineSlot === 0) {
    const base = buildFlightLevel(world, levelNumber, id, authoringMethod, previousLevelId, donorSalt);
    const mainNodes = base.referenceSolutionAst!.main;
    const brokenNodes =
      bugVariant === 0
        ? mainNodes.filter((n) => n.type !== 'land_pad')
        : bugVariant === 1
          ? mainNodes.slice(0, Math.max(1, mainNodes.length - 2))
          : bugVariant === 2
            ? mainNodes.filter((n) => n.type !== 'change_altitude' && n.type !== 'land_pad')
            : [makeNode('thrust_forward'), makeNode('steer_left')];
    const starterWorkspace = astNodesToBlocklyWorkspace(
      brokenNodes.length > 0 ? brokenNodes : [makeNode('thrust_forward')]
    );
    const flightDebugObjectives = [
      'Trace the missing docking command at the end of an orbital launch sequence.',
      'Diagnose truncated rocket thrust vectors that stop short of the landing pad.',
      'Repair altitude-band mismatches causing asteroid collisions during flight.',
      'Replace wrong steering headings in a broken deep-space navigation script.',
    ];
    const flightDebugArchs: Array<CodingLabLevelDefinition['archetype']> = [
      'faulty_turn_trace',
      'off_by_one_loop_debug',
      'multi_fault_logic_repair',
      'sensor_detour_decision',
    ];
    return finalizeDebugRebuild(base, {
      title: `Flight Bug Fix ${levelNumber}`,
      objective: `Debug fault #${bugVariant + 1} in the broken rocket launch script so Star Rocket reaches (${base.goal.x}, ${base.goal.y}) at Band ${base.flightConfig?.targetAltitude} and docks cleanly.`,
      baseLearningObjective: flightDebugObjectives[bugVariant],
      concepts: ['Flight debugging', 'Error tracing', 'Altitude repair'],
      archetype: flightDebugArchs[bugVariant],
      starterWorkspace,
      baseHints: [
        'Run the starter program once and watch where Star Rocket fails or stops short.',
        'Check whether an altitude change, steering turn, or final Land on Pad block is missing.',
      ],
    });
  }

  if (engineSlot === 1) {
    const base = buildPatternLevel(world, levelNumber, id, authoringMethod, previousLevelId, donorSalt);
    const mainNodes = base.referenceSolutionAst!.main;
    const mutated =
      bugVariant === 0
        ? [makeNode('set_brush_color', { color: 'violet', shape: 'circle' }), makeNode('stamp_tile')]
        : bugVariant === 1
          ? mainNodes.slice(0, Math.max(1, mainNodes.length - 1)).map((n, idx) =>
              idx === 0 && n.type === 'repeat_times'
                ? { ...n, count: Math.max(1, (n.count || 2) - 1) }
                : idx === 0 && n.type === 'set_brush_color'
                  ? { ...n, color: n.color === 'coral' ? 'violet' : 'coral' }
                  : n
            )
          : bugVariant === 2
            ? [makeNode('move_cursor', { direction: 'E', count: 1 }), makeNode('stamp_tile')]
            : mainNodes.filter((n) => n.type !== 'mirror_stamp' && n.type !== 'stamp_tile');
    const starterWorkspace = astNodesToBlocklyWorkspace(
      mutated.length > 0 ? mutated : [makeNode('stamp_tile')]
    );
    const patDebugObjectives = [
      'Spot mismatched brush colors and shapes against a 3D mosaic blueprint.',
      'Fix off-by-one repeat counts leaving incomplete mosaic tile rows.',
      'Correct misplaced cursor offsets before stamping symmetric prism tiles.',
      'Restore missing stamp and mirror-stamp blocks in a silent pattern script.',
    ];
    const patDebugArchs: Array<CodingLabLevelDefinition['archetype']> = [
      'off_by_one_loop_debug',
      'nested_square_circuit',
      'faulty_turn_trace',
      'multi_fault_logic_repair',
    ];
    return finalizeDebugRebuild(base, {
      title: `Pattern Glitch Fix ${levelNumber}`,
      objective: `Inspect glitch #${bugVariant + 1} in the faulty mosaic script and match all ${base.patternConfig?.targetCells.length || 4} target tiles at 100%.`,
      baseLearningObjective: patDebugObjectives[bugVariant],
      concepts: ['Pattern debugging', 'Off-by-one repair', 'Visual tracing'],
      archetype: patDebugArchs[bugVariant],
      starterWorkspace,
      baseHints: [
        'Compare the stamped tiles against the glowing mosaic ghost blueprint.',
        'Look closely at the brush color, cursor direction, and repeat count in the starter blocks.',
      ],
    });
  }

  if (engineSlot === 2) {
    const base = buildConstructionLevel(world, levelNumber, id, authoringMethod, previousLevelId, donorSalt);
    const mainNodes = base.referenceSolutionAst!.main;
    const brokenNodes =
      bugVariant === 0
        ? mainNodes.filter((n) => n.type !== 'run_load_test')
        : bugVariant === 1
          ? mainNodes.filter((n) => n.type !== 'place_pillar' && n.type !== 'run_load_test')
          : bugVariant === 2
            ? mainNodes.slice(0, Math.max(1, Math.floor(mainNodes.length / 2)))
            : [makeNode('place_deck'), makeNode('run_load_test')];
    const starterWorkspace = astNodesToBlocklyWorkspace(
      brokenNodes.length > 0 ? brokenNodes : [makeNode('place_deck')]
    );
    const buildDebugObjectives = [
      'Restore missing structural load-test verification at the end of a bridge build.',
      'Repair ungrounded bridges by grounding foundation pillars before upper decks.',
      'Complete truncated crane sequences that leave half-finished canyon spans.',
      'Fix inverted build order where decks are placed before support columns.',
    ];
    const buildDebugArchs: Array<CodingLabLevelDefinition['archetype']> = [
      'switch_bridge_crossing',
      'multi_fault_logic_repair',
      'off_by_one_loop_debug',
      'faulty_turn_trace',
    ];
    return finalizeDebugRebuild(base, {
      title: `Bridge Safety Repair ${levelNumber}`,
      objective: `Repair engineering fault #${bugVariant + 1} so all ${base.constructionConfig?.targets.length || 5} bridge parts are grounded and the ${base.constructionConfig?.loadWeight || 20}t Load Test passes.`,
      baseLearningObjective: buildDebugObjectives[bugVariant],
      concepts: ['Engineering debugging', 'Structural safety', 'Load test repair'],
      archetype: buildDebugArchs[bugVariant],
      starterWorkspace,
      baseHints: [
        'Run the broken build to see which blueprint slots or safety checks fail.',
        'Make sure all required parts are grounded and finish with Run Load Test.',
      ],
    });
  }

  // Factory automation debugging
  const base = buildAutomationLevel(world, levelNumber, id, authoringMethod, false, previousLevelId, donorSalt);
  const firstColor = base.automationConfig!.spawnQueue[0]?.color || 'red';
  const wrongColor = firstColor === 'red' ? 'blue' : 'red';
  const starterNodes =
    bugVariant === 0
      ? [makeNode('advance_belt'), makeNode('route_to_bin', { binName: firstColor })]
      : bugVariant === 1
        ? [makeNode('advance_belt'), makeNode('route_to_bin', { binName: wrongColor })]
        : bugVariant === 2
          ? [makeNode('repeat_times', { count: 1, body: [makeNode('advance_belt'), makeNode('process_item')] })]
          : [makeNode('advance_belt'), makeNode('process_item')];
  const starterWorkspace = astNodesToBlocklyWorkspace(starterNodes);
  const autoDebugObjectives = [
    'Trace stalled single-item belt scripts and wrap sorting logic inside a batch loop.',
    'Diagnose color-routing bugs sending factory packages into mismatched bins.',
    'Repair off-by-one conveyor loops leaving unsorted crates stranded on the track.',
    'Restore missing color-sensor branches after assembly processing steps.',
  ];
  const autoDebugArchs: Array<CodingLabLevelDefinition['archetype']> = [
    'multi_fault_logic_repair',
    'faulty_turn_trace',
    'off_by_one_loop_debug',
    'modular_factory_pipeline',
  ];
  return finalizeDebugRebuild(base, {
    title: `Factory Line Repair ${levelNumber}`,
    objective: `Fix factory fault #${bugVariant + 1} so the conveyor controller sorts all ${base.automationConfig?.requiredSortedCount || 4} items with 0 misroutes.`,
    baseLearningObjective: autoDebugObjectives[bugVariant],
    concepts: ['Factory debugging', 'Sensor repair', 'Loop completion'],
    archetype: autoDebugArchs[bugVariant],
    starterWorkspace,
    baseHints: [
      'Notice that the broken script either handles too few items, skips processing, or misroutes colors.',
      'Wrap Advance Belt, Process Item, and Color Sensor branching inside a Repeat loop for the full batch!',
    ],
  });
}

// ============================================================================
// WORLD 10 — CREATOR UNIVERSE (Engine 6: Arcade Acts 1–3, Engine 7: Creator Acts 4–5)
// ============================================================================

const CREATOR_TEMPLATES: NonNullable<CreatorEngineConfig['templates']> = [
  {
    id: 'sky_coin_dash',
    title: 'Sky Coin Dash',
    theme: 'command_garden',
    arenaWidth: 6,
    arenaHeight: 5,
    starterCoins: [
      { id: 'c1', x: 2, y: 1, value: 10 },
      { id: 'c2', x: 4, y: 1, value: 10 },
      { id: 'c3', x: 4, y: 3, value: 10 },
    ],
    starterHazards: [{ id: 'h1', x: 2, y: 3, patrolAxis: 'x', range: 1 }],
  },
  {
    id: 'space_star_catcher',
    title: 'Space Star Catcher',
    theme: 'variable_city',
    arenaWidth: 7,
    arenaHeight: 5,
    starterCoins: [
      { id: 'c1', x: 2, y: 2, value: 10 },
      { id: 'c2', x: 4, y: 2, value: 10 },
      { id: 'c3', x: 5, y: 1, value: 10 },
    ],
    starterHazards: [{ id: 'h1', x: 3, y: 4, patrolAxis: 'x', range: 2 }],
  },
  {
    id: 'canyon_runner',
    title: 'Canyon Runner',
    theme: 'navigation_canyon',
    arenaWidth: 6,
    arenaHeight: 6,
    starterCoins: [
      { id: 'c1', x: 1, y: 3, value: 10 },
      { id: 'c2', x: 3, y: 3, value: 10 },
      { id: 'c3', x: 5, y: 3, value: 10 },
    ],
    starterHazards: [{ id: 'h1', x: 3, y: 1, patrolAxis: 'y', range: 1 }],
  },
  {
    id: 'neon_arena',
    title: 'Neon Arcade Arena',
    theme: 'creator_universe',
    arenaWidth: 7,
    arenaHeight: 6,
    starterCoins: [
      { id: 'c1', x: 2, y: 1, value: 10 },
      { id: 'c2', x: 4, y: 1, value: 10 },
      { id: 'c3', x: 4, y: 4, value: 10 },
    ],
    starterHazards: [{ id: 'h1', x: 1, y: 4, patrolAxis: 'x', range: 2 }],
  },
];

function buildArcadeOrCreatorLevel(
  world: CodingLabWorldDefinition,
  levelNumber: number,
  id: string,
  authoringMethod: 'handcrafted' | 'procedural_archetype',
  previousLevelId?: string,
  variantSalt = 0
): CodingLabLevelDefinition {
  const rng = mulberry32(100000 + levelNumber * 409 + levelNumber * levelNumber * 29 + variantSalt * 7919);
  const isCreatorStudio = levelNumber >= 181; // Acts 4–5 (Levels 181–300) are Game Creator Studio!
  const act = resolveActIndex(levelNumber);
  const tier = resolveCurriculumTierForSlot(levelNumber);
  const arenaW =
    tier === 'core_foundation'
      ? 6 + Math.floor(rng() * 4) // 6..9
      : 7 + Math.floor(rng() * 4); // 7..10
  const arenaH =
    tier === 'core_foundation'
      ? 5 + Math.floor(rng() * 3) // 5..7
      : 6 + Math.floor(rng() * 3); // 6..8
  const tiles = makeFlatTiles(arenaW, arenaH, 'path');

  const routeMode = (levelNumber + variantSalt) % 6; // 6 genuinely distinct arcade trajectories
  const startX =
    routeMode === 1 || routeMode === 5
      ? arenaW - 1 - Math.floor(rng() * 2)
      : routeMode === 3
        ? 1 + Math.floor(rng() * Math.max(1, arenaW - 4))
        : Math.floor(rng() * 2);
  const startY =
    routeMode === 4
      ? arenaH - 1 - Math.floor(rng() * 2)
      : Math.floor(rng() * Math.max(2, arenaH - 1));
  const coinCount =
    tier === 'core_foundation'
      ? 2 + Math.floor(rng() * 3) // 2..4 coins
      : tier === 'expedition'
        ? 3 + Math.floor(rng() * 3) // 3..5 coins
        : 4 + Math.floor(rng() * 3); // 4..6 coins
  const coinValue = [5, 10, 15, 20, 25][Math.floor(rng() * 5)];
  const initialLives = 2 + Math.floor(rng() * 3); // 2..4 lives

  // Place coins along an exact deterministic path from (startX, startY) so scriptedInputs always collects them cleanly!
  const coins: ArcadeEngineConfig['coins'] = [];
  const scriptedInputs: ArcadeInputEvent[] = [];
  const usedKeys = new Set<ArcadeKeyDirection>();
  let px = startX;
  let py = startY;
  let tick = 1;

  const moveDirTo = (key: ArcadeKeyDirection) => {
    scriptedInputs.push({ tick, key });
    usedKeys.add(key);
    tick += 1;
    if (key === 'right') px = Math.min(arenaW - 1, px + 1);
    if (key === 'left') px = Math.max(0, px - 1);
    if (key === 'down') py = Math.min(arenaH - 1, py + 1);
    if (key === 'up') py = Math.max(0, py - 1);
  };

  const occupied = new Set<string>([`${px},${py}`]);
  const coinCoordSet = new Set<string>();
  const horizDir: ArcadeKeyDirection = routeMode === 1 || routeMode === 5 ? 'left' : 'right';
  const vertPref: ArcadeKeyDirection = routeMode === 4 || py >= arenaH - 2 ? 'up' : 'down';

  for (let c = 0; c < coinCount; c++) {
    const stepVertFirst = routeMode >= 4;
    if (stepVertFirst) {
      const vKey: ArcadeKeyDirection =
        vertPref === 'up' ? (py > 0 ? 'up' : 'down') : py < arenaH - 1 ? 'down' : 'up';
      moveDirTo(vKey);
      occupied.add(`${px},${py}`);
    }
    const canHoriz = horizDir === 'right' ? px < arenaW - 1 : px > 0;
    if (canHoriz) {
      moveDirTo(horizDir);
      occupied.add(`${px},${py}`);
      if (c === 0 && rng() > 0.4 && ((horizDir === 'right' && px < arenaW - 2) || (horizDir === 'left' && px > 1))) {
        moveDirTo(horizDir);
        occupied.add(`${px},${py}`);
      }
    }
    if (!stepVertFirst && (routeMode === 2 || c % 2 === 1)) {
      const vKey: ArcadeKeyDirection = py < arenaH - 2 ? 'down' : 'up';
      moveDirTo(vKey);
      occupied.add(`${px},${py}`);
    }
    if (!coinCoordSet.has(`${px},${py}`)) {
      coinCoordSet.add(`${px},${py}`);
      coins.push({ id: `coin_${levelNumber}_${c + 1}`, x: px, y: py, value: coinValue });
    }
  }
  if (coins.length === 0) {
    moveDirTo(horizDir);
    occupied.add(`${px},${py}`);
    coins.push({ id: `coin_${levelNumber}_fallback`, x: px, y: py, value: coinValue });
  }

  // Place 1–3 hazards safely off the scripted coin path
  const hazards: ArcadeEngineConfig['hazards'] = [];
  const candidateHazards: Array<{ x: number; y: number }> = [];
  for (let hy = 0; hy < arenaH; hy++) {
    for (let hx = 0; hx < arenaW; hx++) {
      if (!occupied.has(`${hx},${hy}`)) {
        candidateHazards.push({ x: hx, y: hy });
      }
    }
  }
  const desiredHazards = tier === 'core_foundation' ? 1 : tier === 'expedition' ? 2 : 3;
  for (let hIdx = 0; hIdx < desiredHazards && candidateHazards.length > 0; hIdx++) {
    const pickIdx = Math.floor(rng() * candidateHazards.length);
    const chosen = candidateHazards.splice(pickIdx, 1)[0];
    hazards.push({
      id: `haz_${levelNumber}_${hIdx + 1}`,
      x: chosen.x,
      y: chosen.y,
      patrolAxis: (levelNumber + hIdx) % 2 === 0 ? 'x' : 'y',
      range: 0,
    });
  }

  const goalScore = coins.length * coinValue;
  const arcadeConfig: ArcadeEngineConfig = {
    arenaWidth: arenaW,
    arenaHeight: arenaH,
    playerStart: { x: startX, y: startY },
    coins,
    hazards,
    goalScore,
    initialLives,
    timeLimitTicks: Math.max(20, tick + 8),
    scriptedInputs,
  };

  // Tier-differentiated reference event ASTs so World 10 genuinely progresses in systems architecture!
  const refNodes: CommandNode[] = [makeNode('set_win_score', { value: goalScore })];
  const useBonusSpawn = isCreatorStudio && (levelNumber + variantSalt) % 2 === 0;
  const useComboCounter = tier !== 'core_foundation' && !useBonusSpawn;
  if (useBonusSpawn && candidateHazards.length > 0) {
    const bonusSpot = candidateHazards[0];
    refNodes.push(makeNode('spawn_coin', { x: bonusSpot.x, y: bonusSpot.y }));
  }
  if (useComboCounter) {
    refNodes.push(makeNode('set_counter', { value: 0 }));
  }

  // Core Foundation wires minimal needed directional handlers; Expedition & Mastery wire full 4-way controllers
  const keyOrder: ArcadeKeyDirection[] =
    tier === 'core_foundation'
      ? Array.from(usedKeys)
      : ['right', 'left', 'up', 'down'];
  for (const k of keyOrder) {
    refNodes.push(makeNode('on_key_move', { keyName: k }));
  }
  refNodes.push(
    makeNode('on_collect_coin', {
      body: useComboCounter
        ? [makeNode('add_score', { delta: coinValue }), makeNode('change_counter', { delta: 1 })]
        : [makeNode('add_score', { delta: coinValue })],
    })
  );
  refNodes.push(makeNode('on_hit_hazard', { body: [makeNode('lose_life', { count: 1 })] }));

  const refAst = countAstMetrics(refNodes);

  const tpl = CREATOR_TEMPLATES[(levelNumber + act + variantSalt) % CREATOR_TEMPLATES.length];
  const requiredSystems: CreatorSystemRequirement[] = [
    'movement',
    'collectible',
    'scoring',
    'hazard',
    'win_condition',
  ];

  const creatorConfig: CreatorEngineConfig | undefined = isCreatorStudio
    ? {
        briefTitle:
          levelNumber === 300
            ? 'World Showcase: Build & Ship Your Own 3D Arcade Game'
            : `Creator Brief #${levelNumber - 180}: ${tpl.title}`,
        briefSummary: `Design your own playable ${tpl.title} game with player controls, ${coins.length} collectible coins, scoring (+${coinValue}), hazard rules, and a ${goalScore}-point victory condition. Save versions to your Student Portfolio!`,
        requiredSystems,
        templates: CREATOR_TEMPLATES,
        starterArcadeConfig: arcadeConfig,
        allowPortfolioSave: true,
      }
    : undefined;

  const arcadeArchetypes: Array<CodingLabLevelDefinition['archetype']> = [
    'capstone_autonomous_harvester',
    'capstone_grand_algorithm',
    'collect_and_branch',
    'modular_factory_pipeline',
  ];
  const arcadeLearningObjectives = isCreatorStudio
    ? [
        'Prototype an interactive 3D coin-dash game with full movement, scoring, and hazard mechanics.',
        'Tune win thresholds, arena layouts, and collectible pacing in Game Creator Studio.',
        'Iterate and playtest custom event-driven rules before publishing a new portfolio version.',
        'Ship a polished multi-system arcade experience meeting all five creator design requirements.',
      ]
    : [
        'Wire directional player inputs and golden coin scoring events inside a live arcade arena.',
        'Balance player lives against patrolling hazards while chasing a target victory score.',
        'Coordinate event-driven collision rules across dynamic multi-coin playfields.',
        'Test and tune arcade win conditions using interactive keyboard and D-pad controls.',
      ];

  const reqExec: CodingLabBlockType[] = ['on_key_move', 'on_collect_coin', 'add_score'];
  if (useBonusSpawn) reqExec.push('spawn_coin');
  if (useComboCounter) reqExec.push('set_counter', 'change_counter');

  return finalizeSpecializedLevel({
    world,
    levelNumber,
    id,
    authoringMethod,
    title:
      levelNumber === 300
        ? 'Creator Universe Grand Showcase'
        : isCreatorStudio
          ? `Game Studio: ${tpl.title} ${levelNumber - 180}`
          : `Arcade Arena ${levelNumber}`,
    objective: isCreatorStudio
      ? `Build a complete playable ${tpl.title} game meeting all 5 design brief systems (controls, ${coins.length} coins, +${coinValue} score, ${hazards.length} hazard(s), win at ${goalScore} pts), test live, and save to your Portfolio!`
      : `Wire player key controls, coin scoring (+${coinValue}), hazard life loss (${initialLives} lives, ${hazards.length} hazard(s)), and reach ${goalScore} points to win!`,
    learningObjective: arcadeLearningObjectives[routeMode % arcadeLearningObjectives.length],
    concepts: isCreatorStudio
      ? ['Game design', 'Event-driven systems', 'Interactive playtesting']
      : useComboCounter
        ? ['Event handlers', 'Combo counters', 'Multi-hazard arenas']
        : ['Event handlers', 'Score & lives', 'Win conditions'],
    engineType: isCreatorStudio ? 'creator' : 'arcade',
    archetype: arcadeArchetypes[(routeMode + (isCreatorStudio ? 1 : 0)) % arcadeArchetypes.length],
    gridWidth: arenaW,
    gridHeight: arenaH,
    tiles,
    start: { x: startX, y: startY, dir: horizDir === 'left' ? 'W' : 'E' },
    goal: { x: coins[coins.length - 1]?.x ?? arenaW - 1, y: coins[coins.length - 1]?.y ?? startY },
    allowedBlocks: [
      'on_key_move',
      'on_collect_coin',
      'on_hit_hazard',
      'add_score',
      'lose_life',
      'set_win_score',
      'spawn_coin',
      'set_counter',
      'change_counter',
      'move_forward',
    ],
    requiredBlocksPresent: ['on_key_move', 'on_collect_coin'],
    requiredBlocksExecuted: reqExec,
    maxBlocks: refAst.totalBlocks + 6,
    maxSteps: 80,
    hints: [
      'Snap On Key Move blocks for movement, then add On Collect Coin -> Add Score so collecting golden coins scores points.',
      isCreatorStudio
        ? 'Customize your arena template, playtest with Arrow keys or the D-Pad, and click Save Project Version to add it to your Portfolio!'
        : `Set your Win Score to ${goalScore} and use Run or the interactive D-Pad to test your arcade game live.`,
    ],
    referenceSolutionAst: refAst,
    previousLevelId,
    arcadeConfig,
    creatorConfig,
    ageBands: JUNIOR_UP,
  });
}

// ============================================================================
// PUBLIC DISPATCHER FOR SPECIALIZED WORLDS (Worlds 2, 3, 4, 5, 7, 8, 9, 10)
// ============================================================================

export function isSpecializedEngineWorld(worldNumber: number): boolean {
  return worldNumber === 2 || worldNumber === 3 || worldNumber === 4 || worldNumber === 5 || worldNumber === 7 || worldNumber === 8 || worldNumber === 9 || worldNumber === 10;
}

export function generateSpecializedWorldLevel(params: {
  world: CodingLabWorldDefinition;
  levelNumber: number;
  id: string;
  authoringMethod: 'handcrafted' | 'procedural_archetype';
  previousLevelId?: string;
  existingFingerprints?: Set<string>;
  worldLevelsSoFar?: CodingLabLevelDefinition[];
}): CodingLabLevelDefinition {
  const {
    world,
    levelNumber,
    id,
    authoringMethod,
    previousLevelId,
    existingFingerprints,
    worldLevelsSoFar,
  } = params;

  const buildCandidate = (variantSalt: number): CodingLabLevelDefinition => {
    switch (world.worldNumber) {
      case 2:
        return buildBirdRescueLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      case 3:
        return buildFlightLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      case 4:
        return buildPatternLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      case 5:
        return buildConstructionLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      case 7:
        return buildAutomationLevel(world, levelNumber, id, authoringMethod, false, previousLevelId, variantSalt);
      case 8:
        return buildAutomationLevel(world, levelNumber, id, authoringMethod, true, previousLevelId, variantSalt);
      case 9:
        return buildDebuggingDistrictLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      case 10:
        return buildArcadeOrCreatorLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
      default:
        return buildBirdRescueLevel(world, levelNumber, id, authoringMethod, previousLevelId, variantSalt);
    }
  };

  let bestFallback: CodingLabLevelDefinition | null = null;
  let bestFallbackPeakSim = Infinity;

  for (let variantSalt = 0; variantSalt < 36; variantSalt += 1) {
    const candidate = buildCandidate(variantSalt);
    const fp = candidate.canonicalFingerprint || computeCanonicalGameplayFingerprint(candidate);
    if (existingFingerprints && existingFingerprints.has(fp)) {
      continue;
    }

    if (!worldLevelsSoFar || worldLevelsSoFar.length === 0) {
      return candidate;
    }

    // Fast structural pre-filter: only compare against prior levels in the same world sharing engine/archetype or adjacent slots
    let peakSim = 0;
    let violated = false;
    const candTier = candidate.curriculumTier || resolveCurriculumTierForSlot(candidate.levelNumber);

    for (let i = worldLevelsSoFar.length - 1; i >= 0; i -= 1) {
      const prev = worldLevelsSoFar[i];
      const isAdjacent = Math.abs(prev.levelNumber - candidate.levelNumber) === 1;
      const sameChapter = prev.chapterNumber === candidate.chapterNumber;
      const sameArchetype = prev.archetype === candidate.archetype;
      const sameEngine = (prev.engineType || 'navigation') === (candidate.engineType || 'navigation');
      const sameDims = prev.gridWidth === candidate.gridWidth && prev.gridHeight === candidate.gridHeight;
      if (!isAdjacent && !sameChapter && !(sameEngine && (sameArchetype || sameDims))) {
        continue;
      }
      const prevTier = prev.curriculumTier || resolveCurriculumTierForSlot(prev.levelNumber);
      const isCrossTier = prevTier !== candTier;
      const limit = isAdjacent ? 0.80 : isCrossTier ? 0.78 : 0.82;
      const sim = computeChallengeSimilarity(candidate, prev);
      if (sim.score > peakSim) peakSim = sim.score;
      if (sim.score >= limit && sim.classification === 'unnecessary_repetition') {
        violated = true;
        break;
      }
      // Also guard against exact same start+goal+dims+archetype across chapters
      if (sim.score >= limit) {
        violated = true;
        break;
      }
    }

    if (!violated) {
      return candidate;
    }

    if (peakSim < bestFallbackPeakSim) {
      bestFallbackPeakSim = peakSim;
      bestFallback = candidate;
    }
  }

  return bestFallback || buildCandidate(0);
}
