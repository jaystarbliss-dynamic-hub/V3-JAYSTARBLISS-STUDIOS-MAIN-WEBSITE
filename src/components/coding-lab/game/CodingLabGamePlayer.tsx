import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Lightbulb,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Send,
  Star,
  StepForward,
  Trophy,
  WifiOff,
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
  HeroStyleId,
} from '../../../../api/_lib/coding-lab-game/types';
import { MazeScene3D, type SceneLiveState } from './MazeScene3D';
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
  /** Called after a passing run in playground mode to persist server-verified XP & mastery. */
  onVerifyPlaygroundRun?: (payload: {
    workspaceJson: Record<string, unknown>;
    compiledAst: CompiledProgramAst;
    execution: ExecutionResult;
    heroStyle: HeroStyleId;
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
  };
}

class SceneErrorBoundary extends Component<
  { children: React.ReactNode; resetKey: string },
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
        <div className="w-full h-full min-h-[240px] rounded-2xl bg-sky-50 border border-sky-200 flex flex-col items-center justify-center p-6 text-center gap-3 text-slate-800">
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
  onVerifyPlaygroundRun,
  onSubmitOfficialWork,
}) => {
  const [heroStyle, setHeroStyle] = useState<HeroStyleId>(
    initialHero || level.defaultHero || 'explorer_bot'
  );
  const [heroDropdownOpen, setHeroDropdownOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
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

  const heroDropdownRef = useRef<HTMLDivElement>(null);

  // Playback cursor refs + stable callback ref so parent re-renders never disrupt playback
  const playbackTimerRef = useRef<number | null>(null);
  const playbackResultRef = useRef<ExecutionResult | null>(null);
  const playbackIndexRef = useRef<number>(0);
  const autoSubmitTriggeredRef = useRef(false);
  const onVerifyPlaygroundRunRef = useRef(onVerifyPlaygroundRun);
  onVerifyPlaygroundRunRef.current = onVerifyPlaygroundRun;

  const clearPlaybackTimer = useCallback(() => {
    if (playbackTimerRef.current !== null) {
      window.clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
  }, []);

  // Close hero dropdown when clicking outside
  useEffect(() => {
    if (!heroDropdownOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (heroDropdownRef.current && !heroDropdownRef.current.contains(e.target as Node)) {
        setHeroDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [heroDropdownOpen]);

  // Reset state cleanly whenever level changes
  useEffect(() => {
    clearPlaybackTimer();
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
    setHeroDropdownOpen(false);
    playbackResultRef.current = null;
    playbackIndexRef.current = 0;
  }, [level.id, level.version, clearPlaybackTimer]);

  // Online connectivity listener (online-only architecture)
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
    setHeroDropdownOpen(false);
    gameAudio.play('click');
    onHeroChange?.(nextHero);
  };

  const applyTraceStep = useCallback((result: ExecutionResult, idx: number) => {
    const step = result.trace[idx];
    if (!step) return;
    setHighlightedBlockId(step.blockId);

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
      setLastResult(result);

      if (result.passed) {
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
      applyTraceStep(result, idx);
      playbackIndexRef.current = idx + 1;
      const delayMs = speedMultiplier === 2 ? 210 : 410;
      playbackTimerRef.current = window.setTimeout(() => {
        scheduleNextFrame(result, astSnapshot, wsSnapshot);
      }, delayMs);
    },
    [applyTraceStep, finishPlayback, speedMultiplier]
  );

  const handleRun = () => {
    clearPlaybackTimer();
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
    }, 120);
  };

  const handleStep = () => {
    clearPlaybackTimer();
    setShowVictoryModal(false);
    setServerError(null);

    if (!playbackResultRef.current || playbackIndexRef.current === 0) {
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

  const activeHeroOption =
    HERO_OPTIONS.find((h) => h.id === heroStyle) || HERO_OPTIONS[0];

  return (
    <div className="flex flex-col h-full min-h-[100dvh] bg-[#EEF7FF] text-slate-800">
      {/* Compact, Mobile-Responsive Top Mission Header (z-[120] so dropdown sits above Blockly flyout scrollbar) */}
      <header className="sticky top-0 relative z-[120] flex items-center justify-between gap-2 px-2.5 sm:px-5 py-2 bg-white/95 border-b border-sky-100 shadow-xs">
        {/* Left: Back Button + Mission Title */}
        <div className="flex items-center gap-2 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3.5 sm:py-1.5 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">{backLabel}</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px] font-bold text-sky-600">
              <Compass className="w-3 h-3 shrink-0" />
              <span className="truncate">
                World {level.worldNumber}
                {level.chapterNumber ? ` · Ch ${level.chapterNumber}` : ''} · Level{' '}
                {level.levelNumber}
              </span>
              {DIFFICULTY_TIER_META[level.difficulty] && (
                <span
                  className="hidden sm:inline-flex items-center px-1.5 py-0.25 rounded-md text-[10px] font-extrabold"
                  style={{
                    backgroundColor: DIFFICULTY_TIER_META[level.difficulty].badgeBg,
                    color: DIFFICULTY_TIER_META[level.difficulty].badgeText,
                  }}
                >
                  {DIFFICULTY_TIER_META[level.difficulty].label}
                  {typeof level.complexityScore === 'number' ? ` · ${level.complexityScore}` : ''}
                </span>
              )}
              {attemptBadge && (
                <span className="text-slate-400">· {attemptBadge}</span>
              )}
            </div>
            <h1 className="text-xs sm:text-base font-extrabold text-slate-900 truncate">
              {level.title}
            </h1>
          </div>
        </div>

        {/* Right: Single-Icon Character Dropdown + Timer + Compact Unified Action Buttons */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Single Icon Character Dropdown / Popup (z-[130] above Blockly divider & scrollbars) */}
          <div ref={heroDropdownRef} className="relative z-[130]">
            <button
              type="button"
              onClick={() => setHeroDropdownOpen((o) => !o)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200/80 text-sky-700 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer"
              title={`Active Hero: ${activeHeroOption.label}. Tap to switch explorer character.`}
            >
              <Bot className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-600 shrink-0" />
              <span className="hidden md:inline whitespace-nowrap">{activeHeroOption.label}</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${
                  heroDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {heroDropdownOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-2xl bg-white border-2 border-sky-100 shadow-2xl p-2 z-[130] space-y-1">
                <div className="px-2.5 py-1 text-[11px] font-extrabold text-slate-500">
                  Choose Explorer Character
                </div>
                {HERO_OPTIONS.map((hero) => {
                  const active = heroStyle === hero.id;
                  return (
                    <button
                      key={hero.id}
                      type="button"
                      onClick={() => handleHeroSelect(hero.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-50 border border-sky-200 text-sky-900'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 border ${
                            active
                              ? 'bg-sky-600 border-sky-600 text-white'
                              : 'bg-sky-50 border-sky-200 text-sky-600'
                          }`}
                        >
                          <Bot className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold truncate">{hero.label}</div>
                          <div className="text-[10px] text-slate-500 truncate">{hero.caption}</div>
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {formattedTimer && (
            <div
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] sm:text-xs font-bold tabular-nums border ${
                remainingSeconds !== null && remainingSeconds <= 180
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-sky-50 border-sky-200 text-sky-700'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formattedTimer}</span>
            </div>
          )}

          {/* Unified Action Transport Buttons (50% scaled down on phones, consistent palette) */}
          <div className="inline-flex items-center gap-1 sm:gap-1.5">
            {!isRunning && !isPaused ? (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] sm:text-xs font-extrabold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                <span>Run</span>
                <span className="hidden sm:inline">Code</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePauseResume}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-[11px] sm:text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap"
              >
                {isPaused ? (
                  <>
                    <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    <span>Pause</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleStep}
              disabled={isRunning}
              className="inline-flex items-center gap-1 px-2 py-1.5 sm:px-3 sm:py-2 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200/80 text-sky-700 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="Run one block step at a time"
            >
              <StepForward className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
              <span>Step</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 px-2 py-1.5 sm:px-3 sm:py-2 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200/80 text-sky-700 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              title="Reset hero to start position"
            >
              <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
              <span className="hidden sm:inline">Reset</span>
            </button>

            {(mode === 'assessment' || mode === 'assignment') && onSubmitOfficialWork && (
              <button
                type="button"
                onClick={() => void handleSubmitOfficial()}
                disabled={submittingWork || !isOnline}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-[11px] sm:text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {submittingWork ? (
                  <Loader2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                )}
                <span>Submit</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Online-Only Connectivity Guard Banner */}
      {!isOnline && (
        <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0 text-rose-600" />
          <span>
            Internet connection lost. Coding Lab needs an active connection to save your progress
            and submit work.
          </span>
        </div>
      )}

      {/* Main Split-Screen Workspace + 3D Stage (relative z-10 so header dropdown is always above Blockly) */}
      <div
        className={`relative z-10 flex-1 grid gap-2.5 sm:gap-3 p-2.5 sm:p-3 min-h-0 ${
          focusMode ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
        }`}
      >
        {/* Left/Top Column: Uncompressed Mission Instructions + 3D World Viewport */}
        <div
          className={`flex flex-col gap-2.5 min-h-0 ${
            focusMode ? 'h-[calc(100dvh-96px)]' : 'lg:col-span-6'
          }`}
        >
          {/* Uncompressed, Clearly Readable Mission Instructions Banner (Zero Yellow Text!) */}
          <div className="rounded-2xl bg-white border border-sky-100 shadow-xs px-3.5 py-3 space-y-2">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-extrabold text-sky-600">
                  Mission Instructions
                </div>
                <p className="text-xs sm:text-sm text-slate-800 font-semibold leading-relaxed mt-0.5 break-words">
                  {level.objective}
                </p>
              </div>

              {allowHints && level.hints.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setRevealedHintCount((c) => Math.min(level.hints.length, c + 1))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  <Lightbulb className="w-3.5 h-3.5 text-sky-600" />
                  <span>
                    {revealedHintCount === 0
                      ? 'Hint'
                      : `Hint ${revealedHintCount}/${level.hints.length}`}
                  </span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-600">
              <span>
                Block Goal: <strong className="text-slate-900">{level.maxBlocks} blocks</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Step Limit: <strong className="text-slate-900">{level.maxSteps} steps</strong>
              </span>
              {level.requiredBlocksExecuted && level.requiredBlocksExecuted.length > 0 && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-bold text-sky-700">
                    Required block:{' '}
                    {level.requiredBlocksExecuted.map((b) => b.replace(/_/g, ' ')).join(', ')}
                  </span>
                </>
              )}
            </div>
          </div>

          {revealedHintCount > 0 && (
            <div className="rounded-2xl bg-sky-50/90 border border-sky-200 px-3.5 py-2.5 space-y-1.5 text-xs text-slate-800">
              {level.hints.slice(0, revealedHintCount).map((hint, idx) => (
                <div key={idx} className="flex items-start gap-2 leading-relaxed">
                  <Lightbulb className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                  <span className="font-medium">{hint}</span>
                </div>
              ))}
            </div>
          )}

          {/* 3D Sunlit Game World */}
          <div className="flex-1 min-h-[250px] sm:min-h-[320px] lg:min-h-[380px]">
            <SceneErrorBoundary resetKey={`${level.id}-${heroStyle}`}>
              <MazeScene3D
                level={level}
                heroStyle={heroStyle}
                liveState={liveState}
                speedMultiplier={speedMultiplier}
                onToggleSpeed={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                muted={muted}
                onToggleMute={toggleMute}
                focusMode={focusMode}
                onToggleFocusMode={() => setFocusMode((f) => !f)}
              />
            </SceneErrorBoundary>
          </div>

          {/* Constructive Execution Feedback Banner (Clean Sky/Emerald/Rose Palette, No Yellow Text) */}
          {(lastResult || serverError) && (
            <div
              className={`rounded-2xl border px-3.5 py-2.5 text-xs flex flex-col gap-1.5 shadow-xs ${
                serverError
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : lastResult?.passed
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-sky-50 border-sky-200 text-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <div className="flex items-center gap-2 min-w-0">
                  {lastResult?.passed && !serverError ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-sky-600 shrink-0" />
                  )}
                  <span className="leading-snug">{serverError || lastResult?.feedbackMessage}</span>
                </div>
                {lastResult && (
                  <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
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
                        chk.passed ? 'text-emerald-700' : 'text-slate-600'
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
          <div className="lg:col-span-6 flex flex-col min-h-[340px] sm:min-h-[380px] lg:min-h-0">
            <BlocklyWorkspacePanel
              levelId={level.id}
              allowedBlocks={level.allowedBlocks}
              maxBlocks={level.maxBlocks}
              usedBlocks={compiledAst.totalBlocks}
              starterWorkspace={level.starterWorkspace}
              highlightedBlockId={highlightedBlockId}
              onChange={handleWorkspaceChange}
            />
          </div>
        )}
      </div>

      {/* Cheerful Kid-Friendly Victory Celebration Modal with Real Champions Cup Image & Animated Star-Drop Slots */}
      {showVictoryModal && lastResult?.passed && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/45 p-4">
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
          <div className="w-full max-w-md rounded-3xl bg-white border-2 border-sky-100 shadow-2xl overflow-hidden text-center">
            {/* Soft Pastel Celebratory Header Band */}
            <div className="bg-gradient-to-b from-sky-50 via-emerald-50/50 to-white px-6 pt-6 pb-4 space-y-3.5">
              {/* Real Champions Cup Image */}
              <div
                className="mx-auto w-24 h-24 sm:w-28 sm:h-28 rounded-3xl bg-white border-2 border-sky-100 shadow-md overflow-hidden flex items-center justify-center"
                style={{ animation: 'jbCupFloat 3s ease-in-out infinite' }}
              >
                <img
                  src={championsCupImg}
                  alt="Champions Cup Trophy"
                  className="w-full h-full object-cover"
                />
              </div>

              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-extrabold text-emerald-700">
                  Mission Cleared!
                </div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5">
                  {level.title}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                  {lastResult.feedbackMessage}
                </p>
              </div>

              {/* Animated Star Slots: Stars drop cleanly into each earned slot based on actual performance */}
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
                            ? 'bg-sky-50/90 border-sky-200 shadow-inner'
                            : 'bg-slate-50/90 border-dashed border-slate-200 shadow-inner'
                        }`}
                        title={
                          earned
                            ? `Star ${n} Earned!`
                            : `Use fewer blocks (${level.maxBlocks} max) to unlock Star ${n}`
                        }
                      >
                        {/* Recessed Star Socket Outline always visible in the slot */}
                        <Star className="w-8 h-8 sm:w-9 sm:h-9 text-slate-200/90 fill-slate-100" />

                        {/* Animated Dropping Star when earned */}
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
                <div className="mt-2 text-[11px] font-bold text-sky-700">
                  {lastResult.stars === 3
                    ? '3 / 3 Stars · Optimal Block Efficiency!'
                    : lastResult.stars === 2
                      ? `2 / 3 Stars · Solve in ${level.maxBlocks} blocks or fewer for 3 Stars!`
                      : `1 / 3 Stars · Try a shorter block solution for all 3 Stars!`}
                </div>
              </div>
            </div>

            <div className="px-6 pb-6 space-y-4">
              {/* Soft Pastel Metric Summary */}
              <div className="grid grid-cols-3 gap-2 rounded-2xl bg-sky-50/80 border border-sky-100 p-3.5 text-xs">
                <div>
                  <div className="text-slate-500 font-semibold">Blocks</div>
                  <div className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {lastResult.totalBlocks}/{level.maxBlocks}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 font-semibold">Steps</div>
                  <div className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {lastResult.stepsExecuted}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 font-semibold">XP Reward</div>
                  <div className="text-base font-extrabold text-emerald-600 tabular-nums mt-0.5">
                    {verifyingServer ? '...' : `+${xpEarnedBanner ?? level.xpReward}`}
                  </div>
                </div>
              </div>

              {serverError && (
                <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-2xl px-3.5 py-2.5">
                  {serverError}
                </div>
              )}

              <div className="flex items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-4 py-2.5 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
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
