/**
 * Deterministic Blockly/AST <-> Python-Inspired Code Generator, Safe Text Parser,
 * and Syntax Tokenizer for Jaystarbliss Studios Coding Lab V2.5.
 *
 * Security & Determinism Guarantees:
 * - ZERO eval(), ZERO new Function(), ZERO arbitrary code execution.
 * - Strict allowlist of Coding Lab commands mapped directly into CompiledProgramAst.
 * - Hard caps on source length, line count, AST nodes, nesting depth, and loop bounds.
 * - Produces identical ASTs in browser and Netlify Functions server verification.
 */

import type {
  CardinalDirection,
  CodingLabBlockType,
  CommandNode,
  ComparisonOperator,
  CompiledProgramAst,
  LogicOperator,
  SensorPredicateId,
} from './types.ts';
import { MAX_AST_NODES, SUPPORTED_BLOCK_TYPES } from './interpreter.ts';

export const MAX_TEXT_CODE_LENGTH = 4000;
export const MAX_TEXT_CODE_LINES = 120;
export const MAX_TEXT_NESTING_DEPTH = 6;

export interface BlockMetadataEntry {
  type: CodingLabBlockType;
  blocklyType: string;
  category:
    | 'Move'
    | 'Flight'
    | 'Pattern'
    | 'Build'
    | 'Factory'
    | 'Arcade'
    | 'Loops'
    | 'Logic'
    | 'Actions'
    | 'Data'
    | 'Functions';
  label: string;
  codeSignature: string;
  concept: string;
  explanation: string;
}

export const BLOCK_METADATA_REGISTRY: Record<CodingLabBlockType, BlockMetadataEntry> = {
  move_forward: {
    type: 'move_forward',
    blocklyType: 'jb_move_forward',
    category: 'Move',
    label: 'move forward',
    codeSignature: 'move_forward()',
    concept: 'Sequential commands',
    explanation: 'Moves your hero one tile forward in the direction it is facing.',
  },
  move_backward: {
    type: 'move_backward',
    blocklyType: 'jb_move_backward',
    category: 'Move',
    label: 'move backward',
    codeSignature: 'move_backward()',
    concept: 'Reverse navigation',
    explanation: 'Steps one tile backward without turning around.',
  },
  turn_left: {
    type: 'turn_left',
    blocklyType: 'jb_turn_left',
    category: 'Move',
    label: 'turn left',
    codeSignature: 'turn_left()',
    concept: 'Relative rotation',
    explanation: 'Rotates your hero 90 degrees counter-clockwise.',
  },
  turn_right: {
    type: 'turn_right',
    blocklyType: 'jb_turn_right',
    category: 'Move',
    label: 'turn right',
    codeSignature: 'turn_right()',
    concept: 'Relative rotation',
    explanation: 'Rotates your hero 90 degrees clockwise.',
  },
  face_direction: {
    type: 'face_direction',
    blocklyType: 'jb_face_direction',
    category: 'Move',
    label: 'face direction',
    codeSignature: 'face_direction("E")',
    concept: 'Absolute compass headings',
    explanation: 'Turns directly to face North (N), East (E), South (S), or West (W).',
  },
  turn_degrees: {
    type: 'turn_degrees',
    blocklyType: 'jb_turn_degrees',
    category: 'Move',
    label: 'turn degrees',
    codeSignature: 'turn_degrees(90)',
    concept: 'Angular rotation',
    explanation: 'Rotates clockwise by 90, 180, or 270 degrees (or -90 for left).',
  },
  move_steps: {
    type: 'move_steps',
    blocklyType: 'jb_move_steps',
    category: 'Move',
    label: 'move forward N steps',
    codeSignature: 'move_steps(3)',
    concept: 'Parameterized commands',
    explanation: 'Passes a number inside parentheses to move multiple tiles at once.',
  },
  jump: {
    type: 'jump',
    blocklyType: 'jb_jump',
    category: 'Move',
    label: 'jump forward',
    codeSignature: 'jump()',
    concept: 'Action selection',
    explanation: 'Leaps two tiles forward over water or hazard tiles.',
  },
  fly_forward: {
    type: 'fly_forward',
    blocklyType: 'jb_fly_forward',
    category: 'Move',
    label: 'fly forward',
    codeSignature: 'fly_forward()',
    concept: 'Aerial navigation',
    explanation: 'Flies one tile forward, gliding safely across canopy water gaps.',
  },
  swoop_collect: {
    type: 'swoop_collect',
    blocklyType: 'jb_swoop_collect',
    category: 'Actions',
    label: 'swoop & rescue',
    codeSignature: 'swoop_collect()',
    concept: 'Environmental pickup',
    explanation: 'Swoops down to pick up a twig, chick, or berry on the current tile.',
  },
  deliver_nest: {
    type: 'deliver_nest',
    blocklyType: 'jb_deliver_nest',
    category: 'Actions',
    label: 'deliver to nest',
    codeSignature: 'deliver_nest()',
    concept: 'Goal delivery',
    explanation: 'Delivers collected twigs or rescued chicks safely into the sanctuary nest.',
  },
  thrust_forward: {
    type: 'thrust_forward',
    blocklyType: 'jb_thrust_forward',
    category: 'Flight',
    label: 'thrust forward',
    codeSignature: 'thrust_forward()',
    concept: 'Orbital thrust',
    explanation: 'Fires main rocket engines to advance one space sector (uses 1 fuel).',
  },
  boost_thrust: {
    type: 'boost_thrust',
    blocklyType: 'jb_boost_thrust',
    category: 'Flight',
    label: 'boost forward x2',
    codeSignature: 'boost_thrust()',
    concept: 'High-speed propulsion',
    explanation: 'Fires afterburners to surge two sectors ahead (uses 2 fuel).',
  },
  steer_left: {
    type: 'steer_left',
    blocklyType: 'jb_steer_left',
    category: 'Flight',
    label: 'steer left',
    codeSignature: 'steer_left()',
    concept: 'Orbital steering',
    explanation: 'Rotates your spacecraft 90 degrees counter-clockwise.',
  },
  steer_right: {
    type: 'steer_right',
    blocklyType: 'jb_steer_right',
    category: 'Flight',
    label: 'steer right',
    codeSignature: 'steer_right()',
    concept: 'Orbital steering',
    explanation: 'Rotates your spacecraft 90 degrees clockwise.',
  },
  change_altitude: {
    type: 'change_altitude',
    blocklyType: 'jb_change_altitude',
    category: 'Flight',
    label: 'change altitude',
    codeSignature: 'change_altitude(1)',
    concept: '3D flight bands',
    explanation: 'Climbs (+1) or descends (-1) to clear asteroids or match landing height.',
  },
  refuel_cell: {
    type: 'refuel_cell',
    blocklyType: 'jb_refuel_cell',
    category: 'Flight',
    label: 'collect fuel cell',
    codeSignature: 'refuel_cell()',
    concept: 'Resource management',
    explanation: 'Absorbs an orbital fuel cell at your current sector to recharge fuel.',
  },
  land_pad: {
    type: 'land_pad',
    blocklyType: 'jb_land_pad',
    category: 'Flight',
    label: 'dock on landing pad',
    codeSignature: 'land_pad()',
    concept: 'Precision docking',
    explanation: 'Touches down on the orbital landing pad when aligned at target altitude.',
  },
  set_brush_color: {
    type: 'set_brush_color',
    blocklyType: 'jb_set_brush_color',
    category: 'Pattern',
    label: 'set color brush',
    codeSignature: 'set_brush_color("coral", "square")',
    concept: 'State & attributes',
    explanation: 'Selects the active tile color and shape for your prism drone.',
  },
  stamp_tile: {
    type: 'stamp_tile',
    blocklyType: 'jb_stamp_tile',
    category: 'Pattern',
    label: 'stamp tile',
    codeSignature: 'stamp_tile()',
    concept: 'Pattern placement',
    explanation: 'Places a glowing tile on the mosaic board at the cursor position.',
  },
  move_cursor: {
    type: 'move_cursor',
    blocklyType: 'jb_move_cursor',
    category: 'Pattern',
    label: 'move brush cursor',
    codeSignature: 'move_cursor("E", 1)',
    concept: 'Grid coordinates',
    explanation: 'Moves the pattern brush cursor across the mosaic grid.',
  },
  mirror_stamp: {
    type: 'mirror_stamp',
    blocklyType: 'jb_mirror_stamp',
    category: 'Pattern',
    label: 'mirror stamp',
    codeSignature: 'mirror_stamp()',
    concept: 'Geometric symmetry',
    explanation: 'Stamps the current tile and its exact symmetrical reflection.',
  },
  move_crane: {
    type: 'move_crane',
    blocklyType: 'jb_move_crane',
    category: 'Build',
    label: 'move builder crane',
    codeSignature: 'move_crane("E", 1)',
    concept: 'Coordinate engineering',
    explanation: 'Positions the builder mech horizontally (E/W) or vertically (N/S) on site.',
  },
  place_pillar: {
    type: 'place_pillar',
    blocklyType: 'jb_place_pillar',
    category: 'Build',
    label: 'place support pillar',
    codeSignature: 'place_pillar()',
    concept: 'Grounded supports',
    explanation: 'Anchors a vertical support column onto solid terrain or another pillar.',
  },
  place_beam: {
    type: 'place_beam',
    blocklyType: 'jb_place_beam',
    category: 'Build',
    label: 'place steel beam',
    codeSignature: 'place_beam()',
    concept: 'Span engineering',
    explanation: 'Places a horizontal load-bearing beam connecting supports.',
  },
  place_deck: {
    type: 'place_deck',
    blocklyType: 'jb_place_deck',
    category: 'Build',
    label: 'place bridge deck',
    codeSignature: 'place_deck()',
    concept: 'Surface construction',
    explanation: 'Installs a roadway or floor deck section across your structure.',
  },
  place_wall: {
    type: 'place_wall',
    blocklyType: 'jb_place_wall',
    category: 'Build',
    label: 'place wall block',
    codeSignature: 'place_wall()',
    concept: 'Architectural enclosure',
    explanation: 'Builds a sturdy modular wall block for shelters and towers.',
  },
  run_load_test: {
    type: 'run_load_test',
    blocklyType: 'jb_run_load_test',
    category: 'Build',
    label: 'run load test',
    codeSignature: 'run_load_test()',
    concept: 'Structural verification',
    explanation: 'Tests your bridge or structure for grounded stability and weight safety.',
  },
  advance_belt: {
    type: 'advance_belt',
    blocklyType: 'jb_advance_belt',
    category: 'Factory',
    label: 'advance conveyor',
    codeSignature: 'advance_belt()',
    concept: 'Pipeline sequencing',
    explanation: 'Moves the active package forward along the automated conveyor belt.',
  },
  toggle_diverter: {
    type: 'toggle_diverter',
    blocklyType: 'jb_toggle_diverter',
    category: 'Factory',
    label: 'toggle diverter gate',
    codeSignature: 'toggle_diverter()',
    concept: 'State toggling',
    explanation: 'Switches the conveyor diverter gate between open and closed.',
  },
  process_item: {
    type: 'process_item',
    blocklyType: 'jb_process_item',
    category: 'Factory',
    label: 'run factory machine',
    codeSignature: 'process_item()',
    concept: 'Automated processing',
    explanation: 'Stamps and certifies the active package under the assembly machine.',
  },
  if_item_color: {
    type: 'if_item_color',
    blocklyType: 'jb_if_item_color',
    category: 'Factory',
    label: 'if sensor sees color',
    codeSignature: 'if item_color("red"):',
    concept: 'Color sensor branching',
    explanation: 'Inspects the color of the current conveyor package to choose a route.',
  },
  route_to_bin: {
    type: 'route_to_bin',
    blocklyType: 'jb_route_to_bin',
    category: 'Factory',
    label: 'route to bin',
    codeSignature: 'route_to_bin("red")',
    concept: 'Output routing',
    explanation: 'Sends the current package into the matching color collection chute.',
  },
  on_key_move: {
    type: 'on_key_move',
    blocklyType: 'jb_on_key_move',
    category: 'Arcade',
    label: 'on arrow key move',
    codeSignature: 'on_key_move("any"):',
    concept: 'Event-driven input',
    explanation: 'Moves the arcade hero whenever the player presses a movement key.',
  },
  on_collect_coin: {
    type: 'on_collect_coin',
    blocklyType: 'jb_on_collect_coin',
    category: 'Arcade',
    label: 'on collect coin',
    codeSignature: 'on_collect_coin():',
    concept: 'Collision events',
    explanation: 'Runs whenever the player touches a spinning coin in the arena.',
  },
  on_hit_hazard: {
    type: 'on_hit_hazard',
    blocklyType: 'jb_on_hit_hazard',
    category: 'Arcade',
    label: 'on hit hazard',
    codeSignature: 'on_hit_hazard():',
    concept: 'Hazard collision events',
    explanation: 'Runs whenever the player collides with a patrolling hazard.',
  },
  add_score: {
    type: 'add_score',
    blocklyType: 'jb_add_score',
    category: 'Arcade',
    label: 'add score',
    codeSignature: 'add_score(10)',
    concept: 'Game scoring state',
    explanation: 'Increases the player score counter by the chosen points.',
  },
  lose_life: {
    type: 'lose_life',
    blocklyType: 'jb_lose_life',
    category: 'Arcade',
    label: 'lose life',
    codeSignature: 'lose_life(1)',
    concept: 'Player health state',
    explanation: 'Subtracts a life when the hero touches a hazard.',
  },
  set_win_score: {
    type: 'set_win_score',
    blocklyType: 'jb_set_win_score',
    category: 'Arcade',
    label: 'set win score',
    codeSignature: 'set_win_score(30)',
    concept: 'Win condition rules',
    explanation: 'Sets the target score required to win your arcade game.',
  },
  spawn_coin: {
    type: 'spawn_coin',
    blocklyType: 'jb_spawn_coin',
    category: 'Arcade',
    label: 'spawn coin',
    codeSignature: 'spawn_coin(2, 2)',
    concept: 'Dynamic object spawning',
    explanation: 'Spawns a new collectible coin at the chosen arena coordinate.',
  },
  repeat_times: {
    type: 'repeat_times',
    blocklyType: 'jb_repeat_times',
    category: 'Loops',
    label: 'repeat N times',
    codeSignature: 'for _ in range(3):',
    concept: 'Counted loops',
    explanation: 'Repeats the indented lines underneath a fixed number of times.',
  },
  repeat_until_goal: {
    type: 'repeat_until_goal',
    blocklyType: 'jb_repeat_until_goal',
    category: 'Loops',
    label: 'repeat until goal',
    codeSignature: 'while not at_goal():',
    concept: 'Goal-terminated loops',
    explanation: 'Keeps running the indented block until the hero arrives at the goal.',
  },
  while_path_ahead: {
    type: 'while_path_ahead',
    blocklyType: 'jb_while_path_ahead',
    category: 'Loops',
    label: 'while path ahead',
    codeSignature: 'while path_ahead():',
    concept: 'Condition-controlled loops',
    explanation: 'Repeats while the tile ahead is clear and safe to enter.',
  },
  while_path_blocked: {
    type: 'while_path_blocked',
    blocklyType: 'jb_while_path_blocked',
    category: 'Loops',
    label: 'while path blocked',
    codeSignature: 'while path_blocked():',
    concept: 'Condition-controlled loops',
    explanation: 'Repeats while an obstacle blocks the tile directly ahead.',
  },
  if_path_ahead: {
    type: 'if_path_ahead',
    blocklyType: 'jb_if_path_ahead',
    category: 'Logic',
    label: 'if path ahead',
    codeSignature: 'if path_ahead():',
    concept: 'Conditional checks',
    explanation: 'Runs the indented lines only when the tile ahead is open.',
  },
  if_path_left: {
    type: 'if_path_left',
    blocklyType: 'jb_if_path_left',
    category: 'Logic',
    label: 'if path to left',
    codeSignature: 'if path_left():',
    concept: 'Directional sensing',
    explanation: 'Runs the indented lines only when a clear path exists on the left.',
  },
  if_path_right: {
    type: 'if_path_right',
    blocklyType: 'jb_if_path_right',
    category: 'Logic',
    label: 'if path to right',
    codeSignature: 'if path_right():',
    concept: 'Directional sensing',
    explanation: 'Runs the indented lines only when a clear path exists on the right.',
  },
  if_path_blocked: {
    type: 'if_path_blocked',
    blocklyType: 'jb_if_path_blocked',
    category: 'Logic',
    label: 'if path blocked',
    codeSignature: 'if path_blocked():',
    concept: 'Obstacle detection',
    explanation: 'Runs the indented lines when a wall, hazard, or locked gate is ahead.',
  },
  if_object_here: {
    type: 'if_object_here',
    blocklyType: 'jb_if_object_here',
    category: 'Logic',
    label: 'if item on tile',
    codeSignature: 'if item_here():',
    concept: 'Object sensing',
    explanation: 'Checks if a crystal, key, or battery is on the current tile.',
  },
  if_else_path_ahead: {
    type: 'if_else_path_ahead',
    blocklyType: 'jb_if_else_path_ahead',
    category: 'Logic',
    label: 'if path ahead / else',
    codeSignature: 'if path_ahead(): ... else:',
    concept: 'Two-way branching',
    explanation: 'Chooses the first branch when the path ahead is open, or the else branch otherwise.',
  },
  if_else_path_blocked: {
    type: 'if_else_path_blocked',
    blocklyType: 'jb_if_else_path_blocked',
    category: 'Logic',
    label: 'if path blocked / else',
    codeSignature: 'if path_blocked(): ... else:',
    concept: 'Two-way branching',
    explanation: 'Chooses the first branch when blocked, or the else branch when open.',
  },
  if_counter_compare: {
    type: 'if_counter_compare',
    blocklyType: 'jb_if_counter_compare',
    category: 'Logic',
    label: 'if counter compares to N',
    codeSignature: 'if counter > 2:',
    concept: 'Numeric comparisons',
    explanation: 'Compares the counter variable using >, <, or == to decide what runs next.',
  },
  if_logic_sensor: {
    type: 'if_logic_sensor',
    blocklyType: 'jb_if_logic_sensor',
    category: 'Logic',
    label: 'if compound sensor logic',
    codeSignature: 'if path_ahead() and item_here():',
    concept: 'Boolean logic (AND / OR / NOT)',
    explanation: 'Combines two sensor conditions with and/or, or negates one with not.',
  },
  collect_item: {
    type: 'collect_item',
    blocklyType: 'jb_collect_item',
    category: 'Actions',
    label: 'collect item',
    codeSignature: 'collect_item()',
    concept: 'Object interaction',
    explanation: 'Collects a crystal, key, or battery on the current tile.',
  },
  open_door: {
    type: 'open_door',
    blocklyType: 'jb_open_door',
    category: 'Actions',
    label: 'unlock door',
    codeSignature: 'open_door()',
    concept: 'State-dependent actions',
    explanation: 'Uses a collected key to unlock a gate directly ahead.',
  },
  activate_switch: {
    type: 'activate_switch',
    blocklyType: 'jb_activate_switch',
    category: 'Actions',
    label: 'activate switch',
    codeSignature: 'activate_switch()',
    concept: 'Environmental triggers',
    explanation: 'Activates the floor switch on the current tile to raise energy bridges.',
  },
  wait: {
    type: 'wait',
    blocklyType: 'jb_wait',
    category: 'Actions',
    label: 'wait 1 tick',
    codeSignature: 'wait()',
    concept: 'Timing control',
    explanation: 'Pauses for one execution tick.',
  },
  set_counter: {
    type: 'set_counter',
    blocklyType: 'jb_set_counter',
    category: 'Data',
    label: 'set counter to N',
    codeSignature: 'counter = 2',
    concept: 'Variables',
    explanation: 'Stores a starting number inside the counter variable.',
  },
  change_counter: {
    type: 'change_counter',
    blocklyType: 'jb_change_counter',
    category: 'Data',
    label: 'change counter by N',
    codeSignature: 'counter += 1',
    concept: 'Variable updates',
    explanation: 'Adds to or subtracts from the counter variable.',
  },
  repeat_counter: {
    type: 'repeat_counter',
    blocklyType: 'jb_repeat_counter',
    category: 'Loops',
    label: 'repeat counter times',
    codeSignature: 'for _ in range(counter):',
    concept: 'Variable-controlled loops',
    explanation: 'Repeats the indented block as many times as the current counter value.',
  },
  define_function: {
    type: 'define_function',
    blocklyType: 'jb_define_function',
    category: 'Functions',
    label: 'define routine',
    codeSignature: 'def patrol():',
    concept: 'Reusable functions',
    explanation: 'Packages a group of steps under a reusable routine name.',
  },
  call_function: {
    type: 'call_function',
    blocklyType: 'jb_call_function',
    category: 'Functions',
    label: 'call routine',
    codeSignature: 'patrol()',
    concept: 'Function calls',
    explanation: 'Runs a named routine defined earlier in your program.',
  },
};

export interface CodeLineExplanation {
  lineNumber: number;
  code: string;
  blockType?: CodingLabBlockType;
  blockLabel?: string;
  blockId?: string;
}

export interface GeneratedCodeResult {
  code: string;
  lines: CodeLineExplanation[];
  conceptsUsed: string[];
  unsupportedBlocks: string[];
}

const SENSOR_TO_CODE: Record<SensorPredicateId, string> = {
  path_ahead: 'path_ahead()',
  path_left: 'path_left()',
  path_right: 'path_right()',
  path_blocked: 'path_blocked()',
  object_here: 'item_here()',
};

const CODE_TO_SENSOR: Record<string, SensorPredicateId> = {
  'path_ahead()': 'path_ahead',
  'path_left()': 'path_left',
  'path_right()': 'path_right',
  'path_blocked()': 'path_blocked',
  'item_here()': 'object_here',
  'object_here()': 'object_here',
};

function sanitizeRoutineName(raw?: string): string {
  const cleaned = String(raw || 'routine_1')
    .trim()
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^([0-9])/, '_$1')
    .slice(0, 32);
  return cleaned || 'routine_1';
}

/**
 * Generates clean, beginner-friendly Python-inspired code from a CompiledProgramAst.
 */
export function generatePythonLikeCodeFromAst(ast: CompiledProgramAst): GeneratedCodeResult {
  const lines: CodeLineExplanation[] = [];
  const conceptsSet = new Set<string>();
  const unsupportedBlocks = [...(ast.unknownBlocks || [])];

  const pushLine = (
    indent: number,
    text: string,
    blockType?: CodingLabBlockType,
    blockId?: string
  ) => {
    const prefix = '  '.repeat(indent);
    if (blockType && BLOCK_METADATA_REGISTRY[blockType]) {
      conceptsSet.add(BLOCK_METADATA_REGISTRY[blockType].concept);
    }
    lines.push({
      lineNumber: lines.length + 1,
      code: `${prefix}${text}`,
      blockType,
      blockLabel: blockType ? BLOCK_METADATA_REGISTRY[blockType]?.label : undefined,
      ...(blockId ? { blockId } : {}),
    });
  };

  const emitBody = (nodes: CommandNode[] | undefined, indent: number) => {
    if (!nodes || nodes.length === 0) {
      pushLine(indent, 'pass');
      return;
    }
    for (const node of nodes) {
      emitNode(node, indent);
    }
  };

  const emitNode = (node: CommandNode, indent: number) => {
    switch (node.type) {
      case 'move_forward':
        pushLine(indent, 'move_forward()', node.type, node.id);
        break;
      case 'move_backward':
        pushLine(indent, 'move_backward()', node.type, node.id);
        break;
      case 'turn_left':
        pushLine(indent, 'turn_left()', node.type, node.id);
        break;
      case 'turn_right':
        pushLine(indent, 'turn_right()', node.type, node.id);
        break;
      case 'face_direction':
        pushLine(indent, `face_direction("${node.direction || 'E'}")`, node.type, node.id);
        break;
      case 'turn_degrees':
        pushLine(indent, `turn_degrees(${node.degrees ?? 90})`, node.type, node.id);
        break;
      case 'move_steps':
        pushLine(indent, `move_steps(${node.count ?? 2})`, node.type, node.id);
        break;
      case 'jump':
        pushLine(indent, 'jump()', node.type, node.id);
        break;
      case 'fly_forward':
        pushLine(indent, 'fly_forward()', node.type, node.id);
        break;
      case 'swoop_collect':
        pushLine(indent, 'swoop_collect()', node.type, node.id);
        break;
      case 'deliver_nest':
        pushLine(indent, 'deliver_nest()', node.type, node.id);
        break;
      case 'thrust_forward':
        pushLine(indent, 'thrust_forward()', node.type, node.id);
        break;
      case 'boost_thrust':
        pushLine(indent, 'boost_thrust()', node.type, node.id);
        break;
      case 'steer_left':
        pushLine(indent, 'steer_left()', node.type, node.id);
        break;
      case 'steer_right':
        pushLine(indent, 'steer_right()', node.type, node.id);
        break;
      case 'change_altitude':
        pushLine(indent, `change_altitude(${node.altitudeDelta ?? 1})`, node.type, node.id);
        break;
      case 'refuel_cell':
        pushLine(indent, 'refuel_cell()', node.type, node.id);
        break;
      case 'land_pad':
        pushLine(indent, 'land_pad()', node.type, node.id);
        break;
      case 'set_brush_color':
        pushLine(indent, `set_brush_color("${node.color || 'coral'}", "${node.shape || 'square'}")`, node.type, node.id);
        break;
      case 'stamp_tile':
        pushLine(indent, 'stamp_tile()', node.type, node.id);
        break;
      case 'move_cursor':
        pushLine(indent, `move_cursor("${node.direction || 'E'}", ${node.count ?? 1})`, node.type, node.id);
        break;
      case 'mirror_stamp':
        pushLine(indent, 'mirror_stamp()', node.type, node.id);
        break;
      case 'move_crane':
        pushLine(indent, `move_crane("${node.direction || 'E'}", ${node.count ?? 1})`, node.type, node.id);
        break;
      case 'place_pillar':
        pushLine(indent, 'place_pillar()', node.type, node.id);
        break;
      case 'place_beam':
        pushLine(indent, 'place_beam()', node.type, node.id);
        break;
      case 'place_deck':
        pushLine(indent, 'place_deck()', node.type, node.id);
        break;
      case 'place_wall':
        pushLine(indent, 'place_wall()', node.type, node.id);
        break;
      case 'run_load_test':
        pushLine(indent, 'run_load_test()', node.type, node.id);
        break;
      case 'advance_belt':
        pushLine(indent, 'advance_belt()', node.type, node.id);
        break;
      case 'toggle_diverter':
        pushLine(indent, 'toggle_diverter()', node.type, node.id);
        break;
      case 'process_item':
        pushLine(indent, 'process_item()', node.type, node.id);
        break;
      case 'if_item_color':
        pushLine(indent, `if item_color("${node.color || 'red'}"):`, node.type, node.id);
        emitBody(node.body, indent + 1);
        if (node.elseBody && node.elseBody.length > 0) {
          pushLine(indent, 'else:', node.type, node.id);
          emitBody(node.elseBody, indent + 1);
        }
        break;
      case 'route_to_bin':
        pushLine(indent, `route_to_bin("${node.binName || node.color || 'red'}")`, node.type, node.id);
        break;
      case 'on_key_move':
        pushLine(indent, `on_key_move("${node.keyName || 'any'}"):`, node.type, node.id);
        if (node.body && node.body.length > 0) emitBody(node.body, indent + 1);
        else pushLine(indent + 1, 'pass');
        break;
      case 'on_collect_coin':
        pushLine(indent, 'on_collect_coin():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'on_hit_hazard':
        pushLine(indent, 'on_hit_hazard():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'add_score':
        pushLine(indent, `add_score(${node.delta ?? node.value ?? 10})`, node.type, node.id);
        break;
      case 'lose_life':
        pushLine(indent, `lose_life(${node.count ?? 1})`, node.type, node.id);
        break;
      case 'set_win_score':
        pushLine(indent, `set_win_score(${node.value ?? 30})`, node.type, node.id);
        break;
      case 'spawn_coin':
        pushLine(indent, `spawn_coin(${node.x ?? 2}, ${node.y ?? 2})`, node.type, node.id);
        break;
      case 'collect_item':
        pushLine(indent, 'collect_item()', node.type, node.id);
        break;
      case 'open_door':
        pushLine(indent, 'open_door()', node.type, node.id);
        break;
      case 'activate_switch':
        pushLine(indent, 'activate_switch()', node.type, node.id);
        break;
      case 'wait':
        pushLine(indent, 'wait()', node.type, node.id);
        break;
      case 'set_counter':
        pushLine(indent, `counter = ${node.value ?? 1}`, node.type, node.id);
        break;
      case 'change_counter': {
        const delta = node.delta ?? 1;
        if (delta < 0) {
          pushLine(indent, `counter -= ${Math.abs(delta)}`, node.type, node.id);
        } else {
          pushLine(indent, `counter += ${delta}`, node.type, node.id);
        }
        break;
      }
      case 'repeat_times':
        pushLine(indent, `for _ in range(${node.count ?? 2}):`, node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'repeat_counter':
        pushLine(indent, 'for _ in range(counter):', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'repeat_until_goal':
        pushLine(indent, 'while not at_goal():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'while_path_ahead':
        pushLine(indent, 'while path_ahead():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'while_path_blocked':
        pushLine(indent, 'while path_blocked():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_path_ahead':
        pushLine(indent, 'if path_ahead():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_path_left':
        pushLine(indent, 'if path_left():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_path_right':
        pushLine(indent, 'if path_right():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_path_blocked':
        pushLine(indent, 'if path_blocked():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_object_here':
        pushLine(indent, 'if item_here():', node.type, node.id);
        emitBody(node.body, indent + 1);
        break;
      case 'if_else_path_ahead':
        pushLine(indent, 'if path_ahead():', node.type, node.id);
        emitBody(node.body, indent + 1);
        pushLine(indent, 'else:', node.type, node.id);
        emitBody(node.elseBody, indent + 1);
        break;
      case 'if_else_path_blocked':
        pushLine(indent, 'if path_blocked():', node.type, node.id);
        emitBody(node.body, indent + 1);
        pushLine(indent, 'else:', node.type, node.id);
        emitBody(node.elseBody, indent + 1);
        break;
      case 'if_counter_compare': {
        const op = node.compareOp || '>';
        const val = node.value ?? 1;
        pushLine(indent, `if counter ${op} ${val}:`, node.type, node.id);
        emitBody(node.body, indent + 1);
        if (node.elseBody && node.elseBody.length > 0) {
          pushLine(indent, 'else:', node.type, node.id);
          emitBody(node.elseBody, indent + 1);
        }
        break;
      }
      case 'if_logic_sensor': {
        const op = node.logicOp || 'AND';
        const sA = SENSOR_TO_CODE[node.sensorA || 'path_ahead'] || 'path_ahead()';
        const sB = SENSOR_TO_CODE[node.sensorB || 'object_here'] || 'item_here()';
        const expr =
          op === 'NOT'
            ? `not ${sA}`
            : op === 'OR'
              ? `${sA} or ${sB}`
              : `${sA} and ${sB}`;
        pushLine(indent, `if ${expr}:`, node.type, node.id);
        emitBody(node.body, indent + 1);
        if (node.elseBody && node.elseBody.length > 0) {
          pushLine(indent, 'else:', node.type, node.id);
          emitBody(node.elseBody, indent + 1);
        }
        break;
      }
      case 'call_function':
        pushLine(indent, `${sanitizeRoutineName(node.fnName)}()`, node.type, node.id);
        break;
      case 'define_function':
        break;
      default:
        unsupportedBlocks.push(String(node.type));
        break;
    }
  };

  // Emit function definitions first so learners see top-down structure clearly
  const fnEntries = Object.entries(ast.functions || {});
  for (const [fnName, fnBody] of fnEntries) {
    pushLine(0, `def ${sanitizeRoutineName(fnName)}():`, 'define_function');
    emitBody(fnBody, 1);
    lines.push({ lineNumber: lines.length + 1, code: '' });
  }

  for (const node of ast.main || []) {
    emitNode(node, 0);
  }

  // Trim trailing empty line
  while (lines.length > 0 && lines[lines.length - 1].code === '') {
    lines.pop();
  }

  const code = lines.map((l) => l.code).join('\n');
  return {
    code,
    lines,
    conceptsUsed: Array.from(conceptsSet),
    unsupportedBlocks: Array.from(new Set(unsupportedBlocks)),
  };
}

export interface TextSyntaxError {
  lineNumber: number;
  message: string;
}

export interface ParsedTextProgramResult {
  ok: boolean;
  ast: CompiledProgramAst;
  errors: TextSyntaxError[];
  lineCount: number;
}

const FORBIDDEN_PATTERNS: Array<{ re: RegExp; message: string }> = [
  { re: /\b(eval|exec|Function|import|require|fetch|XMLHttpRequest)\b/, message: 'Only Coding Lab movement, loop, logic, counter, and routine commands are allowed.' },
  { re: /\b(window|document|globalThis|process|localStorage|sessionStorage)\b/, message: 'System or browser objects cannot be accessed inside Coding Lab code.' },
  { re: /(__proto__|constructor|prototype)/, message: 'Unsafe property keywords are not permitted.' },
  { re: /[;`]/, message: 'Write one command per line without semicolons or backticks.' },
];

const RESERVED_FUNCTION_NAMES = new Set([
  'move_forward',
  'move_backward',
  'move_steps',
  'turn_left',
  'turn_right',
  'face_direction',
  'turn_degrees',
  'jump',
  'fly_forward',
  'swoop_collect',
  'deliver_nest',
  'thrust_forward',
  'boost_thrust',
  'steer_left',
  'steer_right',
  'change_altitude',
  'refuel_cell',
  'land_pad',
  'set_brush_color',
  'stamp_tile',
  'move_cursor',
  'mirror_stamp',
  'move_crane',
  'place_pillar',
  'place_beam',
  'place_deck',
  'place_wall',
  'run_load_test',
  'advance_belt',
  'toggle_diverter',
  'process_item',
  'item_color',
  'route_to_bin',
  'on_key_move',
  'on_collect_coin',
  'on_hit_hazard',
  'add_score',
  'lose_life',
  'set_win_score',
  'spawn_coin',
  'collect_item',
  'open_door',
  'activate_switch',
  'wait',
  'range',
  'at_goal',
  'path_ahead',
  'path_left',
  'path_right',
  'path_blocked',
  'item_here',
  'object_here',
  'pass',
  'if',
  'else',
  'for',
  'while',
  'def',
  'not',
  'and',
  'or',
  'counter',
]);

function countIndentSpaces(rawLine: string): number {
  let spaces = 0;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (ch === ' ') spaces += 1;
    else if (ch === '\t') spaces += 2;
    else break;
  }
  return spaces;
}

function stripInlineComment(line: string): string {
  let inQuotes: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === inQuotes) inQuotes = null;
    } else if (ch === '"' || ch === "'") {
      inQuotes = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Safely parses beginner Python-inspired text code into a strictly validated CompiledProgramAst.
 * Never evaluates JavaScript; enforces strict allowlist, nesting depth, line limits, and node limits.
 */
export function parsePythonLikeCodeToAst(
  source: string,
  allowedBlocks?: CodingLabBlockType[],
  options?: { maxLength?: number; maxLines?: number; maxNesting?: number }
): ParsedTextProgramResult {
  const maxLength = options?.maxLength ?? MAX_TEXT_CODE_LENGTH;
  const maxLines = options?.maxLines ?? MAX_TEXT_CODE_LINES;
  const maxNesting = options?.maxNesting ?? MAX_TEXT_NESTING_DEPTH;

  const allowedSet = allowedBlocks ? new Set<string>(allowedBlocks) : null;
  const blocksPresent: Record<string, number> = {};
  const disallowedBlocks: string[] = [];
  const unknownBlocks: string[] = [];
  const errors: TextSyntaxError[] = [];

  const main: CommandNode[] = [];
  const functions: Record<string, CommandNode[]> = {};
  let totalBlocks = 0;

  const emptyAst = (): CompiledProgramAst => ({
    schemaVersion: 'game-v2',
    main,
    functions,
    totalBlocks,
    blocksPresent,
    disallowedBlocks: Array.from(new Set(disallowedBlocks)),
    unknownBlocks: Array.from(new Set(unknownBlocks)),
  });

  if (typeof source !== 'string') {
    errors.push({ lineNumber: 1, message: 'Write at least one command before pressing Run.' });
    return { ok: false, ast: emptyAst(), errors, lineCount: 0 };
  }

  if (source.length > maxLength) {
    errors.push({
      lineNumber: 1,
      message: `Program is too long (${source.length} characters). Keep your code under ${maxLength} characters.`,
    });
    return { ok: false, ast: emptyAst(), errors, lineCount: source.split(/\r?\n/).length };
  }

  const rawLines = source.split(/\r?\n/);
  if (rawLines.length > maxLines) {
    errors.push({
      lineNumber: maxLines,
      message: `Too many lines (${rawLines.length}). Keep your program to ${maxLines} lines or fewer.`,
    });
    return { ok: false, ast: emptyAst(), errors, lineCount: rawLines.length };
  }

  const recordBlock = (type: CodingLabBlockType, lineNumber: number): boolean => {
    if (totalBlocks >= MAX_AST_NODES) {
      errors.push({
        lineNumber,
        message: `Program exceeds the maximum of ${MAX_AST_NODES} commands.`,
      });
      return false;
    }
    totalBlocks += 1;
    if (!SUPPORTED_BLOCK_TYPES.has(type)) {
      unknownBlocks.push(type);
      return false;
    }
    blocksPresent[type] = (blocksPresent[type] || 0) + 1;
    if (allowedSet && !allowedSet.has(type)) {
      disallowedBlocks.push(type);
    }
    return true;
  };

  interface TokenLine {
    lineNumber: number;
    indent: number;
    text: string;
  }

  const cleanedLines: TokenLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNumber = i + 1;
    const withoutComment = stripInlineComment(rawLines[i]);
    const trimmed = withoutComment.trim();
    if (!trimmed) continue;

    for (const check of FORBIDDEN_PATTERNS) {
      if (check.re.test(trimmed)) {
        errors.push({ lineNumber, message: check.message });
      }
    }

    cleanedLines.push({
      lineNumber,
      indent: countIndentSpaces(withoutComment),
      text: trimmed,
    });
  }

  if (errors.length > 0) {
    return { ok: false, ast: emptyAst(), errors, lineCount: rawLines.length };
  }

  let cursor = 0;

  const parseBlock = (expectedMinIndent: number, depth: number): CommandNode[] => {
    if (depth > maxNesting) {
      const ln = cleanedLines[cursor]?.lineNumber ?? 1;
      errors.push({
        lineNumber: ln,
        message: `Code is nested too deeply (max ${maxNesting} levels).`,
      });
      return [];
    }

    const nodes: CommandNode[] = [];
    let blockIndent: number | null = null;

    while (cursor < cleanedLines.length) {
      const entry = cleanedLines[cursor];
      if (entry.indent < expectedMinIndent) {
        break;
      }
      if (blockIndent === null) {
        blockIndent = entry.indent;
      } else if (entry.indent < blockIndent) {
        break;
      } else if (entry.indent > blockIndent) {
        errors.push({
          lineNumber: entry.lineNumber,
          message: 'Unexpected indentation. Align commands inside the same block evenly.',
        });
        cursor += 1;
        continue;
      }

      const line = entry.text;
      const ln = entry.lineNumber;
      const id = `txt_l${ln}_${totalBlocks + 1}`;

      if (line === 'pass') {
        cursor += 1;
        continue;
      }

      // Check for `else:` at block level without matching preceding `if`
      if (/^else\s*:$/.test(line)) {
        errors.push({
          lineNumber: ln,
          message: '"else:" must appear right after an "if ...:" block at the same indentation.',
        });
        cursor += 1;
        continue;
      }

      // Function definition: def routine_name():
      const defMatch = /^def\s+([a-zA-Z_][a-zA-Z0-9_]{0,31})\s*\(\s*\)\s*:$/.exec(line);
      if (defMatch) {
        if (depth > 0) {
          errors.push({
            lineNumber: ln,
            message: 'Define routines at the top level (no leading spaces before "def").',
          });
          cursor += 1;
          continue;
        }
        const fnName = defMatch[1];
        if (RESERVED_FUNCTION_NAMES.has(fnName)) {
          errors.push({
            lineNumber: ln,
            message: `"${fnName}" is a built-in command name. Choose a different routine name.`,
          });
          cursor += 1;
          continue;
        }
        recordBlock('define_function', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        functions[fnName] = body;
        continue;
      }

      // Counted loop: for _ in range(N): or for i in range(N): or repeat(N):
      const rangeNumMatch =
        /^(?:for\s+[a-zA-Z_][a-zA-Z0-9_]*\s+in\s+range\s*\(\s*(\d+)\s*\)|repeat\s*\(\s*(\d+)\s*\))\s*:$/.exec(
          line
        );
      if (rangeNumMatch) {
        const rawN = Number(rangeNumMatch[1] ?? rangeNumMatch[2]);
        if (!Number.isInteger(rawN) || rawN < 1 || rawN > 20) {
          errors.push({
            lineNumber: ln,
            message: 'Repeat count must be a whole number from 1 to 20.',
          });
          cursor += 1;
          continue;
        }
        recordBlock('repeat_times', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'repeat_times', count: rawN, body });
        continue;
      }

      // Counter-controlled loop: for _ in range(counter): or repeat(counter):
      if (
        /^(?:for\s+[a-zA-Z_][a-zA-Z0-9_]*\s+in\s+range\s*\(\s*counter\s*\)|repeat\s*\(\s*counter\s*\))\s*:$/.test(
          line
        )
      ) {
        recordBlock('repeat_counter', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'repeat_counter', body });
        continue;
      }

      // While loops
      if (/^while\s+not\s+at_goal\s*\(\s*\)\s*:$/.test(line)) {
        recordBlock('repeat_until_goal', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'repeat_until_goal', body });
        continue;
      }
      if (/^while\s+path_ahead\s*\(\s*\)\s*:$/.test(line)) {
        recordBlock('while_path_ahead', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'while_path_ahead', body });
        continue;
      }
      if (/^while\s+path_blocked\s*\(\s*\)\s*:$/.test(line)) {
        recordBlock('while_path_blocked', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'while_path_blocked', body });
        continue;
      }

      // Arcade event handlers: on_key_move("any"):, on_collect_coin():, on_hit_hazard():
      const onKeyMatch = /^on_key_move\s*\(\s*(?:["'](up|down|left|right|any)["'])?\s*\)\s*:$/.exec(line);
      if (onKeyMatch) {
        const keyArg = (onKeyMatch[1] || 'any').toLowerCase();
        recordBlock('on_key_move', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({
          id,
          type: 'on_key_move',
          ...(keyArg !== 'any' ? { keyName: keyArg as 'up' | 'down' | 'left' | 'right' } : {}),
          body,
        });
        continue;
      }
      if (/^on_collect_coin\s*\(\s*\)\s*:$/.test(line)) {
        recordBlock('on_collect_coin', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'on_collect_coin', body });
        continue;
      }
      if (/^on_hit_hazard\s*\(\s*\)\s*:$/.test(line)) {
        recordBlock('on_hit_hazard', ln);
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);
        nodes.push({ id, type: 'on_hit_hazard', body });
        continue;
      }

      // Conditionals: if <expr>:
      const ifMatch = /^if\s+(.+?)\s*:$/.exec(line);
      if (ifMatch) {
        const condExpr = ifMatch[1].trim();
        cursor += 1;
        const body = parseIndentedBody(entry.indent, depth + 1, ln);

        // Check for optional matching `else:` at the exact same indent
        let elseBody: CommandNode[] | undefined;
        let hasElse = false;
        if (
          cursor < cleanedLines.length &&
          cleanedLines[cursor].indent === entry.indent &&
          /^else\s*:$/.test(cleanedLines[cursor].text)
        ) {
          hasElse = true;
          const elseLineNum = cleanedLines[cursor].lineNumber;
          cursor += 1;
          elseBody = parseIndentedBody(entry.indent, depth + 1, elseLineNum);
        }

        const condNode = buildConditionNode(condExpr, id, ln, body, hasElse ? elseBody : undefined);
        if (condNode) {
          nodes.push(condNode);
        }
        continue;
      }

      // Simple statement lines
      const stmtNode = parseSingleStatement(line, id, ln);
      if (stmtNode) {
        nodes.push(stmtNode);
      }
      cursor += 1;
    }

    return nodes;
  };

  const parseIndentedBody = (parentIndent: number, depth: number, headerLine: number): CommandNode[] => {
    if (cursor >= cleanedLines.length || cleanedLines[cursor].indent <= parentIndent) {
      errors.push({
        lineNumber: headerLine,
        message: 'Indent at least one command by 2 spaces under this line.',
      });
      return [];
    }
    return parseBlock(parentIndent + 1, depth);
  };

  const buildConditionNode = (
    rawExpr: string,
    id: string,
    lineNumber: number,
    body: CommandNode[],
    elseBody?: CommandNode[]
  ): CommandNode | null => {
    const expr = rawExpr.replace(/\s+/g, ' ').trim();

    // Factory color sensor: item_color("red")
    const itemColorMatch = /^item_color\s*\(\s*["'](red|blue|gold|green)["']\s*\)$/i.exec(expr);
    if (itemColorMatch) {
      recordBlock('if_item_color', lineNumber);
      return {
        id,
        type: 'if_item_color',
        color: itemColorMatch[1].toLowerCase(),
        body,
        ...(elseBody ? { elseBody } : {}),
      };
    }

    // Counter comparison: counter > 2 | counter < 3 | counter == 1
    const cmpMatch = /^counter\s*(==|>|<)\s*(\d+)$/.exec(expr);
    if (cmpMatch) {
      const compareOp = cmpMatch[1] as ComparisonOperator;
      const val = Math.max(0, Math.min(20, Number(cmpMatch[2])));
      recordBlock('if_counter_compare', lineNumber);
      return {
        id,
        type: 'if_counter_compare',
        compareOp,
        value: val,
        body,
        ...(elseBody ? { elseBody } : {}),
      };
    }

    // Compound boolean NOT: not path_ahead()
    const notMatch = /^not\s+([a-z_]+\(\s*\))$/.exec(expr);
    if (notMatch) {
      const sensorKey = notMatch[1].replace(/\s+/g, '');
      const sensorA = CODE_TO_SENSOR[sensorKey];
      if (!sensorA) {
        errors.push({
          lineNumber,
          message: `Unknown sensor "${notMatch[1]}". Try path_ahead(), path_left(), path_right(), path_blocked(), or item_here().`,
        });
        return null;
      }
      recordBlock('if_logic_sensor', lineNumber);
      return {
        id,
        type: 'if_logic_sensor',
        logicOp: 'NOT',
        sensorA,
        body,
        ...(elseBody ? { elseBody } : {}),
      };
    }

    // Compound boolean AND / OR: path_ahead() and item_here()
    const compoundMatch = /^([a-z_]+\(\s*\))\s+(and|or)\s+([a-z_]+\(\s*\))$/.exec(expr);
    if (compoundMatch) {
      const sensorA = CODE_TO_SENSOR[compoundMatch[1].replace(/\s+/g, '')];
      const sensorB = CODE_TO_SENSOR[compoundMatch[3].replace(/\s+/g, '')];
      if (!sensorA || !sensorB) {
        errors.push({
          lineNumber,
          message: 'Use valid sensors with "and"/"or", such as path_ahead(), path_left(), path_right(), path_blocked(), or item_here().',
        });
        return null;
      }
      const logicOp: LogicOperator = compoundMatch[2] === 'or' ? 'OR' : 'AND';
      recordBlock('if_logic_sensor', lineNumber);
      return {
        id,
        type: 'if_logic_sensor',
        logicOp,
        sensorA,
        sensorB,
        body,
        ...(elseBody ? { elseBody } : {}),
      };
    }

    const compact = expr.replace(/\s+/g, '');
    if (compact === 'path_ahead()') {
      const type: CodingLabBlockType = elseBody ? 'if_else_path_ahead' : 'if_path_ahead';
      recordBlock(type, lineNumber);
      return { id, type, body, ...(elseBody ? { elseBody } : {}) };
    }
    if (compact === 'path_blocked()') {
      const type: CodingLabBlockType = elseBody ? 'if_else_path_blocked' : 'if_path_blocked';
      recordBlock(type, lineNumber);
      return { id, type, body, ...(elseBody ? { elseBody } : {}) };
    }
    if (compact === 'path_left()') {
      if (elseBody) {
        errors.push({
          lineNumber,
          message: 'Use "else:" with path_ahead(), path_blocked(), counter comparisons, or compound logic.',
        });
        return null;
      }
      recordBlock('if_path_left', lineNumber);
      return { id, type: 'if_path_left', body };
    }
    if (compact === 'path_right()') {
      if (elseBody) {
        errors.push({
          lineNumber,
          message: 'Use "else:" with path_ahead(), path_blocked(), counter comparisons, or compound logic.',
        });
        return null;
      }
      recordBlock('if_path_right', lineNumber);
      return { id, type: 'if_path_right', body };
    }
    if (compact === 'item_here()' || compact === 'object_here()') {
      if (elseBody) {
        errors.push({
          lineNumber,
          message: 'Use "else:" with path_ahead(), path_blocked(), counter comparisons, or compound logic.',
        });
        return null;
      }
      recordBlock('if_object_here', lineNumber);
      return { id, type: 'if_object_here', body };
    }

    errors.push({
      lineNumber,
      message: `Unrecognized condition "${rawExpr}". Try path_ahead(), path_left(), path_right(), path_blocked(), item_here(), or counter > 1.`,
    });
    return null;
  };

  const parseSingleStatement = (
    line: string,
    id: string,
    lineNumber: number
  ): CommandNode | null => {
    // Counter assignments
    const setCounterMatch = /^counter\s*=\s*(\d+)$/.exec(line);
    if (setCounterMatch) {
      const val = Number(setCounterMatch[1]);
      if (!Number.isInteger(val) || val < 0 || val > 20) {
        errors.push({ lineNumber, message: 'Counter value must be a whole number from 0 to 20.' });
        return null;
      }
      recordBlock('set_counter', lineNumber);
      return { id, type: 'set_counter', value: val };
    }

    const changeCounterMatch = /^counter\s*(\+=|-=)\s*(\d+)$/.exec(line);
    if (changeCounterMatch) {
      const rawAmount = Number(changeCounterMatch[2]);
      const delta = changeCounterMatch[1] === '-=' ? -rawAmount : rawAmount;
      if (!Number.isInteger(rawAmount) || delta < -10 || delta > 10) {
        errors.push({ lineNumber, message: 'Counter change must be between -10 and +10.' });
        return null;
      }
      recordBlock('change_counter', lineNumber);
      return { id, type: 'change_counter', delta };
    }

    // Parameterized commands
    const moveStepsMatch = /^move_steps\s*\(\s*(\d+)\s*\)$/.exec(line);
    if (moveStepsMatch) {
      const count = Number(moveStepsMatch[1]);
      if (!Number.isInteger(count) || count < 1 || count > 20) {
        errors.push({ lineNumber, message: 'move_steps(...) expects a whole number from 1 to 20.' });
        return null;
      }
      recordBlock('move_steps', lineNumber);
      return { id, type: 'move_steps', count };
    }

    const faceDirMatch = /^face_direction\s*\(\s*["'](N|E|S|W|north|east|south|west)["']\s*\)$/i.exec(line);
    if (faceDirMatch) {
      const rawDir = faceDirMatch[1].toUpperCase()[0] as CardinalDirection;
      recordBlock('face_direction', lineNumber);
      return { id, type: 'face_direction', direction: rawDir };
    }

    const turnDegMatch = /^turn_degrees\s*\(\s*(-?\d+)\s*\)$/.exec(line);
    if (turnDegMatch) {
      const deg = Number(turnDegMatch[1]);
      if (deg !== 90 && deg !== 180 && deg !== 270 && deg !== -90) {
        errors.push({
          lineNumber,
          message: 'turn_degrees(...) supports 90, 180, 270, or -90 degrees.',
        });
        return null;
      }
      recordBlock('turn_degrees', lineNumber);
      return { id, type: 'turn_degrees', degrees: deg as 90 | 180 | 270 | -90 };
    }

    // Multi-engine parameterized commands
    const altMatch = /^change_altitude\s*\(\s*(-?\d+)\s*\)$/.exec(line);
    if (altMatch) {
      const delta = Number(altMatch[1]) < 0 ? -1 : 1;
      recordBlock('change_altitude', lineNumber);
      return { id, type: 'change_altitude', altitudeDelta: delta };
    }

    const brushMatch = /^set_brush_color\s*\(\s*["']([a-z]+)["'](?:\s*,\s*["']([a-z]+)["'])?\s*\)$/i.exec(line);
    if (brushMatch) {
      recordBlock('set_brush_color', lineNumber);
      return {
        id,
        type: 'set_brush_color',
        color: brushMatch[1].toLowerCase(),
        ...(brushMatch[2] ? { shape: brushMatch[2].toLowerCase() } : {}),
      };
    }

    const cursorCraneMatch = /^(move_cursor|move_crane)\s*\(\s*["'](N|E|S|W)["'](?:\s*,\s*(\d+))?\s*\)$/i.exec(line);
    if (cursorCraneMatch) {
      const blockType = cursorCraneMatch[1] as 'move_cursor' | 'move_crane';
      const count = Math.max(1, Math.min(8, Number(cursorCraneMatch[3] || 1)));
      recordBlock(blockType, lineNumber);
      return {
        id,
        type: blockType,
        direction: cursorCraneMatch[2].toUpperCase() as CardinalDirection,
        count,
      };
    }

    const routeBinMatch = /^route_to_bin\s*\(\s*["'](red|blue|gold|green)["']\s*\)$/i.exec(line);
    if (routeBinMatch) {
      const bin = routeBinMatch[1].toLowerCase();
      recordBlock('route_to_bin', lineNumber);
      return { id, type: 'route_to_bin', binName: bin, color: bin };
    }

    const addScoreMatch = /^add_score\s*\(\s*(-?\d+)\s*\)$/.exec(line);
    if (addScoreMatch) {
      const delta = Math.max(-50, Math.min(100, Number(addScoreMatch[1])));
      recordBlock('add_score', lineNumber);
      return { id, type: 'add_score', delta };
    }

    const loseLifeMatch = /^lose_life\s*\(\s*(\d*)\s*\)$/.exec(line);
    if (loseLifeMatch) {
      const count = Math.max(1, Math.min(3, Number(loseLifeMatch[1] || 1)));
      recordBlock('lose_life', lineNumber);
      return { id, type: 'lose_life', count };
    }

    const winScoreMatch = /^set_win_score\s*\(\s*(\d+)\s*\)$/.exec(line);
    if (winScoreMatch) {
      const value = Math.max(5, Math.min(500, Number(winScoreMatch[1])));
      recordBlock('set_win_score', lineNumber);
      return { id, type: 'set_win_score', value };
    }

    const spawnCoinMatch = /^spawn_coin\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(line);
    if (spawnCoinMatch) {
      recordBlock('spawn_coin', lineNumber);
      return {
        id,
        type: 'spawn_coin',
        x: Math.max(0, Math.min(15, Number(spawnCoinMatch[1]))),
        y: Math.max(0, Math.min(15, Number(spawnCoinMatch[2]))),
      };
    }

    // Zero-arg built-in commands
    const zeroArgMatch = /^([a-zA-Z_][a-zA-Z0-9_]{0,31})\s*\(\s*\)$/.exec(line);
    if (zeroArgMatch) {
      const cmd = zeroArgMatch[1];
      const zeroArgMap: Record<string, CodingLabBlockType> = {
        move_forward: 'move_forward',
        move_backward: 'move_backward',
        turn_left: 'turn_left',
        turn_right: 'turn_right',
        jump: 'jump',
        fly_forward: 'fly_forward',
        swoop_collect: 'swoop_collect',
        deliver_nest: 'deliver_nest',
        thrust_forward: 'thrust_forward',
        boost_thrust: 'boost_thrust',
        steer_left: 'steer_left',
        steer_right: 'steer_right',
        refuel_cell: 'refuel_cell',
        land_pad: 'land_pad',
        stamp_tile: 'stamp_tile',
        mirror_stamp: 'mirror_stamp',
        place_pillar: 'place_pillar',
        place_beam: 'place_beam',
        place_deck: 'place_deck',
        place_wall: 'place_wall',
        run_load_test: 'run_load_test',
        advance_belt: 'advance_belt',
        toggle_diverter: 'toggle_diverter',
        process_item: 'process_item',
        collect_item: 'collect_item',
        open_door: 'open_door',
        activate_switch: 'activate_switch',
        wait: 'wait',
      };
      const mapped = zeroArgMap[cmd];
      if (mapped) {
        recordBlock(mapped, lineNumber);
        return { id, type: mapped };
      }

      // User-defined routine call
      if (!RESERVED_FUNCTION_NAMES.has(cmd)) {
        recordBlock('call_function', lineNumber);
        return { id, type: 'call_function', fnName: cmd };
      }
    }

    // Helpful hint if learner forgot parentheses or colon
    if (/^(move_forward|move_backward|turn_left|turn_right|jump|collect_item|open_door|activate_switch|wait)$/.test(line)) {
      errors.push({
        lineNumber,
        message: `Add parentheses after "${line}", like: ${line}()`,
      });
      return null;
    }
    if (/^(for|while|if|def|else)\b/.test(line) && !line.endsWith(':')) {
      errors.push({
        lineNumber,
        message: 'End loop, condition, and routine header lines with a colon ":".',
      });
      return null;
    }

    errors.push({
      lineNumber,
      message: `Unrecognized command "${line}". Check spelling and parentheses.`,
    });
    return null;
  };

  const topNodes = parseBlock(0, 0);
  main.push(...topNodes);

  // Verify any called routines were actually defined
  const verifyRoutineCalls = (nodes: CommandNode[]) => {
    for (const n of nodes) {
      if (n.type === 'call_function' && n.fnName && !functions[n.fnName]) {
        const lineMatch = /^txt_l(\d+)_/.exec(n.id);
        errors.push({
          lineNumber: lineMatch ? Number(lineMatch[1]) : 1,
          message: `Routine "${n.fnName}()" has not been defined yet. Add "def ${n.fnName}():" above it.`,
        });
      }
      if (n.body) verifyRoutineCalls(n.body);
      if (n.elseBody) verifyRoutineCalls(n.elseBody);
    }
  };
  verifyRoutineCalls(main);
  for (const fnBody of Object.values(functions)) {
    verifyRoutineCalls(fnBody);
  }

  return {
    ok: errors.length === 0,
    ast: emptyAst(),
    errors,
    lineCount: rawLines.length,
  };
}

export type SyntaxTokenKind =
  | 'keyword'
  | 'fn'
  | 'number'
  | 'string'
  | 'operator'
  | 'comment'
  | 'punct'
  | 'plain';

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

const PYTHON_KEYWORDS = new Set([
  'for',
  'in',
  'while',
  'if',
  'else',
  'def',
  'not',
  'and',
  'or',
  'pass',
  'range',
]);

/**
 * Lightweight, XSS-safe tokenizer for rendering syntax-highlighted Python-inspired code in React.
 */
export function tokenizePythonLikeLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    // Comment to end of line
    if (ch === '#') {
      tokens.push({ kind: 'comment', text: line.slice(i) });
      break;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length && line[j] !== quote) j += 1;
      if (j < line.length) j += 1;
      tokens.push({ kind: 'string', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Number
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < line.length && /[0-9]/.test(line[j])) j += 1;
      tokens.push({ kind: 'number', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier / keyword / function call
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      const nextNonSpace = line.slice(j).trimStart()[0];
      if (PYTHON_KEYWORDS.has(word)) {
        tokens.push({ kind: 'keyword', text: word });
      } else if (nextNonSpace === '(') {
        tokens.push({ kind: 'fn', text: word });
      } else {
        tokens.push({ kind: 'plain', text: word });
      }
      i = j;
      continue;
    }

    // Operators
    const two = line.slice(i, i + 2);
    if (two === '+=' || two === '-=' || two === '==') {
      tokens.push({ kind: 'operator', text: two });
      i += 2;
      continue;
    }
    if (ch === '=' || ch === '>' || ch === '<' || ch === '-' || ch === '+') {
      tokens.push({ kind: 'operator', text: ch });
      i += 1;
      continue;
    }

    // Punctuation
    if (ch === '(' || ch === ')' || ch === ':' || ch === ',') {
      tokens.push({ kind: 'punct', text: ch });
      i += 1;
      continue;
    }

    // Whitespace / plain
    let j = i + 1;
    while (j < line.length && !/[#"'0-9a-zA-Z_=<>+():,\-]/.test(line[j])) {
      j += 1;
    }
    tokens.push({ kind: 'plain', text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}
