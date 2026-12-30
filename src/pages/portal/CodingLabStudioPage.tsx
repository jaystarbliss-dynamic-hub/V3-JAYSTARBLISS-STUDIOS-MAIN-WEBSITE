import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { LearningOperationsWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Code2,
  Copy,
  Eye,
  FileCheck2,
  Gamepad2,
  Grid3X3,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Save,
  Send,
  Star,
  Trash2,
  Trophy,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_CHALLENGE_TEMPLATES,
  CODING_LAB_WORLDS,
  CORE_HANDCRAFTED_CODING_LAB_LEVELS,
  validateBulkLevelsImport,
} from '../../../api/_lib/coding-lab-game/curriculum';
import {
  compileBlocklyWorkspaceToAst,
  executeCodingLabProgram,
  SUPPORTED_BLOCK_TYPES,
  validateChallengeDefinition,
} from '../../../api/_lib/coding-lab-game/interpreter';
import type {
  CardinalDirection,
  CodingLabBlockType,
  CodingLabLearningPath,
  CodingLabLevelDefinition,
  ExecutionStep,
  HeroStyleId,
  MazeLevelObject,
  MazeTileType,
  WorldThemeId,
} from '../../../api/_lib/coding-lab-game/types';
import {
  assignStudioChallengeToLearners,
  bulkImportCurriculumLevels,
  checkCurrentUserCodingStudioAccess,
  fetchStudioLearnerSubmissions,
  fetchStudioResources,
  fetchTutorAssignedLearnersForStudio,
  saveStudioCustomChallenge,
  saveStudioLearningPath,
  type StudioAssignedLearner,
  type StudioLearnerSubmissionRecord,
} from '../../services/codingLab/CodingLabGameService';
import { CodingLabGamePlayer } from '../../components/coding-lab/game/CodingLabGamePlayer';
import { TutorCodingLabProgressPanel } from '../../components/coding-lab/TutorCodingLabProgressPanel';
import { AdminCodingLabAnalyticsPanel } from '../../components/coding-lab/AdminCodingLabAnalyticsPanel';
import { MazeScene3D } from '../../components/coding-lab/game/MazeScene3D';
import { BlocklyWorkspacePanel } from '../../components/coding-lab/game/BlocklyWorkspacePanel';
import { CodeSurface } from '../../components/coding-lab/code-surface/CodeSurface';
import { useTheme } from '../../contexts/ThemeContext';
import { generatePythonLikeCodeFromAst } from '../../../api/_lib/coding-lab-game/codeTranspiler';

import {
  arenaMazeImg,
  getIllustrationForLevel,
} from '../../lib/codingLabMedia';

type StudioTab = 'progress' | 'library' | 'builder' | 'paths' | 'submissions';
type PaintTool =
  | 'path'
  | 'wall'
  | 'water'
  | 'hazard'
  | 'bridge'
  | 'void'
  | 'start'
  | 'goal'
  | 'gem'
  | 'key'
  | 'door'
  | 'switch'
  | 'crate'
  | 'erase_object';

const ALL_BLOCKS_LIST = Array.from(SUPPORTED_BLOCK_TYPES);

function createBlankDraftChallenge(): CodingLabLevelDefinition {
  const width = 6;
  const height = 5;
  const tiles: MazeTileType[][] = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) =>
      y === 0 || y === height - 1 || x === 0 || x === width - 1 ? 'wall' : 'path'
    )
  );
  tiles[2][4] = 'goal';
  return {
    schemaVersion: 'game-v2',
    id: '',
    worldId: 'world-1',
    worldNumber: 1,
    levelNumber: 1,
    globalLevelNumber: 1,
    stageGroup: 'Custom Challenge',
    stageType: 'independent',
    masteryGroup: 'custom',
    gameType: 'maze_adventures',
    title: 'New Custom Maze Challenge',
    objective: 'Guide your hero to the goal beacon while avoiding walls.',
    difficulty: 'beginner',
    ageBands: ['primary_9_11', 'junior_12_14'],
    gradeBands: ['Primary 4-6', 'JSS 1-3'],
    learningObjective: 'Apply sequential thinking and efficient turns.',
    concepts: ['sequencing', 'turns'],
    theme: 'command_garden',
    defaultHero: 'explorer_bot',
    gridWidth: width,
    gridHeight: height,
    tiles,
    start: { x: 1, y: 2, dir: 'E' },
    goal: { x: 4, y: 2 },
    objects: [],
    allowedBlocks: ['move_forward', 'turn_left', 'turn_right', 'repeat_times'],
    requiredBlocksExecuted: [],
    maxBlocks: 10,
    maxSteps: 40,
    hints: ['Trace each turn from the hero’s point of view.'],
    xpReward: 50,
    prerequisites: [],
    masteryRequired: false,
    published: false,
    version: 1,
    isCustom: true,
  };
}

const TILE_VISUAL_CLASSES: Record<MazeTileType, string> = {
  void: 'bg-slate-200 border-slate-300 text-slate-500',
  path: 'bg-emerald-100 border-emerald-300 text-emerald-800',
  wall: 'bg-slate-600 border-slate-700 text-white',
  water: 'bg-sky-100 border-sky-300 text-sky-800',
  hazard: 'bg-rose-100 border-rose-300 text-rose-800',
  bridge: 'bg-amber-100 border-amber-300 text-amber-800',
  goal: 'bg-amber-300 border-amber-500 text-amber-950',
};

const CodingLabStudioPage: React.FC = () => {
  const { isDark } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const isAdminRoute = location.pathname.startsWith('/admin');
  const [searchParams] = useSearchParams();
  const initialTabParam = String(searchParams.get('tab') || '').toLowerCase();
  const resolvedInitialTab: StudioTab = (
    ['progress', 'library', 'builder', 'paths', 'submissions'].includes(initialTabParam)
      ? initialTabParam
      : 'progress'
  ) as StudioTab;
  const [activeTab, setActiveTab] = useState<StudioTab>(resolvedInitialTab);
  const [loading, setLoading] = useState(true);
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [hasStudioAccess, setHasStudioAccess] = useState(true);

  const [customChallenges, setCustomChallenges] = useState<CodingLabLevelDefinition[]>([]);
  const [learningPaths, setLearningPaths] = useState<CodingLabLearningPath[]>([]);
  const [studentProgress, setStudentProgress] = useState<any[]>([]);
  const [assignedLearners, setAssignedLearners] = useState<StudioAssignedLearner[]>([]);
  const [learnerSubmissions, setLearnerSubmissions] = useState<StudioLearnerSubmissionRecord[]>([]);
  const [statusToast, setStatusToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(
    null
  );

  // Builder state
  const [draft, setDraft] = useState<CodingLabLevelDefinition>(() => createBlankDraftChallenge());
  const [paintTool, setPaintTool] = useState<PaintTool>('path');
  const [startDir, setStartDir] = useState<CardinalDirection>('E');
  const [savingDraft, setSavingDraft] = useState(false);
  const [previewLevel, setPreviewLevel] = useState<CodingLabLevelDefinition | null>(null);

  // Assign to Learners modal state
  const [assignModalChallenge, setAssignModalChallenge] =
    useState<CodingLabLevelDefinition | null>(null);
  const [assignDeliveryType, setAssignDeliveryType] = useState<'ASSIGNMENT' | 'ASSESSMENT'>(
    'ASSIGNMENT'
  );
  const [selectedLearnerIds, setSelectedLearnerIds] = useState<string[]>([]);
  const [assignTitle, setAssignTitle] = useState('');
  const [assignInstructions, setAssignInstructions] = useState('');
  const [assignDueDate, setAssignDueDate] = useState('');
  const [assignMaxMarks, setAssignMaxMarks] = useState(100);
  const [assignDurationMins, setAssignDurationMins] = useState(30);
  const [assigningInFlight, setAssigningInFlight] = useState(false);

  // Submission Code & 3D Replay Inspector modal state
  const [inspectingSubmission, setInspectingSubmission] =
    useState<StudioLearnerSubmissionRecord | null>(null);
  const [inspectorProgramTab, setInspectorProgramTab] = useState<'blocks' | 'code'>('blocks');
  const [replayStepIdx, setReplayStepIdx] = useState(-1);
  const [replaying, setReplaying] = useState(false);
  const replayTimerRef = useRef<number | null>(null);

  // Learning Path builder state
  const [pathTitle, setPathTitle] = useState('');
  const [pathDesc, setPathDesc] = useState('');
  const [pathTargetClass, setPathTargetClass] = useState('');
  const [pathMasteryPct, setPathMasteryPct] = useState(80);
  const [pathChallengeIds, setPathChallengeIds] = useState<string[]>(['w1-l1', 'w1-l2']);
  const [savingPath, setSavingPath] = useState(false);

  // Admin Bulk Importer state
  const [showBulkImporter, setShowBulkImporter] = useState(false);
  const [bulkJsonText, setBulkJsonText] = useState('');
  const [bulkImporting, setBulkImporting] = useState(false);

  const userRole = String(sessionStorage.getItem('userRole') || 'staff').toLowerCase();
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const schoolId = String(sessionStorage.getItem('schoolId') || '');

  const resourcesLoadedRef = useRef(false);
  const submissionsLoadedRef = useRef(false);
  const learnersRef = useRef<StudioAssignedLearner[]>([]);

  const loadStudioResourcesLazy = async (includeProgressList = false) => {
    const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
    const res = await fetchStudioResources({
      uid,
      schoolId,
      isAdmin,
      includeProgressList,
    });
    setCustomChallenges(res.customChallenges);
    setLearningPaths(res.learningPaths);
    if (includeProgressList) {
      setStudentProgress(res.studentProgressList);
    }
    resourcesLoadedRef.current = true;
  };

  const loadSubmissionsLazy = async (learnersList: StudioAssignedLearner[]) => {
    const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
    const [subs, res] = await Promise.all([
      fetchStudioLearnerSubmissions({
        uid,
        isAdmin,
        assignedLearners: learnersList,
      }),
      fetchStudioResources({
        uid,
        schoolId,
        isAdmin,
        includeProgressList: true,
      }),
    ]);
    setLearnerSubmissions(subs);
    setStudentProgress(res.studentProgressList);
    if (!resourcesLoadedRef.current) {
      setCustomChallenges(res.customChallenges);
      setLearningPaths(res.learningPaths);
      resourcesLoadedRef.current = true;
    }
    submissionsLoadedRef.current = true;
  };

  const loadStudio = async (forceRefreshAll = false) => {
    setLoading(true);
    setCheckingAccess(true);
    try {
      const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
      // Fetch assigned learners ONCE and reuse them for access check (avoids double roster scan).
      const learners = await fetchTutorAssignedLearnersForStudio({ isAdmin });
      learnersRef.current = learners;
      setAssignedLearners(learners);

      const allowed = isAdmin
        ? true
        : await checkCurrentUserCodingStudioAccess(uid, learners);
      setHasStudioAccess(allowed);
      setCheckingAccess(false);

      if (!allowed) {
        setLoading(false);
        return;
      }

      if (forceRefreshAll) {
        resourcesLoadedRef.current = false;
        submissionsLoadedRef.current = false;
      }

      // Only fetch heavy library/submission collections when the active tab actually needs them.
      if (activeTab === 'submissions') {
        await loadSubmissionsLazy(learners);
      } else if (activeTab !== 'progress') {
        await loadStudioResourcesLazy(false);
      }
    } catch {
      // Non-fatal
    } finally {
      setCheckingAccess(false);
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStudio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hasStudioAccess || checkingAccess) return;
    if (activeTab === 'submissions' && !submissionsLoadedRef.current) {
      void loadSubmissionsLazy(learnersRef.current);
    } else if (
      (activeTab === 'library' || activeTab === 'builder' || activeTab === 'paths') &&
      !resourcesLoadedRef.current
    ) {
      void loadStudioResourcesLazy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, hasStudioAccess, checkingAccess]);

  const solvability = useMemo(() => validateChallengeDefinition(draft), [draft]);

  const allSelectableChallenges = useMemo(
    () => [...customChallenges, ...CORE_HANDCRAFTED_CODING_LAB_LEVELS],
    [customChallenges]
  );

  const cloneIntoBuilder = (source: CodingLabLevelDefinition, labelPrefix = 'Copy of ') => {
    setDraft({
      ...JSON.parse(JSON.stringify(source)),
      id: '',
      title: `${labelPrefix}${source.title}`,
      isCustom: true,
      published: false,
      version: 1,
    });
    setStartDir(source.start.dir);
    setActiveTab('builder');
    setStatusToast({
      type: 'success',
      msg: 'Cloned into Visual 3D Builder! Customize it or click "Attach to Learners" anytime.',
    });
  };

  const editExistingCustom = (existing: CodingLabLevelDefinition) => {
    setDraft(JSON.parse(JSON.stringify(existing)));
    setStartDir(existing.start.dir);
    setActiveTab('builder');
  };

  const openAssignToLearnersModal = (challenge: CodingLabLevelDefinition) => {
    setAssignModalChallenge(JSON.parse(JSON.stringify(challenge)));
    setAssignTitle(challenge.title || 'Coding Lab 3D Mission');
    setAssignInstructions(
      challenge.objective || 'Solve the 3D Coding Lab mission and submit your program.'
    );
    setAssignDeliveryType('ASSIGNMENT');
    setSelectedLearnerIds(assignedLearners.map((l) => l.id));
  };

  const handleConfirmAssignToLearners = async () => {
    if (!assignModalChallenge) return;
    const chosenLearners = assignedLearners.filter((l) => selectedLearnerIds.includes(l.id));
    if (chosenLearners.length === 0) {
      setStatusToast({ type: 'error', msg: 'Please select at least one assigned learner.' });
      return;
    }

    setAssigningInFlight(true);
    setStatusToast(null);
    try {
      let targetChallenge = assignModalChallenge;
      // If the teacher customized a draft in builder that doesn't have an ID yet, save it first
      if (!targetChallenge.id) {
        const saved = await saveStudioCustomChallenge({
          challenge: { ...targetChallenge, schoolId },
          publish: true,
        }).catch(() => null);
        if (saved?.challenge) {
          targetChallenge = saved.challenge;
          setDraft(saved.challenge);
        }
      }

      const res = await assignStudioChallengeToLearners({
        challenge: targetChallenge,
        learners: chosenLearners,
        deliveryType: assignDeliveryType,
        title: assignTitle.trim() || targetChallenge.title,
        instructions: assignInstructions.trim() || targetChallenge.objective,
        dueDate: assignDueDate,
        maxMarks: assignMaxMarks,
        durationMinutes: assignDurationMins,
        allowHints: assignDeliveryType === 'ASSIGNMENT',
      });

      setAssignModalChallenge(null);
      setStatusToast({
        type: 'success',
        msg:
          res.deliveryType === 'ASSIGNMENT'
            ? `Attached "${assignTitle}" as an Assignment to ${res.assignedCount} assigned learner${res.assignedCount === 1 ? '' : 's'}! It is now live in their Assignments section.`
            : `Attached "${assignTitle}" as an Assessment to ${res.assignedCount} assigned learner${res.assignedCount === 1 ? '' : 's'}! It is now live in their Assessments section.`,
      });
      await loadStudio();
    } catch (err) {
      setStatusToast({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Could not attach challenge to learners.',
      });
    } finally {
      setAssigningInFlight(false);
    }
  };

  const handleResizeGrid = (newW: number, newH: number) => {
    setDraft((prev) => {
      const nextTiles: MazeTileType[][] = Array.from({ length: newH }, (_, y) =>
        Array.from({ length: newW }, (_, x) => prev.tiles[y]?.[x] ?? 'path')
      );
      const startX = Math.min(prev.start.x, newW - 1);
      const startY = Math.min(prev.start.y, newH - 1);
      const goalX = Math.min(prev.goal.x, newW - 1);
      const goalY = Math.min(prev.goal.y, newH - 1);
      nextTiles[goalY][goalX] = 'goal';
      const objects = prev.objects.filter((o) => o.x < newW && o.y < newH);
      return {
        ...prev,
        gridWidth: newW,
        gridHeight: newH,
        tiles: nextTiles,
        start: { ...prev.start, x: startX, y: startY },
        goal: { x: goalX, y: goalY },
        objects,
      };
    });
  };

  const handlePaintCell = (x: number, y: number) => {
    setDraft((prev) => {
      const tiles = prev.tiles.map((row) => [...row]);
      let objects = [...prev.objects];
      let start = { ...prev.start };
      let goal = { ...prev.goal };

      if (paintTool === 'start') {
        start = { x, y, dir: startDir };
        if (tiles[y][x] === 'wall' || tiles[y][x] === 'void') tiles[y][x] = 'path';
      } else if (paintTool === 'goal') {
        if (tiles[goal.y]?.[goal.x] === 'goal') tiles[goal.y][goal.x] = 'path';
        goal = { x, y };
        tiles[y][x] = 'goal';
      } else if (paintTool === 'erase_object') {
        objects = objects.filter((o) => !(o.x === x && o.y === y));
      } else if (
        paintTool === 'gem' ||
        paintTool === 'key' ||
        paintTool === 'door' ||
        paintTool === 'switch' ||
        paintTool === 'crate'
      ) {
        objects = objects.filter((o) => !(o.x === x && o.y === y));
        const newObj: MazeLevelObject = {
          id: `${paintTool}_${x}_${y}_${Date.now().toString(36).slice(-3)}`,
          type: paintTool,
          x,
          y,
          required: paintTool === 'gem',
          color: paintTool === 'key' ? 'gold' : paintTool === 'gem' ? 'cyan' : undefined,
        };
        objects.push(newObj);
        if (tiles[y][x] === 'wall' || tiles[y][x] === 'void') tiles[y][x] = 'path';
      } else {
        tiles[y][x] = paintTool;
      }

      return { ...prev, tiles, objects, start, goal };
    });
  };

  const toggleAllowedBlock = (blk: CodingLabBlockType) => {
    setDraft((prev) => {
      const exists = prev.allowedBlocks.includes(blk);
      const allowedBlocks = exists
        ? prev.allowedBlocks.filter((b) => b !== blk)
        : [...prev.allowedBlocks, blk];
      const requiredBlocksExecuted = (prev.requiredBlocksExecuted || []).filter((b) =>
        allowedBlocks.includes(b)
      );
      return { ...prev, allowedBlocks, requiredBlocksExecuted };
    });
  };

  const toggleRequiredBlock = (blk: CodingLabBlockType) => {
    setDraft((prev) => {
      const curr = prev.requiredBlocksExecuted || [];
      const exists = curr.includes(blk);
      const nextReq = exists ? curr.filter((b) => b !== blk) : [...curr, blk];
      const allowedBlocks = prev.allowedBlocks.includes(blk)
        ? prev.allowedBlocks
        : [...prev.allowedBlocks, blk];
      return { ...prev, allowedBlocks, requiredBlocksExecuted: nextReq };
    });
  };

  const handleSaveChallenge = async (publish: boolean) => {
    if (publish && (!solvability.valid || !solvability.solvable)) {
      setStatusToast({
        type: 'error',
        msg: 'Cannot publish an unsolvable challenge. Fix the maze or objects until solvability passes.',
      });
      return;
    }
    setSavingDraft(true);
    setStatusToast(null);
    try {
      const res = await saveStudioCustomChallenge({
        challenge: { ...draft, start: { ...draft.start, dir: startDir }, schoolId },
        publish,
      });
      setDraft(res.challenge);
      setStatusToast({
        type: 'success',
        msg: publish
          ? `Published "${res.challenge.title}" (v${res.version}).`
          : `Saved draft "${res.challenge.title}" (v${res.version}).`,
      });
      await loadStudio();
    } catch (err) {
      setStatusToast({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Failed to save challenge.',
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSaveLearningPath = async () => {
    if (!pathTitle.trim() || pathChallengeIds.length === 0) {
      setStatusToast({ type: 'error', msg: 'Provide a path title and at least one challenge.' });
      return;
    }
    setSavingPath(true);
    setStatusToast(null);
    try {
      const snapshots = pathChallengeIds
        .map((id) => allSelectableChallenges.find((c) => c.id === id))
        .filter(Boolean) as CodingLabLevelDefinition[];
      const concepts = Array.from(new Set(snapshots.flatMap((s) => s.concepts || [])));

      await saveStudioLearningPath({
        path: {
          title: pathTitle.trim(),
          description: pathDesc.trim() || 'Structured Coding Lab mission sequence.',
          concepts,
          challengeIds: pathChallengeIds,
          challengeSnapshots: snapshots,
          masteryThresholdPercent: pathMasteryPct,
          schoolId,
          targetClass: pathTargetClass.trim() || undefined,
          published: true,
        },
      });
      setPathTitle('');
      setPathDesc('');
      setStatusToast({ type: 'success', msg: 'Learning Path saved and published!' });
      await loadStudio();
    } catch (err) {
      setStatusToast({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Failed to save Learning Path.',
      });
    } finally {
      setSavingPath(false);
    }
  };

  const handleBulkImport = async () => {
    setBulkImporting(true);
    setStatusToast(null);
    try {
      const parsed = JSON.parse(bulkJsonText);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const check = validateBulkLevelsImport(list);
      const validIds = new Set(check.reports.filter((r) => r.valid).map((r) => r.id));
      const validLevels = list.filter((lvl: any) => validIds.has(String(lvl?.id || '').trim()));
      if (validLevels.length === 0) {
        const firstInvalid = check.reports.find((r) => !r.valid);
        setStatusToast({
          type: 'error',
          msg: `All ${check.invalidCount} levels failed validation: ${firstInvalid?.errors.join('; ') || 'Invalid level'}`,
        });
        setBulkImporting(false);
        return;
      }
      const res = await bulkImportCurriculumLevels({ levels: validLevels });
      setStatusToast({
        type: 'success',
        msg: `Imported ${res.importedCount} validated levels into the 3,000-level curriculum.`,
      });
      setShowBulkImporter(false);
      setBulkJsonText('');
    } catch (err) {
      setStatusToast({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Invalid JSON format.',
      });
    } finally {
      setBulkImporting(false);
    }
  };

  // 3D Execution Replay state for inspecting a student's submitted Blockly code in Studio
  const inspectedExecution = useMemo(() => {
    if (!inspectingSubmission?.challengeSnapshot || !inspectingSubmission.workspaceJson) {
      return null;
    }
    try {
      const ast = compileBlocklyWorkspaceToAst(
        inspectingSubmission.workspaceJson,
        inspectingSubmission.challengeSnapshot.allowedBlocks
      );
      return {
        ast,
        result: executeCodingLabProgram(inspectingSubmission.challengeSnapshot, ast),
      };
    } catch {
      return null;
    }
  }, [inspectingSubmission]);

  const currentReplayStep: ExecutionStep | null = useMemo(() => {
    if (!inspectedExecution?.result || replayStepIdx < 0) return null;
    return (
      inspectedExecution.result.trace[
        Math.min(replayStepIdx, inspectedExecution.result.trace.length - 1)
      ] || null
    );
  }, [inspectedExecution, replayStepIdx]);

  const inspectedGeneratedCode = useMemo(() => {
    if (!inspectedExecution?.ast) return null;
    try {
      return generatePythonLikeCodeFromAst(inspectedExecution.ast);
    } catch {
      return null;
    }
  }, [inspectedExecution]);

  const inspectedHighlightedLines = useMemo(() => {
    if (!currentReplayStep?.blockId || !inspectedGeneratedCode?.lines) return [];
    return inspectedGeneratedCode.lines
      .filter((line) => line.blockId === currentReplayStep.blockId)
      .map((line) => line.lineNumber);
  }, [currentReplayStep?.blockId, inspectedGeneratedCode]);

  const startInspectionReplay = () => {
    if (!inspectedExecution?.result || inspectedExecution.result.trace.length === 0) return;
    if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    setReplayStepIdx(0);
    setReplaying(true);
    let idx = 0;
    replayTimerRef.current = window.setInterval(() => {
      idx += 1;
      if (!inspectedExecution?.result || idx >= inspectedExecution.result.trace.length) {
        if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
        setReplaying(false);
        return;
      }
      setReplayStepIdx(idx);
    }, 340);
  };

  useEffect(() => {
    return () => {
      if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    };
  }, []);

  if (checkingAccess) {
    return (
      <div className="min-h-[60vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center gap-3 p-8">
        <Loader2 className="w-7 h-7 animate-spin text-[#B91C1C]" />
        <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
          Opening Coding Lab Studio...
        </p>
      </div>
    );
  }

  // Tutors without builder authoring access still get full Coding Lab access + Assigned Students Progress Monitor
  if (!hasStudioAccess && !isAdmin) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-12 rounded-xl overflow-hidden shrink-0 bg-slate-100 border border-slate-200">
              <img
                src={arenaMazeImg}
                alt="Coding Lab 3D World"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
                Coding Lab · Instructor View
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Coding Lab &amp; Student Progress
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Monitor your assigned students&rsquo; Coding Lab completion speed, retries, and
                progress, or enter the interactive 3D Coding Lab.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/coding-lab')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Enter Coding Lab</span>
          </button>
        </div>

        <TutorCodingLabProgressPanel
          isAdmin={false}
          initialAssignedLearners={assignedLearners}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isAdminRoute && <LearningOperationsWorkspaceNav />}
      {/* Clean Restrained Top Header + Aligned Action Buttons */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-20 h-16 rounded-xl overflow-hidden shrink-0 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <img
              src={arenaMazeImg}
              alt="Coding Studio 3D Diorama"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
              {isAdminRoute ? 'Coding Lab Studio' : 'Coding Lab & Instructor Studio'}
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Monitor Student Progress, Build 3D Missions &amp; Review Code
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              Track your assigned students&rsquo; completion speed and retries, customize 3D
              challenges, and review submitted Blockly code with 3D replay.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/coding-lab')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Gamepad2 className="w-4 h-4" />
            <span>Enter Coding Lab</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDraft(createBlankDraftChallenge());
              setActiveTab('builder');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New 3D Challenge</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowBulkImporter(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-300 dark:border-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Bulk Import</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Toast */}
      {statusToast && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-bold flex items-center justify-between gap-3 ${
            statusToast.type === 'success'
              ? 'bg-slate-50 border-slate-300 text-slate-900 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100'
              : 'bg-red-50 border-red-200 text-[#B91C1C] dark:bg-red-950/40 dark:border-red-900 dark:text-red-200'
          }`}
        >
          <span>{statusToast.msg}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            className="p-1 rounded-md hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clean Rectangular Studio Navigation Bar */}
      <nav className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          {
            id: 'progress',
            label: isAdmin
              ? 'System Analytics & All Users'
              : `Student Progress (${assignedLearners.length})`,
            icon: <BarChart3 className="w-4 h-4" />,
          },
          {
            id: 'library',
            label: 'Templates & Library',
            icon: <Layers className="w-4 h-4" />,
          },
          {
            id: 'builder',
            label: 'Visual 3D Builder',
            icon: <Grid3X3 className="w-4 h-4" />,
          },
          {
            id: 'paths',
            label: 'Learning Paths',
            icon: <RouteIcon className="w-4 h-4" />,
          },
          {
            id: 'submissions',
            label: `Submissions (${learnerSubmissions.length})`,
            icon: <FileCheck2 className="w-4 h-4" />,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as StudioTab)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'bg-[#B91C1C] text-white'
                : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

      {loading ? (
        <div className="py-14 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
          <span>Loading Coding Studio and assigned student progress...</span>
        </div>
      ) : (
        <div className="space-y-8">
          {/* =============================================================== */}
          {/* TAB 0: STUDENT PROGRESS MONITOR (CHARTS, SPEED & RETRIES)       */}
          {/* =============================================================== */}
          {activeTab === 'progress' &&
            (isAdmin ? (
              <AdminCodingLabAnalyticsPanel />
            ) : (
              <TutorCodingLabProgressPanel
                isAdmin={false}
                initialAssignedLearners={assignedLearners}
                compactHeader
              />
            ))}

          {/* =============================================================== */}
          {/* TAB 1: TEMPLATES & LIBRARY (WITH RELEVANT IMAGES & ASSIGN CTA)  */}
          {/* =============================================================== */}
          {activeTab === 'library' && (
            <div className="space-y-8">
              {/* Tutor Starter Templates with Relevant 3D Arena Artwork */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                      Tutor Starter Templates (Customize &amp; Assign to Learners)
                    </h2>
                    <p className="text-xs text-slate-600">
                      Customize any template in the 3D builder or attach it directly to your
                      assigned learners as an Assignment or Assessment.
                    </p>
                  </div>
                  <span className="text-xs font-bold text-sky-700 bg-sky-50 border border-sky-200 px-3 py-1 rounded-full">
                    {assignedLearners.length} Assigned Learner
                    {assignedLearners.length === 1 ? '' : 's'} Ready
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {CODING_LAB_CHALLENGE_TEMPLATES.map((tpl) => {
                    const sourceLevel = tpl.baseLevel || ALL_BUILTIN_CODING_LAB_LEVELS[0];
                    const thumbSrc = getIllustrationForLevel(sourceLevel);
                    return (
                      <div
                        key={tpl.id}
                        className="group rounded-3xl bg-white border border-sky-100 shadow-sm hover:shadow-md transition-all overflow-hidden flex flex-col justify-between"
                      >
                        <div>
                          {/* Relevant 3D Arena Artwork Thumbnail */}
                          <div className="relative h-36 bg-sky-50 overflow-hidden">
                            <img
                              src={thumbSrc}
                              alt={tpl.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                            />
                            <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 text-sky-700 text-[11px] font-extrabold shadow-xs">
                              {tpl.category}
                            </div>
                            <button
                              type="button"
                              onClick={() => setPreviewLevel(sourceLevel)}
                              className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/95 hover:bg-sky-600 text-sky-700 hover:text-white flex items-center justify-center shadow-xs transition-colors cursor-pointer"
                              title="Playtest 3D Preview"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="p-4 space-y-1.5">
                            <h3 className="text-sm font-extrabold text-slate-900">{tpl.name}</h3>
                            <p className="text-xs text-slate-600 leading-relaxed">{tpl.summary}</p>
                          </div>
                        </div>

                        <div className="px-4 pb-4 pt-1 flex flex-col gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => cloneIntoBuilder(sourceLevel, `${tpl.name}: `)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-extrabold transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Customize</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAssignToLearnersModal(sourceLevel)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold transition-colors cursor-pointer"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Assign</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Teacher's Saved Custom Challenges */}
              <section className="space-y-3">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Your Customized 3D Challenges ({customChallenges.length})
                </h2>
                {customChallenges.length === 0 ? (
                  <div className="rounded-3xl bg-white/90 border border-dashed border-sky-200 p-8 text-center space-y-2">
                    <p className="text-sm font-bold text-slate-700">
                      No custom challenges saved yet.
                    </p>
                    <p className="text-xs text-slate-500">
                      Click <strong>Customize</strong> on any starter template above to tailor a 3D
                      challenge for your learners.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {customChallenges.map((ch) => {
                      const thumbSrc = getIllustrationForLevel(ch);
                      return (
                        <div
                          key={ch.id}
                          className="rounded-3xl bg-white border border-sky-100 shadow-sm overflow-hidden flex flex-col justify-between"
                        >
                          <div>
                            <div className="relative h-32 bg-sky-50 overflow-hidden">
                              <img
                                src={thumbSrc}
                                alt={ch.title}
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 text-[11px] font-extrabold text-emerald-700 shadow-xs">
                                {ch.published ? 'PUBLISHED' : 'DRAFT'} · v{ch.version || 1}
                              </div>
                              <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[11px] font-bold">
                                {ch.gridWidth}×{ch.gridHeight}
                              </div>
                            </div>
                            <div className="p-4 space-y-1">
                              <h3 className="text-sm font-extrabold text-slate-900">{ch.title}</h3>
                              <p className="text-xs text-slate-600 line-clamp-2">{ch.objective}</p>
                            </div>
                          </div>
                          <div className="px-4 pb-4 pt-1 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => editExistingCustom(ch)}
                              className="flex-1 py-2 px-3 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-extrabold cursor-pointer"
                            >
                              Edit in 3D Builder
                            </button>
                            <button
                              type="button"
                              onClick={() => openAssignToLearnersModal(ch)}
                              className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-3 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Assign</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewLevel(ch)}
                              className="p-2 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer"
                              title="Preview 3D"
                            >
                              <Play className="w-4 h-4 fill-current" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Built-in 3,000-Level Curriculum Library Reference */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                    Built-In 3,000-Level Curriculum Library (300 Levels × 10 Worlds)
                  </h2>
                  <button
                    type="button"
                    onClick={() => navigate('/coding-lab')}
                    className="text-xs font-extrabold text-sky-700 hover:underline cursor-pointer"
                  >
                    Browse All 3,000 Levels in Coding Lab →
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {CORE_HANDCRAFTED_CODING_LAB_LEVELS.slice(0, 12).map((lvl) => (
                    <div
                      key={lvl.id}
                      className="rounded-3xl bg-white border border-sky-100 shadow-xs p-3.5 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={getIllustrationForLevel(lvl)}
                          alt={lvl.title}
                          className="w-14 h-12 rounded-2xl object-cover shrink-0 bg-sky-50"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-extrabold text-sky-600">
                            World {lvl.worldNumber} · Level {lvl.levelNumber}
                          </div>
                          <div className="text-xs font-extrabold text-slate-900 truncate">
                            {lvl.title}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => cloneIntoBuilder(lvl)}
                          className="flex-1 py-1.5 px-2.5 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-extrabold cursor-pointer"
                        >
                          Customize
                        </button>
                        <button
                          type="button"
                          onClick={() => openAssignToLearnersModal(lvl)}
                          className="flex-1 py-1.5 px-2.5 rounded-full bg-emerald-50 hover:bg-emerald-500 text-emerald-700 hover:text-white text-[11px] font-extrabold transition-colors cursor-pointer"
                        >
                          Assign
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewLevel(lvl)}
                          className="px-2.5 py-1.5 rounded-full bg-sky-600 text-white text-[11px] font-extrabold cursor-pointer"
                        >
                          Play
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: VISUAL 3D CHALLENGE BUILDER                              */}
          {/* =============================================================== */}
          {activeTab === 'builder' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Metadata & Grid Painter */}
              <div className="lg:col-span-7 space-y-5">
                <div className="rounded-3xl bg-white border border-sky-100 shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-extrabold text-slate-900">
                      Challenge Setup &amp; Prompt
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        openAssignToLearnersModal({
                          ...draft,
                          start: { ...draft.start, dir: startDir },
                        })
                      }
                      disabled={!solvability.valid || !solvability.solvable}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Attach to Assigned Learners</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        Challenge Title
                      </label>
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                        className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-sm font-semibold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        3D World Theme
                      </label>
                      <select
                        value={draft.theme}
                        onChange={(e) =>
                          setDraft({ ...draft, theme: e.target.value as WorldThemeId })
                        }
                        className="w-full rounded-2xl border border-sky-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900"
                      >
                        {CODING_LAB_WORLDS.map((w) => (
                          <option key={w.theme} value={w.theme}>
                            World {w.worldNumber}: {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      Student Objective / Instructions
                    </label>
                    <textarea
                      rows={2}
                      value={draft.objective}
                      onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
                      className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-sm text-slate-800"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        Default Hero
                      </label>
                      <select
                        value={draft.defaultHero}
                        onChange={(e) =>
                          setDraft({ ...draft, defaultHero: e.target.value as HeroStyleId })
                        }
                        className="w-full rounded-2xl border border-sky-200 bg-white px-2.5 py-2 text-xs font-semibold"
                      >
                        <option value="explorer_bot">Explorer Bot</option>
                        <option value="autonomous_rover">Solar Rover</option>
                        <option value="hover_drone">Hover Drone</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        Grid Size
                      </label>
                      <select
                        value={`${draft.gridWidth}x${draft.gridHeight}`}
                        onChange={(e) => {
                          const [w, h] = e.target.value.split('x').map(Number);
                          handleResizeGrid(w, h);
                        }}
                        className="w-full rounded-2xl border border-sky-200 bg-white px-2.5 py-2 text-xs font-semibold"
                      >
                        <option value="5x5">5 × 5</option>
                        <option value="6x5">6 × 5</option>
                        <option value="7x6">7 × 6</option>
                        <option value="8x7">8 × 7</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        Max Blocks
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        value={draft.maxBlocks}
                        onChange={(e) =>
                          setDraft({ ...draft, maxBlocks: Math.max(1, Number(e.target.value) || 8) })
                        }
                        className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-2.5 py-2 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-extrabold text-slate-700 mb-1">
                        Max Steps
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        value={draft.maxSteps}
                        onChange={(e) =>
                          setDraft({ ...draft, maxSteps: Math.max(5, Number(e.target.value) || 40) })
                        }
                        className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-2.5 py-2 text-xs font-bold"
                      />
                    </div>
                  </div>
                </div>

                {/* Interactive Pastel Tile & Object Painter */}
                <div className="rounded-3xl bg-white border border-sky-100 shadow-sm p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Visual 3D Map Designer (Click Tiles to Paint)
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-500 font-bold">Start Facing:</span>
                      {(['N', 'E', 'S', 'W'] as CardinalDirection[]).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            setStartDir(d);
                            setDraft((prev) => ({ ...prev, start: { ...prev.start, dir: d } }));
                          }}
                          className={`px-2.5 py-1 rounded-full font-extrabold cursor-pointer ${
                            startDir === d
                              ? 'bg-sky-600 text-white'
                              : 'bg-sky-50 text-sky-700 hover:bg-sky-100'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Paint Brush Palette */}
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['path', 'Path'],
                        ['wall', 'Wall'],
                        ['water', 'Water'],
                        ['hazard', 'Laser'],
                        ['bridge', 'Bridge'],
                        ['void', 'Void'],
                        ['start', 'Start Hero'],
                        ['goal', 'Goal Beacon'],
                        ['gem', 'Crystal'],
                        ['key', 'Gold Key'],
                        ['door', 'Locked Door'],
                        ['switch', 'Switch'],
                        ['crate', 'Crate'],
                        ['erase_object', 'Erase Item'],
                      ] as Array<[PaintTool, string]>
                    ).map(([tool, label]) => (
                      <button
                        key={tool}
                        type="button"
                        onClick={() => setPaintTool(tool)}
                        className={`px-3 py-1.5 rounded-full text-xs font-extrabold transition-colors cursor-pointer ${
                          paintTool === tool
                            ? 'bg-sky-600 text-white shadow-2xs'
                            : 'bg-sky-50 text-sky-800 hover:bg-sky-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Interactive Grid */}
                  <div
                    className="grid gap-1.5 max-w-xl p-3 rounded-2xl bg-[#EEF7FF] border border-sky-100"
                    style={{ gridTemplateColumns: `repeat(${draft.gridWidth}, minmax(0, 1fr))` }}
                  >
                    {draft.tiles.map((row, y) =>
                      row.map((tile, x) => {
                        const isStart = draft.start.x === x && draft.start.y === y;
                        const isGoal = draft.goal.x === x && draft.goal.y === y;
                        const obj = draft.objects.find((o) => o.x === x && o.y === y);
                        return (
                          <button
                            key={`${x}-${y}`}
                            type="button"
                            onClick={() => handlePaintCell(x, y)}
                            className={`aspect-square rounded-xl border text-[10px] font-extrabold flex flex-col items-center justify-center transition-transform active:scale-95 cursor-pointer ${TILE_VISUAL_CLASSES[tile]}`}
                            title={`(${x},${y}) ${tile}`}
                          >
                            {isStart && (
                              <span className="text-[11px] text-white bg-sky-600 px-1.5 py-0.5 rounded-full">
                                S:{startDir}
                              </span>
                            )}
                            {isGoal && !isStart && <span className="text-sm">★</span>}
                            {obj && (
                              <span className="text-[9px] uppercase bg-slate-900/80 px-1.5 py-0.5 rounded-full text-white">
                                {obj.type}
                              </span>
                            )}
                            {!isStart && !isGoal && !obj && (
                              <span className="opacity-70">{tile[0].toUpperCase()}</span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Block Rules + Real-Time Solvability + Publish & Assign */}
              <div className="lg:col-span-5 space-y-5">
                <div
                  className={`rounded-3xl border p-5 space-y-3 shadow-xs ${
                    solvability.valid && solvability.solvable
                      ? 'bg-emerald-50/90 border-emerald-200'
                      : 'bg-rose-50/90 border-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-extrabold text-sm">
                      {solvability.valid && solvability.solvable ? (
                        <>
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                          <span className="text-emerald-900">
                            Solvability Verified ({solvability.shortestSteps} min steps)
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-5 h-5 text-rose-600" />
                          <span className="text-rose-900">Challenge Not Yet Solvable</span>
                        </>
                      )}
                    </div>
                  </div>
                  {solvability.errors.length > 0 && (
                    <ul className="text-xs text-rose-700 list-disc pl-4 space-y-1">
                      {solvability.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewLevel({ ...draft, start: { ...draft.start, dir: startDir } })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-extrabold cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Playtest in 3D</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={() => void handleSaveChallenge(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white hover:bg-sky-50 text-slate-700 border border-sky-200 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Draft</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingDraft || !solvability.valid || !solvability.solvable}
                      onClick={() => void handleSaveChallenge(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-40"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Publish</span>
                    </button>
                    <button
                      type="button"
                      disabled={!solvability.valid || !solvability.solvable}
                      onClick={() =>
                        openAssignToLearnersModal({
                          ...draft,
                          start: { ...draft.start, dir: startDir },
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Assign to Learners</span>
                    </button>
                  </div>
                </div>

                {/* Allowed & Required Blocks Picker */}
                <div className="rounded-3xl bg-white border border-sky-100 shadow-sm p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Allowed Toolbox Blocks &amp; Required Execution
                  </h3>
                  <p className="text-xs text-slate-500">
                    Check blocks to appear in the student toolbox. Mark &ldquo;Must Run&rdquo; to
                    require actual execution.
                  </p>
                  <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                    {ALL_BLOCKS_LIST.map((blk) => {
                      const allowed = draft.allowedBlocks.includes(blk);
                      const required = (draft.requiredBlocksExecuted || []).includes(blk);
                      return (
                        <div
                          key={blk}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-sky-100 bg-sky-50/40 px-3 py-2 text-xs"
                        >
                          <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                            <input
                              type="checkbox"
                              checked={allowed}
                              onChange={() => toggleAllowedBlock(blk)}
                            />
                            <span className="capitalize">{blk.replace(/_/g, ' ')}</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => toggleRequiredBlock(blk)}
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold cursor-pointer ${
                              required
                                ? 'bg-emerald-500 text-white'
                                : 'bg-white text-slate-500 border border-slate-200'
                            }`}
                          >
                            {required ? 'Must Run ✓' : 'Optional'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: LEARNING PATHS                                           */}
          {/* =============================================================== */}
          {activeTab === 'paths' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 rounded-3xl bg-white border border-sky-100 shadow-sm p-5 space-y-4">
                <h2 className="text-base font-extrabold text-slate-900">
                  Create Ordered Learning Path
                </h2>
                <div className="space-y-3">
                  <input
                    type="text"
                    placeholder="Path title (e.g., Week 3: Loops & Decisions Mastery)"
                    value={pathTitle}
                    onChange={(e) => setPathTitle(e.target.value)}
                    className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2.5 text-sm font-semibold"
                  />
                  <textarea
                    rows={2}
                    placeholder="Learning goal description"
                    value={pathDesc}
                    onChange={(e) => setPathDesc(e.target.value)}
                    className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2.5 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Target Class (optional, e.g. JSS 1)"
                      value={pathTargetClass}
                      onChange={(e) => setPathTargetClass(e.target.value)}
                      className="rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-xs font-semibold"
                    />
                    <input
                      type="number"
                      min={50}
                      max={100}
                      value={pathMasteryPct}
                      onChange={(e) => setPathMasteryPct(Number(e.target.value) || 80)}
                      className="rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-xs font-bold"
                      title="Mastery threshold %"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-extrabold text-slate-600">
                    Ordered Stages ({pathChallengeIds.length})
                  </div>
                  {pathChallengeIds.map((cid, idx) => {
                    const ch = allSelectableChallenges.find((c) => c.id === cid);
                    return (
                      <div
                        key={`${cid}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-2xl bg-sky-50/60 border border-sky-100 px-3.5 py-2 text-xs"
                      >
                        <span className="font-bold text-slate-800 truncate">
                          {idx + 1}. {ch?.title || cid}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              const next = [...pathChallengeIds];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              setPathChallengeIds(next);
                            }}
                            className="p-1 hover:bg-white rounded-full cursor-pointer disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pathChallengeIds.length - 1}
                            onClick={() => {
                              const next = [...pathChallengeIds];
                              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                              setPathChallengeIds(next);
                            }}
                            className="p-1 hover:bg-white rounded-full cursor-pointer disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPathChallengeIds(pathChallengeIds.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-rose-500 hover:bg-rose-50 rounded-full cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value && !pathChallengeIds.includes(e.target.value)) {
                        setPathChallengeIds([...pathChallengeIds, e.target.value]);
                      }
                      e.target.value = '';
                    }}
                    className="w-full rounded-2xl border border-sky-200 bg-white px-3.5 py-2.5 text-xs font-semibold"
                  >
                    <option value="">+ Add challenge to sequence...</option>
                    {allSelectableChallenges.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.isCustom ? '[Custom] ' : `[W${c.worldNumber}-L${c.levelNumber}] `}
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={savingPath}
                  onClick={() => void handleSaveLearningPath()}
                  className="w-full py-3 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {savingPath ? 'Publishing Learning Path...' : 'Save & Publish Learning Path'}
                </button>
              </div>

              <div className="lg:col-span-6 space-y-3">
                <h2 className="text-base font-extrabold text-slate-900">
                  Published Learning Paths ({learningPaths.length})
                </h2>
                {learningPaths.length === 0 ? (
                  <div className="rounded-3xl bg-white/90 border border-dashed border-sky-200 p-6 text-xs text-slate-500">
                    No learning paths published yet. Create one on the left to assign structured
                    coding progressions.
                  </div>
                ) : (
                  learningPaths.map((lp) => (
                    <div
                      key={lp.id}
                      className="rounded-3xl bg-white border border-sky-100 shadow-xs p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-extrabold text-slate-900">{lp.title}</span>
                        <span className="text-emerald-600 font-extrabold">
                          {lp.challengeIds.length} stages · {lp.masteryThresholdPercent}% mastery
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{lp.description}</p>
                      {lp.targetClass && (
                        <div className="text-[11px] text-sky-600 font-bold">
                          Class: {lp.targetClass}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 4: LEARNER SUBMISSIONS & CODE REVIEW + MASTERY PROGRESS     */}
          {/* =============================================================== */}
          {activeTab === 'submissions' && (
            <div className="space-y-6">
              {/* Submitted Coding Lab Assignments & Assessments */}
              <section className="rounded-3xl bg-white border border-sky-100 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-sky-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Submitted Learner Code &amp; 3D Mission Runs ({learnerSubmissions.length})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Click <strong>View Learner Code &amp; 3D Replay</strong> on any submission to
                      inspect the student&rsquo;s exact Blockly blocks and watch their 3D solution.
                    </p>
                  </div>
                </div>

                {learnerSubmissions.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-sm font-bold text-slate-700">
                      No Coding Lab assignment or assessment submissions yet.
                    </p>
                    <p className="text-xs text-slate-500">
                      When an assigned learner submits a Coding Lab assignment or assessment, their
                      code and 3D replay appear here automatically.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-sky-100">
                    {learnerSubmissions.map((sub) => (
                      <div
                        key={sub.id}
                        className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-sky-50/40 transition-colors"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <img
                            src={getIllustrationForLevel(sub.challengeSnapshot)}
                            alt={sub.challengeTitle}
                            className="w-16 h-14 rounded-2xl object-cover shrink-0 bg-sky-50 border border-sky-100"
                          />
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                                  sub.sourceType === 'ASSIGNMENT'
                                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                    : 'bg-sky-50 text-sky-700 border border-sky-200'
                                }`}
                              >
                                {sub.sourceType}
                              </span>
                              <span className="text-sm font-extrabold text-slate-900">
                                {sub.studentName}
                              </span>
                              {sub.className && (
                                <span className="text-xs text-slate-500">· {sub.className}</span>
                              )}
                              {sub.schoolName && (
                                <span className="text-xs text-slate-500">· {sub.schoolName}</span>
                              )}
                            </div>

                            <div className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                              {sub.title} ({sub.challengeTitle})
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                              <span
                                className={`font-extrabold ${
                                  sub.passed ? 'text-emerald-600' : 'text-amber-600'
                                }`}
                              >
                                {sub.passed ? 'Mission Cleared' : 'Attempt Submitted'}
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-amber-500 font-bold">
                                <Star className="w-3.5 h-3.5 fill-amber-400" />
                                {sub.stars}/3
                              </span>
                              <span>{sub.totalBlocks} blocks</span>
                              <span>{sub.stepsExecuted} steps</span>
                              {sub.score !== null && (
                                <span className="font-extrabold text-sky-700">
                                  Score: {sub.score}/{sub.maxScore}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectingSubmission(sub);
                              setReplayStepIdx(-1);
                              setReplaying(false);
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
                          >
                            <Code2 className="w-3.5 h-3.5" />
                            <span>View Learner Code &amp; 3D Replay</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Student Coding Lab Mastery Progress Table */}
              <section className="rounded-3xl bg-white border border-sky-100 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-sky-100 flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Student Coding Lab World Mastery ({studentProgress.length} learners)
                  </h2>
                </div>
                {studentProgress.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    Student mastery records appear here automatically as learners clear missions in
                    Coding Lab.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-sky-50/70 text-slate-600 uppercase text-[11px]">
                        <tr>
                          <th className="px-4 py-3 font-extrabold">Learner</th>
                          <th className="px-4 py-3 font-extrabold">Levels Cleared</th>
                          <th className="px-4 py-3 font-extrabold">XP</th>
                          <th className="px-4 py-3 font-extrabold">Worlds Open</th>
                          <th className="px-4 py-3 font-extrabold">Mastered Concepts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sky-100">
                        {studentProgress.map((p) => (
                          <tr key={p.studentUid} className="hover:bg-sky-50/30">
                            <td className="px-4 py-3 font-extrabold text-slate-900">
                              {p.studentName || p.studentUid.slice(0, 12)}
                            </td>
                            <td className="px-4 py-3 tabular-nums font-bold">
                              {p.completedCount || 0} / 3000
                            </td>
                            <td className="px-4 py-3 tabular-nums font-extrabold text-sky-700">
                              {p.totalXp || 0} XP
                            </td>
                            <td className="px-4 py-3 tabular-nums font-bold">
                              {(p.unlockedWorlds || [1]).length} / 10
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {(p.masteredConcepts || []).slice(0, 5).join(', ') ||
                                'Getting started'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: ATTACH CUSTOMIZED CHALLENGE TO ASSIGNED LEARNERS           */}
      {/* =================================================================== */}
      {assignModalChallenge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="max-w-xl w-full rounded-3xl bg-white border border-sky-100 shadow-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src={getIllustrationForLevel(assignModalChallenge)}
                  alt={assignModalChallenge.title}
                  className="w-14 h-12 rounded-2xl object-cover bg-sky-50 border border-sky-100 shrink-0"
                />
                <div>
                  <span className="text-[11px] font-extrabold text-sky-600 uppercase">
                    Coding Studio Dispatch
                  </span>
                  <h3 className="text-lg font-black text-slate-900">
                    Attach Challenge to Your Assigned Learners
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalChallenge(null)}
                className="p-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Choose Assignment vs Assessment */}
            <div className="grid grid-cols-2 gap-2.5 p-1.5 rounded-2xl bg-sky-50 border border-sky-100">
              <button
                type="button"
                onClick={() => setAssignDeliveryType('ASSIGNMENT')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  assignDeliveryType === 'ASSIGNMENT'
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white/60'
                }`}
              >
                <ClipboardList className="w-4 h-4" />
                <span>Send as Assignment</span>
              </button>
              <button
                type="button"
                onClick={() => setAssignDeliveryType('ASSESSMENT')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  assignDeliveryType === 'ASSESSMENT'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white/60'
                }`}
              >
                <Trophy className="w-4 h-4" />
                <span>Send as Assessment</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  {assignDeliveryType === 'ASSIGNMENT' ? 'Assignment Title' : 'Assessment Title'}
                </label>
                <input
                  type="text"
                  value={assignTitle}
                  onChange={(e) => setAssignTitle(e.target.value)}
                  className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-sm font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  Instructions for Learner
                </label>
                <textarea
                  rows={2}
                  value={assignInstructions}
                  onChange={(e) => setAssignInstructions(e.target.value)}
                  className="w-full rounded-2xl border border-sky-200 bg-sky-50/40 px-3.5 py-2 text-xs text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Due Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={assignDueDate}
                    onChange={(e) => setAssignDueDate(e.target.value)}
                    className="w-full rounded-2xl border border-sky-200 bg-white px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Max Marks
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={200}
                    value={assignMaxMarks}
                    onChange={(e) => setAssignMaxMarks(Number(e.target.value) || 100)}
                    className="w-full rounded-2xl border border-sky-200 bg-white px-3 py-2 text-xs font-bold"
                  />
                </div>
                {assignDeliveryType === 'ASSESSMENT' && (
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      Duration (Mins)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={assignDurationMins}
                      onChange={(e) => setAssignDurationMins(Number(e.target.value) || 30)}
                      className="w-full rounded-2xl border border-sky-200 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Assigned Learners Multi-Select List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-sky-600" />
                  <span>
                    Select from Your Assigned Learners ({selectedLearnerIds.length}/
                    {assignedLearners.length})
                  </span>
                </label>
                {assignedLearners.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedLearnerIds(
                        selectedLearnerIds.length === assignedLearners.length
                          ? []
                          : assignedLearners.map((l) => l.id)
                      )
                    }
                    className="text-xs font-extrabold text-sky-600 hover:underline cursor-pointer"
                  >
                    {selectedLearnerIds.length === assignedLearners.length
                      ? 'Clear All'
                      : 'Select All'}
                  </button>
                )}
              </div>

              {assignedLearners.length === 0 ? (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-800">
                  No learners are currently assigned to your teacher profile. Ask an administrator
                  to assign learners or schools to your profile.
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto rounded-2xl border border-sky-100 divide-y divide-sky-100 bg-sky-50/30">
                  {assignedLearners.map((learner) => {
                    const checked = selectedLearnerIds.includes(learner.id);
                    return (
                      <label
                        key={learner.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-sky-50 cursor-pointer text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedLearnerIds((prev) =>
                                prev.includes(learner.id)
                                  ? prev.filter((id) => id !== learner.id)
                                  : [...prev, learner.id]
                              )
                            }
                          />
                          <div className="min-w-0">
                            <div className="font-extrabold text-slate-900 truncate">
                              {learner.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {learner.className} · {learner.schoolName}
                            </div>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-sky-100 text-[10px] font-bold text-sky-700 shrink-0">
                          {learner.programName}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setAssignModalChallenge(null)}
                className="px-4 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={assigningInFlight || selectedLearnerIds.length === 0}
                onClick={() => void handleConfirmAssignToLearners()}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {assigningInFlight
                    ? 'Sending to Learners...'
                    : `Attach as ${assignDeliveryType === 'ASSIGNMENT' ? 'Assignment' : 'Assessment'}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: STUDIO LEARNER CODE & 3D EXECUTION REPLAY INSPECTOR        */}
      {/* =================================================================== */}
      {inspectingSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-5">
          <div className="max-w-6xl w-full rounded-3xl bg-[#EEF7FF] border border-sky-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Top Bar */}
            <div className="bg-white border-b border-sky-100 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-extrabold text-sky-700">
                  <span>{inspectingSubmission.sourceType} SUBMISSION REVIEW</span>
                  <span>·</span>
                  <span>{inspectingSubmission.studentName}</span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  {inspectingSubmission.title} — {inspectingSubmission.challengeTitle}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={startInspectionReplay}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{replaying ? 'Replaying Solution...' : 'Replay Learner 3D Run'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
                    setReplaying(false);
                    setReplayStepIdx(-1);
                  }}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-extrabold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
                    setReplaying(false);
                    setInspectingSubmission(null);
                  }}
                  className="p-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Split 3D Replay + Submitted Blockly Workspace */}
            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: 3D World Replay */}
              <div className="lg:col-span-6 rounded-3xl bg-white border border-sky-100 shadow-xs overflow-hidden flex flex-col min-h-[360px]">
                <div className="px-4 py-2.5 border-b border-sky-100 flex items-center justify-between text-xs font-extrabold text-slate-700">
                  <span>3D Solution Replay ({inspectingSubmission.heroStyle})</span>
                  <span
                    className={
                      inspectingSubmission.passed ? 'text-emerald-600' : 'text-amber-600'
                    }
                  >
                    {inspectingSubmission.passed ? 'Mission Cleared' : 'Incomplete Run'} ·{' '}
                    {inspectingSubmission.stars}/3 Stars
                  </span>
                </div>
                <div className="flex-1 relative min-h-[320px]">
                  <MazeScene3D
                    level={inspectingSubmission.challengeSnapshot}
                    heroStyle={inspectingSubmission.heroStyle}
                    liveState={{
                      x:
                        currentReplayStep?.x ??
                        inspectingSubmission.challengeSnapshot.start.x,
                      y:
                        currentReplayStep?.y ??
                        inspectingSubmission.challengeSnapshot.start.y,
                      dir:
                        currentReplayStep?.dir ??
                        inspectingSubmission.challengeSnapshot.start.dir,
                      isJumping: currentReplayStep?.action === 'jump',
                      isColliding:
                        currentReplayStep?.action === 'collision' ||
                        currentReplayStep?.action === 'hazard',
                      collectedIds:
                        inspectedExecution?.result.trace
                          .slice(0, Math.max(0, replayStepIdx + 1))
                          .map((s) => s.collectedId)
                          .filter((id): id is string => Boolean(id)) || [],
                      openedDoorIds:
                        inspectedExecution?.result.trace
                          .slice(0, Math.max(0, replayStepIdx + 1))
                          .map((s) => s.openedDoorId)
                          .filter((id): id is string => Boolean(id)) || [],
                      activatedSwitchIds:
                        inspectedExecution?.result.trace
                          .slice(0, Math.max(0, replayStepIdx + 1))
                          .map((s) => s.activatedSwitchId)
                          .filter((id): id is string => Boolean(id)) || [],
                      bridgesActive: Boolean(
                        inspectedExecution?.result.trace
                          .slice(0, Math.max(0, replayStepIdx + 1))
                          .some((s) => Boolean(s.activatedSwitchId))
                      ),
                      goalReached: Boolean(
                        replayStepIdx >= 0 &&
                          inspectedExecution?.result &&
                          replayStepIdx >= inspectedExecution.result.trace.length - 1 &&
                          inspectedExecution.result.reachedGoal
                      ),
                    }}
                  />
                </div>
              </div>

              {/* Right: Learner's Submitted Blockly & Code View */}
              <div className="lg:col-span-6 rounded-3xl bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 shadow-xs overflow-hidden flex flex-col min-h-[360px]">
                <div className="px-4 py-2.5 border-b border-sky-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-slate-700 dark:text-slate-100">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setInspectorProgramTab('blocks')}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        inspectorProgramTab === 'blocks'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      Blocks
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectorProgramTab('code')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        inspectorProgramTab === 'code'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Code View</span>
                    </button>
                  </div>
                  <span className="text-sky-700 dark:text-sky-300 tabular-nums">
                    {inspectingSubmission.totalBlocks} Blocks · {inspectingSubmission.stepsExecuted}{' '}
                    Steps
                  </span>
                </div>
                <div className="flex-1 min-h-[320px] flex flex-col">
                  {inspectorProgramTab === 'code' ? (
                    <CodeSurface
                      mode="view"
                      language="python-lab"
                      value={
                        inspectedGeneratedCode?.code ||
                        '# No generated code preview available for this submission.'
                      }
                      isDark={isDark}
                      filename={`${inspectingSubmission.challengeSnapshot.id || 'submission'}.py`}
                      languageLabel="Python-style"
                      showWindowChrome
                      showLineNumbers
                      showCopyButton
                      highlightedLines={inspectedHighlightedLines}
                      className="flex-1 min-h-[320px] rounded-none border-0 shadow-none"
                    />
                  ) : (
                    <BlocklyWorkspacePanel
                      levelId={inspectingSubmission.challengeSnapshot.id}
                      allowedBlocks={inspectingSubmission.challengeSnapshot.allowedBlocks}
                      maxBlocks={inspectingSubmission.challengeSnapshot.maxBlocks}
                      usedBlocks={inspectingSubmission.totalBlocks}
                      initialWorkspace={inspectingSubmission.workspaceJson}
                      highlightedBlockId={currentReplayStep?.blockId || null}
                      readOnly
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen 3D Playtest Modal */}
      {previewLevel && (
        <div className="fixed inset-0 z-50 bg-[#EEF7FF] overflow-y-auto">
          <CodingLabGamePlayer
            level={previewLevel}
            mode="preview"
            backLabel="Back to Studio"
            onBack={() => setPreviewLevel(null)}
          />
        </div>
      )}

      {/* Admin Bulk Curriculum Level Importer Modal */}
      {showBulkImporter && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="max-w-2xl w-full rounded-3xl bg-white border border-sky-100 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">
                Admin Bulk Curriculum Importer (3,000-Level Pipeline)
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkImporter(false)}
                className="p-1.5 rounded-full bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Paste a JSON array of <code>CodingLabLevelDefinition</code> objects. Every level is
              automatically verified for schema integrity and BFS solvability before import.
            </p>
            <CodeSurface
              mode="edit"
              language="json"
              value={bulkJsonText}
              onChange={setBulkJsonText}
              isDark={isDark}
              filename="curriculum-import.json"
              languageLabel="JSON"
              showWindowChrome
              showLineNumbers
              showCopyButton
              minHeight={240}
              maxHeight={360}
              placeholder='[{"schemaVersion":"game-v2","id":"w1-l10",...}]'
              ariaLabel="Bulk curriculum levels JSON editor"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBulkImporter(false)}
                className="px-4 py-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkImporting || !bulkJsonText.trim()}
                onClick={() => void handleBulkImport()}
                className="px-5 py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {bulkImporting ? 'Validating & Importing...' : 'Validate & Import Levels'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CodingLabStudioPage;
