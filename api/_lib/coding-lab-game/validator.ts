/**
 * Curriculum Quality, Structural Uniqueness & Semantic Similarity Validator.
 *
 * Guarantees:
 * - Canonical gameplay fingerprinting strictly over actual gameplay content
 *   (tiles, start, goal, objects, allowedBlocks, requiredBlocks, maxBlocks,
 *   maxSteps, starterWorkspace, gameType) — NEVER title, ID, XP, or chapter label.
 * - Pairwise and adjacent semantic similarity detection with configurable threshold.
 * - Curriculum-level progression validation (concept ordering, chapter coherence,
 *   difficulty progression, adjacent differentiation).
 * - Full bulk import validator returning accepted, rejected, and flagged reports.
 */

import {
  CURRICULUM_CHAPTERS,
  getActsForWorld,
  resolveCurriculumTierForSlot,
} from './chapters.ts';
import { parsePythonLikeCodeToAst } from './codeTranspiler.ts';
import { evaluateChallengeComplexity } from './complexity.ts';
import { executeCodingLabProgram, SUPPORTED_BLOCK_TYPES, validateChallengeDefinition } from './interpreter.ts';
import type {
  ChallengeSimilarityDimensions,
  CodingLabLevelDefinition,
  CommandNode,
  CompiledProgramAst,
  CurriculumCapacitySummary,
  CurriculumChapterDefinition,
  CurriculumQualityReport,
  DifficultyTier,
  GlobalRepetitionAuditFinding,
  GlobalRepetitionAuditReport,
  RepetitionClassification,
  SimilarityFlag,
  StudentIndependenceLevel,
} from './types.ts';

export const DEFAULT_SIMILARITY_THRESHOLD = 0.84;
export const CROSS_TIER_SIMILARITY_THRESHOLD = 0.80;
export const CHAPTER_OBJECTIVE_OVERLAP_THRESHOLD = 0.85;

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fp_${hex1}${hex2}`;
}

/**
 * Computes a deterministic canonical gameplay fingerprint strictly from actual gameplay content.
 * Deliberately EXCLUDES title, id, xpReward, stageGroup, chapterTitle, globalLevelNumber, and hints.
 * Two levels with different IDs/titles but identical gameplay produce the EXACT SAME fingerprint.
 */
export function computeCanonicalGameplayFingerprint(level: CodingLabLevelDefinition): string {
  const normalizedTiles = (level.tiles || []).map((row) => row.join(',')).join('|');
  const normalizedObjects = [...(level.objects || [])]
    .map((o) => `${o.type}:${o.x},${o.y}:${o.color || ''}:${o.targetId || ''}:${o.required === false ? '0' : '1'}`)
    .sort()
    .join(';');
  const normalizedAllowed = [...(level.allowedBlocks || [])].sort().join(',');
  const normalizedReqPresent = [...(level.requiredBlocksPresent || [])].sort().join(',');
  const normalizedReqExec = [...(level.requiredBlocksExecuted || [])].sort().join(',');
  const starterStr = level.starterWorkspace ? JSON.stringify(level.starterWorkspace) : '';

  const engineParts: string[] = [];
  if (level.engineType && level.engineType !== 'navigation') {
    engineParts.push(`et:${level.engineType}`);
  }
  if (level.birdRescueConfig) {
    engineParts.push(`br:${JSON.stringify(level.birdRescueConfig)}`);
  }
  if (level.flightConfig) {
    engineParts.push(`fl:${JSON.stringify(level.flightConfig)}`);
  }
  if (level.patternConfig) {
    engineParts.push(`pt:${JSON.stringify(level.patternConfig)}`);
  }
  if (level.constructionConfig) {
    engineParts.push(`cn:${JSON.stringify(level.constructionConfig)}`);
  }
  if (level.automationConfig) {
    engineParts.push(`au:${JSON.stringify(level.automationConfig)}`);
  }
  if (level.arcadeConfig) {
    engineParts.push(`ar:${JSON.stringify(level.arcadeConfig)}`);
  }
  if (level.creatorConfig) {
    engineParts.push(`cr:${JSON.stringify(level.creatorConfig)}`);
  }

  const payload = [
    `g:${level.gridWidth}x${level.gridHeight}`,
    `t:${normalizedTiles}`,
    `s:${level.start?.x},${level.start?.y},${level.start?.dir}`,
    `e:${level.goal?.x},${level.goal?.y}`,
    `o:${normalizedObjects}`,
    `a:${normalizedAllowed}`,
    `rp:${normalizedReqPresent}`,
    `re:${normalizedReqExec}`,
    `mb:${level.maxBlocks}`,
    `ms:${level.maxSteps}`,
    `gt:${level.gameType}`,
    `sw:${starterStr}`,
    ...engineParts,
  ].join('#');

  return fnv1aHex(payload);
}

function jaccardSet(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function tokenizeText(text: string): Set<string> {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'your', 'into', 'from', 'that', 'this', 'use', 'to', 'a', 'an', 'of', 'in', 'on', 'all', 'before', 'reach', 'goal', 'mission',
  ]);
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stop.has(w))
  );
}

function extractMechanicSignature(level: CodingLabLevelDefinition): Set<string> {
  const set = new Set<string>();
  set.add(`gt:${level.gameType}`);
  set.add(`et:${level.engineType || 'navigation'}`);
  set.add(`dir:${level.start.dir}`);
  for (const obj of level.objects || []) {
    set.add(`obj:${obj.type}:${obj.color || 'std'}`);
  }
  for (const row of level.tiles || []) {
    for (const tile of row) {
      if (tile === 'hazard' || tile === 'bridge' || tile === 'water') {
        set.add(`tile:${tile}`);
      }
    }
  }
  if (level.birdRescueConfig) {
    set.add(`bird:twigs:${level.birdRescueConfig.twigsRequired}`);
    set.add(`bird:chicks:${level.birdRescueConfig.chicksRequired || 0}`);
  }
  if (level.flightConfig) {
    set.add(`flight:fuel:${level.flightConfig.maxFuel}`);
    set.add(`flight:alt:${level.flightConfig.startAltitude}:${level.flightConfig.targetAltitude}`);
    set.add(`flight:ast:${level.flightConfig.asteroids.length}`);
    set.add(`flight:cells:${level.flightConfig.fuelCells.length}`);
    set.add(`flight:rings:${level.flightConfig.boostRings.length}`);
  }
  if (level.patternConfig) {
    set.add(`pattern:sym:${level.patternConfig.symmetryRule || 'none'}`);
    set.add(`pattern:cells:${level.patternConfig.targetCells.length}`);
    for (const c of level.patternConfig.targetCells) {
      set.add(`pattern:c:${c.color}:${c.shape}`);
    }
  }
  if (level.constructionConfig) {
    set.add(`build:parts:${level.constructionConfig.targets.length}`);
    set.add(`build:budget:${level.constructionConfig.budgetParts}`);
    set.add(`build:span:${level.constructionConfig.requiredSpan}`);
  }
  if (level.automationConfig) {
    set.add(`auto:items:${level.automationConfig.spawnQueue.length}`);
    set.add(`auto:len:${level.automationConfig.beltLength}`);
    set.add(`auto:proc:${level.automationConfig.requireProcessing ? 1 : 0}`);
  }
  if (level.arcadeConfig) {
    set.add(`arcade:coins:${level.arcadeConfig.coins.length}`);
    set.add(`arcade:haz:${level.arcadeConfig.hazards.length}`);
    set.add(`arcade:win:${level.arcadeConfig.goalScore}`);
  }
  if (level.creatorConfig) {
    set.add(`creator:tpl:${level.creatorConfig.templates?.[0]?.id || level.creatorConfig.availableTemplates?.[0]?.id || 'custom'}`);
    set.add(`creator:sys:${level.creatorConfig.requiredSystems.length}`);
  }
  if (level.starterWorkspace) set.add('mech:debugging_starter');
  return set;
}

function extractEngineFeatureSet(level: CodingLabLevelDefinition): Set<string> | null {
  const et = level.engineType || 'navigation';
  if (et === 'flight' && level.flightConfig) {
    const s = new Set<string>();
    s.add(`pad:${level.flightConfig.targetPad.x},${level.flightConfig.targetPad.y},${level.flightConfig.targetAltitude}`);
    s.add(`fuel:${level.flightConfig.startingFuel}/${level.flightConfig.maxFuel}`);
    for (const a of level.flightConfig.asteroids) s.add(`ast:${a.x},${a.y},${a.altitude ?? 0}`);
    for (const f of level.flightConfig.fuelCells) s.add(`fc:${f.x},${f.y},${f.amount}`);
    for (const r of level.flightConfig.boostRings) s.add(`br:${r.x},${r.y}`);
    return s;
  }
  if (et === 'pattern' && level.patternConfig) {
    const s = new Set<string>();
    s.add(`sym:${level.patternConfig.symmetryRule || 'none'}`);
    for (const c of level.patternConfig.targetCells) s.add(`cell:${c.x},${c.y}:${c.color}:${c.shape}`);
    return s;
  }
  if (et === 'construction' && level.constructionConfig) {
    const s = new Set<string>();
    s.add(`site:${level.constructionConfig.siteWidth}x${level.constructionConfig.siteHeight}:b:${level.constructionConfig.budgetParts}`);
    level.constructionConfig.terrainProfile.forEach((t, idx) => s.add(`tr:${idx}:${t}`));
    for (const p of level.constructionConfig.targets) s.add(`bp:${p.part}:${p.x},${p.y}`);
    return s;
  }
  if (et === 'automation' && level.automationConfig) {
    const s = new Set<string>();
    s.add(`len:${level.automationConfig.beltLength}:proc:${level.automationConfig.requireProcessing ? 1 : 0}`);
    level.automationConfig.spawnQueue.forEach((item, idx) =>
      s.add(`item:${idx}:${item.color}:${item.kind}:${item.needsProcessing ? 1 : 0}`)
    );
    return s;
  }
  if ((et === 'arcade' || et === 'creator') && (level.arcadeConfig || level.creatorConfig)) {
    const arc = level.arcadeConfig || level.creatorConfig!.starterArcadeConfig;
    const s = new Set<string>();
    s.add(`win:${arc.goalScore}:lives:${arc.initialLives}:t:${level.creatorConfig?.briefTitle || 'arc'}`);
    for (const c of arc.coins) s.add(`coin:${c.x},${c.y}:${c.value ?? 10}`);
    for (const h of arc.hazards) s.add(`haz:${h.x},${h.y}:${h.patrolAxis || 'none'}:${h.range ?? 0}`);
    return s;
  }
  return null;
}

function computeTileGridOverlap(a: CodingLabLevelDefinition, b: CodingLabLevelDefinition): number {
  const etA = a.engineType || 'navigation';
  const etB = b.engineType || 'navigation';
  if (etA !== etB) return 0;

  const featA = extractEngineFeatureSet(a);
  const featB = extractEngineFeatureSet(b);
  if (featA && featB) {
    return jaccardSet(featA, featB);
  }

  const maxH = Math.max(a.gridHeight, b.gridHeight);
  const maxW = Math.max(a.gridWidth, b.gridWidth);
  if (maxH === 0 || maxW === 0) return 0;

  let matches = 0;
  const total = maxH * maxW;
  for (let y = 0; y < maxH; y += 1) {
    for (let x = 0; x < maxW; x += 1) {
      const ta = a.tiles[y]?.[x] ?? 'void';
      const tb = b.tiles[y]?.[x] ?? 'void';
      if (ta === tb) matches += 1;
    }
  }
  return matches / total;
}

const INDEPENDENCE_RANK: Record<StudentIndependenceLevel, number> = {
  guided: 0,
  scaffolded: 1,
  independent: 2,
  autonomous_project: 3,
};

function resolveLevelIndependenceRank(level: CodingLabLevelDefinition): number {
  if (level.independenceLevel && level.independenceLevel in INDEPENDENCE_RANK) {
    return INDEPENDENCE_RANK[level.independenceLevel];
  }
  const tier = level.curriculumTier || resolveCurriculumTierForSlot(level.levelNumber);
  if (tier === 'mastery') return 2.5;
  if (tier === 'expedition') return 1.5;
  return (level.hints || []).length <= 1 ? 1 : 0;
}

function extractAstStructureTokens(ast?: CompiledProgramAst | null): Set<string> {
  const tokens = new Set<string>();
  if (!ast) return tokens;

  const walk = (nodes: CommandNode[], depth: number, scope: string) => {
    nodes.forEach((node, idx) => {
      tokens.add(`${scope}:d${depth}:${node.type}`);
      if (node.count !== undefined) tokens.add(`cnt:${node.type}:${node.count}`);
      if (node.color) tokens.add(`col:${node.type}:${node.color}`);
      if (node.partType) tokens.add(`part:${node.partType}`);
      if (node.altitudeDelta !== undefined) tokens.add(`alt:${node.altitudeDelta > 0 ? 'up' : 'down'}`);
      if (idx > 0) tokens.add(`seq:${nodes[idx - 1].type}->${node.type}`);
      if (node.body && node.body.length > 0) walk(node.body, depth + 1, `${scope}.${node.type}.do`);
      if (node.elseBody && node.elseBody.length > 0) walk(node.elseBody, depth + 1, `${scope}.${node.type}.else`);
    });
  };

  walk(ast.main || [], 0, 'main');
  for (const [fnName, body] of Object.entries(ast.functions || {})) {
    tokens.add(`fn:${fnName}`);
    walk(body, 0, 'fn');
  }
  tokens.add(`blocks:${Math.round((ast.totalBlocks || 0) / 2) * 2}`);
  return tokens;
}

function normalizeConceptSet(list?: string[]): Set<string> {
  return new Set(
    (list || [])
      .map((s) => String(s || '').trim().toLowerCase())
      .filter((s) => s.length > 0)
  );
}

/**
 * Computes semantic, structural, and pedagogical similarity between two challenges (0.0 to 1.0)
 * across all 10 educational and structural dimensions:
 *   1. Learning objectives
 *   2. Concepts introduced
 *   3. Concepts reinforced
 *   4. Required blocks
 *   5. Challenge mechanics
 *   6. Challenge structure
 *   7. Problem-solving requirements
 *   8. Student independence requirements
 *   9. Expected solutions (reference AST structure)
 *  10. Practical application
 */
export function computeChallengeSimilarity(
  a: CodingLabLevelDefinition,
  b: CodingLabLevelDefinition
): {
  score: number;
  reasons: string[];
  dimensions: ChallengeSimilarityDimensions;
  classification: RepetitionClassification;
} {
  const fpA = a.canonicalFingerprint || computeCanonicalGameplayFingerprint(a);
  const fpB = b.canonicalFingerprint || computeCanonicalGameplayFingerprint(b);
  if (fpA === fpB) {
    return {
      score: 1,
      reasons: ['Identical canonical gameplay fingerprint'],
      dimensions: {
        learningObjective: 1,
        conceptsIntroduced: 1,
        conceptsReinforced: 1,
        requiredBlocks: 1,
        mechanics: 1,
        structure: 1,
        problemSolving: 1,
        independence: 1,
        expectedSolution: 1,
        practicalApplication: 1,
      },
      classification: 'unnecessary_repetition',
    };
  }

  const reasons: string[] = [];
  const gridSim = computeTileGridOverlap(a, b);
  const reqExecSim = jaccardSet(
    new Set(a.requiredBlocksExecuted || []),
    new Set(b.requiredBlocksExecuted || [])
  );
  const allowedSim = jaccardSet(new Set(a.allowedBlocks || []), new Set(b.allowedBlocks || []));
  const requiredBlocksDim = Number((reqExecSim * 0.65 + allowedSim * 0.35).toFixed(3));
  const mechSim = jaccardSet(extractMechanicSignature(a), extractMechanicSignature(b));
  const loSim = jaccardSet(tokenizeText(a.learningObjective), tokenizeText(b.learningObjective));
  const objSim = jaccardSet(tokenizeText(a.objective), tokenizeText(b.objective));

  const conceptsIntroA = normalizeConceptSet(a.conceptsTaught?.length ? a.conceptsTaught : a.concepts);
  const conceptsIntroB = normalizeConceptSet(b.conceptsTaught?.length ? b.conceptsTaught : b.concepts);
  const conceptsIntroducedDim = jaccardSet(conceptsIntroA, conceptsIntroB);

  const conceptsReinfA = normalizeConceptSet(a.conceptsReinforced);
  const conceptsReinfB = normalizeConceptSet(b.conceptsReinforced);
  const conceptsReinforcedDim =
    conceptsReinfA.size === 0 && conceptsReinfB.size === 0
      ? 0
      : jaccardSet(conceptsReinfA, conceptsReinfB);

  const sameDimensions = a.gridWidth === b.gridWidth && a.gridHeight === b.gridHeight ? 1 : 0;
  const sameStartGoal =
    a.start.x === b.start.x &&
    a.start.y === b.start.y &&
    a.start.dir === b.start.dir &&
    a.goal.x === b.goal.x &&
    a.goal.y === b.goal.y
      ? 1
      : 0;
  const sameArchetype = a.archetype && b.archetype && a.archetype === b.archetype ? 1 : 0;
  const sameObjCount = (a.objects || []).length === (b.objects || []).length ? 1 : 0;

  const structureDim = Number(
    (
      gridSim * 0.54 +
      sameStartGoal * 0.18 +
      sameDimensions * 0.10 +
      sameObjCount * 0.08 +
      sameArchetype * 0.10
    ).toFixed(3)
  );

  const sameFocus =
    a.problemSolvingFocus && b.problemSolvingFocus
      ? a.problemSolvingFocus === b.problemSolvingFocus
        ? 1
        : 0
      : a.stageType === b.stageType
        ? 0.7
        : 0.2;
  const sameStage = a.stageType === b.stageType ? 1 : 0;
  const problemSolvingDim = Number((sameFocus * 0.65 + sameStage * 0.35).toFixed(3));

  const indDiff = Math.abs(resolveLevelIndependenceRank(a) - resolveLevelIndependenceRank(b));
  const hintDiff = Math.abs((a.hints || []).length - (b.hints || []).length);
  const independenceDim = Number(
    Math.max(0, 1 - indDiff * 0.35 - Math.min(2, hintDiff) * 0.15).toFixed(3)
  );

  const astA = extractAstStructureTokens(a.referenceSolutionAst);
  const astB = extractAstStructureTokens(b.referenceSolutionAst);
  const expectedSolutionDim =
    astA.size > 0 && astB.size > 0
      ? Number(jaccardSet(astA, astB).toFixed(3))
      : requiredBlocksDim;

  const appA = tokenizeText(a.practicalApplication || a.objective);
  const appB = tokenizeText(b.practicalApplication || b.objective);
  const practicalApplicationDim = Number(jaccardSet(appA, appB).toFixed(3));

  const dimensions: ChallengeSimilarityDimensions = {
    learningObjective: Number(loSim.toFixed(3)),
    conceptsIntroduced: Number(conceptsIntroducedDim.toFixed(3)),
    conceptsReinforced: Number(conceptsReinforcedDim.toFixed(3)),
    requiredBlocks: requiredBlocksDim,
    mechanics: Number(mechSim.toFixed(3)),
    structure: structureDim,
    problemSolving: problemSolvingDim,
    independence: independenceDim,
    expectedSolution: expectedSolutionDim,
    practicalApplication: practicalApplicationDim,
  };

  // Weighted composite favoring actual puzzle structure, expected solution, mechanics, and pedagogical overlap
  const score =
    gridSim * 0.30 +
    sameStartGoal * 0.10 +
    sameDimensions * 0.05 +
    sameObjCount * 0.04 +
    mechSim * 0.11 +
    reqExecSim * 0.08 +
    allowedSim * 0.06 +
    sameArchetype * 0.06 +
    expectedSolutionDim * 0.08 +
    loSim * 0.05 +
    practicalApplicationDim * 0.04 +
    objSim * 0.03;

  if (gridSim >= 0.88) reasons.push(`Near-identical tile layout (${Math.round(gridSim * 100)}% overlap)`);
  if (sameStartGoal === 1 && sameDimensions === 1) reasons.push('Same dimensions, start, and goal coordinates');
  if (sameArchetype === 1) reasons.push(`Same challenge archetype (${a.archetype})`);
  if (reqExecSim === 1 && (a.requiredBlocksExecuted?.length || 0) > 0) reasons.push('Identical required block set');
  if (loSim >= 0.85) reasons.push('Repeated learning objective phrasing');
  if (expectedSolutionDim >= 0.90) reasons.push('Near-identical expected solution AST');
  if (practicalApplicationDim >= 0.85 && a.practicalApplication && b.practicalApplication) {
    reasons.push('Same practical application context');
  }

  const tierA = a.curriculumTier || resolveCurriculumTierForSlot(a.levelNumber);
  const tierB = b.curriculumTier || resolveCurriculumTierForSlot(b.levelNumber);
  const sharedReinforcement =
    Array.from(conceptsIntroA).some((c) => conceptsReinfB.has(c)) ||
    Array.from(conceptsIntroB).some((c) => conceptsReinfA.has(c));

  let classification: RepetitionClassification = 'distinct';
  if (
    score >= DEFAULT_SIMILARITY_THRESHOLD ||
    (structureDim >= 0.84 && mechSim >= 0.82 && expectedSolutionDim >= 0.86 && loSim >= 0.80)
  ) {
    classification = 'unnecessary_repetition';
  } else if (
    (tierA !== tierB || sharedReinforcement) &&
    (conceptsIntroducedDim < 0.7 || practicalApplicationDim < 0.65 || independenceDim < 0.75) &&
    structureDim < 0.78
  ) {
    classification = 'useful_transfer';
  } else if (
    a.worldNumber === b.worldNumber &&
    tierA === tierB &&
    (conceptsIntroducedDim >= 0.25 || mechSim >= 0.5) &&
    structureDim < 0.78
  ) {
    classification = 'useful_reinforcement';
  }

  return { score: Number(score.toFixed(3)), reasons, dimensions, classification };
}

/**
 * Finds the top N most similar challenges to a given target challenge (used in Studio "Compare Similar").
 */
export function findMostSimilarChallenges(
  target: CodingLabLevelDefinition,
  pool: CodingLabLevelDefinition[],
  limitCount = 5
): Array<{ level: CodingLabLevelDefinition; similarityScore: number; reasons: string[] }> {
  const scored: Array<{ level: CodingLabLevelDefinition; similarityScore: number; reasons: string[] }> = [];
  for (const candidate of pool) {
    if (candidate.id === target.id) continue;
    const sim = computeChallengeSimilarity(target, candidate);
    scored.push({ level: candidate, similarityScore: sim.score, reasons: sim.reasons });
  }
  return scored.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, limitCount);
}

/**
 * Performs a global curriculum repetition audit across chapters, tiers (Core Foundation vs Expedition vs Mastery),
 * and worlds — distinguishing useful reinforcement and useful transfer from unnecessary repetition.
 */
export function runGlobalCurriculumRepetitionAudit(params: {
  publishedLevels: CodingLabLevelDefinition[];
  chapters?: CurriculumChapterDefinition[];
  duplicateFingerprints: Array<{ fingerprint: string; levelIds: string[] }>;
  similarityThreshold?: number;
}): {
  audit: GlobalRepetitionAuditReport;
  crossScopeSimilarFlags: SimilarityFlag[];
  progressionWarnings: string[];
} {
  const {
    publishedLevels,
    duplicateFingerprints,
    similarityThreshold = DEFAULT_SIMILARITY_THRESHOLD,
  } = params;

  const presentWorlds = new Set(publishedLevels.map((l) => l.worldNumber));
  const chapters = (params.chapters || CURRICULUM_CHAPTERS).filter((c) =>
    presentWorlds.has(c.worldNumber)
  );

  const adjacentThreshold = Math.min(similarityThreshold, 0.82);
  const crossTierThreshold = Math.min(similarityThreshold, CROSS_TIER_SIMILARITY_THRESHOLD);
  const objectiveOverlapThreshold = CHAPTER_OBJECTIVE_OVERLAP_THRESHOLD;

  const usefulReinforcement: GlobalRepetitionAuditFinding[] = [];
  const usefulTransfer: GlobalRepetitionAuditFinding[] = [];
  const unnecessaryRepetition: GlobalRepetitionAuditFinding[] = [];
  const crossScopeSimilarFlags: SimilarityFlag[] = [];
  const progressionWarnings: string[] = [];

  let pairsScanned = 0;
  let nearIdenticalCrossChapter = 0;
  let repeatedChapterObjectives = 0;
  let falseNewConceptClaims = 0;
  let cosmeticMechanicRepeats = 0;
  let shallowDifficultyBumps = 0;
  let excessiveTierOverlap = 0;
  let usefulReinforcementCount = 0;
  let usefulTransferCount = 0;

  // 1. Exact duplicate gameplay fingerprints across the entire curriculum
  for (const dup of duplicateFingerprints) {
    const matchingLevels = publishedLevels.filter((l) => dup.levelIds.includes(l.id));
    unnecessaryRepetition.push({
      kind: 'exact_duplicate_challenge',
      classification: 'unnecessary_repetition',
      worldNumber: matchingLevels[0]?.worldNumber || 1,
      chapterIds: Array.from(new Set(matchingLevels.map((l) => l.chapterId || `w${l.worldNumber}-ch${l.chapterNumber || 1}`))),
      levelIds: dup.levelIds,
      score: 1,
      diagnostic: `Exact duplicate gameplay fingerprint (${dup.fingerprint}) shared by ${dup.levelIds.join(', ')}.`,
    });
  }

  // 2. Chapter-level global audit: repeated learning objectives & false new concept claims across tiers
  const chaptersByWorld = new Map<number, CurriculumChapterDefinition[]>();
  for (const ch of chapters) {
    const arr = chaptersByWorld.get(ch.worldNumber) || [];
    arr.push(ch);
    chaptersByWorld.set(ch.worldNumber, arr);
  }

  for (const [worldNumber, wChapters] of chaptersByWorld.entries()) {
    const ordered = [...wChapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
    const seenConceptsInWorld = new Map<string, string>(); // normalized concept -> chapterId where first introduced

    for (let i = 0; i < ordered.length; i += 1) {
      const ch = ordered[i];
      // Check false new-concept claims against earlier chapters in the same world
      for (const concept of ch.conceptsIntroduced || []) {
        const norm = concept.trim().toLowerCase();
        if (!norm) continue;
        const firstChId = seenConceptsInWorld.get(norm);
        if (firstChId && firstChId !== ch.id) {
          falseNewConceptClaims += 1;
          unnecessaryRepetition.push({
            kind: 'false_new_concept_claim',
            classification: 'unnecessary_repetition',
            worldNumber,
            chapterIds: [firstChId, ch.id],
            levelIds: [],
            diagnostic: `World ${worldNumber} chapter ${ch.id} (${ch.title}) claims to introduce "${concept}", which was already introduced in ${firstChId}.`,
          });
        } else {
          seenConceptsInWorld.set(norm, ch.id);
        }
      }

      // Documented cross-tier transfer / reinforcement recognition
      if (ch.documentedReinforcementReason && (ch.conceptsReinforced?.length || 0) > 0) {
        if (ch.curriculumTier === 'expedition' || ch.curriculumTier === 'mastery') {
          usefulTransferCount += 1;
          if (usefulTransfer.length < 40) {
            usefulTransfer.push({
              kind: 'useful_transfer',
              classification: 'useful_transfer',
              worldNumber,
              chapterIds: [ch.id],
              levelIds: [],
              diagnostic: `${ch.id} (${ch.curriculumTier}): ${ch.documentedReinforcementReason}`,
            });
          }
        } else {
          usefulReinforcementCount += 1;
          if (usefulReinforcement.length < 40) {
            usefulReinforcement.push({
              kind: 'useful_reinforcement',
              classification: 'useful_reinforcement',
              worldNumber,
              chapterIds: [ch.id],
              levelIds: [],
              diagnostic: `${ch.id}: ${ch.documentedReinforcementReason}`,
            });
          }
        }
      }

      // Pairwise chapter learning objective comparison within each world
      for (let j = i + 1; j < ordered.length; j += 1) {
        const other = ordered[j];
        pairsScanned += 1;
        const loA = ch.learningObjective.trim().toLowerCase();
        const loB = other.learningObjective.trim().toLowerCase();
        const overlap =
          loA === loB ? 1 : jaccardSet(tokenizeText(ch.learningObjective), tokenizeText(other.learningObjective));
        if (overlap >= objectiveOverlapThreshold) {
          repeatedChapterObjectives += 1;
          unnecessaryRepetition.push({
            kind: 'repeated_learning_objective',
            classification: 'unnecessary_repetition',
            worldNumber,
            chapterIds: [ch.id, other.id],
            levelIds: [],
            score: Number(overlap.toFixed(3)),
            diagnostic: `World ${worldNumber} chapters ${ch.id} ("${ch.title}") and ${other.id} ("${other.title}") repeat nearly identical learning objectives (${Math.round(overlap * 100)}% overlap).`,
          });
        }
      }
    }
  }

  // 3. Tier progression audit per world (Core Foundation vs Expedition vs Mastery)
  const tierProgressionByWorld: GlobalRepetitionAuditReport['tierProgressionByWorld'] = [];
  const levelsByWorld = new Map<number, CodingLabLevelDefinition[]>();
  for (const lvl of publishedLevels) {
    const arr = levelsByWorld.get(lvl.worldNumber) || [];
    arr.push(lvl);
    levelsByWorld.set(lvl.worldNumber, arr);
  }

  for (const worldNumber of Array.from(presentWorlds).sort((a, b) => a - b)) {
    const wLevels = levelsByWorld.get(worldNumber) || [];
    const wChapters = chaptersByWorld.get(worldNumber) || [];
    const core = wLevels.filter((l) => (l.curriculumTier || resolveCurriculumTierForSlot(l.levelNumber)) === 'core_foundation');
    const exp = wLevels.filter((l) => (l.curriculumTier || resolveCurriculumTierForSlot(l.levelNumber)) === 'expedition');
    const mast = wLevels.filter((l) => (l.curriculumTier || resolveCurriculumTierForSlot(l.levelNumber)) === 'mastery');

    const avgScore = (list: CodingLabLevelDefinition[]) =>
      list.length === 0
        ? 0
        : Number(
            (
              list.reduce((s, l) => s + (l.complexityScore ?? evaluateChallengeComplexity(l).score), 0) /
              list.length
            ).toFixed(2)
          );
    const avgInd = (list: CodingLabLevelDefinition[]) =>
      list.length === 0
        ? 0
        : list.reduce(
            (s, l) =>
              s +
              (l.complexity?.dimensions.independence ??
                resolveLevelIndependenceRank(l) * 30),
            0
          ) / list.length;

    const coreAvgComplexity = avgScore(core);
    const expeditionAvgComplexity = avgScore(exp);
    const masteryAvgComplexity = avgScore(mast);
    const hasAllThreeTiers = core.length > 0 && exp.length > 0 && mast.length > 0;
    const independenceAdvancesAcrossTiers = hasAllThreeTiers
      ? avgInd(exp) > avgInd(core) && avgInd(mast) > avgInd(exp)
      : true;

    const distinctChapterObjectives = new Set(
      wChapters.map((c) => c.learningObjective.trim().toLowerCase())
    ).size;

    const complexityAdvances = hasAllThreeTiers
      ? expeditionAvgComplexity > coreAvgComplexity && masteryAvgComplexity > expeditionAvgComplexity
      : true;

    const passedTierDistinction =
      (!hasAllThreeTiers || (complexityAdvances && independenceAdvancesAcrossTiers)) &&
      distinctChapterObjectives === wChapters.length;

    if (hasAllThreeTiers && !complexityAdvances) {
      shallowDifficultyBumps += 1;
      unnecessaryRepetition.push({
        kind: 'shallow_difficulty_bump',
        classification: 'unnecessary_repetition',
        worldNumber,
        chapterIds: wChapters.map((c) => c.id),
        levelIds: [],
        diagnostic: `World ${worldNumber} tier complexity does not advance cleanly across Core (${coreAvgComplexity}) -> Expedition (${expeditionAvgComplexity}) -> Mastery (${masteryAvgComplexity}).`,
      });
    }
    if (hasAllThreeTiers && !independenceAdvancesAcrossTiers) {
      excessiveTierOverlap += 1;
      unnecessaryRepetition.push({
        kind: 'tier_overlap',
        classification: 'unnecessary_repetition',
        worldNumber,
        chapterIds: wChapters.map((c) => c.id),
        levelIds: [],
        diagnostic: `World ${worldNumber} student independence does not advance cleanly from Core Foundation to Expedition to Mastery.`,
      });
    }

    // Verify 5-Act educational uniqueness when full world is present
    if (wLevels.length >= 240) {
      const acts = getActsForWorld(worldNumber);
      const distinctActObjectives = new Set(
        acts.map((a) => a.learningObjective.trim().toLowerCase())
      ).size;
      if (acts.length !== 5 || distinctActObjectives < 5) {
        progressionWarnings.push(
          `World ${worldNumber} Acts do not all have distinct educational learning objectives (${distinctActObjectives}/${acts.length}).`
        );
      }
    }

    tierProgressionByWorld.push({
      worldNumber,
      coreAvgComplexity,
      expeditionAvgComplexity,
      masteryAvgComplexity,
      distinctChapterObjectives,
      totalChapters: wChapters.length,
      independenceAdvancesAcrossTiers,
      passedTierDistinction,
    });
  }

  // 4. Cross-tier level comparison within every world (Core slot k vs Expedition 100+k vs Mastery 200+k)
  const seenPairKeys = new Set<string>();
  const makePairKey = (idA: string, idB: string) => (idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`);

  const inspectCrossLevelPair = (
    a: CodingLabLevelDefinition,
    b: CodingLabLevelDefinition,
    scope: 'cross_chapter' | 'cross_tier' | 'cross_world'
  ) => {
    const key = makePairKey(a.id, b.id);
    if (seenPairKeys.has(key)) return;
    seenPairKeys.add(key);
    pairsScanned += 1;

    const sim = computeChallengeSimilarity(a, b);
    const threshold = scope === 'cross_tier' ? crossTierThreshold : similarityThreshold;

    if (sim.score >= threshold) {
      if (scope === 'cross_tier') {
        excessiveTierOverlap += 1;
      } else {
        nearIdenticalCrossChapter += 1;
      }
      crossScopeSimilarFlags.push({
        levelAId: a.id,
        levelBId: b.id,
        similarityScore: sim.score,
        reasons: sim.reasons,
        adjacent: false,
        classification: 'unnecessary_repetition',
        dimensions: sim.dimensions,
        scope,
      });
      unnecessaryRepetition.push({
        kind: scope === 'cross_tier' ? 'tier_overlap' : 'near_identical_challenge',
        classification: 'unnecessary_repetition',
        worldNumber: a.worldNumber,
        chapterIds: [a.chapterId || `w${a.worldNumber}-ch${a.chapterNumber || 1}`, b.chapterId || `w${b.worldNumber}-ch${b.chapterNumber || 1}`],
        levelIds: [a.id, b.id],
        score: sim.score,
        diagnostic: `${scope} overlap (${Math.round(sim.score * 100)}%) between ${a.id} and ${b.id}: ${sim.reasons.join('; ') || 'high structural & pedagogical overlap'}.`,
      });
    } else if (
      sim.dimensions.structure >= 0.85 &&
      sim.dimensions.mechanics >= 0.85 &&
      sim.dimensions.expectedSolution >= 0.88 &&
      sim.dimensions.learningObjective >= 0.80
    ) {
      cosmeticMechanicRepeats += 1;
      unnecessaryRepetition.push({
        kind: 'cosmetic_mechanic_repeat',
        classification: 'unnecessary_repetition',
        worldNumber: a.worldNumber,
        chapterIds: [a.chapterId || `w${a.worldNumber}-ch${a.chapterNumber || 1}`, b.chapterId || `w${b.worldNumber}-ch${b.chapterNumber || 1}`],
        levelIds: [a.id, b.id],
        score: sim.score,
        diagnostic: `Cosmetic mechanic repeat between ${a.id} and ${b.id} (structure=${Math.round(sim.dimensions.structure * 100)}%, solution=${Math.round(sim.dimensions.expectedSolution * 100)}%, objective=${Math.round(sim.dimensions.learningObjective * 100)}%).`,
      });
    } else if (sim.classification === 'useful_transfer') {
      usefulTransferCount += 1;
      if (usefulTransfer.length < 40) {
        usefulTransfer.push({
          kind: 'useful_transfer',
          classification: 'useful_transfer',
          worldNumber: a.worldNumber,
          chapterIds: [a.chapterId || `w${a.worldNumber}-ch${a.chapterNumber || 1}`, b.chapterId || `w${b.worldNumber}-ch${b.chapterNumber || 1}`],
          levelIds: [a.id, b.id],
          score: sim.score,
          diagnostic: `Useful transfer between ${a.id} and ${b.id}: advances application/independence while reinforcing shared foundations.`,
        });
      }
    } else if (sim.classification === 'useful_reinforcement') {
      usefulReinforcementCount += 1;
      if (usefulReinforcement.length < 40) {
        usefulReinforcement.push({
          kind: 'useful_reinforcement',
          classification: 'useful_reinforcement',
          worldNumber: a.worldNumber,
          chapterIds: [a.chapterId || `w${a.worldNumber}-ch${a.chapterNumber || 1}`, b.chapterId || `w${b.worldNumber}-ch${b.chapterNumber || 1}`],
          levelIds: [a.id, b.id],
          score: sim.score,
          diagnostic: `Useful reinforcement between ${a.id} and ${b.id}: practises related concepts on structurally distinct layouts.`,
        });
      }
    }
  };

  for (const [, wLevels] of levelsByWorld.entries()) {
    const bySlot = new Map<number, CodingLabLevelDefinition>();
    for (const lvl of wLevels) {
      bySlot.set(lvl.levelNumber, lvl);
    }
    for (let slot = 1; slot <= 100; slot += 1) {
      const c = bySlot.get(slot);
      const e = bySlot.get(slot + 100);
      const m = bySlot.get(slot + 200);
      if (c && e) inspectCrossLevelPair(c, e, 'cross_tier');
      if (e && m) inspectCrossLevelPair(e, m, 'cross_tier');
      if (c && m) inspectCrossLevelPair(c, m, 'cross_tier');
    }
  }

  // 5. Cross-chapter & cross-world indexed structural bucket scan across all published levels
  const structuralBuckets = new Map<string, CodingLabLevelDefinition[]>();
  for (const lvl of publishedLevels) {
    const bucketKey = [
      lvl.engineType || 'navigation',
      `${lvl.gridWidth}x${lvl.gridHeight}`,
      lvl.start.dir,
      (lvl.objects || []).length,
      lvl.archetype || 'custom',
    ].join('|');
    const arr = structuralBuckets.get(bucketKey) || [];
    arr.push(lvl);
    structuralBuckets.set(bucketKey, arr);
  }

  for (const [, bucket] of structuralBuckets.entries()) {
    if (bucket.length < 2) continue;
    // Compare cross-chapter and cross-world pairs inside each structural signature bucket
    const maxWindow = Math.min(bucket.length, 36);
    for (let i = 0; i < maxWindow; i += 1) {
      const a = bucket[i];
      for (let j = i + 1; j < maxWindow; j += 1) {
        const b = bucket[j];
        if (a.worldNumber === b.worldNumber && a.chapterId === b.chapterId) continue;
        const scope =
          a.worldNumber !== b.worldNumber
            ? 'cross_world'
            : (a.curriculumTier || resolveCurriculumTierForSlot(a.levelNumber)) !==
                (b.curriculumTier || resolveCurriculumTierForSlot(b.levelNumber))
              ? 'cross_tier'
              : 'cross_chapter';
        inspectCrossLevelPair(a, b, scope);
      }
    }
  }

  const passedGlobalRepetitionAudit =
    unnecessaryRepetition.length === 0 &&
    tierProgressionByWorld.every((t) => t.passedTierDistinction);

  return {
    audit: {
      thresholds: {
        adjacentSimilarity: adjacentThreshold,
        intraChapterSimilarity: similarityThreshold,
        crossChapterSimilarity: similarityThreshold,
        crossTierSimilarity: crossTierThreshold,
        learningObjectiveOverlap: objectiveOverlapThreshold,
      },
      totals: {
        pairsScanned,
        exactDuplicates: duplicateFingerprints.length,
        nearIdenticalCrossChapter,
        repeatedChapterObjectives,
        falseNewConceptClaims,
        cosmeticMechanicRepeats,
        shallowDifficultyBumps,
        excessiveTierOverlap,
        usefulReinforcementCount,
        usefulTransferCount,
        unnecessaryRepetitionCount: unnecessaryRepetition.length,
      },
      tierProgressionByWorld,
      usefulReinforcement,
      usefulTransfer,
      unnecessaryRepetition,
      passedGlobalRepetitionAudit,
    },
    crossScopeSimilarFlags,
    progressionWarnings,
  };
}

/**
 * Runs full curriculum-level quality validation across a set of published levels:
 * - Zero duplicate canonical gameplay fingerprints
 * - Adjacent, intra-chapter, cross-chapter, cross-tier, and cross-world repetition auditing
 * - Solvability & reference AST verification
 * - Progression checks (world difficulty ramp, tier distinction, valid prerequisites, chapter & Act coherence)
 */
export function generateCurriculumQualityReport(params: {
  curriculumVersion: string;
  publishedLevels: CodingLabLevelDefinition[];
  capacity: CurriculumCapacitySummary;
  chapters?: CurriculumChapterDefinition[];
  similarityThreshold?: number;
  runFullSolvability?: boolean;
}): CurriculumQualityReport {
  const {
    curriculumVersion,
    publishedLevels,
    capacity,
    chapters,
    similarityThreshold = DEFAULT_SIMILARITY_THRESHOLD,
    runFullSolvability = true,
  } = params;

  const fpMap = new Map<string, string[]>();
  const invalidChallenges: Array<{ id: string; errors: string[] }> = [];
  const unsolvableChallenges: string[] = [];
  const progressionWarnings: string[] = [];
  const flaggedSimilarPairs: SimilarityFlag[] = [];
  const idSet = new Set(publishedLevels.map((l) => l.id));

  const tierDistribution: Record<DifficultyTier, number> = {
    beginner: 0,
    explorer: 0,
    builder: 0,
    challenger: 0,
    advanced: 0,
    expert: 0,
    master: 0,
    legendary: 0,
  };

  for (const lvl of publishedLevels) {
    const fp = lvl.canonicalFingerprint || computeCanonicalGameplayFingerprint(lvl);
    const list = fpMap.get(fp) || [];
    list.push(lvl.id);
    fpMap.set(fp, list);

    tierDistribution[lvl.difficulty] = (tierDistribution[lvl.difficulty] || 0) + 1;

    if (!lvl.learningObjective || lvl.learningObjective.trim().length < 12) {
      invalidChallenges.push({ id: lvl.id, errors: ['Missing or overly short learningObjective.'] });
    }

    for (const prereq of lvl.prerequisites || []) {
      if (!idSet.has(prereq)) {
        progressionWarnings.push(`Level ${lvl.id} references unknown prerequisite "${prereq}".`);
      }
    }

    if (runFullSolvability) {
      const check = validateChallengeDefinition(lvl);
      if (!check.valid) {
        invalidChallenges.push({ id: lvl.id, errors: check.errors });
      }
      if (!check.solvable) {
        unsolvableChallenges.push(lvl.id);
      }
      // Verify debugging starter workspaces actually fail before repair
      if (lvl.starterWorkspace && lvl.gameType === 'debugging_arena') {
        const brokenRun = executeCodingLabProgram(lvl, lvl.starterWorkspace);
        if (brokenRun.passed) {
          invalidChallenges.push({
            id: lvl.id,
            errors: ['Debugging starterWorkspace already passes without any repair!'],
          });
        }
      }
      // Verify progressive text-mode levels have valid, passing reference code
      if (
        lvl.programmingMode === 'guided_text' ||
        lvl.programmingMode === 'text_transfer' ||
        lvl.programmingMode === 'text_challenge'
      ) {
        if (!lvl.textChallengeConfig || !lvl.textChallengeConfig.referenceCode) {
          invalidChallenges.push({
            id: lvl.id,
            errors: ['Text-mode challenge is missing textChallengeConfig.referenceCode.'],
          });
        } else {
          const parsed = parsePythonLikeCodeToAst(
            lvl.textChallengeConfig.referenceCode,
            lvl.allowedBlocks
          );
          if (!parsed.ok) {
            invalidChallenges.push({
              id: lvl.id,
              errors: [`Text reference code failed parsing: ${parsed.errors[0]?.message || 'syntax error'}`],
            });
          } else {
            const textRun = executeCodingLabProgram(lvl, parsed.ast);
            if (!textRun.passed) {
              invalidChallenges.push({
                id: lvl.id,
                errors: [`Text reference code failed execution: ${textRun.failureCode}`],
              });
            }
          }
        }
      }
    }
  }

  const duplicateFingerprints = Array.from(fpMap.entries())
    .filter(([, ids]) => ids.length > 1)
    .map(([fingerprint, levelIds]) => ({ fingerprint, levelIds }));

  // Check adjacent levels AND intra-chapter pairs for semantic similarity
  const byChapter = new Map<string, CodingLabLevelDefinition[]>();
  for (const lvl of publishedLevels) {
    const key = lvl.chapterId || `w${lvl.worldNumber}-ch${lvl.chapterNumber || 1}`;
    const arr = byChapter.get(key) || [];
    arr.push(lvl);
    byChapter.set(key, arr);
  }

  for (const [, chLevels] of byChapter.entries()) {
    const sorted = [...chLevels].sort((a, b) => a.levelNumber - b.levelNumber);
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i];
        const b = sorted[j];
        const adjacent = j === i + 1;
        const sim = computeChallengeSimilarity(a, b);
        const effectiveThreshold = adjacent ? Math.min(similarityThreshold, 0.82) : similarityThreshold;
        if (sim.score >= effectiveThreshold) {
          flaggedSimilarPairs.push({
            levelAId: a.id,
            levelBId: b.id,
            similarityScore: sim.score,
            reasons: sim.reasons,
            adjacent,
            classification: sim.classification,
            dimensions: sim.dimensions,
            scope: 'intra_chapter',
          });
        }
      }
    }
  }

  // Run Global Repetition Audit (cross-chapter, cross-tier, cross-world, chapters & Acts)
  const {
    audit: globalRepetitionAudit,
    crossScopeSimilarFlags,
    progressionWarnings: auditWarnings,
  } = runGlobalCurriculumRepetitionAudit({
    publishedLevels,
    chapters,
    duplicateFingerprints,
    similarityThreshold,
  });

  flaggedSimilarPairs.push(...crossScopeSimilarFlags);
  progressionWarnings.push(...auditWarnings);

  // Verify overall difficulty progression across worlds (World 1 average < World 5 < World 10)
  const worldAvg = new Map<number, number>();
  for (let w = 1; w <= 10; w += 1) {
    const wLevels = publishedLevels.filter((l) => l.worldNumber === w);
    if (wLevels.length === 0) continue;
    const avg =
      wLevels.reduce((s, l) => s + (l.complexityScore ?? evaluateChallengeComplexity(l).score), 0) /
      wLevels.length;
    worldAvg.set(w, Number(avg.toFixed(1)));
  }

  if (worldAvg.has(1) && worldAvg.has(5) && (worldAvg.get(1) ?? 0) >= (worldAvg.get(5) ?? 100)) {
    progressionWarnings.push('World 5 average complexity is not higher than World 1.');
  }
  if (worldAvg.has(5) && worldAvg.has(10) && (worldAvg.get(5) ?? 0) >= (worldAvg.get(10) ?? 100)) {
    progressionWarnings.push('World 10 average complexity is not higher than World 5.');
  }

  const passedAllQualityGates =
    duplicateFingerprints.length === 0 &&
    invalidChallenges.length === 0 &&
    unsolvableChallenges.length === 0 &&
    flaggedSimilarPairs.length === 0 &&
    globalRepetitionAudit.passedGlobalRepetitionAudit;

  return {
    curriculumVersion,
    generatedAt: new Date().toISOString(),
    capacity,
    duplicateFingerprints,
    similarityThreshold,
    flaggedSimilarPairs,
    invalidChallenges,
    unsolvableChallenges,
    progressionWarnings,
    tierDistribution,
    globalRepetitionAudit,
    passedAllQualityGates,
  };
}

export interface BulkImportValidationReport {
  validCount: number;
  invalidCount: number;
  flaggedCount: number;
  duplicateIds: string[];
  duplicateFingerprints: string[];
  accepted: Array<{ id: string; complexityScore: number; difficulty: DifficultyTier; canonicalFingerprint: string }>;
  rejected: Array<{ id: string; errors: string[] }>;
  flagged: Array<{ id: string; warnings: string[]; similarToId?: string; similarityScore?: number }>;
  reports: Array<{
    id: string;
    valid: boolean;
    solvable: boolean;
    flagged: boolean;
    complexityScore: number;
    canonicalFingerprint: string;
    errors: string[];
    warnings: string[];
  }>;
}

/**
 * Comprehensive bulk curriculum import validator enforcing:
 * - Schema & block validity
 * - Unique IDs
 * - Valid world/chapter & learning-objective quality
 * - BFS solvability & reference AST check
 * - Duplicate gameplay content detection (within batch AND against existing curriculum)
 * - Semantic similarity warnings
 */
export function validateBulkLevelsImportStrict(
  levels: CodingLabLevelDefinition[],
  existingCurriculum: CodingLabLevelDefinition[] = [],
  similarityThreshold = DEFAULT_SIMILARITY_THRESHOLD
): BulkImportValidationReport {
  const seenIds = new Set<string>(existingCurriculum.map((l) => l.id));
  const seenBatchIds = new Set<string>();
  const existingFpToId = new Map<string, string>();
  for (const lvl of existingCurriculum) {
    existingFpToId.set(lvl.canonicalFingerprint || computeCanonicalGameplayFingerprint(lvl), lvl.id);
  }
  const batchFpToId = new Map<string, string>();

  const duplicateIds: string[] = [];
  const duplicateFingerprints: string[] = [];
  const accepted: BulkImportValidationReport['accepted'] = [];
  const rejected: BulkImportValidationReport['rejected'] = [];
  const flagged: BulkImportValidationReport['flagged'] = [];
  const reports: BulkImportValidationReport['reports'] = [];

  for (const lvl of levels) {
    const id = String(lvl?.id || '').trim() || 'unnamed';
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!lvl?.id || !/^[a-zA-Z0-9_-]{3,120}$/.test(id)) {
      errors.push('Level ID must be 3–120 alphanumeric/dash/underscore characters.');
    }
    if (seenBatchIds.has(id)) {
      duplicateIds.push(id);
      errors.push(`Duplicate ID "${id}" inside import batch.`);
    }
    seenBatchIds.add(id);

    if (!Number.isInteger(lvl?.worldNumber) || lvl.worldNumber < 1 || lvl.worldNumber > 10) {
      errors.push('worldNumber must be an integer between 1 and 10.');
    }
    if (!lvl?.learningObjective || String(lvl.learningObjective).trim().length < 10) {
      errors.push('learningObjective must clearly describe the educational goal (min 10 characters).');
    }
    if (!lvl?.objective || String(lvl.objective).trim().length < 10) {
      errors.push('objective must clearly describe the student task (min 10 characters).');
    }
    if (Array.isArray(lvl?.allowedBlocks)) {
      for (const blk of lvl.allowedBlocks) {
        if (!SUPPORTED_BLOCK_TYPES.has(blk)) {
          errors.push(`Unsupported Blockly block "${String(blk)}".`);
        }
      }
    }

    const solvability = validateChallengeDefinition(lvl);
    errors.push(...solvability.errors);
    warnings.push(...solvability.warnings);

    const fp = computeCanonicalGameplayFingerprint(lvl);
    if (batchFpToId.has(fp)) {
      duplicateFingerprints.push(fp);
      errors.push(`Duplicate gameplay content matching batch item "${batchFpToId.get(fp)}".`);
    } else if (existingFpToId.has(fp) && existingFpToId.get(fp) !== id) {
      duplicateFingerprints.push(fp);
      errors.push(`Duplicate gameplay content matching existing published level "${existingFpToId.get(fp)}".`);
    }

    const complexity = solvability.valid
      ? evaluateChallengeComplexity(lvl, solvability.metrics)
      : { score: 0, tier: 'beginner' as DifficultyTier };

    // Semantic similarity scan against same-world existing levels
    let similarToId: string | undefined;
    let similarityScore: number | undefined;
    if (solvability.valid && errors.length === 0) {
      const sameWorldPool = existingCurriculum.filter((e) => e.worldNumber === lvl.worldNumber && e.id !== id);
      for (const other of sameWorldPool) {
        const sim = computeChallengeSimilarity(lvl, other);
        if (sim.score >= similarityThreshold && (!similarityScore || sim.score > similarityScore)) {
          similarToId = other.id;
          similarityScore = sim.score;
        }
      }
      if (similarToId && similarityScore) {
        warnings.push(
          `High similarity (${Math.round(similarityScore * 100)}%) to existing level "${similarToId}" — review before publishing.`
        );
      }
    }

    const valid = errors.length === 0 && solvability.valid && solvability.solvable;
    const isFlagged = valid && warnings.length > 0;

    if (valid) {
      batchFpToId.set(fp, id);
      if (seenIds.has(id)) {
        warnings.push(`Updates existing level ID "${id}" (version will increment).`);
      }
      accepted.push({
        id,
        complexityScore: complexity.score,
        difficulty: complexity.tier,
        canonicalFingerprint: fp,
      });
      if (isFlagged) {
        flagged.push({ id, warnings, similarToId, similarityScore });
      }
    } else {
      rejected.push({ id, errors });
    }

    reports.push({
      id,
      valid,
      solvable: solvability.solvable,
      flagged: isFlagged,
      complexityScore: complexity.score,
      canonicalFingerprint: fp,
      errors,
      warnings,
    });
  }

  return {
    validCount: accepted.length,
    invalidCount: rejected.length,
    flaggedCount: flagged.length,
    duplicateIds,
    duplicateFingerprints,
    accepted,
    rejected,
    flagged,
    reports,
  };
}
