/**
 * 10-World × Coherent Chapter Blueprint for Jaystarbliss Studios Coding Lab (v2.0-progressive).
 *
 * Curriculum Structure:
 * - Total curriculum target capacity: 3,000 levels (10 worlds × 300 slots per world).
 * - Active Release v2.0 Published Curriculum:
 *     10 worlds × 10 pedagogically structured chapters × 10 distinct validated levels = 1,000 playable levels
 *     (incorporating all 48 audited handcrafted foundation levels + 952 archetype-generated validated levels).
 * - Expansion Capacity (Slots 101–300 per world = 2,000 planned slots):
 *     Explicitly tracked in the manifest as unpublished planned capacity (`publishedInRelease: false`)
 *     so students only see verified playable challenges while admins can author, import, validate, and publish more.
 */

import type { ChallengeArchetypeId, CurriculumChapterDefinition } from './types';

export const ACTIVE_CURRICULUM_VERSION = 'v2.0-progressive';
export const LEGACY_CURRICULUM_VERSION = 'game-v2-legacy-v1';
export const PUBLISHED_LEVELS_PER_WORLD = 300;
export const LEVELS_PER_CHAPTER = 10;
export const PUBLISHED_CHAPTERS_PER_WORLD = 30;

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

export const CURRICULUM_CHAPTERS: CurriculumChapterDefinition[] = [];

const EXPANSION_TIER_PREFIXES: Array<{ tierIndex: 1 | 2; label: string; diffBoost: number }> = [
  { tierIndex: 1, label: 'Expedition', diffBoost: 4 },
  { tierIndex: 2, label: 'Mastery', diffBoost: 8 },
];

for (let worldNumber = 1; worldNumber <= 10; worldNumber += 1) {
  const specs = WORLD_CHAPTER_SPECS[worldNumber] || [];
  // Chapters 1–10: Core Foundation Tier (Slots 1–100)
  specs.forEach((spec, idx) => {
    const chapterNumber = idx + 1;
    const slotStart = idx * LEVELS_PER_CHAPTER + 1;
    const slotEnd = slotStart + LEVELS_PER_CHAPTER - 1;
    CURRICULUM_CHAPTERS.push({
      id: `w${worldNumber}-ch${chapterNumber}`,
      worldNumber,
      chapterNumber,
      title: spec.title,
      summary: spec.summary,
      learningObjective: spec.learningObjective,
      conceptsIntroduced: spec.conceptsIntroduced,
      conceptsReinforced: spec.conceptsReinforced,
      archetypes: spec.archetypes,
      slotStart,
      slotEnd,
      targetDifficultyRange: spec.targetDifficultyRange,
      publishedInRelease: true,
    });
  });

  // Chapters 11–20 (Slots 101–200) & Chapters 21–30 (Slots 201–300):
  // Full playable Expedition & Mastery chapters expanding every world to 300 playable levels (3,000 total).
  for (const tier of EXPANSION_TIER_PREFIXES) {
    specs.forEach((spec, idx) => {
      const chapterNumber = tier.tierIndex * 10 + idx + 1;
      const slotStart = (chapterNumber - 1) * LEVELS_PER_CHAPTER + 1;
      const slotEnd = slotStart + LEVELS_PER_CHAPTER - 1;
      const rotatedArchetypes: ChallengeArchetypeId[] = [
        ...spec.archetypes.slice(tier.tierIndex % Math.max(1, spec.archetypes.length)),
        ...spec.archetypes.slice(0, tier.tierIndex % Math.max(1, spec.archetypes.length)),
      ];
      const nextSpec = specs[(idx + tier.tierIndex) % Math.max(1, specs.length)];
      const enrichedArchetypes = Array.from(
        new Set<ChallengeArchetypeId>([
          ...rotatedArchetypes,
          ...(nextSpec?.archetypes || []),
        ])
      );
      CURRICULUM_CHAPTERS.push({
        id: `w${worldNumber}-ch${chapterNumber}`,
        worldNumber,
        chapterNumber,
        title: `${tier.label}: ${spec.title}`,
        summary: `${spec.summary} (${tier.label} progression across deeper mission layouts.)`,
        learningObjective: spec.learningObjective,
        conceptsIntroduced: spec.conceptsIntroduced,
        conceptsReinforced: spec.conceptsReinforced,
        archetypes: enrichedArchetypes,
        slotStart,
        slotEnd,
        targetDifficultyRange: [
          Math.min(96, spec.targetDifficultyRange[0] + tier.diffBoost),
          Math.min(100, spec.targetDifficultyRange[1] + tier.diffBoost),
        ],
        publishedInRelease: true,
      });
    });
  }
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
  const levelsPerAct = Math.max(20, Math.floor(PUBLISHED_LEVELS_PER_WORLD / 5));
  const chaptersPerAct = Math.max(2, Math.floor(chapters.length / 5));
  return ([1, 2, 3, 4, 5] as const).map((actNumber) => {
    const chA = chapters[(actNumber - 1) * chaptersPerAct];
    const chB = chapters[actNumber * chaptersPerAct - 1];
    const slotStart = (actNumber - 1) * levelsPerAct + 1;
    const slotEnd = actNumber === 5 ? PUBLISHED_LEVELS_PER_WORLD : actNumber * levelsPerAct;
    return {
      actNumber,
      id: `w${worldNumber}-act${actNumber}`,
      worldNumber,
      title: chA && chB && chA !== chB ? `${chA.title} → ${chB.title}` : chA?.title || `Act ${actNumber}`,
      slotStart,
      slotEnd,
      milestoneKind: ACT_MILESTONE_KIND[actNumber],
      milestoneLevelNumber: slotEnd,
      summary: chA?.summary || 'Discover, experiment, combine, build, test, and complete the Act Finale.',
    };
  });
}
