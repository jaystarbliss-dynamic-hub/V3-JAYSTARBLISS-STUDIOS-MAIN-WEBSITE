import React, { useEffect, useMemo, useState } from 'react';
import {
  Gamepad2,
  Trash2,
  Plus,
  CheckCircle2,
  Sliders,
  Sparkles,
  Bot,
  Car,
  Plane,
  Archive,
  ShieldCheck,
} from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import type { CodingLabAssessmentConfig } from '../../types/codingLab';
import type {
  CodingLabBlockType,
  CodingLabGameAssessmentConfig,
  CodingLabLevelDefinition,
  GameRubricCriterion,
  GameRubricCriterionType,
  HeroStyleId,
} from '../../../api/_lib/coding-lab-game/types';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_WORLDS,
} from '../../../api/_lib/coding-lab-game/curriculum';
import { buildDefaultRubricForLevel } from '../../../api/_lib/coding-lab-game/interpreter';

interface CodingLabAssessmentConfigPanelProps {
  assessmentId?: string;
  engineVersion?: 'game-v2' | 'scratch-v1';
  gameConfig?: CodingLabGameAssessmentConfig;
  config?: CodingLabAssessmentConfig;
  maxScore: number;
  onGameConfigChange?: (
    nextGameConfig: CodingLabGameAssessmentConfig,
    suggestedMaxScore?: number
  ) => void;
  onChange?: (nextConfig: CodingLabAssessmentConfig, suggestedMaxScore?: number) => void;
}

const makeCriterionId = () =>
  `gcrit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const GAME_CRITERION_LABELS: Record<GameRubricCriterionType, string> = {
  REACH_GOAL: 'Reach the Mission Goal Tile',
  COLLECT_ALL_REQUIRED: 'Collect All Required Gems / Batteries',
  COLLECT_MIN_ITEMS: 'Collect Minimum Number of Items',
  BLOCK_PRESENT: 'Specific Block Present in Workspace',
  BLOCK_EXECUTED: 'Specific Block Actually Executed',
  MAX_BLOCKS: 'Stay Within Block Budget',
  MAX_STEPS: 'Stay Within Step Limit',
  NO_COLLISION: 'Zero Wall / Hazard Collisions',
  LOOP_EXECUTED: 'Loop Block Executed (Repeat / Until)',
  CONDITION_EXECUTED: 'Conditional Logic Executed (If / Else)',
  FUNCTION_EXECUTED: 'Custom Function Defined & Called',
  SWITCH_ACTIVATED: 'Activate Environment Switch',
  DOOR_OPENED: 'Unlock & Open Vault Door',
};

const QUICK_GAME_CRITERIA: Array<{
  name: string;
  criterion: Omit<GameRubricCriterion, 'id'>;
}> = [
  {
    name: 'Reach Goal (+10)',
    criterion: { type: 'REACH_GOAL', label: 'Guide hero to the exit beacon', marks: 10 },
  },
  {
    name: 'Collect All Items (+4)',
    criterion: { type: 'COLLECT_ALL_REQUIRED', label: 'Collect all required gems/items', marks: 4 },
  },
  {
    name: 'Zero Collisions (+2)',
    criterion: { type: 'NO_COLLISION', label: 'Complete run with zero collisions', marks: 2 },
  },
  {
    name: 'Use a Loop (+4)',
    criterion: { type: 'LOOP_EXECUTED', label: 'Execute a repeat or repeat-until loop', marks: 4 },
  },
  {
    name: 'Use Conditional (+4)',
    criterion: { type: 'CONDITION_EXECUTED', label: 'Execute an if / if-else decision block', marks: 4 },
  },
  {
    name: 'Use Function (+4)',
    criterion: { type: 'FUNCTION_EXECUTED', label: 'Define and call a custom function', marks: 4 },
  },
  {
    name: 'Block Efficiency (+2)',
    criterion: { type: 'MAX_BLOCKS', label: 'Solve within optimal block limit', marks: 2, maxAllowed: 8 },
  },
];

const SELECTABLE_BLOCKS: Array<{ type: CodingLabBlockType; label: string }> = [
  { type: 'move_forward', label: 'Move Forward' },
  { type: 'move_steps', label: 'Move N Steps' },
  { type: 'turn_left', label: 'Turn Left' },
  { type: 'turn_right', label: 'Turn Right' },
  { type: 'jump', label: 'Jump' },
  { type: 'collect_item', label: 'Pick Up / Collect' },
  { type: 'activate_switch', label: 'Activate Switch' },
  { type: 'open_door', label: 'Open Door' },
  { type: 'repeat_times', label: 'Repeat N Times' },
  { type: 'repeat_until_goal', label: 'Repeat Until Goal' },
  { type: 'if_path_ahead', label: 'If Path Ahead' },
  { type: 'if_path_left', label: 'If Path Left' },
  { type: 'if_path_right', label: 'If Path Right' },
  { type: 'if_path_blocked', label: 'If Path Blocked' },
  { type: 'if_else_path_ahead', label: 'If / Else Path Ahead' },
  { type: 'set_counter', label: 'Set Counter' },
  { type: 'change_counter', label: 'Change Counter' },
  { type: 'repeat_counter', label: 'Repeat Counter Times' },
  { type: 'define_function', label: 'Define Function' },
  { type: 'call_function', label: 'Call Function' },
];

export function buildDefaultGameAssessmentConfig(
  level: CodingLabLevelDefinition = ALL_BUILTIN_CODING_LAB_LEVELS[0],
  _maxScore = 20
): CodingLabGameAssessmentConfig {
  const defaultRubric = buildDefaultRubricForLevel(level);
  return {
    engineVersion: 'game-v2',
    programmingEnvironment: 'jaystarbliss-3d-blockly-v2',
    gradingMethod: 'automatic',
    gameType: level.gameType,
    challengeId: level.id,
    challengeTitle: level.title,
    challengeVersion: level.version || 1,
    challengeSnapshot: JSON.parse(JSON.stringify(level)),
    rubricCriteria: defaultRubric,
    manualRubricMaxMarks: 0,
    passMark: 50,
    allowHints: false,
    heroOverride: null,
  };
}

export const CodingLabAssessmentConfigPanel: React.FC<CodingLabAssessmentConfigPanelProps> = ({
  engineVersion = 'game-v2',
  gameConfig,
  config,
  maxScore,
  onGameConfigChange,
}) => {
  const [customChallenges, setCustomChallenges] = useState<CodingLabLevelDefinition[]>([]);
  const [worldFilter, setWorldFilter] = useState<string>('all');

  useEffect(() => {
    if (engineVersion === 'scratch-v1') return;
    let cancelled = false;
    const loadCustom = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'codingLabChallenges'), where('published', '==', true))
        );
        if (cancelled) return;
        const list: CodingLabLevelDefinition[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data() as any;
          if (data?.levelDefinition?.id && data?.levelDefinition?.tiles) {
            list.push(data.levelDefinition as CodingLabLevelDefinition);
          } else if (data?.tiles && data?.start && data?.goal) {
            list.push({ ...(data as CodingLabLevelDefinition), id: docSnap.id });
          }
        });
        setCustomChallenges(list);
      } catch {
        // Non-blocking: built-in 40 missions remain available
      }
    };
    void loadCustom();
    return () => {
      cancelled = true;
    };
  }, [engineVersion]);

  const effectiveGameConfig = useMemo<CodingLabGameAssessmentConfig>(() => {
    if (gameConfig && gameConfig.challengeSnapshot) {
      return gameConfig;
    }
    return buildDefaultGameAssessmentConfig(ALL_BUILTIN_CODING_LAB_LEVELS[0], maxScore || 20);
  }, [gameConfig, maxScore]);

  const filteredBuiltinLevels = useMemo(() => {
    if (worldFilter === 'all') return ALL_BUILTIN_CODING_LAB_LEVELS;
    return ALL_BUILTIN_CODING_LAB_LEVELS.filter((l) => l.worldId === worldFilter);
  }, [worldFilter]);

  if (engineVersion === 'scratch-v1') {
    const legacyCriteria = Array.isArray(config?.rubricCriteria) ? config!.rubricCriteria : [];
    return (
      <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
            <Archive size={20} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Legacy Coding Lab Assessment (scratch-v1 Archive)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
              This assessment was created on the legacy Scratch 3 engine. Existing in-progress student attempts can still finish under original rules, and submitted projects remain inspectable with <code className="font-mono">.sb3</code> download. New Coding Lab assessments automatically use the 3D Coding Lab Game Engine (<code className="font-mono">game-v2</code>).
            </p>
          </div>
        </div>
        <div className="text-xs text-slate-700 dark:text-slate-300 flex flex-wrap gap-4 pt-2 border-t border-amber-200 dark:border-amber-900">
          <span>
            Grading Method: <strong className="capitalize">{config?.gradingMethod || 'hybrid'}</strong>
          </span>
          <span>
            Rubric Criteria: <strong>{legacyCriteria.length}</strong>
          </span>
          <span>
            Max Marks: <strong>{maxScore}</strong>
          </span>
        </div>
      </div>
    );
  }

  const criteria = Array.isArray(effectiveGameConfig.rubricCriteria)
    ? effectiveGameConfig.rubricCriteria
    : [];
  const autoMarksTotal = criteria.reduce((sum, c) => sum + (Number(c.marks) || 0), 0);
  const snapshot = effectiveGameConfig.challengeSnapshot;

  const emitChange = (
    patch: Partial<CodingLabGameAssessmentConfig>,
    suggestedMax?: number
  ) => {
    const next: CodingLabGameAssessmentConfig = {
      ...effectiveGameConfig,
      ...patch,
      engineVersion: 'game-v2',
      programmingEnvironment: 'jaystarbliss-3d-blockly-v2',
    };
    onGameConfigChange?.(next, suggestedMax);
  };

  const handleSelectChallenge = (level: CodingLabLevelDefinition) => {
    const frozenCopy: CodingLabLevelDefinition = JSON.parse(JSON.stringify(level));
    const nextRubric = buildDefaultRubricForLevel(frozenCopy);
    const nextTotal = nextRubric.reduce((s, c) => s + (Number(c.marks) || 0), 0);
    emitChange(
      {
        gameType: frozenCopy.gameType,
        challengeId: frozenCopy.id,
        challengeTitle: frozenCopy.title,
        challengeVersion: frozenCopy.version || 1,
        challengeSnapshot: frozenCopy,
        rubricCriteria: nextRubric,
      },
      effectiveGameConfig.gradingMethod === 'automatic'
        ? Math.max(1, nextTotal)
        : effectiveGameConfig.gradingMethod === 'hybrid'
        ? Math.max(1, nextTotal + Number(effectiveGameConfig.manualRubricMaxMarks || 0))
        : maxScore
    );
  };

  const addQuickCriterion = (criterion: Omit<GameRubricCriterion, 'id'>) => {
    const nextCriteria: GameRubricCriterion[] = [
      ...criteria,
      { ...criterion, id: makeCriterionId() },
    ];
    const nextTotal = nextCriteria.reduce((s, c) => s + (Number(c.marks) || 0), 0);
    emitChange(
      { rubricCriteria: nextCriteria },
      effectiveGameConfig.gradingMethod === 'automatic'
        ? nextTotal
        : effectiveGameConfig.gradingMethod === 'hybrid'
        ? nextTotal + Number(effectiveGameConfig.manualRubricMaxMarks || 0)
        : undefined
    );
  };

  const updateCriterion = (id: string, patch: Partial<GameRubricCriterion>) => {
    const nextCriteria = criteria.map((c) => (c.id === id ? { ...c, ...patch } : c));
    const nextTotal = nextCriteria.reduce((s, c) => s + (Number(c.marks) || 0), 0);
    emitChange(
      { rubricCriteria: nextCriteria },
      effectiveGameConfig.gradingMethod === 'automatic'
        ? Math.max(1, nextTotal)
        : effectiveGameConfig.gradingMethod === 'hybrid'
        ? Math.max(1, nextTotal + Number(effectiveGameConfig.manualRubricMaxMarks || 0))
        : undefined
    );
  };

  const removeCriterion = (id: string) => {
    const nextCriteria = criteria.filter((c) => c.id !== id);
    const nextTotal = nextCriteria.reduce((s, c) => s + (Number(c.marks) || 0), 0);
    emitChange(
      { rubricCriteria: nextCriteria },
      effectiveGameConfig.gradingMethod === 'automatic' ? Math.max(1, nextTotal) : undefined
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Engine Metadata */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1E293B] text-white flex items-center justify-center">
              <Gamepad2 size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                3D Coding Lab Assessment (Game Engine v2)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select a verified 3D Blockly mission. The challenge map is frozen into an immutable snapshot when published so student attempts are always evaluated fairly.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
            <ShieldCheck size={14} /> Server-Verified • Blockly + 3D
          </span>
        </div>

        {/* Grading Method, Max Marks, Pass Mark, Hero */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Grading Method
            </label>
            <select
              value={effectiveGameConfig.gradingMethod}
              onChange={(e) => {
                const method = e.target.value as 'automatic' | 'manual' | 'hybrid';
                const nextMax =
                  method === 'automatic' && autoMarksTotal > 0
                    ? autoMarksTotal
                    : method === 'hybrid'
                    ? autoMarksTotal + Number(effectiveGameConfig.manualRubricMaxMarks || 5)
                    : maxScore || 20;
                emitChange(
                  {
                    gradingMethod: method,
                    manualRubricMaxMarks:
                      method === 'hybrid'
                        ? Number(effectiveGameConfig.manualRubricMaxMarks || 5)
                        : 0,
                  },
                  nextMax
                );
              }}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              <option value="automatic">Automatic (Server Execution)</option>
              <option value="hybrid">Hybrid (Auto + Tutor Marks)</option>
              <option value="manual">Manual (Tutor Replay Review)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Maximum Marks
            </label>
            <input
              type="number"
              min={1}
              max={1000}
              value={maxScore || 20}
              onChange={(e) => {
                const v = Math.max(1, Number(e.target.value) || 1);
                emitChange({}, v);
              }}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Pass Mark (%)
            </label>
            <input
              type="number"
              min={0}
              max={100}
              value={effectiveGameConfig.passMark ?? 50}
              onChange={(e) =>
                emitChange({
                  passMark: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                })
              }
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              3D Hero Companion
            </label>
            <select
              value={effectiveGameConfig.heroOverride || ''}
              onChange={(e) =>
                emitChange({
                  heroOverride: (e.target.value || null) as HeroStyleId | null,
                })
              }
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              <option value="">Student Choice (Default)</option>
              <option value="explorer_bot">Explorer Bot</option>
              <option value="autonomous_rover">Autonomous Rover</option>
              <option value="hover_drone">Hover Drone</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(effectiveGameConfig.allowHints)}
              onChange={(e) => emitChange({ allowHints: e.target.checked })}
              className="rounded border-slate-300 text-[#B91C1C]"
            />
            Allow students to view step-by-step hints during this assessment
          </label>
          {effectiveGameConfig.gradingMethod === 'hybrid' && (
            <label className="inline-flex items-center gap-2">
              <span>Manual Tutor Marks:</span>
              <input
                type="number"
                min={0}
                max={200}
                value={effectiveGameConfig.manualRubricMaxMarks ?? 5}
                onChange={(e) => {
                  const manual = Math.max(0, Number(e.target.value) || 0);
                  emitChange({ manualRubricMaxMarks: manual }, autoMarksTotal + manual);
                }}
                className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
              />
            </label>
          )}
        </div>
      </div>

      {/* Challenge Selector */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles size={15} className="text-[#B91C1C]" />
              Select 3D Coding Mission
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose from the 40 built-in curriculum missions or any published custom challenge from Coding Lab Studio.
            </p>
          </div>
          <select
            value={worldFilter}
            onChange={(e) => setWorldFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
          >
            <option value="all">All 10 Worlds ({ALL_BUILTIN_CODING_LAB_LEVELS.length} missions)</option>
            {CODING_LAB_WORLDS.map((w) => (
              <option key={w.id} value={w.id}>
                World {w.worldNumber}: {w.name}
              </option>
            ))}
          </select>
        </div>

        {/* Active Snapshot Preview Card */}
        {snapshot && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#B91C1C] text-white">
                  Selected Snapshot
                </span>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  {snapshot.isCustom
                    ? 'Studio Custom Challenge'
                    : `World ${snapshot.worldNumber} • Mission ${snapshot.levelNumber}`}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {snapshot.title}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {snapshot.objective}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                Grid: {snapshot.gridWidth}×{snapshot.gridHeight}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                Max: {snapshot.maxBlocks} blocks
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                Steps: {snapshot.maxSteps}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1">
                {snapshot.defaultHero === 'autonomous_rover' ? (
                  <Car size={12} />
                ) : snapshot.defaultHero === 'hover_drone' ? (
                  <Plane size={12} />
                ) : (
                  <Bot size={12} />
                )}
                {snapshot.concepts?.[0] || 'Logic'}
              </span>
            </div>
          </div>
        )}

        {/* Built-in Missions Picker */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
          {filteredBuiltinLevels.map((lvl) => {
            const active = effectiveGameConfig.challengeId === lvl.id;
            return (
              <button
                key={lvl.id}
                type="button"
                onClick={() => handleSelectChallenge(lvl)}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[#B91C1C] bg-red-50/70 dark:bg-red-950/30 ring-2 ring-[#B91C1C]/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>
                    W{lvl.worldNumber} • L{lvl.levelNumber}
                  </span>
                  <span className="capitalize">{lvl.difficulty}</span>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                  {lvl.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {lvl.concepts?.join(', ')}
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom Studio Challenges Picker */}
        {customChallenges.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Published Tutor Studio Challenges ({customChallenges.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-40 overflow-y-auto pr-1">
              {customChallenges.map((lvl) => {
                const active = effectiveGameConfig.challengeId === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => handleSelectChallenge(lvl)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#B91C1C] bg-red-50/70 dark:bg-red-950/30 ring-2 ring-[#B91C1C]/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#B91C1C]">
                      Studio Custom
                    </div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5">
                      {lvl.title}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {lvl.concepts?.join(', ') || lvl.objective}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Automatic Execution Rubric Builder */}
      {effectiveGameConfig.gradingMethod !== 'manual' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sliders size={15} className="text-[#B91C1C]" />
                Deterministic Execution Grading Rubric
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Re-simulates the student&apos;s submitted Blockly AST on the server and evaluates actual executed blocks, goal attainment, efficiency, and zero-collision constraints.
              </p>
            </div>
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 rounded-lg tabular-nums">
              Auto Rubric Total: {autoMarksTotal} mk{autoMarksTotal === 1 ? '' : 's'}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_GAME_CRITERIA.map((q) => (
              <button
                key={q.name}
                type="button"
                onClick={() => addQuickCriterion(q.criterion)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <Plus size={12} />
                {q.name}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {criteria.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                Add at least one automatic execution criterion above before publishing.
              </div>
            ) : (
              criteria.map((c, idx) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      Criterion #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeCriterion(c.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline cursor-pointer"
                    >
                      <Trash2 size={13} /> Remove
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Criterion Label
                      </label>
                      <input
                        type="text"
                        value={c.label}
                        onChange={(e) => updateCriterion(c.id, { label: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Evaluation Rule
                      </label>
                      <select
                        value={c.type}
                        onChange={(e) =>
                          updateCriterion(c.id, {
                            type: e.target.value as GameRubricCriterionType,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      >
                        {(Object.keys(GAME_CRITERION_LABELS) as GameRubricCriterionType[]).map(
                          (t) => (
                            <option key={t} value={t}>
                              {GAME_CRITERION_LABELS[t]}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Marks
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        step={0.5}
                        value={c.marks}
                        onChange={(e) =>
                          updateCriterion(c.id, {
                            marks: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {/* Rule-specific parameters */}
                  {(c.type === 'BLOCK_EXECUTED' || c.type === 'BLOCK_PRESENT') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Required Block
                        </label>
                        <select
                          value={c.blockType || 'repeat_times'}
                          onChange={(e) =>
                            updateCriterion(c.id, {
                              blockType: e.target.value as CodingLabBlockType,
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                        >
                          {SELECTABLE_BLOCKS.map((b) => (
                            <option key={b.type} value={b.type}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Minimum Count
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={c.minCount ?? 1}
                          onChange={(e) =>
                            updateCriterion(c.id, {
                              minCount: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {(c.type === 'MAX_BLOCKS' || c.type === 'MAX_STEPS') && (
                    <div className="max-w-xs">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        {c.type === 'MAX_BLOCKS' ? 'Maximum Blocks Allowed' : 'Maximum Steps Allowed'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={250}
                        value={c.maxAllowed ?? (c.type === 'MAX_BLOCKS' ? snapshot?.maxBlocks || 8 : snapshot?.maxSteps || 25)}
                        onChange={(e) =>
                          updateCriterion(c.id, {
                            maxAllowed: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {effectiveGameConfig.gradingMethod === 'hybrid' && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
              <span>
                In <strong>Hybrid</strong> mode, server-verified execution criteria award up to{' '}
                <strong>{autoMarksTotal}</strong> marks and tutors add manual logic/cleanliness marks up to{' '}
                <strong>{maxScore}</strong>.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CodingLabAssessmentConfigPanel;
