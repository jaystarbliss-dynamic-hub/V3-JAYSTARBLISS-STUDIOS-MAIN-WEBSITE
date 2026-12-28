import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { Undo2, Redo2, Trash2, RotateCcw, Blocks, Maximize2, PanelLeft } from 'lucide-react';
import type { CodingLabBlockType } from '../../../../api/_lib/coding-lab-game/types';

let blocksRegistered = false;
let jaystarblissLightTheme: Blockly.Theme | null = null;
let jaystarblissDarkTheme: Blockly.Theme | null = null;
let jaystarblissHighContrastTheme: Blockly.Theme | null = null;

function ensureJaystarblissBlocksRegistered() {
  if (blocksRegistered) return;
  blocksRegistered = true;

  Blockly.defineBlocksWithJsonArray([
    {
      type: 'jb_when_run',
      message0: 'when Run clicked',
      nextStatement: null,
      colour: '#B91C1C',
      tooltip: 'Your program starts running from the blocks attached below. Click any block to test!',
      hat: 'cap',
    },
    {
      type: 'jb_move_forward',
      message0: 'move forward',
      previousStatement: null,
      nextStatement: null,
      colour: '#2563EB',
      tooltip: 'Move your hero one tile forward.',
    },
    {
      type: 'jb_move_backward',
      message0: 'move backward',
      previousStatement: null,
      nextStatement: null,
      colour: '#1D4ED8',
      tooltip: 'Step one tile backward without turning around.',
    },
    {
      type: 'jb_turn_left',
      message0: 'turn left ↺',
      previousStatement: null,
      nextStatement: null,
      colour: '#2563EB',
      tooltip: 'Rotate 90 degrees counter-clockwise.',
    },
    {
      type: 'jb_turn_right',
      message0: 'turn right ↻',
      previousStatement: null,
      nextStatement: null,
      colour: '#2563EB',
      tooltip: 'Rotate 90 degrees clockwise.',
    },
    {
      type: 'jb_face_direction',
      message0: 'face %1',
      args0: [
        {
          type: 'field_dropdown',
          name: 'DIRECTION',
          options: [
            ['North (N)', 'N'],
            ['East (E)', 'E'],
            ['South (S)', 'S'],
            ['West (W)', 'W'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#1D4ED8',
      tooltip: 'Turn immediately to face a compass direction.',
    },
    {
      type: 'jb_turn_degrees',
      message0: 'turn %1 degrees',
      args0: [
        {
          type: 'field_dropdown',
          name: 'DEGREES',
          options: [
            ['90° right', '90'],
            ['180° around', '180'],
            ['270° right', '270'],
            ['-90° left', '-90'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#1D4ED8',
      tooltip: 'Rotate by a specific angle in degrees.',
    },
    {
      type: 'jb_move_steps',
      message0: 'move forward %1 steps',
      args0: [{ type: 'field_number', name: 'STEPS', value: 2, min: 1, max: 12, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#2563EB',
      tooltip: 'Move multiple tiles forward in one step block.',
    },
    {
      type: 'jb_jump',
      message0: 'jump forward',
      previousStatement: null,
      nextStatement: null,
      colour: '#0284C7',
      tooltip: 'Leap two tiles forward over water or laser hazards.',
    },
    // Bird Rescue (World 2)
    {
      type: 'jb_fly_forward',
      message0: 'fly forward',
      previousStatement: null,
      nextStatement: null,
      colour: '#0EA5E9',
      tooltip: 'Fly one tile forward across canopy branches and water gaps.',
    },
    {
      type: 'jb_swoop_collect',
      message0: 'swoop & rescue',
      previousStatement: null,
      nextStatement: null,
      colour: '#16A34A',
      tooltip: 'Swoop down to pick up a twig or rescue a baby chick on this tile.',
    },
    {
      type: 'jb_deliver_nest',
      message0: 'deliver to nest',
      previousStatement: null,
      nextStatement: null,
      colour: '#EA580C',
      tooltip: 'Deliver twigs or rescued chicks safely into the sanctuary nest.',
    },
    // Flight & Space (Engine 2 — World 3)
    {
      type: 'jb_thrust_forward',
      message0: 'thrust forward',
      previousStatement: null,
      nextStatement: null,
      colour: '#4F46E5',
      tooltip: 'Fire main thrusters to move 1 space sector forward (uses 1 fuel).',
    },
    {
      type: 'jb_boost_thrust',
      message0: 'boost forward x2',
      previousStatement: null,
      nextStatement: null,
      colour: '#6366F1',
      tooltip: 'Fire afterburners to surge 2 sectors forward (uses 2 fuel).',
    },
    {
      type: 'jb_steer_left',
      message0: 'steer left ↺',
      previousStatement: null,
      nextStatement: null,
      colour: '#4338CA',
      tooltip: 'Turn rocket 90° counter-clockwise.',
    },
    {
      type: 'jb_steer_right',
      message0: 'steer right ↻',
      previousStatement: null,
      nextStatement: null,
      colour: '#4338CA',
      tooltip: 'Turn rocket 90° clockwise.',
    },
    {
      type: 'jb_change_altitude',
      message0: 'change altitude %1',
      args0: [
        {
          type: 'field_dropdown',
          name: 'ALTITUDE_DELTA',
          options: [
            ['Climb (+1 band)', '1'],
            ['Descend (-1 band)', '-1'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Climb or descend an orbital altitude band to avoid asteroids or align for docking.',
    },
    {
      type: 'jb_refuel_cell',
      message0: 'collect fuel cell',
      previousStatement: null,
      nextStatement: null,
      colour: '#0D9488',
      tooltip: 'Absorb a glowing orbital fuel cell at your current sector.',
    },
    {
      type: 'jb_land_pad',
      message0: 'dock on landing pad',
      previousStatement: null,
      nextStatement: null,
      colour: '#16A34A',
      tooltip: 'Engage landing struts when positioned over the orbital pad at target altitude.',
    },
    // Pattern & Matching (Engine 3 — World 4)
    {
      type: 'jb_set_brush_color',
      message0: 'set brush %1 %2',
      args0: [
        {
          type: 'field_dropdown',
          name: 'COLOR',
          options: [
            ['Coral', 'coral'],
            ['Sky', 'sky'],
            ['Gold', 'gold'],
            ['Mint', 'mint'],
            ['Violet', 'violet'],
          ],
        },
        {
          type: 'field_dropdown',
          name: 'SHAPE',
          options: [
            ['Square', 'square'],
            ['Circle', 'circle'],
            ['Star', 'star'],
            ['Diamond', 'diamond'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#EC4899',
      tooltip: 'Pick the active color and shape for your mosaic prism drone.',
    },
    {
      type: 'jb_stamp_tile',
      message0: 'stamp tile',
      previousStatement: null,
      nextStatement: null,
      colour: '#DB2777',
      tooltip: 'Stamp a glowing tile at the cursor position.',
    },
    {
      type: 'jb_move_cursor',
      message0: 'move brush %1 by %2',
      args0: [
        {
          type: 'field_dropdown',
          name: 'DIRECTION',
          options: [
            ['East →', 'E'],
            ['South ↓', 'S'],
            ['West ←', 'W'],
            ['North ↑', 'N'],
          ],
        },
        { type: 'field_number', name: 'COUNT', value: 1, min: 1, max: 8, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#BE185D',
      tooltip: 'Move your pattern cursor across the 3D mosaic grid.',
    },
    {
      type: 'jb_mirror_stamp',
      message0: 'mirror stamp',
      previousStatement: null,
      nextStatement: null,
      colour: '#9D174D',
      tooltip: 'Stamp a tile and its symmetrical mirror pair automatically.',
    },
    // Construction & Engineering (Engine 4 — World 5)
    {
      type: 'jb_move_crane',
      message0: 'move crane %1 by %2',
      args0: [
        {
          type: 'field_dropdown',
          name: 'DIRECTION',
          options: [
            ['Right (E)', 'E'],
            ['Left (W)', 'W'],
            ['Up (N)', 'N'],
            ['Down (S)', 'S'],
          ],
        },
        { type: 'field_number', name: 'COUNT', value: 1, min: 1, max: 8, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#D97706',
      tooltip: 'Position the builder crane horizontally or vertically on the construction site.',
    },
    {
      type: 'jb_place_pillar',
      message0: 'place support pillar',
      previousStatement: null,
      nextStatement: null,
      colour: '#B45309',
      tooltip: 'Anchor a vertical support pillar onto solid ground or another pillar.',
    },
    {
      type: 'jb_place_beam',
      message0: 'place steel beam',
      previousStatement: null,
      nextStatement: null,
      colour: '#CA8A04',
      tooltip: 'Place a horizontal load-bearing steel beam.',
    },
    {
      type: 'jb_place_deck',
      message0: 'place bridge deck',
      previousStatement: null,
      nextStatement: null,
      colour: '#EA580C',
      tooltip: 'Install a roadway or bridge deck section.',
    },
    {
      type: 'jb_place_wall',
      message0: 'place wall block',
      previousStatement: null,
      nextStatement: null,
      colour: '#9A3412',
      tooltip: 'Place a sturdy modular wall block.',
    },
    {
      type: 'jb_run_load_test',
      message0: 'run structural load test',
      previousStatement: null,
      nextStatement: null,
      colour: '#15803D',
      tooltip: 'Run engineering weight & stability test on your built structure.',
    },
    // Factory Automation (Engine 5 — World 7 & 8)
    {
      type: 'jb_advance_belt',
      message0: 'advance conveyor belt',
      previousStatement: null,
      nextStatement: null,
      colour: '#0284C7',
      tooltip: 'Move the active package forward to the next factory station.',
    },
    {
      type: 'jb_toggle_diverter',
      message0: 'toggle diverter gate',
      previousStatement: null,
      nextStatement: null,
      colour: '#0369A1',
      tooltip: 'Flip the conveyor diverter gate between open and closed.',
    },
    {
      type: 'jb_process_item',
      message0: 'run assembly machine',
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Process and stamp the active package under the assembly machine.',
    },
    {
      type: 'jb_if_item_color',
      message0: 'if sensor sees %1 item',
      args0: [
        {
          type: 'field_dropdown',
          name: 'COLOR',
          options: [
            ['Red', 'red'],
            ['Blue', 'blue'],
            ['Gold', 'gold'],
            ['Green', 'green'],
          ],
        },
      ],
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      message2: 'else %1',
      args2: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Inspect the current conveyor item color and branch accordingly.',
    },
    {
      type: 'jb_route_to_bin',
      message0: 'route to %1 bin',
      args0: [
        {
          type: 'field_dropdown',
          name: 'BIN',
          options: [
            ['Red', 'red'],
            ['Blue', 'blue'],
            ['Gold', 'gold'],
            ['Green', 'green'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#0D9488',
      tooltip: 'Dispatch the active package into the selected sorting bin.',
    },
    // Arcade & Game Creator (Engines 6 & 7 — World 10)
    {
      type: 'jb_on_key_move',
      message0: 'on %1 key pressed',
      args0: [
        {
          type: 'field_dropdown',
          name: 'KEY',
          options: [
            ['Any Arrow', 'any'],
            ['Up ↑', 'up'],
            ['Down ↓', 'down'],
            ['Left ←', 'left'],
            ['Right →', 'right'],
          ],
        },
      ],
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#E11D48',
      tooltip: 'Run movement actions when the player presses an arrow or WASD key.',
    },
    {
      type: 'jb_on_collect_coin',
      message0: 'on collect coin',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#F59E0B',
      tooltip: 'Run scoring or reward rules whenever the player collects a coin.',
    },
    {
      type: 'jb_on_hit_hazard',
      message0: 'on hit hazard',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#DC2626',
      tooltip: 'Run penalty rules whenever the player touches a patrolling hazard.',
    },
    {
      type: 'jb_add_score',
      message0: 'add %1 to score',
      args0: [{ type: 'field_number', name: 'DELTA', value: 10, min: -50, max: 100, precision: 5 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#16A34A',
      tooltip: 'Increase the player score counter.',
    },
    {
      type: 'jb_lose_life',
      message0: 'lose %1 life',
      args0: [{ type: 'field_number', name: 'COUNT', value: 1, min: 1, max: 3, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#B91C1C',
      tooltip: 'Reduce remaining player lives.',
    },
    {
      type: 'jb_set_win_score',
      message0: 'set win score to %1',
      args0: [{ type: 'field_number', name: 'VALUE', value: 30, min: 5, max: 300, precision: 5 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Set the score target required to win your arcade game.',
    },
    {
      type: 'jb_spawn_coin',
      message0: 'spawn coin at x %1 y %2',
      args0: [
        { type: 'field_number', name: 'X', value: 2, min: 0, max: 12, precision: 1 },
        { type: 'field_number', name: 'Y', value: 2, min: 0, max: 12, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#D97706',
      tooltip: 'Spawn an extra spinning coin in the 3D arcade arena.',
    },
    {
      type: 'jb_repeat_times',
      message0: 'repeat %1 times',
      args0: [{ type: 'field_number', name: 'TIMES', value: 3, min: 1, max: 20, precision: 1 }],
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#D97706',
      tooltip: 'Repeat the enclosed blocks a fixed number of times.',
    },
    {
      type: 'jb_repeat_until_goal',
      message0: 'repeat until goal',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#D97706',
      tooltip: 'Keep repeating the enclosed blocks until the hero reaches the goal beacon.',
    },
    {
      type: 'jb_while_path_ahead',
      message0: 'while path ahead',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#B45309',
      tooltip: 'Keep repeating the enclosed blocks while the tile ahead is clear.',
    },
    {
      type: 'jb_while_path_blocked',
      message0: 'while path blocked',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#B45309',
      tooltip: 'Keep repeating the enclosed blocks while an obstacle blocks the path ahead.',
    },
    {
      type: 'jb_if_path_ahead',
      message0: 'if path ahead',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Run enclosed blocks only if the tile ahead is clear.',
    },
    {
      type: 'jb_if_path_left',
      message0: 'if path to left',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Run enclosed blocks only if there is a clear path on the left.',
    },
    {
      type: 'jb_if_path_right',
      message0: 'if path to right',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Run enclosed blocks only if there is a clear path on the right.',
    },
    {
      type: 'jb_if_path_blocked',
      message0: 'if path blocked',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Run enclosed blocks when a wall, hazard, or locked door blocks the path ahead.',
    },
    {
      type: 'jb_if_object_here',
      message0: 'if item on tile',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#059669',
      tooltip: 'Run enclosed blocks if a crystal, key, or battery is on your current tile.',
    },
    {
      type: 'jb_if_else_path_ahead',
      message0: 'if path ahead',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      message2: 'else %1',
      args2: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#047857',
      tooltip: 'Choose between two paths depending on whether the tile ahead is clear.',
    },
    {
      type: 'jb_if_else_path_blocked',
      message0: 'if path blocked',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      message2: 'else %1',
      args2: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#047857',
      tooltip: 'Choose between two actions when the path ahead is blocked or open.',
    },
    {
      type: 'jb_if_counter_compare',
      message0: 'if counter %1 %2',
      args0: [
        {
          type: 'field_dropdown',
          name: 'OP',
          options: [
            ['>', '>'],
            ['<', '<'],
            ['==', '=='],
          ],
        },
        { type: 'field_number', name: 'VALUE', value: 1, min: 0, max: 20, precision: 1 },
      ],
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      message2: 'else %1',
      args2: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#047857',
      tooltip: 'Compare the counter variable against a number to branch your program.',
    },
    {
      type: 'jb_if_logic_sensor',
      message0: 'if %1 %2 %3',
      args0: [
        {
          type: 'field_dropdown',
          name: 'SENSOR_A',
          options: [
            ['path ahead', 'path_ahead'],
            ['path left', 'path_left'],
            ['path right', 'path_right'],
            ['path blocked', 'path_blocked'],
            ['item here', 'object_here'],
          ],
        },
        {
          type: 'field_dropdown',
          name: 'LOGIC',
          options: [
            ['AND', 'AND'],
            ['OR', 'OR'],
            ['NOT (left)', 'NOT'],
          ],
        },
        {
          type: 'field_dropdown',
          name: 'SENSOR_B',
          options: [
            ['item here', 'object_here'],
            ['path ahead', 'path_ahead'],
            ['path left', 'path_left'],
            ['path right', 'path_right'],
            ['path blocked', 'path_blocked'],
          ],
        },
      ],
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      message2: 'else %1',
      args2: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#047857',
      tooltip: 'Combine sensor checks with AND, OR, or NOT logic.',
    },
    {
      type: 'jb_collect_item',
      message0: 'collect item',
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Pick up a crystal, key, or power cell on your current tile.',
    },
    {
      type: 'jb_open_door',
      message0: 'unlock door',
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Use a collected key to open a locked door ahead.',
    },
    {
      type: 'jb_activate_switch',
      message0: 'activate switch',
      previousStatement: null,
      nextStatement: null,
      colour: '#7C3AED',
      tooltip: 'Press the floor switch on your tile to raise energy bridges.',
    },
    {
      type: 'jb_wait',
      message0: 'wait 1 tick',
      previousStatement: null,
      nextStatement: null,
      colour: '#64748B',
      tooltip: 'Pause for one execution step.',
    },
    {
      type: 'jb_set_counter',
      message0: 'set counter to %1',
      args0: [{ type: 'field_number', name: 'VALUE', value: 2, min: 0, max: 20, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#0D9488',
      tooltip: 'Store a starting number in the mission counter variable.',
    },
    {
      type: 'jb_change_counter',
      message0: 'change counter by %1',
      args0: [{ type: 'field_number', name: 'DELTA', value: 1, min: -10, max: 10, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#0D9488',
      tooltip: 'Increase or decrease the mission counter variable.',
    },
    {
      type: 'jb_repeat_counter',
      message0: 'repeat [counter] times',
      message1: 'do %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#0F766E',
      tooltip: 'Repeat the enclosed blocks using the current value of counter.',
    },
    {
      type: 'jb_define_function',
      message0: 'define routine %1',
      args0: [{ type: 'field_input', name: 'NAME', text: 'patrol' }],
      message1: 'steps %1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      colour: '#DB2777',
      tooltip: 'Create a reusable named sequence of steps.',
    },
    {
      type: 'jb_call_function',
      message0: 'call routine %1',
      args0: [{ type: 'field_input', name: 'NAME', text: 'patrol' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#DB2777',
      tooltip: 'Execute a routine you defined.',
    },
  ]);

  jaystarblissLightTheme = Blockly.Theme.defineTheme('jaystarbliss_kids_pastel', {
    name: 'jaystarbliss_kids_pastel',
    base: Blockly.Themes.Classic,
    componentStyles: {
      workspaceBackgroundColour: '#F8FBFF',
      toolboxBackgroundColour: '#EFF6FF',
      toolboxForegroundColour: '#1E293B',
      flyoutBackgroundColour: '#E0F2FE',
      flyoutForegroundColour: '#0F172A',
      flyoutOpacity: 0.98,
      scrollbarColour: '#93C5FD',
      insertionMarkerColour: '#0284C7',
      insertionMarkerOpacity: 0.5,
      cursorColour: '#0EA5E9',
    },
    fontStyle: {
      family: 'Plus Jakarta Sans, system-ui, sans-serif',
      weight: '700',
      size: 12,
    },
  });

  jaystarblissDarkTheme = Blockly.Theme.defineTheme('jaystarbliss_kids_night', {
    name: 'jaystarbliss_kids_night',
    base: Blockly.Themes.Classic,
    componentStyles: {
      workspaceBackgroundColour: '#0B1324',
      toolboxBackgroundColour: '#111A2E',
      toolboxForegroundColour: '#E2E8F0',
      flyoutBackgroundColour: '#17223B',
      flyoutForegroundColour: '#F8FAFC',
      flyoutOpacity: 0.98,
      scrollbarColour: '#334155',
      insertionMarkerColour: '#38BDF8',
      insertionMarkerOpacity: 0.55,
      cursorColour: '#38BDF8',
    },
    fontStyle: {
      family: 'Plus Jakarta Sans, system-ui, sans-serif',
      weight: '700',
      size: 12,
    },
  });

  jaystarblissHighContrastTheme = Blockly.Theme.defineTheme('jaystarbliss_high_contrast', {
    name: 'jaystarbliss_high_contrast',
    base: Blockly.Themes.Classic,
    componentStyles: {
      workspaceBackgroundColour: '#000000',
      toolboxBackgroundColour: '#111111',
      toolboxForegroundColour: '#FFFFFF',
      flyoutBackgroundColour: '#1A1A1A',
      flyoutForegroundColour: '#FFFFFF',
      flyoutOpacity: 1,
      scrollbarColour: '#FACC15',
      insertionMarkerColour: '#FACC15',
      insertionMarkerOpacity: 0.85,
      cursorColour: '#FACC15',
    },
    fontStyle: {
      family: 'Plus Jakarta Sans, system-ui, sans-serif',
      weight: '800',
      size: 13,
    },
  });
}

interface ToolboxCategoryDef {
  name: string;
  colour: string;
  blocks: CodingLabBlockType[];
}

function buildToolboxCategories(allowedBlocks: CodingLabBlockType[]): ToolboxCategoryDef[] {
  const unique = Array.from(new Set(allowedBlocks));

  const groups: { name: string; colour: string; types: CodingLabBlockType[] }[] = [
    {
      name: 'Flight',
      colour: '#4F46E5',
      types: [
        'thrust_forward',
        'boost_thrust',
        'steer_left',
        'steer_right',
        'change_altitude',
        'refuel_cell',
        'land_pad',
      ],
    },
    {
      name: 'Pattern',
      colour: '#DB2777',
      types: ['set_brush_color', 'stamp_tile', 'move_cursor', 'mirror_stamp'],
    },
    {
      name: 'Build',
      colour: '#D97706',
      types: [
        'move_crane',
        'place_pillar',
        'place_beam',
        'place_deck',
        'place_wall',
        'run_load_test',
      ],
    },
    {
      name: 'Factory',
      colour: '#0284C7',
      types: ['advance_belt', 'toggle_diverter', 'process_item', 'if_item_color', 'route_to_bin'],
    },
    {
      name: 'Arcade',
      colour: '#E11D48',
      types: [
        'on_key_move',
        'on_collect_coin',
        'on_hit_hazard',
        'add_score',
        'lose_life',
        'set_win_score',
        'spawn_coin',
      ],
    },
    {
      name: 'Move',
      colour: '#2563EB',
      types: [
        'move_forward',
        'move_backward',
        'turn_left',
        'turn_right',
        'face_direction',
        'turn_degrees',
        'move_steps',
        'jump',
        'fly_forward',
      ],
    },
    {
      name: 'Loops',
      colour: '#D97706',
      types: [
        'repeat_times',
        'repeat_until_goal',
        'while_path_ahead',
        'while_path_blocked',
        'repeat_counter',
      ],
    },
    {
      name: 'Logic',
      colour: '#059669',
      types: [
        'if_path_ahead',
        'if_path_left',
        'if_path_right',
        'if_path_blocked',
        'if_object_here',
        'if_else_path_ahead',
        'if_else_path_blocked',
        'if_counter_compare',
        'if_logic_sensor',
      ],
    },
    {
      name: 'Actions',
      colour: '#7C3AED',
      types: ['collect_item', 'swoop_collect', 'deliver_nest', 'open_door', 'activate_switch', 'wait'],
    },
    {
      name: 'Data',
      colour: '#0D9488',
      types: ['set_counter', 'change_counter'],
    },
    {
      name: 'Functions',
      colour: '#DB2777',
      types: ['define_function', 'call_function'],
    },
  ];

  const assigned = new Set<CodingLabBlockType>();
  const categories: ToolboxCategoryDef[] = [];

  for (const g of groups) {
    const allowedInGroup = g.types.filter((t) => unique.includes(t));
    if (allowedInGroup.length > 0) {
      allowedInGroup.forEach((t) => assigned.add(t));
      categories.push({
        name: g.name,
        colour: g.colour,
        blocks: allowedInGroup,
      });
    }
  }

  const remaining = unique.filter((t) => !assigned.has(t));
  if (remaining.length > 0) {
    categories.push({
      name: 'Blocks',
      colour: '#2563EB',
      blocks: remaining,
    });
  }

  return categories;
}

function buildFlyoutToolboxConfig(blocks: CodingLabBlockType[]) {
  return {
    kind: 'flyoutToolbox',
    contents: blocks.map((t) => ({ kind: 'block', type: `jb_${t}` })),
  };
}

function buildDefaultWorkspaceJson(starterWorkspace?: Record<string, unknown> | null) {
  if (starterWorkspace && typeof starterWorkspace === 'object' && (starterWorkspace as any).blocks) {
    return starterWorkspace;
  }
  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'jb_when_run',
          id: 'jb_root_when_run',
          x: 28,
          y: 28,
        },
      ],
    },
  };
}

export interface BlockStackClickPayload {
  workspaceJson: Record<string, unknown>;
  rootBlockId: string;
  clickedBlockId: string;
  isDetached: boolean;
}

interface BlocklyWorkspacePanelProps {
  levelId: string;
  allowedBlocks: CodingLabBlockType[];
  maxBlocks: number;
  usedBlocks: number;
  initialWorkspace?: Record<string, unknown> | null;
  starterWorkspace?: Record<string, unknown> | null;
  highlightedBlockId?: string | null;
  readOnly?: boolean;
  isDark?: boolean;
  highContrast?: boolean;
  /** Frameless Stitch-style studio mode: removes top card bar and floats Undo/Redo/Fit/Count at bottom-right. */
  frameless?: boolean;
  /** Increment whenever mobile pane visibility changes to force clean Blockly SVG resize. */
  layoutNonce?: number;
  onChange?: (workspaceJson: Record<string, unknown>) => void;
  /** Scratch-like click-to-run callback when learner clicks a connected or detached block stack. */
  onRunBlockStack?: (payload: BlockStackClickPayload) => void;
}

export const BlocklyWorkspacePanel: React.FC<BlocklyWorkspacePanelProps> = ({
  levelId,
  allowedBlocks,
  maxBlocks,
  usedBlocks,
  initialWorkspace,
  starterWorkspace,
  highlightedBlockId,
  readOnly = false,
  isDark = false,
  highContrast = false,
  frameless = false,
  layoutNonce = 0,
  onChange,
  onRunBlockStack,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onRunBlockStackRef = useRef(onRunBlockStack);
  onRunBlockStackRef.current = onRunBlockStack;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const highContrastRef = useRef(highContrast);
  highContrastRef.current = highContrast;

  // Refs for clean click vs drag/field-edit/duplicate-trigger disambiguation
  const lastDragEndAtRef = useRef<number>(0);
  const lastClickRunAtRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);

  // Categories for this level (ordered with specialized mission category first, e.g. Flight / Pattern / Build / Factory / Arcade / Move)
  const categories = useMemo(() => buildToolboxCategories(allowedBlocks), [allowedBlocks]);
  const defaultCategoryName = categories[0]?.name || 'Move';

  // Always maintains EXACTLY ONE selected category — never 0, never all
  const [activeCategoryName, setActiveCategoryName] = useState<string>(defaultCategoryName);
  const [mobileToolboxOpen, setMobileToolboxOpen] = useState<boolean>(true);
  const [isNarrowScreen, setIsNarrowScreen] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const isNarrowScreenRef = useRef<boolean>(isNarrowScreen);
  isNarrowScreenRef.current = isNarrowScreen;
  const mobileToolboxOpenRef = useRef<boolean>(mobileToolboxOpen);
  mobileToolboxOpenRef.current = mobileToolboxOpen;

  // Sync default category cleanly whenever level changes
  useEffect(() => {
    setActiveCategoryName(defaultCategoryName);
  }, [levelId, defaultCategoryName]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsNarrowScreen(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const activeCategory = useMemo(
    () => categories.find((c) => c.name === activeCategoryName) || categories[0] || null,
    [categories, activeCategoryName]
  );
  const activeCategoryRef = useRef<ToolboxCategoryDef | null>(activeCategory);
  activeCategoryRef.current = activeCategory;

  const toolboxKey = useMemo(
    () => `${levelId}::${allowedBlocks.join(',')}::${readOnly}`,
    [levelId, allowedBlocks, readOnly]
  );

  useEffect(() => {
    ensureJaystarblissBlocksRegistered();
    const container = containerRef.current;
    if (!container) return;

    const initialTheme = highContrastRef.current
      ? jaystarblissHighContrastTheme
      : isDarkRef.current
        ? jaystarblissDarkTheme
        : jaystarblissLightTheme;
    const initialBlocks = activeCategoryRef.current?.blocks || allowedBlocks;
    const toolbox = readOnly ? undefined : buildFlyoutToolboxConfig(initialBlocks);
    const workspace = Blockly.inject(container, {
      toolbox: toolbox as any,
      theme: initialTheme || undefined,
      renderer: 'zelos',
      readOnly,
      trashcan: !readOnly,
      move: {
        scrollbars: true,
        drag: true,
        wheel: true,
      },
      zoom: {
        controls: typeof window === 'undefined' ? true : window.innerWidth >= 640,
        wheel: false,
        pinch: true,
        startScale: typeof window !== 'undefined' && window.innerWidth < 640 ? 0.44 : 0.92,
        maxScale: 1.4,
        minScale: 0.28,
      },
      grid: {
        spacing: 22,
        length: 3,
        colour: isDarkRef.current ? '#1E293B' : '#DBEAFE',
        snap: true,
      },
    });

    workspaceRef.current = workspace;

    const seed = initialWorkspace || buildDefaultWorkspaceJson(starterWorkspace);
    try {
      Blockly.serialization.workspaces.load(seed, workspace);
    } catch {
      Blockly.serialization.workspaces.load(buildDefaultWorkspaceJson(null), workspace);
    }

    const emitState = () => {
      if (!workspaceRef.current) return;
      const saved = Blockly.serialization.workspaces.save(
        workspaceRef.current
      ) as Record<string, unknown>;
      onChangeRef.current?.(saved);
    };
    emitState();

    const changeListener = (event: Blockly.Events.Abstract) => {
      // Track drag start/end so releasing a dragged block never accidentally fires click-to-run
      if (event.type === Blockly.Events.BLOCK_DRAG) {
        const dragEvt = event as Blockly.Events.BlockDrag;
        if (dragEvt.isStart) {
          isDraggingRef.current = true;
        } else {
          isDraggingRef.current = false;
          lastDragEndAtRef.current = Date.now();
        }
        return;
      }

      // Scratch-like block click-to-run via Blockly 13.5.x Click UI event
      if (event.type === Blockly.Events.CLICK) {
        if (readOnlyRef.current || !onRunBlockStackRef.current) return;
        const clickEvt = event as Blockly.Events.Click;
        if (clickEvt.targetType !== 'block' || !clickEvt.blockId) return;

        const now = Date.now();
        if (isDraggingRef.current || now - lastDragEndAtRef.current < 240) return;
        if (now - lastClickRunAtRef.current < 220) return;
        // Do not trigger execution while a dropdown or field text input widget is open
        if (Blockly.WidgetDiv.isVisible() || Blockly.DropDownDiv.isVisible()) return;

        const clickedBlock = workspace.getBlockById(clickEvt.blockId);
        if (!clickedBlock || clickedBlock.isInFlyout || clickedBlock.isInsertionMarker()) return;

        const rootBlock = clickedBlock.getRootBlock();
        if (!rootBlock || rootBlock.isInFlyout) return;
        // Clicking a function definition hat does not run standalone; call it instead
        if (rootBlock.type === 'jb_define_function') return;

        const isMainScript =
          rootBlock.type === 'jb_when_run' ||
          rootBlock.type === 'when_run' ||
          rootBlock.type === 'start_program';

        // If the learner clicked an empty `when Run clicked` hat with nothing attached, ignore
        if (isMainScript && !rootBlock.getNextBlock()) return;

        lastClickRunAtRef.current = now;
        const saved = Blockly.serialization.workspaces.save(workspace) as Record<string, unknown>;
        onRunBlockStackRef.current({
          workspaceJson: saved,
          rootBlockId: rootBlock.id,
          clickedBlockId: clickedBlock.id,
          isDetached: !isMainScript,
        });
        return;
      }

      if (event.isUiEvent) return;
      emitState();
    };
    workspace.addChangeListener(changeListener);

    const syncFlyoutAndResize = () => {
      if (workspaceRef.current !== workspace) return;
      try {
        const flyout = workspace.getFlyout?.();
        if (flyout && typeof flyout.setVisible === 'function') {
          flyout.setVisible(!isNarrowScreenRef.current || mobileToolboxOpenRef.current);
        }
        Blockly.svgResize(workspace);
      } catch {
        // Ignore transient resize during level transition
      }
    };

    const initRaf = window.requestAnimationFrame(syncFlyoutAndResize);
    const initTimer = window.setTimeout(syncFlyoutAndResize, 120);

    const resizeObserver = new ResizeObserver(() => {
      syncFlyoutAndResize();
    });
    resizeObserver.observe(container);

    return () => {
      window.cancelAnimationFrame(initRaf);
      window.clearTimeout(initTimer);
      resizeObserver.disconnect();
      try {
        workspace.removeChangeListener(changeListener);
        workspace.dispose();
      } catch {
        // Ignore teardown race during quick level switch
      }
      if (workspaceRef.current === workspace) {
        workspaceRef.current = null;
      }
    };
  }, [toolboxKey]);

  // Live switch Blockly canvas theme (Light, Dark, or High-Contrast) without wiping blocks
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    ensureJaystarblissBlocksRegistered();
    const targetTheme = highContrast
      ? jaystarblissHighContrastTheme
      : isDark
        ? jaystarblissDarkTheme
        : jaystarblissLightTheme;
    if (targetTheme) {
      try {
        ws.setTheme(targetTheme);
      } catch {
        // Ignore transient theme update errors
      }
    }
  }, [isDark, highContrast]);

  // Swap blocks in the permanently open left flyout when category changes — NEVER resets workspace!
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws || readOnly || !activeCategory) return;
    let raf = 0;
    try {
      ws.updateToolbox(buildFlyoutToolboxConfig(activeCategory.blocks) as any);
      const syncFlyout = () => {
        if (workspaceRef.current !== ws) return;
        const flyout = ws.getFlyout?.();
        if (flyout && typeof flyout.setVisible === 'function') {
          flyout.setVisible(!isNarrowScreen || mobileToolboxOpen);
        }
        Blockly.svgResize(ws);
      };
      syncFlyout();
      raf = window.requestAnimationFrame(syncFlyout);
    } catch {
      // Ignore transient toolbox switch errors
    }
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [activeCategory, readOnly, isNarrowScreen, mobileToolboxOpen]);

  // Sync Blockly zoom scale cleanly when crossing between phone (<640px) and desktop (>=640px)
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    try {
      const targetScale = isNarrowScreen ? 0.44 : 0.92;
      if (Math.abs(ws.scale - targetScale) > 0.01) {
        ws.setScale(targetScale);
        Blockly.svgResize(ws);
      }
    } catch {
      // Ignore transient scale sync errors
    }
  }, [isNarrowScreen]);

  // Trigger clean Blockly SVG resize whenever mobile split/blocks visibility changes
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const raf = requestAnimationFrame(() => {
      try {
        Blockly.svgResize(ws);
      } catch {
        // Ignore transient resize
      }
    });
    const timer = window.setTimeout(() => {
      try {
        if (workspaceRef.current === ws) Blockly.svgResize(ws);
      } catch {
        // Ignore transient resize
      }
    }, 80);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [layoutNonce]);

  // Highlight active execution block during 3D replay
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    try {
      ws.highlightBlock(highlightedBlockId || null);
    } catch {
      // Ignore if block id not found
    }
  }, [highlightedBlockId]);

  const handleUndo = () => workspaceRef.current?.undo(false);
  const handleRedo = () => workspaceRef.current?.undo(true);
  const handleZoomToFit = () => {
    try {
      workspaceRef.current?.zoomToFit();
    } catch {
      // Ignore if workspace has no blocks
    }
  };

  const handleResetWorkspace = () => {
    const ws = workspaceRef.current;
    if (!ws || readOnly) return;
    ws.clear();
    Blockly.serialization.workspaces.load(buildDefaultWorkspaceJson(starterWorkspace), ws);
    const saved = Blockly.serialization.workspaces.save(ws) as Record<string, unknown>;
    onChangeRef.current?.(saved);
  };

  const overBudget = usedBlocks > maxBlocks;

  return (
    <div
      className={`relative flex flex-col h-full min-h-[240px] sm:min-h-[360px] overflow-hidden transition-colors ${
        frameless
          ? highContrast
            ? 'bg-black'
            : isDark
              ? 'bg-[#12141A]'
              : 'bg-white'
          : `rounded-2xl border shadow-xs ${
              highContrast
                ? 'border-amber-400 bg-black'
                : isDark
                  ? 'border-slate-800 bg-[#0B1324]'
                  : 'border-sky-200/90 bg-white'
            }`
      }`}
    >
      {/* Standard Header Bar (Hidden in frameless Stitch-style studio mode on desktop to maximize coding area) */}
      {(!frameless || isNarrowScreen) && (
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 sm:py-2 border-b ${
          highContrast
            ? 'bg-neutral-950 border-amber-400/60'
            : isDark
              ? 'bg-[#171920] border-white/8'
              : 'bg-slate-50/90 border-slate-200/80'
        }`}
      >
        <div
          className={`flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-extrabold min-w-0 ${
            highContrast || isDark ? 'text-slate-100' : 'text-slate-800'
          }`}
        >
          <Blocks
            className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${
              highContrast ? 'text-amber-300' : isDark ? 'text-sky-400' : 'text-sky-600'
            }`}
          />
          <span className="truncate">{readOnly ? 'Submitted Blocks' : 'Code Workspace'}</span>
          {!readOnly && activeCategory && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-bold ${
                isDark ? 'text-slate-300' : 'text-slate-600'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeCategory.colour }}
              />
              {activeCategory.name}
            </span>
          )}
          <span
            className={`ml-0.5 text-[11px] font-bold tabular-nums shrink-0 ${
              overBudget
                ? isDark || highContrast
                  ? 'text-rose-400'
                  : 'text-rose-600'
                : highContrast
                  ? 'text-amber-300'
                  : isDark
                    ? 'text-sky-300'
                    : 'text-sky-700'
            }`}
          >
            · {usedBlocks}/{maxBlocks}
          </span>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {/* Responsive Mobile Toolbox / Workspace Toggle */}
          {!readOnly && isNarrowScreen && (
            <button
              type="button"
              onClick={() => setMobileToolboxOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer mr-1 ${
                mobileToolboxOpen
                  ? isDark
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-900 text-white'
                  : isDark
                    ? 'bg-slate-800 text-slate-200'
                    : 'bg-white border border-slate-200 text-slate-700'
              }`}
              aria-pressed={mobileToolboxOpen}
              title={mobileToolboxOpen ? 'Hide block drawer' : 'Show block drawer'}
            >
              <PanelLeft className="w-3.5 h-3.5" />
              <span>{mobileToolboxOpen ? 'Blocks' : 'Workspace'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleZoomToFit}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              highContrast
                ? 'text-amber-300 hover:bg-neutral-800'
                : isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
            title="Fit blocks to screen"
            aria-label="Fit blocks to screen"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={handleUndo}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  highContrast
                    ? 'text-amber-300 hover:bg-neutral-800'
                    : isDark
                      ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
                title="Undo"
                aria-label="Undo"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  highContrast
                    ? 'text-amber-300 hover:bg-neutral-800'
                    : isDark
                      ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
                title="Redo"
                aria-label="Redo"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetWorkspace}
                className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  highContrast
                    ? 'text-amber-300 hover:bg-neutral-800'
                    : isDark
                      ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
                title={starterWorkspace ? 'Reset starter puzzle blocks' : 'Clear workspace'}
              >
                {starterWorkspace ? (
                  <>
                    <RotateCcw className="w-3 h-3" />
                    <span className="hidden xs:inline">Reset</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden xs:inline">Clear</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
      )}

      {/* Mobile Compact Category Selector Strip when Toolbox is Open */}
      {!readOnly && isNarrowScreen && mobileToolboxOpen && categories.length > 0 && (
        <div
          role="tablist"
          aria-label="Block categories"
          className={`flex items-center gap-1.5 px-2.5 py-2 overflow-x-auto border-b ${
            isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          {categories.map((cat) => {
            const isSelected = activeCategory?.name === cat.name;
            return (
              <button
                key={cat.name}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveCategoryName(cat.name)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  isSelected
                    ? isDark
                      ? 'bg-slate-800 text-white'
                      : 'bg-slate-900 text-white'
                    : isDark
                      ? 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                      : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: cat.colour }}
                />
                <span>{cat.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Permanent Split Body: LEFT = Block Categories + Always-Open Flyout | Visible Divider | RIGHT = Coding Workspace */}
      <div className="relative flex flex-1 min-h-[195px] sm:min-h-[310px] overflow-hidden jb-blockly-permanent-split">
        {/* Scoped CSS ensuring crisp visible divider between left flyout and right workspace */}
        <style>{`
          .jb-blockly-permanent-split .blocklyFlyout {
            border-right: 2px solid ${
              highContrast ? '#FACC15' : isDark ? '#334155' : '#CBD5E1'
            };
          }
          .jb-blockly-permanent-split .blocklyFlyoutBackground {
            fill-opacity: 1 !important;
          }
          @media (max-width: 639px) {
            .jb-blockly-permanent-split .blocklyTrash {
              transform-origin: bottom right;
              opacity: 0.72;
            }
          }
        `}</style>

        {/* Left Category Rail (Desktop & Tablet: Always Visible, Always Exactly 1 Category Selected) */}
        {!readOnly && !isNarrowScreen && categories.length > 0 && (
          <nav
            aria-label="Block toolbox categories"
            className={`w-[104px] sm:w-[114px] shrink-0 flex flex-col gap-1 p-2 overflow-y-auto border-r select-none ${
              highContrast
                ? 'bg-neutral-950 border-amber-400/60'
                : isDark
                  ? 'bg-[#0D1628] border-slate-800'
                  : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div
              className={`px-2 pt-0.5 pb-1.5 text-[10px] font-extrabold uppercase tracking-wider ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              Toolbox
            </div>
            {categories.map((cat) => {
              const isSelected = activeCategory?.name === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveCategoryName(cat.name)}
                  className={`relative w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? highContrast
                        ? 'bg-amber-400 text-black'
                        : isDark
                          ? 'bg-slate-800 text-white shadow-xs'
                          : 'bg-white text-slate-900 shadow-xs border border-slate-200/90'
                      : isDark
                        ? 'text-slate-400 hover:bg-slate-800/55 hover:text-slate-100'
                        : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                  }`}
                >
                  {/* Clean non-glowing left category colour accent bar */}
                  <span
                    className={`w-1.5 h-5 rounded-full shrink-0 transition-transform ${
                      isSelected ? 'scale-y-105' : 'opacity-75'
                    }`}
                    style={{ backgroundColor: cat.colour }}
                  />
                  <span className="truncate">{cat.name}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Blockly Injection Canvas (Permanent Left Flyout Drawer + Right Coding Workspace) */}
        <div className="relative flex-1 min-w-0 min-h-[220px] self-stretch">
          <div ref={containerRef} className="absolute inset-0 w-full h-full" />
        </div>

        {/* Stitch-Style Floating Bottom-Right Workspace Controls Capsule (Frameless Desktop Mode) */}
        {frameless && !isNarrowScreen && (
          <div
            className={`absolute bottom-3.5 right-3.5 z-30 flex items-center gap-1 rounded-full px-2 py-1 border shadow-lg backdrop-blur-md transition-colors ${
              highContrast
                ? 'bg-neutral-950 border-amber-400 text-amber-300'
                : isDark
                  ? 'bg-[#1B1D24]/92 border-white/10 text-slate-200'
                  : 'bg-white/95 border-slate-200 text-slate-700'
            }`}
          >
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  title="Undo"
                  aria-label="Undo"
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  title="Redo"
                  aria-label="Redo"
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <span className={`h-3.5 w-px mx-0.5 ${isDark ? 'bg-white/12' : 'bg-slate-200'}`} />
              </>
            )}
            <button
              type="button"
              onClick={handleZoomToFit}
              title="Fit blocks to screen"
              aria-label="Fit blocks to screen"
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={handleResetWorkspace}
                title={starterWorkspace ? 'Reset starter blocks' : 'Clear workspace'}
                aria-label={starterWorkspace ? 'Reset starter blocks' : 'Clear workspace'}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {starterWorkspace ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
              </button>
            )}
            <span className={`h-3.5 w-px mx-0.5 ${isDark ? 'bg-white/12' : 'bg-slate-200'}`} />
            <span
              className={`px-2 text-[11px] font-bold tabular-nums whitespace-nowrap ${
                overBudget
                  ? 'text-rose-500'
                  : isDark
                    ? 'text-slate-200'
                    : 'text-slate-700'
              }`}
              title="Blocks used / block goal"
            >
              {usedBlocks}/{maxBlocks} blocks
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
