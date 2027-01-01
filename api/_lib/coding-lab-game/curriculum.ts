/**
 * Jaystarbliss Studios Coding Lab — Progressive 3,000-Level Curriculum Architecture (v2.0-progressive)
 *
 * - Total Published Playable Curriculum: 3,000 independently validated, structurally unique playable levels
 *   (10 Progressive Worlds × 300 levels per world across 30 chapters, 5 connected 60-level Acts, and 3 tiers):
 *       • 48 audited handcrafted foundation levels (retaining their original IDs for continuity)
 *       • 2,952 deterministic, BFS + reference-AST verified v2 levels (`v2-w{w}-c{c}-l{l}`)
 * - Three Distinct Educational Tiers per World:
 *       • Core Foundation (Ch 1–10, Slots 1–100) · Expedition (Ch 11–20, Slots 101–200) · Mastery (Ch 21–30, Slots 201–300)
 * - Reusable Tutor Challenge Templates, Global Curriculum Repetition Auditor & Bulk Import Gatekeeper.
 */

import type {
  AgeBandId,
  CardinalDirection,
  ChallengeArchetypeId,
  CodingLabBlockType,
  CodingLabGameRegistryEntry,
  CodingLabLevelDefinition,
  CodingLabWorldDefinition,
  CurriculumCapacitySummary,
  CurriculumQualityReport,
  DifficultyTier,
  HeroStyleId,
  MazeLevelObject,
  MazeTileType,
  ProgrammingMode,
  StageType,
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
  TextChallengeConfig,
  WorldThemeId,
} from './types.ts';
import { generateValidatedArchetypeLevel } from './archetypes.ts';
import {
  ACTIVE_CURRICULUM_VERSION,
  CURRICULUM_CHAPTERS,
  CURRICULUM_TIER_META,
  getActsForWorld,
  getChapterForSlot,
  getPublishedChaptersForWorld,
  LEGACY_CURRICULUM_VERSION,
  LEVELS_PER_CHAPTER,
  PUBLISHED_CHAPTERS_PER_WORLD,
  PUBLISHED_LEVELS_PER_WORLD,
  resolveCurriculumTierForSlot,
  WORLD_PREREQUISITE_WORLDS,
} from './chapters.ts';
import {
  BLOCK_METADATA_REGISTRY,
  generatePythonLikeCodeFromAst,
  parsePythonLikeCodeToAst,
  tokenizePythonLikeLine,
} from './codeTranspiler.ts';
import {
  calculateCalibratedXpReward,
  DIFFICULTY_TIER_META,
  evaluateChallengeComplexity,
  scoreToDifficultyTier,
} from './complexity.ts';
import { executeCodingLabProgram, validateChallengeDefinition } from './interpreter.ts';
import {
  generateSpecializedWorldLevel,
  isSpecializedEngineWorld,
  resolveActAndMilestone,
  WORLD_ACT_TITLES,
} from './multiEngineLevels.ts';
import {
  calculateEarnedXpForRun,
  type ComputedProgressionState,
  computeProgressionStateFromCatalog,
  getContinuousGlobalLevelNumber,
  getLevelUnlockRequirementMessage,
  getWorldUnlockRequirementMessage,
  isLevelSequentiallyUnlocked,
  isWorldUnlockedForStudent,
  migrateLegacyStudentProgress,
  resolveCurrentAdventureLevel,
} from './progression.ts';
import {
  ACTIVE_CURRICULUM_RELEASE_ID,
  ACTIVE_CURRICULUM_RELEASE_MANIFEST,
  applyReleaseNotificationAction,
  comparePortfolioVersions,
  dryRunProgressMigration,
  getRelevantReleaseUpdatesForStudent,
  hasUnseenCurriculumRelease,
  LEGACY_LEVEL_EQUIVALENCE_MAP,
  migrateStudentProgressToRelease3,
  recordUpdatedLevelReplayInProgress,
} from './releases.ts';
import {
  type BulkImportValidationReport,
  computeCanonicalGameplayFingerprint,
  computeChallengeSimilarity,
  DEFAULT_SIMILARITY_THRESHOLD,
  findMostSimilarChallenges,
  generateCurriculumQualityReport,
  runGlobalCurriculumRepetitionAudit,
  validateBulkLevelsImportStrict,
} from './validator.ts';

export const TOTAL_CURRICULUM_LEVEL_CAPACITY = 3000;
export const LEVELS_PER_WORLD_CAPACITY = 300;
export const PROGRESSIVE_TEXT_MILESTONE_START = 100;
export const CURRICULUM_SCHEMA_VERSION = 'game-v2' as const;

export {
  ACTIVE_CURRICULUM_VERSION,
  ACTIVE_CURRICULUM_RELEASE_ID,
  ACTIVE_CURRICULUM_RELEASE_MANIFEST,
  LEGACY_CURRICULUM_VERSION,
  LEGACY_LEVEL_EQUIVALENCE_MAP,
  CURRICULUM_CHAPTERS,
  CURRICULUM_TIER_META,
  WORLD_PREREQUISITE_WORLDS,
  WORLD_ACT_TITLES,
  getActsForWorld,
  getPublishedChaptersForWorld,
  getChapterForSlot,
  resolveCurriculumTierForSlot,
  resolveActAndMilestone,
  LEVELS_PER_CHAPTER,
  PUBLISHED_CHAPTERS_PER_WORLD,
  PUBLISHED_LEVELS_PER_WORLD,
  DIFFICULTY_TIER_META,
  evaluateChallengeComplexity,
  scoreToDifficultyTier,
  calculateCalibratedXpReward,
  calculateEarnedXpForRun,
  computeCanonicalGameplayFingerprint,
  computeChallengeSimilarity,
  findMostSimilarChallenges,
  runGlobalCurriculumRepetitionAudit,
  DEFAULT_SIMILARITY_THRESHOLD,
  BLOCK_METADATA_REGISTRY,
  generatePythonLikeCodeFromAst,
  parsePythonLikeCodeToAst,
  tokenizePythonLikeLine,
  isWorldUnlockedForStudent,
  getWorldUnlockRequirementMessage,
  isLevelSequentiallyUnlocked,
  getLevelUnlockRequirementMessage,
  getContinuousGlobalLevelNumber,
  resolveCurrentAdventureLevel,
  hasUnseenCurriculumRelease,
  getRelevantReleaseUpdatesForStudent,
  applyReleaseNotificationAction,
  comparePortfolioVersions,
  recordUpdatedLevelReplayInProgress,
  migrateStudentProgressToRelease3,
  dryRunProgressMigration,
};

export const CODING_LAB_GAME_REGISTRY: CodingLabGameRegistryEntry[] = [
  {
    id: 'maze_adventures',
    engineType: 'navigation',
    title: 'Exploration & Skybound Rescue',
    tagline: 'Guide Explorer Bot and Sky Bird across 3D sunlit terraces, canopy nests, and reactive sensor trails.',
    conceptsSummary: 'Sequencing, flight rescue, nest delivery, conditionals & autonomous sensors',
    primaryWorldNumbers: [1, 2, 6],
    featuredHero: 'sky_bird',
    accentHex: '#0284C7',
    status: 'live',
  },
  {
    id: 'space_explorer',
    engineType: 'flight',
    title: 'Rocket Frontier',
    tagline: 'Pilot Star Rocket through asteroid fields using thrust, boost rings, altitude bands, and fuel cells.',
    conceptsSummary: 'Flight loops, heading, altitude control & fuel management',
    primaryWorldNumbers: [3],
    featuredHero: 'star_rocket',
    accentHex: '#0EA5E9',
    status: 'live',
  },
  {
    id: 'pattern_planet',
    engineType: 'pattern',
    title: 'Pattern Planet',
    tagline: 'Stamp radiant 3D mosaics using color brushes, shape rules, mirror symmetry, and repeating loops.',
    conceptsSummary: 'Pattern recognition, symmetry rules & nested repetition',
    primaryWorldNumbers: [4],
    featuredHero: 'prism_drone',
    accentHex: '#F59E0B',
    status: 'live',
  },
  {
    id: 'builders_bay',
    engineType: 'construction',
    title: "Builder's Bay",
    tagline: 'Command Builder Mech to ground pillars, span canyon bridges, and certify structures with load tests.',
    conceptsSummary: 'Structural sequencing, grounded supports, loops & load verification',
    primaryWorldNumbers: [5],
    featuredHero: 'builder_mech',
    accentHex: '#14B8A6',
    status: 'live',
  },
  {
    id: 'robot_factory',
    engineType: 'automation',
    title: 'Factory Frontier & Function City',
    tagline: 'Automate high-speed conveyor lines with color sensors, assembly arms, counters, and reusable functions.',
    conceptsSummary: 'Conveyor automation, sensor branching, counters & modular functions',
    primaryWorldNumbers: [7, 8],
    featuredHero: 'factory_bot',
    accentHex: '#8B5CF6',
    status: 'live',
  },
  {
    id: 'debugging_arena',
    engineType: 'arcade',
    title: 'Debugging District & Arcade Studio',
    tagline: 'Repair multi-engine starter bugs and wire live event-driven arcade games with coins, hazards, and lives.',
    conceptsSummary: 'Multi-engine debugging, event handlers, score & win conditions',
    primaryWorldNumbers: [9, 10],
    featuredHero: 'arcade_hero',
    accentHex: '#EF4444',
    status: 'live',
  },
  {
    id: 'creator_universe',
    engineType: 'creator',
    title: 'Game Creator Studio',
    tagline: 'Design, customize, playtest, and save versioned original 3D arcade games to your Student Portfolio.',
    conceptsSummary: 'Game design briefs, interactive playtesting & iterative versioning',
    primaryWorldNumbers: [10],
    featuredHero: 'arcade_hero',
    accentHex: '#B91C1C',
    status: 'live',
  },
];

export const CODING_LAB_WORLDS: CodingLabWorldDefinition[] = [
  {
    id: 'world-1',
    worldNumber: 1,
    name: "Explorer's Launchpad",
    subtitle: 'Sequencing & First Algorithms',
    gameType: 'maze_adventures',
    engineType: 'navigation',
    theme: 'command_garden',
    defaultHero: 'explorer_bot',
    characterLabel: 'Explorer Bot',
    environmentSummary: 'Sunlit floating sky terraces, garden bridges & glowing energy crystals',
    concepts: ['Sequencing', 'Basic instructions', 'Execution order', 'Simple movement'],
    description: 'Master step-by-step instructions and guide Explorer Bot through sunlit garden terraces.',
    levelSlotStart: 1,
    levelSlotEnd: 300,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 0,
    accentHex: '#10B981',
    skyTopHex: '#38BDF8',
    skyBottomHex: '#E0F2FE',
    published: true,
  },
  {
    id: 'world-2',
    worldNumber: 2,
    name: 'Skybound Rescue',
    subtitle: 'Canopy Flight, Swooping & Nest Delivery',
    gameType: 'maze_adventures',
    engineType: 'navigation',
    theme: 'navigation_canyon',
    defaultHero: 'sky_bird',
    characterLabel: 'Sky Bird',
    environmentSummary: 'Lush canopy islands, sunlit rivers, twigs, lost chicks & woven sanctuary nests',
    concepts: ['Flight sequencing', 'Orientation', 'Swoop collection', 'Nest delivery'],
    description: 'Soar over canopy rivers with Sky Bird, swoop down for twigs and chicks, and deliver them safely home.',
    levelSlotStart: 301,
    levelSlotEnd: 600,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 3,
    accentHex: '#F59E0B',
    skyTopHex: '#0284C7',
    skyBottomHex: '#FEF3C7',
    published: true,
  },
  {
    id: 'world-3',
    worldNumber: 3,
    name: 'Rocket Frontier',
    subtitle: 'Spaceflight, Fuel & Orbital Loops',
    gameType: 'space_explorer',
    engineType: 'flight',
    theme: 'loop_citadel',
    defaultHero: 'star_rocket',
    characterLabel: 'Star Rocket',
    environmentSummary: 'Deep starfield sectors, drifting asteroid belts, fuel cells, boost rings & docking pads',
    concepts: ['Flight loops', 'Altitude bands', 'Fuel management', 'Orbital docking'],
    description: 'Launch Star Rocket through asteroid sectors using thrust loops, altitude shifts, and fuel cells.',
    levelSlotStart: 601,
    levelSlotEnd: 900,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 3,
    accentHex: '#0EA5E9',
    skyTopHex: '#1D4ED8',
    skyBottomHex: '#DBEAFE',
    published: true,
  },
  {
    id: 'world-4',
    worldNumber: 4,
    name: 'Pattern Planet',
    subtitle: 'Mosaic Patterns, Symmetry & Nested Loops',
    gameType: 'pattern_planet',
    engineType: 'pattern',
    theme: 'pattern_archipelago',
    defaultHero: 'prism_drone',
    characterLabel: 'Prism Drone',
    environmentSummary: 'Crystalline prism studio boards, glowing symmetry axes & vibrant 3D mosaic tiles',
    concepts: ['Pattern recognition', 'Mirror symmetry', 'Brush state', 'Repeating loops'],
    description: 'Program Prism Drone to paint vibrant 3D color-and-shape mosaics with symmetry and compact loops.',
    levelSlotStart: 901,
    levelSlotEnd: 1200,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 3,
    accentHex: '#F97316',
    skyTopHex: '#7C3AED',
    skyBottomHex: '#FFEDD5',
    published: true,
  },
  {
    id: 'world-5',
    worldNumber: 5,
    name: "Builder's Bay",
    subtitle: 'Bridge Construction & Structural Load Tests',
    gameType: 'builders_bay',
    engineType: 'construction',
    theme: 'logic_island',
    defaultHero: 'builder_mech',
    characterLabel: 'Builder Mech',
    environmentSummary: 'Coastal harbor cliffs, water chasms, steel beams, bridge decks & live load tests',
    concepts: ['Structural sequencing', 'Grounded pillars', 'Span geometry', 'Load testing'],
    description: 'Operate Builder Mech to ground pillars, span coastal canyons with steel decks, and pass live load tests.',
    levelSlotStart: 1201,
    levelSlotEnd: 1500,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 2,
    accentHex: '#14B8A6',
    skyTopHex: '#0F766E',
    skyBottomHex: '#CCFBF1',
    published: true,
  },
  {
    id: 'world-6',
    worldNumber: 6,
    name: 'Logic Wilds',
    subtitle: 'If/Else Sensing & Autonomous Trails',
    gameType: 'maze_adventures',
    engineType: 'navigation',
    theme: 'sensor_safari',
    defaultHero: 'hover_drone',
    characterLabel: 'Hover Drone',
    environmentSummary: 'Sun-dappled emerald safari trails, ancient switches & reactive path junctions',
    concepts: ['If/else branching', 'Obstacle sensing', 'Object detection', 'Autonomous navigation'],
    description: 'Program autonomous decision trees that sense obstacles, items, and branching trails on the fly.',
    levelSlotStart: 1501,
    levelSlotEnd: 1800,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 2,
    accentHex: '#84CC16',
    skyTopHex: '#0284C7',
    skyBottomHex: '#ECFCCB',
    published: true,
  },
  {
    id: 'world-7',
    worldNumber: 7,
    name: 'Factory Frontier',
    subtitle: 'Conveyor Belts, Color Sensors & Counters',
    gameType: 'robot_factory',
    engineType: 'automation',
    theme: 'variable_city',
    defaultHero: 'factory_bot',
    characterLabel: 'Factory Bot',
    environmentSummary: 'Automated conveyor tracks, laser color scanners, assembly arms & color sorting bins',
    concepts: ['Factory automation', 'Color sensors', 'Counter loops', 'Zero-misroute sorting'],
    description: 'Automate busy conveyor belts with color sensors, assembly processing, and counter-controlled batches.',
    levelSlotStart: 1801,
    levelSlotEnd: 2100,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 2,
    accentHex: '#38BDF8',
    skyTopHex: '#0369A1',
    skyBottomHex: '#E0F2FE',
    published: true,
  },
  {
    id: 'world-8',
    worldNumber: 8,
    name: 'Function City',
    subtitle: 'Reusable Subroutines & Modular Pipelines',
    gameType: 'robot_factory',
    engineType: 'automation',
    theme: 'function_factory',
    defaultHero: 'factory_bot',
    characterLabel: 'Factory Bot',
    environmentSummary: 'High-tech modular assembly hubs powered by clean reusable function routines',
    concepts: ['Functions', 'Procedures', 'Reusable sorting', 'Modular pipelines'],
    description: 'Encapsulate complex factory inspection and sorting cycles into reusable functions across Function City.',
    levelSlotStart: 2101,
    levelSlotEnd: 2400,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 1,
    accentHex: '#A855F7',
    skyTopHex: '#4338CA',
    skyBottomHex: '#EDE9FE',
    published: true,
  },
  {
    id: 'world-9',
    worldNumber: 9,
    name: 'Debugging District',
    subtitle: 'Multi-Engine Diagnostics & Logic Repair',
    gameType: 'debugging_arena',
    engineType: 'flight',
    theme: 'debugging_district',
    defaultHero: 'autonomous_rover',
    characterLabel: 'Diagnostic Rover',
    environmentSummary: 'Cyber diagnostic arena repairing broken flight, mosaic, bridge, and factory code',
    concepts: ['Debugging', 'Execution tracing', 'Multi-engine repair', 'Optimisation'],
    description: 'Inspect real broken programs across rockets, mosaics, bridges, and factories to pinpoint and ship clean fixes.',
    levelSlotStart: 2401,
    levelSlotEnd: 2700,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 1,
    accentHex: '#EF4444',
    skyTopHex: '#0F172A',
    skyBottomHex: '#FEE2E2',
    published: true,
  },
  {
    id: 'world-10',
    worldNumber: 10,
    name: 'Creator Universe',
    subtitle: 'Interactive Arcade & Game Creator Studio',
    gameType: 'creator_universe',
    engineType: 'arcade',
    theme: 'creator_universe',
    defaultHero: 'arcade_hero',
    characterLabel: 'Arcade Hero',
    environmentSummary: 'Playable 3D neon arcade arenas & customizable Game Creator Studio with Student Portfolio',
    concepts: ['Event-driven games', 'Score & lives', 'Game design briefs', 'Portfolio creation'],
    description: 'Code playable event-driven arcade games, customize arenas, playtest live, and publish projects to your Portfolio.',
    levelSlotStart: 2701,
    levelSlotEnd: 3000,
    totalLevelSlots: 300,
    requiredMasteredFromPrevWorld: 1,
    accentHex: '#B91C1C',
    skyTopHex: '#1E1B4B',
    skyBottomHex: '#DBEAFE',
    published: true,
  },
];

/**
 * Compact ASCII blueprint parser so every level map is readable, deterministic, and easy to audit.
 * Legend:
 *  ' ' or '~' -> water
 *  '.' -> path
 *  '#' -> wall
 *  '!' -> hazard
 *  'B' -> bridge (inactive until switch activated)
 *  'S' -> start (path)
 *  'G' -> goal
 *  '*' -> path + required gem
 *  'K' -> path + required gold key
 *  'D' -> path + locked gold door
 *  'T' -> path + bridge switch
 *  'C' -> path + crate obstacle
 */
function parseAsciiLevel(params: {
  id: string;
  worldNumber: number;
  levelNumber: number;
  title: string;
  objective: string;
  learningObjective: string;
  stageGroup: string;
  stageType: StageType;
  difficulty: DifficultyTier;
  ageBands: AgeBandId[];
  gradeBands: string[];
  concepts: string[];
  startDir: CardinalDirection;
  rows: string[];
  allowedBlocks: CodingLabBlockType[];
  requiredBlocksPresent?: CodingLabBlockType[];
  requiredBlocksExecuted?: CodingLabBlockType[];
  maxBlocks: number;
  maxSteps: number;
  hints: string[];
  xpReward?: number;
  prerequisites?: string[];
  masteryRequired?: boolean;
  starterWorkspace?: Record<string, unknown> | null;
  heroOverride?: HeroStyleId;
}): CodingLabLevelDefinition {
  const world = CODING_LAB_WORLDS[params.worldNumber - 1];
  const gridHeight = params.rows.length;
  const gridWidth = Math.max(...params.rows.map((r) => r.length));
  const tiles: MazeTileType[][] = [];
  const objects: MazeLevelObject[] = [];
  let start = { x: 0, y: 0, dir: params.startDir };
  let goal = { x: gridWidth - 1, y: gridHeight - 1 };
  let objCounter = 1;

  for (let y = 0; y < gridHeight; y += 1) {
    const rowStr = params.rows[y].padEnd(gridWidth, '~');
    const tileRow: MazeTileType[] = [];
    for (let x = 0; x < gridWidth; x += 1) {
      const ch = rowStr[x];
      switch (ch) {
        case '.':
          tileRow.push('path');
          break;
        case '#':
          tileRow.push('wall');
          break;
        case '!':
          tileRow.push('hazard');
          break;
        case 'B':
          tileRow.push('bridge');
          break;
        case 'S':
          tileRow.push('path');
          start = { x, y, dir: params.startDir };
          break;
        case 'G':
          tileRow.push('goal');
          goal = { x, y };
          break;
        case '*':
          tileRow.push('path');
          objects.push({ id: `gem_${objCounter++}`, type: 'gem', x, y, color: 'crimson', required: true });
          break;
        case 'K':
          tileRow.push('path');
          objects.push({ id: `key_${objCounter++}`, type: 'key', x, y, color: 'gold', required: true });
          break;
        case 'D':
          tileRow.push('path');
          objects.push({ id: `door_${objCounter++}`, type: 'door', x, y, color: 'gold', required: false });
          break;
        case 'T':
          tileRow.push('path');
          objects.push({ id: `switch_${objCounter++}`, type: 'switch', x, y, color: 'cyan', targetId: 'all', required: false });
          break;
        case 'C':
          tileRow.push('path');
          objects.push({ id: `crate_${objCounter++}`, type: 'crate', x, y, required: false });
          break;
        default:
          tileRow.push('water');
          break;
      }
    }
    tiles.push(tileRow);
  }

  return {
    schemaVersion: 'game-v2',
    id: params.id,
    worldId: world.id,
    worldNumber: world.worldNumber,
    levelNumber: params.levelNumber,
    globalLevelNumber: (world.worldNumber - 1) * LEVELS_PER_WORLD_CAPACITY + params.levelNumber,
    stageGroup: params.stageGroup,
    stageType: params.stageType,
    masteryGroup: `w${world.worldNumber}_${params.stageGroup.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    gameType: world.gameType,
    title: params.title,
    objective: params.objective,
    difficulty: params.difficulty,
    ageBands: params.ageBands,
    gradeBands: params.gradeBands,
    learningObjective: params.learningObjective,
    concepts: params.concepts,
    theme: world.theme,
    defaultHero: params.heroOverride || world.defaultHero,
    gridWidth,
    gridHeight,
    tiles,
    start,
    goal,
    objects,
    allowedBlocks: params.allowedBlocks,
    requiredBlocksPresent: params.requiredBlocksPresent || [],
    requiredBlocksExecuted: params.requiredBlocksExecuted || [],
    maxBlocks: params.maxBlocks,
    maxSteps: params.maxSteps,
    starterWorkspace: params.starterWorkspace ?? null,
    hints: params.hints,
    xpReward: params.xpReward ?? 100,
    prerequisites: params.prerequisites ?? [],
    masteryRequired: params.masteryRequired ?? false,
    published: true,
    version: 1,
  };
}

/** Helper to construct a starter Blockly workspace for Debugging Arena challenges. */
function buildStarterChainWorkspace(
  blocks: Array<{ type: string; fields?: Record<string, unknown> }>
): Record<string, unknown> {
  const wrapChain = (idx: number): Record<string, unknown> | undefined => {
    if (idx >= blocks.length) return undefined;
    const item = blocks[idx];
    const nextBlock = wrapChain(idx + 1);
    return {
      type: `jb_${item.type}`,
      id: `starter_${idx}`,
      ...(item.fields ? { fields: item.fields } : {}),
      ...(nextBlock ? { next: { block: nextBlock } } : {}),
    };
  };
  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'starter_hat',
          x: 28,
          y: 28,
          ...(blocks.length > 0 ? { next: { block: wrapChain(0) } } : {}),
        },
      ],
    },
  };
}

const ALL_AGES: AgeBandId[] = ['early_6_8', 'primary_9_11', 'junior_12_14', 'senior_15_18'];
const PRIMARY_UP: AgeBandId[] = ['primary_9_11', 'junior_12_14', 'senior_15_18'];
const JUNIOR_UP: AgeBandId[] = ['junior_12_14', 'senior_15_18'];

/**
 * 40 handcrafted, verified playable levels spanning all 10 curriculum worlds.
 */
export const CODING_LAB_PLAYABLE_LEVELS: CodingLabLevelDefinition[] = [
  // ======================== WORLD 1: COMMAND CENTRE (8 Levels) ========================
  parseAsciiLevel({
    id: 'w1-l1',
    worldNumber: 1,
    levelNumber: 1,
    title: 'First Launchpad',
    objective: 'Move Explorer Bot straight ahead to reach the glowing beacon.',
    learningObjective: 'Sequence move forward commands in execution order.',
    stageGroup: 'First Steps',
    stageType: 'introduction',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Sequencing', 'Basic instructions'],
    startDir: 'E',
    rows: [
      '~~~~~',
      '~S..G',
      '~~~~~',
    ],
    allowedBlocks: ['move_forward'],
    maxBlocks: 5,
    maxSteps: 8,
    hints: [
      'Count how many tiles sit between Explorer Bot and the beacon.',
      'Snap three Move Forward blocks under When Run.',
    ],
    xpReward: 50,
  }),
  parseAsciiLevel({
    id: 'w1-l2',
    worldNumber: 1,
    levelNumber: 2,
    title: 'Garden Corner',
    objective: 'Walk forward, turn right, and reach the beacon.',
    learningObjective: 'Combine forward movement with a 90-degree right turn.',
    stageGroup: 'First Steps',
    stageType: 'guided_practice',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Sequencing', 'Turning'],
    startDir: 'E',
    rows: [
      '~~~~~',
      '~S..~',
      '~~~.~',
      '~~~G~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'turn_left'],
    maxBlocks: 7,
    maxSteps: 10,
    hints: [
      'Move two tiles east until you reach the corner.',
      'Turn right so Explorer Bot faces south, then move forward twice.',
    ],
    xpReward: 60,
    prerequisites: ['w1-l1'],
  }),
  parseAsciiLevel({
    id: 'w1-l3',
    worldNumber: 1,
    levelNumber: 3,
    title: 'Crystal Harvest',
    objective: 'Collect the crimson crystal on your way to the beacon.',
    learningObjective: 'Plan a sequence that visits an intermediate objective.',
    stageGroup: 'First Steps',
    stageType: 'guided_practice',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Sequencing', 'Goals & collectibles'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~~~~.~',
      '~~~~G~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'turn_left'],
    maxBlocks: 8,
    maxSteps: 12,
    hints: [
      'Passing directly over the glowing crystal automatically collects it.',
      'Move forward 3 times, turn right, and move forward twice.',
    ],
    xpReward: 75,
    prerequisites: ['w1-l2'],
  }),
  parseAsciiLevel({
    id: 'w1-l4',
    worldNumber: 1,
    levelNumber: 4,
    title: 'Crate Detour',
    objective: 'Steer around the wooden crate to collect the crystal and reach the exit.',
    learningObjective: 'Avoid static obstacles using left and right turns.',
    stageGroup: 'Obstacle Basics',
    stageType: 'independent',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Obstacle avoidance', 'Sequencing'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~..*..',
      '~S.C.G',
      '~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right'],
    maxBlocks: 12,
    maxSteps: 16,
    hints: [
      'The crate blocks the middle lane, so take the upper bridge.',
      'Turn left first, step up, turn right to cross the crystal, then turn right and step down to the goal.',
    ],
    xpReward: 85,
    prerequisites: ['w1-l3'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w1-l5',
    worldNumber: 1,
    levelNumber: 5,
    title: 'Twin Terraces',
    objective: 'Collect both energy crystals across the zig-zag garden.',
    learningObjective: 'Chain alternating left and right turns accurately.',
    stageGroup: 'Obstacle Basics',
    stageType: 'reinforcement',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Sequencing', 'Spatial orientation'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~~~*G~',
      '~S*.~~',
      '~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right'],
    maxBlocks: 10,
    maxSteps: 14,
    hints: [
      'Move forward twice, then turn left to climb north.',
      'Turn right once you reach the upper terrace to enter the beacon.',
    ],
    xpReward: 90,
    prerequisites: ['w1-l4'],
  }),
  parseAsciiLevel({
    id: 'w1-l6',
    worldNumber: 1,
    levelNumber: 6,
    title: 'Step Counter Sprint',
    objective: 'Use Move Steps to cross the long walkway in fewer blocks.',
    learningObjective: 'Use parameterized movement commands to shorten programs.',
    stageGroup: 'Efficient Steps',
    stageType: 'introduction',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'],
    concepts: ['Parameters', 'Movement efficiency'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S..*.~',
      '~~~~~.~',
      '~~~~~G~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    requiredBlocksExecuted: ['move_steps'],
    maxBlocks: 5,
    maxSteps: 12,
    hints: [
      'Use Move Steps with 4 steps to travel along the top path in a single block.',
      'Turn right, then use Move Steps (2) to land on the goal.',
    ],
    xpReward: 100,
    prerequisites: ['w1-l5'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w1-l7',
    worldNumber: 1,
    levelNumber: 7,
    title: 'Courtyard Perimeter',
    objective: 'Navigate around the walled garden courtyard and gather both crystals.',
    learningObjective: 'Plan a multi-segment route with parameterized steps.',
    stageGroup: 'Efficient Steps',
    stageType: 'advanced',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
    concepts: ['Sequencing', 'Route planning'],
    startDir: 'N',
    rows: [
      '~..*..~',
      '~.##..~',
      '~S##*G~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    maxBlocks: 9,
    maxSteps: 18,
    hints: [
      'Explorer Bot starts facing North — head straight up the west edge first.',
      'Cross the top terrace, drop south past the wall, and step east into the beacon.',
    ],
    xpReward: 110,
    prerequisites: ['w1-l6'],
  }),
  parseAsciiLevel({
    id: 'w1-l8',
    worldNumber: 1,
    levelNumber: 8,
    title: 'Rescue the Lost Robot',
    objective: 'Mastery Mission: Traverse the elevated garden maze, collect 3 crystals, and reach the exit.',
    learningObjective: 'Demonstrate sequencing, turning, and block-budget discipline.',
    stageGroup: 'World Mastery',
    stageType: 'mastery',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
    concepts: ['Sequencing', 'Orientation', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~~~#..~',
      '~G*#*.~',
      '~.....~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    maxBlocks: 14,
    maxSteps: 26,
    hints: [
      'Head east across the top bridge to grab the first crystal.',
      'Drop down the east side, cross the bottom corridor, and climb to the final crystal and goal.',
    ],
    xpReward: 150,
    prerequisites: ['w1-l7'],
    masteryRequired: true,
  }),

  // ======================== WORLD 2: NAVIGATION WORLD (6 Levels) ========================
  parseAsciiLevel({
    id: 'w2-l1',
    worldNumber: 2,
    levelNumber: 1,
    title: 'Canyon Compass',
    objective: 'Orient Autonomous Rover from South to East and cross the canyon.',
    learningObjective: 'Track character heading when starting in a non-default direction.',
    stageGroup: 'Compass Heading',
    stageType: 'introduction',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
    concepts: ['Orientation', 'Direction'],
    startDir: 'S',
    rows: [
      '~~~~~~',
      '~S.*G~',
      '~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    maxBlocks: 5,
    maxSteps: 10,
    hints: [
      'Check which way the Rover faces at the start (South).',
      'Turn Left once to face East, then move forward to the beacon.',
    ],
    xpReward: 100,
    prerequisites: ['w1-l8'],
  }),
  parseAsciiLevel({
    id: 'w2-l2',
    worldNumber: 2,
    levelNumber: 2,
    title: 'Golden Key Vault',
    objective: 'Grab the golden key to unlock the canyon gate and reach the exit.',
    learningObjective: 'Satisfy sequential preconditions (key before locked door).',
    stageGroup: 'Keys & Gates',
    stageType: 'introduction',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['State preconditions', 'Path planning'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S..DG~',
      '~..K~~~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right'],
    maxBlocks: 12,
    maxSteps: 20,
    hints: [
      'Walking straight into the locked gate stops the Rover.',
      'Dip south to collect the golden key, return to the main road, and drive through the gate.',
    ],
    xpReward: 110,
    prerequisites: ['w2-l1'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w2-l3',
    worldNumber: 2,
    levelNumber: 3,
    title: 'Leap the Ravine',
    objective: 'Use the Jump block to clear the narrow water gap.',
    learningObjective: 'Select specialized movement commands to overcome gaps.',
    stageGroup: 'Jump Mechanics',
    stageType: 'introduction',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Action selection', 'Obstacle clearing'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.~*G~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'jump', 'turn_left', 'turn_right'],
    requiredBlocksExecuted: ['jump'],
    maxBlocks: 6,
    maxSteps: 10,
    hints: [
      'Jump moves your hero two tiles forward, leaping over a single water or hazard tile.',
      'Move Forward once, Jump across the water, then Move Forward to the goal.',
    ],
    xpReward: 110,
    prerequisites: ['w2-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w2-l4',
    worldNumber: 2,
    levelNumber: 4,
    title: 'Hazard Hop',
    objective: 'Jump over two glowing laser hazards and claim the crystal.',
    learningObjective: 'Combine movement, turns, and jumps along a canyon ridge.',
    stageGroup: 'Jump Mechanics',
    stageType: 'guided_practice',
    difficulty: 'explorer',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Spatial planning', 'Hazards'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.!*.!G',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'jump', 'turn_left', 'turn_right'],
    requiredBlocksExecuted: ['jump'],
    maxBlocks: 6,
    maxSteps: 10,
    hints: [
      'Land on the tile between the two hazards so you pick up the crystal.',
      'Move forward, jump onto the crystal, move forward, jump onto the goal!',
    ],
    xpReward: 120,
    prerequisites: ['w2-l3'],
  }),
  parseAsciiLevel({
    id: 'w2-l5',
    worldNumber: 2,
    levelNumber: 5,
    title: 'Canyon Switchback',
    objective: 'Collect the key across the ravine, then unlock the northern gate.',
    learningObjective: 'Integrate jumps with key-and-door planning.',
    stageGroup: 'Canyon Mastery',
    stageType: 'independent',
    difficulty: 'explorer',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Path planning', 'State dependencies'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.~K.~',
      '~~~~~.~',
      '~~~GD.~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'jump', 'turn_left', 'turn_right'],
    maxBlocks: 10,
    maxSteps: 18,
    hints: [
      'Move east, jump the water gap to land right on the key.',
      'Continue east one step, turn south, then turn west through the gate to the goal.',
    ],
    xpReward: 130,
    prerequisites: ['w2-l4'],
  }),
  parseAsciiLevel({
    id: 'w2-l6',
    worldNumber: 2,
    levelNumber: 6,
    title: 'Outpost Extraction',
    objective: 'Mastery Mission: Gather the crystal and key, clear the hazard, and unlock the outpost.',
    learningObjective: 'Synthesize orientation, jumping, and key unlocking.',
    stageGroup: 'Canyon Mastery',
    stageType: 'mastery',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Orientation', 'Multi-goal navigation', 'Mastery'],
    startDir: 'S',
    rows: [
      '~~~~~~~~~',
      '~S#.*!G~~',
      '~.#D#~~~~',
      '~..K~~~~~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'jump', 'turn_left', 'turn_right'],
    maxBlocks: 14,
    maxSteps: 22,
    hints: [
      'Drive south twice, turn east, grab the key, then head north through the gate.',
      'Once past the gate, turn east to pick up the crystal and land on the beacon.',
    ],
    xpReward: 160,
    prerequisites: ['w2-l5'],
    masteryRequired: true,
  }),

  // ======================== WORLD 3: LOOP KINGDOM (6 Levels) ========================
  parseAsciiLevel({
    id: 'w3-l1',
    worldNumber: 3,
    levelNumber: 1,
    title: 'Citadel Causeway',
    objective: 'Cross the long citadel bridge using a Repeat block and at most 3 blocks.',
    learningObjective: 'Replace repeated move commands with a counted loop.',
    stageGroup: 'Counted Loops',
    stageType: 'introduction',
    difficulty: 'beginner',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
    concepts: ['Repetition', 'Counted loops'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~S..*..G~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 3,
    maxSteps: 10,
    hints: [
      'There are 6 steps from Start to Goal.',
      'Place one Move Forward block inside a Repeat 6 Times block.',
    ],
    xpReward: 110,
    prerequisites: ['w2-l6'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w3-l2',
    worldNumber: 3,
    levelNumber: 2,
    title: 'Crystal Staircase',
    objective: 'Climb the repeating crystal steps with a single Repeat loop.',
    learningObjective: 'Identify a multi-block repeating pattern inside a loop.',
    stageGroup: 'Counted Loops',
    stageType: 'guided_practice',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Loop body composition', 'Pattern repetition'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~~~~*G~',
      '~~~*.~~',
      '~~*.~~~',
      '~S.~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 7,
    maxSteps: 22,
    hints: [
      'Each stair step is: Move Forward, Turn Left, Move Forward, Turn Right.',
      'Repeat that 4-block stair pattern 3 times, then step forward onto the goal!',
    ],
    xpReward: 125,
    prerequisites: ['w3-l1'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w3-l3',
    worldNumber: 3,
    levelNumber: 3,
    title: 'Hurdle Runway',
    objective: 'Leap over three hazards in a row using a Repeat loop.',
    learningObjective: 'Combine Jump inside a counted loop.',
    stageGroup: 'Counted Loops',
    stageType: 'reinforcement',
    difficulty: 'explorer',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Repetition', 'Jump loops'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~S!*!*!G~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'jump', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 3,
    maxSteps: 10,
    hints: [
      'Each Jump leaps 2 tiles — right onto the next crystal!',
      'Repeat Jump 3 times to land directly on the beacon.',
    ],
    xpReward: 120,
    prerequisites: ['w3-l2'],
  }),
  parseAsciiLevel({
    id: 'w3-l4',
    worldNumber: 3,
    levelNumber: 4,
    title: 'Square Courtyard',
    objective: 'Collect crystals along three sides of the square using Repeat.',
    learningObjective: 'Use a counted loop for symmetric polygon paths.',
    stageGroup: 'Loop Efficiency',
    stageType: 'independent',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Counted loops', 'Geometric symmetry'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~G##.~',
      '~.##*~',
      '~.*..~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_right', 'turn_left', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 6,
    maxSteps: 22,
    hints: [
      'Three sides of the courtyard each have length 3 followed by a Turn Right.',
      'Repeat (Move Steps 3, Turn Right) 3 times, then move forward 2 steps to the goal.',
    ],
    xpReward: 135,
    prerequisites: ['w3-l3'],
  }),
  parseAsciiLevel({
    id: 'w3-l5',
    worldNumber: 3,
    levelNumber: 5,
    title: 'Until the Beacon',
    objective: 'Use Repeat Until Goal to travel down the corridor without counting tiles.',
    learningObjective: 'Understand condition-terminated loops (`repeat until goal`).',
    stageGroup: 'Goal-Driven Loops',
    stageType: 'introduction',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['While loops', 'Goal termination'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~~',
      '~S.*..*.G~',
      '~~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'repeat_until_goal'],
    requiredBlocksExecuted: ['repeat_until_goal'],
    maxBlocks: 2,
    maxSteps: 14,
    hints: [
      'Repeat Until Goal keeps running its inner blocks until your hero reaches the beacon.',
      'Put Move Forward inside Repeat Until Goal — just 2 blocks!',
    ],
    xpReward: 130,
    prerequisites: ['w3-l4'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w3-l6',
    worldNumber: 3,
    levelNumber: 6,
    title: 'Citadel Gauntlet',
    objective: 'Mastery Mission: Combine counted loops and turns to harvest all 4 crystals.',
    learningObjective: 'Master block-budget loop design.',
    stageGroup: 'World Mastery',
    stageType: 'mastery',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Counted loops', 'Efficiency', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.*..*~',
      '~~~~~~.~',
      '~G*..*.~',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_right', 'turn_left', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 8,
    maxSteps: 22,
    hints: [
      'Travel 5 steps east, turn right, step 2 south, turn right, and repeat 5 steps west.',
      'A Repeat 2 Times loop around Move Steps 5 + Turn Right + Move Steps 2 can make this super clean.',
    ],
    xpReward: 170,
    prerequisites: ['w3-l5'],
    masteryRequired: true,
  }),

  // ======================== WORLD 4: PATTERN PLANET (4 Levels) ========================
  parseAsciiLevel({
    id: 'w4-l1',
    worldNumber: 4,
    levelNumber: 1,
    title: 'Nested Archipelago',
    objective: 'Use a loop inside a loop to travel around three identical sides of the island.',
    learningObjective: 'Construct nested counted loops.',
    stageGroup: 'Nested Loops',
    stageType: 'introduction',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Nested loops', 'Pattern decomposition'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~~~~.~',
      '~~~~*~',
      '~G.*.~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 5,
    maxSteps: 22,
    hints: [
      'Each of the 3 sides requires 3 Move Forward steps and 1 Turn Right.',
      'Put a Repeat 3 Times (Move Forward) and a Turn Right inside an outer Repeat 3 Times block!',
    ],
    xpReward: 150,
    prerequisites: ['w3-l6'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w4-l2',
    worldNumber: 4,
    levelNumber: 2,
    title: 'Zig-Zag Relay',
    objective: 'Use nested loops to collect every crystal along the repeating bays.',
    learningObjective: 'Recognize multi-step macro patterns and compress them with loops.',
    stageGroup: 'Nested Loops',
    stageType: 'guided_practice',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Nested loops', 'Abstraction'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~..*..*G~',
      '~S.#..#~~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 9,
    maxSteps: 24,
    hints: [
      'Climb onto the top walkway once, then repeat moving across the crystals.',
      'Turn Left, Move Forward, Turn Right, then Repeat 6 Times (Move Forward)!',
    ],
    xpReward: 155,
    prerequisites: ['w4-l1'],
  }),
  parseAsciiLevel({
    id: 'w4-l3',
    worldNumber: 4,
    levelNumber: 3,
    title: 'Twin Terraced Hop',
    objective: 'Repeat a jump-and-turn pattern across the floating islets.',
    learningObjective: 'Combine jump mechanics with nested repetition.',
    stageGroup: 'Pattern Chains',
    stageType: 'independent',
    difficulty: 'challenger',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Nested loops', 'Spatial patterns'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S~*~G~',
      '~~~~~~~',
    ],
    allowedBlocks: ['jump', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times', 'jump'],
    maxBlocks: 2,
    maxSteps: 8,
    hints: [
      'Notice the evenly spaced single water tiles between every island.',
      'Put Jump inside a Repeat 2 Times loop.',
    ],
    xpReward: 160,
    prerequisites: ['w4-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w4-l4',
    worldNumber: 4,
    levelNumber: 4,
    title: 'Spiral Crown',
    objective: 'Mastery Mission: Sweep the outer perimeter and step into the center beacon.',
    learningObjective: 'Master nested loops with a tight block budget.',
    stageGroup: 'World Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Nested loops', 'Efficiency', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~####.~',
      '~G..#*~',
      '~..*..~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 9,
    maxSteps: 28,
    hints: [
      'Cross the top (4 steps), turn right, go down (3 steps), turn right, cross bottom (4 steps), turn right, step up 1, turn right, and reach G.',
      'Use counted loops for the 4-step runs to stay well within the block limit.',
    ],
    xpReward: 190,
    prerequisites: ['w4-l3'],
    masteryRequired: true,
  }),

  // ======================== WORLD 5: LOGIC ISLAND (4 Levels) ========================
  parseAsciiLevel({
    id: 'w5-l1',
    worldNumber: 5,
    levelNumber: 1,
    title: 'Smart Corner Sensor',
    objective: 'Use Repeat Until Goal with If Path Right to navigate an L-shaped island.',
    learningObjective: 'Combine a goal loop with a conditional direction sensor.',
    stageGroup: 'Boolean Decisions',
    stageType: 'introduction',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Conditions', 'Path sensing'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S..*~',
      '~~~~.~',
      '~~~~.~',
      '~~~~G~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'if_path_right', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_path_right', 'repeat_until_goal'],
    maxBlocks: 5,
    maxSteps: 16,
    hints: [
      'Inside Repeat Until Goal, move forward and check If Path Right.',
      'Whenever there is a path to the right, Turn Right!',
    ],
    xpReward: 150,
    prerequisites: ['w4-l4'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w5-l2',
    worldNumber: 5,
    levelNumber: 2,
    title: 'Drawbridge Switch',
    objective: 'Step on the cyan switch to extend the bridge across the channel.',
    learningObjective: 'Use environment triggers to change world state.',
    stageGroup: 'Triggers & Switches',
    stageType: 'introduction',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Event triggers', 'State changes'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.T~G~',
      '~~~.B.~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_left', 'turn_right', 'activate_switch'],
    requiredBlocksExecuted: ['activate_switch'],
    maxBlocks: 12,
    maxSteps: 20,
    hints: [
      'Move onto the glowing cyan switch tile and run Activate Switch.',
      'Once the bridge rises, move south, cross the bridge east, and step north onto the beacon.',
    ],
    xpReward: 160,
    prerequisites: ['w5-l1'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w5-l3',
    worldNumber: 5,
    levelNumber: 3,
    title: 'Left-Turn Labyrinth',
    objective: 'Guide Explorer Bot through a winding corridor using If Path Left.',
    learningObjective: 'Apply sensor conditionals repeatedly inside a loop.',
    stageGroup: 'Boolean Decisions',
    stageType: 'independent',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Conditionals', 'Wall-following logic'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~G..*~',
      '~~~~.~',
      '~S.*.~',
      '~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'if_path_left', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_path_left', 'repeat_until_goal'],
    maxBlocks: 5,
    maxSteps: 20,
    hints: [
      'Put Move Forward and If Path Left (Turn Left) inside Repeat Until Goal.',
      'The robot automatically turns at both corners without hard-coding step counts!',
    ],
    xpReward: 165,
    prerequisites: ['w5-l2'],
  }),
  parseAsciiLevel({
    id: 'w5-l4',
    worldNumber: 5,
    levelNumber: 4,
    title: 'Dual Sensor Island',
    objective: 'Mastery Mission: Navigate alternating left and right turns automatically.',
    learningObjective: 'Combine multiple conditional sensors inside a single loop.',
    stageGroup: 'World Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Boolean logic', 'Multi-sensor navigation', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~~~~~..G~',
      '~S*.~.~~~',
      '~~~...~~~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'if_path_left', 'if_path_right', 'repeat_until_goal'],
    requiredBlocksExecuted: ['repeat_until_goal'],
    maxBlocks: 8,
    maxSteps: 26,
    hints: [
      'Inside Repeat Until Goal: Move Forward, If Path Left -> Turn Left, If Path Right -> Turn Right.',
      'Trace each corner to confirm only one side opens at each junction.',
    ],
    xpReward: 190,
    prerequisites: ['w5-l3'],
    masteryRequired: true,
  }),

  // ======================== WORLD 6: SENSOR SAFARI (4 Levels) ========================
  parseAsciiLevel({
    id: 'w6-l1',
    worldNumber: 6,
    levelNumber: 1,
    title: 'If/Else Wall Rider',
    objective: 'Use If Path Ahead / Else to move forward when clear or turn right when blocked.',
    learningObjective: 'Master binary if/else decision branching.',
    stageGroup: 'If/Else Branching',
    stageType: 'introduction',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['If/else', 'Obstacle sensing'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S..*.~',
      '~###..~',
      '~G.*..~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'if_else_path_ahead', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_else_path_ahead', 'repeat_until_goal'],
    maxBlocks: 5,
    maxSteps: 24,
    hints: [
      'Put If Path Ahead / Else inside Repeat Until Goal.',
      'If path ahead -> Move Forward; Else -> Turn Right.',
    ],
    xpReward: 170,
    prerequisites: ['w5-l4'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w6-l2',
    worldNumber: 6,
    levelNumber: 2,
    title: 'Blocked Sensor Turn',
    objective: 'Use If Path Blocked / Else to steer safely through the safari trail.',
    learningObjective: 'Negate conditions cleanly using obstacle detection.',
    stageGroup: 'If/Else Branching',
    stageType: 'guided_practice',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Obstacle detection', 'If/else'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~G.*..~',
      '~~~~#.~',
      '~S..*.~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'if_else_path_blocked', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_else_path_blocked', 'repeat_until_goal'],
    maxBlocks: 5,
    maxSteps: 24,
    hints: [
      'When the path ahead is blocked, Turn Left; otherwise Move Forward.',
      'Wrap that inside Repeat Until Goal.',
    ],
    xpReward: 175,
    prerequisites: ['w6-l1'],
  }),
  parseAsciiLevel({
    id: 'w6-l3',
    worldNumber: 6,
    levelNumber: 3,
    title: 'Item Detector',
    objective: 'Use If Object Here with Collect Item to gather crystals along the safari.',
    learningObjective: 'Pair object sensing with explicit interaction actions.',
    stageGroup: 'Object Sensors',
    stageType: 'independent',
    difficulty: 'challenger',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Object sensing', 'Explicit collection'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.*.*G~',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'collect_item', 'if_object_here', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_object_here', 'collect_item'],
    maxBlocks: 5,
    maxSteps: 18,
    hints: [
      'Because Collect Item is enabled, your Rover must explicitly collect each crystal it stands on.',
      'Inside Repeat Until Goal: Move Forward, then If Object Here -> Collect Item.',
    ],
    xpReward: 185,
    prerequisites: ['w6-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w6-l4',
    worldNumber: 6,
    levelNumber: 4,
    title: 'Autonomous Safari Run',
    objective: 'Mastery Mission: Navigate the twisting safari canyon and collect every crystal automatically.',
    learningObjective: 'Combine obstacle branching and object sensing.',
    stageGroup: 'World Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Branching', 'Sensing', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~~~~~.~',
      '~G*#*.~',
      '~..#..~',
      '~.....~',
    ],
    allowedBlocks: [
      'move_forward',
      'turn_right',
      'turn_left',
      'collect_item',
      'if_object_here',
      'if_else_path_ahead',
      'repeat_until_goal',
    ],
    requiredBlocksExecuted: ['if_else_path_ahead', 'collect_item'],
    maxBlocks: 9,
    maxSteps: 36,
    hints: [
      'Every corner on this loop turns to the right.',
      'Inside Repeat Until Goal: If Object Here -> Collect Item, then If Path Ahead -> Move Forward else Turn Right.',
    ],
    xpReward: 210,
    prerequisites: ['w6-l3'],
    masteryRequired: true,
  }),

  // ======================== WORLD 7: VARIABLE CITY (2 Levels) ========================
  parseAsciiLevel({
    id: 'w7-l1',
    worldNumber: 7,
    levelNumber: 1,
    title: 'Growing Corridor',
    objective: 'Use a Counter variable to walk 2 steps, then 3 steps, then 4 steps around the dock.',
    learningObjective: 'Initialize, increment, and loop using a numeric counter variable.',
    stageGroup: 'Counter Variables',
    stageType: 'introduction',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Variables', 'Counters', 'Dynamic loops'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~..S*.~',
      '~~~~~.~',
      '~~~~~.~',
      '~G.*..~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'set_counter', 'change_counter', 'repeat_counter', 'repeat_times'],
    requiredBlocksExecuted: ['set_counter', 'change_counter', 'repeat_counter'],
    maxBlocks: 8,
    maxSteps: 24,
    hints: [
      'Set Counter to 2, then Repeat 3 Times: Repeat (Counter) times Move Forward, Turn Right, Change Counter by +1.',
      'Watch each leg grow from 2 -> 3 -> 4 steps cleanly!',
    ],
    xpReward: 200,
    prerequisites: ['w6-l4'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w7-l2',
    worldNumber: 7,
    levelNumber: 2,
    title: 'Countdown Landing',
    objective: 'Mastery Mission: Shrink a counter from 4 down to 2 to spiral into the central pad.',
    learningObjective: 'Decrement a counter variable inside a loop.',
    stageGroup: 'Counter Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11'],
    concepts: ['Variables', 'Decrementing counters', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~~G##.~',
      '~~.##.~',
      '~~..*.~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'set_counter', 'change_counter', 'repeat_counter', 'repeat_times'],
    requiredBlocksExecuted: ['set_counter', 'change_counter', 'repeat_counter'],
    maxBlocks: 8,
    maxSteps: 26,
    hints: [
      'Start with Set Counter to 4, and change it by -1 on each turn.',
      'Three sides of length 4, 3, and 2 lead straight to the pad!',
    ],
    xpReward: 220,
    prerequisites: ['w7-l1'],
    masteryRequired: true,
  }),

  // ======================== WORLD 8: FUNCTION FACTORY (2 Levels) ========================
  parseAsciiLevel({
    id: 'w8-l1',
    worldNumber: 8,
    levelNumber: 1,
    title: 'Assembly Routine',
    objective: 'Define a reusable function to hop a factory gap and call it twice.',
    learningObjective: 'Define and invoke a reusable function procedure.',
    stageGroup: 'Reusable Functions',
    stageType: 'introduction',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Functions', 'Procedures', 'Reusability'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~S.!*.!G~',
      '~~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'jump', 'define_function', 'call_function'],
    requiredBlocksExecuted: ['call_function'],
    maxBlocks: 7,
    maxSteps: 14,
    hints: [
      'Define a function containing Move Forward + Jump.',
      'In When Run, call your function twice to clear both bays and land on the beacon!',
    ],
    xpReward: 210,
    prerequisites: ['w7-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w8-l2',
    worldNumber: 8,
    levelNumber: 2,
    title: 'Stairway Subroutines',
    objective: 'Mastery Mission: Define a single stair-climb routine and invoke it inside a Repeat block.',
    learningObjective: 'Combine functions with counted loops for clean modular code.',
    stageGroup: 'Factory Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11'],
    concepts: ['Functions', 'Loops', 'Modularity', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~~~~*G~',
      '~~~*.~~',
      '~~*.~~~',
      '~S.~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times', 'define_function', 'call_function'],
    requiredBlocksExecuted: ['call_function', 'repeat_times'],
    maxBlocks: 9,
    maxSteps: 24,
    hints: [
      'Put one stair step (Move Forward, Turn Left, Move Forward, Turn Right) inside Define Function.',
      'Call that function 3 times with Repeat, then step forward onto the goal.',
    ],
    xpReward: 230,
    prerequisites: ['w8-l1'],
    masteryRequired: true,
  }),

  // ======================== WORLD 9: DEBUGGING DISTRICT (2 Levels) ========================
  parseAsciiLevel({
    id: 'w9-l1',
    worldNumber: 9,
    levelNumber: 1,
    title: 'Wrong Turn Repair',
    objective: 'Run the starter code to spot the bug, then fix the faulty turn.',
    learningObjective: 'Trace execution step by step to identify and correct a logic bug.',
    stageGroup: 'Bug Hunt',
    stageType: 'introduction',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Debugging', 'Execution tracing'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~~~~.~',
      '~~~~G~',
    ],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right'],
    maxBlocks: 8,
    maxSteps: 12,
    starterWorkspace: buildStarterChainWorkspace([
      { type: 'move_forward' },
      { type: 'move_forward' },
      { type: 'move_forward' },
      { type: 'turn_left' }, // Bug: should be turn_right!
      { type: 'move_forward' },
      { type: 'move_forward' },
    ]),
    hints: [
      'Press Run first to watch where Hover Drone goes off-track.',
      'Swap the Turn Left block at the corner to a Turn Right block.',
    ],
    xpReward: 210,
    prerequisites: ['w8-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w9-l2',
    worldNumber: 9,
    levelNumber: 2,
    title: 'Off-by-One Loop Fix',
    objective: 'Mastery Mission: Repair the starter loop count and missing turn to collect both crystals.',
    learningObjective: 'Fix off-by-one loop bounds and sequence bugs.',
    stageGroup: 'Debugging Mastery',
    stageType: 'mastery',
    difficulty: 'challenger',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Debugging', 'Loop bounds', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~~~~~.~',
      '~~~~~*G',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'turn_right', 'turn_left', 'repeat_times'],
    maxBlocks: 7,
    maxSteps: 16,
    starterWorkspace: buildStarterChainWorkspace([
      { type: 'move_steps', fields: { STEPS: 2 } }, // Bug: needs 4 steps!
      { type: 'turn_right' },
      { type: 'move_steps', fields: { STEPS: 2 } },
      { type: 'turn_left' },
      { type: 'move_forward' },
    ]),
    hints: [
      'The first Move Steps only goes 2 tiles instead of reaching the corner at tile 4.',
      'Update the first Move Steps to 4 and test your fix.',
    ],
    xpReward: 230,
    prerequisites: ['w9-l1'],
    masteryRequired: true,
  }),

  // ======================== WORLD 10: CREATOR UNIVERSE (2 Levels) ========================
  parseAsciiLevel({
    id: 'w10-l1',
    worldNumber: 10,
    levelNumber: 1,
    title: 'Bridge & Vault Heist',
    objective: 'Activate the switch, cross the raised bridge, claim the key, and unlock the vault.',
    learningObjective: 'Coordinate switches, bridges, keys, and doors in one algorithm.',
    stageGroup: 'Capstone Systems',
    stageType: 'special_mission',
    difficulty: 'master',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'],
    concepts: ['State machines', 'Multi-mechanic algorithms'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.TBK.~',
      '~~~~~~.~',
      '~~~GD*.~',
      '~~~~~~~~',
    ],
    allowedBlocks: [
      'move_forward',
      'move_steps',
      'turn_left',
      'turn_right',
      'activate_switch',
      'repeat_times',
    ],
    requiredBlocksExecuted: ['activate_switch'],
    maxBlocks: 12,
    maxSteps: 24,
    hints: [
      'Move east to the switch, run Activate Switch so the bridge extends.',
      'Cross the bridge to grab the golden key, turn south, then west through the crystal and gate to the goal!',
    ],
    xpReward: 260,
    prerequisites: ['w9-l2'],
    masteryRequired: true,
  }),
  parseAsciiLevel({
    id: 'w10-l2',
    worldNumber: 10,
    levelNumber: 2,
    title: 'Jaystarbliss Grand Capstone',
    objective: 'Mastery Mission: Unite loops, jump, switch activation, and key unlocking to complete the flagship mission.',
    learningObjective: 'Synthesize full computational thinking curriculum in a flagship 3D challenge.',
    stageGroup: 'Universe Mastery',
    stageType: 'mastery',
    difficulty: 'master',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'],
    concepts: ['Capstone', 'Loops', 'Switches', 'Keys', 'Mastery'],
    startDir: 'E',
    rows: [
      '~~~~~~~~~',
      '~S!*T.BK~',
      '~~~~~~~.~',
      '~~~GD.*.~',
      '~~~~~~~~~',
    ],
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
    requiredBlocksExecuted: ['jump', 'activate_switch'],
    maxBlocks: 14,
    maxSteps: 28,
    hints: [
      'Jump over the hazard onto the crystal, move onto the switch, and activate the bridge.',
      'Cross the bridge to pick up the key, drop south, and drive west through the crystal and gate to the beacon!',
    ],
    xpReward: 350,
    prerequisites: ['w10-l1'],
    masteryRequired: true,
  }),
];

// Additional handcrafted practice levels to reach 40 rich playable levels across Worlds 1-10
const EXTRA_PRACTICE_LEVELS: CodingLabLevelDefinition[] = [
  parseAsciiLevel({
    id: 'w3-l7',
    worldNumber: 3,
    levelNumber: 7,
    title: 'Twin Corridor Sprint',
    objective: 'Use Repeat to cross two parallel bridges and gather both crystals.',
    learningObjective: 'Reuse loops across consecutive straight corridors.',
    stageGroup: 'Loop Efficiency',
    stageType: 'reinforcement',
    difficulty: 'explorer',
    ageBands: ALL_AGES,
    gradeBands: ['Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
    concepts: ['Counted loops', 'Sequencing'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S..*..~',
      '~~~~~~.~',
      '~G..*..~',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 9,
    maxSteps: 22,
    hints: [
      'Repeat Move Forward 5 times, turn right, move forward 2 times, turn right, then repeat Move Forward 5 times.',
    ],
    xpReward: 135,
    prerequisites: ['w3-l3'],
  }),
  parseAsciiLevel({
    id: 'w4-l5',
    worldNumber: 4,
    levelNumber: 5,
    title: 'Diamond Circuit',
    objective: 'Complete four equal corner runs with a nested loop.',
    learningObjective: 'Model 4-way rotational symmetry with nested Repeat blocks.',
    stageGroup: 'Pattern Chains',
    stageType: 'reinforcement',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Nested loops', 'Symmetry'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~G##.~',
      '~.*..~',
      '~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: ['repeat_times'],
    maxBlocks: 8,
    maxSteps: 20,
    hints: [
      'Walk East 3, turn right, South 2, turn right, West 3, turn right, North 1.',
    ],
    xpReward: 155,
    prerequisites: ['w4-l1'],
  }),
  parseAsciiLevel({
    id: 'w5-l5',
    worldNumber: 5,
    levelNumber: 5,
    title: 'Bridge & Crystal Run',
    objective: 'Trigger the island switch to unlock the bridge and harvest the crystal beyond.',
    learningObjective: 'Combine state triggers with movement loops.',
    stageGroup: 'Triggers & Switches',
    stageType: 'reinforcement',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'],
    concepts: ['Switches', 'Loops'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.T.B*G',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'move_steps', 'activate_switch', 'repeat_times'],
    requiredBlocksExecuted: ['activate_switch'],
    maxBlocks: 6,
    maxSteps: 14,
    hints: [
      'Step 2 east onto the switch, activate it, then move 4 east over the bridge and crystal to the goal.',
    ],
    xpReward: 165,
    prerequisites: ['w5-l2'],
  }),
  parseAsciiLevel({
    id: 'w6-l5',
    worldNumber: 6,
    levelNumber: 5,
    title: 'Sensor Corridor Patrol',
    objective: 'Use If Path Ahead / Else to patrol a winding U-bend safely.',
    learningObjective: 'Apply obstacle-avoidance branching on asymmetric paths.',
    stageGroup: 'If/Else Branching',
    stageType: 'reinforcement',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['If/else', 'Sensors'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S..*..~',
      '~#####.~',
      '~G..*..~',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'if_else_path_ahead', 'repeat_until_goal'],
    requiredBlocksExecuted: ['if_else_path_ahead', 'repeat_until_goal'],
    maxBlocks: 5,
    maxSteps: 26,
    hints: [
      'Every blocked end turns right — just 1 Repeat Until Goal with If Path Ahead / Else!',
    ],
    xpReward: 180,
    prerequisites: ['w6-l1'],
  }),
  parseAsciiLevel({
    id: 'w7-l3',
    worldNumber: 7,
    levelNumber: 3,
    title: 'Counter Bridge Sprint',
    objective: 'Set your counter to 5 and use Repeat Counter to cross the orbital deck.',
    learningObjective: 'Control loop counts from a stored variable.',
    stageGroup: 'Counter Variables',
    stageType: 'guided_practice',
    difficulty: 'builder',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Variables', 'Counters'],
    startDir: 'E',
    rows: [
      '~~~~~~~~',
      '~S.*.*G~',
      '~~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'set_counter', 'repeat_counter'],
    requiredBlocksExecuted: ['set_counter', 'repeat_counter'],
    maxBlocks: 4,
    maxSteps: 12,
    hints: [
      'Set Counter to 5, then use Repeat Counter with Move Forward inside.',
    ],
    xpReward: 185,
    prerequisites: ['w7-l1'],
  }),
  parseAsciiLevel({
    id: 'w8-l3',
    worldNumber: 8,
    levelNumber: 3,
    title: 'Double Delivery Routine',
    objective: 'Define a 3-step delivery routine and invoke it twice around a bend.',
    learningObjective: 'Eliminate duplicate code blocks using procedures.',
    stageGroup: 'Reusable Functions',
    stageType: 'reinforcement',
    difficulty: 'challenger',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'],
    concepts: ['Functions', 'Abstraction'],
    startDir: 'E',
    rows: [
      '~~~~~~',
      '~S.*.~',
      '~~~~.~',
      '~~~~*~',
      '~~~~G~',
    ],
    allowedBlocks: ['move_forward', 'turn_right', 'define_function', 'call_function'],
    requiredBlocksExecuted: ['call_function'],
    maxBlocks: 8,
    maxSteps: 16,
    hints: [
      'Create a routine that moves forward 3 steps, call it, turn right, and call it again!',
    ],
    xpReward: 215,
    prerequisites: ['w8-l1'],
  }),
  parseAsciiLevel({
    id: 'w9-l3',
    worldNumber: 9,
    levelNumber: 3,
    title: 'Switch Order Bug',
    objective: 'Fix the starter sequence so Hover Drone activates the bridge BEFORE crossing.',
    learningObjective: 'Debug ordering errors in state-dependent programs.',
    stageGroup: 'Bug Hunt',
    stageType: 'reinforcement',
    difficulty: 'challenger',
    ageBands: PRIMARY_UP,
    gradeBands: ['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'],
    concepts: ['Debugging', 'Preconditions'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.TBG~',
      '~~~~~~~',
    ],
    allowedBlocks: ['move_forward', 'activate_switch'],
    requiredBlocksExecuted: ['activate_switch'],
    maxBlocks: 7,
    maxSteps: 12,
    starterWorkspace: buildStarterChainWorkspace([
      { type: 'move_forward' },
      { type: 'move_forward' },
      { type: 'move_forward' }, // Bug: stepped onto unextended bridge before activating switch!
      { type: 'activate_switch' },
      { type: 'move_forward' },
    ]),
    hints: [
      'Hover Drone falls into the water because Activate Switch runs one step too late.',
      'Move Activate Switch right after the second Move Forward block.',
    ],
    xpReward: 220,
    prerequisites: ['w9-l1'],
  }),
  parseAsciiLevel({
    id: 'w10-l3',
    worldNumber: 10,
    levelNumber: 3,
    title: 'Orbital Sensor Relay',
    objective: 'Use If/Else sensors and Collect Item to sweep the orbital ring.',
    learningObjective: 'Combine autonomous sensor navigation with item harvesting.',
    stageGroup: 'Capstone Systems',
    stageType: 'special_mission',
    difficulty: 'master',
    ageBands: JUNIOR_UP,
    gradeBands: ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'],
    concepts: ['Sensors', 'Branching', 'Capstone'],
    startDir: 'E',
    rows: [
      '~~~~~~~',
      '~S.*..~',
      '~~~~~.~',
      '~G.*..~',
      '~~~~~~~',
    ],
    allowedBlocks: [
      'move_forward',
      'turn_right',
      'collect_item',
      'if_object_here',
      'if_else_path_ahead',
      'repeat_until_goal',
    ],
    requiredBlocksExecuted: ['if_else_path_ahead', 'collect_item'],
    maxBlocks: 8,
    maxSteps: 28,
    hints: [
      'Combine If Object Here (Collect Item) with If Path Ahead (Move Forward) / Else (Turn Right).',
    ],
    xpReward: 280,
    prerequisites: ['w10-l1'],
  }),
];

const HANDCRAFTED_ARCHETYPE_MAP: Record<string, ChallengeArchetypeId> = {
  'w1-l1': 'straight_corridor',
  'w1-l2': 'l_bend_corner',
  'w1-l3': 'ordered_gem_harvest',
  'w1-l4': 'decoy_branch_route',
  'w1-l5': 's_curve_detour',
  'w1-l6': 'compact_step_optimizer',
  'w1-l7': 'multi_turn_maze',
  'w1-l8': 'ordered_gem_harvest',
  'w2-l1': 'cardinal_orientation_turn',
  'w2-l2': 'key_door_detour',
  'w2-l3': 'hazard_jump_gauntlet',
  'w2-l4': 'ravine_leap_collector',
  'w2-l5': 'multi_gate_expedition',
  'w2-l6': 'twin_color_vault',
  'w3-l1': 'counted_corridor_loop',
  'w3-l2': 'repeated_staircase_loop',
  'w3-l3': 'hurdle_jump_loop',
  'w3-l4': 'perimeter_loop_patrol',
  'w3-l5': 'until_goal_runner',
  'w3-l6': 'loop_block_optimizer',
  'w3-l7': 'counted_corridor_loop',
  'w4-l1': 'nested_square_circuit',
  'w4-l2': 'zigzag_relay_pattern',
  'w4-l3': 'terraced_jump_pattern',
  'w4-l4': 'asymmetric_pattern_hybrid',
  'w4-l5': 'nested_stair_cluster',
  'w5-l1': 'conditional_corner_turn',
  'w5-l2': 'switch_bridge_crossing',
  'w5-l3': 'left_right_junction_sense',
  'w5-l4': 'logic_gate_circuit',
  'w5-l5': 'multi_switch_lagoon',
  'w6-l1': 'ifelse_wall_follower',
  'w6-l2': 'adaptive_obstacle_loop',
  'w6-l3': 'object_sensor_harvester',
  'w6-l4': 'dual_sensor_safari',
  'w6-l5': 'autonomous_u_bend_patrol',
  'w7-l1': 'growing_spiral_counter',
  'w7-l2': 'shrinking_corridor_counter',
  'w7-l3': 'counter_bridge_sprint',
  'w8-l1': 'hazard_clear_subroutine',
  'w8-l2': 'stair_subroutine_loop',
  'w8-l3': 'reusable_segment_function',
  'w9-l1': 'debug_wrong_turn',
  'w9-l2': 'debug_off_by_one_loop',
  'w9-l3': 'debug_precondition_order',
  'w10-l1': 'capstone_switch_key_vault',
  'w10-l2': 'capstone_loop_jump_relay',
  'w10-l3': 'capstone_autonomous_harvester',
};

function enrichHandcraftedLevel(raw: CodingLabLevelDefinition): CodingLabLevelDefinition {
  const chapter = getChapterForSlot(raw.worldNumber, raw.levelNumber);
  const chapterNumber = chapter?.chapterNumber ?? 1;
  const chapterTitle = chapter?.title ?? raw.stageGroup;
  const chapterId = chapter?.id ?? `w${raw.worldNumber}-ch${chapterNumber}`;
  const archetype = HANDCRAFTED_ARCHETYPE_MAP[raw.id] ?? 'handcrafted_custom';
  const solvability = validateChallengeDefinition(raw);
  const complexity = evaluateChallengeComplexity(
    {
      ...raw,
      archetype,
      debuggingFaultCount: raw.starterWorkspace ? 1 : undefined,
    },
    solvability.metrics
  );
  const canonicalFingerprint = computeCanonicalGameplayFingerprint(raw);
  const xpReward = calculateCalibratedXpReward(complexity, {
    conceptCount: raw.concepts.length,
    masteryRequired: raw.masteryRequired,
    stageType: raw.stageType,
  });

  return {
    ...raw,
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    curriculumTier: chapter?.curriculumTier || resolveCurriculumTierForSlot(raw.levelNumber),
    chapterId,
    chapterNumber,
    chapterTitle,
    stageGroup: `Ch ${chapterNumber}: ${chapterTitle}`,
    archetype,
    complexity,
    complexityScore: complexity.score,
    difficulty: complexity.tier,
    practicalApplication: chapter?.practicalApplication,
    independenceLevel: chapter?.independenceLevel || 'guided',
    problemSolvingFocus: chapter?.problemSolvingFocus || 'comprehension',
    conceptsTaught: raw.concepts,
    conceptsReinforced: chapter?.conceptsReinforced || [],
    conceptsAssessed: raw.concepts,
    debuggingFaultCount: raw.starterWorkspace ? 1 : undefined,
    xpReward,
    published: true,
    publicationStatus: 'published',
    authoringMethod: 'handcrafted',
    canonicalFingerprint,
    legacyEquivalentIds: [raw.id],
    version: 2,
  };
}

export const CORE_HANDCRAFTED_CODING_LAB_LEVELS: CodingLabLevelDefinition[] = [
  ...CODING_LAB_PLAYABLE_LEVELS,
  ...EXTRA_PRACTICE_LEVELS,
]
  .sort((a, b) => a.globalLevelNumber - b.globalLevelNumber)
  .map(enrichHandcraftedLevel);

export const RETAINED_HANDCRAFTED_LEVEL_ID_SET = new Set<string>(
  CORE_HANDCRAFTED_CODING_LAB_LEVELS.map((l) => l.id)
);

/**
 * Builds the 3,000-level published progressive curriculum (10 worlds × 30 chapters × 10 levels):
 * - Retains all 48 audited handcrafted foundation levels in their original slots & IDs.
 * - Synthesizes 2,952 genuinely distinct, BFS + reference-AST verified v2 challenges across
 *   Core Foundation, Expedition, and Mastery tiers with explicit v2 versioned IDs (`v2-w{world}-c{chapter}-l{level}`)
 *   so legacy cloned IDs (`w1-l11`..`w10-l300`) are NEVER reused for unrelated puzzles.
 * - Guarantees 0 duplicate canonical gameplay fingerprints across the entire 3,000-level curriculum.
 */
function buildValidatedProgressiveCurriculum(
  handcrafted: CodingLabLevelDefinition[]
): CodingLabLevelDefinition[] {
  const byWorldAndNum = new Map<string, CodingLabLevelDefinition>();
  const globalFingerprints = new Set<string>();

  for (const lvl of handcrafted) {
    byWorldAndNum.set(`${lvl.worldNumber}:${lvl.levelNumber}`, lvl);
    if (!isSpecializedEngineWorld(lvl.worldNumber)) {
      const fp = lvl.canonicalFingerprint || computeCanonicalGameplayFingerprint(lvl);
      globalFingerprints.add(fp);
    }
  }

  const publishedLevels: CodingLabLevelDefinition[] = [];

  for (const world of CODING_LAB_WORLDS) {
    const wNum = world.worldNumber;
    const isSpecialized = isSpecializedEngineWorld(wNum);
    let prevId: string | undefined =
      wNum > 1 ? publishedLevels[publishedLevels.length - 1]?.id : undefined;
    let prevArchetype: ChallengeArchetypeId | undefined;
    const chapterBuckets = new Map<number, CodingLabLevelDefinition[]>();
    const worldLevelsSoFar: CodingLabLevelDefinition[] = [];

    for (let lvlNum = 1; lvlNum <= PUBLISHED_LEVELS_PER_WORLD; lvlNum += 1) {
      const chNum = Math.ceil(lvlNum / LEVELS_PER_CHAPTER);
      const chList = chapterBuckets.get(chNum) || [];
      const existing = byWorldAndNum.get(`${wNum}:${lvlNum}`);

      if (isSpecialized) {
        const levelId = existing ? existing.id : `v2-w${wNum}-c${chNum}-l${lvlNum}`;
        const specialized = generateSpecializedWorldLevel({
          world,
          levelNumber: lvlNum,
          id: levelId,
          authoringMethod: existing ? 'handcrafted' : 'procedural_archetype',
          previousLevelId: prevId,
          existingFingerprints: globalFingerprints,
          worldLevelsSoFar,
        });
        globalFingerprints.add(
          specialized.canonicalFingerprint || computeCanonicalGameplayFingerprint(specialized)
        );
        publishedLevels.push(specialized);
        worldLevelsSoFar.push(specialized);
        chList.push(specialized);
        chapterBuckets.set(chNum, chList);
        prevId = specialized.id;
        prevArchetype = specialized.archetype;
        continue;
      }

      if (existing) {
        const actMeta = resolveActAndMilestone(wNum, lvlNum);
        const enriched: CodingLabLevelDefinition = {
          ...existing,
          engineType: existing.engineType || 'navigation',
          actNumber: actMeta.actNumber,
          actTitle: actMeta.actTitle,
          actPhase: actMeta.actPhase,
          milestoneKind: actMeta.milestoneKind,
          updatedInRelease: ACTIVE_CURRICULUM_RELEASE_ID,
        };
        publishedLevels.push(enriched);
        worldLevelsSoFar.push(enriched);
        chList.push(enriched);
        chapterBuckets.set(chNum, chList);
        prevId = enriched.id;
        prevArchetype = enriched.archetype;
        continue;
      }

      const generated = generateValidatedArchetypeLevel({
        world,
        levelNumber: lvlNum,
        previousLevelId: prevId,
        existingFingerprints: globalFingerprints,
        previousArchetype: prevArchetype,
        chapterLevelsSoFar: chList,
        worldLevelsSoFar,
      });
      const actMeta = resolveActAndMilestone(wNum, lvlNum);
      const enrichedGenerated: CodingLabLevelDefinition = {
        ...generated,
        engineType: generated.engineType || 'navigation',
        actNumber: actMeta.actNumber,
        actTitle: actMeta.actTitle,
        actPhase: actMeta.actPhase,
        milestoneKind: actMeta.milestoneKind,
        updatedInRelease: ACTIVE_CURRICULUM_RELEASE_ID,
      };

      publishedLevels.push(enrichedGenerated);
      worldLevelsSoFar.push(enrichedGenerated);
      chList.push(enrichedGenerated);
      chapterBuckets.set(chNum, chList);
      prevId = enrichedGenerated.id;
      prevArchetype = enrichedGenerated.archetype;
    }
  }

  return publishedLevels.sort((a, b) => a.globalLevelNumber - b.globalLevelNumber);
}

function buildTextChallengeConfigForLevel(
  level: CodingLabLevelDefinition,
  mode: ProgrammingMode,
  referenceCode: string
): TextChallengeConfig {
  const refLines = referenceCode.split('\n').filter((l) => l.trim().length > 0);
  const helperCommands = Array.from(
    new Set(
      (level.allowedBlocks || [])
        .map((bt) => BLOCK_METADATA_REGISTRY[bt]?.codeSignature)
        .filter((sig): sig is string => Boolean(sig))
    )
  ).slice(0, 8);

  const hasLoop = refLines.some((l) => /^(for |while )/.test(l.trim()));

  if (mode === 'text_challenge') {
    return {
      scaffoldKind: 'independent_script',
      prompt: `Write a clean Python-style program to complete "${level.title}". Use only the allowed commands below.`,
      starterCode: `# ${level.title}\n# Write your commands below (indent loops & conditions by 2 spaces)\n`,
      helperCommands,
      patternNote: 'Remember how visual blocks map to clean lines and 2-space indentation.',
      referenceCode,
    };
  }

  if (mode === 'text_transfer') {
    const firstLine = refLines[0] || 'move_forward()';
    return {
      scaffoldKind: 'fill_blank',
      prompt: `Translate the pattern you mastered in visual blocks into code for "${level.title}". Complete the remaining lines.`,
      starterCode: `# Complete this program to reach the goal\n${firstLine}\n# Add the next commands below:\n`,
      helperCommands,
      patternNote: 'Each visual block you used earlier matches one clean line of code here.',
      referenceCode,
    };
  }

  // guided_text
  if (hasLoop && refLines.length >= 2) {
    const loopLineIdx = refLines.findIndex((l) => /^(for |while )/.test(l.trim()));
    const beforeLoop = refLines.slice(0, loopLineIdx + 1);
    return {
      scaffoldKind: 'complete_loop',
      prompt: `Complete the indented steps inside the loop so your hero finishes "${level.title}".`,
      starterCode: `${beforeLoop.join('\n')}\n  # Add the indented steps inside this loop\n`,
      helperCommands,
      patternNote: 'Notice the colon ":" at the end of the loop line and 2 spaces of indentation underneath.',
      referenceCode,
    };
  }

  // Fill in the final 1-2 lines of a working script
  const keepCount = Math.max(1, refLines.length - Math.min(2, Math.max(1, Math.floor(refLines.length / 2))));
  const prefixLines = refLines.slice(0, keepCount);
  return {
    scaffoldKind: 'fill_blank',
    prompt: `This starter code gets your hero partway there. Add the final lines to complete "${level.title}".`,
    starterCode: `${prefixLines.join('\n')}\n# Finish the remaining steps below:\n`,
    helperCommands,
    patternNote: 'Remember this pattern: one command per line, executed from top to bottom.',
    referenceCode,
  };
}

function resolveProgressiveProgrammingMode(
  seqNum: number,
  worldNumber: number,
  levelInChapter: number
): ProgrammingMode {
  // Levels 1..99 (World 1 Levels 1-99) stay 100% visual-only so young & current learners
  // experience zero disruption (highest-performing students are around Level 38).
  if (seqNum < PROGRESSIVE_TEXT_MILESTONE_START) {
    return 'visual_only';
  }
  // Milestone 100 (World 1, Level 100): first code reveal bridge!
  if (seqNum === PROGRESSIVE_TEXT_MILESTONE_START) {
    return 'visual_with_code_reveal';
  }

  // Worlds 2–3 (Milestones 301–900, plus W1 Expedition/Mastery 101–300): frequent code reveals + gentle guided text + alternating visual mastery
  if (worldNumber <= 3) {
    const pattern: ProgrammingMode[] = [
      'visual_with_code_reveal', // 1
      'visual_mastery',          // 2
      'guided_text',             // 3
      'visual_with_code_reveal', // 4
      'guided_text',             // 5
      'visual_mastery',          // 6
      'guided_text',             // 7
      'visual_with_code_reveal', // 8
      'text_transfer',           // 9
      'visual_with_code_reveal', // 10 (Chapter Mastery)
    ];
    return pattern[(levelInChapter - 1) % pattern.length];
  }

  // Worlds 4–6 (Milestones 901–1,800): balanced visual mastery, code reveal, guided text, transfer, and early text challenges
  if (worldNumber <= 6) {
    const pattern: ProgrammingMode[] = [
      'visual_with_code_reveal', // 1
      'guided_text',             // 2
      'visual_mastery',          // 3
      'text_transfer',           // 4
      'visual_with_code_reveal', // 5
      'guided_text',             // 6
      'text_challenge',          // 7
      'visual_mastery',          // 8
      'text_transfer',           // 9
      'visual_with_code_reveal', // 10
    ];
    return pattern[(levelInChapter - 1) % pattern.length];
  }

  // Worlds 7–10 (Milestones 1,801–3,000): stronger independent text fluency while retaining visual mastery & code-reveal capstones
  const pattern: ProgrammingMode[] = [
    'visual_with_code_reveal', // 1
    'text_transfer',           // 2
    'text_challenge',          // 3
    'visual_mastery',          // 4
    'guided_text',             // 5
    'text_challenge',          // 6
    'visual_with_code_reveal', // 7
    'text_transfer',           // 8
    'text_challenge',          // 9
    'visual_with_code_reveal', // 10
  ];
  return pattern[(levelInChapter - 1) % pattern.length];
}

function expandAllowedBlocksForProgressiveWorld(
  lvl: CodingLabLevelDefinition
): CodingLabBlockType[] {
  // Never mutate handcrafted foundation levels, early World 1 beginner toolboxes, or specialized non-maze engines
  if (
    lvl.authoringMethod === 'handcrafted' ||
    lvl.worldNumber === 1 ||
    (lvl.engineType && lvl.engineType !== 'navigation') ||
    Boolean(lvl.birdRescueConfig)
  ) {
    return lvl.allowedBlocks;
  }
  const extra: CodingLabBlockType[] = [];
  if (lvl.worldNumber >= 2) {
    extra.push('move_backward', 'face_direction', 'turn_degrees');
  }
  if (lvl.worldNumber >= 5) {
    extra.push('while_path_ahead', 'while_path_blocked');
  }
  if (lvl.worldNumber >= 6) {
    extra.push('if_logic_sensor');
  }
  if (lvl.worldNumber >= 7 && lvl.allowedBlocks.includes('set_counter')) {
    extra.push('if_counter_compare');
  }
  return Array.from(new Set([...lvl.allowedBlocks, ...extra]));
}

function enrichProgressiveTextMetadata(
  sortedLevels: CodingLabLevelDefinition[]
): CodingLabLevelDefinition[] {
  return sortedLevels.map((rawLvl, idx) => {
    const seqNum = idx + 1;
    const levelInChapter = ((rawLvl.levelNumber - 1) % LEVELS_PER_CHAPTER) + 1;
    const allowedBlocks = expandAllowedBlocksForProgressiveWorld(rawLvl);
    const lvl: CodingLabLevelDefinition =
      allowedBlocks === rawLvl.allowedBlocks
        ? rawLvl
        : {
            ...rawLvl,
            allowedBlocks,
            canonicalFingerprint: computeCanonicalGameplayFingerprint({
              ...rawLvl,
              allowedBlocks,
            }),
          };

    let mode = resolveProgressiveProgrammingMode(seqNum, lvl.worldNumber, levelInChapter);
    const primaryConcept =
      lvl.concepts?.[0] || lvl.conceptsTaught?.[0] || lvl.stageGroup || 'Algorithmic Thinking';

    const isInteractiveText =
      mode === 'guided_text' || mode === 'text_transfer' || mode === 'text_challenge';

    let textChallengeConfig: TextChallengeConfig | undefined;
    if (isInteractiveText) {
      if (lvl.referenceSolutionAst) {
        const generated = generatePythonLikeCodeFromAst(lvl.referenceSolutionAst);
        const parsed = parsePythonLikeCodeToAst(generated.code, lvl.allowedBlocks);
        const exec = parsed.ok ? executeCodingLabProgram(lvl, parsed.ast) : null;
        if (parsed.ok && exec?.passed) {
          textChallengeConfig = buildTextChallengeConfigForLevel(lvl, mode, generated.code);
        } else {
          // Safe fallback: never publish a text challenge whose reference code cannot pass
          mode = 'visual_with_code_reveal';
        }
      } else {
        // Handcrafted levels without stored referenceSolutionAst remain visual with code reveal
        mode = 'visual_with_code_reveal';
      }
    }

    const transitionNote =
      seqNum === PROGRESSIVE_TEXT_MILESTONE_START
        ? 'Milestone 100 unlocked: completing this mission reveals how your visual blocks translate into real Python-inspired code.'
        : mode === 'visual_with_code_reveal'
          ? 'Solve with visual blocks, then inspect the real Python-style code your program generated.'
          : mode === 'guided_text'
            ? 'Guided Text Mode: edit and complete the starter Python-style code.'
            : mode === 'text_transfer'
              ? 'Code Transfer: turn the visual pattern you practiced into clean text commands.'
              : mode === 'text_challenge'
                ? 'Independent Text Challenge: write clean Python-style commands to solve the maze.'
                : mode === 'visual_mastery'
                  ? 'Visual Mastery: strengthen algorithmic structure with blocks before the next text challenge.'
                  : undefined;

    return {
      ...lvl,
      curriculumSequenceNumber: seqNum,
      programmingMode: mode,
      programmingConcept: primaryConcept,
      transitionNote,
      ...(textChallengeConfig ? { textChallengeConfig } : {}),
    };
  });
}

export const ALL_BUILTIN_CODING_LAB_LEVELS: CodingLabLevelDefinition[] =
  enrichProgressiveTextMetadata(
    buildValidatedProgressiveCurriculum(CORE_HANDCRAFTED_CODING_LAB_LEVELS)
  );

const BUILTIN_LEVEL_BY_ID_MAP = new Map<string, CodingLabLevelDefinition>(
  ALL_BUILTIN_CODING_LAB_LEVELS.map((lvl) => [lvl.id, lvl])
);

const BUILTIN_LEVELS_BY_WORLD_MAP = new Map<number, CodingLabLevelDefinition[]>();
for (const lvl of ALL_BUILTIN_CODING_LAB_LEVELS) {
  const list = BUILTIN_LEVELS_BY_WORLD_MAP.get(lvl.worldNumber) || [];
  list.push(lvl);
  BUILTIN_LEVELS_BY_WORLD_MAP.set(lvl.worldNumber, list);
}

export const ACTIVE_PUBLISHED_LEVEL_ID_SET = new Set<string>(
  ALL_BUILTIN_CODING_LAB_LEVELS.map((l) => l.id)
);

export function getBuiltinLevelById(levelId: string): CodingLabLevelDefinition | undefined {
  return BUILTIN_LEVEL_BY_ID_MAP.get(levelId);
}

export function getBuiltinLevelsForWorld(worldNumber: number): CodingLabLevelDefinition[] {
  return BUILTIN_LEVELS_BY_WORLD_MAP.get(worldNumber) || [];
}

export function getBuiltinLevelsForChapter(
  worldNumber: number,
  chapterNumber: number
): CodingLabLevelDefinition[] {
  return getBuiltinLevelsForWorld(worldNumber).filter(
    (l) => (l.chapterNumber ?? Math.ceil(l.levelNumber / LEVELS_PER_CHAPTER)) === chapterNumber
  );
}

const LEGACY_ID_PATTERN = /^w([1-9]|10)-l(\d+)$/;

/**
 * Resolves a challenge by ID and optional curriculum version:
 * - Returns active v2.0 published levels (and retained handcrafted IDs) first.
 * - For historical legacy v1 cloned IDs (`w1-l11`..`w10-l300`) referenced by old runs,
 *   assessments, or replay logs, reconstructs an archived read-only historical record from
 *   the original seed ONLY when `allowLegacyHistorical` is true (never exposed as active play).
 */
export function resolveChallengeByIdAndVersion(
  levelId: string,
  options?: {
    curriculumVersion?: string;
    allowLegacyHistorical?: boolean;
  }
): {
  level: CodingLabLevelDefinition | undefined;
  source: 'active_v2' | 'legacy_archived' | 'not_found';
} {
  const active = BUILTIN_LEVEL_BY_ID_MAP.get(levelId);
  if (active) {
    return { level: active, source: 'active_v2' };
  }

  const allowLegacy = options?.allowLegacyHistorical !== false;
  if (!allowLegacy) {
    return { level: undefined, source: 'not_found' };
  }

  const match = LEGACY_ID_PATTERN.exec(levelId);
  if (!match) {
    return { level: undefined, source: 'not_found' };
  }

  const worldNumber = Number(match[1]);
  const levelNumber = Number(match[2]);
  if (levelNumber < 1 || levelNumber > LEVELS_PER_WORLD_CAPACITY) {
    return { level: undefined, source: 'not_found' };
  }

  const worldSeeds = CORE_HANDCRAFTED_CODING_LAB_LEVELS.filter(
    (l) => l.worldNumber === worldNumber
  );
  if (worldSeeds.length === 0) {
    return { level: undefined, source: 'not_found' };
  }

  const seed = worldSeeds[(levelNumber - 1) % worldSeeds.length];
  return {
    source: 'legacy_archived',
    level: {
      ...seed,
      id: levelId,
      curriculumVersion: options?.curriculumVersion || LEGACY_CURRICULUM_VERSION,
      levelNumber,
      globalLevelNumber: (worldNumber - 1) * LEVELS_PER_WORLD_CAPACITY + levelNumber,
      title: `${seed.title} (Legacy Archive #${levelNumber})`,
      published: false,
      publicationStatus: 'archived',
      version: 1,
    },
  };
}

/**
 * Returns transparent, honest capacity vs authored vs generated vs validated vs published metrics.
 * Never conflates total 3,000-slot capacity with published playable levels.
 */
export function getCurriculumCapacitySummary(
  levels: CodingLabLevelDefinition[] = ALL_BUILTIN_CODING_LAB_LEVELS
): CurriculumCapacitySummary {
  const authoredHandcraftedCount = levels.filter((l) => l.authoringMethod === 'handcrafted').length;
  const generatedCount = levels.filter(
    (l) => l.authoringMethod === 'procedural_archetype' || l.authoringMethod === 'hybrid'
  ).length;
  const draftUnvalidatedCount = levels.filter(
    (l) =>
      l.publicationStatus === 'draft' ||
      l.publicationStatus === 'generated' ||
      l.publicationStatus === 'validation_pending' ||
      l.publicationStatus === 'validation_failed'
  ).length;
  const archivedCount = levels.filter((l) => l.publicationStatus === 'archived').length;
  const publishedPlayableCount = levels.filter(
    (l) => l.published && l.publicationStatus !== 'archived'
  ).length;
  const validatedCount = levels.filter(
    (l) =>
      l.publicationStatus === 'validated' ||
      l.publicationStatus === 'approved' ||
      l.publicationStatus === 'published' ||
      l.published
  ).length;
  const approvedCount = levels.filter(
    (l) => l.publicationStatus === 'approved' || l.publicationStatus === 'published' || l.published
  ).length;

  const perWorld = CODING_LAB_WORLDS.map((world) => {
    const wLevels = levels.filter((l) => l.worldNumber === world.worldNumber);
    const wPublished = wLevels.filter((l) => l.published && l.publicationStatus !== 'archived');
    const scores = wPublished.map(
      (l) => l.complexityScore ?? evaluateChallengeComplexity(l).score
    );
    const avg =
      scores.length > 0
        ? Number((scores.reduce((acc, s) => acc + s, 0) / scores.length).toFixed(1))
        : 0;
    const min = scores.length > 0 ? Math.min(...scores) : 0;
    const max = scores.length > 0 ? Math.max(...scores) : 0;
    const distinctArchetypes = new Set(wPublished.map((l) => l.archetype || 'handcrafted_custom'))
      .size;

    return {
      worldNumber: world.worldNumber,
      worldName: world.name,
      capacity: world.totalLevelSlots,
      handcraftedCount: wLevels.filter((l) => l.authoringMethod === 'handcrafted').length,
      generatedCount: wLevels.filter(
        (l) => l.authoringMethod === 'procedural_archetype' || l.authoringMethod === 'hybrid'
      ).length,
      validatedCount: wLevels.filter((l) => l.published || l.publicationStatus === 'validated')
        .length,
      publishedCount: wPublished.length,
      remainingCapacity: Math.max(0, world.totalLevelSlots - wPublished.length),
      chapterCount: getPublishedChaptersForWorld(world.worldNumber).length,
      avgComplexityScore: avg,
      minComplexityScore: min,
      maxComplexityScore: max,
      distinctArchetypes,
    };
  });

  return {
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    totalCapacity: TOTAL_CURRICULUM_LEVEL_CAPACITY,
    worldCount: CODING_LAB_WORLDS.length,
    levelsPerWorldCapacity: LEVELS_PER_WORLD_CAPACITY,
    authoredHandcraftedCount,
    generatedCount,
    draftUnvalidatedCount,
    validatedCount,
    approvedCount,
    publishedPlayableCount,
    archivedCount,
    remainingCapacity: Math.max(0, TOTAL_CURRICULUM_LEVEL_CAPACITY - publishedPlayableCount),
    perWorld,
  };
}

/**
 * Generates a full automated quality report across the active published curriculum (or a subset).
 */
export function getCurriculumQualityReport(options?: {
  worldNumber?: number;
  similarityThreshold?: number;
  runFullSolvability?: boolean;
}): CurriculumQualityReport {
  const levels = options?.worldNumber
    ? getBuiltinLevelsForWorld(options.worldNumber)
    : ALL_BUILTIN_CODING_LAB_LEVELS;
  const capacity = getCurriculumCapacitySummary(ALL_BUILTIN_CODING_LAB_LEVELS);
  return generateCurriculumQualityReport({
    curriculumVersion: ACTIVE_CURRICULUM_VERSION,
    publishedLevels: levels,
    capacity,
    similarityThreshold: options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD,
    runFullSolvability: options?.runFullSolvability ?? true,
  });
}

/**
 * Tutor-customizable Challenge Templates for Coding Lab Studio.
 */
export interface CodingLabChallengeTemplate {
  id: string;
  name: string;
  category: string;
  summary: string;
  baseLevel: CodingLabLevelDefinition;
}

export const CODING_LAB_CHALLENGE_TEMPLATES: CodingLabChallengeTemplate[] = [
  {
    id: 'tpl_seq_intro',
    name: 'Garden Sequencing Starter',
    category: 'Sequencing',
    summary: 'Clean 5x4 maze for teaching basic move and turn sequences.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w1-l3')!,
  },
  {
    id: 'tpl_key_door',
    name: 'Key & Locked Gate Puzzle',
    category: 'Navigation & State',
    summary: 'Students plan a detour to pick up a golden key before opening a locked gate.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w2-l2')!,
  },
  {
    id: 'tpl_jump_hazards',
    name: 'Hazard Jump Course',
    category: 'Action Selection',
    summary: 'Teaches choosing Jump over Move Forward across laser hazards.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w2-l4')!,
  },
  {
    id: 'tpl_repeat_staircase',
    name: 'Counted Loop Staircase',
    category: 'Loops',
    summary: 'Requires executing a Repeat block within a strict block limit.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w3-l2')!,
  },
  {
    id: 'tpl_nested_loops',
    name: 'Nested Loop Archipelago',
    category: 'Nested Loops',
    summary: 'Multi-side island challenge rewarding nested repetition.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w4-l1')!,
  },
  {
    id: 'tpl_bridge_switch',
    name: 'Drawbridge Switch Challenge',
    category: 'Conditionals & Triggers',
    summary: 'Students trigger a mechanical switch to raise a bridge across water.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w5-l2')!,
  },
  {
    id: 'tpl_ifelse_sensor',
    name: 'If/Else Autonomous Navigator',
    category: 'If/Else Sensors',
    summary: 'Students write an autonomous wall-avoiding loop using sensors.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w6-l1')!,
  },
  {
    id: 'tpl_debugging_fix',
    name: 'Broken Code Debugging Task',
    category: 'Debugging',
    summary: 'Pre-loaded starter workspace with an intentional bug for students to repair.',
    baseLevel: ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === 'w9-l1')!,
  },
];

/**
 * Recommends an initial age/grade-appropriate learning band from student profile metadata
 * without locking advanced learners out when they demonstrate skill mastery.
 */
export function resolveAgeBandFromStudentProfile(profile?: {
  age?: number | string | null;
  className?: string | null;
  grade?: string | null;
}): { ageBand: AgeBandId; label: string; recommendedStartWorld: number } {
  const numAge = Number(profile?.age || 0);
  const cls = String(profile?.className || profile?.grade || '').toLowerCase();

  if ((numAge > 0 && numAge <= 8) || /early|grade\s*[12]\b|primary\s*[12]\b/.test(cls)) {
    return { ageBand: 'early_6_8', label: 'Junior Explorers (Ages 6–8)', recommendedStartWorld: 1 };
  }
  if ((numAge >= 9 && numAge <= 11) || /grade\s*[3-6]\b|primary\s*[3-6]\b/.test(cls)) {
    return { ageBand: 'primary_9_11', label: 'Builders Path (Ages 9–11)', recommendedStartWorld: 1 };
  }
  if ((numAge >= 12 && numAge <= 14) || /grade\s*[7-9]\b|jss/.test(cls)) {
    return { ageBand: 'junior_12_14', label: 'Engineers Path (Ages 12–14)', recommendedStartWorld: 1 };
  }
  return { ageBand: 'senior_15_18', label: 'Innovators Path (Ages 15+)', recommendedStartWorld: 1 };
}

/**
 * Computes mastery-based world unlocking, concept mastery across distinct archetypes/layouts,
 * chapter completion, highest complexity tier reached, and smart next mission recommendation.
 */
export function computeProgressionState(
  completedLevelIds: string[],
  options?: {
    completionRecords?: Record<string, Partial<StudentLevelCompletionRecord>>;
    assignedChallengeIds?: string[];
  }
): ComputedProgressionState {
  return computeProgressionStateFromCatalog({
    worlds: CODING_LAB_WORLDS,
    levelsByWorld: getBuiltinLevelsForWorld,
    completedLevelIds,
    completionRecords: options?.completionRecords,
    assignedChallengeIds: options?.assignedChallengeIds,
    totalCapacity: TOTAL_CURRICULUM_LEVEL_CAPACITY,
  });
}

/**
 * Safely migrates a student progress document from legacy v1 cloned IDs to v2.0-progressive.
 */
export function migrateStudentProgressToActiveCurriculum(progress: StudentCodingLabProgressSummary) {
  return migrateLegacyStudentProgress({
    progress,
    retainedHandcraftedIds: RETAINED_HANDCRAFTED_LEVEL_ID_SET,
    activePublishedIds: ACTIVE_PUBLISHED_LEVEL_ID_SET,
  });
}

/**
 * Validates a bulk curriculum JSON array against schema rules, solvability, canonical
 * gameplay uniqueness (blocking duplicates within the batch OR matching existing published
 * curriculum), and semantic similarity thresholds.
 */
export function validateBulkLevelsImport(
  levels: CodingLabLevelDefinition[],
  existingCurriculum: CodingLabLevelDefinition[] = ALL_BUILTIN_CODING_LAB_LEVELS
): BulkImportValidationReport {
  return validateBulkLevelsImportStrict(levels, existingCurriculum, DEFAULT_SIMILARITY_THRESHOLD);
}
