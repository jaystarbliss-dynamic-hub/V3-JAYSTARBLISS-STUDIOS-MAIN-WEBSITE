/**
 * Shared types for Jaystarbliss Studios Coding Lab (game-v2).
 * Used identically across the React frontend, Three.js 3D renderer, Blockly workspace,
 * Netlify Functions server verifier, and automated test suites.
 */

export type CodingLabEngineVersion = 'game-v2' | 'scratch-v1';

export type CodingLabEngineType =
  | 'navigation'
  | 'flight'
  | 'pattern'
  | 'construction'
  | 'automation'
  | 'arcade'
  | 'creator';

export type CodingLabGameTypeId =
  | 'maze_adventures'
  | 'space_explorer'
  | 'robot_factory'
  | 'debugging_arena'
  | 'pattern_planet'
  | 'builders_bay'
  | 'arcade_studio'
  | 'creator_universe';

export type HeroStyleId =
  | 'explorer_bot'
  | 'autonomous_rover'
  | 'hover_drone'
  | 'sky_bird'
  | 'star_rocket'
  | 'prism_drone'
  | 'builder_mech'
  | 'factory_bot'
  | 'arcade_hero';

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
  | 'battery'
  | 'twig'
  | 'chick'
  | 'nest';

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
  // Core Navigation & Movement (Engine 1)
  | 'move_forward'
  | 'move_backward'
  | 'turn_left'
  | 'turn_right'
  | 'face_direction'
  | 'turn_degrees'
  | 'move_steps'
  | 'jump'
  // Bird Rescue Interactions (Engine 1 — World 2 Skybound Rescue)
  | 'fly_forward'
  | 'swoop_collect'
  | 'deliver_nest'
  // Flight & Space (Engine 2 — World 3 Rocket Frontier)
  | 'thrust_forward'
  | 'boost_thrust'
  | 'steer_left'
  | 'steer_right'
  | 'change_altitude'
  | 'refuel_cell'
  | 'land_pad'
  // Pattern & Matching (Engine 3 — World 4 Pattern Planet)
  | 'set_brush_color'
  | 'stamp_tile'
  | 'move_cursor'
  | 'mirror_stamp'
  // Construction & Engineering (Engine 4 — World 5 Builder's Bay)
  | 'move_crane'
  | 'place_pillar'
  | 'place_beam'
  | 'place_deck'
  | 'place_wall'
  | 'run_load_test'
  // Factory Automation (Engine 5 — World 7 & 8)
  | 'advance_belt'
  | 'toggle_diverter'
  | 'process_item'
  | 'if_item_color'
  | 'route_to_bin'
  // Arcade & Game Creator (Engines 6 & 7 — World 10)
  | 'on_key_move'
  | 'on_collect_coin'
  | 'on_hit_hazard'
  | 'add_score'
  | 'lose_life'
  | 'set_win_score'
  | 'spawn_coin'
  // Loops
  | 'repeat_times'
  | 'repeat_until_goal'
  | 'while_path_ahead'
  | 'while_path_blocked'
  // Logic & Sensing
  | 'if_path_ahead'
  | 'if_path_left'
  | 'if_path_right'
  | 'if_path_blocked'
  | 'if_object_here'
  | 'if_else_path_ahead'
  | 'if_else_path_blocked'
  | 'if_counter_compare'
  | 'if_logic_sensor'
  // Actions
  | 'collect_item'
  | 'open_door'
  | 'activate_switch'
  | 'wait'
  // Data / Variables
  | 'set_counter'
  | 'change_counter'
  | 'repeat_counter'
  // Functions
  | 'define_function'
  | 'call_function';

export type PatternColorId = 'coral' | 'sky' | 'gold' | 'mint' | 'violet';
export type PatternShapeId = 'square' | 'circle' | 'star' | 'diamond';
export type ConstructionPartType = 'pillar' | 'beam' | 'deck' | 'wall';
export type FactoryItemColor = 'red' | 'blue' | 'gold' | 'green';
export type ArcadeKeyDirection = 'up' | 'down' | 'left' | 'right';
export type ActPhaseId = 'discover' | 'experiment' | 'combine' | 'build' | 'test_improve' | 'finale' | 'act_finale';
export type MilestoneKind = 'mini_build' | 'major_build' | 'world_showcase';

export interface BirdRescueConfig {
  nestPosition?: { x: number; y: number };
  nestCoord?: { x: number; y: number };
  requiredDeliveries?: number;
  twigsRequired?: number;
  chicksRequired?: number;
  requireNestDelivery?: boolean;
  windZones?: Array<{ x: number; y: number; pushDir: CardinalDirection }>;
}

export interface FlightEngineConfig {
  startingFuel: number;
  maxFuel: number;
  startAltitude: number;
  targetAltitude: number;
  targetPad: { x: number; y: number };
  fuelCells: Array<{ id: string; x: number; y: number; amount: number }>;
  boostRings: Array<{ id: string; x: number; y: number }>;
  asteroids: Array<{ id: string; x: number; y: number; altitude?: number }>;
}

export interface PatternCellSpec {
  x: number;
  y: number;
  color: PatternColorId;
  shape: PatternShapeId;
}

export interface PatternEngineConfig {
  boardWidth: number;
  boardHeight: number;
  targetCells: PatternCellSpec[];
  starterCells?: PatternCellSpec[];
  paletteColors: PatternColorId[];
  paletteShapes: PatternShapeId[];
  symmetryRule?: 'none' | 'mirror_x' | 'mirror_y' | 'sequence';
  matchThresholdPercent?: number;
}

export interface ConstructionPartSpec {
  x: number;
  y: number;
  part: ConstructionPartType;
}

export interface ConstructionEngineConfig {
  siteWidth: number;
  siteHeight: number;
  /** Ground profile along X (0..siteWidth-1): 'ground' supports pillars directly; 'gap'/'water' requires bridged support. */
  terrainProfile: Array<'ground' | 'gap' | 'water'>;
  targets: ConstructionPartSpec[];
  starterParts?: ConstructionPartSpec[];
  requiredSpan: number;
  budgetParts: number;
  loadWeight: number;
  requireLoadTest: boolean;
}

export interface AutomationStationSpec {
  x: number;
  kind: 'sensor' | 'gate' | 'machine' | 'bin';
  color?: FactoryItemColor;
  label?: string;
}

export interface AutomationItemSpec {
  id: string;
  color: FactoryItemColor;
  kind: 'crate' | 'core' | 'chip' | 'battery' | 'parcel';
  needsProcessing?: boolean;
}

export interface AutomationEngineConfig {
  beltLength: number;
  stations: AutomationStationSpec[];
  spawnQueue: AutomationItemSpec[];
  requiredSortedCount: number;
  maxMisroutes: number;
  requireProcessing?: boolean;
}

export interface ArcadeInputEvent {
  tick: number;
  key: ArcadeKeyDirection;
}

export interface ArcadeCoinSpec {
  id: string;
  x: number;
  y: number;
  value?: number;
}

export interface ArcadeHazardSpec {
  id: string;
  x: number;
  y: number;
  patrolAxis?: 'x' | 'y';
  range?: number;
}

export interface ArcadeEngineConfig {
  arenaWidth: number;
  arenaHeight: number;
  playerStart: { x: number; y: number };
  coins: ArcadeCoinSpec[];
  hazards: ArcadeHazardSpec[];
  goalScore: number;
  initialLives: number;
  timeLimitTicks: number;
  /** Deterministic test input sequence verifying that the student's arcade rules work end-to-end. */
  scriptedInputs: ArcadeInputEvent[];
}

export type CreatorSystemRequirement =
  | 'movement'
  | 'collectible'
  | 'scoring'
  | 'hazard'
  | 'win_condition';

export interface CreatorTemplateOption {
  id: string;
  title?: string;
  name?: string;
  theme?: WorldThemeId;
  themeLabel?: string;
  accentHex?: string;
  description?: string;
  arenaWidth?: number;
  arenaHeight?: number;
  starterCoins?: ArcadeCoinSpec[];
  starterHazards?: ArcadeHazardSpec[];
  defaultGoalScore?: number;
  defaultLives?: number;
  defaultCoinCount?: number;
  defaultHazardCount?: number;
}

export interface CreatorEngineConfig {
  designBrief?: string;
  briefTitle?: string;
  briefSummary?: string;
  availableTemplates?: CreatorTemplateOption[];
  templates?: CreatorTemplateOption[];
  defaultTemplateId?: string;
  requiredSystems: CreatorSystemRequirement[];
  minGoalScore?: number;
  allowPortfolioSave?: boolean;
  starterArcadeConfig: ArcadeEngineConfig;
}

export type CurriculumTierId = 'core_foundation' | 'expedition' | 'mastery';

export type StudentIndependenceLevel =
  | 'guided'
  | 'scaffolded'
  | 'independent'
  | 'autonomous_project';

export type ProblemSolvingFocus =
  | 'comprehension'
  | 'application'
  | 'transfer'
  | 'optimisation'
  | 'debugging'
  | 'synthesis';

export interface CurriculumActDefinition {
  id: string;
  worldNumber: number;
  actNumber: number;
  title: string;
  summary: string;
  learningObjective?: string;
  conceptsIntroduced?: string[];
  conceptsReinforced?: string[];
  practicalApplication?: string;
  educationalFocus?: string;
  levelStart: number;
  levelEnd: number;
  milestoneKind: MilestoneKind;
  milestoneTitle: string;
}

export type ProgrammingMode =
  | 'visual_only'
  | 'visual_with_code_reveal'
  | 'guided_text'
  | 'text_challenge'
  | 'visual_mastery'
  | 'text_transfer';

export type SensorPredicateId =
  | 'path_ahead'
  | 'path_left'
  | 'path_right'
  | 'path_blocked'
  | 'object_here';

export type LogicOperator = 'AND' | 'OR' | 'NOT';

export type ComparisonOperator = '>' | '<' | '==';

export interface TextChallengeConfig {
  /** Pedagogical prompt guiding the learner in text coding mode. */
  prompt: string;
  /** Optional guided starter code scaffold (fill-in-the-blank, incomplete loop, or bug fix). */
  starterCode: string;
  /** Quick-insert command chips shown in guided text mode. */
  helperCommands: string[];
  /** Pedagogical scaffold style for progressive text transition. */
  scaffoldKind: 'fill_blank' | 'complete_loop' | 'fix_lines' | 'independent_script';
  /** Short reminder reinforcing the block-to-text mapping. */
  patternNote: string;
  /** Verified reference text solution used by curriculum QA tests (never auto-filled for learners). */
  referenceCode?: string;
}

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
  | 'collect_and_branch'
  | 'sensor_detour_decision'
  | 'key_door_dependency'
  | 'function_combo_synthesis'
  | 'faulty_turn_trace'
  | 'off_by_one_loop_debug'
  | 'multi_fault_logic_repair'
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
  curriculumTier?: CurriculumTierId;
  tierPurpose?: string;
  title: string;
  summary: string;
  learningObjective: string;
  practicalApplication?: string;
  independenceLevel?: StudentIndependenceLevel;
  problemSolvingFocus?: ProblemSolvingFocus;
  conceptsIntroduced: string[];
  conceptsReinforced: string[];
  prerequisiteWorlds?: number[];
  documentedReinforcementReason?: string;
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
  engineType: CodingLabEngineType;
  theme: WorldThemeId;
  defaultHero: HeroStyleId;
  characterLabel?: string;
  environmentSummary?: string;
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
  engineType: CodingLabEngineType;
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
  /**
   * Contiguous 1-based published learning milestone index (1..3000 across all 10 published worlds).
   * Drives progressive text coding activation starting at milestone 100.
   */
  curriculumSequenceNumber?: number;
  /** Curriculum tier within each 300-level world: Core Foundation (1–100), Expedition (101–200), Mastery (201–300). */
  curriculumTier?: CurriculumTierId;
  /** Data-driven programming mode governing visual, code-reveal, and guided/independent text UX. */
  programmingMode?: ProgrammingMode;
  /** Core programming concept spotlighted when revealing or writing text code. */
  programmingConcept?: string;
  /** Short pedagogical transition note connecting visual blocks to text syntax. */
  transitionNote?: string;
  /** Structured configuration for guided_text, text_transfer, and text_challenge levels. */
  textChallengeConfig?: TextChallengeConfig;
  stageGroup: string;
  stageType: StageType;
  masteryGroup: string;
  archetype?: ChallengeArchetypeId;
  gameType: CodingLabGameTypeId;
  /** Gameplay engine powering this level (defaults to 'navigation' for legacy definitions). */
  engineType?: CodingLabEngineType;
  /** Connected 5-Act curriculum structure within each 300-level world (1..5; 60 levels per Act). */
  actNumber?: number;
  actTitle?: string;
  actPhase?: ActPhaseId;
  milestoneKind?: MilestoneKind;
  /** Release ID in which this level received redesigned 3D/gameplay upgrades. */
  updatedInRelease?: string;
  /** Engine-specific gameplay configurations. */
  birdRescueConfig?: BirdRescueConfig;
  flightConfig?: FlightEngineConfig;
  patternConfig?: PatternEngineConfig;
  constructionConfig?: ConstructionEngineConfig;
  automationConfig?: AutomationEngineConfig;
  arcadeConfig?: ArcadeEngineConfig;
  creatorConfig?: CreatorEngineConfig;
  title: string;
  objective: string;
  difficulty: DifficultyTier;
  /** Calibrated 0–100 multi-dimensional complexity score. */
  complexityScore?: number;
  complexity?: ChallengeComplexityProfile;
  ageBands: AgeBandId[];
  gradeBands: string[];
  learningObjective: string;
  /** Concrete real-world or domain application context distinguishing transfer & mastery tasks. */
  practicalApplication?: string;
  /** Expected degree of learner independence on this mission. */
  independenceLevel?: StudentIndependenceLevel;
  /** Primary cognitive problem-solving focus of this challenge. */
  problemSolvingFocus?: ProblemSolvingFocus;
  concepts: string[];
  conceptsTaught?: string[];
  conceptsReinforced?: string[];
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
  direction?: CardinalDirection;
  degrees?: 90 | 180 | 270 | -90;
  compareOp?: ComparisonOperator;
  logicOp?: LogicOperator;
  sensorA?: SensorPredicateId;
  sensorB?: SensorPredicateId;
  fnName?: string;
  /** Multi-engine typed block parameters */
  color?: string;
  shape?: string;
  altitudeDelta?: number;
  binName?: string;
  keyName?: ArcadeKeyDirection;
  partType?: ConstructionPartType;
  x?: number;
  y?: number;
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
    | 'fly'
    | 'swoop'
    | 'deliver'
    | 'thrust'
    | 'boost'
    | 'altitude'
    | 'refuel'
    | 'land'
    | 'stamp'
    | 'build'
    | 'load_test'
    | 'conveyor'
    | 'divert'
    | 'process'
    | 'arcade_move'
    | 'arcade_score'
    | 'arcade_hit'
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
  altitude?: number;
  fuel?: number;
  carryingItem?: string | null;
  tileColor?: PatternColorId;
  tileShape?: PatternShapeId;
  partType?: ConstructionPartType;
  beltItemColor?: FactoryItemColor | null;
  diverterOpen?: boolean;
  score?: number;
  lives?: number;
  note?: string;
}

export interface EngineExecutionTelemetry {
  engineType: CodingLabEngineType;
  // Bird rescue
  deliveredCount?: number;
  requiredDeliveries?: number;
  // Flight
  fuelRemaining?: number;
  maxFuel?: number;
  altitude?: number;
  targetAltitude?: number;
  landedOnPad?: boolean;
  // Pattern
  placedTiles?: PatternCellSpec[];
  matchedCellCount?: number;
  targetCellCount?: number;
  matchPercent?: number;
  // Construction
  placedParts?: ConstructionPartSpec[];
  supportedPartCount?: number;
  loadTestRun?: boolean;
  loadTestPassed?: boolean;
  structuralIntegrityPercent?: number;
  // Automation
  sortedCount?: number;
  requiredSortedCount?: number;
  misroutedCount?: number;
  processedCount?: number;
  diverterOpen?: boolean;
  // Arcade & Creator
  arcadeScore?: number;
  arcadeGoalScore?: number;
  arcadeLives?: number;
  arcadeWon?: boolean;
  arcadeLost?: boolean;
  creatorSystemsSatisfied?: CreatorSystemRequirement[];
  creatorSystemsMissing?: CreatorSystemRequirement[];
  conceptDemonstrated?: string;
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
  | 'OUT_OF_FUEL'
  | 'WRONG_ALTITUDE'
  | 'PATTERN_MISMATCH'
  | 'STRUCTURE_UNSUPPORTED'
  | 'LOAD_TEST_FAILED'
  | 'FACTORY_MISROUTE'
  | 'FACTORY_UNDER_TARGET'
  | 'ARCADE_OUT_OF_LIVES'
  | 'ARCADE_GOAL_NOT_MET'
  | 'CREATOR_BRIEF_INCOMPLETE'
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
  engineTelemetry?: EngineExecutionTelemetry;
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

export type RepetitionClassification =
  | 'distinct'
  | 'useful_reinforcement'
  | 'useful_transfer'
  | 'unnecessary_repetition';

export interface ChallengeSimilarityDimensions {
  learningObjective: number;
  conceptsIntroduced: number;
  conceptsReinforced: number;
  requiredBlocks: number;
  mechanics: number;
  structure: number;
  problemSolving: number;
  independence: number;
  expectedSolution: number;
  practicalApplication: number;
}

export interface SimilarityFlag {
  levelAId: string;
  levelBId: string;
  similarityScore: number;
  reasons: string[];
  adjacent: boolean;
  classification?: RepetitionClassification;
  dimensions?: ChallengeSimilarityDimensions;
  scope?: 'intra_chapter' | 'cross_chapter' | 'cross_tier' | 'cross_world';
}

export interface GlobalRepetitionAuditFinding {
  kind:
    | 'exact_duplicate_challenge'
    | 'near_identical_challenge'
    | 'repeated_learning_objective'
    | 'cosmetic_mechanic_repeat'
    | 'false_new_concept_claim'
    | 'shallow_difficulty_bump'
    | 'tier_overlap'
    | 'useful_reinforcement'
    | 'useful_transfer';
  classification: RepetitionClassification;
  worldNumber: number;
  chapterIds: string[];
  levelIds: string[];
  score?: number;
  diagnostic: string;
}

export interface GlobalRepetitionAuditReport {
  thresholds: {
    adjacentSimilarity: number;
    intraChapterSimilarity: number;
    crossChapterSimilarity: number;
    crossTierSimilarity: number;
    learningObjectiveOverlap: number;
  };
  totals: {
    pairsScanned: number;
    exactDuplicates: number;
    nearIdenticalCrossChapter: number;
    repeatedChapterObjectives: number;
    falseNewConceptClaims: number;
    cosmeticMechanicRepeats: number;
    shallowDifficultyBumps: number;
    excessiveTierOverlap: number;
    usefulReinforcementCount: number;
    usefulTransferCount: number;
    unnecessaryRepetitionCount: number;
  };
  tierProgressionByWorld: Array<{
    worldNumber: number;
    coreAvgComplexity: number;
    expeditionAvgComplexity: number;
    masteryAvgComplexity: number;
    distinctChapterObjectives: number;
    totalChapters: number;
    independenceAdvancesAcrossTiers: boolean;
    passedTierDistinction: boolean;
  }>;
  usefulReinforcement: GlobalRepetitionAuditFinding[];
  usefulTransfer: GlobalRepetitionAuditFinding[];
  unnecessaryRepetition: GlobalRepetitionAuditFinding[];
  passedGlobalRepetitionAudit: boolean;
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
  globalRepetitionAudit?: GlobalRepetitionAuditReport;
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

export interface LegacyLevelEquivalence {
  legacyLevelId: string;
  activeLevelId: string;
  worldNumber: number;
  reason: string;
}

export interface CurriculumReleaseHighlight {
  id: string;
  worldNumber?: number;
  engineType?: CodingLabEngineType;
  title: string;
  description: string;
  sampleLevelId?: string;
}

export interface CurriculumReleaseManifest {
  releaseId: string;
  displayName: string;
  releasedAt: string;
  summary: string;
  changedWorldNumbers: number[];
  featuredUpdatedLevelIds: string[];
  highlights: CurriculumReleaseHighlight[];
  legacyEquivalences: LegacyLevelEquivalence[];
}

export interface UpdatedLevelReplayRecord {
  levelId: string;
  releaseId: string;
  replayedAt: string;
  bestReplayStars: number;
  replayCount: number;
}

export interface StudentPortfolioVersion {
  version?: number;
  versionNumber?: number;
  savedAt: string;
  note: string;
  templateId?: string;
  workspaceJson: Record<string, unknown>;
  sourceCode?: string;
  compiledAst?: CompiledProgramAst | null;
  customConfig?: Partial<ArcadeEngineConfig> | null;
  customArcadeConfig?: Partial<ArcadeEngineConfig> | null;
  passedTest?: boolean;
  passedPlaytest?: boolean;
  blockCount?: number;
  bestScore?: number;
}

export interface StudentPortfolioProject {
  id: string;
  ownerUid: string;
  ownerName?: string;
  title: string;
  description: string;
  engineType: CodingLabEngineType;
  sourceLevelId: string;
  worldNumber: number;
  templateId?: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
  versions: StudentPortfolioVersion[];
}

export interface StudentCodingLabProgressSummary {
  studentUid: string;
  studentName?: string;
  schoolId?: string | null;
  curriculumVersion?: string;
  curriculumReleaseVersion?: string;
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
  /** Curriculum release notification & replay tracking (persisted cross-device). */
  lastSeenReleaseVersion?: string;
  dismissedReleaseVersions?: string[];
  exploredReleaseVersions?: string[];
  replayedUpdatedLevelIds?: string[];
  updatedLevelReplays?: Record<string, UpdatedLevelReplayRecord>;
  /** Saved Game Creator & Build projects strictly scoped to this student. */
  portfolioProjects?: StudentPortfolioProject[];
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
