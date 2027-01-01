/**
 * Multi-Dimensional Difficulty & Complexity Calibration Engine for Coding Lab (game-v2).
 *
 * Evaluates actual gameplay reasoning requirements across 7 independent dimensions:
 *   A. Spatial complexity (turns, junctions, dead ends, path structure — NOT raw grid inflation)
 *   B. Logical complexity (conditionals, sensors, branching, state-dependent decisions)
 *   C. Algorithmic complexity (loops, nesting, variables/counters, functions, structural depth)
 *   D. Objective complexity (multi-stage objectives, keys/doors, switches/bridges, hazards, collectibles)
 *   E. Execution constraints (block tightness, step tightness, required execution rules)
 *   F. Debugging complexity (planted faults, multi-fault interactions, trace-required bugs)
 *   G. Independence & reasoning (hint scarcity, open block palette, multi-concept synthesis)
 *
 * Produces a deterministic 0–100 score and calibrated 8-tier classification:
 *   Beginner (0–15) · Explorer (16–30) · Builder (31–45) · Challenger (46–60)
 *   Advanced (61–72) · Expert (73–84) · Master (85–94) · Legendary (95–100)
 */

import { validateChallengeDefinition } from './interpreter.ts';
import type {
  ChallengeComplexityDimensions,
  ChallengeComplexityProfile,
  CodingLabBlockType,
  CodingLabLevelDefinition,
  CommandNode,
  DifficultyTier,
  TopologyMetrics,
} from './types.ts';

export const DIFFICULTY_TIER_META: Record<
  DifficultyTier,
  { label: string; minScore: number; maxScore: number; badgeBg: string; badgeText: string }
> = {
  beginner: { label: 'Beginner', minScore: 0, maxScore: 15, badgeBg: '#ECFDF5', badgeText: '#047857' },
  explorer: { label: 'Explorer', minScore: 16, maxScore: 30, badgeBg: '#F0F9FF', badgeText: '#0369A1' },
  builder: { label: 'Builder', minScore: 31, maxScore: 45, badgeBg: '#EEF2FF', badgeText: '#4338CA' },
  challenger: { label: 'Challenger', minScore: 46, maxScore: 60, badgeBg: '#FFFBEB', badgeText: '#B45309' },
  advanced: { label: 'Advanced', minScore: 61, maxScore: 72, badgeBg: '#FFF7ED', badgeText: '#C2410C' },
  expert: { label: 'Expert', minScore: 73, maxScore: 84, badgeBg: '#FEF2F2', badgeText: '#B91C1C' },
  master: { label: 'Master', minScore: 85, maxScore: 94, badgeBg: '#FAF5FF', badgeText: '#7E22CE' },
  legendary: { label: 'Legendary', minScore: 95, maxScore: 100, badgeBg: '#1E1B4B', badgeText: '#FDE047' },
};

export function scoreToDifficultyTier(score: number): DifficultyTier {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  if (s <= 15) return 'beginner';
  if (s <= 30) return 'explorer';
  if (s <= 45) return 'builder';
  if (s <= 60) return 'challenger';
  if (s <= 72) return 'advanced';
  if (s <= 84) return 'expert';
  if (s <= 94) return 'master';
  return 'legendary';
}

const CONDITIONAL_BLOCKS = new Set<CodingLabBlockType>([
  'if_path_ahead',
  'if_path_left',
  'if_path_right',
  'if_path_blocked',
  'if_object_here',
  'if_else_path_ahead',
  'if_else_path_blocked',
  'if_logic_sensor',
  'if_counter_compare',
  'if_item_color',
  'on_key_move',
  'on_collect_coin',
  'on_hit_hazard',
]);

const LOOP_BLOCKS = new Set<CodingLabBlockType>([
  'repeat_times',
  'repeat_until_goal',
  'repeat_counter',
  'while_path_ahead',
  'while_path_blocked',
]);

const VARIABLE_BLOCKS = new Set<CodingLabBlockType>([
  'set_counter',
  'change_counter',
  'repeat_counter',
  'add_score',
  'lose_life',
  'set_win_score',
]);

const FUNCTION_BLOCKS = new Set<CodingLabBlockType>([
  'define_function',
  'call_function',
]);

function inspectAstDepthAndFeatures(nodes: CommandNode[], depth = 0): {
  maxLoopDepth: number;
  maxCondDepth: number;
  loopCount: number;
  condCount: number;
  varCount: number;
  fnCalls: number;
} {
  let maxLoopDepth = 0;
  let maxCondDepth = 0;
  let loopCount = 0;
  let condCount = 0;
  let varCount = 0;
  let fnCalls = 0;

  for (const n of nodes) {
    const isLoop = LOOP_BLOCKS.has(n.type);
    const isCond = CONDITIONAL_BLOCKS.has(n.type);
    if (isLoop) loopCount += 1;
    if (isCond) condCount += 1;
    if (VARIABLE_BLOCKS.has(n.type)) varCount += 1;
    if (n.type === 'call_function') fnCalls += 1;

    const childBodies = [n.body || [], n.elseBody || []];
    for (const body of childBodies) {
      if (body.length === 0) continue;
      const sub = inspectAstDepthAndFeatures(body, depth + 1);
      maxLoopDepth = Math.max(maxLoopDepth, (isLoop ? 1 : 0) + sub.maxLoopDepth);
      maxCondDepth = Math.max(maxCondDepth, (isCond ? 1 : 0) + sub.maxCondDepth);
      loopCount += sub.loopCount;
      condCount += sub.condCount;
      varCount += sub.varCount;
      fnCalls += sub.fnCalls;
    }

    if (isLoop && maxLoopDepth === 0) maxLoopDepth = 1;
    if (isCond && maxCondDepth === 0) maxCondDepth = 1;
  }

  return { maxLoopDepth, maxCondDepth, loopCount, condCount, varCount, fnCalls };
}

function clamp100(val: number): number {
  return Math.max(0, Math.min(100, Math.round(val)));
}

/**
 * Evaluates a challenge across all 7 reasoning dimensions using actual map topology,
 * mechanics, block requirements, reference solution structure (when available),
 * and debugging/independence parameters.
 *
 * Importantly:
 * - A large straight-line corridor will have low turns, 0 junctions, 0 dead ends,
 *   and 0 logical/algorithmic depth, so it will NOT be falsely rated hard.
 * - A compact puzzle with interacting switches, sensors, variables, or functions
 *   scores genuinely higher because reasoning dimensions carry the primary weight.
 */
export function evaluateChallengeComplexity(
  level: CodingLabLevelDefinition,
  precomputedMetrics?: TopologyMetrics | null
): ChallengeComplexityProfile {
  const metrics =
    precomputedMetrics !== undefined
      ? precomputedMetrics
      : validateChallengeDefinition(level).metrics || null;

  const optimalSteps = metrics?.shortestSteps ?? Math.min(level.maxSteps, 6);
  const turns = metrics?.turnsOnOptimalPath ?? 0;
  const junctions = metrics?.junctionCount ?? 0;
  const deadEnds = metrics?.deadEndCount ?? 0;
  const walkableTiles = metrics?.walkableTileCount ?? Math.max(4, level.gridWidth);

  const reqExec = new Set(level.requiredBlocksExecuted || []);
  const allowed = new Set(level.allowedBlocks || []);
  const objects = level.objects || [];

  const keys = objects.filter((o) => o.type === 'key');
  const doors = objects.filter((o) => o.type === 'door');
  const switches = objects.filter((o) => o.type === 'switch');
  const collectibles = objects.filter(
    (o) => o.type === 'gem' || o.type === 'battery' || o.type === 'twig' || o.type === 'chick'
  );
  const distinctKeyColors = new Set(keys.map((k) => k.color || 'gold')).size;

  let hazardCount = 0;
  let bridgeCount = 0;
  for (const row of level.tiles || []) {
    for (const tile of row) {
      if (tile === 'hazard') hazardCount += 1;
      if (tile === 'bridge') bridgeCount += 1;
    }
  }

  // Inspect reference AST if provided for exact algorithmic/logical depth
  const refAst = level.referenceSolutionAst;
  const mainStats = refAst ? inspectAstDepthAndFeatures(refAst.main) : null;
  const fnEntries = refAst ? Object.values(refAst.functions || {}) : [];
  let fnInnerLoops = 0;
  let fnInnerConds = 0;
  let fnInnerVars = 0;
  for (const body of fnEntries) {
    const s = inspectAstDepthAndFeatures(body);
    fnInnerLoops += s.loopCount;
    fnInnerConds += s.condCount;
    fnInnerVars += s.varCount;
  }

  // -------------------------------------------------------------------------
  // A. Spatial Complexity (0–100): turns, junctions, dead ends, non-linearity
  //    Notice: raw grid size alone has almost zero weight without turns/junctions!
  // -------------------------------------------------------------------------
  const nonLinearFactor = turns * 8.5 + junctions * 10 + deadEnds * 8;
  const routeDistanceFactor =
    turns > 0 || junctions > 0 ? Math.min(24, optimalSteps * 0.8) : Math.min(8, optimalSteps * 0.45);
  let engineSpatialBonus = 0;
  if (level.flightConfig) {
    engineSpatialBonus +=
      Math.min(36, level.flightConfig.asteroids.length * 7 + level.flightConfig.boostRings.length * 6 + level.flightConfig.fuelCells.length * 5);
  }
  if (level.patternConfig) {
    engineSpatialBonus += Math.min(44, level.patternConfig.targetCells.length * 3.5 + (level.patternConfig.symmetryRule && level.patternConfig.symmetryRule !== 'none' ? 14 : 0));
  }
  if (level.constructionConfig) {
    engineSpatialBonus += Math.min(
      52,
      level.constructionConfig.targets.length * 6 + level.constructionConfig.requiredSpan * 8
    );
  }
  if (level.automationConfig) {
    engineSpatialBonus += Math.min(48, level.automationConfig.spawnQueue.length * 8 + level.automationConfig.stations.length * 5);
  }
  if (level.arcadeConfig) {
    engineSpatialBonus += Math.min(54, level.arcadeConfig.coins.length * 8 + level.arcadeConfig.hazards.length * 10);
  }
  if (level.creatorConfig) {
    engineSpatialBonus += 24;
  }
  const spatial = clamp100(nonLinearFactor + routeDistanceFactor + engineSpatialBonus);

  // -------------------------------------------------------------------------
  // B. Logical Complexity (0–100): conditionals, branching, state triggers
  // -------------------------------------------------------------------------
  const reqConds = Array.from(reqExec).filter((b) => CONDITIONAL_BLOCKS.has(b));
  const allowedConds = Array.from(allowed).filter((b) => CONDITIONAL_BLOCKS.has(b));
  const hasIfElse =
    reqExec.has('if_else_path_ahead') ||
    reqExec.has('if_else_path_blocked') ||
    (mainStats && (refAst?.blocksPresent['if_else_path_ahead'] || refAst?.blocksPresent['if_else_path_blocked']));
  const condDepth = mainStats ? mainStats.maxCondDepth : reqConds.length > 0 ? 1 : 0;
  const condTotal = (mainStats ? mainStats.condCount : 0) + fnInnerConds;

  let logicalRaw = 0;
  logicalRaw += reqConds.length * 24;
  logicalRaw += allowedConds.length * 4.5;
  if (hasIfElse) logicalRaw += 18;
  logicalRaw += Math.min(26, condDepth * 14 + condTotal * 6);
  if (switches.length > 0 && bridgeCount > 0) logicalRaw += 14 + Math.min(16, (switches.length - 1) * 10);
  if (doors.length > 0 && keys.length > 0) logicalRaw += 10 + Math.min(18, (distinctKeyColors - 1) * 12);
  if (level.constructionConfig?.requireLoadTest) logicalRaw += 22;
  if (level.automationConfig) logicalRaw += Math.min(34, level.automationConfig.spawnQueue.length * 9);
  if (level.arcadeConfig) logicalRaw += 32;
  if (level.creatorConfig) logicalRaw += 36;
  const logical = clamp100(logicalRaw);

  // -------------------------------------------------------------------------
  // C. Algorithmic Complexity (0–100): loops, nesting, variables, functions
  // -------------------------------------------------------------------------
  const reqLoops = Array.from(reqExec).filter((b) => LOOP_BLOCKS.has(b));
  const reqVars = Array.from(reqExec).filter((b) => VARIABLE_BLOCKS.has(b));
  const reqFns = Array.from(reqExec).filter((b) => FUNCTION_BLOCKS.has(b));

  const loopDepth = mainStats ? mainStats.maxLoopDepth : reqLoops.length > 0 ? 1 : 0;
  const hasNestedLoops = loopDepth >= 2 || (reqLoops.length >= 2 && allowed.has('repeat_times'));
  const hasFunctions = reqFns.length > 0 || fnEntries.length > 0;
  const hasVariables = reqVars.length > 0 || (mainStats ? mainStats.varCount : 0) + fnInnerVars > 0;
  const hasRepeatUntil = reqExec.has('repeat_until_goal') || Boolean(refAst?.blocksPresent['repeat_until_goal']);

  let algoRaw = 0;
  if (reqLoops.length > 0 || (mainStats && mainStats.loopCount > 0)) algoRaw += 18;
  if (hasRepeatUntil) algoRaw += 14;
  if (hasNestedLoops) algoRaw += 24 + Math.min(12, (loopDepth - 2) * 10);
  if (hasVariables) {
    algoRaw += 22;
    if (reqExec.has('change_counter') || (refAst?.blocksPresent['change_counter'] || 0) > 0) algoRaw += 14;
    if (reqExec.has('repeat_counter') || (refAst?.blocksPresent['repeat_counter'] || 0) > 0) algoRaw += 10;
  }
  if (hasFunctions) {
    algoRaw += 24;
    if (fnInnerLoops > 0) algoRaw += 12;
    if (fnInnerConds > 0) algoRaw += 12;
    if (fnInnerVars > 0) algoRaw += 10;
    if ((mainStats?.fnCalls || 0) >= 2) algoRaw += 8;
  }
  if (level.creatorConfig) {
    algoRaw += 26;
  } else if (level.arcadeConfig) {
    algoRaw += 20;
  }
  // Multi-paradigm synthesis bonus (combining 3+ programming paradigms)
  const paradigmCount =
    (reqLoops.length > 0 || (mainStats?.loopCount || 0) > 0 ? 1 : 0) +
    (reqConds.length > 0 || condTotal > 0 ? 1 : 0) +
    (hasVariables ? 1 : 0) +
    (hasFunctions ? 1 : 0);
  if (paradigmCount >= 2) algoRaw += (paradigmCount - 1) * 14;
  const algorithmic = clamp100(algoRaw);

  // -------------------------------------------------------------------------
  // D. Objective Complexity (0–100): dependencies, multi-stage goals, hazards
  // -------------------------------------------------------------------------
  let objectiveRaw = 0;
  objectiveRaw += Math.min(24, collectibles.length * 7);
  objectiveRaw += Math.min(28, keys.length * 10 + doors.length * 10 + Math.max(0, distinctKeyColors - 1) * 10);
  objectiveRaw += Math.min(26, switches.length * 14 + (bridgeCount > 0 ? 8 : 0));
  objectiveRaw += Math.min(18, hazardCount * 6 + (reqExec.has('jump') ? 8 : 0));
  if (reqExec.has('collect_item') || reqExec.has('open_door') || reqExec.has('activate_switch')) {
    objectiveRaw += 10;
  }
  if (level.birdRescueConfig) {
    objectiveRaw += Math.min(24, ((level.birdRescueConfig.twigsRequired ?? level.birdRescueConfig.requiredDeliveries ?? 1) + (level.birdRescueConfig.chicksRequired || 0)) * 9);
  }
  if (level.flightConfig) {
    objectiveRaw += Math.min(34, level.flightConfig.fuelCells.length * 10 + level.flightConfig.asteroids.length * 6);
  }
  if (level.patternConfig) {
    objectiveRaw += Math.min(38, level.patternConfig.targetCells.length * 3.5 + (level.patternConfig.symmetryRule && level.patternConfig.symmetryRule !== 'none' ? 14 : 0));
  }
  if (level.constructionConfig) {
    objectiveRaw += Math.min(48, level.constructionConfig.targets.length * 7 + (level.constructionConfig.requireLoadTest ? 14 : 0));
  }
  if (level.automationConfig) {
    objectiveRaw += Math.min(
      52,
      level.automationConfig.spawnQueue.length * 9 + (level.automationConfig.requireProcessing ? 16 : 0)
    );
  }
  if (level.arcadeConfig) {
    objectiveRaw += Math.min(60, 26 + level.arcadeConfig.coins.length * 7 + level.arcadeConfig.hazards.length * 9);
  }
  if (level.creatorConfig) {
    objectiveRaw += 32;
  }
  const mechanicFlags = [
    collectibles.length > 0,
    keys.length > 0 && doors.length > 0,
    switches.length > 0 && bridgeCount > 0,
    hazardCount > 0,
    level.tiles.some((r) => r.includes('water')) && allowed.has('jump'),
    Boolean(level.starterWorkspace),
    Boolean(level.flightConfig || level.patternConfig || level.constructionConfig || level.automationConfig || level.arcadeConfig || level.creatorConfig),
  ];
  const mechanicCount = mechanicFlags.filter(Boolean).length;
  if (mechanicCount >= 3) objectiveRaw += (mechanicCount - 2) * 10;
  const objective = clamp100(objectiveRaw);

  // -------------------------------------------------------------------------
  // E. Execution Constraints (0–100): block efficiency & step tightness
  // -------------------------------------------------------------------------
  const stepTightness =
    optimalSteps > 0 ? Math.max(0, 1 - (level.maxSteps - optimalSteps) / Math.max(8, optimalSteps * 1.6)) : 0;
  const refBlocks = refAst?.totalBlocks ?? Math.max(2, Math.min(level.maxBlocks, Math.ceil(optimalSteps * 0.7)));
  const blockTightness =
    level.maxBlocks > 0 ? Math.max(0, Math.min(1, refBlocks / Math.max(1, level.maxBlocks))) : 0;
  const compressionRatio = optimalSteps > 0 && level.maxBlocks > 0 ? optimalSteps / level.maxBlocks : 1;
  const compressionScore = compressionRatio > 1.3 ? Math.min(40, (compressionRatio - 1.3) * 18) : 0;
  const constraints = clamp100(
    stepTightness * 34 +
      blockTightness * 26 +
      compressionScore +
      Math.min(24, reqExec.size * 8)
  );

  // -------------------------------------------------------------------------
  // F. Debugging Complexity (0–100)
  // -------------------------------------------------------------------------
  const hasStarter = Boolean(level.starterWorkspace && Object.keys(level.starterWorkspace).length > 0);
  const faultCount = level.debuggingFaultCount ?? (hasStarter ? 1 : 0);
  let debuggingRaw = 0;
  if (hasStarter) {
    debuggingRaw += 32;
    debuggingRaw += Math.min(36, Math.max(0, faultCount - 1) * 20);
    if (hasVariables || hasFunctions || condTotal > 0 || loopDepth >= 1) {
      debuggingRaw += 20;
    }
    if (switches.length > 0 || doors.length > 0) debuggingRaw += 12;
  }
  const debugging = clamp100(debuggingRaw);

  // -------------------------------------------------------------------------
  // G. Independence & Reasoning (0–100)
  // -------------------------------------------------------------------------
  const hintCount = (level.hints || []).length;
  const hintScarcity = hintCount === 0 ? 28 : hintCount === 1 ? 18 : hintCount === 2 ? 10 : 4;
  const paletteBreadth = Math.min(30, Math.max(0, allowed.size - 2) * 3.5);
  const conceptCount = Array.from(
    new Set([...(level.concepts || []), ...(level.conceptsTaught || []), ...(level.conceptsAssessed || [])])
  ).length;
  const stageIndependence =
    level.stageType === 'introduction'
      ? 4
      : level.stageType === 'guided_practice'
        ? 12
        : level.stageType === 'reinforcement'
          ? 20
          : level.stageType === 'independent' || level.stageType === 'applied'
            ? 28
            : level.stageType === 'combined' || level.stageType === 'optimisation'
              ? 36
              : 44;
  const declaredIndependence =
    level.independenceLevel === 'autonomous_project'
      ? 18
      : level.independenceLevel === 'independent'
        ? 12
        : level.independenceLevel === 'scaffolded'
          ? 6
          : 0;
  const independence = clamp100(hintScarcity + paletteBreadth + stageIndependence + declaredIndependence);

  // -------------------------------------------------------------------------
  // Composite Score (0–100): Weighted toward genuine algorithmic, logical,
  // objective, debugging, and synthesis reasoning rather than map size alone.
  // -------------------------------------------------------------------------
  const coreWeighted =
    spatial * 0.14 +
    logical * 0.21 +
    algorithmic * 0.25 +
    objective * 0.16 +
    constraints * 0.10 +
    independence * 0.14;

  // Debugging levels add targeted fault-analysis weight when starterWorkspace is present
  const debuggingBoost = hasStarter ? debugging * 0.26 : 0;
  // Multi-system capstone synthesis boost when 3+ high dimensions are simultaneously active
  const highDims = [spatial, logical, algorithmic, objective, constraints, debugging, independence].filter(
    (d) => d >= 58
  ).length;
  const synergyBoost = highDims >= 3 ? (highDims - 2) * 6.5 : 0;

  const score = clamp100(coreWeighted + debuggingBoost + synergyBoost);
  const tier = scoreToDifficultyTier(score);

  const dimensions: ChallengeComplexityDimensions = {
    spatial,
    logical,
    algorithmic,
    objective,
    constraints,
    debugging,
    independence,
  };

  const topDrivers = Object.entries(dimensions)
    .filter(([, v]) => v >= 25)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} (${v})`)
    .join(', ');

  const reasoningSummary = topDrivers
    ? `${DIFFICULTY_TIER_META[tier].label} (${score}/100) — primary drivers: ${topDrivers}.`
    : `${DIFFICULTY_TIER_META[tier].label} (${score}/100) — foundational direct sequencing.`;

  return {
    score,
    tier,
    dimensions,
    optimalSteps,
    turnsOnOptimalPath: turns,
    junctionCount: junctions,
    deadEndCount: deadEnds,
    walkableTileCount: walkableTiles,
    conceptCount,
    mechanicCount,
    reasoningSummary,
  };
}

/**
 * Computes quality-calibrated XP reward from actual complexity, concepts applied,
 * and mastery milestone status — NEVER from level number or chapter index alone.
 */
export function calculateCalibratedXpReward(
  complexity: ChallengeComplexityProfile,
  options: {
    conceptCount: number;
    masteryRequired?: boolean;
    stageType?: CodingLabLevelDefinition['stageType'];
  }
): number {
  const baseFromComplexity = 45 + Math.round(complexity.score * 2.4);
  const conceptBonus = Math.min(45, Math.max(0, options.conceptCount - 1) * 10);
  const milestoneBonus =
    options.masteryRequired || options.stageType === 'mastery'
      ? 40
      : options.stageType === 'special_mission' || options.stageType === 'optimisation'
        ? 20
        : 0;
  return Math.round((baseFromComplexity + conceptBonus + milestoneBonus) / 5) * 5;
}
