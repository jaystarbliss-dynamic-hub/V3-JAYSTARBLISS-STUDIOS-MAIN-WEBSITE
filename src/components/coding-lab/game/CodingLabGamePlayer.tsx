import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Compass,
  ExternalLink,
  Gauge,
  Lightbulb,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Send,
  Settings,
  Star,
  StepForward,
  Sun,
  User,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
} from '../../../../api/_lib/coding-lab-game/interpreter';
import { DIFFICULTY_TIER_META } from '../../../../api/_lib/coding-lab-game/complexity';
import type {
  CodingLabLevelDefinition,
  CompiledProgramAst,
  ExecutionResult,
  ExecutionStep,
  HeroStyleId,
} from '../../../../api/_lib/coding-lab-game/types';
import { useTheme } from '../../../contexts/ThemeContext';
import { MazeScene3D, type CameraViewMode, type SceneLiveState } from './MazeScene3D';
import { BlocklyWorkspacePanel } from './BlocklyWorkspacePanel';
import { gameAudio } from './proceduralAudio';
import { championsCupImg } from '../../../lib/codingLabMedia';

const HERO_OPTIONS: Array<{
  id: HeroStyleId;
  label: string;
  caption: string;
}> = [
  {
    id: 'explorer_bot',
    label: 'Explorer Bot',
    caption: 'Agile walking robot',
  },
  {
    id: 'autonomous_rover',
    label: 'Solar Rover',
    caption: '4-wheel adventure rover',
  },
  {
    id: 'hover_drone',
    label: 'Hover Drone',
    caption: 'Flying quad-rotor scout',
  },
];

const CAMERA_OPTIONS: Array<{ id: CameraViewMode; label: string }> = [
  { id: 'isometric', label: 'Iso' },
  { id: 'chase', label: 'Chase' },
  { id: 'top', label: 'Top' },
];

export interface CodingLabAccountOwnerInfo {
  name: string;
  firstName?: string;
  roleLabel?: string;
  xp?: number;
  stars?: number;
  completedCount?: number;
  isGuest?: boolean;
  onPortal?: () => void;
  portalLabel?: string;
  onStudio?: () => void;
}

export interface CodingLabGamePlayerProps {
  level: CodingLabLevelDefinition;
  mode: 'playground' | 'assignment' | 'assessment' | 'preview';
  initialHero?: HeroStyleId;
  onHeroChange?: (hero: HeroStyleId) => void;
  onBack?: () => void;
  backLabel?: string;
  nextLevelLabel?: string;
  onNextLevel?: () => void;
  allowHints?: boolean;
  /** Assessment timer deadline ISO string (optional). */
  deadlineAt?: string | null;
  attemptBadge?: string;
  accountOwner?: CodingLabAccountOwnerInfo;
  /** Called after a passing run in playground mode to persist server-verified XP & mastery. */
  onVerifyPlaygroundRun?: (payload: {
    workspaceJson: Record<string, unknown>;
    compiledAst: CompiledProgramAst;
    execution: ExecutionResult;
    heroStyle: HeroStyleId;
    durationMs: number;
    durationSeconds: number;
    retriesBeforePass: number;
    sessionAttempts: number;
  }) => Promise<{ xpAwarded: number } | void>;
  /** Called when learner clicks Submit in assignment or assessment mode. */
  onSubmitOfficialWork?: (payload: {
    workspaceJson: Record<string, unknown>;
    compiledAst: CompiledProgramAst;
    execution: ExecutionResult;
    heroStyle: HeroStyleId;
    reason: 'manual_submit' | 'timer_expired';
  }) => Promise<void>;
}

const NON_SPATIAL_ACTIONS = new Set<ExecutionStep['action']>([
  'condition',
  'counter',
  'call_function',
  'wait',
  'collect',
]);

function findNextSpatialStep(
  trace: ExecutionStep[],
  fromIdx: number
): ExecutionStep | undefined {
  for (let k = fromIdx + 1; k < trace.length; k++) {
    const candidate = trace[k];
    if (!NON_SPATIAL_ACTIONS.has(candidate.action)) {
      return candidate;
    }
  }
  return undefined;
}

function getStepDelayMs(step: ExecutionStep, speedMultiplier: 1 | 2): number {
  const fast = speedMultiplier === 2;
  switch (step.action) {
    case 'move':
      return fast ? 180 : 340;
    case 'jump':
      return fast ? 310 : 580;
    case 'turn':
      return fast ? 125 : 230;
    case 'open_door':
      return fast ? 140 : 260;
    case 'activate_switch':
      return fast ? 120 : 220;
    case 'collect':
      return fast ? 50 : 90;
    case 'condition':
    case 'counter':
    case 'call_function':
    case 'wait':
      return fast ? 30 : 55;
    case 'goal_reached':
      return fast ? 180 : 320;
    case 'collision':
    case 'hazard':
      return fast ? 230 : 420;
    default:
      return fast ? 160 : 300;
  }
}

function getOwnerInitials(name?: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function buildInitialSceneState(level: CodingLabLevelDefinition): SceneLiveState {
  return {
    x: level.start.x,
    y: level.start.y,
    dir: level.start.dir,
    isJumping: false,
    isColliding: false,
    collectedIds: [],
    openedDoorIds: [],
    activatedSwitchIds: [],
    bridgesActive: false,
    goalReached: false,
    stepSeq: 0,
    stepAction: undefined,
    stepDurationMs: 0,
    continuousWalk: false,
  };
}

class SceneErrorBoundary extends Component<
  { children: React.ReactNode; resetKey: string; isDark?: boolean },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className={`w-full h-full min-h-[240px] rounded-2xl border flex flex-col items-center justify-center p-6 text-center gap-3 ${
            this.props.isDark
              ? 'bg-slate-900 border-slate-700 text-slate-100'
              : 'bg-sky-50 border-sky-200 text-slate-800'
          }`}
        >
          <p className="text-sm font-bold">3D view paused briefly while switching scenes.</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="px-4 py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
          >
            Reload 3D Stage
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const CodingLabGamePlayer: React.FC<CodingLabGamePlayerProps> = ({
  level,
  mode,
  initialHero,
  onHeroChange,
  onBack,
  backLabel = 'Back to Hub',
  nextLevelLabel = 'Next Mission',
  onNextLevel,
  allowHints = true,
  deadlineAt = null,
  attemptBadge,
  accountOwner,
  onVerifyPlaygroundRun,
  onSubmitOfficialWork,
}) => {
  const { isDark, setTheme } = useTheme();

  const [heroStyle, setHeroStyle] = useState<HeroStyleId>(
    initialHero || level.defaultHero || 'explorer_bot'
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<'split' | 'scene' | 'blocks'>('split');
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('isometric');
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [muted, setMuted] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  const [workspaceJson, setWorkspaceJson] = useState<Record<string, unknown>>({});
  const [compiledAst, setCompiledAst] = useState<CompiledProgramAst>(() =>
    compileBlocklyWorkspaceToAst(level.starterWorkspace || null, level.allowedBlocks)
  );
  const [liveState, setLiveState] = useState<SceneLiveState>(() => buildInitialSceneState(level));
  const [highlightedBlockId, setHighlightedBlockId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [lastResult, setLastResult] = useState<ExecutionResult | null>(null);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [xpEarnedBanner, setXpEarnedBanner] = useState<number | null>(null);
  const [verifyingServer, setVerifyingServer] = useState(false);
  const [submittingWork, setSubmittingWork] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [revealedHintCount, setRevealedHintCount] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  const settingsRef = useRef<HTMLDivElement>(null);
  const ownerRef = useRef<HTMLDivElement>(null);

  // Playback cursor refs + stable callback ref so parent re-renders never disrupt playback
  const playbackTimerRef = useRef<number | null>(null);
  const playbackResultRef = useRef<ExecutionResult | null>(null);
  const playbackIndexRef = useRef<number>(0);
  const stepSeqRef = useRef<number>(0);
  const speedMultiplierRef = useRef<1 | 2>(speedMultiplier);
  speedMultiplierRef.current = speedMultiplier;
  const autoSubmitTriggeredRef = useRef(false);
  const levelStartedAtRef = useRef<number>(Date.now());
  const failedRunsBeforePassRef = useRef<number>(0);
  const sessionAttemptsRef = useRef<number>(0);
  const onVerifyPlaygroundRunRef = useRef(onVerifyPlaygroundRun);
  onVerifyPlaygroundRunRef.current = onVerifyPlaygroundRun;

  const clearPlaybackTimer = useCallback(() => {
    if (playbackTimerRef.current !== null) {
      window.clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
  }, []);

  // Close popovers when clicking outside or pressing Escape
  useEffect(() => {
    if (!settingsOpen && !ownerOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (settingsOpen && settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
      if (ownerOpen && ownerRef.current && !ownerRef.current.contains(target)) {
        setOwnerOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setOwnerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [settingsOpen, ownerOpen]);

  // Reset state cleanly whenever level changes
  useEffect(() => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    setLiveState(buildInitialSceneState(level));
    setWorkspaceJson((level.starterWorkspace as Record<string, unknown>) || {});
    setCompiledAst(compileBlocklyWorkspaceToAst(level.starterWorkspace || null, level.allowedBlocks));
    setHighlightedBlockId(null);
    setIsRunning(false);
    setIsPaused(false);
    setLastResult(null);
    setShowVictoryModal(false);
    setXpEarnedBanner(null);
    setServerError(null);
    setRevealedHintCount(0);
    setSettingsOpen(false);
    setOwnerOpen(false);
    playbackResultRef.current = null;
    playbackIndexRef.current = 0;
    levelStartedAtRef.current = Date.now();
    failedRunsBeforePassRef.current = 0;
    sessionAttemptsRef.current = 0;
  }, [level, clearPlaybackTimer]);

  // Online connectivity listener
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearPlaybackTimer();
    };
  }, [clearPlaybackTimer]);

  // Assessment timer countdown
  useEffect(() => {
    if (mode !== 'assessment' || !deadlineAt) {
      setRemainingSeconds(null);
      return;
    }
    const deadlineMs = new Date(deadlineAt).getTime();
    if (!Number.isFinite(deadlineMs)) return;

    const tick = () => {
      const secs = Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000));
      setRemainingSeconds(secs);
      if (secs === 0 && !autoSubmitTriggeredRef.current && onSubmitOfficialWork) {
        autoSubmitTriggeredRef.current = true;
        const execRes = executeCodingLabProgram(level, compiledAst);
        void onSubmitOfficialWork({
          workspaceJson,
          compiledAst,
          execution: execRes,
          heroStyle,
          reason: 'timer_expired',
        });
      }
    };
    tick();
    const iv = window.setInterval(tick, 1000);
    return () => window.clearInterval(iv);
  }, [mode, deadlineAt, level, compiledAst, workspaceJson, heroStyle, onSubmitOfficialWork]);

  const handleWorkspaceChange = useCallback(
    (saved: Record<string, unknown>) => {
      setWorkspaceJson(saved);
      const ast = compileBlocklyWorkspaceToAst(saved, level.allowedBlocks);
      setCompiledAst(ast);
    },
    [level.allowedBlocks]
  );

  const handleHeroSelect = (nextHero: HeroStyleId) => {
    setHeroStyle(nextHero);
    gameAudio.play('click');
    onHeroChange?.(nextHero);
  };

  const applyTraceStep = useCallback((result: ExecutionResult, idx: number): number => {
    const step = result.trace[idx];
    if (!step) return 300;

    setHighlightedBlockId(step.blockId);

    const mult = speedMultiplierRef.current;
    const durationMs = getStepDelayMs(step, mult);
    const nextSpatial = findNextSpatialStep(result.trace, idx);
    const isSpatialStep = !NON_SPATIAL_ACTIONS.has(step.action);

    if (isSpatialStep) {
      stepSeqRef.current += 1;
    }
    const currentSeq = stepSeqRef.current;
    const continuousWalk = step.action === 'move' && nextSpatial?.action === 'move';

    setLiveState((prev) => {
      const collectedIds =
        step.collectedId && !prev.collectedIds.includes(step.collectedId)
          ? [...prev.collectedIds, step.collectedId]
          : prev.collectedIds;
      const openedDoorIds =
        step.openedDoorId && !prev.openedDoorIds.includes(step.openedDoorId)
          ? [...prev.openedDoorIds, step.openedDoorId]
          : prev.openedDoorIds;
      const activatedSwitchIds =
        step.activatedSwitchId && !prev.activatedSwitchIds.includes(step.activatedSwitchId)
          ? [...prev.activatedSwitchIds, step.activatedSwitchId]
          : prev.activatedSwitchIds;

      return {
        x: step.x,
        y: step.y,
        dir: step.dir,
        isJumping: step.action === 'jump',
        isColliding: step.action === 'collision' || step.action === 'hazard',
        collectedIds,
        openedDoorIds,
        activatedSwitchIds,
        bridgesActive: step.bridgesActive ?? prev.bridgesActive,
        goalReached: step.action === 'goal_reached' || prev.goalReached,
        stepSeq: currentSeq,
        stepAction: isSpatialStep ? step.action : prev.stepAction,
        stepDurationMs: isSpatialStep ? durationMs : prev.stepDurationMs,
        continuousWalk: isSpatialStep ? continuousWalk : prev.continuousWalk,
      };
    });

    switch (step.action) {
      case 'move':
        gameAudio.play('step');
        break;
      case 'turn':
        gameAudio.play('turn');
        break;
      case 'jump':
        gameAudio.play('jump');
        break;
      case 'collect':
        gameAudio.play('collect');
        break;
      case 'open_door':
        gameAudio.play('door');
        break;
      case 'activate_switch':
        gameAudio.play('switch');
        break;
      case 'collision':
      case 'hazard':
        gameAudio.play('collision');
        break;
      case 'goal_reached':
        gameAudio.play('victory');
        break;
    }

    return durationMs;
  }, []);

  const finishPlayback = useCallback(
    async (
      result: ExecutionResult,
      astSnapshot: CompiledProgramAst,
      wsSnapshot: Record<string, unknown>
    ) => {
      setIsRunning(false);
      setIsPaused(false);
      setHighlightedBlockId(null);
      setLiveState((prev) => ({
        ...prev,
        isJumping: false,
        isColliding: false,
        continuousWalk: false,
      }));
      setLastResult(result);

      if (!result.passed) {
        failedRunsBeforePassRef.current += 1;
        return;
      }

      if (result.passed) {
        const nowMs = Date.now();
        const rawDurationMs = Math.max(1000, nowMs - (levelStartedAtRef.current || nowMs));
        const durationSeconds = Math.max(1, Math.min(7200, Math.round(rawDurationMs / 1000)));
        const retriesBeforePass = Math.max(0, failedRunsBeforePassRef.current);
        const sessionAttempts = Math.max(retriesBeforePass + 1, sessionAttemptsRef.current || 1);

        // Reset session counters for any subsequent replay of this level
        levelStartedAtRef.current = nowMs;
        failedRunsBeforePassRef.current = 0;
        sessionAttemptsRef.current = 0;

        gameAudio.play('victory');
        if (mode === 'playground' || mode === 'preview') {
          setShowVictoryModal(true);
        }
        const verifyHandler = onVerifyPlaygroundRunRef.current;
        if (mode === 'playground' && verifyHandler) {
          if (!isOnline) {
            setServerError(
              'You solved the puzzle! Reconnect to the internet to sync your XP and progress.'
            );
            return;
          }
          setVerifyingServer(true);
          setServerError(null);
          try {
            const verified = await verifyHandler({
              workspaceJson: wsSnapshot,
              compiledAst: astSnapshot,
              execution: result,
              heroStyle,
              durationMs: rawDurationMs,
              durationSeconds,
              retriesBeforePass,
              sessionAttempts,
            });
            if (verified && typeof verified.xpAwarded === 'number') {
              setXpEarnedBanner(verified.xpAwarded);
            }
          } catch (err) {
            setServerError(
              err instanceof Error
                ? err.message
                : 'Level cleared! Progress sync will retry next time you run.'
            );
          } finally {
            setVerifyingServer(false);
          }
        }
      }
    },
    [mode, isOnline, heroStyle]
  );

  const scheduleNextFrame = useCallback(
    (
      result: ExecutionResult,
      astSnapshot: CompiledProgramAst,
      wsSnapshot: Record<string, unknown>
    ) => {
      const idx = playbackIndexRef.current;
      if (idx >= result.trace.length) {
        void finishPlayback(result, astSnapshot, wsSnapshot);
        return;
      }
      const delayMs = applyTraceStep(result, idx);
      playbackIndexRef.current = idx + 1;
      playbackTimerRef.current = window.setTimeout(() => {
        scheduleNextFrame(result, astSnapshot, wsSnapshot);
      }, delayMs);
    },
    [applyTraceStep, finishPlayback]
  );

  const handleRun = () => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    sessionAttemptsRef.current += 1;
    setShowVictoryModal(false);
    setServerError(null);
    setLastResult(null);
    setLiveState(buildInitialSceneState(level));

    const ast = compileBlocklyWorkspaceToAst(workspaceJson, level.allowedBlocks);
    setCompiledAst(ast);
    const result = executeCodingLabProgram(level, ast);
    playbackResultRef.current = result;
    playbackIndexRef.current = 0;

    if (result.trace.length === 0) {
      void finishPlayback(result, ast, workspaceJson);
      return;
    }

    setIsRunning(true);
    setIsPaused(false);
    playbackTimerRef.current = window.setTimeout(() => {
      scheduleNextFrame(result, ast, workspaceJson);
    }, 90);
  };

  const handleStep = () => {
    clearPlaybackTimer();
    setShowVictoryModal(false);
    setServerError(null);

    if (!playbackResultRef.current || playbackIndexRef.current === 0) {
      stepSeqRef.current = 0;
      sessionAttemptsRef.current += 1;
      const ast = compileBlocklyWorkspaceToAst(workspaceJson, level.allowedBlocks);
      setCompiledAst(ast);
      const result = executeCodingLabProgram(level, ast);
      playbackResultRef.current = result;
      playbackIndexRef.current = 0;
      setLiveState(buildInitialSceneState(level));
      if (result.trace.length === 0) {
        void finishPlayback(result, ast, workspaceJson);
        return;
      }
    }

    const result = playbackResultRef.current;
    if (!result) return;
    const idx = playbackIndexRef.current;
    if (idx < result.trace.length) {
      setIsRunning(false);
      setIsPaused(true);
      applyTraceStep(result, idx);
      playbackIndexRef.current = idx + 1;
      if (idx + 1 >= result.trace.length) {
        void finishPlayback(result, compiledAst, workspaceJson);
      }
    }
  };

  const handlePauseResume = () => {
    if (isRunning && !isPaused) {
      clearPlaybackTimer();
      setIsPaused(true);
      setIsRunning(false);
    } else if (isPaused && playbackResultRef.current) {
      setIsPaused(false);
      setIsRunning(true);
      scheduleNextFrame(playbackResultRef.current, compiledAst, workspaceJson);
    }
  };

  const handleReset = () => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    setIsRunning(false);
    setIsPaused(false);
    setHighlightedBlockId(null);
    setLiveState(buildInitialSceneState(level));
    setLastResult(null);
    setShowVictoryModal(false);
    playbackResultRef.current = null;
    playbackIndexRef.current = 0;
    gameAudio.play('click');
  };

  const handleSubmitOfficial = async () => {
    if (!onSubmitOfficialWork || submittingWork) return;
    if (!isOnline) {
      setServerError('You are offline. Reconnect to the internet before submitting.');
      return;
    }
    setSubmittingWork(true);
    setServerError(null);
    try {
      const ast = compileBlocklyWorkspaceToAst(workspaceJson, level.allowedBlocks);
      const execResult = executeCodingLabProgram(level, ast);
      setLastResult(execResult);
      await onSubmitOfficialWork({
        workspaceJson,
        compiledAst: ast,
        execution: execResult,
        heroStyle,
        reason: 'manual_submit',
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Submission failed. Please try again.');
    } finally {
      setSubmittingWork(false);
    }
  };

  const formattedTimer = useMemo(() => {
    if (remainingSeconds === null) return null;
    const m = Math.floor(remainingSeconds / 60);
    const s = remainingSeconds % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }, [remainingSeconds]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    gameAudio.setMuted(next);
  };

  const ownerName = accountOwner?.name || 'Explorer';
  const ownerInitials = getOwnerInitials(ownerName);
  const showScenePane = focusMode || mobilePane === 'split' || mobilePane === 'scene';
  const showBlocksPane = !focusMode && (mobilePane === 'split' || mobilePane === 'blocks');

  return (
    <div
      className={`flex flex-col h-full min-h-[100dvh] overflow-x-hidden transition-colors duration-200 ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#F8FAFC] text-slate-900'
      }`}
    >
      {/* Clean Single-Row Responsive Mission Header */}
      <header
        className={`sticky top-0 relative z-[120] flex items-center justify-between gap-2 px-3 sm:px-5 py-2 border-b shadow-xs transition-colors ${
          isDark
            ? 'bg-slate-900/95 border-slate-800 text-slate-100'
            : 'bg-white/95 border-slate-200 text-slate-900'
        }`}
      >
        {/* Left: Back Button + Mission Title */}
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
              }`}
              title={backLabel}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{backLabel}</span>
            </button>
          )}
          <div className="min-w-0">
            <div
              className={`flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px] font-bold ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              <Compass className={`w-3 h-3 shrink-0 ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`} />
              <span className="truncate">
                World {level.worldNumber}
                {level.chapterNumber ? ` · Ch ${level.chapterNumber}` : ''} · Lv {level.levelNumber}
              </span>
              {DIFFICULTY_TIER_META[level.difficulty] && (
                <span className={isDark ? 'hidden xl:inline text-slate-400' : 'hidden xl:inline text-slate-500'}>
                  · {DIFFICULTY_TIER_META[level.difficulty].label}
                </span>
              )}
              {attemptBadge && (
                <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                  · {attemptBadge}
                </span>
              )}
            </div>
            <h1
              className={`text-xs sm:text-base font-extrabold truncate ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {level.title}
            </h1>
          </div>
        </div>

        {/* Right: Assessment Timer + Playback Transport + Settings + Account */}
        <div className="flex items-center gap-1.5 shrink-0">
          {formattedTimer && (
            <div
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold tabular-nums border ${
                remainingSeconds !== null && remainingSeconds <= 180
                  ? isDark
                    ? 'bg-red-950/70 border-red-800 text-red-300'
                    : 'bg-red-50 border-red-200 text-[#B91C1C]'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-200'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formattedTimer}</span>
            </div>
          )}

          {/* Playback Transport Buttons */}
          <div className="inline-flex items-center gap-1 sm:gap-1.5">
            {!isRunning && !isPaused ? (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-[11px] sm:text-xs font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="hidden xs:inline sm:inline">Run</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePauseResume}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                {isPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span className="hidden sm:inline">Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Pause</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleStep}
              disabled={isRunning}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
              }`}
              title="Run one block step at a time"
              aria-label="Step forward"
            >
              <StepForward className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Step</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
              }`}
              title="Reset hero to start position"
              aria-label="Reset mission"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Reset</span>
            </button>

            {(mode === 'assessment' || mode === 'assignment') && onSubmitOfficialWork && (
              <button
                type="button"
                onClick={() => void handleSubmitOfficial()}
                disabled={submittingWork || !isOnline}
                className="inline-flex items-center gap-1 px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-[11px] sm:text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {submittingWork ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Submit</span>
              </button>
            )}
          </div>

          {/* ONE Consolidated Settings Button & Anchored Popover */}
          <div ref={settingsRef} className="relative z-[140]">
            <button
              type="button"
              onClick={() => {
                setOwnerOpen(false);
                setSettingsOpen((o) => !o);
              }}
              aria-label="Game settings"
              aria-expanded={settingsOpen}
              title="Game Settings (Theme, Hero, Camera, Speed, Sound)"
              className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                settingsOpen
                  ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                  : isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            {settingsOpen && (
              <div
                className={`absolute right-0 mt-2 w-72 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-3 z-[140] space-y-3 ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100'
                    : 'bg-white border-sky-100 text-slate-800'
                }`}
              >
                {/* 1. Bright / Dark Theme */}
                <div className="space-y-1.5">
                  <div
                    className={`text-[11px] font-extrabold uppercase tracking-wider ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Theme Mode
                  </div>
                  <div
                    className={`grid grid-cols-2 gap-1 p-1 rounded-xl ${
                      isDark ? 'bg-slate-800' : 'bg-sky-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTheme('light');
                        gameAudio.play('click');
                      }}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                        !isDark
                          ? 'bg-white text-sky-700 shadow-xs'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5 text-amber-500" />
                      <span>Bright</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTheme('dark');
                        gameAudio.play('click');
                      }}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-slate-700 text-sky-300 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5 text-sky-400" />
                      <span>Dark</span>
                    </button>
                  </div>
                </div>

                {/* 2. Explorer Character */}
                <div className="space-y-1.5">
                  <div
                    className={`text-[11px] font-extrabold uppercase tracking-wider ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Explorer Character
                  </div>
                  <div className="space-y-1">
                    {HERO_OPTIONS.map((hero) => {
                      const active = heroStyle === hero.id;
                      return (
                        <button
                          key={hero.id}
                          type="button"
                          onClick={() => handleHeroSelect(hero.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? isDark
                                ? 'bg-sky-950/70 border-sky-600 text-sky-100'
                                : 'bg-sky-50 border-sky-200 text-sky-900'
                              : isDark
                                ? 'border-transparent hover:bg-slate-800 text-slate-300'
                                : 'border-transparent hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                                active
                                  ? 'bg-sky-600 text-white'
                                  : isDark
                                    ? 'bg-slate-800 text-sky-400'
                                    : 'bg-sky-50 text-sky-600'
                              }`}
                            >
                              <Bot className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold truncate">{hero.label}</div>
                              <div
                                className={`text-[10px] truncate ${
                                  isDark ? 'text-slate-400' : 'text-slate-500'
                                }`}
                              >
                                {hero.caption}
                              </div>
                            </div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Camera Angle */}
                <div className="space-y-1.5">
                  <div
                    className={`text-[11px] font-extrabold uppercase tracking-wider ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Camera View
                  </div>
                  <div
                    className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${
                      isDark ? 'bg-slate-800' : 'bg-sky-50'
                    }`}
                  >
                    {CAMERA_OPTIONS.map((cam) => {
                      const active = cameraMode === cam.id;
                      return (
                        <button
                          key={cam.id}
                          type="button"
                          onClick={() => {
                            setCameraMode(cam.id);
                            gameAudio.play('click');
                          }}
                          className={`py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                            active
                              ? isDark
                                ? 'bg-slate-700 text-sky-300 shadow-xs'
                                : 'bg-white text-sky-700 shadow-xs'
                              : isDark
                                ? 'text-slate-400 hover:text-white'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {cam.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4. Speed, Sound & Expand Controls */}
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                    className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                        : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                    }`}
                  >
                    <Gauge className="w-3.5 h-3.5 text-sky-500" />
                    <span>{speedMultiplier}x Speed</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                        : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                    }`}
                  >
                    {muted ? (
                      <VolumeX className="w-3.5 h-3.5 text-rose-500" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                    )}
                    <span>{muted ? 'Muted' : 'Sound'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFocusMode((f) => !f)}
                    className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                      focusMode
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : isDark
                          ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                          : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                    }`}
                  >
                    {focusMode ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5 text-sky-500" />
                    )}
                    <span>{focusMode ? 'Split' : 'Expand 3D'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* ONE Account Owner Profile Icon & Anchored Popover */}
          <div ref={ownerRef} className="relative z-[140]">
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                setOwnerOpen((o) => !o);
              }}
              aria-label="Account profile"
              aria-expanded={ownerOpen}
              title={`Account: ${ownerName}`}
              className={`w-9 h-9 rounded-full border text-xs font-black flex items-center justify-center transition-colors cursor-pointer ${
                ownerOpen
                  ? 'bg-sky-600 border-sky-600 text-white'
                  : isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                    : 'bg-sky-100 hover:bg-sky-200 border-sky-200 text-sky-800'
              }`}
            >
              {accountOwner?.name ? ownerInitials : <User className="w-4 h-4" />}
            </button>

            {ownerOpen && (
              <div
                className={`absolute right-0 mt-2 w-64 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-3.5 z-[140] space-y-3 ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100'
                    : 'bg-white border-sky-100 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-black shrink-0 ${
                      isDark ? 'bg-sky-900 text-sky-200' : 'bg-sky-600 text-white'
                    }`}
                  >
                    {ownerInitials}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold truncate">{ownerName}</div>
                    <div
                      className={`text-[11px] font-semibold truncate ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {accountOwner?.roleLabel ||
                        (mode === 'assessment'
                          ? 'Assessment Session'
                          : mode === 'preview'
                            ? 'Instructor Preview'
                            : 'Coding Lab Explorer')}
                    </div>
                  </div>
                </div>

                {(typeof accountOwner?.xp === 'number' ||
                  typeof accountOwner?.stars === 'number' ||
                  typeof accountOwner?.completedCount === 'number') && (
                  <div
                    className={`grid grid-cols-3 gap-1.5 rounded-xl p-2 text-center border ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700'
                        : 'bg-sky-50/80 border-sky-100'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-black tabular-nums">{accountOwner.xp ?? 0}</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        XP
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-black tabular-nums text-amber-500">
                        {accountOwner.stars ?? 0}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        Stars
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-black tabular-nums text-emerald-500">
                        {accountOwner.completedCount ?? 0}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        Cleared
                      </div>
                    </div>
                  </div>
                )}

                {(accountOwner?.onPortal || accountOwner?.onStudio) && (
                  <div className="space-y-1.5 pt-1">
                    {accountOwner.onStudio && (
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerOpen(false);
                          accountOwner.onStudio?.();
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                            : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5" />
                          <span>Coding Studio</span>
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                      </button>
                    )}
                    {accountOwner.onPortal && (
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerOpen(false);
                          accountOwner.onPortal?.();
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-sky-600 hover:bg-sky-500 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 text-white'
                        }`}
                      >
                        <span>
                          {accountOwner.portalLabel ||
                            (accountOwner.isGuest ? 'Sign In to Portal' : 'Open Portal')}
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Mobile View Switcher (< lg screens) for ergonomic phone play without cramping */}
      {!focusMode && (
        <div
          className={`lg:hidden px-2.5 pt-2 flex items-center justify-center ${
            isDark ? 'bg-[#070D19]' : 'bg-[#EEF7FF]'
          }`}
        >
          <div
            className={`grid grid-cols-3 gap-1 p-1 rounded-xl w-full border ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
            }`}
          >
            {(
              [
                { id: 'split', label: 'Split View' },
                { id: 'scene', label: '3D Stage' },
                { id: 'blocks', label: 'Code Blocks' },
              ] as const
            ).map((tab) => {
              const active = mobilePane === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePane(tab.id)}
                  className={`py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? isDark
                        ? 'bg-sky-600 text-white'
                        : 'bg-sky-600 text-white'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Online-Only Connectivity Guard Banner */}
      {!isOnline && (
        <div
          className={`px-4 py-2 border-b text-xs font-semibold flex items-center gap-2 ${
            isDark
              ? 'bg-rose-950/70 border-rose-900 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <WifiOff className="w-4 h-4 shrink-0 text-rose-500" />
          <span>
            Internet connection lost. Coding Lab needs an active connection to save your progress
            and submit work.
          </span>
        </div>
      )}

      {/* Main Split-Screen Workspace + 3D Stage */}
      <div
        className={`relative z-10 flex-1 grid gap-2.5 sm:gap-3 p-2.5 sm:p-3 min-h-0 ${
          focusMode ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
        }`}
      >
        {/* Left/Top Column: Mission Instructions + 3D World Viewport */}
        <div
          className={`${showScenePane ? 'flex' : 'hidden lg:flex'} flex-col gap-2.5 min-h-0 ${
            focusMode
              ? 'h-[calc(100dvh-96px)]'
              : mobilePane === 'scene'
                ? 'h-[calc(100dvh-132px)] lg:h-auto lg:col-span-6'
                : 'lg:col-span-6'
          }`}
        >
          {/* Mission Instructions Banner */}
          <div
            className={`rounded-2xl border shadow-xs px-3.5 py-2.5 space-y-1.5 transition-colors ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div
                  className={`text-[11px] font-extrabold ${
                    isDark ? 'text-sky-400' : 'text-sky-600'
                  }`}
                >
                  Mission Instructions
                </div>
                <p
                  className={`text-xs sm:text-sm font-semibold leading-relaxed mt-0.5 break-words ${
                    isDark ? 'text-slate-100' : 'text-slate-800'
                  }`}
                >
                  {level.objective}
                </p>
              </div>

              {allowHints && level.hints.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setRevealedHintCount((c) => Math.min(level.hints.length, c + 1))
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                      : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-700'
                  }`}
                >
                  <Lightbulb className={`w-3.5 h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  <span>
                    {revealedHintCount === 0
                      ? 'Hint'
                      : `Hint ${revealedHintCount}/${level.hints.length}`}
                  </span>
                </button>
              )}
            </div>

            <div
              className={`flex flex-wrap items-center gap-2 pt-0.5 text-[11px] ${
                isDark ? 'text-slate-400' : 'text-slate-600'
              }`}
            >
              <span>
                Block Goal:{' '}
                <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                  {level.maxBlocks} blocks
                </strong>
              </span>
              <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
              <span>
                Step Limit:{' '}
                <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                  {level.maxSteps} steps
                </strong>
              </span>
              {level.requiredBlocksExecuted && level.requiredBlocksExecuted.length > 0 && (
                <>
                  <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
                  <span className={`font-bold ${isDark ? 'text-sky-400' : 'text-sky-700'}`}>
                    Required:{' '}
                    {level.requiredBlocksExecuted.map((b) => b.replace(/_/g, ' ')).join(', ')}
                  </span>
                </>
              )}
            </div>
          </div>

          {revealedHintCount > 0 && (
            <div
              className={`rounded-2xl border px-3.5 py-2.5 space-y-1.5 text-xs ${
                isDark
                  ? 'bg-slate-900/95 border-sky-900 text-slate-200'
                  : 'bg-sky-50/90 border-sky-200 text-slate-800'
              }`}
            >
              {level.hints.slice(0, revealedHintCount).map((hint, idx) => (
                <div key={idx} className="flex items-start gap-2 leading-relaxed">
                  <Lightbulb
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      isDark ? 'text-sky-400' : 'text-sky-600'
                    }`}
                  />
                  <span className="font-medium">{hint}</span>
                </div>
              ))}
            </div>
          )}

          {/* 3D Interactive Game World */}
          <div className="flex-1 min-h-[260px] sm:min-h-[330px] lg:min-h-[380px]">
            <SceneErrorBoundary resetKey={`${level.id}-${heroStyle}`} isDark={isDark}>
              <MazeScene3D
                level={level}
                heroStyle={heroStyle}
                liveState={liveState}
                isDark={isDark}
                cameraMode={cameraMode}
                onCameraModeChange={setCameraMode}
                speedMultiplier={speedMultiplier}
                onToggleSpeed={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                muted={muted}
                onToggleMute={toggleMute}
                focusMode={focusMode}
                onToggleFocusMode={() => setFocusMode((f) => !f)}
                hideUtilityDock={true}
              />
            </SceneErrorBoundary>
          </div>

          {/* Constructive Execution Feedback Banner */}
          {(lastResult || serverError) && (
            <div
              className={`rounded-2xl border px-3.5 py-2.5 text-xs flex flex-col gap-1.5 shadow-xs ${
                serverError
                  ? isDark
                    ? 'bg-rose-950/60 border-rose-800 text-rose-200'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                  : lastResult?.passed
                    ? isDark
                      ? 'bg-emerald-950/60 border-emerald-800 text-emerald-200'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : isDark
                      ? 'bg-slate-900 border-slate-800 text-slate-200'
                      : 'bg-sky-50 border-sky-200 text-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <div className="flex items-center gap-2 min-w-0">
                  {lastResult?.passed && !serverError ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle
                      className={`w-4 h-4 shrink-0 ${
                        serverError ? 'text-rose-500' : 'text-sky-500'
                      }`}
                    />
                  )}
                  <span className="leading-snug">{serverError || lastResult?.feedbackMessage}</span>
                </div>
                {lastResult && (
                  <span
                    className={`text-[11px] tabular-nums shrink-0 ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {lastResult.stepsExecuted} steps · {lastResult.totalBlocks} blocks
                  </span>
                )}
              </div>

              {lastResult && lastResult.requirementChecks.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] font-semibold">
                  {lastResult.requirementChecks.map((chk) => (
                    <span
                      key={chk.id}
                      className={
                        chk.passed
                          ? isDark
                            ? 'text-emerald-400'
                            : 'text-emerald-700'
                          : isDark
                            ? 'text-slate-400'
                            : 'text-slate-600'
                      }
                    >
                      {chk.passed ? '✓' : '○'} {chk.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Blockly Visual Workspace */}
        {!focusMode && (
          <div
            className={`${showBlocksPane ? 'flex' : 'hidden lg:flex'} lg:col-span-6 flex-col ${
              mobilePane === 'blocks'
                ? 'h-[calc(100dvh-132px)] lg:h-auto'
                : 'min-h-[340px] sm:min-h-[380px] lg:min-h-0'
            }`}
          >
            <BlocklyWorkspacePanel
              levelId={level.id}
              allowedBlocks={level.allowedBlocks}
              maxBlocks={level.maxBlocks}
              usedBlocks={compiledAst.totalBlocks}
              starterWorkspace={level.starterWorkspace}
              highlightedBlockId={highlightedBlockId}
              isDark={isDark}
              onChange={handleWorkspaceChange}
            />
          </div>
        )}
      </div>

      {/* Kid-Friendly Victory Celebration Modal with Real Champions Cup Image & Animated Star-Drop Slots */}
      {showVictoryModal && lastResult?.passed && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/60 p-4">
          <style>{`
            @keyframes jbStarSlotDrop {
              0% {
                opacity: 0;
                transform: translateY(-62px) scale(1.65) rotate(-22deg);
              }
              62% {
                opacity: 1;
                transform: translateY(6px) scale(0.9) rotate(6deg);
              }
              82% {
                opacity: 1;
                transform: translateY(-3px) scale(1.08) rotate(-2deg);
              }
              100% {
                opacity: 1;
                transform: translateY(0) scale(1) rotate(0deg);
              }
            }
            @keyframes jbStarRingBurst {
              0% {
                opacity: 0;
                transform: scale(0.5);
              }
              50% {
                opacity: 0.75;
                transform: scale(1.25);
              }
              100% {
                opacity: 0;
                transform: scale(1.65);
              }
            }
            @keyframes jbCupFloat {
              0%, 100% { transform: translateY(0px); }
              50% { transform: translateY(-4px); }
            }
          `}</style>
          <div
            className={`w-full max-w-md rounded-3xl border-2 shadow-2xl overflow-hidden text-center ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-sky-100 text-slate-900'
            }`}
          >
            <div
              className={`px-6 pt-6 pb-4 space-y-3.5 ${
                isDark
                  ? 'bg-gradient-to-b from-slate-800 via-slate-900 to-slate-900'
                  : 'bg-gradient-to-b from-sky-50 via-emerald-50/50 to-white'
              }`}
            >
              <div
                className={`mx-auto w-24 h-24 sm:w-28 sm:h-28 rounded-3xl border-2 shadow-md overflow-hidden flex items-center justify-center ${
                  isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-sky-100'
                }`}
                style={{ animation: 'jbCupFloat 3s ease-in-out infinite' }}
              >
                <img
                  src={championsCupImg}
                  alt="Champions Cup Trophy"
                  className="w-full h-full object-cover"
                />
              </div>

              <div>
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full border text-xs font-extrabold ${
                    isDark
                      ? 'bg-emerald-950/70 border-emerald-800 text-emerald-300'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Mission Cleared!</span>
                </div>
                <h2
                  className={`text-xl sm:text-2xl font-extrabold mt-1.5 ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {level.title}
                </h2>
                <p
                  className={`text-xs sm:text-sm mt-1 leading-relaxed ${
                    isDark ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  {lastResult.feedbackMessage}
                </p>
              </div>

              <div className="pt-2 pb-1">
                <div className="flex items-center justify-center gap-3.5">
                  {[1, 2, 3].map((n) => {
                    const earned = n <= lastResult.stars;
                    const delaySec = 0.14 + (n - 1) * 0.28;
                    return (
                      <div
                        key={n}
                        className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center border-2 transition-colors ${
                          earned
                            ? isDark
                              ? 'bg-slate-800 border-sky-700 shadow-inner'
                              : 'bg-sky-50/90 border-sky-200 shadow-inner'
                            : isDark
                              ? 'bg-slate-800/50 border-dashed border-slate-700 shadow-inner'
                              : 'bg-slate-50/90 border-dashed border-slate-200 shadow-inner'
                        }`}
                        title={
                          earned
                            ? `Star ${n} Earned!`
                            : `Use fewer blocks (${level.maxBlocks} max) to unlock Star ${n}`
                        }
                      >
                        <Star
                          className={`w-8 h-8 sm:w-9 sm:h-9 ${
                            isDark
                              ? 'text-slate-700 fill-slate-800'
                              : 'text-slate-200/90 fill-slate-100'
                          }`}
                        />

                        {earned && (
                          <>
                            <span
                              className="absolute inset-0 rounded-2xl border-2 border-emerald-400 pointer-events-none"
                              style={{
                                opacity: 0,
                                animation: `jbStarRingBurst 0.55s ease-out ${delaySec + 0.32}s forwards`,
                              }}
                            />
                            <div
                              className="absolute inset-0 flex items-center justify-center"
                              style={{
                                opacity: 0,
                                animation: `jbStarSlotDrop 0.56s cubic-bezier(0.22, 1.28, 0.36, 1) ${delaySec}s forwards`,
                              }}
                            >
                              <Star className="w-9 h-9 sm:w-10 sm:h-10 text-amber-400 fill-amber-400 drop-shadow-md" />
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div
                  className={`mt-2 text-[11px] font-bold ${
                    isDark ? 'text-sky-300' : 'text-sky-700'
                  }`}
                >
                  {lastResult.stars === 3
                    ? '3 / 3 Stars · Optimal Block Efficiency!'
                    : lastResult.stars === 2
                      ? `2 / 3 Stars · Solve in ${level.maxBlocks} blocks or fewer for 3 Stars!`
                      : `1 / 3 Stars · Try a shorter block solution for all 3 Stars!`}
                </div>
              </div>
            </div>

            <div className="px-6 pb-6 space-y-4">
              <div
                className={`grid grid-cols-3 gap-2 rounded-2xl border p-3.5 text-xs ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700'
                    : 'bg-sky-50/80 border-sky-100'
                }`}
              >
                <div>
                  <div className={isDark ? 'text-slate-400 font-semibold' : 'text-slate-500 font-semibold'}>
                    Blocks
                  </div>
                  <div
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      isDark ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {lastResult.totalBlocks}/{level.maxBlocks}
                  </div>
                </div>
                <div>
                  <div className={isDark ? 'text-slate-400 font-semibold' : 'text-slate-500 font-semibold'}>
                    Steps
                  </div>
                  <div
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      isDark ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {lastResult.stepsExecuted}
                  </div>
                </div>
                <div>
                  <div className={isDark ? 'text-slate-400 font-semibold' : 'text-slate-500 font-semibold'}>
                    XP Reward
                  </div>
                  <div className="text-base font-extrabold text-emerald-500 tabular-nums mt-0.5">
                    {verifyingServer ? '...' : `+${xpEarnedBanner ?? level.xpReward}`}
                  </div>
                </div>
              </div>

              {serverError && (
                <div
                  className={`text-xs font-medium rounded-2xl px-3.5 py-2.5 border ${
                    isDark
                      ? 'text-sky-200 bg-slate-800 border-slate-700'
                      : 'text-sky-800 bg-sky-50 border-sky-200'
                  }`}
                >
                  {serverError}
                </div>
              )}

              <div className="flex items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className={`px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                      : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                  }`}
                >
                  Replay
                </button>
                {onNextLevel ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowVictoryModal(false);
                      onNextLevel();
                    }}
                    className="flex-1 px-5 py-2.5 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
                  >
                    {nextLevelLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowVictoryModal(false)}
                    className="flex-1 px-5 py-2.5 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
                  >
                    Continue
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

