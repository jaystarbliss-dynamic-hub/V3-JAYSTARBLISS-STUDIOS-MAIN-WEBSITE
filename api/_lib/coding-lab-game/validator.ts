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

import { parsePythonLikeCodeToAst } from './codeTranspiler.ts';
import { evaluateChallengeComplexity } from './complexity.ts';
import { executeCodingLabProgram, SUPPORTED_BLOCK_TYPES, validateChallengeDefinition } from './interpreter.ts';
import type {
  CodingLabLevelDefinition,
  CurriculumCapacitySummary,
  CurriculumQualityReport,
  DifficultyTier,
  SimilarityFlag,
} from './types.ts';

export const DEFAULT_SIMILARITY_THRESHOLD = 0.84;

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

/**
 * Computes semantic & structural similarity between two challenges (0.0 to 1.0).
 * Flags pairs that share near-identical maps, mechanics, required blocks,
 * archetypes, and learning objectives even if a few tiles or IDs differ.
 */
export function computeChallengeSimilarity(
  a: CodingLabLevelDefinition,
  b: CodingLabLevelDefinition
): { score: number; reasons: string[] } {
  const fpA = a.canonicalFingerprint || computeCanonicalGameplayFingerprint(a);
  const fpB = b.canonicalFingerprint || computeCanonicalGameplayFingerprint(b);
  if (fpA === fpB) {
    return { score: 1, reasons: ['Identical canonical gameplay fingerprint'] };
  }

  const reasons: string[] = [];
  const gridSim = computeTileGridOverlap(a, b);
  const reqSim = jaccardSet(
    new Set(a.requiredBlocksExecuted || []),
    new Set(b.requiredBlocksExecuted || [])
  );
  const allowedSim = jaccardSet(new Set(a.allowedBlocks || []), new Set(b.allowedBlocks || []));
  const mechSim = jaccardSet(extractMechanicSignature(a), extractMechanicSignature(b));
  const loSim = jaccardSet(tokenizeText(a.learningObjective), tokenizeText(b.learningObjective));
  const objSim = jaccardSet(tokenizeText(a.objective), tokenizeText(b.objective));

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

  // Weighted composite favoring actual map & puzzle structure
  const score =
    gridSim * 0.34 +
    sameStartGoal * 0.12 +
    sameDimensions * 0.06 +
    sameObjCount * 0.04 +
    mechSim * 0.12 +
    reqSim * 0.10 +
    allowedSim * 0.07 +
    sameArchetype * 0.07 +
    loSim * 0.04 +
    objSim * 0.04;

  if (gridSim >= 0.88) reasons.push(`Near-identical tile layout (${Math.round(gridSim * 100)}% overlap)`);
  if (sameStartGoal === 1 && sameDimensions === 1) reasons.push('Same dimensions, start, and goal coordinates');
  if (sameArchetype === 1) reasons.push(`Same challenge archetype (${a.archetype})`);
  if (reqSim === 1 && (a.requiredBlocksExecuted?.length || 0) > 0) reasons.push('Identical required block set');
  if (loSim >= 0.85) reasons.push('Repeated learning objective phrasing');

  return { score: Number(score.toFixed(3)), reasons };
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
 * Runs full curriculum-level quality validation across a set of published levels:
 * - Zero duplicate canonical gameplay fingerprints
 * - Adjacent & intra-chapter semantic similarity scanning
 * - Solvability & reference AST verification
 * - Progression checks (world difficulty ramp, valid prerequisites, chapter coherence)
 */
export function generateCurriculumQualityReport(params: {
  curriculumVersion: string;
  publishedLevels: CodingLabLevelDefinition[];
  capacity: CurriculumCapacitySummary;
  similarityThreshold?: number;
  runFullSolvability?: boolean;
}): CurriculumQualityReport {
  const {
    curriculumVersion,
    publishedLevels,
    capacity,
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
          });
        }
      }
    }
  }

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

  if ((worldAvg.get(1) ?? 0) >= (worldAvg.get(5) ?? 100)) {
    progressionWarnings.push('World 5 average complexity is not higher than World 1.');
  }
  if ((worldAvg.get(5) ?? 0) >= (worldAvg.get(10) ?? 100)) {
    progressionWarnings.push('World 10 average complexity is not higher than World 5.');
  }

  const passedAllQualityGates =
    duplicateFingerprints.length === 0 &&
    invalidChallenges.length === 0 &&
    unsolvableChallenges.length === 0 &&
    flaggedSimilarPairs.length === 0;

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
