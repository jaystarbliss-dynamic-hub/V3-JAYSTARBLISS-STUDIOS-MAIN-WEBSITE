import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../../lib/firebase';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
  Award,
  Lock,
  AlertCircle,
  Send,
  X,
  ArrowRight,
  History,
  Layers,
} from 'lucide-react';
import {
  type ProgramRecord,
  fetchAllProgramsMap,
} from '../../lib/programHierarchy';
import {
  type ComputedProgramNodeProgress,
  type StudentUnitProgressRecord,
  type PriorLearningRecognitionRecord,
  type PriorLearningRecognitionType,
  type StudentProgressionHistoryEntry,
  calculateStudentPathwayProgress,
  fetchStudentProgressionHistory,
  fetchStudentProgressRecords,
  fetchStudentPriorLearningRecognitions,
  submitPriorLearningRecognition,
} from '../../lib/learningPathwayEngine';

interface Props {
  students?: any[];
}

const EMPTY_STUDENTS: any[] = [];

const flattenNodes = (nodes: ComputedProgramNodeProgress[]): ComputedProgramNodeProgress[] => {
  const out: ComputedProgramNodeProgress[] = [];
  const walk = (list: ComputedProgramNodeProgress[]) => {
    for (const node of list) {
      out.push(node);
      if (node.children?.length) walk(node.children);
    }
  };
  walk(nodes);
  return out;
};

const formatDateLabel = (raw?: string | null): string => {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const ParentLearningTracks: React.FC<Props> = ({ students = EMPTY_STUDENTS }) => {
  const { entitlement, isChildLocked } = useSubscriptionEntitlement();
  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [progressByStudent, setProgressByStudent] = useState<
    Record<string, StudentUnitProgressRecord[]>
  >({});
  const [priorByStudent, setPriorByStudent] = useState<
    Record<string, PriorLearningRecognitionRecord[]>
  >({});
  const [historyByStudent, setHistoryByStudent] = useState<
    Record<string, StudentProgressionHistoryEntry[]>
  >({});
  // STRICTLY student-scoped expansion keys (`${student.id}_${program.id}`), collapsed by default
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(() => new Set());
  // Pathway accordion & Previous Programmes accordion — collapsed by default per student
  const [openPathwayByStudent, setOpenPathwayByStudent] = useState<Record<string, boolean>>({});
  const [openPreviousByStudent, setOpenPreviousByStudent] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // Parent Prior-Learning Request Modal State
  const [requestModalTarget, setRequestModalTarget] = useState<{
    student: any;
    node: ComputedProgramNodeProgress;
  } | null>(null);
  const [reqType, setReqType] = useState<PriorLearningRecognitionType>('PRIOR_COMPLETION');
  const [reqEvidence, setReqEvidence] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  const studentsKey = useMemo(
    () => (Array.isArray(students) ? students.map((s) => String(s?.id || '')).filter(Boolean).join(',') : ''),
    [students]
  );

  const loadAll = async () => {
    setLoading(true);
    try {
      const progMap = await fetchAllProgramsMap();
      setProgramsMap(progMap);

      const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
      const progMapByStudent: Record<string, StudentUnitProgressRecord[]> = {};
      const priorMapByStudent: Record<string, PriorLearningRecognitionRecord[]> = {};
      const historyMapByStudent: Record<string, StudentProgressionHistoryEntry[]> = {};

      await Promise.all(
        students.map(async (s) => {
          if (!s?.id) return;
          const [pDocs, prDocs, hDocs] = await Promise.all([
            fetchStudentProgressRecords(s.id),
            fetchStudentPriorLearningRecognitions(s.id),
            fetchStudentProgressionHistory(s.id, token).catch(() => []),
          ]);
          progMapByStudent[s.id] = pDocs;
          priorMapByStudent[s.id] = prDocs;
          historyMapByStudent[s.id] = hDocs;
        })
      );

      setProgressByStudent(progMapByStudent);
      setPriorByStudent(priorMapByStudent);
      setHistoryByStudent(historyMapByStudent);
      // Do NOT pre-expand all nodes — keep pathway collapsed by default
      setExpandedNodes(new Set());
    } catch (err) {
      console.error('Error loading parent learning tracks:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (studentsKey) {
      void loadAll();
    } else {
      setLoading(false);
    }
  }, [studentsKey]);

  const toggleExpandNode = (expandKey: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(expandKey)) next.delete(expandKey);
      else next.add(expandKey);
      return next;
    });
  };

  const togglePathwayAccordion = (studentId: string) => {
    setOpenPathwayByStudent((prev) => ({ ...prev, [studentId]: !prev[studentId] }));
  };

  const togglePreviousAccordion = (studentId: string) => {
    setOpenPreviousByStudent((prev) => ({ ...prev, [studentId]: !prev[studentId] }));
  };

  const handleSubmitParentPriorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestModalTarget) return;
    setSubmittingReq(true);
    try {
      const user = auth.currentUser;
      await submitPriorLearningRecognition({
        studentId: requestModalTarget.student.id,
        studentName:
          requestModalTarget.student.fullName ||
          requestModalTarget.student.studentName ||
          requestModalTarget.student.name,
        program: requestModalTarget.node.program,
        programsMap,
        recognitionType: reqType,
        evidenceReference: reqEvidence,
        verificationNotes: reqNotes,
        actorUid: user?.uid || 'parent',
        actorName: user?.displayName || user?.email || 'Parent',
        actorRole: 'PARENT',
        approveImmediately: false,
      });
      setFeedbackMsg(
        `Submitted Prior-Learning Recognition request for "${requestModalTarget.node.program.title}". It will be credited once verified by your child's tutor or administrator.`
      );
      setRequestModalTarget(null);
      setReqEvidence('');
      setReqNotes('');
      await loadAll();
    } catch (err: any) {
      setFeedbackMsg(err?.message || 'Failed to submit prior-learning request.');
    } finally {
      setSubmittingReq(false);
    }
  };

  const renderStatusLabel = (node: ComputedProgramNodeProgress) => {
    const status = node.children.length > 0 && !node.isHybrid ? node.status : node.selfStatus;
    if (status === 'PRIOR_LEARNING_APPROVED') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
          <Award size={12} className="text-[#14284B] dark:text-slate-300 shrink-0" aria-hidden="true" />
          Prior Learning Credited
        </span>
      );
    }
    if (status === 'COMPLETED') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={12} className="shrink-0" aria-hidden="true" />
          Completed
        </span>
      );
    }
    if (status === 'CURRENT') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B91C1C] dark:text-red-400">
          <Clock size={12} className="shrink-0" aria-hidden="true" />
          Currently Learning
        </span>
      );
    }
    if (status === 'LOCKED') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <Lock size={12} className="shrink-0" aria-hidden="true" />
          Locked (Prerequisite)
        </span>
      );
    }
    if (status === 'OPTIONAL') {
      return (
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Optional
        </span>
      );
    }
    return (
      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
        Up Next
      </span>
    );
  };

  const renderChildBranch = (student: any, node: ComputedProgramNodeProgress) => {
    const p = node.program;
    const expandKey = `${student.id}_${p.id}`;
    const hasChildren = node.children.length > 0;
    // STRICTLY student-scoped key check (fixes inability to collapse branches)
    const isExpanded = expandedNodes.has(expandKey);
    const countsOwnUnit =
      node.isDirectlyEnrolledScope &&
      !node.isContainer &&
      (node.children.length === 0 || node.isHybrid);
    const pct = hasChildren && !countsOwnUnit ? node.aggregateProgress : node.selfProgress;

    return (
      <div key={expandKey} className="select-none">
        <div
          className={`p-3 rounded-lg border mb-1.5 transition-colors ${
            node.selfStatus === 'PRIOR_LEARNING_APPROVED' || node.status === 'COMPLETED'
              ? 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
              : node.status === 'CURRENT'
                ? 'bg-red-50/40 dark:bg-red-950/15 border-red-200 dark:border-red-900/50'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
          style={{ marginLeft: `${Math.min(node.depth, 6) * 16}px` }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleExpandNode(expandKey)}
                  aria-expanded={isExpanded}
                  className="mt-0.5 p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                  aria-label={isExpanded ? `Collapse ${p.title}` : `Expand ${p.title}`}
                >
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
              ) : (
                <span className="w-5 text-center text-slate-300 dark:text-slate-600 mt-0.5">•</span>
              )}

              <div className="mt-0.5 shrink-0">
                {hasChildren || node.isContainer ? (
                  isExpanded ? (
                    <FolderOpen size={15} className="text-[#14284B] dark:text-slate-300" />
                  ) : (
                    <Folder size={15} className="text-[#14284B] dark:text-slate-300" />
                  )
                ) : (
                  <BookOpen size={15} className="text-slate-600 dark:text-slate-400" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-white">
                    {p.title}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  {renderStatusLabel(node)}
                  {!node.isRequiredForStudent && (
                    <span className="text-[11px] text-slate-400">· Optional</span>
                  )}
                </div>

                {node.tutorNotes && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    <strong>Tutor Note:</strong> {node.tutorNotes}
                  </p>
                )}

                {node.priorLearningRecord?.status === 'PENDING' && (
                  <p className="text-[11px] text-[#B91C1C] dark:text-red-300 font-medium">
                    Prior-learning credit request pending tutor review
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0 pl-7 sm:pl-0">
              <div className="w-24">
                <div className="flex justify-between text-[10px] font-semibold text-slate-500 mb-0.5 tabular-nums">
                  <span>{hasChildren && !countsOwnUnit ? 'Branch' : 'Progress'}</span>
                  <span className="text-slate-900 dark:text-white">{pct}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      pct >= 100 ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-[#14284B] dark:bg-white'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {countsOwnUnit &&
                node.selfStatus !== 'COMPLETED' &&
                node.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
                node.priorLearningRecord?.status !== 'PENDING' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRequestModalTarget({ student, node });
                      setReqEvidence('');
                      setReqNotes('');
                    }}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[10px] font-semibold hover:border-[#14284B] hover:text-[#14284B] dark:hover:text-white cursor-pointer whitespace-nowrap"
                    title="Request Prior-Learning Recognition if your child already completed this module"
                  >
                    Prior Credit
                  </button>
                )}
            </div>
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-1">
            {node.children.map((child) => renderChildBranch(student, child))}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="p-6 text-center text-xs text-slate-500">
        Loading enrolled learning pathways…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GraduationCap className="w-5 h-5 text-[#14284B] dark:text-white" aria-hidden="true" />
          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Learning Progress &amp; Pathways
          </h3>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Current programmes, upcoming sequence, and completed academic history.
        </p>
      </div>

      {feedbackMsg && (
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-between gap-3">
          <span>{feedbackMsg}</span>
          <button onClick={() => setFeedbackMsg(null)} className="font-bold underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <div className="space-y-6">
        {students.map((student) => {
          const summary = calculateStudentPathwayProgress({
            studentRecord: student,
            programsMap,
            progressRecords: progressByStudent[student.id] || [],
            priorLearningRecords: priorByStudent[student.id] || [],
          });
          const childLocked = isChildLocked(student.id);
          const childEntitlement = (entitlement?.affectedChildren || []).find(
            (c) => c.childId === student.id
          );
          const childHistory = historyByStudent[student.id] || [];
          const allFlatNodes = flattenNodes(summary.rootBranches);

          // 1. Current Programme(s) — active current learning units
          const currentUnits = summary.currentUnits || [];

          // 2. Up Next — real eligible next units from learningPathwayEngine (never alphabetical guessing, never billed prematurely)
          const currentIds = new Set(currentUnits.map((u) => u.program.id));
          const upNextUnits = (summary.nextRecommendedUnits || []).filter(
            (u) => !currentIds.has(u.program.id) && u.selfStatus !== 'COMPLETED' && u.selfStatus !== 'PRIOR_LEARNING_APPROVED'
          );

          // 3. Previous Programmes — completed units + verified prior learning + historical enrolled records
          const completedTreeUnits = allFlatNodes.filter(
            (n) =>
              (n.children.length === 0 || n.isHybrid) &&
              (n.selfStatus === 'COMPLETED' || n.selfStatus === 'PRIOR_LEARNING_APPROVED')
          );
          const completedEmbeddedProgrammes = Array.isArray(student.enrolledPrograms)
            ? student.enrolledPrograms.filter((ep: any) => {
                if (!ep || typeof ep !== 'object') return false;
                const st = String(ep.status || ep.enrollmentStatus || ep.programmeStatus || '').toUpperCase();
                return (
                  ep.completed === true ||
                  ep.isCompleted === true ||
                  ep.isHistorical === true ||
                  ep.archived === true ||
                  ['COMPLETED', 'CONCLUDED', 'HISTORICAL', 'ARCHIVED', 'SUPERSEDED'].includes(st)
                );
              })
            : [];
          const previousCount =
            completedTreeUnits.length + completedEmbeddedProgrammes.length + childHistory.length;

          const isPathwayOpen = Boolean(openPathwayByStudent[student.id]);
          const isPreviousOpen = Boolean(openPreviousByStudent[student.id]);
          const tutorDisplay = student.tutorName || student.mentorName || student.assignedTutorName || '';

          return (
            <div
              key={student.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden"
            >
              {/* Student Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h4 className="font-bold text-base text-slate-900 dark:text-white">
                      {student.fullName || student.studentName || student.name}
                    </h4>
                    <span className="text-xs font-semibold text-[#14284B] dark:text-slate-300 tabular-nums">
                      {summary.overallProgress}% pathway complete
                    </span>
                    {childLocked ? (
                      <Link
                        to={`/portal/parent/billing?childId=${encodeURIComponent(student.id)}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B91C1C] text-white text-[11px] font-bold hover:bg-red-800 transition-colors"
                      >
                        <Lock size={10} />
                        Payment Due
                      </Link>
                    ) : childEntitlement?.basicHistoricalOnlyMode ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold">
                        Historical Only
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {summary.completedRequiredUnits} of {summary.totalRequiredUnits} required units completed
                    {tutorDisplay ? ` · Tutor: ${tutorDisplay}` : ''}
                    {summary.priorLearningApprovedUnits > 0
                      ? ` · ${summary.priorLearningApprovedUnits} prior-learning credited`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="p-5 space-y-5">
                {/* SECTION 1: Current Programme(s) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Current Programme{currentUnits.length === 1 ? '' : 's'}
                    </h5>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Active learning focus</span>
                  </div>

                  {currentUnits.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {currentUnits.map((unit) => (
                        <div
                          key={unit.program.id}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 p-4 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-slate-900 dark:text-white truncate">
                                {unit.program.title}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {unit.breadcrumbPath}
                              </p>
                            </div>
                            <span className="text-[11px] font-bold text-[#B91C1C] dark:text-red-400 shrink-0">
                              Active
                            </span>
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[11px] mb-1 tabular-nums">
                              <span className="text-slate-500 dark:text-slate-400">
                                {tutorDisplay ? `Tutor: ${tutorDisplay}` : 'Stage Progress'}
                              </span>
                              <span className="font-bold text-slate-900 dark:text-white">
                                {unit.selfProgress}%
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#B91C1C] transition-all"
                                style={{ width: `${unit.selfProgress}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : summary.rootBranches.length > 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between gap-3">
                      <span>
                        Assigned pathway:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {summary.rootBranches.map((b) => b.program.title).join(' · ')}
                        </strong>
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {summary.overallProgress >= 100 ? 'Pathway Completed' : 'Ready for Next Stage'}
                      </span>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 flex items-center gap-3 text-xs">
                      <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" aria-hidden="true" />
                      <div>
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          Programme pathway awaiting confirmation
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">
                          The academic team is finalising your child&apos;s current programme placement.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* SECTION 2: Up Next (Real pathway progression engine — never billed prematurely) */}
                {upNextUnits.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <ArrowRight size={13} className="text-[#14284B] dark:text-slate-300" />
                        <span>Up Next in Pathway</span>
                      </h5>
                      <span className="text-[11px] text-slate-400">Academic preview · not currently billed</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {upNextUnits.slice(0, 3).map((nextUnit) => (
                        <div
                          key={nextUnit.program.id}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
                        >
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {nextUnit.program.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {nextUnit.breadcrumbPath}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* SECTION 3: View Current Pathway (Collapsible Accordion — Collapsed by Default) */}
                {summary.rootBranches.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => togglePathwayAccordion(student.id)}
                      aria-expanded={isPathwayOpen}
                      className="w-full px-4 py-3 bg-slate-50/70 dark:bg-slate-900/60 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <Layers size={15} className="text-[#14284B] dark:text-slate-300 shrink-0" />
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          View Current Pathway
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          ({summary.rootBranches.length} assigned branch{summary.rootBranches.length === 1 ? '' : 'es'})
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <span>{isPathwayOpen ? 'Hide' : 'Expand'}</span>
                        {isPathwayOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </span>
                    </button>

                    {isPathwayOpen && (
                      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2 bg-white dark:bg-slate-950/30">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                          Click any folder arrow to expand or collapse nested modules and request prior-learning credit where eligible.
                        </p>
                        {summary.rootBranches.map((rootNode) => renderChildBranch(student, rootNode))}
                      </div>
                    )}
                  </div>
                )}

                {/* SECTION 4: Previous Programmes (Separate Expandable Academic History) */}
                {previousCount > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => togglePreviousAccordion(student.id)}
                      aria-expanded={isPreviousOpen}
                      className="w-full px-4 py-3 bg-slate-50/70 dark:bg-slate-900/60 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <History size={15} className="text-slate-600 dark:text-slate-400 shrink-0" />
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          Previous Programmes &amp; Completed History
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          ({completedTreeUnits.length + completedEmbeddedProgrammes.length} completed
                          {childHistory.length > 0 ? ` · ${childHistory.length} milestone${childHistory.length === 1 ? '' : 's'}` : ''})
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <span>{isPreviousOpen ? 'Hide' : 'View History'}</span>
                        {isPreviousOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </span>
                    </button>

                    {isPreviousOpen && (
                      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-4 bg-white dark:bg-slate-950/30">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Academic completion archive only. Completed programmes are never re-billed as current tuition.
                        </p>

                        {(completedTreeUnits.length > 0 || completedEmbeddedProgrammes.length > 0) && (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                            {completedTreeUnits.map((unit) => (
                              <div
                                key={`prev-unit-${unit.program.id}`}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                                    {unit.program.title}
                                  </p>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {unit.breadcrumbPath}
                                  </p>
                                </div>
                                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                                  {unit.selfStatus === 'PRIOR_LEARNING_APPROVED' ? 'Prior Credit' : 'Completed'}
                                </span>
                              </div>
                            ))}
                            {completedEmbeddedProgrammes.map((ep: any, idx: number) => (
                              <div
                                key={`prev-ep-${ep.id || ep.programId || idx}`}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                                    {ep.name || ep.programName || ep.title || 'Completed Programme'}
                                  </p>
                                  {ep.completedAt && (
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                      Completed {formatDateLabel(ep.completedAt)}
                                    </p>
                                  )}
                                </div>
                                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                                  Completed
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {childHistory.length > 0 && (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                            {childHistory.slice(0, 8).map((entry) => {
                              const actionLabel =
                                entry.actionType === 'MARK_STAGE_COMPLETED'
                                  ? 'Stage Completed'
                                  : entry.actionType === 'ADVANCE_TO_NEXT_STAGE'
                                    ? 'Stage Advanced'
                                    : 'Stage Updated';
                              const formatted = formatDateLabel(entry.completionDate || entry.createdAt);
                              return (
                                <div
                                  key={entry.id}
                                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                                >
                                  <div>
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                      {entry.newStageName || entry.rootProgramName}
                                    </span>
                                    <span className="mx-1.5 text-slate-400">·</span>
                                    <span className="font-semibold text-[#14284B] dark:text-slate-300">{actionLabel}</span>
                                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                      {entry.rootProgramName}
                                      {entry.previousStageName && entry.previousStageName !== entry.newStageName
                                        ? ` · From ${entry.previousStageName}`
                                        : ''}
                                      {entry.tutorName ? ` · Verified by ${entry.tutorName}` : ''}
                                    </span>
                                  </div>
                                  {formatted && (
                                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                      {formatted}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal: Parent Request Prior-Learning Recognition */}
      {requestModalTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitParentPriorRequest}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Award size={18} className="text-[#14284B] dark:text-white" />
                  <span>Request Prior-Learning Recognition</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Child:{' '}
                  <strong>
                    {requestModalTarget.student.fullName ||
                      requestModalTarget.student.studentName ||
                      requestModalTarget.student.name}
                  </strong>{' '}
                  · Unit: <strong>{requestModalTarget.node.breadcrumbPath}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRequestModalTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Basis for Prior-Learning Recognition
              </label>
              <select
                value={reqType}
                onChange={(e) => setReqType(e.target.value as PriorLearningRecognitionType)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 dark:text-white"
              >
                <option value="PRIOR_COMPLETION">Completed Previously</option>
                <option value="PORTFOLIO_VERIFIED">Has Built Practical Project / Portfolio</option>
                <option value="ASSESSMENT_PASSED">Ready for Diagnostic Assessment</option>
                <option value="CREDIT_TRANSFER">Completed at Previous Academy / School</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Certificate / Project Link or Evidence Reference *
              </label>
              <input
                type="text"
                required
                value={reqEvidence}
                onChange={(e) => setReqEvidence(e.target.value)}
                placeholder="e.g. Link to previous project, certificate, or school report"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Notes for Tutor / Administrator *
              </label>
              <textarea
                rows={2}
                required
                value={reqNotes}
                onChange={(e) => setReqNotes(e.target.value)}
                placeholder="Briefly describe what your child has already covered in this topic..."
                className="w-full p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRequestModalTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReq}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#14284B] text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Send size={13} />
                <span>{submittingReq ? 'Submitting...' : 'Submit Request'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default ParentLearningTracks;
