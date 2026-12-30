import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  CheckCircle2,
  XCircle,
  Loader2,
  Download,
  Save,
  Send,
  History,
  AlertCircle,
  Code2,
  Play,
  RotateCcw,
  Gamepad2,
  ShieldCheck,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import CodingLabEditorHost from './CodingLabEditorHost';
import { MazeScene3D } from './game/MazeScene3D';
import { BlocklyWorkspacePanel } from './game/BlocklyWorkspacePanel';
import type { CodingLabSubmissionRecord } from '../../types/codingLab';
import type {
  CodingLabLevelDefinition,
  ExecutionStep,
  HeroStyleId,
} from '../../../api/_lib/coding-lab-game/types';
import {
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
} from '../../../api/_lib/coding-lab-game/interpreter';
import { generatePythonLikeCodeFromAst } from '../../../api/_lib/coding-lab-game/codeTranspiler';
import { useTheme } from '../../contexts/ThemeContext';
import { CodeSurface } from './code-surface/CodeSurface';
import {
  downloadSubmittedCodingLabSb3,
  loadCodingLabSubmissionForReview,
  saveCodingLabTutorGrade,
} from '../../services/codingLab/CodingLabSubmissionService';

interface CodingLabSubmissionReviewModalProps {
  open: boolean;
  assessmentId: string;
  assessmentTitle: string;
  attempt: any;
  maxScore: number;
  canGrade?: boolean;
  actorName?: string;
  actorRole?: string;
  onClose: () => void;
  onGraded?: () => void;
}

export const CodingLabSubmissionReviewModal: React.FC<CodingLabSubmissionReviewModalProps> = ({
  open,
  assessmentId,
  assessmentTitle,
  attempt,
  maxScore,
  canGrade = true,
  actorName,
  actorRole,
  onClose,
  onGraded,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submission, setSubmission] = useState<CodingLabSubmissionRecord | null>(null);
  const [gameSubmission, setGameSubmission] = useState<any | null>(null);
  const [sb3Buffer, setSb3Buffer] = useState<ArrayBuffer | null>(null);

  const { isDark } = useTheme();

  // 3D Replay playback state for game-v2 submissions
  const [replayStepIdx, setReplayStepIdx] = useState(-1);
  const [replaying, setReplaying] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'blocks' | 'code'>('blocks');
  const replayTimerRef = useRef<number | null>(null);

  const [manualScoreInput, setManualScoreInput] = useState<string>('');
  const [finalScoreInput, setFinalScoreInput] = useState<string>('');
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [tutorFeedback, setTutorFeedback] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');

  const isGameV2 = Boolean(
    attempt &&
      (attempt.engineVersion === 'game-v2' ||
        attempt.codingLabSubmissionCollection === 'codingLabGameSubmissions' ||
        String(attempt.codingLabSubmissionId || '').startsWith('clgsub_'))
  );

  useEffect(() => {
    if (!open || !attempt) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError('');
      setSaveNotice('');
      setReplayStepIdx(-1);
      setReplaying(false);

      try {
        if (isGameV2) {
          const subId = attempt.codingLabSubmissionId || `clgsub_${attempt.id}`;
          const snap = await getDoc(doc(db, 'codingLabGameSubmissions', subId));
          if (cancelled) return;
          if (!snap.exists()) {
            setGameSubmission(null);
            setError('Submitted 3D Coding Lab record was not found.');
          } else {
            const data = { id: snap.id, ...snap.data() } as any;
            setGameSubmission(data);
            setInspectorTab(
              typeof data.sourceCode === 'string' && data.sourceCode.trim().length > 0
                ? 'code'
                : 'blocks'
            );
            const initFinal = data.finalScore ?? attempt.score ?? data.automaticScore ?? '';
            setManualScoreInput(
              data.manualScore !== null && data.manualScore !== undefined
                ? String(data.manualScore)
                : initFinal !== ''
                ? String(initFinal)
                : ''
            );
            setFinalScoreInput(initFinal !== '' ? String(initFinal) : '');
            setTutorFeedback(data.tutorFeedback || attempt.tutorFeedback || attempt.feedback || '');
          }
        } else {
          const res = await loadCodingLabSubmissionForReview({
            submissionId: attempt.codingLabSubmissionId || `clsub_${attempt.id}`,
            attemptId: attempt.id,
            projectId: attempt.codingLabProjectId,
          });
          if (cancelled) return;
          setSubmission(res.submission);
          setSb3Buffer(res.sb3Buffer);
          const sub = res.submission;
          const initFinal =
            sub?.finalScore ?? attempt.score ?? sub?.automaticScore ?? '';
          setManualScoreInput(
            sub?.manualScore !== null && sub?.manualScore !== undefined
              ? String(sub.manualScore)
              : initFinal !== ''
              ? String(initFinal)
              : ''
          );
          setFinalScoreInput(initFinal !== '' ? String(initFinal) : '');
          setTutorFeedback(sub?.tutorFeedback || attempt.tutorFeedback || attempt.feedback || '');
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to load submitted Coding Lab project.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    };
  }, [open, attempt, isGameV2]);

  const replayLevel: CodingLabLevelDefinition | null =
    gameSubmission?.challengeSnapshot || null;

  const replayExecution = useMemo(() => {
    if (!replayLevel || !gameSubmission?.workspaceJson) return null;
    try {
      const ast = compileBlocklyWorkspaceToAst(
        gameSubmission.workspaceJson,
        replayLevel.allowedBlocks
      );
      return executeCodingLabProgram(replayLevel, ast);
    } catch {
      return null;
    }
  }, [replayLevel, gameSubmission]);

  const currentReplayStep: ExecutionStep | null = useMemo(() => {
    if (!replayExecution || replayStepIdx < 0) return null;
    return replayExecution.trace[Math.min(replayStepIdx, replayExecution.trace.length - 1)] || null;
  }, [replayExecution, replayStepIdx]);

  const generatedReviewCode = useMemo(() => {
    if (!replayLevel || !gameSubmission?.workspaceJson) return null;
    try {
      const ast = compileBlocklyWorkspaceToAst(
        gameSubmission.workspaceJson,
        replayLevel.allowedBlocks
      );
      return generatePythonLikeCodeFromAst(ast);
    } catch {
      return null;
    }
  }, [replayLevel, gameSubmission]);

  const reviewCodeText = useMemo(() => {
    if (typeof gameSubmission?.sourceCode === 'string' && gameSubmission.sourceCode.trim()) {
      return gameSubmission.sourceCode;
    }
    return generatedReviewCode?.code || '# No source code generated for this submission.';
  }, [gameSubmission?.sourceCode, generatedReviewCode]);

  const highlightedCodeLines = useMemo(() => {
    if (!currentReplayStep?.blockId || !generatedReviewCode?.lines) return [];
    return generatedReviewCode.lines
      .filter((line) => line.blockId === currentReplayStep.blockId)
      .map((line) => line.lineNumber);
  }, [currentReplayStep?.blockId, generatedReviewCode]);

  const replayCollectedIds = useMemo(() => {
    if (!replayExecution || replayStepIdx < 0) return [] as string[];
    return replayExecution.trace
      .slice(0, replayStepIdx + 1)
      .map((s) => s.collectedId)
      .filter((id): id is string => Boolean(id));
  }, [replayExecution, replayStepIdx]);

  const replayOpenedDoorIds = useMemo(() => {
    if (!replayExecution || replayStepIdx < 0) return [] as string[];
    return replayExecution.trace
      .slice(0, replayStepIdx + 1)
      .map((s) => s.openedDoorId)
      .filter((id): id is string => Boolean(id));
  }, [replayExecution, replayStepIdx]);

  const replayActivatedSwitchIds = useMemo(() => {
    if (!replayExecution || replayStepIdx < 0) return [] as string[];
    return replayExecution.trace
      .slice(0, replayStepIdx + 1)
      .map((s) => s.activatedSwitchId)
      .filter((id): id is string => Boolean(id));
  }, [replayExecution, replayStepIdx]);

  const startReplay = () => {
    if (!replayExecution || replayExecution.trace.length === 0) return;
    if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    setReplayStepIdx(0);
    setReplaying(true);
    let idx = 0;
    replayTimerRef.current = window.setInterval(() => {
      idx += 1;
      if (idx >= replayExecution.trace.length) {
        if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
        replayTimerRef.current = null;
        setReplaying(false);
        return;
      }
      setReplayStepIdx(idx);
    }, 360);
  };

  const resetReplay = () => {
    if (replayTimerRef.current) {
      window.clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setReplaying(false);
    setReplayStepIdx(-1);
  };

  if (!open || !attempt) return null;

  const activeSub = isGameV2 ? gameSubmission : submission;
  const effectiveMax = Number(activeSub?.maxScore || maxScore || attempt.maxScore || 100);
  const criteriaResults = activeSub?.criterionResults || attempt.codingLabCriterionResults || [];

  const handleSaveGrade = async (releaseResult: boolean) => {
    const parsedFinal = Number(finalScoreInput);
    if (!Number.isFinite(parsedFinal) || parsedFinal < 0 || parsedFinal > effectiveMax) {
      setError(`Enter a valid final score between 0 and ${effectiveMax}.`);
      return;
    }

    setSaving(true);
    setError('');
    setSaveNotice('');
    try {
      const parsedManual =
        manualScoreInput.trim() !== '' && Number.isFinite(Number(manualScoreInput))
          ? Number(manualScoreInput)
          : parsedFinal;

      const defaultSubId = isGameV2 ? `clgsub_${attempt.id}` : `clsub_${attempt.id}`;
      await saveCodingLabTutorGrade({
        submissionId: activeSub?.id || attempt.codingLabSubmissionId || defaultSubId,
        assessmentId,
        attemptId: attempt.id,
        manualScore: parsedManual,
        finalScore: parsedFinal,
        maxScore: effectiveMax,
        tutorFeedback,
        overrideReason: overrideReason.trim(),
        releaseResult,
        actorName,
        actorRole,
      });

      setSaveNotice(
        releaseResult
          ? 'Grade saved and released to learner.'
          : 'Grade saved (pending release).'
      );
      setOverrideReason('');
      onGraded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save Coding Lab grade.');
    } finally {
      setSaving(false);
    }
  };

  const executedBlocksTotal = Object.values(
    (gameSubmission?.executionSummary?.blocksExecuted || {}) as Record<string, number>
  ).reduce((s, n) => s + Number(n || 0), 0);

  return (
    <div
      className="fixed inset-0 z-[105] bg-slate-100 dark:bg-slate-950 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
    >
      {/* Top Review Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#1E293B] text-white flex items-center justify-center shrink-0">
            {isGameV2 ? <Gamepad2 size={18} /> : <Code2 size={18} />}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
              Coding Lab Review — {attempt.studentName || activeSub?.learnerName || 'Learner'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {assessmentTitle} • {isGameV2 ? '3D Game Engine v2 Immutable Snapshot' : 'Legacy Scratch 3 Immutable Snapshot'} (Read-Only)
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isGameV2 && sb3Buffer && (
            <button
              type="button"
              onClick={() =>
                void downloadSubmittedCodingLabSb3({
                  sb3Buffer,
                  learnerName: attempt.studentName || submission?.learnerName,
                  assessmentTitle,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download size={14} />
              Download .sb3
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
          >
            <X size={14} />
            Close Review
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Left: Read-Only Interactive Inspector */}
        <div className="lg:col-span-8 xl:col-span-9 min-h-[420px] h-full p-2 overflow-hidden flex flex-col gap-2">
          {loading ? (
            <div className="w-full h-full flex flex-col items-center justify-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 gap-3">
              <Loader2 size={28} className="animate-spin text-[#B91C1C]" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                {isGameV2
                  ? 'Loading 3D mission snapshot and Blockly solution...'
                  : 'Reconstructing submitted Scratch project...'}
              </p>
            </div>
          ) : isGameV2 && replayLevel && gameSubmission ? (
            <div className="w-full h-full grid grid-cols-1 xl:grid-cols-12 gap-2.5 min-h-0">
              {/* 3D Replay Viewport */}
              <div className="xl:col-span-6 h-full min-h-[280px] flex flex-col rounded-2xl overflow-hidden border-2 border-sky-100 bg-white shadow-sm">
                <div className="flex items-center justify-between px-3.5 py-2 bg-sky-50/80 border-b border-sky-100 text-xs text-slate-800">
                  <span className="font-extrabold truncate">
                    3D Execution Replay — {replayLevel.title}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={replaying || !replayExecution?.trace.length}
                      onClick={startReplay}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold disabled:opacity-50 cursor-pointer"
                    >
                      <Play size={12} /> {replaying ? 'Replaying…' : 'Replay Run'}
                    </button>
                    <button
                      type="button"
                      onClick={resetReplay}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold cursor-pointer"
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                  </div>
                </div>
                <div className="flex-1 min-h-0 relative">
                  <MazeScene3D
                    level={replayLevel}
                    heroStyle={(gameSubmission.selectedHero || replayLevel.defaultHero || 'explorer_bot') as HeroStyleId}
                    liveState={{
                      x: currentReplayStep ? currentReplayStep.x : replayLevel.start.x,
                      y: currentReplayStep ? currentReplayStep.y : replayLevel.start.y,
                      dir: currentReplayStep ? currentReplayStep.dir : replayLevel.start.dir,
                      isJumping: currentReplayStep?.action === 'jump',
                      isColliding:
                        currentReplayStep?.action === 'collision' ||
                        currentReplayStep?.action === 'hazard',
                      collectedIds: replayCollectedIds,
                      openedDoorIds: replayOpenedDoorIds,
                      activatedSwitchIds: replayActivatedSwitchIds,
                      bridgesActive: replayActivatedSwitchIds.length > 0,
                      goalReached: currentReplayStep?.action === 'goal_reached',
                    }}
                    compact
                  />
                </div>
              </div>

              {/* Read-Only Blockly & VS Code Solution */}
              <div className="xl:col-span-6 h-full min-h-[280px] rounded-2xl overflow-hidden border border-sky-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm flex flex-col">
                <div className="px-3.5 py-2 bg-sky-50/80 dark:bg-slate-900 border-b border-sky-100 dark:border-slate-800 text-xs font-extrabold text-slate-800 dark:text-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setInspectorTab('blocks')}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        inspectorTab === 'blocks'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      Blocks
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectorTab('code')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        inspectorTab === 'code'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Code2 size={13} />
                      <span>Code View</span>
                    </button>
                  </div>
                  <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                    {executedBlocksTotal} runs · {gameSubmission.executionSummary?.totalBlocks ?? 0} placed
                  </span>
                </div>
                <div className="flex-1 min-h-0 flex flex-col">
                  {inspectorTab === 'code' ? (
                    <CodeSurface
                      mode="view"
                      language="python-lab"
                      value={reviewCodeText}
                      isDark={isDark}
                      filename={`${replayLevel.id || 'submission'}.py`}
                      languageLabel="Python-style"
                      showWindowChrome
                      showLineNumbers
                      showCopyButton
                      highlightedLines={highlightedCodeLines}
                      className="flex-1 min-h-0 rounded-none border-0 shadow-none"
                    />
                  ) : (
                    <BlocklyWorkspacePanel
                      levelId={replayLevel.id}
                      allowedBlocks={replayLevel.allowedBlocks}
                      maxBlocks={replayLevel.maxBlocks}
                      usedBlocks={Number(gameSubmission.executionSummary?.totalBlocks ?? 0)}
                      initialWorkspace={gameSubmission.workspaceJson}
                      highlightedBlockId={currentReplayStep?.blockId || null}
                      readOnly
                    />
                  )}
                </div>
              </div>
            </div>
          ) : !isGameV2 && sb3Buffer ? (
            <CodingLabEditorHost
              mode="assessment"
              readOnly
              initialTitle={`${attempt.studentName || 'Learner'} — ${assessmentTitle}`}
              initialSb3Buffer={sb3Buffer}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center gap-2">
              <AlertCircle size={26} className="text-sky-600" />
              <p className="text-sm font-semibold text-slate-800 dark:text-white">
                Submission Snapshot Unavailable
              </p>
              <p className="text-xs text-slate-500 max-w-md">
                {error || 'No saved Coding Lab payload was found for this attempt.'}
              </p>
            </div>
          )}
        </div>

        {/* Right: Automatic Breakdown + Manual Grading / Override Panel */}
        <aside className="lg:col-span-4 xl:col-span-3 h-full overflow-y-auto bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 p-4 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200">
              {error}
            </div>
          )}
          {saveNotice && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 font-medium">
              {saveNotice}
            </div>
          )}

          {/* Game v2 Execution Metrics */}
          {isGameV2 && gameSubmission?.executionSummary && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div
                    className={`text-sm font-bold ${
                      gameSubmission.executionSummary.passed
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {gameSubmission.executionSummary.passed ? 'PASSED' : 'INCOMPLETE'}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Mission</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {gameSubmission.executionSummary.stepCount} steps
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Execution</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {gameSubmission.executionSummary.blocksExecuted} / {gameSubmission.executionSummary.blocksPresent}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Blocks Run</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {gameSubmission.executionSummary.collisions ?? 0}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Collisions</div>
                </div>
              </div>
              {gameSubmission.integrityHash && (
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate px-1">
                  <ShieldCheck size={12} className="text-emerald-600 shrink-0" />
                  SHA-256: {String(gameSubmission.integrityHash).slice(0, 16)}…
                </div>
              )}
            </div>
          )}

          {/* Legacy Scratch Structural Metrics */}
          {!isGameV2 && submission?.summaryMetrics && (
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                  {submission.summaryMetrics.totalBlocks}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Blocks</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                  {submission.summaryMetrics.spriteCount}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Sprites</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                  {submission.summaryMetrics.variableCount}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Variables</div>
              </div>
            </div>
          )}

          {/* Automatic Grading Breakdown */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {isGameV2 ? 'Server Execution Rubric' : 'Structural Auto-Grading'}
              </h3>
              {activeSub?.automaticScore !== null && activeSub?.automaticScore !== undefined && (
                <span className="text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                  {activeSub.automaticScore} / {activeSub.maxAutomaticScore || effectiveMax}
                </span>
              )}
            </div>

            {criteriaResults.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No automatic rubric criteria were configured for this task (manual grading).
              </p>
            ) : (
              <div className="space-y-2">
                {criteriaResults.map((r: any, idx: number) => (
                  <div
                    key={r.criterionId || idx}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-start gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {r.passed ? (
                          <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle size={14} className="text-red-500 shrink-0 mt-0.5" />
                        )}
                        {r.label}
                      </span>
                      <span className="text-xs font-bold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                        {r.awardedMarks}/{r.maxMarks}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 pl-5">
                      {r.feedback}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manual Grading & Override Form */}
          {canGrade && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Tutor Grading &amp; Override
              </h3>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Manual Marks
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={effectiveMax}
                    step={0.5}
                    value={manualScoreInput}
                    onChange={(e) => {
                      setManualScoreInput(e.target.value);
                      if (activeSub?.gradingMethod === 'manual') {
                        setFinalScoreInput(e.target.value);
                      } else if (
                        activeSub?.gradingMethod === 'hybrid' &&
                        activeSub.automaticScore !== null
                      ) {
                        const combined = Math.min(
                          effectiveMax,
                          Number(activeSub.automaticScore || 0) + (Number(e.target.value) || 0)
                        );
                        setFinalScoreInput(String(Number(combined.toFixed(2))));
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm font-semibold text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Final Score (/{effectiveMax})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={effectiveMax}
                    step={0.5}
                    value={finalScoreInput}
                    onChange={(e) => setFinalScoreInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Override / Grading Note (stored in audit history)
                </label>
                <input
                  type="text"
                  placeholder="Optional reason for manual adjustment"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tutor Feedback for Learner
                </label>
                <textarea
                  rows={3}
                  value={tutorFeedback}
                  onChange={(e) => setTutorFeedback(e.target.value)}
                  placeholder="Write constructive feedback about the learner's logic, efficiency, and problem solving..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveGrade(false)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Save Grade (Draft)
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveGrade(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  Save &amp; Release Result
                </button>
              </div>
            </div>
          )}

          {/* Grade Override Audit Trail */}
          {Array.isArray(activeSub?.gradeOverrides) && activeSub.gradeOverrides.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <History size={13} />
                Grading Audit History
              </div>
              <div className="space-y-1.5">
                {activeSub.gradeOverrides.map((ov: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-600 dark:text-slate-300"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      {ov.actorName} ({ov.actorRole}): {ov.previousScore ?? '—'} → {ov.newScore}
                    </div>
                    {ov.reason && <div className="text-slate-500 dark:text-slate-400">{ov.reason}</div>}
                    <div className="text-[10px] text-slate-400">
                      {new Date(ov.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};

export default CodingLabSubmissionReviewModal;
