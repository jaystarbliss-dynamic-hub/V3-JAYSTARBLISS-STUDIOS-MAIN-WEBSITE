import React, { useState, useEffect, useMemo } from 'react';
import { auth } from '../../lib/firebase';
import {
  BookOpen,
  CheckCircle2,
  Plus,
  User,
  Folder,
  FolderOpen,
  FolderTree,
  ChevronRight,
  ChevronDown,
  Award,
  Lock,
  Clock,
  FileText,
  Save,
  AlertCircle,
  Check,
  X,
  Layers,
  GitBranch,
  RotateCcw,
  ArrowRight,
  History,
  ShieldAlert,
} from 'lucide-react';
import {
  type ProgramRecord,
  fetchAllProgramsMap,
  getProgramBreadcrumbs,
} from '../../lib/programHierarchy';
import {
  type ComputedProgramNodeProgress,
  type StudentUnitProgressRecord,
  type PriorLearningRecognitionRecord,
  type PriorLearningRecognitionType,
  type StudentProgressionHistoryEntry,
  calculateStudentPathwayProgress,
  fetchStudentAttendanceRecords,
  fetchStudentProgressRecords,
  fetchStudentPriorLearningRecognitions,
  fetchStudentProgressionHistory,
  recordTutorStageProgression,
  updateStudentUnitProgress,
  saveStudentPathwayConfiguration,
  submitPriorLearningRecognition,
  reviewPriorLearningRecognition,
  extractStudentSelectedProgramIds,
} from '../../lib/learningPathwayEngine';
import ProgramHierarchySelector from '../admin/ProgramHierarchySelector';

import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';

interface Props {
  students?: any[];
  studentId?: string;
  onRefresh?: () => void;
}

export const TutorLearningTracksManager: React.FC<Props> = ({
  students: studentsProp = [],
  studentId,
  onRefresh,
}) => {
  const [fetchedStudent, setFetchedStudent] = useState<any | null>(null);
  const students = useMemo(() => {
    if (studentsProp.length > 0) return studentsProp;
    if (fetchedStudent) return [fetchedStudent];
    return [];
  }, [studentsProp, fetchedStudent]);

  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    studentId || studentsProp[0]?.id || ''
  );
  const [progressRecords, setProgressRecords] = useState<StudentUnitProgressRecord[]>([]);
  const [priorLearningRecords, setPriorLearningRecords] = useState<
    PriorLearningRecognitionRecord[]
  >([]);
  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUnitId, setSavingUnitId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Tree expansion state
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(new Set());

  // Active unit editor drawer/modal state
  const [editingNode, setEditingNode] = useState<ComputedProgramNodeProgress | null>(null);
  const [unitProgressVal, setUnitProgressVal] = useState<number>(0);
  const [unitNotes, setUnitNotes] = useState<string>('');
  const [unitEvidence, setUnitEvidence] = useState<string>('');

  // Prior Learning Verification Modal
  const [priorModalNode, setPriorModalNode] = useState<ComputedProgramNodeProgress | null>(null);
  const [priorType, setPriorType] = useState<PriorLearningRecognitionType>('PRIOR_COMPLETION');
  const [priorEvidence, setPriorEvidence] = useState('');
  const [priorNotes, setPriorNotes] = useState('');
  const [savingPrior, setSavingPrior] = useState(false);

  // Pathway Assignment Editor Toggle
  const [showPathwayConfigurator, setShowPathwayConfigurator] = useState(false);
  const [draftSelectedProgramIds, setDraftSelectedProgramIds] = useState<string[]>([]);
  const [draftOptionalProgramIds, setDraftOptionalProgramIds] = useState<string[]>([]);
  const [savingPathwayConfig, setSavingPathwayConfig] = useState(false);

  // Part 2: Tutor-Led Stage Progression & Audit History state
  const [progressionHistory, setProgressionHistory] = useState<StudentProgressionHistoryEntry[]>([]);
  const [showProgressionHistory, setShowProgressionHistory] = useState(false);
  const [stageActionModal, setStageActionModal] = useState<{
    mode: 'mark_stage_completed' | 'advance_to_next_stage';
    seriesId?: string | null;
    seriesTitle?: string | null;
    currentStageNode: ComputedProgramNodeProgress;
    nextStageNode: ComputedProgramNodeProgress | null;
  } | null>(null);
  const [stageCompletionDate, setStageCompletionDate] = useState<string>(
    () => new Date().toISOString().slice(0, 10)
  );
  const [stageActionNotes, setStageActionNotes] = useState<string>('');
  const [stageActionEvidence, setStageActionEvidence] = useState<string>('');
  const [stageAutoAdvance, setStageAutoAdvance] = useState<boolean>(true);
  const [savingStageAction, setSavingStageAction] = useState<boolean>(false);
  const [adminEnrollmentRequiredAlert, setAdminEnrollmentRequiredAlert] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (studentId && studentsProp.length === 0) {
      getDoc(doc(db, 'students', studentId))
        .then((snap) => {
          if (snap.exists()) {
            setFetchedStudent({ id: snap.id, ...snap.data() });
            setSelectedStudentId(snap.id);
          }
        })
        .catch(() => null);
    }
  }, [studentId, studentsProp.length]);

  useEffect(() => {
    if (!selectedStudentId && students.length > 0) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  const currentStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const loadStudentLearningState = async (studentObj: any) => {
    setLoading(true);
    try {
      const studentIdKeys = Array.from(
        new Set(
          [studentObj?.id, studentObj?.firebaseUid, studentObj?.uid, studentObj?.studentId].filter(Boolean)
        )
      );
      const token = await auth.currentUser?.getIdToken().catch(() => null);
      const [progMap, progDocs, priorDocs, attDocs, histDocs] = await Promise.all([
        fetchAllProgramsMap(),
        studentObj?.id ? fetchStudentProgressRecords(studentObj.id) : Promise.resolve([]),
        studentObj?.id
          ? fetchStudentPriorLearningRecognitions(studentObj.id)
          : Promise.resolve([]),
        studentIdKeys.length > 0
          ? fetchStudentAttendanceRecords(studentIdKeys).catch(() => [])
          : Promise.resolve([]),
        studentObj?.id
          ? fetchStudentProgressionHistory(studentObj.id, token).catch(() => [])
          : Promise.resolve([]),
      ]);
      setProgramsMap(progMap);
      setProgressRecords(progDocs);
      setPriorLearningRecords(priorDocs);
      setAttendanceRecords(attDocs);
      setProgressionHistory(histDocs);

      if (studentObj) {
        const ext = extractStudentSelectedProgramIds(studentObj, progMap);
        setDraftSelectedProgramIds(ext.selectedProgramIds);
        setDraftOptionalProgramIds(ext.optionalProgramIds);

        // Expand all nodes in the student's visible pathway by default
        const allIds = new Set<string>();
        progMap.forEach((p) => allIds.add(p.id));
        setExpandedNodeIds(allIds);
      }
    } catch (err) {
      console.error('Error loading tutor learning tracks:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStudentLearningState(currentStudent);
  }, [selectedStudentId, currentStudent?.id]);

  const pathwaySummary = useMemo(() => {
    return calculateStudentPathwayProgress({
      studentRecord: currentStudent,
      programsMap,
      progressRecords,
      priorLearningRecords,
      attendanceRecords,
    });
  }, [currentStudent, programsMap, progressRecords, priorLearningRecords, attendanceRecords]);

  const pendingPriorRequests = useMemo(
    () => priorLearningRecords.filter((r) => r.status === 'PENDING'),
    [priorLearningRecords]
  );

  const toggleExpand = (id: string) => {
    setExpandedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSavePathwayAssignment = async () => {
    if (!currentStudent) return;
    setSavingPathwayConfig(true);
    setAdminEnrollmentRequiredAlert(null);
    try {
      const user = auth.currentUser;
      await saveStudentPathwayConfiguration({
        studentId: currentStudent.id,
        studentUid: currentStudent.firebaseUid,
        selectedProgramIds: draftSelectedProgramIds,
        optionalProgramIds: draftOptionalProgramIds,
        deliveryType: currentStudent.deliveryType || 'PUBLIC_GROUP',
        actorUid: user?.uid || 'tutor',
        actorName: user?.displayName || user?.email || 'Tutor',
        actorRole: 'tutor',
        programsMap,
      });
      // Update in-memory student object so UI reflects immediately
      currentStudent.selectedProgramIds = draftSelectedProgramIds;
      currentStudent.assignedTrackIds = draftSelectedProgramIds;
      currentStudent.optionalProgramIds = draftOptionalProgramIds;

      setShowPathwayConfigurator(false);
      setFeedbackBanner(
        'Updated student academic pathway stages (financial enrolment unchanged).'
      );
      await loadStudentLearningState(currentStudent);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to update pathway.');
    } finally {
      setSavingPathwayConfig(false);
    }
  };

  const handleConfirmStageAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentStudent || !stageActionModal) return;
    setSavingStageAction(true);
    setAdminEnrollmentRequiredAlert(null);
    try {
      const user = auth.currentUser;
      const token = await user?.getIdToken().catch(() => null);
      const enrolledRootIds = pathwaySummary.rootBranches.map((r) => r.program.id);

      const result = await recordTutorStageProgression({
        action: stageActionModal.mode,
        studentId: currentStudent.id,
        studentName:
          currentStudent.fullName || currentStudent.name || currentStudent.studentName || 'Learner',
        sourceCollection:
          currentStudent.sourceCollection === 'individualStudents'
            ? 'individualStudents'
            : 'students',
        schoolId: currentStudent.schoolId || null,
        parentId: currentStudent.parentId || null,
        seriesId: stageActionModal.seriesId || null,
        stageProgramId: stageActionModal.currentStageNode.program.id,
        nextStageProgramId: stageActionModal.nextStageNode?.program.id || null,
        previousStageId: stageActionModal.currentStageNode.program.id,
        enrolledRootProgramIds: enrolledRootIds,
        notes: stageActionNotes.trim(),
        evidenceReference: stageActionEvidence.trim(),
        completionDate: stageCompletionDate
          ? new Date(`${stageCompletionDate}T12:00:00Z`).toISOString()
          : new Date().toISOString(),
        autoAdvanceToNext:
          stageActionModal.mode === 'advance_to_next_stage' || stageAutoAdvance,
        actorUid: user?.uid || 'tutor',
        actorName: user?.displayName || user?.email || 'Tutor',
        actorRole: 'tutor',
        authToken: token,
        programsMap,
      });

      if (!result.ok) {
        if (result.code === 'REQUIRES_ADMIN_ENROLLMENT') {
          setAdminEnrollmentRequiredAlert(
            result.error ||
              'This stage belongs to a separate paid programme outside the student’s current enrolment. Please request administrative programme enrolment.'
          );
        } else {
          setFeedbackBanner(result.error || 'Could not complete stage progression.');
        }
        return;
      }

      const completedTitle = stageActionModal.currentStageNode.program.title;
      const nextTitle = stageActionModal.nextStageNode?.program.title;
      setStageActionModal(null);
      setStageActionNotes('');
      setStageActionEvidence('');
      setFeedbackBanner(
        stageActionModal.mode === 'advance_to_next_stage' && nextTitle
          ? `Completed "${completedTitle}" and advanced learner to "${nextTitle}".`
          : stageAutoAdvance && nextTitle
          ? `Marked "${completedTitle}" as completed and unlocked "${nextTitle}".`
          : `Marked "${completedTitle}" as completed.`
      );
      await loadStudentLearningState(currentStudent);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to record stage progression.');
    } finally {
      setSavingStageAction(false);
    }
  };

  const handleQuickProgressUpdate = async (
    node: ComputedProgramNodeProgress,
    nextProgress: number,
    explicitNotes?: string,
    explicitEvidence?: string
  ) => {
    if (!currentStudent) return;
    setSavingUnitId(node.program.id);
    try {
      const user = auth.currentUser;
      await updateStudentUnitProgress({
        studentId: currentStudent.id,
        program: node.program,
        programsMap,
        progress: nextProgress,
        selfProgress: nextProgress,
        isManualOverride: true,
        tutorNotes: explicitNotes !== undefined ? explicitNotes : node.tutorNotes,
        evidenceReference:
          explicitEvidence !== undefined ? explicitEvidence : node.evidenceReference,
        actorUid: user?.uid || 'tutor',
        actorName: user?.displayName || user?.email || 'Tutor',
      });
      await loadStudentLearningState(currentStudent);
      setEditingNode(null);
      setFeedbackBanner(`Tutor override applied for "${node.program.title}" (${nextProgress}%).`);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to update unit progress.');
    } finally {
      setSavingUnitId(null);
    }
  };

  const handleResetUnitToAuto = async (node: ComputedProgramNodeProgress) => {
    if (!currentStudent) return;
    setSavingUnitId(node.program.id);
    try {
      const user = auth.currentUser;
      await updateStudentUnitProgress({
        studentId: currentStudent.id,
        program: node.program,
        programsMap,
        progress: 0,
        selfProgress: 0,
        resetToAuto: true,
        tutorNotes: node.tutorNotes,
        evidenceReference: node.evidenceReference,
        actorUid: user?.uid || 'tutor',
        actorName: user?.displayName || user?.email || 'Tutor',
      });
      await loadStudentLearningState(currentStudent);
      setEditingNode(null);
      setFeedbackBanner(
        `Restored automatic attendance tracking for "${node.program.title}" (${node.autoAttendanceProgress}%).`
      );
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to reset unit to automatic attendance tracking.');
    } finally {
      setSavingUnitId(null);
    }
  };

  const handleVerifyPriorLearning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentStudent || !priorModalNode) return;
    setSavingPrior(true);
    try {
      const user = auth.currentUser;
      await submitPriorLearningRecognition({
        studentId: currentStudent.id,
        studentName: currentStudent.fullName || currentStudent.name,
        program: priorModalNode.program,
        programsMap,
        recognitionType: priorType,
        evidenceReference: priorEvidence,
        verificationNotes: priorNotes,
        actorUid: user?.uid || 'tutor',
        actorName: user?.displayName || user?.email || 'Tutor',
        actorRole: 'TUTOR',
        approveImmediately: true,
      });
      setPriorModalNode(null);
      setPriorEvidence('');
      setPriorNotes('');
      setFeedbackBanner(
        `Verified Prior-Learning Recognition for "${priorModalNode.program.title}".`
      );
      await loadStudentLearningState(currentStudent);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to verify prior learning.');
    } finally {
      setSavingPrior(false);
    }
  };

  const handleReviewPendingPrior = async (
    rec: PriorLearningRecognitionRecord,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    if (!currentStudent) return;
    try {
      const user = auth.currentUser;
      await reviewPriorLearningRecognition({
        recordId: rec.id,
        studentId: currentStudent.id,
        programId: rec.programId,
        programTitle: rec.programTitle,
        programPath: rec.programPath,
        decision,
        verificationNotes:
          decision === 'APPROVED'
            ? 'Verified and approved by assigned tutor.'
            : 'Requires live module completion.',
        evidenceReference: rec.evidenceReference,
        verifierUid: user?.uid || 'tutor',
        verifierName: user?.displayName || user?.email || 'Tutor',
        verifierRole: 'TUTOR',
      });
      setFeedbackBanner(
        `${decision === 'APPROVED' ? 'Approved' : 'Declined'} prior-learning request for "${
          rec.programTitle
        }".`
      );
      await loadStudentLearningState(currentStudent);
    } catch (err: any) {
      setFeedbackBanner(err?.message || 'Failed to review request.');
    }
  };

  const renderStatusBadge = (node: ComputedProgramNodeProgress) => {
    const status = node.children.length > 0 && !node.isHybrid ? node.status : node.selfStatus;
    switch (status) {
      case 'PRIOR_LEARNING_APPROVED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
            <Award size={12} className="text-[#B91C1C] dark:text-red-400" /> Prior Learning Approved
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
            <CheckCircle2 size={12} className="text-[#1E293B] dark:text-white" /> Completed
          </span>
        );
      case 'CURRENT':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B91C1C] dark:text-red-400">
            <Clock size={12} /> Currently Learning
          </span>
        );
      case 'LOCKED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <Lock size={12} /> Prerequisite Locked
          </span>
        );
      case 'OPTIONAL':
        return (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Optional Elective
          </span>
        );
      default:
        return (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Upcoming
          </span>
        );
    }
  };

  const renderPathwayNode = (node: ComputedProgramNodeProgress) => {
    const p = node.program;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedNodeIds.has(p.id);
    const isUpdating = savingUnitId === p.id;
    const countsOwnUnit =
      node.isDirectlyEnrolledScope &&
      !node.isContainer &&
      (node.children.length === 0 || node.isHybrid);

    return (
      <div key={p.id} className="select-none">
        <div
          className={`p-3.5 rounded-xl border transition-all mb-2 ${
            node.selfStatus === 'PRIOR_LEARNING_APPROVED' || node.status === 'COMPLETED'
              ? 'bg-slate-50/90 dark:bg-[#18181B] border-slate-300 dark:border-zinc-700'
              : node.status === 'CURRENT'
              ? 'bg-white dark:bg-[#111114] border-[#14284B]/40 dark:border-zinc-700'
              : 'bg-white dark:bg-[#111114] border-slate-200 dark:border-zinc-800'
          }`}
          style={{ marginLeft: `${Math.min(node.depth, 8) * 20}px` }}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Left: Node identity, breadcrumb, objectives */}
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleExpand(p.id)}
                  className="mt-0.5 p-1 rounded-md hover:bg-slate-200/60 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-400"
                >
                  {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>
              ) : (
                <span className="w-5 text-center text-slate-300 dark:text-zinc-700 mt-0.5">•</span>
              )}

              <div className="mt-0.5 shrink-0">
                {hasChildren || node.isContainer ? (
                  isExpanded ? (
                    <FolderOpen size={18} className="text-[#B91C1C]" />
                  ) : (
                    <Folder size={18} className="text-[#B91C1C]" />
                  )
                ) : (
                  <BookOpen size={17} className="text-[#14284B] dark:text-zinc-300" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-black text-sm text-slate-900 dark:text-white">
                    {p.title}
                  </span>
                  <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
                  {renderStatusBadge(node)}
                  {countsOwnUnit && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 tabular-nums">
                      ·{' '}
                      {node.isManualOverride
                        ? `Tutor Override (Auto: ${node.autoAttendanceProgress}%)`
                        : node.progressSource === 'PRIOR_LEARNING'
                        ? 'Prior Credit'
                        : `Auto · Attendance (${node.attendedSessionsCount}/${node.expectedDurationSessions} sessions)`}
                    </span>
                  )}
                  {node.isContainer && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 tabular-nums">
                      · Branch ({node.completedRequiredUnitsCount}/{node.totalRequiredUnitsCount} units done)
                    </span>
                  )}
                  {node.isHybrid && (
                    <span className="text-[11px] font-semibold text-[#14284B] dark:text-zinc-300">
                      · Hybrid Branch
                    </span>
                  )}
                  {node.isAncestorContextOnly && (
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      · Parent Context
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Path: {node.breadcrumbPath}
                </div>

                {node.isLockedByPrerequisite && (
                  <div className="text-[11px] font-bold text-[#B91C1C] dark:text-red-400 flex items-center gap-1">
                    <Lock size={12} />
                    <span>
                      Requires completion of:{' '}
                      {node.missingPrerequisites.map((m) => m.title).join(', ')}
                    </span>
                  </div>
                )}

                {p.learningObjectives && p.learningObjectives.length > 0 && (
                  <div className="text-[11px] text-slate-600 dark:text-zinc-400 pt-0.5">
                    <strong>Objectives:</strong> {p.learningObjectives.slice(0, 3).join(' · ')}
                  </div>
                )}

                {node.tutorNotes && (
                  <div className="text-[11px] bg-slate-100 dark:bg-[#18181B] px-2.5 py-1 rounded-lg text-slate-700 dark:text-zinc-300">
                    <strong>Tutor Note:</strong> {node.tutorNotes}
                  </div>
                )}

                {node.priorLearningRecord?.status === 'APPROVED' && (
                  <div className="text-[11px] bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 px-2.5 py-1 rounded-lg">
                    <strong>Prior-Learning Credit ({node.priorLearningRecord.recognitionType}):</strong>{' '}
                    {node.priorLearningRecord.verificationNotes ||
                      node.priorLearningRecord.evidenceReference}{' '}
                    {node.priorLearningRecord.verifiedByName
                      ? `— Verified by ${node.priorLearningRecord.verifiedByName}`
                      : ''}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Progress Bar & Tutor Controls */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {/* Branch or Unit Progress Display */}
              <div className="w-36">
                <div className="flex items-center justify-between text-[11px] font-bold mb-1 tabular-nums">
                  <span className="text-slate-500 dark:text-zinc-400">
                    {hasChildren && !countsOwnUnit ? 'Branch Aggregate' : 'Unit Progress'}
                  </span>
                  <span className="text-slate-900 dark:text-white">
                    {hasChildren && !countsOwnUnit ? node.aggregateProgress : node.selfProgress}%
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      (hasChildren && !countsOwnUnit
                        ? node.aggregateProgress
                        : node.selfProgress) >= 100
                        ? 'bg-[#14284B] dark:bg-white'
                        : 'bg-[#B91C1C]'
                    }`}
                    style={{
                      width: `${
                        hasChildren && !countsOwnUnit
                          ? node.aggregateProgress
                          : node.selfProgress
                      }%`,
                    }}
                  />
                </div>
              </div>

              {/* Direct Tutor Controls for Enrollable / Hybrid Learning Units */}
              {countsOwnUnit && (
                <div className="flex items-center gap-1.5">
                  <select
                    disabled={isUpdating || node.isLockedByPrerequisite}
                    value={node.selfProgress}
                    onChange={(e) => handleQuickProgressUpdate(node, Number(e.target.value))}
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs font-bold bg-white dark:bg-[#18181B] dark:text-white disabled:opacity-40"
                    title="Override learning unit completion percentage"
                  >
                    {![0, 25, 50, 75, 100].includes(node.selfProgress) && (
                      <option value={node.selfProgress}>
                        {node.selfProgress}% ({node.isManualOverride ? 'Override' : 'Auto'})
                      </option>
                    )}
                    <option value={0}>0% (Not Started)</option>
                    <option value={25}>25% (Started)</option>
                    <option value={50}>50% (Midway)</option>
                    <option value={75}>75% (Project Stage)</option>
                    <option value={100}>100% (Completed)</option>
                  </select>

                  {node.isManualOverride && (
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => handleResetUnitToAuto(node)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-[11px] font-bold text-[#B91C1C] dark:text-red-400 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                      title="Revert to automatic attendance-driven progress"
                    >
                      <RotateCcw size={12} />
                      <span>Reset Auto</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setEditingNode(node);
                      setUnitProgressVal(node.selfProgress);
                      setUnitNotes(node.tutorNotes || '');
                      setUnitEvidence(node.evidenceReference || '');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                    title="Manual progress slider, notes, or assessment evidence"
                  >
                    <FileText size={13} />
                  </button>

                  {node.selfStatus !== 'COMPLETED' &&
                    node.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
                    !node.isLockedByPrerequisite && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => {
                          const matchedSeries = pathwaySummary.seriesPathways.find((sp) =>
                            sp.stages.some((st) => st.program.id === node.program.id)
                          );
                          let nextCandidate: ComputedProgramNodeProgress | null = null;
                          if (matchedSeries) {
                            const idxInSeries = matchedSeries.stages.findIndex(
                              (st) => st.program.id === node.program.id
                            );
                            const remainingInSeries = matchedSeries.stages
                              .slice(idxInSeries + 1)
                              .filter(
                                (st) =>
                                  st.selfStatus !== 'COMPLETED' &&
                                  st.selfStatus !== 'PRIOR_LEARNING_APPROVED'
                              );
                            nextCandidate = remainingInSeries[0] || null;
                          }
                          setStageCompletionDate(new Date().toISOString().slice(0, 10));
                          setStageActionNotes(node.tutorNotes || '');
                          setStageActionEvidence(node.evidenceReference || '');
                          setStageAutoAdvance(Boolean(nextCandidate));
                          setStageActionModal({
                            mode: 'mark_stage_completed',
                            seriesId: matchedSeries?.seriesId || null,
                            seriesTitle: matchedSeries?.seriesProgram.title || node.program.title,
                            currentStageNode: node,
                            nextStageNode: nextCandidate,
                          });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#14284B] text-white text-[11px] font-bold hover:bg-[#0F172A] cursor-pointer"
                        title="Mark stage as completed within its series"
                      >
                        Mark Completed
                      </button>
                    )}

                  {node.selfStatus !== 'PRIOR_LEARNING_APPROVED' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPriorModalNode(node);
                        setPriorEvidence('');
                        setPriorNotes('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#18181B] text-[#14284B] dark:text-zinc-200 border border-slate-200 dark:border-zinc-700 text-[11px] font-bold hover:bg-slate-200 dark:hover:bg-zinc-800 cursor-pointer"
                      title="Verify Prior-Learning Recognition for this unit"
                    >
                      Prior Credit
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-1">
            {node.children.map((child) => renderPathwayNode(child))}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="p-6 text-center text-slate-500">
        Loading recursive programme hierarchy &amp; student progress...
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 p-6 shadow-sm space-y-6">
      {/* Header & Student Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-zinc-800 pb-4">
        <div>
          <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-[#B91C1C]" />
            <span>Programme Pathway &amp; Progress Manager</span>
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-slate-400" />
            <select
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800 dark:text-white"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName || s.name || s.studentName || s.email}
                </option>
              ))}
            </select>
          </div>

          {currentStudent && (
            <>
              <button
                type="button"
                onClick={() => setShowProgressionHistory((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] text-slate-800 dark:text-zinc-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <History size={14} />
                <span>
                  {showProgressionHistory
                    ? 'Hide Progression Audit'
                    : `Progression History (${progressionHistory.length})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowPathwayConfigurator((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-[#B91C1C] transition-colors cursor-pointer"
              >
                <FolderTree size={14} />
                <span>
                  {showPathwayConfigurator
                    ? 'Close Pathway Selector'
                    : 'Configure Enrolled Sub-Programmes'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedbackBanner && (
        <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold flex items-center justify-between">
          <span>{feedbackBanner}</span>
          <button onClick={() => setFeedbackBanner(null)} className="font-bold underline text-[#B91C1C] dark:text-red-400">
            Dismiss
          </button>
        </div>
      )}

      {/* Pending Student/Parent Prior-Learning Requests Alert */}
      {pendingPriorRequests.length > 0 && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
          <div className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2 tabular-nums">
            <Award size={16} className="text-[#B91C1C]" />
            <span>
              Pending Prior-Learning Recognition Requests ({pendingPriorRequests.length})
            </span>
          </div>
          <div className="space-y-2">
            {pendingPriorRequests.map((req) => (
              <div
                key={req.id}
                className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {req.programPath || req.programTitle}
                  </div>
                  <div className="text-slate-500">
                    Type: {req.recognitionType} · Evidence: {req.evidenceReference || 'None'} ·
                    Notes: {req.verificationNotes || 'None'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleReviewPendingPrior(req, 'APPROVED')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1E293B] text-white font-bold hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B]"
                  >
                    <Check size={13} /> Verify &amp; Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReviewPendingPrior(req, 'REJECTED')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-50 text-[#B91C1C] dark:bg-red-950/40 dark:text-red-400 font-bold hover:bg-red-100"
                  >
                    <X size={13} /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Optional Pathway Configurator Drawer */}
      {showPathwayConfigurator && currentStudent && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-4">
          <ProgramHierarchySelector
            programsMap={programsMap}
            selectedProgramIds={draftSelectedProgramIds}
            onChangeSelectedProgramIds={setDraftSelectedProgramIds}
            optionalProgramIds={draftOptionalProgramIds}
            onChangeOptionalProgramIds={setDraftOptionalProgramIds}
            allowOptionalToggle={true}
            compact={true}
            label={`Assign Roots, Branches, or Nested Sub-Programmes for ${
              currentStudent.fullName || currentStudent.name || 'Student'
            }`}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPathwayConfigurator(false)}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingPathwayConfig}
              onClick={handleSavePathwayAssignment}
              className="px-5 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B] disabled:opacity-50"
            >
              {savingPathwayConfig ? 'Saving Pathway...' : 'Save Student Pathway'}
            </button>
          </div>
        </div>
      )}

      {adminEnrollmentRequiredAlert && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-black uppercase tracking-wider text-[11px] mb-0.5">
                Administrative Enrolment Required
              </div>
              <p>{adminEnrollmentRequiredAlert}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAdminEnrollmentRequiredAlert(null)}
            className="font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Overall Pathway Summary Metrics Strip */}
      {currentStudent && (
        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 tabular-nums">
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Overall Completion</div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
              {pathwaySummary.overallProgress}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Required Units Done</div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
              {pathwaySummary.completedRequiredUnits} / {pathwaySummary.totalRequiredUnits}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Currently Learning</div>
            <div className="text-xl font-black text-[#B91C1C] dark:text-red-400 mt-0.5">
              {pathwaySummary.inProgressUnits}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Prior-Learning Credits</div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
              {pathwaySummary.priorLearningApprovedUnits}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Upcoming / Optional</div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
              {pathwaySummary.upcomingUnits} / {pathwaySummary.optionalUnits}
            </div>
          </div>
        </div>
      )}

      {/* Series-Scoped Multi-Pathway & Standalone Progression Cards */}
      {currentStudent &&
        (pathwaySummary.seriesPathways.length > 0 || pathwaySummary.standaloneUnits.length > 0) && (
          <div className="space-y-4">
            {pathwaySummary.seriesPathways.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <GitBranch size={14} className="text-[#B91C1C]" />
                    <span>
                      Active Learning Series ({pathwaySummary.seriesPathways.length})
                    </span>
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Each series tracks its own stage progression independently
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {pathwaySummary.seriesPathways.map((series) => {
                    const currentInSeries = series.currentStage;
                    const idxCurrent = currentInSeries
                      ? series.stages.findIndex(
                          (st) => st.program.id === currentInSeries.program.id
                        )
                      : -1;
                    const nextInSeries =
                      idxCurrent >= 0
                        ? series.stages
                            .slice(idxCurrent + 1)
                            .find(
                              (st) =>
                                st.selfStatus !== 'COMPLETED' &&
                                st.selfStatus !== 'PRIOR_LEARNING_APPROVED'
                            ) || null
                        : series.nextEligibleStage;

                    return (
                      <div
                        key={series.seriesId}
                        className="p-4 rounded-xl bg-slate-50/80 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {series.parentBranch && (
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 truncate">
                                {series.parentBranch.title}
                              </div>
                            )}
                            <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {series.seriesProgram.title}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 text-[10px] font-bold text-blue-700 dark:text-blue-300 capitalize">
                              {series.progressionRule}
                            </span>
                            <span className="text-xs font-extrabold text-slate-700 dark:text-zinc-200 tabular-nums">
                              {series.completedRequiredCount}/{series.totalRequiredCount}
                            </span>
                          </div>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-[#B91C1C] transition-all"
                            style={{ width: `${series.progressPercent}%` }}
                          />
                        </div>

                        {/* Ordered Stages Strip */}
                        <div className="flex flex-wrap gap-1.5">
                          {series.stages.map((st, idx) => {
                            const isDone =
                              st.selfStatus === 'COMPLETED' ||
                              st.selfStatus === 'PRIOR_LEARNING_APPROVED';
                            const isCurr = currentInSeries?.program.id === st.program.id;
                            const isLocked = st.isLockedByPrerequisite;
                            return (
                              <span
                                key={st.program.id}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border ${
                                  isDone
                                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                                    : isCurr
                                    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-[#B91C1C] dark:text-red-300'
                                    : isLocked
                                    ? 'bg-slate-100 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-400 dark:text-zinc-500'
                                    : 'bg-white dark:bg-[#111114] border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300'
                                }`}
                              >
                                {isDone ? (
                                  <CheckCircle2 size={11} />
                                ) : isLocked ? (
                                  <Lock size={10} />
                                ) : null}
                                <span>
                                  {idx + 1}. {st.program.title}
                                </span>
                              </span>
                            );
                          })}
                        </div>

                        {/* Series-Scoped Actions */}
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 dark:border-zinc-800">
                          <div className="text-[11px] text-slate-600 dark:text-zinc-400 min-w-0">
                            {series.isCompleted ? (
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                Series completed
                              </span>
                            ) : currentInSeries ? (
                              <span>
                                Current:{' '}
                                <strong className="text-slate-900 dark:text-white">
                                  {currentInSeries.program.title}
                                </strong>
                                {nextInSeries ? ` · Next: ${nextInSeries.program.title}` : ''}
                              </span>
                            ) : (
                              <span>No active stage</span>
                            )}
                          </div>

                          {currentInSeries && !series.isCompleted && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setStageCompletionDate(new Date().toISOString().slice(0, 10));
                                  setStageActionNotes(currentInSeries.tutorNotes || '');
                                  setStageActionEvidence(currentInSeries.evidenceReference || '');
                                  setStageAutoAdvance(Boolean(nextInSeries));
                                  setStageActionModal({
                                    mode: 'mark_stage_completed',
                                    seriesId: series.seriesId,
                                    seriesTitle: series.seriesProgram.title,
                                    currentStageNode: currentInSeries,
                                    nextStageNode: nextInSeries,
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#14284B] text-white text-[11px] font-bold hover:bg-[#0F172A] cursor-pointer"
                              >
                                <CheckCircle2 size={12} />
                                <span>Mark Completed</span>
                              </button>
                              {nextInSeries && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStageCompletionDate(new Date().toISOString().slice(0, 10));
                                    setStageActionNotes(currentInSeries.tutorNotes || '');
                                    setStageActionEvidence(currentInSeries.evidenceReference || '');
                                    setStageAutoAdvance(true);
                                    setStageActionModal({
                                      mode: 'advance_to_next_stage',
                                      seriesId: series.seriesId,
                                      seriesTitle: series.seriesProgram.title,
                                      currentStageNode: currentInSeries,
                                      nextStageNode: nextInSeries,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#B91C1C] text-white text-[11px] font-bold hover:bg-[#991B1B] cursor-pointer"
                                >
                                  <ArrowRight size={12} />
                                  <span>Advance</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {pathwaySummary.standaloneUnits.length > 0 && (
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-300">
                    Standalone Programmes ({pathwaySummary.standaloneUnits.length})
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Independent of sibling learning series
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {pathwaySummary.standaloneUnits.map((unit) => {
                    const isDone =
                      unit.selfStatus === 'COMPLETED' ||
                      unit.selfStatus === 'PRIOR_LEARNING_APPROVED';
                    return (
                      <div
                        key={unit.program.id}
                        className="p-3 rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {unit.program.title}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                            {unit.selfProgress}% · {unit.selfStatus.replace(/_/g, ' ')}
                          </div>
                        </div>
                        {!isDone && !unit.isLockedByPrerequisite ? (
                          <button
                            type="button"
                            onClick={() => {
                              setStageCompletionDate(new Date().toISOString().slice(0, 10));
                              setStageActionNotes(unit.tutorNotes || '');
                              setStageActionEvidence(unit.evidenceReference || '');
                              setStageAutoAdvance(false);
                              setStageActionModal({
                                mode: 'mark_stage_completed',
                                seriesId: null,
                                seriesTitle: unit.program.title,
                                currentStageNode: unit,
                                nextStageNode: null,
                              });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#14284B] text-white text-[10px] font-bold hover:bg-[#0F172A] shrink-0 cursor-pointer"
                          >
                            Mark Completed
                          </button>
                        ) : (
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                            {isDone ? 'Completed' : 'Locked'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center justify-between px-1">
              <span>
                Completed Stages: <strong>{pathwaySummary.completedUnitsList.length}</strong>
              </span>
              <span>Academic progression never alters billing or tuition balances.</span>
            </div>
          </div>
        )}

      {/* Part 2: Immutable Progression Audit History Drawer */}
      {showProgressionHistory && currentStudent && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
              <History size={15} className="text-[#B91C1C]" />
              <span>Academic Stage Progression Audit Log</span>
            </h4>
            <span className="text-[11px] text-slate-500">
              Immutable audit trail ({progressionHistory.length} record{progressionHistory.length === 1 ? '' : 's'})
            </span>
          </div>

          {progressionHistory.length === 0 ? (
            <div className="p-4 rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 text-xs text-slate-500 text-center">
              No stage progression transitions have been recorded for this learner yet.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {progressionHistory.map((entry) => (
                <div
                  key={entry.id}
                  className="p-3 rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                      <span>{entry.actionType.replace(/_/g, ' ')}:</span>
                      {entry.previousStageName && (
                        <>
                          <span className="text-slate-600 dark:text-zinc-400">
                            {entry.previousStageName}
                          </span>
                          <ArrowRight size={12} className="text-slate-400" />
                        </>
                      )}
                      <span className="text-[#B91C1C] dark:text-red-400">{entry.newStageName}</span>
                    </div>
                    {entry.notes && (
                      <div className="text-slate-600 dark:text-zinc-400">{entry.notes}</div>
                    )}
                    {entry.evidenceReference && (
                      <div className="text-[11px] text-slate-500">
                        Evidence: {entry.evidenceReference}
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 shrink-0 sm:text-right tabular-nums">
                    <div className="font-semibold text-slate-700 dark:text-zinc-300">
                      {entry.tutorName} ({entry.actorRole})
                    </div>
                    <div>
                      {entry.createdAt ? new Date(entry.createdAt).toLocaleString('en-NG') : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recursive Programme Tree for Student */}
      {!currentStudent ? (
        <div className="p-8 text-center text-sm text-slate-500">
          Select a student above to view and manage their recursive programme pathway.
        </div>
      ) : pathwaySummary.rootBranches.length === 0 ? (
        <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-[#B91C1C] mx-auto" />
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            Pending Programme Confirmation for {currentStudent.fullName || currentStudent.name}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            This student has not been assigned a confirmed programme branch yet. Click &quot;Configure Enrolled Sub-Programmes&quot; above to select their exact root, branch, or nested learning units.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {pathwaySummary.rootBranches.map((rootNode) => renderPathwayNode(rootNode))}
        </div>
      )}

      {/* MODAL 1: Detailed Unit Progress & Assessment Notes */}
      {editingNode && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Update Unit Progress &amp; Notes
                </h3>
                <p className="text-xs text-[#B91C1C] dark:text-red-400 font-semibold mt-0.5">
                  {editingNode.breadcrumbPath}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1 tabular-nums">
                  Attendance Auto-Calculated: {editingNode.autoAttendanceProgress}% ({editingNode.attendedSessionsCount}/{editingNode.expectedDurationSessions} sessions)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingNode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 tabular-nums">
                Manual Override Percentage ({unitProgressVal}%)
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={unitProgressVal}
                onChange={(e) => setUnitProgressVal(Number(e.target.value))}
                className="w-full accent-brand-red"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1">
                Tutor Progress Notes &amp; Milestone Feedback
              </label>
              <textarea
                rows={3}
                value={unitNotes}
                onChange={(e) => setUnitNotes(e.target.value)}
                placeholder="Record topics mastered, practical project feedback, or areas for next session..."
                className="w-full p-2.5 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs bg-white dark:bg-[#18181B] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1">
                Assessment / Project Evidence Reference (Optional)
              </label>
              <input
                type="text"
                value={unitEvidence}
                onChange={(e) => setUnitEvidence(e.target.value)}
                placeholder="e.g. Portfolio URL, Assessment Score 92%, GitHub Repo Link"
                className="w-full px-3 py-2 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs bg-white dark:bg-[#18181B] dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {editingNode.isManualOverride ? (
                <button
                  type="button"
                  onClick={() => handleResetUnitToAuto(editingNode)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>Reset to Auto ({editingNode.autoAttendanceProgress}%)</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingNode(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-zinc-400"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickProgressUpdate(editingNode, unitProgressVal, unitNotes, unitEvidence)
                  }
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
                >
                  <Save size={14} />
                  <span>Save Override &amp; Notes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Verify Prior-Learning Recognition */}
      {priorModalNode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleVerifyPriorLearning}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Award size={18} className="text-[#B91C1C]" />
                  <span>Verify Prior-Learning Recognition</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unit: <strong>{priorModalNode.breadcrumbPath}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPriorModalNode(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Recognition Method
              </label>
              <select
                value={priorType}
                onChange={(e) => setPriorType(e.target.value as PriorLearningRecognitionType)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 dark:text-white"
              >
                <option value="PRIOR_COMPLETION">Prior Course / Module Completion</option>
                <option value="PORTFOLIO_VERIFIED">Practical Portfolio / Project Verified</option>
                <option value="ASSESSMENT_PASSED">Placement / Diagnostic Assessment Passed</option>
                <option value="CREDIT_TRANSFER">External Credit Transfer</option>
                <option value="EXEMPTION">Approved Curriculum Exemption</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Evidence / Assessment Reference *
              </label>
              <input
                type="text"
                required
                value={priorEvidence}
                onChange={(e) => setPriorEvidence(e.target.value)}
                placeholder="e.g. Diagnostic HTML/CSS Test 95%, Live project demo verified"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Verification Notes *
              </label>
              <textarea
                rows={2}
                required
                value={priorNotes}
                onChange={(e) => setPriorNotes(e.target.value)}
                placeholder="Explain why this unit is satisfied so parents, students, and admins have a clear audit trail..."
                className="w-full p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPriorModalNode(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPrior}
                className="px-5 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B] disabled:opacity-50"
              >
                {savingPrior ? 'Verifying...' : 'Approve Prior-Learning Credit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: Tutor-Led Mark Stage Completed / Advance to Next Stage */}
      {stageActionModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmStageAction}
            className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {stageActionModal.mode === 'advance_to_next_stage'
                    ? 'Complete Current Stage & Advance Learner'
                    : 'Mark Programme Stage as Completed'}
                </h3>
                <p className="text-xs text-[#B91C1C] dark:text-red-400 font-semibold mt-0.5">
                  Stage: {stageActionModal.currentStageNode.breadcrumbPath}
                </p>
                {stageActionModal.nextStageNode && (
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                    Next Eligible Stage:{' '}
                    <strong>{stageActionModal.nextStageNode.program.title}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setStageActionModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1">
                Completion Date *
              </label>
              <input
                type="date"
                required
                value={stageCompletionDate}
                onChange={(e) => setStageCompletionDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs bg-white dark:bg-[#18181B] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1">
                Tutor Completion Summary &amp; Milestone Notes *
              </label>
              <textarea
                rows={3}
                required
                value={stageActionNotes}
                onChange={(e) => setStageActionNotes(e.target.value)}
                placeholder="Summarize competencies demonstrated, projects completed, or readiness for the next stage..."
                className="w-full p-2.5 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs bg-white dark:bg-[#18181B] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1">
                Assessment / Project Evidence Reference (Optional)
              </label>
              <input
                type="text"
                value={stageActionEvidence}
                onChange={(e) => setStageActionEvidence(e.target.value)}
                placeholder="e.g. Final Stage Assessment 94%, Capstone Demo Verified"
                className="w-full px-3 py-2 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs bg-white dark:bg-[#18181B] dark:text-white"
              />
            </div>

            {stageActionModal.mode === 'mark_stage_completed' &&
              stageActionModal.nextStageNode && (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stageAutoAdvance}
                    onChange={(e) => setStageAutoAdvance(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Automatically unlock and advance learner to{' '}
                    <strong>{stageActionModal.nextStageNode.program.title}</strong>
                  </span>
                </label>
              )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-400">
              Note: This action updates the learner&apos;s academic progression and records an
              immutable audit log entry. It does not alter financial enrolment, invoices, or
              payment schedules.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStageActionModal(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-zinc-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStageAction}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>
                  {savingStageAction
                    ? 'Recording Progression...'
                    : stageActionModal.mode === 'advance_to_next_stage'
                    ? 'Complete & Advance to Next Stage'
                    : 'Confirm Stage Completion'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default TutorLearningTracksManager;
