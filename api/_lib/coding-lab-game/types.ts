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

export type DifficultyTier = 'beginner' | 'explorer' | 'builder' | 'challenger' | 'master';

export type AgeBandId = 'early_6_8' | 'primary_9_11' | 'junior_12_14' | 'senior_15_18';

export type StageType =
  | 'introduction'
  | 'guided_practice'
  | 'independent'
  | 'reinforcement'
  | 'advanced'
  | 'mastery'
  | 'special_mission';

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
  worldId: string;
  worldNumber: number;
  levelNumber: number;
  /** Global slot index 1..3000 across the 10-world curriculum architecture. */
  globalLevelNumber: number;
  stageGroup: string;
  stageType: StageType;
  masteryGroup: string;
  gameType: CodingLabGameTypeId;
  title: string;
  objective: string;
  difficulty: DifficultyTier;
  ageBands: AgeBandId[];
  gradeBands: string[];
  learningObjective: string;
  concepts: string[];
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
  hints: string[];
  xpReward: number;
  prerequisites: string[];
  masteryRequired: boolean;
  published: boolean;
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

export interface SolvabilityReport {
  valid: boolean;
  solvable: boolean;
  shortestSteps: number | null;
  errors: string[];
  warnings: string[];
}

export interface StudentCodingLabProgressSummary {
  studentUid: string;
  totalXp: number;
  completedCount: number;
  completedLevelIds: string[];
  masteredConcepts: string[];
  unlockedWorlds: number[];
  currentWorldNumber: number;
  selectedHero: HeroStyleId;
  activeLearningPathIds: string[];
  updatedAt?: string;
}

export interface StudentLevelCompletionRecord {
  levelId: string;
  worldNumber: number;
  levelNumber: number;
  completed: boolean;
  bestStars: number;
  bestBlocks: number;
  bestSteps: number;
  attempts: number;
  lastRunId?: string;
  lastCompletedAt?: string;
}
