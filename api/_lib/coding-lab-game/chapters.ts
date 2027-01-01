/**
 * 10-World × 30-Chapter × 5-Act Progressive Curriculum Blueprint for Jaystarbliss Studios Coding Lab (v2.0-progressive).
 *
 * Curriculum Structure:
 * - Total published playable curriculum: 3,000 validated levels (10 progressive worlds × 300 levels per world),
 *   incorporating all 48 retained handcrafted foundation levels + 2,952 deterministic v2 levels (`v2-w{w}-c{c}-l{l}`).
 * - Three distinct educational tiers per world (30 chapters × 10 levels = 300 levels):
 *     • Core Foundation (Chapters 1–10, Slots 1–100): Introduce core concepts with guided scaffolding and verify baseline fluency.
 *     • Expedition (Chapters 11–20, Slots 101–200): Apply concepts in unfamiliar domains, combine earlier-world skills, introduce applied techniques, and tighten constraints with reduced guidance.
 *     • Mastery (Chapters 21–30, Slots 201–300): Independent multi-stage problem-solving, optimisation, edge-case debugging, cross-concept synthesis, and project-grade builds.
 * - Five connected 60-level Acts per world (50 Acts total) with mini-builds (every 20), major builds (every 60), and a World Showcase (level 300).
 */

import type {
  ChallengeArchetypeId,
  CurriculumChapterDefinition,
  CurriculumTierId,
  ProblemSolvingFocus,
  StudentIndependenceLevel,
} from './types.ts';

export const ACTIVE_CURRICULUM_VERSION = 'v2.0-progressive';
export const LEGACY_CURRICULUM_VERSION = 'game-v2-legacy-v1';
export const PUBLISHED_LEVELS_PER_WORLD = 300;
export const LEVELS_PER_CHAPTER = 10;
export const PUBLISHED_CHAPTERS_PER_WORLD = 30;

export const CURRICULUM_TIER_META: Record<
  CurriculumTierId,
  {
    id: CurriculumTierId;
    label: string;
    slotStart: number;
    slotEnd: number;
    purpose: string;
  }
> = {
  core_foundation: {
    id: 'core_foundation',
    label: 'Core Foundation',
    slotStart: 1,
    slotEnd: 100,
    purpose:
      'Introduce core computational concepts through guided practice, build foundational confidence, and verify reliable baseline understanding.',
  },
  expedition: {
    id: 'expedition',
    label: 'Expedition',
    slotStart: 101,
    slotEnd: 200,
    purpose:
      'Transfer foundational concepts to unfamiliar problem contexts, combine skills from earlier worlds, introduce applied techniques, and tighten constraints with reduced guidance.',
  },
  mastery: {
    id: 'mastery',
    label: 'Mastery',
    slotStart: 201,
    slotEnd: 300,
    purpose:
      'Solve complex multi-stage challenges independently through algorithmic optimisation, unexpected-condition resilience, debugging, multi-concept synthesis, and project-based builds.',
  },
};

export function resolveCurriculumTierForSlot(levelNumber: number): CurriculumTierId {
  if (levelNumber <= 100) return 'core_foundation';
  if (levelNumber <= 200) return 'expedition';
  return 'mastery';
}

export const WORLD_PREREQUISITE_WORLDS: Record<number, number[]> = {
  1: [],
  2: [1],
  3: [1, 2],
  4: [1, 2, 3],
  5: [1, 2, 3, 4],
  6: [1, 2, 3, 4, 5],
  7: [1, 2, 3, 4, 5, 6],
  8: [1, 2, 3, 4, 5, 6, 7],
  9: [1, 2, 3, 4, 5, 6, 7, 8],
  10: [1, 2, 3, 4, 5, 6, 7, 8, 9],
};

interface ChapterSeedSpec {
  title: string;
  summary: string;
  learningObjective: string;
  conceptsIntroduced: string[];
  conceptsReinforced: string[];
  archetypes: ChallengeArchetypeId[];
  targetDifficultyRange: [number, number];
}

const WORLD_CHAPTER_SPECS: Record<number, ChapterSeedSpec[]> = {
  // WORLD 1: COMMAND CENTRE (Beginner 6 → Explorer 28)
  1: [
    {
      title: 'First Commands & Execution Order',
      summary: 'Issue clear sequential commands to move, turn, and collect crystals.',
      learningObjective: 'Translate visual paths into exact ordered sequences of movement and turn commands.',
      conceptsIntroduced: ['Sequencing', 'Execution order', 'Forward movement'],
      conceptsReinforced: ['Direction'],
      archetypes: ['straight_corridor', 'l_bend_corner', 's_curve_detour'],
      targetDifficultyRange: [6, 15],
    },
    {
      title: 'Corner Turns & Orientation',
      summary: 'Master left and right turns from all four starting headings.',
      learningObjective: 'Track hero orientation relative to local left and right turns.',
      conceptsIntroduced: ['Relative turning', 'Orientation'],
      conceptsReinforced: ['Sequencing'],
      archetypes: ['l_bend_corner', 's_curve_detour', 'multi_turn_maze'],
      targetDifficultyRange: [10, 18],
    },
    {
      title: 'Crystal Trails & Ordered Collection',
      summary: 'Collect glowing crystals in order along branching garden walkways.',
      learningObjective: 'Plan sequential routes that satisfy multiple ordered collection objectives.',
      conceptsIntroduced: ['Ordered objectives', 'Crystal harvesting'],
      conceptsReinforced: ['Sequencing', 'Orientation'],
      archetypes: ['ordered_gem_harvest', 's_curve_detour', 'l_bend_corner'],
      targetDifficultyRange: [12, 20],
    },
    {
      title: 'Step Counting & Move-Steps Efficiency',
      summary: 'Replace long single-step chains with measured multi-step commands.',
      learningObjective: 'Compress straight-line movements using counted step parameters.',
      conceptsIntroduced: ['Step counting', 'Command compression'],
      conceptsReinforced: ['Sequencing', 'Ordered objectives'],
      archetypes: ['compact_step_optimizer', 'ordered_gem_harvest', 'multi_turn_maze'],
      targetDifficultyRange: [14, 22],
    },
    {
      title: 'Decoy Corridors & Route Selection',
      summary: 'Evaluate junctions and avoid dead-end garden paths.',
      learningObjective: 'Inspect branching layouts to choose valid paths and ignore dead ends.',
      conceptsIntroduced: ['Spatial pathfinding', 'Dead-end avoidance'],
      conceptsReinforced: ['Orientation', 'Step counting'],
      archetypes: ['decoy_branch_route', 'multi_turn_maze', 'ordered_gem_harvest'],
      targetDifficultyRange: [16, 24],
    },
    {
      title: 'Multi-Bend Terrace Routes',
      summary: 'Chain four or more turns cleanly across walled terraces.',
      learningObjective: 'Decompose multi-turn spatial routes into reliable step-by-step plans.',
      conceptsIntroduced: ['Problem decomposition'],
      conceptsReinforced: ['Spatial pathfinding', 'Relative turning'],
      archetypes: ['multi_turn_maze', 'decoy_branch_route', 'compact_step_optimizer'],
      targetDifficultyRange: [18, 25],
    },
    {
      title: 'Dual-Objective Garden Circuits',
      summary: 'Harvest multiple crystals across asymmetric bends without wasted moves.',
      learningObjective: 'Balance multi-object collection order with step economy.',
      conceptsIntroduced: ['Route economy'],
      conceptsReinforced: ['Ordered objectives', 'Problem decomposition'],
      archetypes: ['ordered_gem_harvest', 'decoy_branch_route', 's_curve_detour'],
      targetDifficultyRange: [19, 26],
    },
    {
      title: 'Tight Block-Budget Sequencing',
      summary: 'Solve winding garden routes under strict block budgets.',
      learningObjective: 'Optimise sequential code to stay within strict instruction limits.',
      conceptsIntroduced: ['Instruction budgets'],
      conceptsReinforced: ['Command compression', 'Route economy'],
      archetypes: ['compact_step_optimizer', 'decoy_branch_route', 'multi_turn_maze'],
      targetDifficultyRange: [20, 27],
    },
    {
      title: 'Precision Courtyard Mazes',
      summary: 'Navigate dense multi-junction mazes starting from varied compass headings.',
      learningObjective: 'Navigate complex multi-junction mazes independently without guidance.',
      conceptsIntroduced: ['Independent route planning'],
      conceptsReinforced: ['Dead-end avoidance', 'Instruction budgets'],
      archetypes: ['decoy_branch_route', 'multi_turn_maze', 'ordered_gem_harvest'],
      targetDifficultyRange: [22, 28],
    },
    {
      title: 'Command Centre Mastery Trials',
      summary: 'Synthesize sequencing, orientation, collection, and block efficiency.',
      learningObjective: 'Demonstrate independent mastery of sequential planning and spatial control.',
      conceptsIntroduced: ['Sequential mastery'],
      conceptsReinforced: ['Problem decomposition', 'Instruction budgets', 'Ordered objectives'],
      archetypes: ['compact_step_optimizer', 'decoy_branch_route', 'ordered_gem_harvest'],
      targetDifficultyRange: [24, 30],
    },
  ],

  // WORLD 2: NAVIGATION WORLD (Explorer 22 → Builder 44)
  2: [
    {
      title: 'Compass Headings & Reverse Turns',
      summary: 'Orient your rover cleanly from North, South, East, and West starts.',
      learningObjective: 'Compute exact turn sequences from arbitrary initial compass headings.',
      conceptsIntroduced: ['Cardinal directions', 'Heading alignment'],
      conceptsReinforced: ['Sequencing', 'Orientation'],
      archetypes: ['cardinal_orientation_turn', 'key_door_detour', 'hazard_jump_gauntlet'],
      targetDifficultyRange: [20, 30],
    },
    {
      title: 'Keys & Locked Gates',
      summary: 'Plan detours to collect keys before reaching locked canyon doors.',
      learningObjective: 'Resolve state dependencies by ordering key retrieval before gate traversal.',
      conceptsIntroduced: ['Key-door dependency', 'State prerequisites'],
      conceptsReinforced: ['Spatial pathfinding'],
      archetypes: ['key_door_detour', 'cardinal_orientation_turn', 'multi_gate_expedition'],
      targetDifficultyRange: [24, 33],
    },
    {
      title: 'Canyon Jumps & Hazard Leaps',
      summary: 'Choose Jump over Move Forward to leap safely across hazards and water.',
      learningObjective: 'Select action primitives based on terrain obstacles and two-tile jump distances.',
      conceptsIntroduced: ['Action selection', 'Hazard jumping'],
      conceptsReinforced: ['Heading alignment'],
      archetypes: ['hazard_jump_gauntlet', 'ravine_leap_collector', 'cardinal_orientation_turn'],
      targetDifficultyRange: [26, 35],
    },
    {
      title: 'Ravine Leap Harvesting',
      summary: 'Combine hazard jumps with mid-course crystal collection and turns.',
      learningObjective: 'Coordinate jump landings onto collectible tiles along multi-turn canyons.',
      conceptsIntroduced: ['Landing alignment'],
      conceptsReinforced: ['Hazard jumping', 'Ordered objectives'],
      archetypes: ['ravine_leap_collector', 'hazard_jump_gauntlet', 'key_door_detour'],
      targetDifficultyRange: [28, 37],
    },
    {
      title: 'Twin Color-Coded Vaults',
      summary: 'Match crimson and gold keys to their corresponding locked gates.',
      learningObjective: 'Track multiple distinct key-to-door color dependencies in one route.',
      conceptsIntroduced: ['Multi-key matching', 'Dependency ordering'],
      conceptsReinforced: ['Key-door dependency'],
      archetypes: ['twin_color_vault', 'key_door_detour', 'multi_gate_expedition'],
      targetDifficultyRange: [31, 40],
    },
    {
      title: 'Hazard & Gate Crossings',
      summary: 'Jump laser trenches to claim keys and unlock fortified outposts.',
      learningObjective: 'Integrate jumping mechanics with key-and-door dependency routing.',
      conceptsIntroduced: ['Combined terrain-state planning'],
      conceptsReinforced: ['Hazard jumping', 'Key-door dependency'],
      archetypes: ['multi_gate_expedition', 'ravine_leap_collector', 'twin_color_vault'],
      targetDifficultyRange: [33, 41],
    },
    {
      title: 'Canyon Switchback Expeditions',
      summary: 'Traverse decoy junctions, locked gates, and ravines with minimal steps.',
      learningObjective: 'Eliminate suboptimal detours in multi-mechanic navigation maps.',
      conceptsIntroduced: ['Path optimality'],
      conceptsReinforced: ['Dead-end avoidance', 'Multi-key matching'],
      archetypes: ['multi_gate_expedition', 'twin_color_vault', 'hazard_jump_gauntlet'],
      targetDifficultyRange: [35, 42],
    },
    {
      title: 'Multi-Objective Supply Runs',
      summary: 'Collect batteries, keys, and crystals across segmented canyon islands.',
      learningObjective: 'Sequence three or more heterogeneous navigation objectives efficiently.',
      conceptsIntroduced: ['Multi-objective scheduling'],
      conceptsReinforced: ['Combined terrain-state planning'],
      archetypes: ['ravine_leap_collector', 'twin_color_vault', 'multi_gate_expedition'],
      targetDifficultyRange: [36, 44],
    },
    {
      title: 'Fortified Outpost Infiltration',
      summary: 'Navigate twin vaults and hazard corridors under tight block budgets.',
      learningObjective: 'Construct compact navigation algorithms across interacting obstacles.',
      conceptsIntroduced: ['Constrained navigation'],
      conceptsReinforced: ['Multi-objective scheduling', 'Instruction budgets'],
      archetypes: ['twin_color_vault', 'multi_gate_expedition', 'ravine_leap_collector'],
      targetDifficultyRange: [38, 46],
    },
    {
      title: 'Navigation World Mastery Trials',
      summary: 'Combine orientation, color-coded keys, jumps, and tight routing.',
      learningObjective: 'Demonstrate full mastery of spatial navigation and action dependencies.',
      conceptsIntroduced: ['Navigation mastery'],
      conceptsReinforced: ['Multi-key matching', 'Hazard jumping', 'Path optimality'],
      archetypes: ['multi_gate_expedition', 'twin_color_vault', 'ravine_leap_collector'],
      targetDifficultyRange: [40, 48],
    },
  ],

  // WORLD 3: LOOP KINGDOM (Builder 32 → Challenger 56)
  3: [
    {
      title: 'Why Loops Exist',
      summary: 'Replace repetitive move sequences with clean Repeat blocks.',
      learningObjective: 'Identify repeated instruction sequences and express them with counted loops.',
      conceptsIntroduced: ['Counted loops', 'Iteration'],
      conceptsReinforced: ['Sequencing'],
      archetypes: ['counted_corridor_loop', 'repeated_staircase_loop', 'hurdle_jump_loop'],
      targetDifficultyRange: [30, 40],
    },
    {
      title: 'Staircase & Step-Turn Patterns',
      summary: 'Encode repeating multi-block turn units inside a single loop body.',
      learningObjective: 'Design multi-instruction loop bodies for repeating staircase geometry.',
      conceptsIntroduced: ['Loop bodies', 'Pattern abstraction'],
      conceptsReinforced: ['Counted loops'],
      archetypes: ['repeated_staircase_loop', 'counted_corridor_loop', 'perimeter_loop_patrol'],
      targetDifficultyRange: [34, 43],
    },
    {
      title: 'Hurdle Jump Loops',
      summary: 'Repeat jump-and-step cycles across periodic laser and water traps.',
      learningObjective: 'Combine jump primitives inside counted repetition structures.',
      conceptsIntroduced: ['Periodic obstacle loops'],
      conceptsReinforced: ['Hazard jumping', 'Loop bodies'],
      archetypes: ['hurdle_jump_loop', 'counted_corridor_loop', 'repeated_staircase_loop'],
      targetDifficultyRange: [36, 46],
    },
    {
      title: 'Repeat-Until-Goal Foundations',
      summary: 'Use goal-terminated loops instead of hardcoding fixed step counts.',
      learningObjective: 'Use Repeat Until Goal to create distance-independent traversal loops.',
      conceptsIntroduced: ['Termination conditions', 'Repeat-until loops'],
      conceptsReinforced: ['Iteration'],
      archetypes: ['until_goal_runner', 'hurdle_jump_loop', 'counted_corridor_loop'],
      targetDifficultyRange: [38, 48],
    },
    {
      title: 'Perimeter Patrol Circuits',
      summary: 'Wrap corners and straightaways into symmetric loop passes.',
      learningObjective: 'Express multi-side courtyard traversals using compact loop structures.',
      conceptsIntroduced: ['Symmetric loop decomposition'],
      conceptsReinforced: ['Loop bodies', 'Orientation'],
      archetypes: ['perimeter_loop_patrol', 'repeated_staircase_loop', 'until_goal_runner'],
      targetDifficultyRange: [40, 50],
    },
    {
      title: 'Loop Boundary Precision',
      summary: 'Avoid off-by-one overshoots when combining pre-loop, loop, and post-loop steps.',
      learningObjective: 'Calculate exact loop iteration counts and setup/cleanup steps.',
      conceptsIntroduced: ['Loop bounds', 'Pre/post-loop framing'],
      conceptsReinforced: ['Counted loops', 'Symmetric loop decomposition'],
      archetypes: ['loop_block_optimizer', 'perimeter_loop_patrol', 'hurdle_jump_loop'],
      targetDifficultyRange: [42, 52],
    },
    {
      title: 'Multi-Segment Citadel Relays',
      summary: 'Chain two distinct loops separated by navigation turns or keys.',
      learningObjective: 'Sequence multiple independent loops to solve compound routes.',
      conceptsIntroduced: ['Sequential loop chaining'],
      conceptsReinforced: ['Loop bounds', 'Key-door dependency'],
      archetypes: ['counted_corridor_loop', 'hurdle_jump_loop', 'loop_block_optimizer'],
      targetDifficultyRange: [44, 53],
    },
    {
      title: 'Loop Efficiency & Compression',
      summary: 'Meet aggressive block limits by discovering hidden repeating units.',
      learningObjective: 'Refactor verbose instruction lists into minimal looped algorithms.',
      conceptsIntroduced: ['Loop optimisation'],
      conceptsReinforced: ['Instruction budgets', 'Pattern abstraction'],
      archetypes: ['loop_block_optimizer', 'repeated_staircase_loop', 'perimeter_loop_patrol'],
      targetDifficultyRange: [46, 55],
    },
    {
      title: 'Citadel Hazard & Key Loops',
      summary: 'Combine counted loops, hurdle jumps, and key retrieval in one run.',
      learningObjective: 'Apply repetition alongside earlier navigation mechanics under tight limits.',
      conceptsIntroduced: ['Integrated loop navigation'],
      conceptsReinforced: ['Periodic obstacle loops', 'Loop optimisation'],
      archetypes: ['hurdle_jump_loop', 'perimeter_loop_patrol', 'loop_block_optimizer'],
      targetDifficultyRange: [48, 56],
    },
    {
      title: 'Loop Kingdom Mastery Trials',
      summary: 'Independently select the right loop structure to conquer citadel courses.',
      learningObjective: 'Demonstrate independent mastery of counted and goal-terminated loops.',
      conceptsIntroduced: ['Loop mastery'],
      conceptsReinforced: ['Loop optimisation', 'Repeat-until loops', 'Loop bounds'],
      archetypes: ['loop_block_optimizer', 'repeated_staircase_loop', 'until_goal_runner'],
      targetDifficultyRange: [50, 58],
    },
  ],

  // WORLD 4: PATTERN PLANET (Challenger 46 → Advanced 68)
  4: [
    {
      title: 'Nested Loop Circuits',
      summary: 'Place an inner movement loop inside an outer turn loop to trace squares.',
      learningObjective: 'Construct nested Repeat blocks to model 2D geometric circuits.',
      conceptsIntroduced: ['Nested loops', '2D repetition'],
      conceptsReinforced: ['Counted loops', 'Loop bodies'],
      archetypes: ['nested_square_circuit', 'nested_stair_cluster', 'zigzag_relay_pattern'],
      targetDifficultyRange: [46, 56],
    },
    {
      title: 'Terraced Staircase Clusters',
      summary: 'Repeat multi-step stair clusters separated by bridges or landings.',
      learningObjective: 'Decompose hierarchical spatial patterns into outer and inner loops.',
      conceptsIntroduced: ['Hierarchical decomposition'],
      conceptsReinforced: ['Nested loops', 'Pattern abstraction'],
      archetypes: ['nested_stair_cluster', 'nested_square_circuit', 'terraced_jump_pattern'],
      targetDifficultyRange: [48, 58],
    },
    {
      title: 'Zig-Zag Relay Patterns',
      summary: 'Encode alternating left-right serpentine rows with repeating cycles.',
      learningObjective: 'Model alternating directional symmetry inside a compact loop body.',
      conceptsIntroduced: ['Alternating symmetry'],
      conceptsReinforced: ['Nested loops', 'Orientation'],
      archetypes: ['zigzag_relay_pattern', 'multi_bay_collector', 'nested_stair_cluster'],
      targetDifficultyRange: [50, 60],
    },
    {
      title: 'Terraced Island Jumps',
      summary: 'Combine nested repetition with periodic island-to-island leaps.',
      learningObjective: 'Embed jump actions within nested geometric repetition.',
      conceptsIntroduced: ['Nested hazard patterns'],
      conceptsReinforced: ['Hazard jumping', 'Hierarchical decomposition'],
      archetypes: ['terraced_jump_pattern', 'nested_square_circuit', 'zigzag_relay_pattern'],
      targetDifficultyRange: [52, 62],
    },
    {
      title: 'Multi-Bay Crystal Harvesters',
      summary: 'Enter and exit identical side alcoves along a central spine using nested loops.',
      learningObjective: 'Use nested loops to visit and return from repeating side pockets.',
      conceptsIntroduced: ['Sub-pattern return symmetry'],
      conceptsReinforced: ['Alternating symmetry', 'Ordered objectives'],
      archetypes: ['multi_bay_collector', 'nested_stair_cluster', 'asymmetric_pattern_hybrid'],
      targetDifficultyRange: [54, 63],
    },
    {
      title: 'Asymmetric Pattern Hybrids',
      summary: 'Pair a nested loop core with non-repeating entry and exit maneuvers.',
      learningObjective: 'Isolate repeating sub-problems inside larger irregular maps.',
      conceptsIntroduced: ['Irregular pattern extraction'],
      conceptsReinforced: ['Pre/post-loop framing', 'Nested loops'],
      archetypes: ['asymmetric_pattern_hybrid', 'multi_bay_collector', 'nested_square_circuit'],
      targetDifficultyRange: [56, 65],
    },
    {
      title: 'Archipelago Vault Patterns',
      summary: 'Weave key pickup and locked doors into repeating island rings.',
      learningObjective: 'Maintain state-dependent goals inside nested pattern traversals.',
      conceptsIntroduced: ['Stateful pattern traversal'],
      conceptsReinforced: ['Key-door dependency', 'Irregular pattern extraction'],
      archetypes: ['nested_square_circuit', 'terraced_jump_pattern', 'asymmetric_pattern_hybrid'],
      targetDifficultyRange: [58, 66],
    },
    {
      title: 'Compact Nested Optimisation',
      summary: 'Compress high-step geometric grids under tight block ceilings.',
      learningObjective: 'Achieve high step-to-block compression ratios using nested repetition.',
      conceptsIntroduced: ['Algorithmic compression'],
      conceptsReinforced: ['Loop optimisation', '2D repetition'],
      archetypes: ['multi_bay_collector', 'zigzag_relay_pattern', 'nested_stair_cluster'],
      targetDifficultyRange: [60, 68],
    },
    {
      title: 'Dual-Layer Pattern Relays',
      summary: 'Solve large multi-island routes combining two distinct pattern blocks.',
      learningObjective: 'Compose multiple nested structures cleanly within execution limits.',
      conceptsIntroduced: ['Multi-pattern composition'],
      conceptsReinforced: ['Algorithmic compression', 'Stateful pattern traversal'],
      archetypes: ['asymmetric_pattern_hybrid', 'terraced_jump_pattern', 'multi_bay_collector'],
      targetDifficultyRange: [62, 69],
    },
    {
      title: 'Pattern Planet Mastery Trials',
      summary: 'Independently uncover and encode deep geometric patterns.',
      learningObjective: 'Demonstrate independent mastery of nested loops and pattern abstraction.',
      conceptsIntroduced: ['Pattern mastery'],
      conceptsReinforced: ['Multi-pattern composition', 'Algorithmic compression'],
      archetypes: ['asymmetric_pattern_hybrid', 'multi_bay_collector', 'nested_square_circuit'],
      targetDifficultyRange: [64, 71],
    },
  ],

  // WORLD 5: LOGIC ISLAND (Challenger 50 → Advanced 72)
  5: [
    {
      title: 'Switches & Raised Bridges',
      summary: 'Activate island switches explicitly to extend sunken water bridges.',
      learningObjective: 'Manage environmental state preconditions using explicit switch activation.',
      conceptsIntroduced: ['State triggers', 'Switch-bridge preconditions'],
      conceptsReinforced: ['Sequencing', 'Counted loops'],
      archetypes: ['switch_bridge_crossing', 'conditional_corner_turn', 'multi_switch_lagoon'],
      targetDifficultyRange: [48, 58],
    },
    {
      title: 'Path-Ahead & Corner Conditionals',
      summary: 'Use If Path Left / Right / Blocked to turn only where openings exist.',
      learningObjective: 'Apply single-branch conditional checks to respond to local path openings.',
      conceptsIntroduced: ['Conditionals', 'Path sensing'],
      conceptsReinforced: ['Repeat-until loops'],
      archetypes: ['conditional_corner_turn', 'left_right_junction_sense', 'blocked_detour_sensor'],
      targetDifficultyRange: [51, 61],
    },
    {
      title: 'Left & Right Junction Sensing',
      summary: 'Combine path-left and path-right sensors inside a loop to navigate corridors.',
      learningObjective: 'Evaluate multiple directional predicates inside one traversal cycle.',
      conceptsIntroduced: ['Multi-condition checks', 'Boolean reasoning'],
      conceptsReinforced: ['Path sensing'],
      archetypes: ['left_right_junction_sense', 'conditional_corner_turn', 'logic_gate_circuit'],
      targetDifficultyRange: [54, 63],
    },
    {
      title: 'Multi-Switch Lagoon Circuits',
      summary: 'Trigger switches in sequence to unlock multi-span water crossings.',
      learningObjective: 'Coordinate switch activations with loops and detour routes.',
      conceptsIntroduced: ['Chained state dependencies'],
      conceptsReinforced: ['Switch-bridge preconditions', 'Multi-objective scheduling'],
      archetypes: ['multi_switch_lagoon', 'switch_bridge_crossing', 'logic_gate_circuit'],
      targetDifficultyRange: [56, 65],
    },
    {
      title: 'Blocked-Path Detour Logic',
      summary: 'Detect blocked corridors with If Path Blocked and pivot automatically.',
      learningObjective: 'Use negation predicates (path blocked) to trigger evasive turns.',
      conceptsIntroduced: ['Negated predicates', 'Obstacle sensing'],
      conceptsReinforced: ['Conditionals', 'Repeat-until loops'],
      archetypes: ['blocked_detour_sensor', 'left_right_junction_sense', 'conditional_corner_turn'],
      targetDifficultyRange: [58, 67],
    },
    {
      title: 'Switches + Conditional Navigation',
      summary: 'Sense turns dynamically while triggering bridges across island sectors.',
      learningObjective: 'Combine environmental triggers with conditional path navigation.',
      conceptsIntroduced: ['Conditional state actions'],
      conceptsReinforced: ['Chained state dependencies', 'Obstacle sensing'],
      archetypes: ['logic_gate_circuit', 'multi_switch_lagoon', 'blocked_detour_sensor'],
      targetDifficultyRange: [60, 68],
    },
    {
      title: 'Key, Switch & Sensor Chains',
      summary: 'Unlock doors and bridges inside sensor-guided lagoon mazes.',
      learningObjective: 'Resolve overlapping key, door, switch, and directional conditions.',
      conceptsIntroduced: ['Multi-state logic'],
      conceptsReinforced: ['Key-door dependency', 'Conditional state actions'],
      archetypes: ['logic_gate_circuit', 'switch_bridge_crossing', 'left_right_junction_sense'],
      targetDifficultyRange: [62, 70],
    },
    {
      title: 'Compact Conditional Loops',
      summary: 'Replace long turn sequences with tight sensor-guarded loops.',
      learningObjective: 'Optimise decision logic to keep conditional programs concise.',
      conceptsIntroduced: ['Conditional optimisation'],
      conceptsReinforced: ['Loop optimisation', 'Multi-condition checks'],
      archetypes: ['blocked_detour_sensor', 'conditional_corner_turn', 'logic_gate_circuit'],
      targetDifficultyRange: [64, 71],
    },
    {
      title: 'Lagoon Decision Gauntlets',
      summary: 'Navigate winding multi-turn islands with switches, hazards, and sensors.',
      learningObjective: 'Build reliable conditional controllers across varied terrain mechanics.',
      conceptsIntroduced: ['Robust decision control'],
      conceptsReinforced: ['Multi-state logic', 'Hazard jumping'],
      archetypes: ['multi_switch_lagoon', 'logic_gate_circuit', 'left_right_junction_sense'],
      targetDifficultyRange: [65, 72],
    },
    {
      title: 'Logic Island Mastery Trials',
      summary: 'Solve complex state and path-sensing islands independently.',
      learningObjective: 'Demonstrate independent mastery of conditional logic and state triggers.',
      conceptsIntroduced: ['Logic mastery'],
      conceptsReinforced: ['Robust decision control', 'Conditional optimisation'],
      archetypes: ['logic_gate_circuit', 'multi_switch_lagoon', 'blocked_detour_sensor'],
      targetDifficultyRange: [67, 74],
    },
  ],

  // WORLD 6: SENSOR SAFARI (Advanced 60 → Expert 80)
  6: [
    {
      title: 'If/Else Wall Followers',
      summary: 'Use If Path Ahead / Else to steer autonomously along winding walls.',
      learningObjective: 'Implement mutually exclusive two-way branching with If/Else blocks.',
      conceptsIntroduced: ['If/else branching', 'Autonomous navigation'],
      conceptsReinforced: ['Repeat-until loops', 'Path sensing'],
      archetypes: ['ifelse_wall_follower', 'autonomous_u_bend_patrol', 'object_sensor_harvester'],
      targetDifficultyRange: [58, 68],
    },
    {
      title: 'Object-Sensing Harvesters',
      summary: 'Detect items underfoot with If Object Here and trigger explicit Collect Item.',
      learningObjective: 'Combine object sensors with explicit collection inside autonomous loops.',
      conceptsIntroduced: ['Object sensing', 'Conditional collection'],
      conceptsReinforced: ['If/else branching'],
      archetypes: ['object_sensor_harvester', 'ifelse_wall_follower', 'dual_sensor_safari'],
      targetDifficultyRange: [61, 70],
    },
    {
      title: 'Autonomous U-Bend Patrols',
      summary: 'Patrol asymmetric U-bends and spirals using minimal sensor loops.',
      learningObjective: 'Generalize If/Else steering across multi-bend corridors.',
      conceptsIntroduced: ['Generalised steering rules'],
      conceptsReinforced: ['Autonomous navigation', 'Loop optimisation'],
      archetypes: ['autonomous_u_bend_patrol', 'branching_corridor_navigator', 'ifelse_wall_follower'],
      targetDifficultyRange: [63, 72],
    },
    {
      title: 'Branching Canopy Navigators',
      summary: 'Nest directional sensors inside If/Else to choose between left and right turns.',
      learningObjective: 'Build nested decision trees using If/Else and side-path sensors.',
      conceptsIntroduced: ['Decision trees', 'Nested conditionals'],
      conceptsReinforced: ['Multi-condition checks', 'Generalised steering rules'],
      archetypes: ['branching_corridor_navigator', 'dual_sensor_safari', 'adaptive_obstacle_loop'],
      targetDifficultyRange: [66, 75],
    },
    {
      title: 'Dual-Sensor Safari Sweeps',
      summary: 'Simultaneously sense collectibles AND steer around walls in one loop.',
      learningObjective: 'Coordinate independent sensing checks inside a single reactive loop.',
      conceptsIntroduced: ['Multi-sensor coordination'],
      conceptsReinforced: ['Object sensing', 'Decision trees'],
      archetypes: ['dual_sensor_safari', 'object_sensor_harvester', 'branching_corridor_navigator'],
      targetDifficultyRange: [68, 76],
    },
    {
      title: 'Adaptive Obstacle Loops',
      summary: 'Use If Path Blocked / Else to switch between moving, turning, and harvesting.',
      learningObjective: 'Design adaptive reactive loops using blocked-path If/Else logic.',
      conceptsIntroduced: ['Adaptive control'],
      conceptsReinforced: ['Negated predicates', 'Multi-sensor coordination'],
      archetypes: ['adaptive_obstacle_loop', 'branching_corridor_navigator', 'autonomous_u_bend_patrol'],
      targetDifficultyRange: [70, 78],
    },
    {
      title: 'Autonomous Key & Switch Sensors',
      summary: 'Harvest keys and open paths reactively inside sensor-driven loops.',
      learningObjective: 'Integrate object-triggered state actions into reactive navigation.',
      conceptsIntroduced: ['Reactive state machines'],
      conceptsReinforced: ['Key-door dependency', 'Multi-sensor coordination'],
      archetypes: ['dual_sensor_safari', 'adaptive_obstacle_loop', 'object_sensor_harvester'],
      targetDifficultyRange: [72, 79],
    },
    {
      title: 'Decision-Tree Labyrinths',
      summary: 'Traverse dense 3-way and 4-way safari mazes with compact decision trees.',
      learningObjective: 'Eliminate dead-end traps with disciplined nested branching.',
      conceptsIntroduced: ['Branch priority'],
      conceptsReinforced: ['Decision trees', 'Dead-end avoidance'],
      archetypes: ['branching_corridor_navigator', 'adaptive_obstacle_loop', 'dual_sensor_safari'],
      targetDifficultyRange: [73, 81],
    },
    {
      title: 'Minimal-Block Autonomous Controllers',
      summary: 'Solve long twisting trails with 6–9 blocks of pure reactive logic.',
      learningObjective: 'Maximise behavioural generality with minimal conditional blocks.',
      conceptsIntroduced: ['Controller elegance'],
      conceptsReinforced: ['Adaptive control', 'Algorithmic compression'],
      archetypes: ['autonomous_u_bend_patrol', 'dual_sensor_safari', 'adaptive_obstacle_loop'],
      targetDifficultyRange: [75, 82],
    },
    {
      title: 'Sensor Safari Mastery Trials',
      summary: 'Build fully autonomous multi-sensor rovers for complex safari trails.',
      learningObjective: 'Demonstrate independent mastery of branching sensors and reactive loops.',
      conceptsIntroduced: ['Autonomous logic mastery'],
      conceptsReinforced: ['Reactive state machines', 'Branch priority', 'Controller elegance'],
      archetypes: ['dual_sensor_safari', 'branching_corridor_navigator', 'adaptive_obstacle_loop'],
      targetDifficultyRange: [77, 84],
    },
  ],

  // WORLD 7: VARIABLE CITY (Advanced 64 → Expert 84)
  7: [
    {
      title: 'Counter Setup & Variable Loops',
      summary: 'Initialize a counter variable and drive Repeat Counter across orbital decks.',
      learningObjective: 'Store numeric state in a variable to control loop iteration counts.',
      conceptsIntroduced: ['Variables', 'Counter initialization', 'Counter-controlled loops'],
      conceptsReinforced: ['Counted loops'],
      archetypes: ['counter_bridge_sprint', 'growing_spiral_counter', 'counter_step_accumulator'],
      targetDifficultyRange: [62, 71],
    },
    {
      title: 'Growing Spiral Counters',
      summary: 'Increment a counter after each turn to walk expanding corridors (1, 2, 3, 4...).',
      learningObjective: 'Mutate a counter inside a loop to generate arithmetic step progressions.',
      conceptsIntroduced: ['Counter increment', 'Dynamic iteration'],
      conceptsReinforced: ['Variables', 'Nested loops'],
      archetypes: ['growing_spiral_counter', 'shrinking_corridor_counter', 'counter_bridge_sprint'],
      targetDifficultyRange: [65, 74],
    },
    {
      title: 'Shrinking Corridor Counters',
      summary: 'Decrement a counter each leg to spiral inward cleanly to the beacon.',
      learningObjective: 'Apply negative counter deltas to traverse contracting spiral routes.',
      conceptsIntroduced: ['Counter decrement', 'Inward convergence'],
      conceptsReinforced: ['Dynamic iteration'],
      archetypes: ['shrinking_corridor_counter', 'growing_spiral_counter', 'variable_collector_relay'],
      targetDifficultyRange: [67, 76],
    },
    {
      title: 'Step-Accumulator Bridges',
      summary: 'Update your counter by +2 or -2 across multi-leg orbital skyways.',
      learningObjective: 'Use non-unit counter strides to match uneven geometric intervals.',
      conceptsIntroduced: ['Variable strides', 'Accumulation'],
      conceptsReinforced: ['Counter increment', 'Counter decrement'],
      archetypes: ['counter_step_accumulator', 'growing_spiral_counter', 'shrinking_corridor_counter'],
      targetDifficultyRange: [69, 78],
    },
    {
      title: 'Variable Collector Relays',
      summary: 'Combine counter-driven runs with crystal harvesting and hazard jumps.',
      learningObjective: 'Coordinate variable-length loop legs with collectible and obstacle placement.',
      conceptsIntroduced: ['Stateful variable relays'],
      conceptsReinforced: ['Accumulation', 'Hazard jumping'],
      archetypes: ['variable_collector_relay', 'counter_step_accumulator', 'dynamic_counter_labyrinth'],
      targetDifficultyRange: [71, 79],
    },
    {
      title: 'Reset-and-Reuse Variables',
      summary: 'Reassign the counter mid-program to govern two distinct movement phases.',
      learningObjective: 'Reinitialize variables between phases to reuse counter-driven logic.',
      conceptsIntroduced: ['Variable reinitialization'],
      conceptsReinforced: ['Stateful variable relays', 'Sequential loop chaining'],
      archetypes: ['counter_bridge_sprint', 'variable_collector_relay', 'counter_step_accumulator'],
      targetDifficultyRange: [73, 81],
    },
    {
      title: 'Dynamic Counter Labyrinths',
      summary: 'Navigate escalating city sectors with switches, keys, and dynamic counters.',
      learningObjective: 'Integrate variable-controlled repetition with switches and locked gates.',
      conceptsIntroduced: ['Variable-state integration'],
      conceptsReinforced: ['Switch-bridge preconditions', 'Variable strides'],
      archetypes: ['dynamic_counter_labyrinth', 'growing_spiral_counter', 'variable_collector_relay'],
      targetDifficultyRange: [75, 82],
    },
    {
      title: 'Counter-Controlled Precision Runs',
      summary: 'Hit exact step and block budgets using compact counter mutation loops.',
      learningObjective: 'Optimise variable-driven loops to minimise instruction count.',
      conceptsIntroduced: ['Variable optimisation'],
      conceptsReinforced: ['Algorithmic compression', 'Inward convergence'],
      archetypes: ['shrinking_corridor_counter', 'counter_step_accumulator', 'dynamic_counter_labyrinth'],
      targetDifficultyRange: [76, 83],
    },
    {
      title: 'Multi-Phase Orbital Spirals',
      summary: 'Expand outward and contract inward across large orbital grids.',
      learningObjective: 'Manage bidirectional counter changes within one continuous algorithm.',
      conceptsIntroduced: ['Bidirectional state tracking'],
      conceptsReinforced: ['Variable reinitialization', 'Variable-state integration'],
      archetypes: ['dynamic_counter_labyrinth', 'growing_spiral_counter', 'shrinking_corridor_counter'],
      targetDifficultyRange: [78, 85],
    },
    {
      title: 'Variable City Mastery Trials',
      summary: 'Design variable-controlled algorithms for demanding orbital missions.',
      learningObjective: 'Demonstrate independent mastery of variables, counters, and dynamic loops.',
      conceptsIntroduced: ['Variable mastery'],
      conceptsReinforced: ['Bidirectional state tracking', 'Variable optimisation'],
      archetypes: ['dynamic_counter_labyrinth', 'variable_collector_relay', 'counter_step_accumulator'],
      targetDifficultyRange: [80, 86],
    },
  ],

  // WORLD 8: FUNCTION FACTORY (Expert 72 → Master 89)
  8: [
    {
      title: 'Defining Reusable Procedures',
      summary: 'Encapsulate a repeated factory routine in Define Function and call it twice.',
      learningObjective: 'Abstract repeated multi-step behaviors into named reusable functions.',
      conceptsIntroduced: ['Functions', 'Procedural abstraction'],
      conceptsReinforced: ['Problem decomposition'],
      archetypes: ['reusable_segment_function', 'delivery_bay_procedure', 'stair_subroutine_loop'],
      targetDifficultyRange: [70, 78],
    },
    {
      title: 'Functions Inside Loops',
      summary: 'Invoke a clean custom subroutine repeatedly inside a counted Repeat block.',
      learningObjective: 'Compose functions with counted loops for concise modular code.',
      conceptsIntroduced: ['Loop-function composition'],
      conceptsReinforced: ['Functions', 'Counted loops'],
      archetypes: ['stair_subroutine_loop', 'reusable_segment_function', 'hazard_clear_subroutine'],
      targetDifficultyRange: [73, 81],
    },
    {
      title: 'Delivery Bay Procedures',
      summary: 'Build a bay-visit procedure to enter, harvest, and return along assembly lanes.',
      learningObjective: 'Design invariant-preserving subroutines that restore position and heading.',
      conceptsIntroduced: ['Subroutine invariants'],
      conceptsReinforced: ['Sub-pattern return symmetry', 'Procedural abstraction'],
      archetypes: ['delivery_bay_procedure', 'stair_subroutine_loop', 'modular_factory_pipeline'],
      targetDifficultyRange: [75, 83],
    },
    {
      title: 'Hazard-Clearing Subroutines',
      summary: 'Package jump-and-step obstacle maneuvers into a reusable safety routine.',
      learningObjective: 'Modularize multi-action hazard maneuvers for repeated deployment.',
      conceptsIntroduced: ['Action-bundle abstraction'],
      conceptsReinforced: ['Hazard jumping', 'Loop-function composition'],
      archetypes: ['hazard_clear_subroutine', 'reusable_segment_function', 'delivery_bay_procedure'],
      targetDifficultyRange: [77, 84],
    },
    {
      title: 'Sensor-Driven Function Modules',
      summary: 'Embed conditional path and object checks inside a reusable procedure.',
      learningObjective: 'Encapsulate conditional sensing logic inside modular functions.',
      conceptsIntroduced: ['Conditional functions'],
      conceptsReinforced: ['If/else branching', 'Object sensing'],
      archetypes: ['sensor_function_module', 'delivery_bay_procedure', 'modular_factory_pipeline'],
      targetDifficultyRange: [79, 86],
    },
    {
      title: 'Switch & Gate Factory Subroutines',
      summary: 'Combine modular routines with bridge switches and key-gated bays.',
      learningObjective: 'Integrate reusable procedures with environmental state preconditions.',
      conceptsIntroduced: ['Stateful procedures'],
      conceptsReinforced: ['Switch-bridge preconditions', 'Subroutine invariants'],
      archetypes: ['modular_factory_pipeline', 'hazard_clear_subroutine', 'sensor_function_module'],
      targetDifficultyRange: [80, 87],
    },
    {
      title: 'Counter-Driven Function Calls',
      summary: 'Call a procedure inside a counter-controlled loop across escalating stations.',
      learningObjective: 'Unite variables and functions for dynamic modular execution.',
      conceptsIntroduced: ['Variable-function integration'],
      conceptsReinforced: ['Counter-controlled loops', 'Loop-function composition'],
      archetypes: ['modular_factory_pipeline', 'stair_subroutine_loop', 'sensor_function_module'],
      targetDifficultyRange: [82, 88],
    },
    {
      title: 'Zero-Duplication Refactoring',
      summary: 'Meet strict block ceilings by factoring out every recurring instruction group.',
      learningObjective: 'Eliminate structural duplication using clean modular decomposition.',
      conceptsIntroduced: ['DRY refactoring'],
      conceptsReinforced: ['Algorithmic compression', 'Procedural abstraction'],
      archetypes: ['delivery_bay_procedure', 'hazard_clear_subroutine', 'reusable_segment_function'],
      targetDifficultyRange: [83, 89],
    },
    {
      title: 'Multi-Stage Assembly Pipelines',
      summary: 'Orchestrate repeated modular phases across large 12×12 factory floors.',
      learningObjective: 'Architect end-to-end modular algorithms across multi-zone layouts.',
      conceptsIntroduced: ['Modular architecture'],
      conceptsReinforced: ['Stateful procedures', 'Conditional functions'],
      archetypes: ['modular_factory_pipeline', 'sensor_function_module', 'delivery_bay_procedure'],
      targetDifficultyRange: [85, 91],
    },
    {
      title: 'Function Factory Mastery Trials',
      summary: 'Independently identify abstractions and build clean modular solutions.',
      learningObjective: 'Demonstrate independent mastery of functional decomposition and reuse.',
      conceptsIntroduced: ['Abstraction mastery'],
      conceptsReinforced: ['Modular architecture', 'DRY refactoring', 'Variable-function integration'],
      archetypes: ['modular_factory_pipeline', 'sensor_function_module', 'stair_subroutine_loop'],
      targetDifficultyRange: [86, 92],
    },
  ],

  // WORLD 9: DEBUGGING DISTRICT (Expert 74 → Master 93)
  9: [
    {
      title: 'Execution Tracing & Turn Repairs',
      summary: 'Run broken starter programs, trace the divergence point, and repair faulty turns.',
      learningObjective: 'Use step-by-step execution tracing to isolate directional logic faults.',
      conceptsIntroduced: ['Debugging', 'Execution tracing', 'Fault isolation'],
      conceptsReinforced: ['Orientation', 'Sequencing'],
      archetypes: ['debug_wrong_turn', 'debug_off_by_one_loop', 'debug_precondition_order'],
      targetDifficultyRange: [70, 79],
    },
    {
      title: 'Off-by-One Loop Boundary Repairs',
      summary: 'Diagnose loop counts that stop short or overshoot into walls and water.',
      learningObjective: 'Identify and correct off-by-one iteration errors in counted loops.',
      conceptsIntroduced: ['Off-by-one diagnosis'],
      conceptsReinforced: ['Loop bounds', 'Execution tracing'],
      archetypes: ['debug_off_by_one_loop', 'debug_wrong_turn', 'debug_counter_drift'],
      targetDifficultyRange: [74, 82],
    },
    {
      title: 'Precondition & State-Order Bugs',
      summary: 'Fix programs that cross bridges before switches or reach doors before keys.',
      learningObjective: 'Detect and reorder violated state preconditions in existing code.',
      conceptsIntroduced: ['Precondition debugging'],
      conceptsReinforced: ['Switch-bridge preconditions', 'Key-door dependency'],
      archetypes: ['debug_precondition_order', 'debug_wrong_turn', 'debug_swapped_conditional'],
      targetDifficultyRange: [76, 84],
    },
    {
      title: 'Faulty Conditional & Sensor Logic',
      summary: 'Repair inverted If/Else branches and misplaced sensor checks.',
      learningObjective: 'Debug inverted boolean branches and faulty reactive loop logic.',
      conceptsIntroduced: ['Branch fault repair'],
      conceptsReinforced: ['If/else branching', 'Object sensing'],
      archetypes: ['debug_swapped_conditional', 'debug_precondition_order', 'debug_multi_fault_trace'],
      targetDifficultyRange: [79, 86],
    },
    {
      title: 'Counter Drift & Variable Bugs',
      summary: 'Trace incorrect initial values and inverted counter deltas in spiral runs.',
      learningObjective: 'Locate and fix variable initialization and update-sign defects.',
      conceptsIntroduced: ['State-drift debugging'],
      conceptsReinforced: ['Variables', 'Dynamic iteration'],
      archetypes: ['debug_counter_drift', 'debug_off_by_one_loop', 'debug_multi_fault_trace'],
      targetDifficultyRange: [81, 88],
    },
    {
      title: 'Dual-Fault Sequence & Loop Repairs',
      summary: 'Identify and fix two interacting faults across turns and loop iterations.',
      learningObjective: 'Resolve multiple interacting defects where fixing one exposes the next.',
      conceptsIntroduced: ['Multi-fault debugging'],
      conceptsReinforced: ['Off-by-one diagnosis', 'Fault isolation'],
      archetypes: ['debug_multi_fault_trace', 'debug_off_by_one_loop', 'debug_wrong_turn'],
      targetDifficultyRange: [83, 89],
    },
    {
      title: 'Broken Subroutine & Modular Bugs',
      summary: 'Trace bugs hidden inside function bodies that amplify across repeated calls.',
      learningObjective: 'Diagnose defects inside reusable procedures called multiple times.',
      conceptsIntroduced: ['Subroutine debugging'],
      conceptsReinforced: ['Functions', 'Multi-fault debugging'],
      archetypes: ['debug_multi_fault_trace', 'debug_swapped_conditional', 'debug_counter_drift'],
      targetDifficultyRange: [85, 91],
    },
    {
      title: 'Dead-Code Cleanup & Optimisation',
      summary: 'Trim redundant instructions and fix logic so programs pass tight block limits.',
      learningObjective: 'Eliminate redundant instructions while preserving and repairing correctness.',
      conceptsIntroduced: ['Code optimisation debugging'],
      conceptsReinforced: ['Instruction budgets', 'DRY refactoring'],
      archetypes: ['debug_off_by_one_loop', 'debug_counter_drift', 'debug_precondition_order'],
      targetDifficultyRange: [86, 92],
    },
    {
      title: 'Multi-System Trace Diagnostics',
      summary: 'Untangle interacting switch, sensor, counter, and turn bugs in complex arenas.',
      learningObjective: 'Systematically debug compound multi-mechanic programs.',
      conceptsIntroduced: ['Systemic fault analysis'],
      conceptsReinforced: ['Precondition debugging', 'Branch fault repair', 'State-drift debugging'],
      archetypes: ['debug_multi_fault_trace', 'debug_swapped_conditional', 'debug_precondition_order'],
      targetDifficultyRange: [88, 94],
    },
    {
      title: 'Debugging District Mastery Trials',
      summary: 'Repair subtle multi-fault programs under tight constraints with minimal hints.',
      learningObjective: 'Demonstrate independent mastery of program analysis, debugging, and optimisation.',
      conceptsIntroduced: ['Debugging mastery'],
      conceptsReinforced: ['Systemic fault analysis', 'Code optimisation debugging'],
      archetypes: ['debug_multi_fault_trace', 'debug_counter_drift', 'debug_swapped_conditional'],
      targetDifficultyRange: [89, 95],
    },
  ],

  // WORLD 10: CREATOR UNIVERSE (Master 84 → Legendary 95–100)
  10: [
    {
      title: 'Switch, Bridge & Vault Systems',
      summary: 'Unite switches, raised bridges, color-coded keys, and locked vaults.',
      learningObjective: 'Orchestrate coupled switch, bridge, key, and door state machines.',
      conceptsIntroduced: ['Multi-system integration', 'State machines'],
      conceptsReinforced: ['Switch-bridge preconditions', 'Multi-key matching'],
      archetypes: ['capstone_switch_key_vault', 'capstone_loop_jump_relay', 'capstone_autonomous_harvester'],
      targetDifficultyRange: [84, 91],
    },
    {
      title: 'Loop & Jump Gauntlet Capstones',
      summary: 'Combine nested loops, hurdle jumps, switches, and tight block budgets.',
      learningObjective: 'Integrate nested repetition with hazard jumps and environmental triggers.',
      conceptsIntroduced: ['Compound algorithmic control'],
      conceptsReinforced: ['Nested hazard patterns', 'Loop optimisation'],
      archetypes: ['capstone_loop_jump_relay', 'capstone_switch_key_vault', 'capstone_counter_function_grid'],
      targetDifficultyRange: [86, 92],
    },
    {
      title: 'Autonomous Sensor & Harvest Systems',
      summary: 'Build reactive If/Else rovers that harvest, trigger switches, and unlock vaults.',
      learningObjective: 'Architect autonomous multi-sensor algorithms in complex branching arenas.',
      conceptsIntroduced: ['Autonomous system synthesis'],
      conceptsReinforced: ['Reactive state machines', 'Decision trees'],
      archetypes: ['capstone_autonomous_harvester', 'capstone_switch_key_vault', 'capstone_debug_mastery'],
      targetDifficultyRange: [88, 94],
    },
    {
      title: 'Variable + Function Architecture',
      summary: 'Drive reusable subroutines with dynamic counters across expanding orbital grids.',
      learningObjective: 'Combine variables, dynamic counter loops, and procedural abstraction.',
      conceptsIntroduced: ['Parametric modular design'],
      conceptsReinforced: ['Variable-function integration', 'Modular architecture'],
      archetypes: ['capstone_counter_function_grid', 'capstone_loop_jump_relay', 'capstone_grand_algorithm'],
      targetDifficultyRange: [89, 95],
    },
    {
      title: 'Capstone Fault-Recovery Missions',
      summary: 'Diagnose and repair multi-fault programs across switches, loops, and sensors.',
      learningObjective: 'Debug and optimise complex multi-paradigm starter programs under pressure.',
      conceptsIntroduced: ['Capstone diagnostics'],
      conceptsReinforced: ['Systemic fault analysis', 'Multi-system integration'],
      archetypes: ['capstone_debug_mastery', 'capstone_autonomous_harvester', 'capstone_switch_key_vault'],
      targetDifficultyRange: [90, 96],
    },
    {
      title: 'Multi-Vault Orbital Expeditions',
      summary: 'Crack dual-key vaults with switches, hazards, functions, and tight budgets.',
      learningObjective: 'Plan long-horizon multi-stage algorithms balancing state and efficiency.',
      conceptsIntroduced: ['Long-horizon planning'],
      conceptsReinforced: ['Multi-key matching', 'Parametric modular design'],
      archetypes: ['capstone_switch_key_vault', 'capstone_counter_function_grid', 'capstone_grand_algorithm'],
      targetDifficultyRange: [91, 97],
    },
    {
      title: 'Autonomous Factory Relays',
      summary: 'Combine sensor-driven functions, explicit collection, and dynamic branching.',
      learningObjective: 'Build reusable reactive modules that adapt to multi-room topologies.',
      conceptsIntroduced: ['Modular autonomy'],
      conceptsReinforced: ['Autonomous system synthesis', 'Conditional functions'],
      archetypes: ['capstone_autonomous_harvester', 'capstone_counter_function_grid', 'capstone_grand_algorithm'],
      targetDifficultyRange: [92, 97],
    },
    {
      title: 'Grand Algorithmic Synthesis',
      summary: 'Unite variables, functions, sensors, switches, keys, and jumps in one mission.',
      learningObjective: 'Synthesize five or more programming paradigms in a single compact solution.',
      conceptsIntroduced: ['Full-curriculum synthesis'],
      conceptsReinforced: ['Long-horizon planning', 'Modular autonomy'],
      archetypes: ['capstone_grand_algorithm', 'capstone_debug_mastery', 'capstone_counter_function_grid'],
      targetDifficultyRange: [94, 98],
    },
    {
      title: 'Creator Trials: Extreme Optimisation',
      summary: 'Conquer extreme multi-mechanic arenas with zero wasted instructions.',
      learningObjective: 'Design near-optimal algorithms combining abstraction, state, and debugging.',
      conceptsIntroduced: ['Extreme algorithmic optimisation'],
      conceptsReinforced: ['Full-curriculum synthesis', 'Capstone diagnostics'],
      archetypes: ['capstone_grand_algorithm', 'capstone_debug_mastery', 'capstone_loop_jump_relay'],
      targetDifficultyRange: [95, 99],
    },
    {
      title: 'Creator Universe Grand Finale',
      summary: 'Ultimate legendary capstones testing every skill across the entire Coding Lab.',
      learningObjective: 'Demonstrate legendary computational thinking across all ten worlds of programming.',
      conceptsIntroduced: ['Legendary mastery'],
      conceptsReinforced: ['Full-curriculum synthesis', 'Extreme algorithmic optimisation'],
      archetypes: ['capstone_grand_algorithm', 'capstone_debug_mastery', 'capstone_counter_function_grid'],
      targetDifficultyRange: [95, 100],
    },
  ],
};

interface WorldPedagogyProfile {
  domainLabel: string;
  coreApplications: string[];
  expeditionApplications: string[];
  expeditionNewConcepts: string[][];
  expeditionTransferVerbs: string[];
  masteryApplications: string[];
  masteryNewConcepts: string[][];
  masteryEngineeringVerbs: string[];
  actBlueprints: Array<{
    title: string;
    educationalFocus: string;
    learningObjective: string;
    practicalApplication: string;
    summary: string;
  }>;
}

const WORLD_PEDAGOGY_PROFILES: Record<number, WorldPedagogyProfile> = {
  1: {
    domainLabel: 'Sequential Terrace Routing',
    coreApplications: [
      'Direct garden walkway navigation',
      'Four-heading courtyard corner turns',
      'Ordered crystal trail harvesting',
      'Measured step-parameter walkway sprints',
      'Branching garden dead-end elimination',
      'Multi-bend walled terrace traversal',
      'Dual-crystal circuit economy',
      'Block-budgeted garden corridors',
      'Independent multi-junction courtyard runs',
      'Launchpad sequential capstone trials',
    ],
    expeditionApplications: [
      'Unfamiliar rotated sky-terrace surveys',
      'Cross-heading reverse-entry garden routes',
      'Split-terrace multi-crystal courier dispatch',
      'Compressed step-ratio relay corridors',
      'Asymmetric decoy-branch pruning trials',
      'Elevated multi-turn bridge inspections',
      'Minimum-turn dual-objective supply runs',
      'Tight-budget terrace path refactoring',
      'Unmarked multi-intersection compass routes',
      'Integrated expedition launchpad relay',
    ],
    expeditionNewConcepts: [
      ['Rotated frame sequencing', 'Spatial mental rotation'],
      ['Reverse-heading reorientation'],
      ['Multi-stop route sequencing'],
      ['Step-to-turn trade-offs'],
      ['Branch lookahead pruning'],
      ['Compound terrace decomposition'],
      ['Waypoint order optimisation'],
      ['Strict budget refactoring'],
      ['Unassisted junction navigation'],
      ['Expedition sequential transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer step-by-step command sequencing onto unfamiliar rotated terrace maps with reduced scaffolding',
      'Apply relative turn tracking from unexpected reverse starting headings across tighter corridors',
      'Combine ordered crystal harvesting with multi-stop waypoint planning under stricter block budgets',
      'Compress extended straightaways and multi-turn segments into balanced parameterized step chains',
      'Prune asymmetric decoy branches through forward lookahead before committing to a route',
      'Decompose compound elevated terraces into verified sub-routes without step-by-step hints',
      'Balance waypoint collection ordering against turn overhead across split-terrace layouts',
      'Refactor verbose sequential paths into tight instruction-budgeted terrace programs',
      'Navigate dense unmarked intersections independently by combining heading memory and pruning',
      'Execute an end-to-end Expedition terrace dispatch combining orientation, compression, and collection',
    ],
    masteryApplications: [
      'Minimal-instruction launchpad blueprint audit',
      'Zero-waste 360-degree orientation recovery',
      'Multi-crystal shortest-tour garden logistics',
      'Optimal move-steps compression engineering',
      'Adversarial dead-end maze pruning',
      'Deep multi-stage terrace architecture',
      'Constraint-bound dual-harvest scheduling',
      'Hard-cap instruction budget engineering',
      'Autonomous blind-heading courtyard planning',
      'Launchpad Grand Showcase autonomous routing project',
    ],
    masteryNewConcepts: [
      ['Optimal sequence verification'],
      ['Heading-invariant planning'],
      ['Shortest-tour route design'],
      ['Minimal-block compression bounds'],
      ['Adversarial decoy resistance'],
      ['Multi-stage route synthesis'],
      ['Pareto step-block trade-offs'],
      ['Zero-redundancy sequencing'],
      ['Autonomous spatial modelling'],
      ['Launchpad engineering mastery'],
    ],
    masteryEngineeringVerbs: [
      'Audit and minimise sequential command chains to achieve zero wasted moves on complex launchpads',
      'Engineer heading-invariant turn plans that recover cleanly from any non-standard compass orientation',
      'Synthesize shortest-tour collection routes ordering multiple crystals under strict step ceilings',
      'Prove minimal block counts by pairing parameterized steps with exact turn alignment',
      'Solve adversarial multi-junction mazes containing deceptive dead-end branches independently',
      'Architect multi-stage terrace plans decomposing six or more turns into error-free sequences',
      'Optimise step-versus-block trade-offs across asymmetric multi-objective courtyard grids',
      'Deliver zero-redundancy sequential solutions hitting exact hard-cap instruction limits',
      'Model complex multi-junction courtyards mentally before executing a single-pass solution',
      'Complete the Launchpad World Showcase by independently synthesising all sequential routing skills',
    ],
    actBlueprints: [
      {
        title: 'Act 1: First Steps & Commands',
        educationalFocus: 'Foundational execution order, local turns, and crystal collection',
        learningObjective: 'Build reliable mental models of top-to-bottom execution, relative turns, and ordered collection.',
        practicalApplication: 'Guided launchpad walkways and early crystal trails.',
        summary: 'Introduce sequential execution, four-heading turns, crystal collection, and parameterized step counting.',
      },
      {
        title: 'Act 2: Turns & Crystal Trails',
        educationalFocus: 'Route selection, multi-bend decomposition, and early Expedition transfer',
        learningObjective: 'Decompose multi-turn terraces, eliminate dead ends, and transition into rotated Expedition maps.',
        practicalApplication: 'Branching garden terraces and tight-budget launchpad circuits.',
        summary: 'Advance from guided garden circuits into independent route selection and early Expedition transfer.',
      },
      {
        title: 'Act 3: Step Compression & Detours',
        educationalFocus: 'Expedition-tier compression, waypoint trade-offs, and reduced guidance',
        learningObjective: 'Apply sequential planning under unfamiliar orientations, split objectives, and tighter block limits.',
        practicalApplication: 'Split-terrace courier relays and compressed walkway sprints.',
        summary: 'Transfer sequential fluency to rotated Expedition maps with minimal hints and stricter step economy.',
      },
      {
        title: 'Act 4: Terrace Route Planning',
        educationalFocus: 'Late Expedition pruning into Mastery-tier optimal sequencing',
        learningObjective: 'Eliminate adversarial dead ends and verify minimal-instruction multi-stage routes.',
        practicalApplication: 'Unmarked multi-intersection courtyards and optimal-tour audits.',
        summary: 'Bridge complex Expedition pruning with Mastery-level shortest-tour and zero-waste planning.',
      },
      {
        title: 'Act 5: Launchpad Mastery Showcase',
        educationalFocus: 'Autonomous multi-stage synthesis and zero-redundancy execution',
        learningObjective: 'Independently architect and verify optimal sequential algorithms across complex terraces.',
        practicalApplication: 'End-to-end Launchpad World Showcase autonomous routing.',
        summary: 'Synthesize every sequential, orientation, and compression skill in the Launchpad Showcase.',
      },
    ],
  },
  2: {
    domainLabel: 'Skybound Canopy Rescue & Directional Logic',
    coreApplications: [
      'Canopy takeoff and heading alignment',
      'Twig pickup before nest delivery prerequisites',
      'River-gap swoop and flight navigation',
      'Mid-flight twig and chick harvesting',
      'Multi-item canopy sanctuary supply',
      'Combined river crossing and rescue routing',
      'Optimal canopy return corridors',
      'Multi-stop chick and twig rescue loops',
      'Constrained-budget wind-ridge flights',
      'Skybound sanctuary foundation mastery',
    ],
    expeditionApplications: [
      'Crosswind multi-heading canopy launches',
      'Chained branch-and-nest dependency deliveries',
      'High-canopy river swoop corridors',
      'Staggered island chick extraction runs',
      'Dual-resource twig-and-chick priority sorting',
      'Storm-ridge obstacle and sanctuary routing',
      'Detour-free canopy glide optimisation',
      'Three-stop archipelago rescue scheduling',
      'Tight-budget high-altitude rescue drops',
      'Expedition canopy sanctuary relay',
    ],
    expeditionNewConcepts: [
      ['Cross-heading flight vectors'],
      ['Chained delivery dependencies'],
      ['Aerial obstacle clearance'],
      ['Mid-route payload staging'],
      ['Dual-resource rescue prioritisation'],
      ['Terrain-aware canopy routing'],
      ['Return-path flight economy'],
      ['Multi-island rescue scheduling'],
      ['Tight-budget aerial planning'],
      ['Expedition rescue transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer heading alignment to unfamiliar multi-axis canopy launch points with reduced guidance',
      'Apply pickup-before-delivery dependencies across multi-island sanctuaries combining World 1 sequencing',
      'Combine directional turns with aerial clearance across wide river corridors under tighter limits',
      'Stage mid-flight twig and chick payloads along staggered canopy perches without backtracking',
      'Prioritise dual rescue objectives (twigs and chicks) across branching river basins',
      'Integrate hazard avoidance and sanctuary delivery rules across storm-ridge layouts',
      'Eliminate wasteful aerial detours when planning outbound and return sanctuary flights',
      'Schedule multi-island supply pickups in optimal order under strict step budgets',
      'Construct compact aerial navigation routines across constrained canopy corridors',
      'Complete an integrated Expedition rescue dispatch spanning heading, swooping, and nest delivery',
    ],
    masteryApplications: [
      'Zero-backtrack 360-degree canopy navigation',
      'Complex multi-dependency sanctuary logistics',
      'Precision multi-hazard aerial slalom',
      'Autonomous multi-chick rescue optimisation',
      'Resource-constrained twin-sanctuary routing',
      'End-to-end storm-ridge emergency extraction',
      'Shortest-flight return-loop engineering',
      'High-density canopy supply orchestration',
      'Hard-cap minimal-block flight planning',
      'Skybound Sanctuary World Showcase rescue project',
    ],
    masteryNewConcepts: [
      ['Zero-backtrack aerial routing'],
      ['Dependency-graph delivery planning'],
      ['High-precision aerial clearance'],
      ['Autonomous rescue sequencing'],
      ['Multi-payload priority optimisation'],
      ['Storm-ridge resilience planning'],
      ['Optimal round-trip flight geometry'],
      ['Complex rescue orchestration'],
      ['Minimal-block flight engineering'],
      ['Skybound navigation mastery'],
    ],
    masteryEngineeringVerbs: [
      'Engineer zero-backtrack directional flight paths from arbitrary canopy compass headings',
      'Resolve multi-step pickup and nest delivery dependency chains independently',
      'Navigate dense multi-hazard river corridors with exact landing and clearance geometry',
      'Optimise multi-chick extraction sequences to minimise total flight steps and turns',
      'Balance competing twig and chick payloads across asymmetric river archipelagos',
      'Design storm-resilient rescue plans combining terrain clearance and strict preconditions',
      'Verify round-trip flight economy from takeoff through collection to final nest touchdown',
      'Orchestrate high-density multi-island rescues under tight instruction and step caps',
      'Refactor complex directional rescue plans into minimal-block flight algorithms',
      'Lead the Skybound Sanctuary Showcase by independently planning an end-to-end multi-stage rescue',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Canopy Takeoff & Swoops',
        educationalFocus: 'Compass orientation, swoop collection, and nest delivery prerequisites',
        learningObjective: 'Master directional headings and ordered pickup-to-nest delivery across sunlit canopies.',
        practicalApplication: 'Early canopy flights collecting twigs and guiding Sky Bird home.',
        summary: 'Introduce directional flight alignment, swoop pickups, and core nest delivery dependencies.',
      },
      {
        title: 'Act 2: Winding River Rescues',
        educationalFocus: 'Multi-objective river routing and transition into Expedition flights',
        learningObjective: 'Combine obstacle avoidance with multi-item sanctuary deliveries across winding rivers.',
        practicalApplication: 'Multi-island river rescues with competing twig and chick waypoints.',
        summary: 'Build fluency coordinating multi-stop rescues before stepping into Expedition crosswind routes.',
      },
      {
        title: 'Act 3: Multi-Twig Nest Building',
        educationalFocus: 'Expedition-tier payload staging, return economy, and reduced guidance',
        learningObjective: 'Transfer directional navigation into unfamiliar river basins with tighter budgets.',
        practicalApplication: 'Staggered archipelago supply runs and dual-resource prioritisation.',
        summary: 'Apply directional logic to multi-island Expedition rescues with minimal scaffolding.',
      },
      {
        title: 'Act 4: Storm-Ridge Chick Rescue',
        educationalFocus: 'Late Expedition scheduling into Mastery-tier zero-backtrack engineering',
        learningObjective: 'Solve complex storm-ridge dependencies and optimise round-trip rescue geometry.',
        practicalApplication: 'High-stakes storm-ridge emergency extractions under tight step caps.',
        summary: 'Transition from Expedition scheduling into independent Mastery-tier flight optimisation.',
      },
      {
        title: 'Act 5: Skybound Sanctuary Finale',
        educationalFocus: 'Autonomous multi-stage rescue orchestration and minimal-block execution',
        learningObjective: 'Independently orchestrate complete multi-payload sanctuary rescues with optimal flight plans.',
        practicalApplication: 'Skybound Sanctuary World Showcase rescue project.',
        summary: 'Synthesize directional navigation, payload dependency ordering, and flight economy.',
      },
    ],
  },
  3: {
    domainLabel: 'Orbital Flight Loops, Altitude & Fuel Management',
    coreApplications: [
      'Repeated thrust orbital launch tracks',
      'Staircase asteroid-belt steering loops',
      'Periodic fuel-cell and boost-ring cycles',
      'Goal-bound orbital cruising loops',
      'Multi-leg sector patrol circuits',
      'Exact pre- and post-loop docking alignment',
      'Multi-segment booster relay corridors',
      'Compact orbital fuel-loop compression',
      'Integrated asteroid, fuel, and altitude loops',
      'Rocket Frontier foundation docking trials',
    ],
    expeditionApplications: [
      'Long-haul deep-space thrust economy runs',
      'Diagonal asteroid-slalom loop bodies',
      'Fuel-constrained boost-ring chain trajectories',
      'Variable-distance orbital docking approaches',
      'Multi-band altitude shift patrol circuits',
      'Zero-overshoot docking pad calibration',
      'Chained twin-loop interplanetary transfers',
      'Low-fuel loop refactoring under strict budgets',
      'Dense asteroid-and-fuel integrated sorties',
      'Expedition deep-space orbital relay',
    ],
    expeditionNewConcepts: [
      ['Fuel-aware loop sizing'],
      ['Multi-axis flight loop bodies'],
      ['Boost-chain cadence planning'],
      ['Adaptive docking termination'],
      ['Altitude-synchronised patrols'],
      ['Zero-overshoot loop framing'],
      ['Chained orbital transfer loops'],
      ['Fuel-and-block dual compression'],
      ['Hazard-coupled flight iteration'],
      ['Expedition orbital transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer counted loops to fuel-limited deep-space corridors combining directional turns from World 2',
      'Apply multi-block steering loop bodies across unfamiliar diagonal asteroid belts',
      'Combine fuel-cell harvesting and boost-ring cadence inside compact repeating flight cycles',
      'Adapt loop termination and altitude shifts to variable-length orbital docking approaches',
      'Synchronise altitude band changes with multi-leg patrol loops under reduced guidance',
      'Calibrate exact setup, loop, and landing steps to prevent fuel exhaustion or docking overshoot',
      'Chain two distinct orbital loops separated by mid-course steering and altitude maneuvers',
      'Refactor verbose flight scripts to satisfy simultaneous fuel and block-budget constraints',
      'Integrate asteroid avoidance, refueling, and counted repetition across dense star sectors',
      'Complete an Expedition orbital relay uniting thrust loops, altitude control, and docking precision',
    ],
    masteryApplications: [
      'Minimum-fuel orbital trajectory optimisation',
      'Autonomous multi-belt asteroid slalom design',
      'High-speed boost-ring chain engineering',
      'Fail-safe docking loop verification',
      'Three-band altitude patrol optimisation',
      'Boundary-exact orbital framing audits',
      'Multi-stage interplanetary relay synthesis',
      'Extreme fuel-and-block compression challenge',
      'Adversarial asteroid-field emergency docking',
      'Deep-Space Docking World Showcase flight project',
    ],
    masteryNewConcepts: [
      ['Minimum-fuel loop optimisation'],
      ['Multi-belt trajectory abstraction'],
      ['High-cadence boost engineering'],
      ['Boundary-safe loop verification'],
      ['Multi-altitude orbital synthesis'],
      ['Exact-bound framing proofs'],
      ['Multi-stage flight orchestration'],
      ['Pareto fuel-instruction optimisation'],
      ['Adversarial flight recovery'],
      ['Orbital iteration mastery'],
    ],
    masteryEngineeringVerbs: [
      'Optimise flight loop counts to guarantee minimum fuel consumption across long star sectors',
      'Abstract irregular multi-belt asteroid corridors into clean, reusable steering loop bodies',
      'Engineer high-cadence boost and refuel loops that preserve safety margins at every tick',
      'Verify loop termination and landing altitude invariants independently without hints',
      'Synthesize multi-altitude orbital circuits balancing thrust, steering, and fuel recovery',
      'Audit pre-loop, loop-body, and landing-pad boundaries to eliminate off-by-one flight faults',
      'Orchestrate multi-stage interplanetary loop chains across complex starfield topologies',
      'Compress flight programs to minimal block counts while maintaining strict fuel budgets',
      'Navigate dense adversarial asteroid corridors combining loops, refueling, and altitude shifts',
      'Deliver the Rocket Frontier World Showcase with an independently optimised orbital mission',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Orbital Ignition & Thrust',
        educationalFocus: 'Counted flight loops, basic steering, and fuel conservation',
        learningObjective: 'Replace repetitive thrust commands with counted loops across clear orbital lanes.',
        practicalApplication: 'Orbital launch corridors and early asteroid slalom tracks.',
        summary: 'Introduce counted repetition, multi-block flight loop bodies, and orbital fuel basics.',
      },
      {
        title: 'Act 2: Asteroid Slalom & Steering',
        educationalFocus: 'Periodic boost/fuel loops, framing precision, and early Expedition transfer',
        learningObjective: 'Combine steering, fuel cells, and loop boundaries across winding asteroid belts.',
        practicalApplication: 'Fuel-cell collection lanes and perimeter orbital patrols.',
        summary: 'Develop loop-boundary precision and bridge into fuel-constrained Expedition sorties.',
      },
      {
        title: 'Act 3: Altitude Bands & Refueling',
        educationalFocus: 'Expedition-tier altitude synchronisation and chained orbital loops',
        learningObjective: 'Transfer loop abstraction to multi-altitude refueling runs with reduced scaffolding.',
        practicalApplication: 'Multi-band altitude shifts and twin-loop interplanetary transfers.',
        summary: 'Combine altitude control, directional steering, and chained loops in unfamiliar sectors.',
      },
      {
        title: 'Act 4: Boost-Ring Relay Loops',
        educationalFocus: 'Late Expedition compression into Mastery-tier fuel & block optimisation',
        learningObjective: 'Optimise boost-ring relays under simultaneous fuel and strict block limits.',
        practicalApplication: 'High-speed boost-ring chains and zero-overshoot docking audits.',
        summary: 'Transition from Expedition compression into independent Mastery-level flight optimisation.',
      },
      {
        title: 'Act 5: Deep-Space Docking Mastery',
        educationalFocus: 'Autonomous multi-stage flight synthesis and precision orbital docking',
        learningObjective: 'Independently architect minimum-fuel, minimal-block orbital missions across dense fields.',
        practicalApplication: 'Rocket Frontier World Showcase deep-space docking project.',
        summary: 'Synthesize loops, fuel management, altitude control, and docking precision.',
      },
    ],
  },
  4: {
    domainLabel: 'Mosaic Patterns, Symmetry & Nested Loops',
    coreApplications: [
      'Nested 2D square mosaic borders',
      'Hierarchical stair-cluster tile patterns',
      'Alternating zig-zag colour bands',
      'Periodic jump-and-stamp island mosaics',
      'Repeating side-alcove brush patterns',
      'Hybrid framed mosaic canvases',
      'Multi-colour stateful mosaic grids',
      'High-compression nested mosaic loops',
      'Dual-pattern prism studio tapestries',
      'Pattern Planet foundation masterworks',
    ],
    expeditionApplications: [
      'Unfamiliar non-square rectangular mosaic frames',
      'Cross-axis mirrored stair tapestries',
      'Dual-palette alternating diamond weaves',
      'Gapped-grid skip-and-stamp symmetry boards',
      'Symmetric radial alcove crystal murals',
      'Irregular border plus nested-core mosaics',
      'Palette-switching multi-layer studio tiles',
      'Strict block-cap mosaic loop refactoring',
      'Compound dual-symmetry prism layouts',
      'Expedition prism gallery commission',
    ],
    expeditionNewConcepts: [
      ['Rectangular 2D loop parametrisation'],
      ['Mirrored hierarchical patterns'],
      ['Multi-palette alternating cycles'],
      ['Strided skip-stamp repetition'],
      ['Radial symmetry decomposition'],
      ['Border-core pattern separation'],
      ['Stateful brush-palette transitions'],
      ['Nested mosaic block refactoring'],
      ['Dual-symmetry tapestry composition'],
      ['Expedition pattern transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer nested loops from uniform squares to asymmetric rectangular mosaic grids',
      'Apply hierarchical pattern decomposition across mirrored vertical and horizontal axes',
      'Combine multi-colour brush switching with alternating directional symmetry in one loop',
      'Coordinate strided cursor moves and stamping across gapped mosaic boards under tighter limits',
      'Decompose radial alcove murals into compact inner and outer repetition cycles',
      'Separate non-repeating border setup from repeating inner mosaic cores without step hints',
      'Manage palette state transitions cleanly across multi-layer nested pattern loops',
      'Refactor verbose tile-by-tile stamping scripts into high-compression nested loops',
      'Compose two distinct symmetry rules on a single canvas within strict step limits',
      'Deliver an Expedition prism gallery mosaic combining mirror rules, palette shifts, and nesting',
    ],
    masteryApplications: [
      'Minimal-block geometric mosaic proofs',
      'Multi-tier fractal-like stair tapestries',
      'Complex multi-colour weave synthesis',
      'Precision strided symmetry engineering',
      'Autonomous multi-bay gallery restoration',
      'Asymmetric canvas pattern extraction',
      'Zero-overstamp multi-layer brush control',
      'Maximum compression-ratio mosaic challenge',
      'Multi-zone studio masterwork orchestration',
      'Prism Planet World Showcase tapestry project',
    ],
    masteryNewConcepts: [
      ['Minimal-nesting pattern proofs'],
      ['Multi-tier recursive geometry'],
      ['Complex multi-palette weaving'],
      ['Zero-overstamp cursor planning'],
      ['Autonomous symmetry inference'],
      ['Mixed irregular-regular extraction'],
      ['Brush-state invariant tracking'],
      ['Maximum algorithmic compression'],
      ['Multi-zone tapestry architecture'],
      ['Pattern abstraction mastery'],
    ],
    masteryEngineeringVerbs: [
      'Derive minimal nested-loop structures that generate dense 2D mosaics with zero redundant stamps',
      'Architect multi-tier hierarchical tapestries by nesting geometric sub-patterns cleanly',
      'Synthesize complex multi-palette weaves coordinating brush state, direction, and symmetry',
      'Engineer exact cursor stride geometry that lands cleanly on every target tile with zero waste',
      'Infer hidden symmetry axes independently on unfamiliar high-density mosaic canvases',
      'Extract maximal repeating sub-structures from irregular multi-zone studio blueprints',
      'Maintain strict brush-color and shape invariants across nested iteration boundaries',
      'Achieve peak step-to-block compression ratios under Mastery instruction ceilings',
      'Orchestrate multi-zone prism tapestries uniting mirror rules and compound nested loops',
      'Create the Prism Planet World Showcase masterwork through autonomous pattern synthesis',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Brush Strokes & Color Rows',
        educationalFocus: 'Brush/shape state, row repetition, and early nested loops',
        learningObjective: 'Model repeating colour-and-shape tile rows and simple 2D mosaic borders with loops.',
        practicalApplication: 'Guided prism studio boards and framed colour borders.',
        summary: 'Introduce brush control, cursor navigation, and foundational 2D nested repetition.',
      },
      {
        title: 'Act 2: Repeating Mosaic Borders',
        educationalFocus: 'Hierarchical clusters, alternating weaves, and early Expedition transfer',
        learningObjective: 'Decompose stair clusters and alternating weaves into clean nested loop bodies.',
        practicalApplication: 'Terraced tile murals and alternating diamond studio patterns.',
        summary: 'Strengthen nested-loop decomposition and transition into multi-palette Expedition boards.',
      },
      {
        title: 'Act 3: Mirror Symmetry Gardens',
        educationalFocus: 'Expedition-tier mirror axes, strided stamping, and palette state',
        learningObjective: 'Apply mirror symmetry and palette state transitions across unfamiliar mosaic grids.',
        practicalApplication: 'Mirrored symmetry gardens and radial crystal alcove murals.',
        summary: 'Transfer nested loops to mirror-axis boards and multi-layer Expedition designs.',
      },
      {
        title: 'Act 4: Nested Loop Tapestries',
        educationalFocus: 'Late Expedition refactoring into Mastery-tier zero-overstamp compression',
        learningObjective: 'Extract repeating cores from irregular canvases and maximise algorithmic compression.',
        practicalApplication: 'Asymmetric prism tapestries under strict block and step ceilings.',
        summary: 'Bridge irregular pattern extraction with Mastery-level compression and invariant control.',
      },
      {
        title: 'Act 5: Prism Planet Masterworks',
        educationalFocus: 'Autonomous multi-zone tapestry architecture and showcase synthesis',
        learningObjective: 'Independently design and compress complex multi-symmetry 3D mosaic masterworks.',
        practicalApplication: 'Pattern Planet World Showcase mosaic tapestry.',
        summary: 'Synthesize nested loops, mirror symmetry, and brush-state discipline in the World Showcase.',
      },
    ],
  },
  5: {
    domainLabel: 'Structural Engineering, Conditionals & Load Verification',
    coreApplications: [
      'Grounded harbor pillar foundations',
      'Terrain-aware bridge span sequencing',
      'Multi-pier canyon crossing blueprints',
      'Chained support-and-deck assemblies',
      'Water-gap hazard clearance spans',
      'Combined structural pillars and load checks',
      'Multi-span reinforced harbor viaducts',
      'Budget-constrained steel bridge loops',
      'Heavy-load coastal canyon crossings',
      'Builder’s Bay foundation certification trials',
    ],
    expeditionApplications: [
      'Uneven coastal cliff pier grounding',
      'Variable-gap canyon bridge adaptation',
      'Multi-segment girder and deck trusses',
      'Chained multi-chasm harbor crossings',
      'Load-critical water-channel reinforcements',
      'Combined crane-loop and structural verification',
      'Dual-level retaining wall and bridge builds',
      'Material-budget bridge refactoring',
      'High-weight multi-span harbor engineering',
      'Expedition coastal viaduct contract',
    ],
    expeditionNewConcepts: [
      ['Terrain-profile load analysis'],
      ['Variable-span structural adaptation'],
      ['Truss-deck dependency ordering'],
      ['Multi-chasm pier spacing'],
      ['Water-channel reinforcement rules'],
      ['Looped crane assembly routines'],
      ['Dual-tier structural sequencing'],
      ['Material-budget optimisation'],
      ['Heavy-load safety verification'],
      ['Expedition engineering transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer grounded-pillar prerequisites to irregular cliff terrains combining World 3–4 loops',
      'Adapt beam and deck placement sequences across unfamiliar variable-width water chasms',
      'Coordinate multi-part pillar, beam, and deck dependencies before running load certification',
      'Space support piers evenly across chained coastal gaps under reduced guidance',
      'Reinforce critical water-channel spans so structures pass elevated load-weight thresholds',
      'Combine counted crane-movement loops with structural support ordering in one blueprint',
      'Build dual-level walls and bridge decks while respecting strict material budgets',
      'Refactor verbose part-by-part builds into compact looped construction routines',
      'Certify heavy-load harbor crossings under tight part budgets and step limits',
      'Deliver an Expedition coastal viaduct contract combining loops, terrain analysis, and load testing',
    ],
    masteryApplications: [
      'Minimal-material pier-spacing optimisation',
      'Autonomous irregular-terrain bridge design',
      'Zero-failure heavy-load truss engineering',
      'Multi-chasm long-span viaduct synthesis',
      'Adversarial terrain structural debugging',
      'High-efficiency looped crane architecture',
      'Multi-structure harbor complex construction',
      'Exact-budget material engineering challenge',
      'Extreme load-weight certification trials',
      'Bay Harbor Mega-Bridge World Showcase project',
    ],
    masteryNewConcepts: [
      ['Minimal-material structural design'],
      ['Autonomous terrain-to-blueprint synthesis'],
      ['High-load structural resilience'],
      ['Long-span viaduct architecture'],
      ['Pre-test structural fault prevention'],
      ['Optimal crane-path loops'],
      ['Multi-structure site orchestration'],
      ['Zero-waste material budgeting'],
      ['Extreme load certification'],
      ['Structural engineering mastery'],
    ],
    masteryEngineeringVerbs: [
      'Optimise pillar and beam placement to pass heavy load tests with minimum structural parts',
      'Synthesize complete bridge blueprints independently from complex uneven terrain profiles',
      'Engineer zero-failure multi-span trusses satisfying strict support and gravity preconditions',
      'Architect long-span coastal viaducts combining looped placement with custom anchor segments',
      'Audit structural dependencies before running load tests to prevent collapse conditions',
      'Minimise crane travel and instruction counts across large multi-span construction sites',
      'Orchestrate multi-structure harbor builds combining pillars, beams, decks, and walls cleanly',
      'Hit exact material and block budgets simultaneously with zero redundant part placements',
      'Certify extreme-weight coastal megastructures independently without scaffolding hints',
      'Complete the Bay Harbor Mega-Bridge Showcase by synthesising all structural engineering skills',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Grounded Piers & Supports',
        educationalFocus: 'Structural preconditions, grounded pillars, and baseline load tests',
        learningObjective: 'Sequence grounded pillars, beams, and decks in valid support order to pass load tests.',
        practicalApplication: 'Harbor cliff foundations and short single-span crossings.',
        summary: 'Introduce crane control, terrain grounding rules, and basic structural load verification.',
      },
      {
        title: 'Act 2: Canyon Bridge Spans',
        educationalFocus: 'Multi-pier spans, material budgets, and early Expedition adaptation',
        learningObjective: 'Coordinate multi-pier spans across wider chasms and begin adapting to uneven terrains.',
        practicalApplication: 'Multi-pier canyon bridges and reinforced coastal decks.',
        summary: 'Expand structural sequencing to multi-pier spans and bridge into Expedition load constraints.',
      },
      {
        title: 'Act 3: Reinforced Shelter Walls',
        educationalFocus: 'Expedition-tier dual-structure builds and looped crane routines',
        learningObjective: 'Transfer structural preconditions to combined wall-and-bridge sites using compact loops.',
        practicalApplication: 'Coastal shelter walls and heavy-load harbor crossings.',
        summary: 'Apply loops and terrain-profile analysis to unfamiliar Expedition engineering sites.',
      },
      {
        title: 'Act 4: Looped Multi-Span Viaducts',
        educationalFocus: 'Late Expedition optimisation into Mastery-tier zero-waste engineering',
        learningObjective: 'Refactor multi-span viaducts for minimal material usage and optimal crane efficiency.',
        practicalApplication: 'Long-span harbor viaducts under strict material and block budgets.',
        summary: 'Transition from Expedition refactoring into Mastery-level minimal-material bridge design.',
      },
      {
        title: 'Act 5: Bay Harbor Mega-Bridge',
        educationalFocus: 'Autonomous extreme-load viaduct synthesis and World Showcase certification',
        learningObjective: 'Independently engineer and certify complex multi-span megastructures under strict limits.',
        practicalApplication: 'Builder’s Bay World Showcase Mega-Bridge engineering project.',
        summary: 'Synthesize structural sequencing, loops, terrain analysis, and load testing in the Showcase.',
      },
    ],
  },
  6: {
    domainLabel: 'Sensors, If/Else Branching & Autonomous Decision-Making',
    coreApplications: [
      'Two-way If/Else corridor wall following',
      'Reactive object-sensing crystal sweeps',
      'Autonomous U-bend patrol loops',
      'Nested directional junction decision trees',
      'Dual-sensor collect-and-steer sweeps',
      'Blocked-path evasive steering loops',
      'Reactive key-and-switch safari controllers',
      'Multi-junction decision-tree labyrinths',
      'Minimal-block reactive trail controllers',
      'Logic Wilds autonomous foundation trials',
    ],
    expeditionApplications: [
      'Unfamiliar asymmetric canopy wall-followers',
      'Sparse-item conditional harvest sweeps',
      'Reversing spiral autonomous patrols',
      'Three-way branching canopy decision trees',
      'Synchronised obstacle-and-item sensor loops',
      'Negated-predicate hazard detour controllers',
      'Multi-trigger reactive vault expeditions',
      'Dead-end-proof priority-ordered labyrinths',
      'Compact reactive controller refactoring',
      'Expedition autonomous safari survey',
    ],
    expeditionNewConcepts: [
      ['Asymmetric reactive steering'],
      ['Sparse-target sensor guards'],
      ['Topology-independent patrol rules'],
      ['Three-way branch prioritisation'],
      ['Compound boolean sensor logic'],
      ['Evasive fallback branching'],
      ['Event-triggered state transitions'],
      ['Dead-end-resistant decision ordering'],
      ['Reactive controller compression'],
      ['Expedition autonomy transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer If/Else wall-following to unfamiliar asymmetric trails combining earlier loop structures',
      'Apply object-sensing guards across sparse collectible layouts without false collection steps',
      'Generalize reactive steering rules so one loop conquers reversing spirals without hardcoding turns',
      'Prioritise three-way left/right/ahead checks inside nested decision trees with reduced guidance',
      'Coordinate compound path and object sensors inside a single reactive traversal cycle',
      'Design negated-predicate fallback branches that detour cleanly around sudden blocked corridors',
      'Integrate reactive key pickup and switch triggers inside autonomous loop controllers',
      'Order conditional branches to prevent dead-end oscillation in dense multi-junction mazes',
      'Refactor verbose conditional chains into concise high-generality reactive controllers',
      'Complete an Expedition autonomous survey combining multi-sensor logic and state triggers',
    ],
    masteryApplications: [
      'Universal wall-follower verification',
      'Zero-miss autonomous multi-item sweep',
      'Invariant-preserving spiral autonomy',
      'Minimal-depth decision-tree synthesis',
      'Multi-sensor conflict resolution',
      'Fail-safe adaptive obstacle recovery',
      'Autonomous multi-vault state-machine design',
      'Adversarial labyrinth branch optimisation',
      'Minimal-block universal controller proof',
      'Autonomous Wilds World Showcase rover project',
    ],
    masteryNewConcepts: [
      ['Universal reactive invariants'],
      ['Zero-miss sensor scheduling'],
      ['Loop-free patrol convergence'],
      ['Minimal-depth decision synthesis'],
      ['Sensor priority conflict resolution'],
      ['Fail-safe adaptive recovery'],
      ['Autonomous multi-vault state machines'],
      ['Adversarial maze branch pruning'],
      ['Minimal-block controller elegance'],
      ['Autonomous decision mastery'],
    ],
    masteryEngineeringVerbs: [
      'Verify reactive wall-following invariants that terminate cleanly across unseen corridor shapes',
      'Engineer zero-miss autonomous harvesters that sense, collect, and steer in minimal blocks',
      'Guarantee convergence on complex spirals without hardcoded step counts or infinite cycles',
      'Synthesize minimal-depth decision trees resolving ambiguous multi-way junctions cleanly',
      'Resolve competing sensor conditions (obstacle, turn, collectible) through explicit branch priority',
      'Build fail-safe adaptive controllers that recover automatically from blocked-path traps',
      'Architect autonomous state machines uniting sensors, keys, switches, and locked gates',
      'Solve adversarial multi-junction labyrinths independently with disciplined branch ordering',
      'Compress autonomous multi-sensor logic to near-minimal block counts without losing generality',
      'Ship the Logic Wilds World Showcase autonomous rover independently across uncharted trails',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Sensor Trails & Corner Checks',
        educationalFocus: 'If/Else branching, wall following, and object sensing fundamentals',
        learningObjective: 'Implement mutually exclusive If/Else steering and conditional item collection inside loops.',
        practicalApplication: 'Guided emerald safari trails and crystal-sensing sweeps.',
        summary: 'Introduce two-way If/Else branching, object sensors, and baseline autonomous steering.',
      },
      {
        title: 'Act 2: If/Else Canopy Steering',
        educationalFocus: 'Nested decision trees, dual sensors, and early Expedition transfer',
        learningObjective: 'Nest directional sensors cleanly and combine multiple checks inside one reactive loop.',
        practicalApplication: 'Branching canopy corridors and multi-sensor safari sweeps.',
        summary: 'Build nested decision-tree fluency and transition into asymmetric Expedition trails.',
      },
      {
        title: 'Act 3: Object-Sensing Harvesters',
        educationalFocus: 'Expedition-tier sparse sensing, fallback detours, and state triggers',
        learningObjective: 'Transfer reactive sensors to sparse targets, blocked-path fallbacks, and key/switch triggers.',
        practicalApplication: 'Autonomous vault expeditions and sparse canopy harvesting.',
        summary: 'Combine sensing with state preconditions under reduced guidance and tighter block budgets.',
      },
      {
        title: 'Act 4: Multi-Sensor Decision Trees',
        educationalFocus: 'Late Expedition priority ordering into Mastery-tier universal controllers',
        learningObjective: 'Resolve multi-sensor conflicts and compress reactive trees without dead-end traps.',
        practicalApplication: 'Adversarial safari labyrinths and minimal-block autonomous controllers.',
        summary: 'Bridge priority-ordered branching with Mastery-level controller invariants and elegance.',
      },
      {
        title: 'Act 5: Autonomous Wilds Expedition',
        educationalFocus: 'Autonomous state-machine synthesis and uncharted trail World Showcase',
        learningObjective: 'Independently architect universal multi-sensor controllers for uncharted safari labyrinths.',
        practicalApplication: 'Logic Wilds World Showcase autonomous rover expedition.',
        summary: 'Synthesize If/Else trees, object sensing, and state machines in the World Showcase.',
      },
    ],
  },
  7: {
    domainLabel: 'Factory Automation, Variables & State Counters',
    coreApplications: [
      'Counter-driven conveyor batch advancement',
      'Color-sensor sorting line branching',
      'Counter-tracked assembly processing',
      'Multi-item conveyor stride accumulation',
      'Color-and-process mixed factory batches',
      'Phase-reset dual-batch conveyor runs',
      'Zero-misroute multi-station factory lines',
      'Compact counter-loop conveyor control',
      'High-volume multi-color sorting relays',
      'Factory Frontier foundation line certification',
    ],
    expeditionApplications: [
      'Variable-length mixed-cargo conveyor batches',
      'Multi-color diverter switching pipelines',
      'Selective assembly-arm processing queues',
      'Stride-calibrated multi-station belt runs',
      'Alternating processed-and-raw cargo streams',
      'Mid-shift counter reset and batch changeover',
      'Zero-defect multi-bin routing enforcement',
      'Tight-budget conveyor loop refactoring',
      'High-throughput dual-phase factory shifts',
      'Expedition automated sorting line rollout',
    ],
    expeditionNewConcepts: [
      ['Batch-size state parameterization'],
      ['Multi-color diverter routing'],
      ['Selective processing preconditions'],
      ['Multi-station belt synchronisation'],
      ['Mixed-cargo state discrimination'],
      ['Mid-shift batch reinitialization'],
      ['Zero-misroute invariant checking'],
      ['Conveyor loop compression'],
      ['Dual-phase shift orchestration'],
      ['Expedition automation transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer counter variables to unfamiliar variable-length conveyor batches combining World 6 sensors',
      'Apply color-sensor branching across multi-bin diverter pipelines with reduced scaffolding',
      'Combine assembly-arm processing preconditions with counter-controlled belt loops',
      'Synchronise belt advances across multi-station conveyor layouts using calibrated counter updates',
      'Discriminate processed versus raw cargo items inside mixed automated sorting streams',
      'Reinitialize shift counters cleanly between two distinct factory production phases',
      'Enforce zero-misroute invariants across multi-color sorting queues under tighter budgets',
      'Refactor unrolled conveyor steps into concise counter-driven automation loops',
      'Orchestrate high-throughput dual-phase conveyor shifts without misrouting a single item',
      'Deliver an Expedition automated factory rollout uniting counters, color sensors, and processing',
    ],
    masteryApplications: [
      'Minimal-block batch-counter engineering',
      'High-density multi-color diverter synthesis',
      'Zero-defect selective processing pipelines',
      'Dynamic throughput stride optimisation',
      'Autonomous mixed-queue anomaly handling',
      'Multi-phase stateful factory changeover',
      'Strict zero-misroute industrial audit',
      'Extreme conveyor instruction compression',
      'Full-floor high-speed batch orchestration',
      'Zero-Misroute Factory World Showcase project',
    ],
    masteryNewConcepts: [
      ['Counter-invariant verification'],
      ['Multi-bin state routing'],
      ['Zero-defect pipeline guarantees'],
      ['Throughput-optimal belt scheduling'],
      ['Mixed-queue edge-case handling'],
      ['Multi-phase state reset architecture'],
      ['Industrial zero-misroute auditing'],
      ['Minimal-block automation proofs'],
      ['High-volume line orchestration'],
      ['Factory state-management mastery'],
    ],
    masteryEngineeringVerbs: [
      'Verify counter loop invariants independently to process exact industrial cargo batches',
      'Synthesize multi-bin color-sensor diverter logic that handles rapid alternating queues cleanly',
      'Guarantee zero-defect assembly processing before every item reaches its destination bin',
      'Optimise belt step counts and counter strides across extended multi-station conveyor lines',
      'Handle irregular mixed-cargo sequences without hardcoding item-by-item manual moves',
      'Architect multi-phase factory changeovers resetting state cleanly across production stages',
      'Audit and certify strict zero-misroute pipelines under tight step and instruction caps',
      'Compress complex conveyor automation programs to minimal counter-and-sensor block counts',
      'Orchestrate high-volume multi-color sorting runs uniting processing, branching, and counters',
      'Certify the Factory Frontier World Showcase line with an independently engineered automation suite',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Conveyor Belt Fundamentals',
        educationalFocus: 'Counter variables, belt advancement, and single-bin sorting',
        learningObjective: 'Initialize counter variables and drive counted conveyor loops for reliable item routing.',
        practicalApplication: 'Entry-level conveyor tracks and single-stage cargo batches.',
        summary: 'Introduce conveyor belt mechanics, counter initialization, and basic sorting loops.',
      },
      {
        title: 'Act 2: Color Sensor Branching',
        educationalFocus: 'Color sensors, diverter gates, and early Expedition mixed batches',
        learningObjective: 'Combine color-sensor conditionals with belt counters to route multi-color cargo accurately.',
        practicalApplication: 'Dual-bin color sorting lines and diverter-controlled factory belts.',
        summary: 'Build fluency with color sensors and step into multi-color Expedition cargo streams.',
      },
      {
        title: 'Act 3: Assembly Processing Loops',
        educationalFocus: 'Expedition-tier selective processing and batch state resets',
        learningObjective: 'Coordinate assembly processing preconditions and counter resets across mixed factory shifts.',
        practicalApplication: 'Selective processing stations and dual-phase cargo changeovers.',
        summary: 'Apply counters and sensors to multi-stage Expedition processing pipelines.',
      },
      {
        title: 'Act 4: High-Speed Batch Counters',
        educationalFocus: 'Late Expedition compression into Mastery-tier zero-misroute invariants',
        learningObjective: 'Verify zero-misroute invariants and optimise high-volume batch counter programs.',
        practicalApplication: 'High-throughput sorting floors under strict zero-defect constraints.',
        summary: 'Transition from Expedition compression into independent Mastery-level pipeline verification.',
      },
      {
        title: 'Act 5: Zero-Misroute Factory Line',
        educationalFocus: 'Autonomous industrial line orchestration and World Showcase certification',
        learningObjective: 'Independently engineer zero-misroute, minimal-block conveyor automation for complex queues.',
        practicalApplication: 'Factory Frontier World Showcase automated sorting plant.',
        summary: 'Synthesize variables, counters, sensors, and assembly processing in the World Showcase.',
      },
    ],
  },
  8: {
    domainLabel: 'Functions, Reusable Procedures & Modular Pipelines',
    coreApplications: [
      'Named reusable sorting procedures',
      'Looped function invocations across batches',
      'Invariant-preserving assembly subroutines',
      'Modular process-and-route helper bundles',
      'Sensor-encapsulated sorting functions',
      'Stateful multi-station modular routines',
      'Counter-driven modular pipeline calls',
      'DRY factory code refactoring',
      'Multi-zone modular assembly architecture',
      'Function City foundation abstraction trials',
    ],
    expeditionApplications: [
      'Cross-line reusable sorting helper libraries',
      'Multi-call looped inspection subroutines',
      'State-restoring diverter procedure modules',
      'Compound process-inspect-route action bundles',
      'Conditional multi-color dispatch functions',
      'Interleaved multi-station subroutine calls',
      'Variable-count dynamic subroutine batches',
      'Zero-duplication legacy pipeline refactoring',
      'Multi-stage modular factory orchestration',
      'Expedition modular library deployment',
    ],
    expeditionNewConcepts: [
      ['Cross-batch procedural reuse'],
      ['Multi-call loop abstraction'],
      ['Diverter state-restoration invariants'],
      ['Compound action-bundle design'],
      ['Color-adaptive helper modules'],
      ['Interleaved subroutine sequencing'],
      ['Counter-parameterised procedure calls'],
      ['Legacy pipeline DRY extraction'],
      ['Multi-stage modular interfaces'],
      ['Expedition modularity transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer function definitions to unfamiliar multi-batch factory lines combining World 7 counters',
      'Invoke reusable inspection subroutines inside counted loops under stricter block budgets',
      'Design diverter subroutines that leave belt and gate state clean after every call',
      'Package multi-step processing and routing maneuvers into cohesive modular helpers',
      'Encapsulate color-sensor branching inside reusable functions across mixed cargo streams',
      'Coordinate interleaved calls to modular helpers across multi-station conveyor hubs',
      'Drive reusable subroutines with dynamic counter loops across varying batch lengths',
      'Refactor duplicated conveyor routines into zero-duplication modular procedures',
      'Connect clean subroutine interfaces across multi-stage assembly pipelines with minimal hints',
      'Deploy an Expedition modular factory library uniting counters, sensors, and reusable functions',
    ],
    masteryApplications: [
      'Minimal-interface subroutine design',
      'High-leverage loop-function compression',
      'Formal subroutine invariant verification',
      'Multi-helper modular factory toolkit',
      'Autonomous sensor-module synthesis',
      'Stateful multi-phase procedure orchestration',
      'Dynamic counter-function architecture',
      'Extreme DRY compression engineering',
      'End-to-end Function City hub architecture',
      'Function City Grand Factory World Showcase project',
    ],
    masteryNewConcepts: [
      ['Minimal-interface abstraction'],
      ['Maximal procedural leverage'],
      ['Subroutine pre/post-condition proofs'],
      ['Composable helper toolkits'],
      ['Autonomous reactive module design'],
      ['Multi-phase procedural state control'],
      ['Dynamic modular pipeline scaling'],
      ['Extreme DRY architecture'],
      ['Enterprise-style modular assembly'],
      ['Procedural abstraction mastery'],
    ],
    masteryEngineeringVerbs: [
      'Design minimal, cohesive function boundaries that maximise reuse across complex factory tasks',
      'Achieve high procedural leverage by pairing concise helper definitions with counted loops',
      'Verify subroutine pre- and post-conditions so repeated calls never corrupt conveyor state',
      'Compose multi-step modular toolkits separating sensing, processing, and bin routing cleanly',
      'Synthesize autonomous sensor-driven function modules independently for irregular cargo queues',
      'Orchestrate stateful multi-phase production shifts through clean sequential procedure calls',
      'Scale modular pipelines dynamically by combining counters with reusable assembly functions',
      'Eliminate every trace of structural duplication under Mastery block-count ceilings',
      'Architect end-to-end modular assembly hubs spanning all factory operations with zero misroutes',
      'Deliver the Function City World Showcase by independently designing a clean modular factory system',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Naming Reusable Routines',
        educationalFocus: 'Defining functions, calling procedures, and spotting repetition',
        learningObjective: 'Identify recurring factory instruction groups and encapsulate them into named reusable functions.',
        practicalApplication: 'Reusable sorting routines and looped inspection helpers.',
        summary: 'Introduce procedural abstraction, function definition, and loop-function composition.',
      },
      {
        title: 'Act 2: Modular Sort & Process Calls',
        educationalFocus: 'Subroutine invariants, sensor modules, and early Expedition reuse',
        learningObjective: 'Encapsulate processing and color-sensing steps inside state-preserving subroutines.',
        practicalApplication: 'Modular assembly stations and color-adaptive sorting helpers.',
        summary: 'Strengthen invariant-preserving function design and transition into Expedition pipelines.',
      },
      {
        title: 'Act 3: Looped Assembly Subroutines',
        educationalFocus: 'Expedition-tier DRY extraction and counter-driven procedure loops',
        learningObjective: 'Transfer procedural abstraction to mixed cargo pipelines driven by dynamic loops.',
        practicalApplication: 'Refactored legacy conveyor hubs and multi-station subroutine loops.',
        summary: 'Apply functions alongside counters and sensors with reduced scaffolding.',
      },
      {
        title: 'Act 4: Counter-Driven Pipelines',
        educationalFocus: 'Late Expedition interfaces into Mastery-tier extreme DRY engineering',
        learningObjective: 'Eliminate all code duplication and verify subroutine pre/post-conditions independently.',
        practicalApplication: 'High-volume counter-driven assembly hubs under tight instruction caps.',
        summary: 'Bridge modular interface design with Mastery-level DRY architecture and proofs.',
      },
      {
        title: 'Act 5: Function City Grand Factory',
        educationalFocus: 'Autonomous modular factory architecture and World Showcase synthesis',
        learningObjective: 'Independently architect zero-duplication, zero-misroute modular pipelines for complex lines.',
        practicalApplication: 'Function City World Showcase Grand Factory system.',
        summary: 'Synthesize functions, loops, counters, and sensors in the Function City Showcase.',
      },
    ],
  },
  9: {
    domainLabel: 'Multi-Engine Debugging, Tracing & Systems Recovery',
    coreApplications: [
      'Navigation turn and heading fault tracing',
      'Flight thrust off-by-one loop repairs',
      'Bridge and key precondition order fixes',
      'Inverted sensor and diverter branch repairs',
      'Factory counter drift and batch-count fixes',
      'Dual-fault sequence-and-loop diagnostics',
      'Subroutine-amplified bug isolation',
      'Dead-code removal and block-budget fixes',
      'Cross-engine multi-system fault recovery',
      'Debugging District foundation recovery trials',
    ],
    expeditionApplications: [
      'Cross-engine directional divergence audits',
      'Fuel-critical orbital loop boundary repairs',
      'Chained structural-and-state order recovery',
      'Nested conditional branch inversion fixes',
      'Multi-phase variable state-drift diagnostics',
      'Cascading two-fault multi-engine triage',
      'Broken modular factory subroutine repairs',
      'Constraint-violating redundant code cleanup',
      'Compound flight-pattern-factory fault traces',
      'Expedition multi-engine diagnostic dispatch',
    ],
    expeditionNewConcepts: [
      ['Cross-engine trace comparison'],
      ['Resource-bound off-by-one triage'],
      ['Chained precondition restoration'],
      ['Nested branch fault isolation'],
      ['Multi-phase state-drift tracing'],
      ['Cascading fault dependency triage'],
      ['Call-site versus definition fault analysis'],
      ['Constraint-preserving refactoring'],
      ['Cross-paradigm root-cause analysis'],
      ['Expedition diagnostic transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer execution tracing across unfamiliar navigation, flight, and mosaic starter bugs',
      'Diagnose and repair fuel- or step-critical off-by-one loop faults without step-by-step hints',
      'Restore violated structural, bridge, and processing preconditions in broken starter blueprints',
      'Isolate inverted sensor and conditional branches hidden inside active loops',
      'Trace variable and counter drift across multi-phase automated conveyor runs',
      'Untangle cascading dual faults where repairing the first bug uncovers a deeper logic error',
      'Distinguish subroutine-definition bugs from caller-loop bugs in broken modular programs',
      'Strip dead code and redundant commands while simultaneously repairing functional failures',
      'Perform root-cause analysis across compound multi-engine systems under tight constraints',
      'Execute an Expedition diagnostic dispatch spanning rockets, mosaics, bridges, and factories',
    ],
    masteryApplications: [
      'Single-pass root-cause defect isolation',
      'Boundary-critical loop repair certification',
      'Complex multi-engine precondition recovery',
      'Adversarial logic-inversion debugging',
      'Silent state-corruption forensic tracing',
      'Multi-fault interacting system triage',
      'Modular pipeline fault-tolerance engineering',
      'Simultaneous bug-fix and minimal-block optimisation',
      'Full-stack multi-engine outage recovery',
      'Multi-Engine Systems Recovery World Showcase project',
    ],
    masteryNewConcepts: [
      ['Minimal-edit surgical repair'],
      ['Boundary-invariant fault proofs'],
      ['Cross-engine precondition auditing'],
      ['Boolean truth-table verification'],
      ['Forensic state-transition tracing'],
      ['Interacting multi-fault resolution'],
      ['Subroutine regression verification'],
      ['Joint correctness-efficiency optimisation'],
      ['Full-system incident recovery'],
      ['Diagnostic engineering mastery'],
    ],
    masteryEngineeringVerbs: [
      'Pinpoint root causes on the first trace pass and ship minimal-edit surgical fixes',
      'Verify loop boundary invariants across repaired flight, pattern, and factory programs',
      'Audit and repair compound precondition violations across bridges, locks, and conveyors',
      'Prove conditional branch correctness via systematic case analysis on broken reactive code',
      'Conduct forensic state-transition traces to eliminate silent counter and brush-state drift',
      'Resolve three or more interacting faults across multi-engine programs independently',
      'Repair and regression-verify broken reusable subroutines called across multiple stages',
      'Simultaneously restore broken logic and compress solutions to meet strict Mastery block caps',
      'Lead full multi-engine incident recovery across navigation, flight, pattern, construction, and automation',
      'Complete the Debugging District World Showcase by rescuing failing multi-engine systems autonomously',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Tracing Navigation & Turn Bugs',
        educationalFocus: 'Execution tracing, divergence spotting, and turn/order repairs',
        learningObjective: 'Trace broken starter code step by step to isolate and repair directional and sequencing faults.',
        practicalApplication: 'Broken navigation and early multi-engine starter programs.',
        summary: 'Introduce systematic execution tracing, fault isolation, and clean surgical repairs.',
      },
      {
        title: 'Act 2: Flight Fuel & Altitude Repairs',
        educationalFocus: 'Off-by-one loop bounds, fuel exhaustion bugs, and early Expedition triage',
        learningObjective: 'Diagnose loop boundary and resource-precondition bugs across flight and navigation engines.',
        practicalApplication: 'Failing Star Rocket trajectories and off-by-one loop scripts.',
        summary: 'Master off-by-one and precondition debugging before entering Expedition cross-engine triage.',
      },
      {
        title: 'Act 3: Pattern & Bridge Blueprint Fixes',
        educationalFocus: 'Expedition-tier visual-pattern, load-test, and nested-branch diagnostics',
        learningObjective: 'Transfer fault isolation to broken mosaic symmetry rules and collapsing bridge blueprints.',
        practicalApplication: 'Mismatched Prism mosaics and failing Builder’s Bay load-test code.',
        summary: 'Debug structural, symmetry, and conditional defects with reduced guidance.',
      },
      {
        title: 'Act 4: Factory Sensor & Loop Diagnostics',
        educationalFocus: 'Late Expedition state drift into Mastery-tier multi-fault forensics',
        learningObjective: 'Trace silent counter drift, broken subroutines, and cascading multi-fault conveyor failures.',
        practicalApplication: 'Misrouting Factory Frontier and Function City starter pipelines.',
        summary: 'Transition from single-engine fixes into Mastery-level multi-fault forensic tracing.',
      },
      {
        title: 'Act 5: Multi-Engine Systems Recovery',
        educationalFocus: 'Autonomous cross-engine incident recovery and optimisation World Showcase',
        learningObjective: 'Independently rescue, verify, and optimise failing programs across every Coding Lab engine.',
        practicalApplication: 'Debugging District World Showcase multi-engine recovery suite.',
        summary: 'Synthesize root-cause analysis, multi-fault triage, and optimisation in the World Showcase.',
      },
    ],
  },
  10: {
    domainLabel: 'Event-Driven Arcade Systems & Independent Game Creation',
    coreApplications: [
      'Event-driven player movement and coin scoring',
      'Hazard collision and player-life rule wiring',
      'Balanced multi-coin win-threshold tuning',
      'Multi-hazard patrol arena scripting',
      'Broken arcade rule fault recovery',
      'Multi-goal arcade arena orchestration',
      'Responsive event-handler loop design',
      'Integrated five-system arcade blueprints',
      'Compact event-script optimisation',
      'Arcade Studio foundation playtest trials',
    ],
    expeditionApplications: [
      'High-pace multi-direction arcade control tuning',
      'Risk-reward coin-versus-hazard arena balancing',
      'Dynamic win-score and life-budget calibration',
      'Multi-patrol collision-safe arena scripting',
      'Playtest-driven event-bug debugging',
      'Asymmetric multi-zone arcade playfields',
      'Composable event-handler game mechanics',
      'Creator Studio first original game prototype',
      'Iterative playtest and parameter refinement',
      'Expedition Creator Studio portfolio release',
    ],
    expeditionNewConcepts: [
      ['Event-handler responsiveness tuning'],
      ['Risk-reward mechanic balancing'],
      ['Win-threshold difficulty calibration'],
      ['Multi-hazard patrol coordination'],
      ['Playtest-driven rule debugging'],
      ['Multi-zone arena pacing'],
      ['Modular event-system composition'],
      ['Game design brief translation'],
      ['Iterative playtest refinement'],
      ['Expedition game-design transfer'],
    ],
    expeditionTransferVerbs: [
      'Transfer event-driven rules into faster multi-hazard arenas combining all prior programming paradigms',
      'Balance collectible value, hazard placement, and life budgets to create fair playable challenges',
      'Calibrate victory score thresholds against arena coin economies with reduced scaffolding',
      'Coordinate multiple patrolling hazards alongside responsive directional movement handlers',
      'Use live playtesting feedback to detect and repair subtle arcade win/loss rule bugs',
      'Design asymmetric multi-zone arcade layouts that reward strategic route planning',
      'Compose movement, collectibles, scoring, hazards, and win conditions as cohesive event systems',
      'Translate structured Creator Studio design briefs into working playable 3D arcade prototypes',
      'Iterate on custom game mechanics across saved versions based on real playtest results',
      'Ship an Expedition Creator Studio portfolio build verifying all five required game systems',
    ],
    masteryApplications: [
      'Original multi-system arcade game architecture',
      'Precision difficulty-curve and pacing design',
      'Custom high-stakes hazard and scoring loops',
      'Autonomous five-system prototype engineering',
      'Playtest QA and edge-case rule hardening',
      'Versioned portfolio game iteration v1 → v2',
      'Custom theme, arena, and mechanics integration',
      'Full-curriculum paradigm synthesis project',
      'Pre-publication game polish and optimisation',
      'Creator Universe Grand Showcase original game publication',
    ],
    masteryNewConcepts: [
      ['End-to-end game system architecture'],
      ['Difficulty-curve pacing design'],
      ['Custom scoring-hazard feedback loops'],
      ['Autonomous design-brief execution'],
      ['Playtest QA edge-case hardening'],
      ['Iterative portfolio versioning'],
      ['Cohesive theme-mechanic integration'],
      ['Full-pathway computational synthesis'],
      ['Release-grade game polish'],
      ['Independent creator mastery'],
    ],
    masteryEngineeringVerbs: [
      'Architect complete five-system 3D arcade games independently from open design briefs',
      'Engineer balanced difficulty curves tuning arena geometry, patrol speed, and win thresholds',
      'Design tight scoring-and-hazard feedback loops that feel fair, responsive, and rewarding',
      'Build original playable prototypes independently without step-by-step scaffolding',
      'Harden custom game scripts against edge cases (instant hazard loss, unreachable win scores)',
      'Practice iterative software versioning by testing, refining, and saving improved portfolio builds',
      'Integrate visual theme, spatial arena layout, and event code into a unified player experience',
      'Synthesize sequencing, loops, conditionals, state, functions, and debugging in one original game',
      'Polish and optimise event-driven scripts for clean, readable, release-ready portfolio quality',
      'Publish an original playable 3D game in the Creator Universe World Showcase Portfolio',
    ],
    actBlueprints: [
      {
        title: 'Act 1: Arcade Controls & Coin Scoring',
        educationalFocus: 'Event handlers, player movement, coin collection, and scoring',
        learningObjective: 'Wire live directional input events and collectible scoring rules inside 3D arcade arenas.',
        practicalApplication: 'Interactive coin-dash arcade arenas with live keyboard/D-pad testing.',
        summary: 'Introduce event-driven game architecture, movement handlers, and score state.',
      },
      {
        title: 'Act 2: Hazards, Lives & Win Rules',
        educationalFocus: 'Hazard collisions, life loss, win thresholds, and early Expedition tuning',
        learningObjective: 'Combine hazard-collision life loss with calibrated win-score rules in balanced arenas.',
        practicalApplication: 'Risk-reward arcade levels balancing hazards, lives, and target scores.',
        summary: 'Complete the five-system arcade loop and transition into Expedition arena balancing.',
      },
      {
        title: 'Act 3: Multi-Hazard Arcade Arenas',
        educationalFocus: 'Expedition-tier multi-patrol scripting, playtest debugging, and pacing',
        learningObjective: 'Coordinate multi-hazard arenas and debug event interactions through live playtesting.',
        practicalApplication: 'High-pace multi-hazard arcade challenges tested with live play runs.',
        summary: 'Master complex event-driven arenas before unlocking Game Creator Studio.',
      },
      {
        title: 'Act 4: Game Creator Studio Prototypes',
        educationalFocus: 'Game design briefs, custom arenas, and Mastery-tier iterative versioning',
        learningObjective: 'Translate design briefs into original playable 3D games and iterate through saved versions.',
        practicalApplication: 'Original Game Creator Studio prototypes saved to the Student Portfolio.',
        summary: 'Transition from scripted arenas into autonomous game design and portfolio versioning.',
      },
      {
        title: 'Act 5: Creator Universe World Showcase',
        educationalFocus: 'Autonomous original game publication and full-curriculum synthesis',
        learningObjective: 'Independently design, playtest, refine, and ship a polished original 3D game.',
        practicalApplication: 'Creator Universe Grand Showcase Student Portfolio publication.',
        summary: 'Synthesize all ten worlds of computational thinking into a published original game.',
      },
    ],
  },
};

export const CURRICULUM_CHAPTERS: CurriculumChapterDefinition[] = [];

for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
  const specs = WORLD_CHAPTER_SPECS[worldNumber] || [];
  const profile = WORLD_PEDAGOGY_PROFILES[worldNumber];
  const prerequisiteWorlds = WORLD_PREREQUISITE_WORLDS[worldNumber] || [];
  const priorWorldCarryConcepts =
    worldNumber > 1
      ? (WORLD_CHAPTER_SPECS[worldNumber - 1]?.[9]?.conceptsIntroduced || []).slice(0, 2)
      : [];

  // Chapters 1–10: Core Foundation Tier (Slots 1–100)
  specs.forEach((spec, idx) => {
    const chapterNumber = idx + 1;
    const slotStart = idx * LEVELS_PER_CHAPTER + 1;
    const slotEnd = slotStart + LEVELS_PER_CHAPTER - 1;
    const independenceLevel: StudentIndependenceLevel =
      idx < 3 ? 'guided' : idx < 7 ? 'scaffolded' : 'independent';
    const problemSolvingFocus: ProblemSolvingFocus =
      idx < 3 ? 'comprehension' : idx < 7 ? 'application' : 'optimisation';

    CURRICULUM_CHAPTERS.push({
      id: `w${worldNumber}-ch${chapterNumber}`,
      worldNumber,
      chapterNumber,
      curriculumTier: 'core_foundation',
      tierPurpose: CURRICULUM_TIER_META.core_foundation.purpose,
      title: spec.title,
      summary: spec.summary,
      learningObjective: spec.learningObjective,
      practicalApplication:
        profile?.coreApplications[idx] || `${profile?.domainLabel || `World ${worldNumber}`} foundation practice`,
      independenceLevel,
      problemSolvingFocus,
      conceptsIntroduced: spec.conceptsIntroduced,
      conceptsReinforced: spec.conceptsReinforced,
      prerequisiteWorlds,
      archetypes: spec.archetypes,
      slotStart,
      slotEnd,
      targetDifficultyRange: spec.targetDifficultyRange,
      publishedInRelease: true,
    });
  });

  // Chapters 11–20: Expedition Tier (Slots 101–200)
  // Distinct objectives, genuinely new applied/transfer concepts, explicit reinforcement of Foundation + prior-world skills.
  specs.forEach((spec, idx) => {
    const chapterNumber = 10 + idx + 1;
    const slotStart = (chapterNumber - 1) * LEVELS_PER_CHAPTER + 1;
    const slotEnd = slotStart + LEVELS_PER_CHAPTER - 1;
    const rotatedArchetypes: ChallengeArchetypeId[] = [
      ...spec.archetypes.slice(1 % Math.max(1, spec.archetypes.length)),
      ...spec.archetypes.slice(0, 1 % Math.max(1, spec.archetypes.length)),
    ];
    const nextSpec = specs[(idx + 1) % Math.max(1, specs.length)];
    const enrichedArchetypes = Array.from(
      new Set<ChallengeArchetypeId>([
        ...rotatedArchetypes,
        ...(nextSpec?.archetypes || []),
      ])
    );

    const expeditionApp =
      profile?.expeditionApplications[idx] || `Applied ${spec.title} expedition scenario`;
    const expeditionIntroduced =
      profile?.expeditionNewConcepts[idx] || [`Applied ${spec.conceptsIntroduced[0] || spec.title}`];
    const expeditionReinforced = Array.from(
      new Set([
        ...spec.conceptsIntroduced,
        ...spec.conceptsReinforced.slice(0, 1),
        ...priorWorldCarryConcepts,
      ])
    );
    const expeditionObjective = `${profile?.expeditionTransferVerbs[idx] || `Apply ${spec.title} in unfamiliar scenarios`} (${expeditionApp}).`;

    CURRICULUM_CHAPTERS.push({
      id: `w${worldNumber}-ch${chapterNumber}`,
      worldNumber,
      chapterNumber,
      curriculumTier: 'expedition',
      tierPurpose: CURRICULUM_TIER_META.expedition.purpose,
      title: `Expedition: ${spec.title}`,
      summary: `Apply ${spec.conceptsIntroduced.join(' and ').toLowerCase()} in ${expeditionApp.toLowerCase()} with tighter budgets, combined prior-world skills, and reduced guidance.`,
      learningObjective: expeditionObjective,
      practicalApplication: expeditionApp,
      independenceLevel: idx < 3 ? 'scaffolded' : 'independent',
      problemSolvingFocus: idx % 2 === 0 ? 'transfer' : 'application',
      conceptsIntroduced: expeditionIntroduced,
      conceptsReinforced: expeditionReinforced,
      prerequisiteWorlds,
      documentedReinforcementReason: `Deliberate cross-tier transfer: reinforces Foundation Ch ${idx + 1} (${spec.conceptsIntroduced.join(', ')}) inside unfamiliar Expedition constraints (${expeditionApp}).`,
      archetypes: enrichedArchetypes,
      slotStart,
      slotEnd,
      targetDifficultyRange: [
        Math.min(96, spec.targetDifficultyRange[0] + 5),
        Math.min(100, spec.targetDifficultyRange[1] + 5),
      ],
      publishedInRelease: true,
    });
  });

  // Chapters 21–30: Mastery Tier (Slots 201–300)
  // Distinct independent engineering, optimisation, debugging, and project-synthesis objectives and concepts.
  specs.forEach((spec, idx) => {
    const chapterNumber = 20 + idx + 1;
    const slotStart = (chapterNumber - 1) * LEVELS_PER_CHAPTER + 1;
    const slotEnd = slotStart + LEVELS_PER_CHAPTER - 1;
    const rotatedArchetypes: ChallengeArchetypeId[] = [
      ...spec.archetypes.slice(2 % Math.max(1, spec.archetypes.length)),
      ...spec.archetypes.slice(0, 2 % Math.max(1, spec.archetypes.length)),
    ];
    const nextSpec = specs[(idx + 2) % Math.max(1, specs.length)];
    const enrichedArchetypes = Array.from(
      new Set<ChallengeArchetypeId>([
        ...rotatedArchetypes,
        ...(nextSpec?.archetypes || []),
      ])
    );

    const masteryApp =
      profile?.masteryApplications[idx] || `Autonomous ${spec.title} engineering project`;
    const masteryIntroduced =
      profile?.masteryNewConcepts[idx] || [`Mastery ${spec.conceptsIntroduced[0] || spec.title}`];
    const expeditionConcepts = profile?.expeditionNewConcepts[idx] || [];
    const masteryReinforced = Array.from(
      new Set([
        ...spec.conceptsIntroduced,
        ...expeditionConcepts,
        ...priorWorldCarryConcepts,
      ])
    );
    const masteryObjective = `${profile?.masteryEngineeringVerbs[idx] || `Independently optimise and synthesize ${spec.title}`} (${masteryApp}).`;
    const focusCycle: ProblemSolvingFocus[] = ['optimisation', 'debugging', 'synthesis'];

    CURRICULUM_CHAPTERS.push({
      id: `w${worldNumber}-ch${chapterNumber}`,
      worldNumber,
      chapterNumber,
      curriculumTier: 'mastery',
      tierPurpose: CURRICULUM_TIER_META.mastery.purpose,
      title: `Mastery: ${spec.title}`,
      summary: `Independently engineer ${masteryApp.toLowerCase()} through optimisation, unexpected-condition resilience, and multi-concept synthesis.`,
      learningObjective: masteryObjective,
      practicalApplication: masteryApp,
      independenceLevel: idx >= 7 ? 'autonomous_project' : 'independent',
      problemSolvingFocus: focusCycle[idx % focusCycle.length],
      conceptsIntroduced: masteryIntroduced,
      conceptsReinforced: masteryReinforced,
      prerequisiteWorlds,
      documentedReinforcementReason: `Deliberate Mastery synthesis: integrates Foundation Ch ${idx + 1} (${spec.conceptsIntroduced.join(', ')}) and Expedition Ch ${idx + 11} (${expeditionConcepts.join(', ')}) into autonomous engineering (${masteryApp}).`,
      archetypes: enrichedArchetypes,
      slotStart,
      slotEnd,
      targetDifficultyRange: [
        Math.min(96, spec.targetDifficultyRange[0] + 10),
        Math.min(100, spec.targetDifficultyRange[1] + 10),
      ],
      publishedInRelease: true,
    });
  });
}

export function getPublishedChaptersForWorld(worldNumber: number): CurriculumChapterDefinition[] {
  return CURRICULUM_CHAPTERS.filter(
    (c) => c.worldNumber === worldNumber && c.publishedInRelease
  );
}

export function getChapterForSlot(
  worldNumber: number,
  levelNumber: number
): CurriculumChapterDefinition | undefined {
  return CURRICULUM_CHAPTERS.find(
    (c) =>
      c.worldNumber === worldNumber &&
      levelNumber >= c.slotStart &&
      levelNumber <= c.slotEnd
  );
}

export interface WorldActBlueprint {
  actNumber: 1 | 2 | 3 | 4 | 5;
  id: string;
  worldNumber: number;
  title: string;
  slotStart: number;
  slotEnd: number;
  milestoneKind: 'mini_build' | 'major_build' | 'world_showcase';
  milestoneLevelNumber: number;
  summary: string;
  learningObjective: string;
  conceptsIntroduced: string[];
  conceptsReinforced: string[];
  practicalApplication: string;
  educationalFocus: string;
}

const ACT_MILESTONE_KIND: Record<number, 'mini_build' | 'major_build' | 'world_showcase'> = {
  1: 'mini_build',
  2: 'major_build',
  3: 'mini_build',
  4: 'major_build',
  5: 'world_showcase',
};

export function getActsForWorld(worldNumber: number): WorldActBlueprint[] {
  const chapters = getPublishedChaptersForWorld(worldNumber);
  const profile = WORLD_PEDAGOGY_PROFILES[worldNumber];
  const levelsPerAct = Math.max(20, Math.floor(PUBLISHED_LEVELS_PER_WORLD / 5));
  const chaptersPerAct = Math.max(2, Math.floor(chapters.length / 5));
  return ([1, 2, 3, 4, 5] as const).map((actNumber) => {
    const actChapters = chapters.slice((actNumber - 1) * chaptersPerAct, actNumber * chaptersPerAct);
    const chA = actChapters[0];
    const chB = actChapters[actChapters.length - 1];
    const slotStart = (actNumber - 1) * levelsPerAct + 1;
    const slotEnd = actNumber === 5 ? PUBLISHED_LEVELS_PER_WORLD : actNumber * levelsPerAct;
    const blueprint = profile?.actBlueprints[actNumber - 1];

    const conceptsIntroduced = Array.from(
      new Set(actChapters.flatMap((c) => c.conceptsIntroduced || []))
    ).slice(0, 8);
    const conceptsReinforced = Array.from(
      new Set(actChapters.flatMap((c) => c.conceptsReinforced || []))
    ).slice(0, 8);

    return {
      actNumber,
      id: `w${worldNumber}-act${actNumber}`,
      worldNumber,
      title:
        blueprint?.title ||
        (chA && chB && chA !== chB ? `${chA.title} → ${chB.title}` : chA?.title || `Act ${actNumber}`),
      slotStart,
      slotEnd,
      milestoneKind: ACT_MILESTONE_KIND[actNumber],
      milestoneLevelNumber: slotEnd,
      summary:
        blueprint?.summary ||
        chA?.summary ||
        'Build conceptual mastery across connected challenges leading to the Act milestone.',
      learningObjective:
        blueprint?.learningObjective ||
        chA?.learningObjective ||
        `Master Act ${actNumber} objectives across ${profile?.domainLabel || `World ${worldNumber}`}.`,
      conceptsIntroduced,
      conceptsReinforced,
      practicalApplication:
        blueprint?.practicalApplication ||
        chA?.practicalApplication ||
        `${profile?.domainLabel || `World ${worldNumber}`} Act ${actNumber} builds`,
      educationalFocus:
        blueprint?.educationalFocus ||
        `Act ${actNumber} progression in ${profile?.domainLabel || `World ${worldNumber}`}`,
    };
  });
}
