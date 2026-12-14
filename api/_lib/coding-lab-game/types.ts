/**
 * Shared types for Jaystarbliss Studios Coding Lab (game-v2).
 * Used identically across the React frontend, Three.js 3D renderer, Blockly workspace,
 * Netlify Functions server verifier, and automated test suites.
 */

export type CodingLabEngineVersion = 'game-v2' | 'scratch-v1';

export type CodingLabGameTypeId =
  | 'maze_adventures'
  | 'space_explorer'
  | 'robot_factory'
  | 'debugging_arena'
  | 'pattern_planet'
  | 'creator_universe';

export type HeroStyleId = 'explorer_bot' | 'autonomous_rover' | 'hover_drone';

export type WorldThemeId =
  | 'command_garden'
  | 'navigation_canyon'
  | 'loop_citadel'
  | 'pattern_archipelago'
  | 'logic_island'
  | 'sensor_safari'
  | 'variable_city'
  | 'function_factory'
  | 'debugging_district'
  | 'creator_universe';

export type CardinalDirection = 'N' | 'E' | 'S' | 'W';

export type MazeTileType =
  | 'void'
  | 'path'
  | 'wall'
  | 'water'
  | 'hazard'
  | 'goal'
  | 'bridge';

export type LevelObjectType =
  | 'gem'
  | 'key'
  | 'door'
  | 'switch'
  | 'crate'
  | 'battery';

export interface MazeLevelObject {
  id: string;
  type: LevelObjectType;
  x: number;
  y: number;
  color?: 'gold' | 'crimson' | 'cyan' | 'emerald';
  /** For switches: IDs or coordinates of bridge tiles toggled, or target door/bridge ID. */
  targetId?: string;
  /** Whether collecting/activating this object is required for level completion. */
  required?: boolean;
}

export type CodingLabBlockType =
  | 'move_forward'
  | 'turn_left'
  | 'turn_right'
  | 'move_steps'
  | 'jump'
  | 'repeat_times'
  | 'repeat_until_goal'
  | 'if_path_ahead'
  | 'if_path_left'
  | 'if_path_right'
  | 'if_path_blocked'
  | 'if_object_here'
  | 'if_else_path_ahead'
  | 'if_else_path_blocked'
  | 'collect_item'
  | 'open_door'
  | 'activate_switch'
  | 'wait'
  | 'set_counter'
  | 'change_counter'
  | 'repeat_counter'
  | 'define_function'
  | 'call_function';

export type DifficultyTier =
  | 'beginner'
  | 'explorer'
  | 'builder'
  | 'challenger'
  | 'advanced'
  | 'expert'
  | 'master'
  | 'legendary';

export type AgeBandId = 'early_6_8' | 'primary_9_11' | 'junior_12_14' | 'senior_15_18';

export type StageType =
  | 'introduction'
  | 'guided_practice'
  | 'independent'
  | 'reinforcement'
  | 'applied'
  | 'combined'
  | 'optimisation'
  | 'advanced'
  | 'mastery'
  | 'special_mission';

export type CurriculumPublicationStatus =
  | 'draft'
  | 'generated'
  | 'validation_pending'
  | 'validation_failed'
  | 'validated'
  | 'approved'
  | 'published'
  | 'archived';

export type AuthoringMethod =
  | 'handcrafted'
  | 'procedural_archetype'
  | 'hybrid'
  | 'custom_tutor'
  | 'admin_import';

export type ChallengeArchetypeId =
  | 'straight_corridor'
  | 'l_bend_corner'
  | 's_curve_detour'
  | 'multi_turn_maze'
  | 'ordered_gem_harvest'
  | 'decoy_branch_route'
  | 'compact_step_optimizer'
  | 'cardinal_orientation_turn'
  | 'hazard_jump_gauntlet'
  | 'key_door_detour'
  | 'twin_color_vault'
  | 'ravine_leap_collector'
  | 'multi_gate_expedition'
  | 'counted_corridor_loop'
  | 'repeated_staircase_loop'
  | 'hurdle_jump_loop'
  | 'until_goal_runner'
  | 'perimeter_loop_patrol'
  | 'loop_block_optimizer'
  | 'nested_square_circuit'
  | 'nested_stair_cluster'
  | 'zigzag_relay_pattern'
  | 'terraced_jump_pattern'
  | 'multi_bay_collector'
  | 'asymmetric_pattern_hybrid'
  | 'switch_bridge_crossing'
  | 'conditional_corner_turn'
  | 'multi_switch_lagoon'
  | 'left_right_junction_sense'
  | 'blocked_detour_sensor'
  | 'logic_gate_circuit'
  | 'ifelse_wall_follower'
  | 'object_sensor_harvester'
  | 'branching_corridor_navigator'
  | 'dual_sensor_safari'
  | 'autonomous_u_bend_patrol'
  | 'adaptive_obstacle_loop'
  | 'counter_bridge_sprint'
  | 'growing_spiral_counter'
  | 'shrinking_corridor_counter'
  | 'counter_step_accumulator'
  | 'variable_collector_relay'
  | 'dynamic_counter_labyrinth'
  | 'reusable_segment_function'
  | 'stair_subroutine_loop'
  | 'delivery_bay_procedure'
  | 'hazard_clear_subroutine'
  | 'sensor_function_module'
  | 'modular_factory_pipeline'
  | 'debug_wrong_turn'
  | 'debug_off_by_one_loop'
  | 'debug_precondition_order'
  | 'debug_swapped_conditional'
  | 'debug_counter_drift'
  | 'debug_multi_fault_trace'
  | 'capstone_switch_key_vault'
  | 'capstone_loop_jump_relay'
  | 'capstone_autonomous_harvester'
  | 'capstone_counter_function_grid'
  | 'capstone_debug_mastery'
  | 'capstone_grand_algorithm'
  | 'handcrafted_custom';

export interface ChallengeComplexityDimensions {
  spatial: number;
  logical: number;
  algorithmic: number;
  objective: number;
  constraints: number;
  debugging: number;
  independence: number;
}

export interface ChallengeComplexityProfile {
  score: number;
  tier: DifficultyTier;
  dimensions: ChallengeComplexityDimensions;
  optimalSteps: number;
  turnsOnOptimalPath: number;
  junctionCount: number;
  deadEndCount: number;
  walkableTileCount: number;
  conceptCount: number;
  mechanicCount: number;
  reasoningSummary: string;
}

export interface CurriculumChapterDefinition {
  id: string;
  worldNumber: number;
  chapterNumber: number;
  title: string;
  summary: string;
  learningObjective: string;
  conceptsIntroduced: string[];
  conceptsReinforced: string[];
  archetypes: ChallengeArchetypeId[];
  slotStart: number;
  slotEnd: number;
  targetDifficultyRange: [number, number];
  publishedInRelease: boolean;
}

export interface CodingLabWorldDefinition {
  id: string;
  worldNumber: number;
  name: string;
  subtitle: string;
  gameType: CodingLabGameTypeId;
  theme: WorldThemeId;
  defaultHero: HeroStyleId;
  concepts: string[];
  description: string;
  levelSlotStart: number;
  levelSlotEnd: number;
  totalLevelSlots: number;
  /** Number of mastery levels in the previous world required to unlock this world (0 for World 1). */
  requiredMasteredFromPrevWorld: number;
  accentHex: string;
  skyTopHex: string;
  skyBottomHex: string;
  published: boolean;
}

export interface CodingLabGameRegistryEntry {
  id: CodingLabGameTypeId;
  title: string;
  tagline: string;
  conceptsSummary: string;
  primaryWorldNumbers: number[];
  featuredHero: HeroStyleId;
  accentHex: string;
  status: 'live' | 'preview_levels';
}

export interface CodingLabLevelDefinition {
  schemaVersion: 'game-v2';
  id: string;
  /** Explicit curriculum release version (e.g. 'v2.0-progressive' or 'game-v2-legacy-v1'). */
  curriculumVersion?: string;
  worldId: string;
  worldNumber: number;
  chapterId?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  levelNumber: number;
  /** Global slot index 1..3000 across the 10-world curriculum architecture. */
  globalLevelNumber: number;
  stageGroup: string;
  stageType: StageType;
  masteryGroup: string;
  archetype?: ChallengeArchetypeId;
  gameType: CodingLabGameTypeId;
  title: string;
  objective: string;
  difficulty: DifficultyTier;
  /** Calibrated 0–100 multi-dimensional complexity score. */
  complexityScore?: number;
  complexity?: ChallengeComplexityProfile;
  ageBands: AgeBandId[];
  gradeBands: string[];
  learningObjective: string;
  concepts: string[];
  conceptsTaught?: string[];
  conceptsAssessed?: string[];
  theme: WorldThemeId;
  defaultHero: HeroStyleId;
  gridWidth: number;
  gridHeight: number;
  /** Row-major 2D tile grid [y][x] where y=0 is North (top) and x=0 is West (left). */
  tiles: MazeTileType[][];
  start: { x: number; y: number; dir: CardinalDirection };
  goal: { x: number; y: number };
  objects: MazeLevelObject[];
  allowedBlocks: CodingLabBlockType[];
  restrictedBlocks?: CodingLabBlockType[];
  requiredBlocksPresent?: CodingLabBlockType[];
  requiredBlocksExecuted?: CodingLabBlockType[];
  maxBlocks: number;
  maxSteps: number;
  /** Optional pre-loaded Blockly workspace JSON (e.g. for Debugging Arena levels). */
  starterWorkspace?: Record<string, unknown> | null;
  /** Optional deterministic reference program AST used by the automated QA validator. */
  referenceSolutionAst?: CompiledProgramAst | null;
  /** Number of intentional faults planted in starterWorkspace for debugging levels. */
  debuggingFaultCount?: number;
  hints: string[];
  xpReward: number;
  prerequisites: string[];
  masteryRequired: boolean;
  isOptional?: boolean;
  published: boolean;
  publicationStatus?: CurriculumPublicationStatus;
  authoringMethod?: AuthoringMethod;
  /** Deterministic content fingerprint excluding title, ID, XP, and chapter label. */
  canonicalFingerprint?: string;
  /** Legacy IDs whose gameplay content is strictly equivalent to this retained challenge. */
  legacyEquivalentIds?: string[];
  version: number;
  /** Author metadata for tutor-created custom challenges. */
  isCustom?: boolean;
  createdByUid?: string;
  createdByName?: string;
  schoolId?: string;
  templateId?: string;
}

export interface CommandNode {
  id: string;
  type: CodingLabBlockType;
  count?: number;
  delta?: number;
  value?: number;
  fnName?: string;
  body?: CommandNode[];
  elseBody?: CommandNode[];
}

export interface CompiledProgramAst {
  schemaVersion: 'game-v2';
  main: CommandNode[];
  functions: Record<string, CommandNode[]>;
  totalBlocks: number;
  blocksPresent: Record<string, number>;
  disallowedBlocks: string[];
  unknownBlocks: string[];
}

export interface ExecutionStep {
  stepIndex: number;
  blockId: string;
  blockType: CodingLabBlockType;
  action:
    | 'move'
    | 'turn'
    | 'jump'
    | 'collect'
    | 'open_door'
    | 'activate_switch'
    | 'wait'
    | 'condition'
    | 'counter'
    | 'call_function'
    | 'collision'
    | 'hazard'
    | 'goal_reached';
  x: number;
  y: number;
  dir: CardinalDirection;
  collectedId?: string;
  openedDoorId?: string;
  activatedSwitchId?: string;
  bridgesActive?: boolean;
  counterValue?: number;
  note?: string;
}

export interface RequirementCheckResult {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export type ExecutionFailureCode =
  | 'NONE'
  | 'EMPTY_PROGRAM'
  | 'DISALLOWED_BLOCK'
  | 'UNKNOWN_BLOCK'
  | 'MAX_BLOCKS_EXCEEDED'
  | 'STEP_LIMIT_EXCEEDED'
  | 'COLLISION_WALL'
  | 'COLLISION_LOCKED_DOOR'
  | 'FELL_IN_WATER'
  | 'HIT_HAZARD'
  | 'OUT_OF_BOUNDS'
  | 'GOAL_NOT_REACHED'
  | 'MISSING_REQUIRED_ITEMS'
  | 'MISSING_REQUIRED_BLOCK_PRESENT'
  | 'MISSING_REQUIRED_BLOCK_EXECUTED';

export interface ExecutionResult {
  passed: boolean;
  reachedGoal: boolean;
  failureCode: ExecutionFailureCode;
  feedbackMessage: string;
  stepsExecuted: number;
  totalBlocks: number;
  blocksPresent: Record<string, number>;
  blocksExecuted: Record<string, number>;
  collectedIds: string[];
  openedDoorIds: string[];
  activatedSwitchIds: string[];
  collisions: number;
  finalPosition: { x: number; y: number; dir: CardinalDirection };
  trace: ExecutionStep[];
  requirementChecks: RequirementCheckResult[];
  stars: 0 | 1 | 2 | 3;
}

export type GameRubricCriterionType =
  | 'REACH_GOAL'
  | 'COLLECT_ALL_REQUIRED'
  | 'COLLECT_MIN_ITEMS'
  | 'BLOCK_PRESENT'
  | 'BLOCK_EXECUTED'
  | 'MAX_BLOCKS'
  | 'MAX_STEPS'
  | 'NO_COLLISION'
  | 'LOOP_EXECUTED'
  | 'CONDITION_EXECUTED'
  | 'FUNCTION_EXECUTED'
  | 'SWITCH_ACTIVATED'
  | 'DOOR_OPENED';

export interface GameRubricCriterion {
  id: string;
  label: string;
  description?: string;
  type: GameRubricCriterionType;
  marks: number;
  blockType?: CodingLabBlockType;
  minCount?: number;
  maxAllowed?: number;
}

export interface GameCriterionGradeResult {
  criterionId: string;
  label: string;
  type: GameRubricCriterionType;
  passed: boolean;
  awardedMarks: number;
  maxMarks: number;
  feedback: string;
}

export interface GameAutoGradeResult {
  engineVersion: 'game-v2';
  automaticScore: number;
  maxAutomaticScore: number;
  percentage: number;
  criterionResults: GameCriterionGradeResult[];
  executionSummary: {
    passed: boolean;
    reachedGoal: boolean;
    failureCode: ExecutionFailureCode;
    stepsExecuted: number;
    totalBlocks: number;
    collectedCount: number;
    collisions: number;
    blocksPresent: Record<string, number>;
    blocksExecuted: Record<string, number>;
  };
  gradedAt: string;
}

export interface CodingLabGameAssessmentConfig {
  engineVersion: 'game-v2';
  programmingEnvironment: 'jaystarbliss-3d-blockly-v2';
  gradingMethod: 'automatic' | 'manual' | 'hybrid';
  gameType: CodingLabGameTypeId;
  challengeId: string;
  challengeTitle: string;
  challengeVersion: number;
  curriculumVersion?: string;
  /** Immutable snapshot frozen when the assessment is published/saved. */
  challengeSnapshot: CodingLabLevelDefinition;
  learningPathId?: string | null;
  rubricCriteria: GameRubricCriterion[];
  manualRubricMaxMarks?: number;
  passMark?: number;
  allowHints?: boolean;
  heroOverride?: HeroStyleId | null;
}

export interface CodingLabAssignmentTaskConfig {
  engineVersion: 'game-v2';
  workflowType: 'activity' | 'assignment' | 'learning_path';
  challengeId?: string;
  challengeTitle?: string;
  challengeVersion?: number;
  curriculumVersion?: string;
  challengeSnapshot?: CodingLabLevelDefinition | null;
  learningPathId?: string | null;
  learningPathTitle?: string | null;
  rubricCriteria?: GameRubricCriterion[];
  gradingMethod?: 'automatic' | 'manual' | 'hybrid';
}

export interface CodingLabGameEvidence {
  engineVersion: 'game-v2';
  runId: string;
  challengeId: string;
  challengeVersion: number;
  curriculumVersion?: string;
  passed: boolean;
  stars: number;
  stepsExecuted: number;
  totalBlocks: number;
  automaticScore: number | null;
  maxAutomaticScore: number;
  integrityHash: string;
  workspaceJson: Record<string, unknown>;
  compiledAst: CompiledProgramAst;
  criterionResults?: GameCriterionGradeResult[];
  submittedAt: string;
}

export interface CodingLabLearningPath {
  id: string;
  title: string;
  description: string;
  concepts: string[];
  challengeIds: string[];
  challengeSnapshots?: CodingLabLevelDefinition[];
  masteryThresholdPercent: number;
  createdByUid: string;
  createdByName: string;
  schoolId?: string;
  targetClass?: string;
  studentIds?: string[];
  published: boolean;
  version: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TopologyMetrics {
  shortestSteps: number;
  turnsOnOptimalPath: number;
  junctionCount: number;
  deadEndCount: number;
  walkableTileCount: number;
}

export interface SolvabilityReport {
  valid: boolean;
  solvable: boolean;
  shortestSteps: number | null;
  errors: string[];
  warnings: string[];
  metrics?: TopologyMetrics | null;
  referenceSolutionPassed?: boolean;
}

export interface SimilarityFlag {
  levelAId: string;
  levelBId: string;
  similarityScore: number;
  reasons: string[];
  adjacent: boolean;
}

export interface CurriculumCapacitySummary {
  curriculumVersion: string;
  totalCapacity: number;
  worldCount: number;
  levelsPerWorldCapacity: number;
  authoredHandcraftedCount: number;
  generatedCount: number;
  draftUnvalidatedCount: number;
  validatedCount: number;
  approvedCount: number;
  publishedPlayableCount: number;
  archivedCount: number;
  remainingCapacity: number;
  perWorld: Array<{
    worldNumber: number;
    worldName: string;
    capacity: number;
    handcraftedCount: number;
    generatedCount: number;
    validatedCount: number;
    publishedCount: number;
    remainingCapacity: number;
    chapterCount: number;
    avgComplexityScore: number;
    minComplexityScore: number;
    maxComplexityScore: number;
    distinctArchetypes: number;
  }>;
}

export interface CurriculumQualityReport {
  curriculumVersion: string;
  generatedAt: string;
  capacity: CurriculumCapacitySummary;
  duplicateFingerprints: Array<{ fingerprint: string; levelIds: string[] }>;
  similarityThreshold: number;
  flaggedSimilarPairs: SimilarityFlag[];
  invalidChallenges: Array<{ id: string; errors: string[] }>;
  unsolvableChallenges: string[];
  progressionWarnings: string[];
  tierDistribution: Record<DifficultyTier, number>;
  passedAllQualityGates: boolean;
}

export interface ConceptMasteryProgress {
  concept: string;
  introduced: boolean;
  demonstratedCount: number;
  distinctArchetypes: string[];
  distinctLayouts: number;
  mastered: boolean;
}

export interface RecommendedNextMission {
  levelId: string;
  worldNumber: number;
  chapterNumber: number;
  levelNumber: number;
  title: string;
  reason: string;
  category: 'assigned_path' | 'continue_chapter' | 'mastery_gate' | 'new_world' | 'enrichment';
}

export interface LegacyProgressMigrationReport {
  migratedAt: string;
  sourceCurriculumVersion: string;
  targetCurriculumVersion: string;
  totalLegacyCompletedCount: number;
  retainedHandcraftedIds: string[];
  archivedLegacyClonedIds: string[];
  preservedTotalXp: number;
  notes: string[];
}

export interface StudentCodingLabProgressSummary {
  studentUid: string;
  studentName?: string;
  schoolId?: string | null;
  curriculumVersion?: string;
  totalXp: number;
  completedCount: number;
  masteredCount?: number;
  completedLevelIds: string[];
  /** Preserved historical completions from legacy game-v2-legacy-v1 cloned slots (never deleted). */
  legacyCompletedLevelIds?: string[];
  legacyMigrationReport?: LegacyProgressMigrationReport | null;
  masteredConcepts: string[];
  conceptProgress?: ConceptMasteryProgress[];
  completedChapterIds?: string[];
  highestDifficultyReached?: DifficultyTier;
  highestComplexityScore?: number;
  unlockedWorlds: number[];
  currentWorldNumber: number;
  selectedHero: HeroStyleId;
  activeLearningPathIds: string[];
  totalAttempts?: number;
  totalRetries?: number;
  totalDurationSeconds?: number;
  avgCompletionSeconds?: number;
  /** ISO timestamp of the most recent completed level (for live tutor verification). */
  lastCompletedAt?: string;
  /** Level ID of the most recently completed level. */
  lastCompletedLevelId?: string;
  /** Title of the most recently completed level. */
  lastCompletedLevelTitle?: string;
  updatedAt?: string;
}

export interface StudentLevelCompletionRecord {
  levelId: string;
  levelTitle?: string;
  curriculumVersion?: string;
  worldNumber: number;
  chapterNumber?: number;
  levelNumber: number;
  completed: boolean;
  mastered?: boolean;
  bestStars: number;
  bestBlocks: number;
  bestSteps: number;
  attempts: number;
  /** Number of failed or repeated attempts made before or across completions of this lesson. */
  retries?: number;
  /** Duration in seconds for the most recent passing run on this lesson. */
  lastDurationSeconds?: number;
  /** Fastest completion duration in seconds recorded for this lesson. */
  bestDurationSeconds?: number;
  /** Cumulative timed completion seconds across recorded runs on this lesson. */
  totalDurationSeconds?: number;
  /** Average completion duration in seconds across timed completions. */
  avgDurationSeconds?: number;
  /** Count of timed completion runs contributing to avgDurationSeconds. */
  timedCompletionCount?: number;
  firstCompletionXpAwarded?: number;
  lastRunId?: string;
  /** Original ISO timestamp when the student first completed this level. */
  firstCompletedAt?: string;
  /** Exact ISO timestamp of the most recent completion of this level. */
  lastCompletedAt?: string;
}
