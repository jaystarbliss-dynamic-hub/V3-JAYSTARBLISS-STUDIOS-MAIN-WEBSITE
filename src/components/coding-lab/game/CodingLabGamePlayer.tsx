import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  Clock,
  Contrast,
  ExternalLink,
  Gamepad2,
  Gauge,
  HelpCircle,
  History,
  Home,
  Layers,
  Lightbulb,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  MoreVertical,
  PanelLeft,
  Pause,
  Play,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  StepForward,
  Sun,
  User,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  compileBlocklyWorkspaceToAst,
  compileSingleStackWorkspaceToAst,
  executeCodingLabProgram,
} from '../../../../api/_lib/coding-lab-game/interpreter';
import {
  generatePythonLikeCodeFromAst,
  parsePythonLikeCodeToAst,
} from '../../../../api/_lib/coding-lab-game/codeTranspiler';
import type {
  ArcadeEngineConfig,
  ArcadeInputEvent,
  CodingLabLevelDefinition,
  CompiledProgramAst,
  ExecutionResult,
  ExecutionStep,
  HeroStyleId,
  StudentPortfolioProject,
} from '../../../../api/_lib/coding-lab-game/types';
import {
  getArcadeBonusStageForMilestone,
  type ArcadeBonusStageDefinition,
} from '../../../../api/_lib/coding-lab-game/arcade';
import { saveStudentPortfolioProject } from '../../../services/codingLab/CodingLabPortfolioService';
import { useTheme } from '../../../contexts/ThemeContext';
import { MazeScene3D, type CameraViewMode, type SceneLiveState } from './MazeScene3D';
import { BlocklyWorkspacePanel, type BlockStackClickPayload } from './BlocklyWorkspacePanel';
import { GuidedTextCodePanel } from './GuidedTextCodePanel';
import { MissionCompletionModal } from './MissionCompletionModal';
import { CharacterSelectionModal } from './CharacterCarousel3D';
import {
  CompanionAvatarBadge,
  getCompanionById,
  resolveEffectiveHeroForLevel,
  resolveLevelCompanionRestriction,
} from './companions';
import { gameAudio } from './proceduralAudio';
import {
  clearCodingLabActiveSessionDraft,
  writeCodingLabActiveSessionDraft,
} from '../../../services/skybirdLauncherService';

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
  onPlayBonusStage?: (stage: ArcadeBonusStageDefinition) => void;
  allowHints?: boolean;
  /** Assessment timer deadline ISO string (optional). */
  deadlineAt?: string | null;
  attemptBadge?: string;
  accountOwner?: CodingLabAccountOwnerInfo;
  /** True when a verified platform admin is testing in isolated preview mode (zero XP/progress writes). */
  isAdminPreview?: boolean;
  /** True when learner is replaying an upgraded 3.0 level they already cleared earlier. */
  isUpdatedLevelReplay?: boolean;
  /** Authenticated student UID & display name for Student Project Portfolio saving. */
  studentUid?: string;
  studentName?: string;
  /** Optional saved portfolio project opened for playtest or editing. */
  initialPortfolioProject?: StudentPortfolioProject | null;
  /** Optional saved unfinished session workspace restored via ?resume=1. */
  initialDraftWorkspaceJson?: Record<string, unknown> | null;
  /** Optional saved unfinished session text code restored via ?resume=1. */
  initialDraftTextCode?: string | null;
  /** True when the student has already completed this level (never records as an unfinished resumable draft). */
  isCompletedLevel?: boolean;
  /** Callback invoked when a new version is saved to the student's portfolio. */
  onPortfolioSaved?: (
    project: StudentPortfolioProject,
    allProjects: StudentPortfolioProject[]
  ) => void;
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
    sourceCode?: string;
    arcadeInputs?: ArcadeInputEvent[];
    customArcadeConfig?: Partial<ArcadeEngineConfig>;
  }) => Promise<{ xpAwarded: number } | void>;
  /** Called when learner clicks Submit in assignment or assessment mode. */
  onSubmitOfficialWork?: (payload: {
    workspaceJson: Record<string, unknown>;
    compiledAst: CompiledProgramAst;
    execution: ExecutionResult;
    heroStyle: HeroStyleId;
    reason: 'manual_submit' | 'timer_expired';
    sourceCode?: string;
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

function buildInitialSceneState(
  level: CodingLabLevelDefinition,
  customArcadeConfig?: Partial<ArcadeEngineConfig>
): SceneLiveState {
  const arcadeSource =
    level.engineType === 'creator'
      ? { ...(level.creatorConfig?.starterArcadeConfig || {}), ...(customArcadeConfig || {}) }
      : level.arcadeConfig;

  return {
    x: arcadeSource?.playerStart?.x ?? level.start.x,
    y: arcadeSource?.playerStart?.y ?? level.start.y,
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
    isBackward: false,
    altitude: level.flightConfig?.startAltitude ?? 1,
    fuel: level.flightConfig?.startingFuel,
    carryingItem: null,
    placedTiles: level.patternConfig?.starterCells
      ? level.patternConfig.starterCells.map((c) => ({
          x: c.x,
          y: c.y,
          color: c.color,
          shape: c.shape,
        }))
      : [],
    placedParts: level.constructionConfig?.starterParts
      ? level.constructionConfig.starterParts.map((p) => ({ x: p.x, y: p.y, part: p.part }))
      : [],
    loadTestPassed: undefined,
    beltItemColor: level.automationConfig?.spawnQueue?.[0]?.color,
    diverterOpen: false,
    arcadeScore: 0,
    arcadeLives: arcadeSource?.initialLives ?? 3,
  };
}

class SceneErrorBoundary extends Component<
  { children: React.ReactNode; isDark?: boolean },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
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
  nextLevelLabel = 'Next Mission',
  onNextLevel,
  onPlayBonusStage,
  allowHints = true,
  deadlineAt = null,
  attemptBadge,
  accountOwner,
  isAdminPreview = false,
  isUpdatedLevelReplay = false,
  studentUid,
  studentName,
  initialPortfolioProject = null,
  initialDraftWorkspaceJson = null,
  initialDraftTextCode = null,
  isCompletedLevel = false,
  onPortfolioSaved,
  onVerifyPlaygroundRun,
  onSubmitOfficialWork,
}) => {
  const { isDark, setTheme } = useTheme();
  const activeEngine = level.engineType || 'navigation';
  const isInteractiveArcadeOrCreator = activeEngine === 'arcade' || activeEngine === 'creator';
  const canSaveToPortfolio =
    activeEngine === 'creator' ||
    activeEngine === 'arcade' ||
    Boolean(level.creatorConfig?.allowPortfolioSave) ||
    Boolean(level.milestoneKind);

  const isTextCodingLevel =
    level.programmingMode === 'guided_text' ||
    level.programmingMode === 'text_transfer' ||
    level.programmingMode === 'text_challenge';

  const shouldRevealCodeOnComplete =
    !isTextCodingLevel &&
    (level.programmingMode === 'visual_with_code_reveal' ||
      (level.curriculumSequenceNumber ?? 0) >= 100);

  const companionRestriction = useMemo(() => resolveLevelCompanionRestriction(level), [level]);
  const [heroStyle, setHeroStyle] = useState<HeroStyleId>(
    initialHero || level.defaultHero || 'explorer_bot'
  );
  const effectiveHero = useMemo(
    () => resolveEffectiveHeroForLevel(level, heroStyle),
    [level, heroStyle]
  );
  const activeCompanionMeta = useMemo(() => getCompanionById(effectiveHero), [effectiveHero]);

  const [ownerOpen, setOwnerOpen] = useState(false);
  const [characterModalOpen, setCharacterModalOpen] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [highContrastBlocks, setHighContrastBlocks] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [stageCollapsed, setStageCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<'split' | 'scene' | 'blocks'>('split');
  const [workspaceLayoutNonce, setWorkspaceLayoutNonce] = useState(0);
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('isometric');
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [muted, setMuted] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  const latestPortfolioVersion =
    initialPortfolioProject?.versions?.[initialPortfolioProject.versions.length - 1] || null;

  const [workspaceJson, setWorkspaceJson] = useState<Record<string, unknown>>(
    () =>
      (latestPortfolioVersion?.workspaceJson as Record<string, unknown>) ||
      (level.starterWorkspace as Record<string, unknown>) ||
      {}
  );
  const [textCode, setTextCode] = useState<string>(
    () =>
      latestPortfolioVersion?.sourceCode ||
      level.textChallengeConfig?.starterCode ||
      '# Write your commands below\n'
  );
  const [textParseError, setTextParseError] = useState<string | null>(null);
  const [compiledAst, setCompiledAst] = useState<CompiledProgramAst>(() => {
    if (isTextCodingLevel) {
      const parsed = parsePythonLikeCodeToAst(
        latestPortfolioVersion?.sourceCode || level.textChallengeConfig?.starterCode || '',
        level.allowedBlocks
      );
      return parsed.ast;
    }
    return compileBlocklyWorkspaceToAst(
      (latestPortfolioVersion?.workspaceJson as Record<string, unknown>) ||
        level.starterWorkspace ||
        null,
      level.allowedBlocks
    );
  });

  // Multi-engine interactive state (Arcade / Creator Studio / Portfolio)
  const [customArcadeConfig, setCustomArcadeConfig] = useState<Partial<ArcadeEngineConfig>>(
    () =>
      latestPortfolioVersion?.customArcadeConfig ||
      level.creatorConfig?.starterArcadeConfig ||
      {}
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    () =>
      initialPortfolioProject?.templateId ||
      level.creatorConfig?.templates?.[0]?.id ||
      'coin_dash'
  );
  const [liveArcadeInputs, setLiveArcadeInputs] = useState<ArcadeInputEvent[]>(
    () =>
      level.arcadeConfig?.scriptedInputs ||
      level.creatorConfig?.starterArcadeConfig?.scriptedInputs ||
      []
  );
  const [playtestKeyboardActive, setPlaytestKeyboardActive] = useState(false);

  // Portfolio Save Drawer state
  const [portfolioSaveOpen, setPortfolioSaveOpen] = useState(false);
  const [activePortfolioProjectId, setActivePortfolioProjectId] = useState<string | undefined>(
    () => initialPortfolioProject?.id
  );
  const [portfolioTitle, setPortfolioTitle] = useState<string>(
    () => initialPortfolioProject?.title || `${level.title} Build`
  );
  const [portfolioNote, setPortfolioNote] = useState<string>('');
  const [savingPortfolio, setSavingPortfolio] = useState(false);
  const [portfolioSaveMessage, setPortfolioSaveMessage] = useState<string | null>(null);

  const [liveState, setLiveState] = useState<SceneLiveState>(() =>
    buildInitialSceneState(
      level,
      latestPortfolioVersion?.customArcadeConfig || level.creatorConfig?.starterArcadeConfig
    )
  );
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
  const [hintModalOpen, setHintModalOpen] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  const ownerRef = useRef<HTMLDivElement>(null);
  const mobileActionsRef = useRef<HTMLDivElement>(null);
  const hintTriggerRef = useRef<HTMLButtonElement>(null);
  const hintCloseBtnRef = useRef<HTMLButtonElement>(null);
  const briefingCloseBtnRef = useRef<HTMLButtonElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);

  // Keep local hero preference synchronized with shared parent student preference
  useEffect(() => {
    if (initialHero) {
      setHeroStyle(initialHero);
    }
  }, [initialHero]);

  // Playback cursor refs + stable callback ref so parent re-renders never disrupt playback
  const playbackTimerRef = useRef<number | null>(null);
  const playbackResultRef = useRef<ExecutionResult | null>(null);
  const playbackIndexRef = useRef<number>(0);
  const playbackDetachedRef = useRef<boolean>(false);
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

  const triggerLayoutRefresh = useCallback(() => {
    setWorkspaceLayoutNonce((n) => n + 1);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
      window.setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 120);
    }
  }, []);

  const handleMobilePaneChange = useCallback(
    (nextPane: 'split' | 'scene' | 'blocks') => {
      setMobilePane(nextPane);
      triggerLayoutRefresh();
    },
    [triggerLayoutRefresh]
  );

  const closeHintModal = useCallback(() => {
    setHintModalOpen(false);
    window.setTimeout(() => {
      hintTriggerRef.current?.focus();
    }, 30);
  }, []);

  // True Fullscreen 3D View with native API + seamless viewport fallback (NEVER resets level or Blockly!)
  const handleToggleFullscreen = useCallback(() => {
    gameAudio.play('click');
    const el = stageContainerRef.current;
    const isNativeFs = Boolean(typeof document !== 'undefined' && document.fullscreenElement);

    if (isFullscreen || isNativeFs) {
      if (isNativeFs && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {
          // Graceful fallback if exitFullscreen rejects
        });
      }
      setIsFullscreen(false);
      triggerLayoutRefresh();
      return;
    }

    setIsFullscreen(true);
    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        // Iframe or browser policy blocked native fullscreen; CSS full-viewport overlay remains active cleanly!
      });
    }
    triggerLayoutRefresh();
  }, [isFullscreen, triggerLayoutRefresh]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      if (!active) {
        setIsFullscreen(false);
        triggerLayoutRefresh();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [triggerLayoutRefresh]);

  // Close popovers, mission briefing, hint modal, or CSS fullscreen on outside pointerdown or Escape
  useEffect(() => {
    if (!ownerOpen && !mobileActionsOpen && !hintModalOpen && !briefingOpen && !isFullscreen) {
      return;
    }
    const handleOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ownerOpen && ownerRef.current && !ownerRef.current.contains(target)) {
        setOwnerOpen(false);
      }
      if (
        mobileActionsOpen &&
        mobileActionsRef.current &&
        !mobileActionsRef.current.contains(target)
      ) {
        setMobileActionsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (hintModalOpen) {
          closeHintModal();
          return;
        }
        if (briefingOpen) {
          setBriefingOpen(false);
          return;
        }
        if (ownerOpen || mobileActionsOpen) {
          setOwnerOpen(false);
          setMobileActionsOpen(false);
          return;
        }
        if (isFullscreen) {
          if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
          }
          setIsFullscreen(false);
          triggerLayoutRefresh();
        }
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    ownerOpen,
    mobileActionsOpen,
    hintModalOpen,
    briefingOpen,
    isFullscreen,
    closeHintModal,
    triggerLayoutRefresh,
  ]);

  useEffect(() => {
    if (hintModalOpen) {
      const timer = window.setTimeout(() => {
        hintCloseBtnRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [hintModalOpen]);

  useEffect(() => {
    if (briefingOpen) {
      const timer = window.setTimeout(() => {
        briefingCloseBtnRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [briefingOpen]);

  // Reset state cleanly whenever level or loaded portfolio project changes
  useEffect(() => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    playbackDetachedRef.current = false;

    const loadedVer =
      initialPortfolioProject && initialPortfolioProject.sourceLevelId === level.id
        ? initialPortfolioProject.versions[initialPortfolioProject.versions.length - 1] || null
        : null;
    const nextCustomArcade =
      loadedVer?.customArcadeConfig || level.creatorConfig?.starterArcadeConfig || {};
    const nextWs =
      (loadedVer?.workspaceJson as Record<string, unknown>) ||
      (initialDraftWorkspaceJson as Record<string, unknown>) ||
      (level.starterWorkspace as Record<string, unknown>) ||
      {};
    const starterCode =
      loadedVer?.sourceCode ||
      (typeof initialDraftTextCode === 'string' && initialDraftTextCode.length > 0
        ? initialDraftTextCode
        : undefined) ||
      level.textChallengeConfig?.starterCode ||
      '# Write your commands below\n';

    if (initialHero) {
      setHeroStyle(initialHero);
    }
    setBriefingOpen(true);

    setCustomArcadeConfig(nextCustomArcade);
    setSelectedTemplateId(
      initialPortfolioProject?.templateId ||
        level.creatorConfig?.templates?.[0]?.id ||
        'coin_dash'
    );
    setLiveArcadeInputs(
      level.arcadeConfig?.scriptedInputs ||
        nextCustomArcade.scriptedInputs ||
        level.creatorConfig?.starterArcadeConfig?.scriptedInputs ||
        []
    );
    setPlaytestKeyboardActive(false);
    setActivePortfolioProjectId(initialPortfolioProject?.id);
    setPortfolioTitle(initialPortfolioProject?.title || `${level.title} Build`);
    setPortfolioNote('');
    setPortfolioSaveOpen(false);
    setPortfolioSaveMessage(null);

    setLiveState(buildInitialSceneState(level, nextCustomArcade));
    setWorkspaceJson(nextWs);
    setTextCode(starterCode);
    setTextParseError(null);
    const textMode =
      level.programmingMode === 'guided_text' ||
      level.programmingMode === 'text_transfer' ||
      level.programmingMode === 'text_challenge';
    if (textMode) {
      setCompiledAst(parsePythonLikeCodeToAst(starterCode, level.allowedBlocks).ast);
    } else {
      setCompiledAst(compileBlocklyWorkspaceToAst(nextWs || null, level.allowedBlocks));
    }
    setHighlightedBlockId(null);
    setIsRunning(false);
    setIsPaused(false);
    setLastResult(null);
    setShowVictoryModal(false);
    setXpEarnedBanner(null);
    setServerError(null);
    setRevealedHintCount(0);
    setHintModalOpen(false);
    setOwnerOpen(false);
    setMobileActionsOpen(false);
    playbackResultRef.current = null;
    playbackIndexRef.current = 0;
    levelStartedAtRef.current = Date.now();
    failedRunsBeforePassRef.current = 0;
    sessionAttemptsRef.current = 0;
  }, [
    level,
    initialPortfolioProject,
    initialDraftWorkspaceJson,
    initialDraftTextCode,
    initialHero,
    clearPlaybackTimer,
  ]);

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
        const execAst = isTextCodingLevel
          ? parsePythonLikeCodeToAst(textCode, level.allowedBlocks).ast
          : compiledAst;
        const execRes = executeCodingLabProgram(level, execAst);
        void onSubmitOfficialWork({
          workspaceJson,
          compiledAst: execAst,
          execution: execRes,
          heroStyle,
          reason: 'timer_expired',
          sourceCode: isTextCodingLevel ? textCode : undefined,
        });
      }
    };
    tick();
    const iv = window.setInterval(tick, 1000);
    return () => window.clearInterval(iv);
  }, [
    mode,
    deadlineAt,
    level,
    compiledAst,
    workspaceJson,
    heroStyle,
    onSubmitOfficialWork,
    isTextCodingLevel,
    textCode,
  ]);

  const handleWorkspaceChange = useCallback(
    (saved: Record<string, unknown>) => {
      setWorkspaceJson(saved);
      const ast = compileBlocklyWorkspaceToAst(saved, level.allowedBlocks);
      setCompiledAst(ast);
      if (mode === 'playground' && !isAdminPreview && !isCompletedLevel && !initialPortfolioProject) {
        const defaultSerialized = JSON.stringify(level.starterWorkspace || {});
        const savedSerialized = JSON.stringify(saved || {});
        if (savedSerialized !== defaultSerialized && ast.totalBlocks > 0) {
          writeCodingLabActiveSessionDraft(
            {
              uid: studentUid || 'guest_trial',
              levelId: level.id,
              levelNumber: level.levelNumber,
              globalLevelNumber: level.globalLevelNumber,
              worldNumber: level.worldNumber,
              levelTitle: level.title,
              programmingMode: level.programmingMode,
              workspaceJson: saved,
              hasEdits: true,
              updatedAt: new Date().toISOString(),
            },
            studentUid
          );
        }
      }
    },
    [level, mode, isAdminPreview, isCompletedLevel, initialPortfolioProject, studentUid]
  );

  const handleTextCodeChange = useCallback(
    (nextCode: string) => {
      setTextCode(nextCode);
      const parsed = parsePythonLikeCodeToAst(nextCode, level.allowedBlocks);
      setCompiledAst(parsed.ast);
      if (parsed.ok) {
        setTextParseError(null);
      }
      if (mode === 'playground' && !isAdminPreview && !isCompletedLevel && !initialPortfolioProject) {
        const baseStarter =
          level.textChallengeConfig?.starterCode || '# Write your commands below\n';
        if (nextCode.trim() && nextCode.trim() !== baseStarter.trim()) {
          writeCodingLabActiveSessionDraft(
            {
              uid: studentUid || 'guest_trial',
              levelId: level.id,
              levelNumber: level.levelNumber,
              globalLevelNumber: level.globalLevelNumber,
              worldNumber: level.worldNumber,
              levelTitle: level.title,
              programmingMode: level.programmingMode,
              textCode: nextCode,
              hasEdits: true,
              updatedAt: new Date().toISOString(),
            },
            studentUid
          );
        }
      }
    },
    [level, mode, isAdminPreview, isCompletedLevel, initialPortfolioProject, studentUid]
  );

  const compileActiveProgram = useCallback((): {
    ok: boolean;
    ast: CompiledProgramAst;
    sourceCode?: string;
    errorMessage?: string;
  } => {
    if (isTextCodingLevel) {
      const parsed = parsePythonLikeCodeToAst(textCode, level.allowedBlocks);
      setCompiledAst(parsed.ast);
      if (!parsed.ok) {
        const firstErr = parsed.errors[0];
        const msg = firstErr
          ? `Line ${firstErr.lineNumber}: ${firstErr.message}`
          : 'Please fix the syntax error in your code before running.';
        setTextParseError(msg);
        return { ok: false, ast: parsed.ast, sourceCode: textCode, errorMessage: msg };
      }
      setTextParseError(null);
      return { ok: true, ast: parsed.ast, sourceCode: textCode };
    }
    const ast = compileBlocklyWorkspaceToAst(workspaceJson, level.allowedBlocks);
    setCompiledAst(ast);
    return { ok: true, ast };
  }, [isTextCodingLevel, textCode, workspaceJson, level.allowedBlocks]);

  const handleHeroSelect = (nextHero: HeroStyleId) => {
    if (companionRestriction.restricted && !companionRestriction.allowedHeroes.includes(nextHero)) {
      return;
    }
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

      const nextPlacedTiles =
        step.action === 'stamp' && step.tileColor
          ? [
              ...(prev.placedTiles || []).filter((t) => !(t.x === step.x && t.y === step.y)),
              { x: step.x, y: step.y, color: step.tileColor, shape: step.tileShape || 'square' },
            ]
          : prev.placedTiles;

      const nextPlacedParts =
        step.action === 'build' && step.partType
          ? [
              ...(prev.placedParts || []).filter((p) => !(p.x === step.x && p.y === step.y)),
              { x: step.x, y: step.y, part: step.partType },
            ]
          : prev.placedParts;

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
        isBackward: isSpatialStep ? step.note === 'backward' : prev.isBackward,
        altitude: step.altitude ?? prev.altitude,
        fuel: step.fuel ?? prev.fuel,
        carryingItem:
          step.carryingItem !== undefined
            ? step.carryingItem
            : step.action === 'swoop' || step.action === 'collect'
              ? 'twig'
              : step.action === 'deliver'
                ? null
                : prev.carryingItem,
        placedTiles: nextPlacedTiles,
        placedParts: nextPlacedParts,
        loadTestPassed:
          step.action === 'load_test'
            ? result.engineTelemetry?.loadTestPassed
            : prev.loadTestPassed,
        beltItemColor: step.beltItemColor ?? prev.beltItemColor,
        diverterOpen: step.diverterOpen ?? prev.diverterOpen,
        arcadeScore: step.score ?? prev.arcadeScore,
        arcadeLives: step.lives ?? prev.arcadeLives,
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
      wsSnapshot: Record<string, unknown>,
      sourceCodeSnapshot?: string
    ) => {
      const wasDetachedStack = playbackDetachedRef.current;
      playbackDetachedRef.current = false;
      setIsRunning(false);
      setIsPaused(false);
      setHighlightedBlockId(null);
      setLiveState((prev) => ({
        ...prev,
        isJumping: false,
        isColliding: false,
        continuousWalk: false,
        isBackward: false,
        altitude: result.engineTelemetry?.altitude ?? prev.altitude,
        fuel: result.engineTelemetry?.fuelRemaining ?? prev.fuel,
        loadTestPassed: result.engineTelemetry?.loadTestPassed ?? prev.loadTestPassed,
        arcadeScore: result.engineTelemetry?.arcadeScore ?? prev.arcadeScore,
        arcadeLives: result.engineTelemetry?.arcadeLives ?? prev.arcadeLives,
        placedTiles:
          result.engineTelemetry?.placedTiles
            ? result.engineTelemetry.placedTiles.map((c) => ({
                x: c.x,
                y: c.y,
                color: c.color,
                shape: c.shape,
              }))
            : prev.placedTiles,
        placedParts:
          result.engineTelemetry?.placedParts
            ? result.engineTelemetry.placedParts.map((p) => ({
                x: p.x,
                y: p.y,
                part: p.part,
              }))
            : prev.placedParts,
      }));
      setLastResult(result);

      // Detached Scratch-like stack previews never record official completion or XP
      if (wasDetachedStack) {
        return;
      }

      if (!result.passed) {
        failedRunsBeforePassRef.current += 1;
        if (mode === 'playground' && !isAdminPreview && !isCompletedLevel && !initialPortfolioProject) {
          writeCodingLabActiveSessionDraft(
            {
              uid: studentUid || 'guest_trial',
              levelId: level.id,
              levelNumber: level.levelNumber,
              globalLevelNumber: level.globalLevelNumber,
              worldNumber: level.worldNumber,
              levelTitle: level.title,
              programmingMode: level.programmingMode,
              workspaceJson: wsSnapshot,
              textCode: sourceCodeSnapshot,
              hasEdits: false,
              hasFailedRun: true,
              updatedAt: new Date().toISOString(),
            },
            studentUid
          );
        }
        return;
      }

      if (result.passed) {
        clearCodingLabActiveSessionDraft(studentUid, level.id);
        const nowMs = Date.now();
        const rawDurationMs = Math.max(1000, nowMs - (levelStartedAtRef.current || nowMs));
        const durationSeconds = Math.max(1, Math.min(7200, Math.round(rawDurationMs / 1000)));
        const retriesBeforePass = Math.max(0, failedRunsBeforePassRef.current);
        const sessionAttempts = Math.max(retriesBeforePass + 1, sessionAttemptsRef.current || 1);

        // Reset session counters for any subsequent replay of this level
        levelStartedAtRef.current = nowMs;
        failedRunsBeforePassRef.current = 0;
        sessionAttemptsRef.current = 0;

        if (mode === 'playground' || mode === 'preview') {
          setShowVictoryModal(true);
        }
        const verifyHandler = onVerifyPlaygroundRunRef.current;
        if (mode === 'playground' && !isAdminPreview && verifyHandler) {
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
              sourceCode: sourceCodeSnapshot,
              arcadeInputs: isInteractiveArcadeOrCreator ? liveArcadeInputs : undefined,
              customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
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
    [
      mode,
      isOnline,
      heroStyle,
      isAdminPreview,
      isInteractiveArcadeOrCreator,
      liveArcadeInputs,
      activeEngine,
      customArcadeConfig,
    ]
  );

  const scheduleNextFrame = useCallback(
    (
      result: ExecutionResult,
      astSnapshot: CompiledProgramAst,
      wsSnapshot: Record<string, unknown>,
      sourceCodeSnapshot?: string
    ) => {
      const idx = playbackIndexRef.current;
      if (idx >= result.trace.length) {
        void finishPlayback(result, astSnapshot, wsSnapshot, sourceCodeSnapshot);
        return;
      }
      const delayMs = applyTraceStep(result, idx);
      playbackIndexRef.current = idx + 1;
      playbackTimerRef.current = window.setTimeout(() => {
        scheduleNextFrame(result, astSnapshot, wsSnapshot, sourceCodeSnapshot);
      }, delayMs);
    },
    [applyTraceStep, finishPlayback]
  );

  const handleRun = useCallback(() => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    playbackDetachedRef.current = false;
    setMobileActionsOpen(false);
    setShowVictoryModal(false);
    setServerError(null);
    setLastResult(null);

    const compiled = compileActiveProgram();
    if (!compiled.ok) {
      gameAudio.play('collision');
      setServerError(compiled.errorMessage || 'Check your code for syntax issues.');
      return;
    }

    sessionAttemptsRef.current += 1;
    setLiveState(buildInitialSceneState(level, customArcadeConfig));

    const result = executeCodingLabProgram(level, compiled.ast, {
      arcadeInputs: isInteractiveArcadeOrCreator ? liveArcadeInputs : undefined,
      customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
    });
    playbackResultRef.current = result;
    playbackIndexRef.current = 0;

    if (result.trace.length === 0) {
      void finishPlayback(result, compiled.ast, workspaceJson, compiled.sourceCode);
      return;
    }

    setIsRunning(true);
    setIsPaused(false);
    playbackTimerRef.current = window.setTimeout(() => {
      scheduleNextFrame(result, compiled.ast, workspaceJson, compiled.sourceCode);
    }, 90);
  }, [
    clearPlaybackTimer,
    compileActiveProgram,
    level,
    workspaceJson,
    finishPlayback,
    scheduleNextFrame,
    isInteractiveArcadeOrCreator,
    liveArcadeInputs,
    activeEngine,
    customArcadeConfig,
  ]);

  /**
   * Live interactive Arcade/Creator playtest input handler.
   * Appends a directional press and immediately re-simulates the student's ruleset.
   */
  const handleArcadeDirectionInput = useCallback(
    (dir: 'up' | 'down' | 'left' | 'right') => {
      if (!isInteractiveArcadeOrCreator) return;
      const compiled = compileActiveProgram();
      if (!compiled.ok) return;

      const nextInputs: ArcadeInputEvent[] = [
        ...liveArcadeInputs,
        { tick: liveArcadeInputs.length + 1, key: dir },
      ].slice(-40);
      setLiveArcadeInputs(nextInputs);

      const result = executeCodingLabProgram(level, compiled.ast, {
        arcadeInputs: nextInputs,
        customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
      });
      setLastResult(result);
      const lastTrace = result.trace[result.trace.length - 1];
      setLiveState((prev) => ({
        ...prev,
        x: lastTrace?.x ?? prev.x,
        y: lastTrace?.y ?? prev.y,
        dir: lastTrace?.dir ?? prev.dir,
        goalReached: result.passed,
        arcadeScore: result.engineTelemetry?.arcadeScore ?? prev.arcadeScore,
        arcadeLives: result.engineTelemetry?.arcadeLives ?? prev.arcadeLives,
        stepSeq: (prev.stepSeq ?? 0) + 1,
        stepAction: lastTrace?.action,
        stepDurationMs: 140,
      }));
      gameAudio.play(result.passed ? 'victory' : 'step');
    },
    [
      isInteractiveArcadeOrCreator,
      compileActiveProgram,
      liveArcadeInputs,
      level,
      activeEngine,
      customArcadeConfig,
    ]
  );

  // Keyboard Arrow/WASD playtest listener when playtest mode is active
  useEffect(() => {
    if (!isInteractiveArcadeOrCreator || !playtestKeyboardActive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const keyMap: Record<string, 'up' | 'down' | 'left' | 'right'> = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      };
      const mapped = keyMap[e.code] || keyMap[e.key];
      if (!mapped) return;
      e.preventDefault();
      handleArcadeDirectionInput(mapped);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isInteractiveArcadeOrCreator, playtestKeyboardActive, handleArcadeDirectionInput]);

  const handleSavePortfolioProject = useCallback(async () => {
    if (!studentUid || savingPortfolio) return;
    const compiled = compileActiveProgram();
    if (!compiled.ok) {
      setPortfolioSaveMessage(compiled.errorMessage || 'Fix code errors before saving.');
      return;
    }
    setSavingPortfolio(true);
    setPortfolioSaveMessage(null);
    try {
      const execCheck = executeCodingLabProgram(level, compiled.ast, {
        arcadeInputs: isInteractiveArcadeOrCreator ? liveArcadeInputs : undefined,
        customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
      });
      const generatedCode =
        compiled.sourceCode || generatePythonLikeCodeFromAst(compiled.ast).code;
      const saved = await saveStudentPortfolioProject({
        uid: studentUid,
        ownerName: studentName,
        projectId: activePortfolioProjectId,
        title: portfolioTitle.trim() || `${level.title} Build`,
        description: level.creatorConfig?.briefSummary || level.objective,
        engineType: activeEngine,
        templateId: activeEngine === 'creator' ? selectedTemplateId : undefined,
        worldNumber: level.worldNumber,
        sourceLevelId: level.id,
        note: portfolioNote.trim() || (activePortfolioProjectId ? 'Updated rules & tuning' : 'Initial creation'),
        workspaceJson,
        sourceCode: generatedCode,
        customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
        passedPlaytest: execCheck.passed,
        blockCount: compiled.ast.totalBlocks,
      });
      setActivePortfolioProjectId(saved.project.id);
      setPortfolioNote('');
      setPortfolioSaveMessage(`Saved v${saved.project.currentVersion} to My Projects.`);
      onPortfolioSaved?.(saved.project, saved.projects);
      gameAudio.play('collect');
    } catch {
      setPortfolioSaveMessage('Could not save right now. Please try again.');
    } finally {
      setSavingPortfolio(false);
    }
  }, [
    studentUid,
    studentName,
    savingPortfolio,
    compileActiveProgram,
    level,
    isInteractiveArcadeOrCreator,
    liveArcadeInputs,
    activeEngine,
    customArcadeConfig,
    activePortfolioProjectId,
    portfolioTitle,
    selectedTemplateId,
    portfolioNote,
    workspaceJson,
    onPortfolioSaved,
  ]);

  /**
   * Scratch-like click-to-run on any connected or detached block stack.
   * Executes locally without writing to Firestore.
   */
  const handleRunBlockStack = useCallback(
    (payload: BlockStackClickPayload) => {
      if (isTextCodingLevel) return;
      const stackAst = payload.isDetached
        ? compileSingleStackWorkspaceToAst(
            payload.workspaceJson,
            payload.rootBlockId,
            level.allowedBlocks
          )
        : compileBlocklyWorkspaceToAst(payload.workspaceJson, level.allowedBlocks);

      if (stackAst.main.length === 0) {
        return;
      }

      clearPlaybackTimer();
      stepSeqRef.current = 0;
      playbackDetachedRef.current = payload.isDetached;
      setWorkspaceJson(payload.workspaceJson);
      if (!payload.isDetached) {
        setCompiledAst(stackAst);
        sessionAttemptsRef.current += 1;
      }
      setShowVictoryModal(false);
      setServerError(null);
      setLastResult(null);
      setLiveState(buildInitialSceneState(level, customArcadeConfig));

      const result = executeCodingLabProgram(level, stackAst, {
        arcadeInputs: isInteractiveArcadeOrCreator ? liveArcadeInputs : undefined,
        customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
      });
      playbackResultRef.current = result;
      playbackIndexRef.current = 0;

      if (result.trace.length === 0) {
        void finishPlayback(result, stackAst, payload.workspaceJson);
        return;
      }

      setIsRunning(true);
      setIsPaused(false);
      playbackTimerRef.current = window.setTimeout(() => {
        scheduleNextFrame(result, stackAst, payload.workspaceJson);
      }, 75);
    },
    [
      isTextCodingLevel,
      level,
      clearPlaybackTimer,
      finishPlayback,
      scheduleNextFrame,
      isInteractiveArcadeOrCreator,
      liveArcadeInputs,
      activeEngine,
      customArcadeConfig,
    ]
  );

  const handleStep = () => {
    clearPlaybackTimer();
    setMobileActionsOpen(false);
    setShowVictoryModal(false);
    setServerError(null);

    if (!playbackResultRef.current || playbackIndexRef.current === 0) {
      stepSeqRef.current = 0;
      playbackDetachedRef.current = false;
      const compiled = compileActiveProgram();
      if (!compiled.ok) {
        gameAudio.play('collision');
        setServerError(compiled.errorMessage || 'Check your code for syntax issues.');
        return;
      }
      sessionAttemptsRef.current += 1;
      const result = executeCodingLabProgram(level, compiled.ast, {
        arcadeInputs: isInteractiveArcadeOrCreator ? liveArcadeInputs : undefined,
        customArcadeConfig: activeEngine === 'creator' ? customArcadeConfig : undefined,
      });
      playbackResultRef.current = result;
      playbackIndexRef.current = 0;
      setLiveState(buildInitialSceneState(level, customArcadeConfig));
      if (result.trace.length === 0) {
        void finishPlayback(result, compiled.ast, workspaceJson, compiled.sourceCode);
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
        void finishPlayback(
          result,
          compiledAst,
          workspaceJson,
          isTextCodingLevel ? textCode : undefined
        );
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
      scheduleNextFrame(
        playbackResultRef.current,
        compiledAst,
        workspaceJson,
        isTextCodingLevel ? textCode : undefined
      );
    }
  };

  const handleReset = () => {
    clearPlaybackTimer();
    stepSeqRef.current = 0;
    playbackDetachedRef.current = false;
    setMobileActionsOpen(false);
    setIsRunning(false);
    setIsPaused(false);
    setHighlightedBlockId(null);
    setLiveState(buildInitialSceneState(level, customArcadeConfig));
    setLastResult(null);
    setShowVictoryModal(false);
    setServerError(null);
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
    const compiled = compileActiveProgram();
    if (!compiled.ok) {
      gameAudio.play('collision');
      setServerError(compiled.errorMessage || 'Fix syntax errors before submitting.');
      return;
    }
    setSubmittingWork(true);
    setServerError(null);
    try {
      const execResult = executeCodingLabProgram(level, compiled.ast);
      setLastResult(execResult);
      await onSubmitOfficialWork({
        workspaceJson,
        compiledAst: compiled.ast,
        execution: execResult,
        heroStyle,
        reason: 'manual_submit',
        sourceCode: compiled.sourceCode,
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

  const handleOpenHints = () => {
    if (revealedHintCount === 0 && level.hints.length > 0) {
      setRevealedHintCount(1);
    }
    setHintModalOpen(true);
    gameAudio.play('click');
  };

  const ownerName = accountOwner?.name || 'Explorer';
  const ownerInitials = getOwnerInitials(ownerName);
  const showScenePane = focusMode || mobilePane === 'split' || mobilePane === 'scene';
  const showBlocksPane = !focusMode && (mobilePane === 'split' || mobilePane === 'blocks');

  const cycleCameraMode = () => {
    const order: CameraViewMode[] = ['isometric', 'chase', 'top'];
    const idx = order.indexOf(cameraMode);
    setCameraMode(order[(idx + 1) % order.length]);
    gameAudio.play('click');
  };

  return (
    <div
      className={`flex flex-col min-h-[100dvh] lg:h-[100dvh] lg:overflow-hidden overflow-x-hidden transition-colors duration-200 ${
        isDark ? 'bg-[#121316] text-slate-100' : 'bg-[#F5F7FB] text-slate-900'
      }`}
      style={{
        backgroundImage: isDark
          ? 'radial-gradient(rgba(255,255,255,0.11) 1px, transparent 1px)'
          : 'radial-gradient(rgba(15,23,42,0.11) 1px, transparent 1px)',
        backgroundSize: '22px 22px',
      }}
    >
      {/* Stitch-Style Minimalist Slim Top Bar: Left Home + Level Title | Right Grouped Transport Pill + Avatar */}
      <header
        className={`sticky top-0 z-[120] flex items-center justify-between gap-3 px-3 sm:px-5 h-12 sm:h-13 border-b backdrop-blur-md transition-colors shrink-0 ${
          isDark
            ? 'bg-[#121316]/88 border-white/8 text-slate-100'
            : 'bg-white/88 border-slate-200/80 text-slate-900'
        }`}
      >
        {/* Left: Home Icon + Single-Line Level Context & Title */}
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0 active:scale-95 ${
                isDark
                  ? 'bg-white/6 hover:bg-white/12 border-white/10 text-slate-200 hover:text-white'
                  : 'bg-slate-100/80 hover:bg-slate-200/80 border-slate-200 text-slate-700 hover:text-slate-900'
              }`}
              title="Return to level map"
              aria-label="Return to level map"
            >
              <Home className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-baseline gap-2 min-w-0">
            <h1
              className={`text-xs sm:text-sm font-bold tracking-tight truncate ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {level.title}
            </h1>
            <span
              className={`hidden sm:inline text-[11px] font-medium whitespace-nowrap shrink-0 ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              · World {level.worldNumber}
              {level.chapterNumber ? ` · Ch ${level.chapterNumber}` : ''} · Level {level.levelNumber}
              {attemptBadge ? ` · ${attemptBadge}` : ''}
            </span>
          </div>
        </div>

        {/* Right: Organized Grouped Transport Pill + Mobile Utility Icons + Account Avatar */}
        <div className="flex items-center gap-2 shrink-0">
          {formattedTimer && (
            <div
              className={`inline-flex items-center gap-1 px-1.5 text-[11px] sm:text-xs font-bold tabular-nums ${
                remainingSeconds !== null && remainingSeconds <= 180
                  ? isDark
                    ? 'text-red-300'
                    : 'text-[#B91C1C]'
                  : isDark
                    ? 'text-slate-200'
                    : 'text-slate-700'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formattedTimer}</span>
            </div>
          )}

          {/* Unified Stitch-Style Action Pill: Run + Step + Reset grouped cleanly together */}
          <div
            className={`inline-flex items-center rounded-full p-0.5 border ${
              isDark
                ? 'bg-white/6 border-white/10'
                : 'bg-slate-100/90 border-slate-200/90'
            }`}
          >
            {!isRunning && !isPaused ? (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Run</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePauseResume}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                {isPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleStep}
              disabled={isRunning}
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap ${
                isDark
                  ? 'text-slate-200 hover:bg-white/10 hover:text-white'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
              title="Run one step at a time"
              aria-label="Step forward"
            >
              <StepForward className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Step</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'text-slate-200 hover:bg-white/10 hover:text-white'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
              title="Reset companion to start position"
              aria-label="Reset mission"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Reset</span>
            </button>

            {/* Mobile/Tablet Mission Instructions (?) + Hint (💡) grouped cleanly inside the Run pill (< lg) */}
            <span className={`lg:hidden h-4 w-px mx-0.5 ${isDark ? 'bg-white/15' : 'bg-slate-300'}`} />
            <button
              type="button"
              onClick={() => {
                setOwnerOpen(false);
                setMobileActionsOpen(false);
                setBriefingOpen(true);
                gameAudio.play('click');
              }}
              aria-label="Mission instructions"
              title="Mission instructions"
              className={`lg:hidden w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                briefingOpen
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : isDark
                    ? 'text-slate-200 hover:bg-white/10'
                    : 'text-slate-700 hover:bg-white'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>

            {allowHints && level.hints.length > 0 && (
              <button
                ref={hintTriggerRef}
                type="button"
                onClick={handleOpenHints}
                aria-label="Show hint"
                title="Show hint"
                className={`lg:hidden relative w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  hintModalOpen
                    ? 'bg-indigo-600 text-white'
                    : isDark
                      ? 'text-sky-300 hover:bg-white/10'
                      : 'text-sky-700 hover:bg-white'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {revealedHintCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-indigo-600 text-white text-[8px] font-extrabold flex items-center justify-center"
                  >
                    {revealedHintCount}
                  </span>
                )}
              </button>
            )}

            {/* Mobile compact Step/Reset overflow inside the same pill (< md) */}
            <div ref={mobileActionsRef} className="relative md:hidden z-[140]">
              <button
                type="button"
                onClick={() => {
                  setOwnerOpen(false);
                  setMobileActionsOpen((o) => !o);
                }}
                aria-label="Playback actions"
                aria-expanded={mobileActionsOpen}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  mobileActionsOpen
                    ? 'bg-slate-900 text-white'
                    : isDark
                      ? 'text-slate-200 hover:bg-white/10'
                      : 'text-slate-700 hover:bg-white'
                }`}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {mobileActionsOpen && (
                <div
                  className={`absolute right-0 mt-2 w-40 rounded-xl border shadow-xl p-1.5 z-[145] space-y-1 ${
                    isDark
                      ? 'bg-[#1B1D24] border-white/10 text-slate-100'
                      : 'bg-white border-slate-200 text-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={handleStep}
                    disabled={isRunning}
                    className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                      isDark ? 'hover:bg-white/8' : 'hover:bg-slate-100'
                    }`}
                  >
                    <StepForward className="w-3.5 h-3.5 text-sky-500" />
                    <span>Step Forward</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      isDark ? 'hover:bg-white/8' : 'hover:bg-slate-100'
                    }`}
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-sky-500" />
                    <span>Reset Stage</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {(mode === 'assessment' || mode === 'assignment') && onSubmitOfficialWork && (
            <button
              type="button"
              onClick={() => void handleSubmitOfficial()}
              disabled={submittingWork || !isOnline}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {submittingWork ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Submit</span>
            </button>
          )}

          {/* Unified Compact Account Profile & Settings Dropdown */}
          <div ref={ownerRef} className="relative z-[140]">
            <button
              type="button"
              onClick={() => {
                setMobileActionsOpen(false);
                setOwnerOpen((o) => !o);
              }}
              aria-label="Account and Lab Settings"
              aria-expanded={ownerOpen}
              title={`Account & Settings (${ownerName})`}
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full border text-xs font-black flex items-center justify-center transition-colors cursor-pointer ${
                ownerOpen
                  ? 'bg-slate-900 border-slate-900 text-white dark:bg-sky-600 dark:border-sky-600'
                  : isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                    : 'bg-sky-100 hover:bg-sky-200 border-sky-200 text-sky-800'
              }`}
            >
              {accountOwner?.name ? ownerInitials : <User className="w-4 h-4" />}
            </button>

            {ownerOpen && (
              <div
                className={`absolute right-0 mt-2 w-72 sm:w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-76px)] overflow-y-auto rounded-2xl border shadow-2xl p-3.5 z-[145] space-y-3.5 ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                {/* Account Header */}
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
                        (isAdminPreview
                          ? 'Admin Preview Mode'
                          : mode === 'assessment'
                            ? 'Assessment Session'
                            : mode === 'preview'
                              ? 'Instructor Preview'
                              : 'Coding Lab Explorer')}
                    </div>
                  </div>
                </div>

                {/* Explorer Stats */}
                {(typeof accountOwner?.xp === 'number' ||
                  typeof accountOwner?.stars === 'number' ||
                  typeof accountOwner?.completedCount === 'number') && (
                  <div
                    className={`grid grid-cols-3 gap-1.5 rounded-xl p-2 text-center border ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700'
                        : 'bg-slate-50 border-slate-200/80'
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
                      <div className="text-xs font-black tabular-nums text-rose-500">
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
                      <div className="text-xs font-black tabular-nums text-sky-600 dark:text-sky-400">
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

                {/* Consolidated Lab Settings */}
                <div
                  className={`pt-3 border-t space-y-3 ${
                    isDark ? 'border-slate-800' : 'border-slate-200'
                  }`}
                >
                  {/* 1. Theme Mode */}
                  <div className="space-y-1.5">
                    <div
                      className={`text-[10px] font-extrabold uppercase tracking-wider ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      Appearance
                    </div>
                    <div
                      className={`grid grid-cols-2 gap-1 p-1 rounded-xl ${
                        isDark ? 'bg-slate-800' : 'bg-slate-100'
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

                    {!isTextCodingLevel && (
                      <button
                        type="button"
                        onClick={() => {
                          setHighContrastBlocks((v) => !v);
                          gameAudio.play('click');
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                          highContrastBlocks
                            ? isDark
                              ? 'bg-indigo-950/60 border-indigo-600 text-indigo-200'
                              : 'bg-indigo-50 border-indigo-300 text-indigo-900'
                            : isDark
                              ? 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Contrast className="w-3.5 h-3.5" />
                          <span>High-Contrast Blocks</span>
                        </span>
                        <span className="text-[10px] font-extrabold">
                          {highContrastBlocks ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* 2. Clean Unboxed Clickable Coding Companion Row (Icon + Name Only) */}
                  <button
                    type="button"
                    onClick={() => {
                      setOwnerOpen(false);
                      setCharacterModalOpen(true);
                      gameAudio.play('click');
                    }}
                    title="Switch Coding Companion"
                    className={`w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                      isDark ? 'hover:bg-slate-800/80' : 'hover:bg-slate-100/80'
                    }`}
                  >
                    <CompanionAvatarBadge heroId={effectiveHero} size="sm" />
                    <span className="text-xs font-extrabold truncate">
                      {activeCompanionMeta.name}
                    </span>
                  </button>

                  {/* 3. Camera View */}
                  <div className="space-y-1.5">
                    <div
                      className={`text-[10px] font-extrabold uppercase tracking-wider ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      Camera View
                    </div>
                    <div
                      className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${
                        isDark ? 'bg-slate-800' : 'bg-slate-100'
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

                  {/* 4. Speed, Sound & Expand 3D Controls */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                      className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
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
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                      }`}
                    >
                      {muted ? (
                        <VolumeX className="w-3.5 h-3.5 text-rose-500" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-sky-500" />
                      )}
                      <span>{muted ? 'Muted' : 'Sound'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFocusMode((f) => !f);
                        triggerLayoutRefresh();
                      }}
                      className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                        focusMode
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : isDark
                            ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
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

                {/* Account Navigation Links */}
                {(accountOwner?.onPortal || accountOwner?.onStudio) && (
                  <div
                    className={`space-y-1.5 pt-3 border-t ${
                      isDark ? 'border-slate-800' : 'border-slate-200'
                    }`}
                  >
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

      {/* Isolated Admin Preview Banner */}
      {isAdminPreview && (
        <div
          className={`px-3 sm:px-5 py-1.5 border-b text-[11px] font-semibold flex items-center justify-between gap-2 shrink-0 ${
            isDark
              ? 'bg-indigo-950/50 border-indigo-900/60 text-indigo-200'
              : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
            <span>Admin Preview · All Worlds Unlocked · Progress &amp; XP Not Recorded</span>
          </span>
        </div>
      )}

      {/* Visible Updated-Level Replay Mode Banner */}
      {!isAdminPreview && isUpdatedLevelReplay && (
        <div
          className={`px-3 sm:px-5 py-1.5 border-b text-[11px] font-semibold flex items-center justify-between gap-2 shrink-0 ${
            isDark
              ? 'bg-sky-950/40 border-sky-900/60 text-sky-200'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <History className="w-3.5 h-3.5 shrink-0 text-sky-500" />
            <span>
              Updated-Level Replay · Historical completion preserved · +0 XP on replay
            </span>
          </span>
        </div>
      )}

      {/* Mobile View Switcher (< lg screens) with Clean State-Preserving Layout Transitions */}
      {!focusMode && (
        <div
          className={`lg:hidden px-2.5 pt-2 shrink-0 ${
            isDark ? 'bg-slate-950' : 'bg-[#F8FAFC]'
          }`}
        >
          <div
            className={`grid grid-cols-3 gap-1 p-1 rounded-xl w-full border ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            {(
              [
                { id: 'split', label: 'Split View' },
                { id: 'scene', label: '3D Stage' },
                { id: 'blocks', label: isTextCodingLevel ? 'Code Editor' : 'Code Blocks' },
              ] as const
            ).map((tab) => {
              const active = mobilePane === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleMobilePaneChange(tab.id)}
                  className={`py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-600 text-white shadow-xs'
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
          className={`px-4 py-2 border-b text-xs font-semibold flex items-center gap-2 shrink-0 ${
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

      {/* Spacious Stitch-Style Studio Layout: Floating Left 3D Stage (~39%, collapsible) + Wide Open Right Coding Workspace (~61%+) + Right-Edge Vertical Tool Rail */}
      <div className="relative z-10 flex-1 flex flex-col lg:flex-row gap-2 sm:gap-3 p-2 sm:p-3 lg:pr-16 lg:min-h-0">
        {/* Left/Top Column: Floating 3D Game World Panel (Collapsible on desktop to give 100% coding room!) */}
        {(!stageCollapsed || focusMode) && (
        <div
          className={`${showScenePane ? 'flex' : 'hidden lg:flex'} flex-col overflow-hidden rounded-2xl border lg:min-h-0 transition-all ${
            isDark
              ? 'bg-[#171920]/95 border-white/10'
              : 'bg-white/95 border-slate-200/90 shadow-xs'
          } ${
            focusMode
              ? 'flex-1 h-[calc(100dvh-96px)]'
              : 'lg:w-[39%] xl:w-[38%] shrink-0'
          }`}
        >
          {/* 3D Interactive Game World with True Fullscreen Support (Preserves Game & Blockly State!) */}
          <div
            ref={stageContainerRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-[155] bg-slate-950 flex flex-col'
                : focusMode
                  ? 'relative flex-1 min-h-[260px] sm:min-h-[360px]'
                  : mobilePane === 'scene'
                    ? 'relative h-[calc(100dvh-230px)] min-h-[230px] sm:min-h-[340px] lg:h-auto lg:flex-1 lg:min-h-0'
                    : 'relative h-[185px] sm:h-[310px] lg:h-auto lg:flex-1 lg:min-h-[300px]'
            }
          >
            {/* Fullscreen Floating Top HUD with Essential Playback Controls & Obvious Exit */}
            {isFullscreen && (
              <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none">
                <div className="pointer-events-auto px-3.5 py-2 rounded-2xl bg-slate-900/90 border border-slate-700/90 text-white shadow-lg flex items-center gap-2.5 max-w-[45%]">
                  <span className="text-[11px] font-bold text-slate-300 hidden sm:inline">
                    World {level.worldNumber} · Lv {level.levelNumber}
                  </span>
                  <span className="text-xs sm:text-sm font-extrabold truncate">{level.title}</span>
                </div>

                <div className="pointer-events-auto flex items-center gap-1.5 bg-slate-900/90 border border-slate-700/90 p-1.5 rounded-2xl shadow-lg">
                  {!isRunning && !isPaused ? (
                    <button
                      type="button"
                      onClick={handleRun}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-extrabold cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Run</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePauseResume}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-extrabold cursor-pointer"
                    >
                      {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                      <span>{isPaused ? 'Resume' : 'Pause'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleStep}
                    disabled={isRunning}
                    aria-label="Step forward"
                    title="Step forward"
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    <StepForward className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    aria-label="Reset mission"
                    title="Reset mission"
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    aria-label="Exit fullscreen"
                    title="Exit fullscreen (Esc)"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-extrabold cursor-pointer"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Exit</span>
                  </button>
                </div>
              </div>
            )}

            {/* Recognizable Expand / Fullscreen Icon Button on Top-Right Corner of 3D Viewport */}
            {!isFullscreen && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label="Enter fullscreen game view"
                title="Fullscreen 3D view"
                className={`absolute top-2.5 right-2.5 z-20 w-8 h-8 rounded-xl border flex items-center justify-center shadow-sm transition-all cursor-pointer active:scale-95 ${
                  isDark
                    ? 'bg-slate-900/90 hover:bg-slate-800 border-slate-700 text-slate-200 hover:text-white'
                    : 'bg-white/95 hover:bg-white border-slate-200 text-slate-700 hover:text-slate-900'
                }`}
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            )}

            <div className="w-full h-full">
              <SceneErrorBoundary key={`${level.id}-${effectiveHero}`} isDark={isDark}>
                <MazeScene3D
                  level={level}
                  heroStyle={effectiveHero}
                  liveState={liveState}
                  isDark={isDark}
                  cameraMode={cameraMode}
                  onCameraModeChange={setCameraMode}
                  speedMultiplier={speedMultiplier}
                  onToggleSpeed={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                  muted={muted}
                  onToggleMute={toggleMute}
                  focusMode={focusMode}
                  onToggleFocusMode={() => {
                    setFocusMode((f) => !f);
                    triggerLayoutRefresh();
                  }}
                  hideUtilityDock={true}
                  mobileScrollSafe={!isFullscreen && !focusMode && mobilePane === 'split'}
                />
              </SceneErrorBoundary>
            </div>
          </div>

          {/* Engine-Specific Live Telemetry Strip (Flush attached inside 3D panel — zero extra card boxes!) */}
          {(level.birdRescueConfig ||
            activeEngine !== 'navigation' ||
            canSaveToPortfolio) && (
            <div
              className={`border-t px-3.5 py-2 text-xs space-y-2 shrink-0 ${
                isDark
                  ? 'bg-[#15171D] border-white/8 text-slate-200'
                  : 'bg-slate-50/90 border-slate-200/80 text-slate-800'
              }`}
            >
              {/* Row 1: Compact Engine Metrics + Action Triggers */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                  {activeEngine === 'navigation' && level.birdRescueConfig && (
                    <>
                      <span className={isDark ? 'text-sky-400 font-bold' : 'text-sky-700 font-bold'}>
                        Skybound Rescue
                      </span>
                      <span className="opacity-40">·</span>
                      <span>
                        Gathered: {liveState.collectedIds.length}/{level.birdRescueConfig.requiredDeliveries}
                      </span>
                      <span className="opacity-40">·</span>
                      <span>
                        Nest: {liveState.goalReached ? 'Delivered' : liveState.carryingItem ? 'Carrying to Nest' : 'Awaiting Delivery'}
                      </span>
                    </>
                  )}

                  {activeEngine === 'flight' && level.flightConfig && (
                    <>
                      <span className={isDark ? 'text-sky-400 font-bold' : 'text-sky-700 font-bold'}>
                        Rocket Telemetry
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Fuel: {liveState.fuel ?? level.flightConfig.startingFuel}/{level.flightConfig.maxFuel}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Altitude: Band {liveState.altitude ?? level.flightConfig.startAltitude} (Target {level.flightConfig.targetAltitude})
                      </span>
                      <span className="opacity-40">·</span>
                      <span>
                        Pad ({level.flightConfig.targetPad.x},{level.flightConfig.targetPad.y}):{' '}
                        {lastResult?.engineTelemetry?.landedOnPad ? 'Docked' : 'In Flight'}
                      </span>
                    </>
                  )}

                  {activeEngine === 'pattern' && level.patternConfig && (
                    <>
                      <span className={isDark ? 'text-fuchsia-400 font-bold' : 'text-fuchsia-700 font-bold'}>
                        Pattern Studio
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Match: {lastResult?.engineTelemetry?.matchPercent ?? 0}% (
                        {lastResult?.engineTelemetry?.matchedCellCount ?? 0}/{level.patternConfig.targetCells.length})
                      </span>
                      {level.patternConfig.symmetryRule && level.patternConfig.symmetryRule !== 'none' && (
                        <>
                          <span className="opacity-40">·</span>
                          <span>Symmetry: {level.patternConfig.symmetryRule}</span>
                        </>
                      )}
                    </>
                  )}

                  {activeEngine === 'construction' && level.constructionConfig && (
                    <>
                      <span className={isDark ? 'text-orange-400 font-bold' : 'text-orange-700 font-bold'}>
                        Structural Engineering
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Parts: {liveState.placedParts?.length ?? 0}/{level.constructionConfig.budgetParts}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Integrity: {lastResult?.engineTelemetry?.structuralIntegrityPercent ?? 0}%
                      </span>
                      <span className="opacity-40">·</span>
                      <span>
                        Load Test:{' '}
                        {liveState.loadTestPassed === true
                          ? 'Passed'
                          : liveState.loadTestPassed === false
                            ? 'Failed'
                            : 'Ready'}
                      </span>
                    </>
                  )}

                  {activeEngine === 'automation' && level.automationConfig && (
                    <>
                      <span className={isDark ? 'text-cyan-400 font-bold' : 'text-cyan-700 font-bold'}>
                        Factory Line
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Sorted: {lastResult?.engineTelemetry?.sortedCount ?? 0}/
                        {level.automationConfig.requiredSortedCount}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Misroutes: {lastResult?.engineTelemetry?.misroutedCount ?? 0}
                      </span>
                      <span className="opacity-40">·</span>
                      <span>Diverter: {liveState.diverterOpen ? 'OPEN' : 'CLOSED'}</span>
                    </>
                  )}

                  {isInteractiveArcadeOrCreator && (
                    <>
                      <span className={isDark ? 'text-indigo-400 font-bold' : 'text-indigo-700 font-bold'}>
                        {activeEngine === 'creator' ? 'Game Creator Studio' : 'Interactive Arcade'}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">
                        Score: {liveState.arcadeScore ?? 0}/
                        {customArcadeConfig.goalScore ??
                          level.arcadeConfig?.goalScore ??
                          level.creatorConfig?.starterArcadeConfig?.goalScore ??
                          20}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="tabular-nums">Lives: {liveState.arcadeLives ?? 3}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isInteractiveArcadeOrCreator && (
                    <button
                      type="button"
                      onClick={() => setPlaytestKeyboardActive((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                        playtestKeyboardActive
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : isDark
                            ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                            : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Gamepad2 className="w-3.5 h-3.5" />
                      <span>{playtestKeyboardActive ? 'WASD / Arrows ON' : 'Keyboard Playtest'}</span>
                    </button>
                  )}

                  {canSaveToPortfolio && studentUid && (
                    <button
                      type="button"
                      onClick={() => setPortfolioSaveOpen((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                        portfolioSaveOpen
                          ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                          : isDark
                            ? 'bg-slate-800 border-slate-700 text-sky-300 hover:bg-slate-700'
                            : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100'
                      }`}
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save to Portfolio</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Pattern Planet Compact Target Swatch Preview */}
              {activeEngine === 'pattern' && level.patternConfig && (
                <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  <span className={`text-[11px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Target Blueprint ({level.patternConfig.boardWidth}×{level.patternConfig.boardHeight})
                  </span>
                  <div
                    className="grid gap-0.5"
                    style={{
                      gridTemplateColumns: `repeat(${level.patternConfig.boardWidth}, minmax(0, 1fr))`,
                    }}
                  >
                    {Array.from(
                      { length: level.patternConfig.boardWidth * level.patternConfig.boardHeight },
                      (_, i) => {
                        const tx = i % level.patternConfig!.boardWidth;
                        const ty = Math.floor(i / level.patternConfig!.boardWidth);
                        const cell = level.patternConfig!.targetCells.find(
                          (c) => c.x === tx && c.y === ty
                        );
                        const colorMap: Record<string, string> = {
                          red: '#ef4444',
                          blue: '#3b82f6',
                          gold: '#f59e0b',
                          green: '#10b981',
                          purple: '#a855f7',
                          cyan: '#06b6d4',
                        };
                        return (
                          <span
                            key={i}
                            className="w-3 h-3 rounded-[3px] border border-slate-300/60 dark:border-slate-700"
                            style={{
                              backgroundColor: cell ? colorMap[cell.color] || '#38bdf8' : 'transparent',
                            }}
                            title={cell ? `(${tx},${ty}) ${cell.color}` : `(${tx},${ty}) empty`}
                          />
                        );
                      }
                    )}
                  </div>
                </div>
              )}

              {/* Interactive Arcade & Creator D-Pad Playtest Controls */}
              {isInteractiveArcadeOrCreator && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-1">
                    <span className={`text-[11px] font-semibold mr-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Live D-Pad:
                    </span>
                    {(
                      [
                        { dir: 'left', icon: ArrowLeft, label: 'Move Left' },
                        { dir: 'up', icon: ArrowUp, label: 'Move Up' },
                        { dir: 'down', icon: ArrowDown, label: 'Move Down' },
                        { dir: 'right', icon: ArrowRight, label: 'Move Right' },
                      ] as const
                    ).map(({ dir, icon: Icon, label }) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => handleArcadeDirectionInput(dir)}
                        aria-label={label}
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-slate-800 hover:bg-indigo-600 border-slate-700 text-slate-100'
                            : 'bg-slate-50 hover:bg-indigo-600 hover:text-white border-slate-300 text-slate-700'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                      Inputs: {liveArcadeInputs.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLiveArcadeInputs([]);
                        setLiveState(buildInitialSceneState(level, customArcadeConfig));
                      }}
                      className="font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Clear Inputs
                    </button>
                  </div>
                </div>
              )}

              {/* Creator Studio Template & Arena Customizer */}
              {activeEngine === 'creator' && level.creatorConfig && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      <Layers className="w-3.5 h-3.5 text-sky-500" />
                      Template:
                    </span>
                    <select
                      aria-label="Creator Studio Template"
                      value={selectedTemplateId}
                      onChange={(e) => setSelectedTemplateId(e.target.value)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-bold ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      {(level.creatorConfig.templates || level.creatorConfig.availableTemplates || []).map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.title || tpl.name || tpl.id}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 font-semibold">
                      <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>Win Goal:</span>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        step={5}
                        value={
                          customArcadeConfig.goalScore ??
                          level.creatorConfig.starterArcadeConfig.goalScore
                        }
                        onChange={(e) =>
                          setCustomArcadeConfig((prev) => ({
                            ...prev,
                            goalScore: Math.max(10, Math.min(100, Number(e.target.value) || 20)),
                          }))
                        }
                        className={`w-14 rounded-md border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                          isDark
                            ? 'bg-slate-800 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Inline Portfolio Save Drawer */}
              {portfolioSaveOpen && studentUid && (
                <div
                  className={`rounded-xl border p-3 space-y-2 ${
                    isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={portfolioTitle}
                      onChange={(e) => setPortfolioTitle(e.target.value)}
                      placeholder="Project title"
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                    <input
                      type="text"
                      value={portfolioNote}
                      onChange={(e) => setPortfolioNote(e.target.value)}
                      placeholder="Version note (e.g., Added hazard bonus)"
                      className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[11px] font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                      {portfolioSaveMessage ||
                        (activePortfolioProjectId
                          ? 'Saves as a new version in My Projects'
                          : 'Creates a versioned project in My Projects')}
                    </span>
                    <button
                      type="button"
                      disabled={savingPortfolio}
                      onClick={() => void handleSavePortfolioProject()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      {savingPortfolio ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>Save Version</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Constructive Execution Feedback Strip (Flush inside 3D panel — zero extra card boxes!) */}
          {(lastResult || serverError || textParseError) && (
            <div
              className={`border-t px-3.5 py-2 text-xs flex flex-col gap-1 shrink-0 ${
                serverError || textParseError
                  ? isDark
                    ? 'bg-rose-950/60 border-rose-800/70 text-rose-200'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                  : lastResult?.passed
                    ? isDark
                      ? 'bg-sky-950/55 border-sky-800/70 text-sky-100'
                      : 'bg-sky-50 border-sky-200 text-sky-950'
                    : isDark
                      ? 'bg-[#171920] border-white/8 text-slate-200'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <div className="flex items-center gap-2 min-w-0">
                  {lastResult?.passed && !serverError && !textParseError ? (
                    <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
                  ) : (
                    <XCircle
                      className={`w-4 h-4 shrink-0 ${
                        serverError || textParseError ? 'text-rose-500' : 'text-sky-500'
                      }`}
                    />
                  )}
                  <span className="leading-snug">
                    {serverError || textParseError || lastResult?.feedbackMessage}
                  </span>
                </div>
                {lastResult && !textParseError && (
                  <span
                    className={`text-[11px] tabular-nums shrink-0 ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {lastResult.stepsExecuted} steps · {lastResult.totalBlocks}{' '}
                    {isTextCodingLevel ? 'cmds' : 'blocks'}
                  </span>
                )}
              </div>

              {lastResult && !textParseError && lastResult.requirementChecks.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] font-semibold">
                  {lastResult.requirementChecks.map((chk) => (
                    <span
                      key={chk.id}
                      className={
                        chk.passed
                          ? isDark
                            ? 'text-sky-300'
                            : 'text-sky-700'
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
        )}

        {/* Right/Main Expansive Coding Workspace (~61% desktop width, 100% when 3D panel collapsed) */}
        {!focusMode && (
          <div
            className={`${showBlocksPane ? 'flex' : 'hidden lg:flex'} flex-1 min-w-0 flex-col overflow-hidden rounded-2xl border lg:min-h-0 ${
              isDark
                ? 'bg-[#14161C] border-white/10'
                : 'bg-white border-slate-200/90 shadow-xs'
            } ${
              mobilePane === 'blocks'
                ? 'h-[calc(100dvh-160px)] min-h-[340px] sm:min-h-[420px] lg:h-auto'
                : 'h-[350px] sm:h-[440px] lg:h-auto lg:min-h-0'
            }`}
          >
            {isTextCodingLevel ? (
              <GuidedTextCodePanel
                levelId={level.id}
                programmingMode={level.programmingMode || 'guided_text'}
                allowedBlocks={level.allowedBlocks}
                maxBlocks={level.maxBlocks}
                usedBlocks={compiledAst.totalBlocks}
                code={textCode}
                textConfig={level.textChallengeConfig}
                isDark={isDark}
                onChange={handleTextCodeChange}
                onRun={handleRun}
              />
            ) : (
              <BlocklyWorkspacePanel
                levelId={
                  initialPortfolioProject
                    ? `${level.id}__${initialPortfolioProject.id}_v${initialPortfolioProject.currentVersion}`
                    : level.id
                }
                allowedBlocks={level.allowedBlocks}
                maxBlocks={level.maxBlocks}
                usedBlocks={compiledAst.totalBlocks}
                starterWorkspace={
                  (latestPortfolioVersion?.workspaceJson as Record<string, unknown>) ||
                  level.starterWorkspace
                }
                highlightedBlockId={highlightedBlockId}
                isDark={isDark}
                highContrast={highContrastBlocks}
                frameless
                layoutNonce={workspaceLayoutNonce}
                onChange={handleWorkspaceChange}
                onRunBlockStack={handleRunBlockStack}
              />
            )}
          </div>
        )}

        {/* Stitch-Style Right-Edge Vertical Floating Tool Rail (All secondary icons organized & sorted together!) */}
        <aside
          aria-label="Workspace tools"
          className={`hidden lg:flex flex-col items-center gap-1 fixed right-3 top-1/2 -translate-y-1/2 z-40 rounded-full p-1.5 border shadow-xl backdrop-blur-md transition-colors ${
            isDark
              ? 'bg-[#1B1D24]/92 border-white/10 text-slate-300'
              : 'bg-white/95 border-slate-200 text-slate-600'
          }`}
        >
          {/* Help & Learning Group */}
          <button
            type="button"
            onClick={() => {
              setOwnerOpen(false);
              setBriefingOpen(true);
              gameAudio.play('click');
            }}
            aria-label="Mission instructions"
            title="Mission instructions"
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              briefingOpen
                ? isDark
                  ? 'bg-white text-slate-900'
                  : 'bg-slate-900 text-white'
                : isDark
                  ? 'hover:bg-white/10 hover:text-white'
                  : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          {allowHints && level.hints.length > 0 && (
            <button
              ref={hintTriggerRef}
              type="button"
              onClick={handleOpenHints}
              aria-label="Show hint"
              title={
                revealedHintCount > 0
                  ? `Show hint (${revealedHintCount}/${level.hints.length})`
                  : 'Show hint'
              }
              className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                hintModalOpen
                  ? 'bg-indigo-600 text-white'
                  : isDark
                    ? 'hover:bg-white/10 text-sky-300 hover:text-white'
                    : 'hover:bg-slate-100 text-sky-700 hover:text-slate-900'
              }`}
            >
              <Lightbulb className="w-4 h-4" />
              {revealedHintCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-indigo-600 text-white text-[9px] font-extrabold flex items-center justify-center"
                >
                  {revealedHintCount}
                </span>
              )}
            </button>
          )}

          <span className={`w-5 h-px my-0.5 ${isDark ? 'bg-white/12' : 'bg-slate-200'}`} />

          {/* Layout & Viewport Group */}
          <button
            type="button"
            onClick={() => {
              setFocusMode(false);
              setStageCollapsed((v) => !v);
              triggerLayoutRefresh();
              gameAudio.play('click');
            }}
            aria-label={stageCollapsed ? 'Show 3D stage' : 'Maximize coding workspace'}
            title={stageCollapsed ? 'Show 3D stage' : 'Hide 3D stage for wider workspace'}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              stageCollapsed
                ? 'bg-sky-600 text-white'
                : isDark
                  ? 'hover:bg-white/10 hover:text-white'
                  : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label="Fullscreen 3D view"
            title="Fullscreen 3D view"
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          <span className={`w-5 h-px my-0.5 ${isDark ? 'bg-white/12' : 'bg-slate-200'}`} />

          {/* Simulation Controls Group: Camera, Speed, Sound */}
          <button
            type="button"
            onClick={cycleCameraMode}
            aria-label={`Camera view: ${cameraMode}`}
            title={`Camera: ${cameraMode} (click to cycle)`}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              isDark ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Camera className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setSpeedMultiplier((s) => (s === 1 ? 2 : 1));
              gameAudio.play('click');
            }}
            aria-label={`Playback speed ${speedMultiplier}x`}
            title={`Speed: ${speedMultiplier}x`}
            className={`w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-black transition-colors cursor-pointer ${
              speedMultiplier === 2
                ? 'bg-sky-600 text-white'
                : isDark
                  ? 'hover:bg-white/10 hover:text-white'
                  : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {speedMultiplier}x
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute sound' : 'Mute sound'}
            title={muted ? 'Sound muted' : 'Sound on'}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              muted
                ? 'text-rose-500 hover:bg-rose-500/10'
                : isDark
                  ? 'hover:bg-white/10 hover:text-white'
                  : 'hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </aside>
      </div>

      {/* Accessible Centered Hint Modal (Replaces Layout-Shifting Inline Hint Box) */}
      {hintModalOpen && (
        <div
          className="fixed inset-0 z-[148] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="jb-hint-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeHintModal();
          }}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div
              className={`flex items-center justify-between px-5 py-3.5 border-b ${
                isDark ? 'border-slate-800' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <Lightbulb className="w-4 h-4 text-amber-500 shrink-0" />
                <h2 id="jb-hint-modal-title" className="text-sm sm:text-base font-extrabold">
                  Mission Hints ({revealedHintCount}/{level.hints.length})
                </h2>
              </div>
              <button
                ref={hintCloseBtnRef}
                type="button"
                onClick={closeHintModal}
                aria-label="Close hints"
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isDark
                    ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 max-h-[55vh] overflow-y-auto space-y-3">
              {level.hints.slice(0, Math.max(1, revealedHintCount)).map((hint, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-3.5 text-xs sm:text-sm leading-relaxed flex items-start gap-2.5 ${
                    isDark
                      ? 'bg-slate-800/75 border-slate-700 text-slate-200'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                      isDark
                        ? 'bg-sky-900 text-sky-300'
                        : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className="font-medium">{hint}</span>
                </div>
              ))}
            </div>

            <div
              className={`px-5 py-3.5 border-t flex items-center justify-between gap-2 ${
                isDark
                  ? 'border-slate-800 bg-slate-900/90'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              {revealedHintCount < level.hints.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setRevealedHintCount((c) => Math.min(level.hints.length, c + 1));
                    gameAudio.play('click');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                      : 'bg-white hover:bg-sky-50 border-sky-200 text-sky-700'
                  }`}
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>
                    Reveal Next Hint ({revealedHintCount + 1}/{level.hints.length})
                  </span>
                </button>
              ) : (
                <span
                  className={`text-[11px] font-semibold ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  All hints revealed
                </span>
              )}

              <button
                type="button"
                onClick={closeHintModal}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Smooth Animated Mission Briefing Overlay (Slides gently from top to center; disappears completely once dismissed) */}
      {briefingOpen && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="jb-mission-briefing-title"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setBriefingOpen(false);
          }}
        >
          <style>{`
            @keyframes jbBriefingSlideIn {
              0% {
                opacity: 0;
                transform: translateY(-34px) scale(0.97);
              }
              100% {
                opacity: 1;
                transform: translateY(0) scale(1);
              }
            }
            .jb-briefing-panel {
              animation: jbBriefingSlideIn 340ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
            }
            @media (prefers-reduced-motion: reduce) {
              .jb-briefing-panel {
                animation: none;
              }
            }
          `}</style>
          <div
            className={`jb-briefing-panel w-full max-w-lg rounded-3xl border shadow-2xl overflow-hidden ${
              isDark
                ? 'bg-[#121830] border-sky-400/30 text-slate-100'
                : 'bg-white border-sky-200/90 text-slate-900'
            }`}
          >
            {/* Playful Level-Map-Style Sky-to-Indigo Header Banner */}
            <div
              className="relative px-6 pt-5 pb-5 text-white overflow-hidden"
              style={{
                background: isDark
                  ? 'linear-gradient(135deg, #1E1B5E 0%, #1D4ED8 55%, #0284C7 100%)'
                  : 'linear-gradient(135deg, #2563EB 0%, #38BDF8 62%, #6366F1 100%)',
              }}
            >
              {/* Soft Decorative Sky Clouds & Stars */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full opacity-25"
                viewBox="0 0 500 120"
                preserveAspectRatio="none"
              >
                <circle cx="420" cy="24" r="2.6" fill="#FFFFFF" />
                <circle cx="365" cy="18" r="2" fill="#E0F2FE" />
                <circle cx="458" cy="48" r="2.2" fill="#FFFFFF" />
                <ellipse cx="430" cy="112" rx="95" ry="26" fill="#FFFFFF" />
                <ellipse cx="75" cy="116" rx="80" ry="22" fill="#FFFFFF" />
              </svg>

              <div className="relative flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-100">
                    World {level.worldNumber}
                    {level.chapterNumber ? ` · Chapter ${level.chapterNumber}` : ''} · Level{' '}
                    {level.levelNumber}
                  </div>
                  <h2
                    id="jb-mission-briefing-title"
                    className="text-xl sm:text-2xl font-black tracking-tight truncate text-white drop-shadow-xs"
                  >
                    {level.title}
                  </h2>
                </div>
                <button
                  ref={briefingCloseBtnRef}
                  type="button"
                  onClick={() => setBriefingOpen(false)}
                  aria-label="Close mission instructions"
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-white/18 hover:bg-white/30 text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Clean Unboxed Mission Objective & Inline Details */}
            <div className="px-6 py-5 space-y-4">
              <p
                className={`text-sm sm:text-base font-bold leading-relaxed ${
                  isDark ? 'text-slate-100' : 'text-slate-800'
                }`}
              >
                {level.objective}
              </p>

              {/* Inline Unboxed Mission Stats & Companion */}
              <div
                className={`flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-2 border-t text-xs sm:text-sm font-semibold ${
                  isDark ? 'border-white/10 text-slate-300' : 'border-slate-200/80 text-slate-600'
                }`}
              >
                <span>
                  <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                    {isTextCodingLevel ? 'Command Goal:' : 'Block Goal:'}
                  </span>{' '}
                  <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                    {level.maxBlocks} {isTextCodingLevel ? 'commands' : 'blocks'}
                  </strong>
                </span>
                <span>
                  <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>Step Limit:</span>{' '}
                  <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                    {level.maxSteps} steps
                  </strong>
                </span>
                <span className="inline-flex items-center gap-2">
                  <CompanionAvatarBadge heroId={effectiveHero} size="sm" />
                  <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                    {activeCompanionMeta.name}
                  </strong>
                </span>
              </div>

              {companionRestriction.restricted && companionRestriction.reason && (
                <p className={`text-xs font-medium ${isDark ? 'text-sky-300' : 'text-indigo-700'}`}>
                  {companionRestriction.reason}
                </p>
              )}

              {level.requiredBlocksExecuted && level.requiredBlocksExecuted.length > 0 && (
                <div className="space-y-1">
                  <div
                    className={`text-[10px] font-extrabold uppercase tracking-wider ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Required Blocks
                  </div>
                  <div
                    className={`text-xs font-bold leading-relaxed ${
                      isDark ? 'text-sky-300' : 'text-sky-800'
                    }`}
                  >
                    {level.requiredBlocksExecuted
                      .map((b) => b.replace(/_/g, ' '))
                      .join(' · ')}
                  </div>
                </div>
              )}
            </div>

            {/* Playful Footer Action */}
            <div
              className={`px-6 py-4 flex items-center justify-between gap-3 ${
                isDark ? 'bg-white/[0.03]' : 'bg-sky-50/55'
              }`}
            >
              <span className={`text-[11px] font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Tap <strong>?</strong> anytime to reopen this guide.
              </span>
              <button
                type="button"
                onClick={() => {
                  setBriefingOpen(false);
                  gameAudio.play('click');
                }}
                className="shrink-0 inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] text-white text-xs sm:text-sm font-black shadow-lg transition-all hover:scale-[1.03] active:scale-[0.98] cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start Mission</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shared 3D Character Selection Modal (Opened from Account Dropdown -> Change Character) */}
      <CharacterSelectionModal
        open={characterModalOpen}
        onClose={() => setCharacterModalOpen(false)}
        selectedHero={heroStyle}
        onSelectHero={handleHeroSelect}
        level={level}
        isDark={isDark}
      />

      {/* Redesigned Mission Completion Modal (Curved Flying Stars + Synchronized Sparkle Audio + Progressive Code Reveal + Replay Mode + Arcade Bonus Unlock) */}
      {showVictoryModal && lastResult?.passed && (
        <MissionCompletionModal
          open={showVictoryModal}
          level={level}
          result={lastResult}
          compiledAst={compiledAst}
          isDark={isDark}
          isAdminPreview={isAdminPreview}
          isUpdatedLevelReplay={isUpdatedLevelReplay}
          verifyingServer={verifyingServer}
          xpEarnedBanner={xpEarnedBanner}
          serverError={serverError}
          shouldRevealCode={shouldRevealCodeOnComplete}
          nextLevelLabel={nextLevelLabel}
          unlockedBonusStage={
            mode === 'playground' || mode === 'preview'
              ? getArcadeBonusStageForMilestone(
                  typeof level.globalLevelNumber === 'number' && level.globalLevelNumber > 0
                    ? level.globalLevelNumber
                    : (Math.max(1, level.worldNumber) - 1) * 300 + Math.max(1, level.levelNumber)
                )
              : null
          }
          onPlayBonusStage={onPlayBonusStage}
          onReplay={handleReset}
          onNextLevel={onNextLevel}
          onClose={() => setShowVictoryModal(false)}
        />
      )}
    </div>
  );
};


