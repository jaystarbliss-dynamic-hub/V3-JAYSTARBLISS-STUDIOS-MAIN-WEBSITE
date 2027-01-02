/**
 * Shared Arcade Bonus Stages, 14-Game Catalogue, Authoritative Score Plausibility,
 * and Global Student Leaderboard Ranking Rules for Jaystarbliss Coding Lab.
 *
 * Shared cleanly between frontend UI, 2D Arcade Engine, Netlify Functions backend,
 * and automated test suites.
 */

import type { CodingLabLevelDefinition, HeroStyleId } from './types';
import {
  EXPANSION_GAME_SEEDS,
  buildBonusStageExpansionOrder,
  getExpansionControlDefaults,
  type ArcadeCategoryName,
  type ArcadeDifficulty,
  type ArcadeEngineFamily,
  type VoxelBiomeId,
} from './arcadeExpansionCatalog';

export type {
  ArcadeCategoryName,
  ArcadeDifficulty,
  ArcadeEngineFamily,
  VoxelBiomeId,
} from './arcadeExpansionCatalog';

export type ClassicArcadeGameId =
  | 'highway_racing'
  | 'robot_run'
  | 'sky_hopper'
  | 'jungle_dash'
  | 'space_dodge'
  | 'snowboard_sprint'
  | 'dino_dash'
  | 'fruit_catch_frenzy'
  | 'balloon_burst'
  | 'basketball_flick'
  | 'penalty_shootout'
  | 'treasure_sub'
  | 'stack_tower'
  | 'mini_golf';

export type ArcadeGameId = ClassicArcadeGameId | (string & {});

export type ArcadeLeaderboardPeriod = 'all_time' | 'weekly';

export interface ArcadeGameDefinition {
  id: ArcadeGameId;
  order: number;
  title: string;
  genre: string;
  category: ArcadeCategoryName;
  shortObjective: string;
  fullObjective?: string;
  difficulty?: ArcadeDifficulty;
  estimatedDuration?: string;
  engineFamily?: ArcadeEngineFamily;
  voxelBiome?: VoxelBiomeId;
  isClassic?: boolean;
  leaderboardEligible?: boolean;
  status?: 'published' | 'in_development' | 'tested';
  desktopControls: string;
  mobileControls: string;
  scoreLabel: string;
  secondaryMetricLabel?: string;
  preferredOrientation: 'portrait' | 'landscape' | 'either';
  accentPrimary: string;
  accentSecondary: string;
  bgDark: string;
  /** Server-side anti-cheat plausibility bounds */
  minRunDurationMs: number;
  maxPointsPerSecond: number;
  maxSingleRunScore: number;
  maxDistancePerSecond?: number;
}

export const CLASSIC_ARCADE_GAME_IDS: ClassicArcadeGameId[] = [
  'highway_racing',
  'robot_run',
  'sky_hopper',
  'jungle_dash',
  'space_dodge',
  'snowboard_sprint',
  'dino_dash',
  'fruit_catch_frenzy',
  'balloon_burst',
  'basketball_flick',
  'penalty_shootout',
  'treasure_sub',
  'stack_tower',
  'mini_golf',
];

const CLASSIC_ARCADE_GAME_ID_SET = new Set<string>(CLASSIC_ARCADE_GAME_IDS);

export function isClassicArcadeGameId(value: unknown): value is ClassicArcadeGameId {
  return typeof value === 'string' && CLASSIC_ARCADE_GAME_ID_SET.has(value);
}

export const CLASSIC_ARCADE_GAME_CATALOG: ArcadeGameDefinition[] = [
  {
    id: 'highway_racing',
    order: 1,
    title: 'Highway Racing',
    genre: '3-Lane Endless Driving',
    category: 'Racing & Speed',
    shortObjective: 'Weave across three highway lanes, dodge oncoming traffic, and score near-miss boosts.',
    desktopControls: 'Left / Right Arrow or A / D to switch lanes · P or Esc to pause',
    mobileControls: 'Swipe left or right for one lane change, or tap the Left / Right buttons',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'portrait',
    accentPrimary: '#EF4444',
    accentSecondary: '#38BDF8',
    bgDark: '#1E293B',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 420,
    maxSingleRunScore: 250000,
    maxDistancePerSecond: 180,
  },
  {
    id: 'robot_run',
    order: 2,
    title: 'Robot Run',
    genre: 'Factory Escape Runner',
    category: 'Endless Runner',
    shortObjective: 'Help the little robot escape the futuristic factory, outrun enforcers, leap gaps, slide under gates, and climb ladders.',
    desktopControls: 'Space / Up Arrow to Jump & Climb · Down Arrow to Slide · P or Esc to pause',
    mobileControls: 'Swipe up to Jump, swipe down to Slide, or use the Jump / Slide buttons',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'landscape',
    accentPrimary: '#38BDF8',
    accentSecondary: '#F97316',
    bgDark: '#1E1B4B',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 380,
    maxSingleRunScore: 200000,
    maxDistancePerSecond: 140,
  },
  {
    id: 'sky_hopper',
    order: 3,
    title: 'Sky Hopper',
    genre: 'Vertical Platformer',
    category: 'Reflex & Timing',
    shortObjective: 'Bounce higher and higher across floating, moving, disappearing, and spring-loaded sky platforms.',
    desktopControls: 'Left / Right Arrow or A / D to steer · P or Esc to pause',
    mobileControls: 'Swipe or drag left/right, or use the Left / Right buttons',
    scoreLabel: 'Height Score',
    secondaryMetricLabel: 'Altitude (m)',
    preferredOrientation: 'portrait',
    accentPrimary: '#0EA5E9',
    accentSecondary: '#A855F7',
    bgDark: '#0C4A6E',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 320,
    maxSingleRunScore: 180000,
    maxDistancePerSecond: 120,
  },
  {
    id: 'jungle_dash',
    order: 4,
    title: 'Jungle Dash',
    genre: 'Tropical Endless Runner',
    category: 'Endless Runner',
    shortObjective: 'Sprint across tropical jungle trails, vault fallen logs and rivers, and slide under low branches.',
    desktopControls: 'Space / Up Arrow to Jump · Down Arrow to Slide · P or Esc to pause',
    mobileControls: 'Swipe up to Jump, swipe down to Slide, or use touch buttons',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'landscape',
    accentPrimary: '#14B8A6',
    accentSecondary: '#F97316',
    bgDark: '#0F3D3E',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 360,
    maxSingleRunScore: 190000,
    maxDistancePerSecond: 140,
  },
  {
    id: 'space_dodge',
    order: 5,
    title: 'Space Dodge',
    genre: 'Asteroid Field Survival',
    category: 'Survival',
    shortObjective: 'Pilot your agile starcraft through asteroid belts and space debris while grabbing glowing energy orbs.',
    desktopControls: 'Arrow keys or WASD to pilot in 4 directions · P or Esc to pause',
    mobileControls: 'Drag anywhere or use the directional touch pad',
    scoreLabel: 'Survival Score',
    secondaryMetricLabel: 'Distance (km)',
    preferredOrientation: 'either',
    accentPrimary: '#6366F1',
    accentSecondary: '#38BDF8',
    bgDark: '#0F172A',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 360,
    maxSingleRunScore: 220000,
    maxDistancePerSecond: 130,
  },
  {
    id: 'snowboard_sprint',
    order: 6,
    title: 'Snowboard Sprint',
    genre: 'Downhill Alpine Arcade',
    category: 'Racing & Speed',
    shortObjective: 'Carve down snowy mountain slopes, dodge pines and boulders, and launch off icy jump ramps.',
    desktopControls: 'Left / Right Arrow or A / D to carve · Space / Up to Jump · P or Esc to pause',
    mobileControls: 'Swipe left/right to carve, swipe up to Jump, or use touch controls',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'portrait',
    accentPrimary: '#0284C7',
    accentSecondary: '#EC4899',
    bgDark: '#1E3A8A',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 380,
    maxSingleRunScore: 200000,
    maxDistancePerSecond: 150,
  },
  {
    id: 'dino_dash',
    order: 7,
    title: 'Dino Dash',
    genre: 'Prehistoric Runner',
    category: 'Endless Runner',
    shortObjective: 'Dash across prehistoric canyons, hop over boulders and shrubs, and duck under swooping sky-flyers.',
    desktopControls: 'Space / Up Arrow to Jump · Down Arrow to Duck · P or Esc to pause',
    mobileControls: 'Swipe up to Jump, swipe down to Duck, or use touch buttons',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'landscape',
    accentPrimary: '#F97316',
    accentSecondary: '#0EA5E9',
    bgDark: '#431407',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 360,
    maxSingleRunScore: 190000,
    maxDistancePerSecond: 140,
  },
  {
    id: 'fruit_catch_frenzy',
    order: 8,
    title: 'Fruit Catch Frenzy',
    genre: 'Catching Arcade',
    category: 'Reflex & Timing',
    shortObjective: 'Slide your basket to catch fresh fruits and golden starfruits while dodging rotten drops.',
    desktopControls: 'Left / Right Arrow, A / D, or drag with mouse · P or Esc to pause',
    mobileControls: 'Drag your basket directly left and right across the screen',
    scoreLabel: 'Score',
    preferredOrientation: 'portrait',
    accentPrimary: '#F43F5E',
    accentSecondary: '#FB923C',
    bgDark: '#3B0764',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 350,
    maxSingleRunScore: 160000,
  },
  {
    id: 'balloon_burst',
    order: 9,
    title: 'Balloon Burst',
    genre: 'Reflex Tapper (45s)',
    category: 'Reflex & Timing',
    shortObjective: 'Pop colourful floating balloons and bonus stars before time runs out—avoid spiky hazard balloons!',
    desktopControls: 'Click balloons directly with your mouse · P or Esc to pause',
    mobileControls: 'Tap colourful balloons directly—skip spiky dark hazard balloons',
    scoreLabel: 'Score',
    preferredOrientation: 'either',
    accentPrimary: '#EC4899',
    accentSecondary: '#38BDF8',
    bgDark: '#1E1B4B',
    minRunDurationMs: 2500,
    maxPointsPerSecond: 380,
    maxSingleRunScore: 45000,
  },
  {
    id: 'basketball_flick',
    order: 10,
    title: 'Basketball Flick',
    genre: 'Swish Sports Arcade (45s)',
    category: 'Sports & Aiming',
    shortObjective: 'Flick the basketball into the hoop from shifting distances and build hot swish streaks before the buzzer.',
    desktopControls: 'Click and drag to aim toward the hoop, then release to shoot',
    mobileControls: 'Swipe upward toward the hoop—distance controls shot power',
    scoreLabel: 'Points',
    preferredOrientation: 'portrait',
    accentPrimary: '#EA580C',
    accentSecondary: '#2563EB',
    bgDark: '#1E293B',
    minRunDurationMs: 2500,
    maxPointsPerSecond: 260,
    maxSingleRunScore: 30000,
  },
  {
    id: 'penalty_shootout',
    order: 11,
    title: 'Penalty Shootout',
    genre: 'Football Aiming Challenge',
    category: 'Sports & Aiming',
    shortObjective: 'Outsmart the diving goalkeeper across 10 penalty kicks with precision corner shots and streak bonuses.',
    desktopControls: 'Click and drag toward a goal corner, then release to kick',
    mobileControls: 'Swipe toward the corner you want to shoot—longer swipe means faster shot',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Goals',
    preferredOrientation: 'landscape',
    accentPrimary: '#2563EB',
    accentSecondary: '#F97316',
    bgDark: '#0F172A',
    minRunDurationMs: 2500,
    maxPointsPerSecond: 400,
    maxSingleRunScore: 15000,
  },
  {
    id: 'treasure_sub',
    order: 12,
    title: 'Treasure Sub',
    genre: 'Underwater Survival',
    category: 'Survival',
    shortObjective: 'Pilot your mini submarine through coral reefs and sea creatures, grabbing treasure chests and oxygen bubbles.',
    desktopControls: 'Arrow keys or WASD to steer submarine · P or Esc to pause',
    mobileControls: 'Drag anywhere or use the 4-way touch pad',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Distance (m)',
    preferredOrientation: 'landscape',
    accentPrimary: '#0891B2',
    accentSecondary: '#F59E0B',
    bgDark: '#082F49',
    minRunDurationMs: 1200,
    maxPointsPerSecond: 380,
    maxSingleRunScore: 200000,
    maxDistancePerSecond: 120,
  },
  {
    id: 'stack_tower',
    order: 13,
    title: 'Stack Tower',
    genre: 'Precision Timing Stacker',
    category: 'Reflex & Timing',
    shortObjective: 'Drop each sliding block cleanly atop the tower—perfect drops build glowing streak multipliers!',
    desktopControls: 'Space, Enter, or Mouse Click to drop block · P or Esc to pause',
    mobileControls: 'Tap anywhere on the screen to drop the moving block',
    scoreLabel: 'Score',
    secondaryMetricLabel: 'Height (floors)',
    preferredOrientation: 'portrait',
    accentPrimary: '#8B5CF6',
    accentSecondary: '#EC4899',
    bgDark: '#1E1B4B',
    minRunDurationMs: 1000,
    maxPointsPerSecond: 340,
    maxSingleRunScore: 150000,
  },
  {
    id: 'mini_golf',
    order: 14,
    title: 'Mini Golf',
    genre: '5-Hole Course Challenge',
    category: 'Sports & Aiming',
    shortObjective: 'Putt through 5 colourful miniature courses with slopes, sand traps, water hazards, and moving bumpers.',
    desktopControls: 'Click and drag backward from the ball to aim power, then release',
    mobileControls: 'Touch and drag backward from the ball to aim, then release to putt',
    scoreLabel: 'Course Score',
    secondaryMetricLabel: 'Strokes',
    preferredOrientation: 'landscape',
    accentPrimary: '#0284C7',
    accentSecondary: '#F97316',
    bgDark: '#0F172A',
    minRunDurationMs: 3000,
    maxPointsPerSecond: 600,
    maxSingleRunScore: 10000,
  },
];

for (const classicGame of CLASSIC_ARCADE_GAME_CATALOG) {
  classicGame.isClassic = true;
  classicGame.engineFamily = 'classic_canvas';
  classicGame.difficulty = classicGame.difficulty || 'Medium';
  classicGame.estimatedDuration = classicGame.estimatedDuration || '2–4 min';
  classicGame.leaderboardEligible = true;
  classicGame.status = 'published';
}

export const EXPANSION_ARCADE_GAME_CATALOG: ArcadeGameDefinition[] = EXPANSION_GAME_SEEDS.map(
  (seed, idx) => {
    const defaults = getExpansionControlDefaults(seed.engineFamily);
    return {
      id: seed.id,
      order: CLASSIC_ARCADE_GAME_CATALOG.length + idx + 1,
      title: seed.title,
      genre: seed.genre,
      category: seed.category,
      shortObjective: seed.shortObjective,
      fullObjective: seed.shortObjective,
      difficulty: seed.difficulty,
      estimatedDuration: seed.estimatedDuration,
      engineFamily: seed.engineFamily,
      voxelBiome: seed.voxelBiome,
      isClassic: false,
      leaderboardEligible: true,
      status: 'published',
      desktopControls: seed.desktopControls || defaults.desktop,
      mobileControls: seed.mobileControls || defaults.mobile,
      scoreLabel: seed.scoreLabel || defaults.scoreLabel,
      secondaryMetricLabel: seed.secondaryMetricLabel || defaults.secondary,
      preferredOrientation: seed.preferredOrientation || 'either',
      accentPrimary: seed.accentPrimary,
      accentSecondary: seed.accentSecondary,
      bgDark: seed.bgDark,
      minRunDurationMs: 1200,
      maxPointsPerSecond: seed.maxPointsPerSecond || 420,
      maxSingleRunScore: seed.maxSingleRunScore || 50000,
    };
  }
);

export const ARCADE_GAME_CATALOG: ArcadeGameDefinition[] = [
  ...CLASSIC_ARCADE_GAME_CATALOG,
  ...EXPANSION_ARCADE_GAME_CATALOG,
];

export const ARCADE_GAME_BY_ID: Record<ArcadeGameId, ArcadeGameDefinition> =
  ARCADE_GAME_CATALOG.reduce(
    (acc, game) => {
      acc[game.id] = game;
      return acc;
    },
    {} as Record<ArcadeGameId, ArcadeGameDefinition>
  );

export function isValidArcadeGameId(value: unknown): value is ArcadeGameId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ARCADE_GAME_BY_ID, value);
}

// =============================================================================
// 300 ARCADE BONUS STAGES (EVERY 10TH CODING LEVEL: 10 → 3,000)
// Levels 10–140 (bonus_001..bonus_014): The original 14 Classic Arcade games in order.
// Levels 150–3,000 (bonus_015..bonus_300): New voxel expansion games in genre-rotated order,
// with the final 14 stages (Levels 2,870–3,000) also unlocking the 14 Grand Finale voxel games
// so every single one of all 314 games is unlockable through progression.
// =============================================================================

export interface ArcadeBonusStageDefinition {
  /** Stable deterministic ID: e.g. 'bonus_001' .. 'bonus_300' */
  bonusStageId: string;
  /** 1..300 */
  stageNumber: number;
  /** Global coding level milestone that unlocks this stage: 10, 20, ..., 3000 */
  milestoneLevel: number;
  /** Primary assigned playable arcade game (Classic 14 on Lv 10..140; new voxel games on Lv 150..3000) */
  gameId: ArcadeGameId;
  /** Backward-compatible v1 classic game ID originally earned on this milestone */
  legacyGameId: ClassicArcadeGameId;
  /** Optional Grand Finale extra voxel unlock on stages 287..300 so all 300 voxel games unlock by Lv 3000 */
  bonusUnlockGameId?: ArcadeGameId;
  /** Assignment schema version (2 = Classic 14 on Lv 10..140 + 300 voxel expansion games from Lv 150+) */
  assignmentVersion: 2;
  /** World number where this milestone resides (1..10) */
  worldNumber: number;
  /** Rotation cycle tier */
  cycleTier: number;
  /** Display label e.g. "Arcade Bonus Stage 001" */
  label: string;
}

export const TOTAL_ARCADE_BONUS_STAGES = 300;
const CLASSIC_COUNT = CLASSIC_ARCADE_GAME_CATALOG.length; // 14 (Levels 10..140)
const BONUS_STAGE_EXPANSION_ORDER = buildBonusStageExpansionOrder();

export function formatBonusStageId(stageNumber: number): string {
  return `bonus_${String(stageNumber).padStart(3, '0')}`;
}

export function getArcadeBonusStageForMilestone(
  globalLevelNumber: number
): ArcadeBonusStageDefinition | null {
  if (
    !Number.isInteger(globalLevelNumber) ||
    globalLevelNumber < 10 ||
    globalLevelNumber > 3000 ||
    globalLevelNumber % 10 !== 0
  ) {
    return null;
  }
  const stageNumber = globalLevelNumber / 10;
  const legacyGame = CLASSIC_ARCADE_GAME_CATALOG[(stageNumber - 1) % CLASSIC_COUNT];

  // Stages 1..14 (Levels 10..140): preserve the exact original 14 Classic Arcade games in order.
  // Stages 15..300 (Levels 150..3000): introduce the new voxel expansion games subsequently.
  let assignedGameId: ArcadeGameId;
  let bonusUnlockGameId: ArcadeGameId | undefined;

  if (stageNumber <= CLASSIC_COUNT) {
    assignedGameId = CLASSIC_ARCADE_GAME_CATALOG[stageNumber - 1].id;
  } else {
    const expIdx = stageNumber - CLASSIC_COUNT - 1; // 0..285
    assignedGameId = BONUS_STAGE_EXPANSION_ORDER[expIdx] || legacyGame.id;

    // On the final 14 stages (287..300, Levels 2,870..3,000), also grant the final 14 voxel games
    // so all 300 new voxel games (314 total) are reachable by Level 3,000.
    const finaleStartStage = TOTAL_ARCADE_BONUS_STAGES - CLASSIC_COUNT + 1; // 287
    if (stageNumber >= finaleStartStage) {
      const extraIdx = (TOTAL_ARCADE_BONUS_STAGES - CLASSIC_COUNT) + (stageNumber - finaleStartStage); // 286..299
      if (extraIdx < BONUS_STAGE_EXPANSION_ORDER.length) {
        bonusUnlockGameId = BONUS_STAGE_EXPANSION_ORDER[extraIdx];
      }
    }
  }

  const worldNumber = Math.min(10, Math.max(1, Math.ceil(globalLevelNumber / 300)));
  const cycleTier =
    stageNumber <= CLASSIC_COUNT
      ? 1
      : Math.floor((stageNumber - CLASSIC_COUNT - 1) / 15) + 2;

  return {
    bonusStageId: formatBonusStageId(stageNumber),
    stageNumber,
    milestoneLevel: globalLevelNumber,
    gameId: assignedGameId,
    legacyGameId: legacyGame.id as ClassicArcadeGameId,
    ...(bonusUnlockGameId ? { bonusUnlockGameId } : {}),
    assignmentVersion: 2,
    worldNumber,
    cycleTier,
    label: `Arcade Bonus Stage ${String(stageNumber).padStart(3, '0')}`,
  };
}

export const ARCADE_BONUS_STAGES: ArcadeBonusStageDefinition[] = Array.from(
  { length: TOTAL_ARCADE_BONUS_STAGES },
  (_, idx) => getArcadeBonusStageForMilestone((idx + 1) * 10)!
);

export const ARCADE_BONUS_STAGE_BY_ID: Record<string, ArcadeBonusStageDefinition> =
  ARCADE_BONUS_STAGES.reduce(
    (acc, stage) => {
      acc[stage.bonusStageId] = stage;
      return acc;
    },
    {} as Record<string, ArcadeBonusStageDefinition>
  );

/**
 * Computes the deduplicated, deterministic set of unlocked Arcade Bonus Stages
 * strictly from a student's completed global coding levels (Levels 10, 20, 30...).
 * Idempotent: replaying Level 10 never creates duplicate unlocks.
 */
export function computeUnlockedArcadeBonusStages(
  completedLevelIds: string[],
  allLevels: CodingLabLevelDefinition[]
): ArcadeBonusStageDefinition[] {
  const doneSet = new Set(completedLevelIds);
  const unlockedById = new Map<string, ArcadeBonusStageDefinition>();

  for (const lvl of allLevels) {
    if (!doneSet.has(lvl.id)) continue;
    const globalNum =
      typeof lvl.globalLevelNumber === 'number' && lvl.globalLevelNumber > 0
        ? lvl.globalLevelNumber
        : (Math.max(1, lvl.worldNumber) - 1) * 300 + Math.max(1, lvl.levelNumber);
    const stage = getArcadeBonusStageForMilestone(globalNum);
    if (stage && !unlockedById.has(stage.bonusStageId)) {
      unlockedById.set(stage.bonusStageId, stage);
    }
  }

  return Array.from(unlockedById.values()).sort((a, b) => a.stageNumber - b.stageNumber);
}

/**
 * Backward-compatible game unlock resolver:
 * - Stages 1..14 (Levels 10..140) unlock the original 14 Classic Arcade games.
 * - Stages 15..300 (Levels 150..3,000) unlock the new voxel expansion games
 *   (plus the 14 Grand Finale bonus unlocks on Stages 287..300).
 * - Also preserves every legacy classic reward and any game where the student
 *   already holds a saved personal best record.
 */
export function computeUnlockedArcadeGameIds(
  unlockedBonusStages: ArcadeBonusStageDefinition[],
  personalBestGameIds: string[] = []
): Set<ArcadeGameId> {
  const unlocked = new Set<ArcadeGameId>();
  for (const stage of unlockedBonusStages) {
    unlocked.add(stage.gameId);
    unlocked.add(stage.legacyGameId);
    if (stage.bonusUnlockGameId) {
      unlocked.add(stage.bonusUnlockGameId);
    }
  }
  for (const gid of personalBestGameIds) {
    if (isValidArcadeGameId(gid)) {
      unlocked.add(gid);
    }
  }
  return unlocked;
}

// =============================================================================
// GLOBAL LEADERBOARD PRIVACY, ELIGIBILITY & RANKING RULES
// =============================================================================

export interface GlobalLeaderboardEntry {
  userId: string;
  displayName: string;
  avatarId: HeroStyleId;
  totalCodingXP: number;
  highestCompletedGlobalLevel: number;
  currentGlobalLevel: number;
  totalCompletedLevels: number;
  accountType: 'student';
  schoolId?: string | null;
  rank?: number;
  updatedAt?: string;
}

export interface ArcadeGameLeaderboardEntry {
  userId: string;
  gameId: ArcadeGameId;
  displayName: string;
  avatarId: HeroStyleId;
  bestScore: number;
  bestDistance?: number;
  weeklyBestScore?: number;
  weekKey?: string;
  gamesPlayed: number;
  rank?: number;
  updatedAt?: string;
}

const EXCLUDED_LEADERBOARD_ROLES = new Set([
  'admin',
  'super_admin',
  'superadmin',
  'platform_admin',
  'tutor',
  'teacher',
  'staff',
  'school_admin',
  'parent',
  'guest',
]);

/**
 * Only legitimate student/learner accounts participate in the global Coding Lab leaderboard.
 * Admins, tutors, staff, parents, and guests are excluded.
 */
export function isEligibleForStudentLeaderboard(role: unknown): boolean {
  const normalized = String(role || 'student').trim().toLowerCase();
  if (!normalized) return true;
  return !EXCLUDED_LEADERBOARD_ROLES.has(normalized);
}

const SAFE_ADJECTIVES = [
  'Star',
  'Orbit',
  'Pixel',
  'Nova',
  'Sky',
  'Turbo',
  'Prism',
  'Rocket',
  'Solar',
  'Comet',
  'Spark',
  'Astro',
];

const SAFE_NOUNS = [
  'Coder',
  'Explorer',
  'Pilot',
  'Builder',
  'Runner',
  'Voyager',
  'Maker',
  'Ranger',
  'Captain',
  'Sprinter',
];

/**
 * Child-safe public leaderboard display name sanitizer.
 * NEVER exposes email addresses, phone numbers, raw auth IDs, or private strings.
 * Uses first name + optional last initial when a real name is present, or a clean
 * deterministic non-identifying handle if the input looks like an email/ID/phone.
 */
export function sanitizePublicLeaderboardName(rawName: unknown, uid: string): string {
  const cleaned = String(rawName || '').trim().replace(/\s+/g, ' ');
  const looksPrivate =
    !cleaned ||
    cleaned.includes('@') ||
    /\d{5,}/.test(cleaned) ||
    cleaned === uid ||
    /^(learner|student|user|guest|member)$/i.test(cleaned);

  if (looksPrivate) {
    let hash = 0;
    for (let i = 0; i < uid.length; i += 1) {
      hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
    }
    const adj = SAFE_ADJECTIVES[hash % SAFE_ADJECTIVES.length];
    const noun = SAFE_NOUNS[(hash >>> 4) % SAFE_NOUNS.length];
    const num = (hash % 89) + 10;
    return `${adj}${noun}${num}`;
  }

  const parts = cleaned
    .replace(/[^a-zA-Z0-9\s'-]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) {
    return sanitizePublicLeaderboardName('', uid);
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 18);
  }
  const first = parts[0].slice(0, 14);
  const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();
  return `${first} ${lastInitial}.`;
}

/**
 * Accurately distinguishes completed progression vs current playable level.
 * - New student: highestCompletedGlobalLevel = 0, currentGlobalLevel = 1, totalCompletedLevels = 0.
 * - Completed Levels 1..20: highestCompletedGlobalLevel = 20, currentGlobalLevel = 21, totalCompletedLevels = 20.
 */
export function computeProgressMetricsForLeaderboard(
  completedLevelIds: string[],
  allLevels: CodingLabLevelDefinition[]
): {
  highestCompletedGlobalLevel: number;
  currentGlobalLevel: number;
  totalCompletedLevels: number;
} {
  const doneSet = new Set(completedLevelIds);
  let highestCompleted = 0;
  let totalCompleted = 0;
  let firstIncompleteGlobal: number | null = null;

  const sorted = [...allLevels]
    .filter((l) => l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => {
      const ga = a.globalLevelNumber || (a.worldNumber - 1) * 300 + a.levelNumber;
      const gb = b.globalLevelNumber || (b.worldNumber - 1) * 300 + b.levelNumber;
      return ga - gb;
    });

  for (const lvl of sorted) {
    const gNum = lvl.globalLevelNumber || (lvl.worldNumber - 1) * 300 + lvl.levelNumber;
    if (doneSet.has(lvl.id)) {
      totalCompleted += 1;
      if (gNum > highestCompleted) highestCompleted = gNum;
    } else if (firstIncompleteGlobal === null) {
      firstIncompleteGlobal = gNum;
    }
  }

  const currentGlobalLevel =
    firstIncompleteGlobal !== null
      ? firstIncompleteGlobal
      : Math.min(3000, Math.max(1, highestCompleted));

  return {
    highestCompletedGlobalLevel: highestCompleted,
    currentGlobalLevel,
    totalCompletedLevels: totalCompleted,
  };
}

/**
 * Primary XP Leaderboard deterministic comparator:
 * 1. totalCodingXP DESC
 * 2. highestCompletedGlobalLevel DESC
 * 3. totalCompletedLevels DESC
 * 4. userId ASC (deterministic tie-breaker)
 */
export function compareXpLeaderboardEntries(
  a: GlobalLeaderboardEntry,
  b: GlobalLeaderboardEntry
): number {
  if (b.totalCodingXP !== a.totalCodingXP) return b.totalCodingXP - a.totalCodingXP;
  if (b.highestCompletedGlobalLevel !== a.highestCompletedGlobalLevel) {
    return b.highestCompletedGlobalLevel - a.highestCompletedGlobalLevel;
  }
  if (b.totalCompletedLevels !== a.totalCompletedLevels) {
    return b.totalCompletedLevels - a.totalCompletedLevels;
  }
  return a.userId.localeCompare(b.userId);
}

/**
 * Secondary Level Progress Leaderboard deterministic comparator:
 * 1. highestCompletedGlobalLevel DESC
 * 2. totalCodingXP DESC
 * 3. totalCompletedLevels DESC
 * 4. userId ASC
 */
export function compareLevelLeaderboardEntries(
  a: GlobalLeaderboardEntry,
  b: GlobalLeaderboardEntry
): number {
  if (b.highestCompletedGlobalLevel !== a.highestCompletedGlobalLevel) {
    return b.highestCompletedGlobalLevel - a.highestCompletedGlobalLevel;
  }
  if (b.totalCodingXP !== a.totalCodingXP) return b.totalCodingXP - a.totalCodingXP;
  if (b.totalCompletedLevels !== a.totalCompletedLevels) {
    return b.totalCompletedLevels - a.totalCompletedLevels;
  }
  return a.userId.localeCompare(b.userId);
}

/**
 * Exact gap needed to overtake the student immediately above, accounting for tie-breakers.
 */
export function computeGapToNextRank(
  me: GlobalLeaderboardEntry,
  above: GlobalLeaderboardEntry | null,
  tab: 'xp' | 'level'
): { amount: number; unit: 'XP' | 'level'; targetRank: number } | null {
  if (!above || typeof me.rank !== 'number' || me.rank <= 1) return null;
  if (tab === 'xp') {
    const diff = above.totalCodingXP - me.totalCodingXP;
    // If tied on XP, overtaking requires at least +1 XP
    return {
      amount: diff > 0 ? diff : 1,
      unit: 'XP',
      targetRank: me.rank - 1,
    };
  }
  const levelDiff = above.highestCompletedGlobalLevel - me.highestCompletedGlobalLevel;
  return {
    amount: levelDiff > 0 ? levelDiff : 1,
    unit: 'level',
    targetRank: me.rank - 1,
  };
}

// =============================================================================
// WEEKLY BOUNDARY & SERVER-SIDE ARCADE SCORE PLAUSIBILITY VALIDATION
// =============================================================================

/** ISO UTC week key e.g. "2026-W52" (Monday 00:00 UTC boundary) */
export function getCurrentLeaderboardWeekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export interface ArcadeScoreValidationInput {
  gameId: unknown;
  score: unknown;
  distance?: unknown;
  durationMs: unknown;
  runId: unknown;
}

export interface ArcadeScoreValidationResult {
  valid: boolean;
  reason?: string;
  sanitized?: {
    gameId: ArcadeGameId;
    score: number;
    distance: number;
    durationMs: number;
    runId: string;
  };
}

export function validateArcadeScoreSubmission(
  input: ArcadeScoreValidationInput
): ArcadeScoreValidationResult {
  if (!isValidArcadeGameId(input.gameId)) {
    return { valid: false, reason: 'Unknown arcade game.' };
  }
  const game = ARCADE_GAME_BY_ID[input.gameId];

  const runId = String(input.runId || '').trim();
  if (!runId || runId.length < 8 || runId.length > 96 || !/^[a-zA-Z0-9_-]+$/.test(runId)) {
    return { valid: false, reason: 'Invalid arcade run identifier.' };
  }

  const score = Number(input.score);
  if (!Number.isFinite(score) || score < 0 || !Number.isInteger(score)) {
    return { valid: false, reason: 'Score must be a non-negative integer.' };
  }
  if (score > game.maxSingleRunScore) {
    return { valid: false, reason: 'Submitted score exceeds plausible game limit.' };
  }

  const durationMs = Number(input.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < game.minRunDurationMs || durationMs > 3600000) {
    return { valid: false, reason: 'Run duration is outside plausible bounds.' };
  }

  // Score-rate plausibility check (with small burst allowance for quick starting bonuses)
  const durationSec = Math.max(1.5, durationMs / 1000);
  const maxAllowedForDuration = Math.ceil(durationSec * game.maxPointsPerSecond + 650);
  if (score > maxAllowedForDuration) {
    return { valid: false, reason: 'Score rate exceeds plausible gameplay velocity.' };
  }

  const rawDist = input.distance === undefined || input.distance === null ? 0 : Number(input.distance);
  if (!Number.isFinite(rawDist) || rawDist < 0) {
    return { valid: false, reason: 'Invalid distance value.' };
  }
  const distance = Math.round(rawDist);
  if (game.maxDistancePerSecond) {
    const maxDist = Math.ceil(durationSec * game.maxDistancePerSecond + 200);
    if (distance > maxDist) {
      return { valid: false, reason: 'Distance exceeds plausible gameplay limit.' };
    }
  }

  return {
    valid: true,
    sanitized: {
      gameId: game.id,
      score,
      distance,
      durationMs: Math.round(durationMs),
      runId,
    },
  };
}
