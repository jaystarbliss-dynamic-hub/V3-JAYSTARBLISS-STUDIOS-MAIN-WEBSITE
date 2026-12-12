import React, { useEffect, useMemo, useRef } from 'react';
import * as Blockly from 'blockly';
import { Undo2, Redo2, Trash2, RotateCcw, Blocks } from 'lucide-react';
import type { CodingLabBlockType } from '../../../../api/_lib/coding-lab-game/types';

let blocksRegistered = false;
let jaystarblissLightTheme: Blockly.Theme | null = null;
let jaystarblissDarkTheme: Blockly.Theme | null = null;

function ensureJaystarblissBlocksRegistered() {
  if (blocksRegistered) return;
  blocksRegistered = true;

  Blockly.defineBlocksWithJsonArray([
    {
      type: 'jb_when_run',
      message0: 'when Run clicked',
      nextStatement: null,
      colour: '#B91C1C',
      tooltip: 'Your program starts running from the blocks attached below.',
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
}

function buildToolboxConfig(allowedBlocks: CodingLabBlockType[]) {
  const unique = Array.from(new Set(allowedBlocks));
  // If 7 or fewer block types, use a crisp single flyout toolbox so kids drag immediately without hunting tabs!
  if (unique.length <= 7) {
    return {
      kind: 'flyoutToolbox',
      contents: unique.map((b) => ({ kind: 'block', type: `jb_${b}` })),
    };
  }

  const groups: { name: string; colour: string; types: CodingLabBlockType[] }[] = [
    {
      name: 'Move',
      colour: '#2563EB',
      types: ['move_forward', 'turn_left', 'turn_right', 'move_steps', 'jump'],
    },
    {
      name: 'Loops',
      colour: '#D97706',
      types: ['repeat_times', 'repeat_until_goal', 'repeat_counter'],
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
      ],
    },
    {
      name: 'Actions',
      colour: '#7C3AED',
      types: ['collect_item', 'open_door', 'activate_switch', 'wait'],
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

  const categories = groups
    .map((g) => {
      const allowedInGroup = g.types.filter((t) => unique.includes(t));
      if (allowedInGroup.length === 0) return null;
      return {
        kind: 'category',
        name: g.name,
        colour: g.colour,
        contents: allowedInGroup.map((t) => ({ kind: 'block', type: `jb_${t}` })),
      };
    })
    .filter(Boolean);

  return {
    kind: 'categoryToolbox',
    contents: categories,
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
  onChange?: (workspaceJson: Record<string, unknown>) => void;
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
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  const toolboxKey = useMemo(() => `${levelId}::${allowedBlocks.join(',')}::${readOnly}`, [
    levelId,
    allowedBlocks,
    readOnly,
  ]);

  useEffect(() => {
    ensureJaystarblissBlocksRegistered();
    const container = containerRef.current;
    if (!container) return;

    const initialTheme = isDarkRef.current ? jaystarblissDarkTheme : jaystarblissLightTheme;
    const toolbox = readOnly ? undefined : buildToolboxConfig(allowedBlocks);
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
        controls: true,
        wheel: false,
        startScale: typeof window !== 'undefined' && window.innerWidth < 640 ? 0.8 : 0.92,
        maxScale: 1.5,
        minScale: 0.5,
      },
      grid: {
        spacing: 22,
        length: 3,
        colour: isDarkRef.current ? '#1E293B' : '#DBEAFE',
        snap: true,
      },
    });

    workspaceRef.current = workspace;

    // Load initial or starter workspace
    const seed = initialWorkspace || buildDefaultWorkspaceJson(starterWorkspace);
    try {
      Blockly.serialization.workspaces.load(seed, workspace);
    } catch {
      Blockly.serialization.workspaces.load(buildDefaultWorkspaceJson(null), workspace);
    }

    // Emit initial serialized state immediately
    const emitState = () => {
      if (!workspaceRef.current) return;
      const saved = Blockly.serialization.workspaces.save(workspaceRef.current) as Record<string, unknown>;
      onChangeRef.current?.(saved);
    };
    emitState();

    const changeListener = (event: Blockly.Events.Abstract) => {
      if (event.isUiEvent) return;
      emitState();
    };
    workspace.addChangeListener(changeListener);

    const resizeObserver = new ResizeObserver(() => {
      if (workspaceRef.current === workspace) {
        try {
          Blockly.svgResize(workspace);
        } catch {
          // Ignore transient resize during level transition
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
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

  // Live switch Blockly canvas between Bright and Dark without wiping user blocks
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    ensureJaystarblissBlocksRegistered();
    const targetTheme = isDark ? jaystarblissDarkTheme : jaystarblissLightTheme;
    if (targetTheme) {
      try {
        ws.setTheme(targetTheme);
      } catch {
        // Ignore transient theme update errors
      }
    }
  }, [isDark]);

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
      className={`flex flex-col h-full min-h-[320px] sm:min-h-[360px] rounded-2xl border shadow-xs overflow-hidden transition-colors ${
        isDark ? 'border-slate-800 bg-[#0B1324]' : 'border-sky-200/90 bg-white'
      }`}
    >
      {/* Compact Mobile-Responsive Workspace Toolbar */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 sm:py-2 border-b ${
          isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-sky-50/80 border-sky-100'
        }`}
      >
        <div
          className={`flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-extrabold ${
            isDark ? 'text-slate-100' : 'text-slate-800'
          }`}
        >
          <Blocks className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
          <span className="truncate">{readOnly ? 'Submitted Blocks' : 'Code Blocks'}</span>
          <span
            className={`ml-1 text-[11px] font-bold tabular-nums ${
              overBudget
                ? isDark
                  ? 'text-rose-400'
                  : 'text-rose-600'
                : isDark
                  ? 'text-sky-300'
                  : 'text-sky-700'
            }`}
          >
            · {usedBlocks}/{maxBlocks}
          </span>
        </div>

        {!readOnly && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'text-sky-300 hover:bg-slate-800' : 'text-sky-700 hover:bg-sky-100'
              }`}
              title="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'text-sky-300 hover:bg-slate-800' : 'text-sky-700 hover:bg-sky-100'
              }`}
              title="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetWorkspace}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                isDark ? 'text-sky-300 hover:bg-slate-800' : 'text-sky-700 hover:bg-sky-100'
              }`}
              title={starterWorkspace ? 'Reset starter puzzle blocks' : 'Clear workspace'}
            >
              {starterWorkspace ? (
                <>
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Blockly Injection Canvas */}
      <div ref={containerRef} className="flex-1 w-full min-h-[280px] sm:min-h-[310px]" />
    </div>
  );
};
