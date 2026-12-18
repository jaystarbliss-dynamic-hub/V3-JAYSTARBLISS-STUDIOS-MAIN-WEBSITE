import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Loader2,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { auth } from "../../lib/firebase";

export interface ExternalResultCandidateStudent {
  id: string;
  studentUid?: string;
  name: string;
  className?: string;
  schoolId?: string;
  schoolName?: string;
  email?: string;
}

export interface ExternalQuestionEntryRow {
  id: string;
  prompt: string;
  studentAnswer: string;
  correctAnswer: string;
  pointsAwarded: string;
  maxPoints: string;
}

interface ExternalExamResultModalProps {
  open: boolean;
  onClose: () => void;
  examId: string;
  examTitle: string;
  defaultMaxScore?: number;
  students: ExternalResultCandidateStudent[];
  existingAttempts: any[];
  initialStudentId?: string;
  onSaved?: () => Promise<void> | void;
}

const createEmptyRow = (index: number): ExternalQuestionEntryRow => ({
  id: `ext_q_${Date.now()}_${index}`,
  prompt: "",
  studentAnswer: "",
  correctAnswer: "",
  pointsAwarded: "0",
  maxPoints: "10",
});

export const ExternalExamResultModal: React.FC<ExternalExamResultModalProps> = ({
  open,
  onClose,
  examId,
  examTitle,
  defaultMaxScore = 100,
  students,
  existingAttempts,
  initialStudentId,
  onSaved,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [entryMode, setEntryMode] = useState<"SCORE_ONLY" | "DETAILED_QA">("SCORE_ONLY");
  const [scoreInput, setScoreInput] = useState("");
  const [maxScoreInput, setMaxScoreInput] = useState(String(defaultMaxScore || 100));
  const [useManualTotalOverride, setUseManualTotalOverride] = useState(false);
  const [rows, setRows] = useState<ExternalQuestionEntryRow[]>([createEmptyRow(1)]);
  const [feedback, setFeedback] = useState("");
  const [savingMode, setSavingMode] = useState<"DRAFT" | "RELEASE" | null>(null);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Deduplicate students + include any students who already have recorded external attempts
  const allCandidates = useMemo<ExternalResultCandidateStudent[]>(() => {
    const map = new Map<string, ExternalResultCandidateStudent>();
    students.forEach((s) => {
      if (!s.id) return;
      if (!map.has(s.id)) {
        map.set(s.id, s);
      }
    });
    existingAttempts.forEach((at) => {
      const sid = String(at.studentId || at.studentUid || "").trim();
      if (!sid) return;
      if (!map.has(sid)) {
        map.set(sid, {
          id: sid,
          studentUid: String(at.studentUid || sid),
          name: String(at.studentName || "Student"),
          className: String(at.className || ""),
          schoolId: String(at.schoolId || ""),
          schoolName: String(at.schoolName || ""),
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [students, existingAttempts]);

  const attemptByStudentId = useMemo(() => {
    const map = new Map<string, any>();
    existingAttempts.forEach((at) => {
      const sid = String(at.studentId || "").trim();
      const suid = String(at.studentUid || "").trim();
      if (sid) map.set(sid, at);
      if (suid && !map.has(suid)) map.set(suid, at);
    });
    return map;
  }, [existingAttempts]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allCandidates;
    return allCandidates.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        String(s.className || "").toLowerCase().includes(q) ||
        String(s.schoolName || "").toLowerCase().includes(q)
    );
  }, [allCandidates, searchQuery]);

  // Populate form when modal opens or selected student changes
  const hydrateForStudent = (sid: string) => {
    setSelectedStudentId(sid);
    setError("");
    setSuccessMsg("");
    const existing = attemptByStudentId.get(sid);
    if (existing) {
      const existingMode =
        String(existing.entryMode || "").toUpperCase() === "DETAILED_QA" ||
        (Array.isArray(existing.questionResults) && existing.questionResults.length > 0)
          ? "DETAILED_QA"
          : "SCORE_ONLY";
      setEntryMode(existingMode);
      setScoreInput(
        existing.score !== undefined && existing.score !== null ? String(existing.score) : ""
      );
      setMaxScoreInput(
        existing.maxScore !== undefined && existing.maxScore !== null
          ? String(existing.maxScore)
          : String(defaultMaxScore || 100)
      );
      setFeedback(String(existing.feedback || existing.tutorFeedback || ""));
      if (Array.isArray(existing.questionResults) && existing.questionResults.length > 0) {
        const qList = Array.isArray(existing.questions)
          ? existing.questions
          : Array.isArray(existing.questionsSnapshot)
          ? existing.questionsSnapshot
          : [];
        const qMap = new Map<string, any>();
        qList.forEach((q: any) => {
          if (q?.id) qMap.set(String(q.id), q);
        });
        const mappedRows: ExternalQuestionEntryRow[] = existing.questionResults.map(
          (qr: any, idx: number) => {
            const qId = String(qr.questionId || `ext_q_${idx + 1}`);
            const qMeta = qMap.get(qId) || {};
            return {
              id: qId,
              prompt: String(qr.prompt || qMeta.prompt || `Question ${idx + 1}`),
              studentAnswer: String(
                qr.answer ?? existing.answers?.[qId] ?? ""
              ),
              correctAnswer: String(qr.correctAnswer || qMeta.correctAnswer || ""),
              pointsAwarded: String(qr.pointsAwarded ?? 0),
              maxPoints: String(qr.maxPoints ?? qMeta.points ?? 10),
            };
          }
        );
        setRows(mappedRows);
        const sumA = mappedRows.reduce((s, r) => s + (Number(r.pointsAwarded) || 0), 0);
        const sumM = mappedRows.reduce((s, r) => s + (Number(r.maxPoints) || 0), 0);
        const differs =
          Math.abs(sumA - Number(existing.score ?? sumA)) > 0.01 ||
          Math.abs(sumM - Number(existing.maxScore ?? sumM)) > 0.01;
        setUseManualTotalOverride(differs);
      } else {
        setRows([createEmptyRow(1)]);
        setUseManualTotalOverride(false);
      }
    } else {
      setEntryMode("SCORE_ONLY");
      setScoreInput("");
      setMaxScoreInput(String(defaultMaxScore || 100));
      setFeedback("");
      setRows([createEmptyRow(1)]);
      setUseManualTotalOverride(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const defaultId =
      initialStudentId ||
      selectedStudentId ||
      allCandidates[0]?.id ||
      "";
    hydrateForStudent(defaultId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStudentId]);

  const selectedCandidate = useMemo(
    () => allCandidates.find((s) => s.id === selectedStudentId) || null,
    [allCandidates, selectedStudentId]
  );

  const selectedExistingAttempt = selectedStudentId
    ? attemptByStudentId.get(selectedStudentId) || null
    : null;

  const qaTotals = useMemo(() => {
    const awarded = rows.reduce((sum, r) => sum + (Number(r.pointsAwarded) || 0), 0);
    const max = rows.reduce((sum, r) => sum + (Number(r.maxPoints) || 0), 0);
    return {
      awarded: Number(awarded.toFixed(2)),
      max: Number(max.toFixed(2)),
    };
  }, [rows]);

  const effectiveScore =
    entryMode === "DETAILED_QA" && !useManualTotalOverride
      ? qaTotals.awarded
      : Number(scoreInput);
  const effectiveMaxScore =
    entryMode === "DETAILED_QA" && !useManualTotalOverride
      ? qaTotals.max
      : Number(maxScoreInput);

  const computedPct =
    Number.isFinite(effectiveScore) &&
    Number.isFinite(effectiveMaxScore) &&
    effectiveMaxScore > 0
      ? Math.round((Math.max(0, effectiveScore) / effectiveMaxScore) * 1000) / 10
      : null;

  const updateRow = (index: number, patch: Partial<ExternalQuestionEntryRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const handleSave = async (saveMode: "DRAFT" | "RELEASE") => {
    setError("");
    setSuccessMsg("");
    if (!selectedCandidate) {
      setError("Please select a student first.");
      return;
    }

    if (entryMode === "SCORE_ONLY") {
      const sVal = Number(scoreInput);
      const mVal = Number(maxScoreInput);
      if (!Number.isFinite(mVal) || mVal <= 0) {
        setError("Enter a valid Maximum Score greater than 0.");
        return;
      }
      if (!Number.isFinite(sVal) || sVal < 0 || sVal > mVal) {
        setError(`Enter a valid score between 0 and ${mVal}.`);
        return;
      }
    } else {
      if (rows.length === 0) {
        setError("Add at least one question entry.");
        return;
      }
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row.prompt.trim()) {
          setError(`Question #${i + 1} needs a question prompt.`);
          return;
        }
        const mPts = Number(row.maxPoints);
        const aPts = Number(row.pointsAwarded);
        if (!Number.isFinite(mPts) || mPts <= 0) {
          setError(`Question #${i + 1} max marks must be greater than 0.`);
          return;
        }
        if (!Number.isFinite(aPts) || aPts < 0 || aPts > mPts) {
          setError(`Question #${i + 1} awarded marks must be between 0 and ${mPts}.`);
          return;
        }
      }
      if (useManualTotalOverride) {
        const sVal = Number(scoreInput);
        const mVal = Number(maxScoreInput);
        if (!Number.isFinite(mVal) || mVal <= 0) {
          setError("Override maximum score must be greater than 0.");
          return;
        }
        if (!Number.isFinite(sVal) || sVal < 0 || sVal > mVal) {
          setError(`Override total score must be between 0 and ${mVal}.`);
          return;
        }
      }
    }

    setSavingMode(saveMode);
    try {
      const token = await auth.currentUser?.getIdToken(true);
      if (!token) throw new Error("Your sign-in session expired. Please refresh and sign in again.");

      const payload: Record<string, any> = {
        action: "record_external_result",
        examId,
        attemptId: selectedExistingAttempt?.id || undefined,
        studentId: selectedCandidate.id,
        studentUid: selectedCandidate.studentUid || selectedCandidate.id,
        studentName: selectedCandidate.name,
        className: selectedCandidate.className || "",
        schoolId: selectedCandidate.schoolId || "",
        schoolName: selectedCandidate.schoolName || "",
        entryMode,
        saveMode,
        feedback: feedback.trim(),
      };

      if (entryMode === "SCORE_ONLY") {
        payload.score = Number(scoreInput);
        payload.maxScore = Number(maxScoreInput);
      } else {
        payload.items = rows.map((r, idx) => ({
          questionId: r.id || `ext_q_${idx + 1}`,
          prompt: r.prompt.trim(),
          studentAnswer: r.studentAnswer.trim(),
          correctAnswer: r.correctAnswer.trim(),
          pointsAwarded: Number(r.pointsAwarded),
          maxPoints: Number(r.maxPoints),
        }));
        if (useManualTotalOverride) {
          payload.score = Number(scoreInput);
          payload.maxScore = Number(maxScoreInput);
        }
      }

      const response = await fetch("/.netlify/functions/jdi-exam-management", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const res: {
        ok?: boolean;
        error?: string;
        score?: number;
        maxScore?: number;
        percentage?: number;
        resultReleased?: boolean;
      } = await response.json().catch(() => ({}));
      if (!response.ok || !res.ok) {
        throw new Error(res.error || `Failed to save external exam result (${response.status}).`);
      }

      setSuccessMsg(
        res.resultReleased
          ? `Released result for ${selectedCandidate.name}: ${res.score}/${res.maxScore} (${res.percentage}%). Visible to student and parent now.`
          : `Saved draft result for ${selectedCandidate.name}: ${res.score}/${res.maxScore} (${res.percentage}%). Hidden from students/parents until released.`
      );
      await onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save external exam result.");
    } finally {
      setSavingMode(null);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="external-result-modal-title"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121620] shadow-2xl overflow-hidden my-6 flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/60">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
              <ClipboardCheck size={14} /> External Assessment Grading
            </span>
            <h2
              id="external-result-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate mt-0.5"
            >
              Record &amp; Release Student Results — {examTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Enter either a quick summary score or full question-by-question answers. Drafts stay hidden from students and parents until you release them.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {/* Left Column: Student Roster Picker */}
          <div className="md:col-span-4 p-4 space-y-3 bg-slate-50/40 dark:bg-slate-950/30">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                Select Learner ({allCandidates.length})
              </span>
            </div>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search learner or class…"
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none focus:border-[#1E293B]"
              />
            </div>

            <div className="space-y-1.5 max-h-[340px] md:max-h-[460px] overflow-y-auto pr-1">
              {filteredCandidates.length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-6">
                  No matching learners found.
                </div>
              ) : (
                filteredCandidates.map((student) => {
                  const att = attemptByStudentId.get(student.id);
                  const isSelected = student.id === selectedStudentId;
                  const statusLabel = att
                    ? att.resultReleased
                      ? "Released"
                      : "Draft"
                    : "Not Recorded";
                  const statusClasses = att
                    ? att.resultReleased
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400";

                  return (
                    <button
                      key={student.id}
                      type="button"
                      onClick={() => hydrateForStudent(student.id)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? "border-[#1E293B] dark:border-white bg-white dark:bg-slate-900 shadow-sm ring-1 ring-[#1E293B]/15"
                          : "border-transparent hover:border-slate-200 dark:hover:border-slate-700 hover:bg-white/70 dark:hover:bg-slate-900/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {student.name}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${statusClasses}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">
                          {student.className || student.schoolName || "Enrolled Learner"}
                        </span>
                        {att && typeof att.score === "number" && (
                          <span className="font-bold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                            {att.score}/{att.maxScore}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Result Entry Form */}
          <div className="md:col-span-8 p-5 space-y-4">
            {error && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
            {successMsg && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {!selectedCandidate ? (
              <div className="text-xs text-slate-500 py-10 text-center">
                Select a learner from the roster on the left to record their external exam result.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-sm font-black text-slate-900 dark:text-white">
                      {selectedCandidate.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {selectedCandidate.className || "Enrolled Student"}
                      {selectedCandidate.schoolName ? ` · ${selectedCandidate.schoolName}` : ""}
                    </div>
                  </div>
                  {computedPct !== null && (
                    <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-right tabular-nums">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Computed Score</div>
                      <div className="text-sm font-black text-slate-900 dark:text-white">
                        {effectiveScore} / {effectiveMaxScore} ({computedPct}%)
                      </div>
                    </div>
                  )}
                </div>

                {/* Mode Switcher */}
                <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEntryMode("SCORE_ONLY")}
                    className={`py-2 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      entryMode === "SCORE_ONLY"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <ClipboardCheck size={14} /> Option A: Score Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode("DETAILED_QA")}
                    className={`py-2 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      entryMode === "DETAILED_QA"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <FileText size={14} /> Option B: Questions &amp; Answers
                  </button>
                </div>

                {entryMode === "SCORE_ONLY" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Score Obtained *
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={scoreInput}
                        onChange={(e) => setScoreInput(e.target.value)}
                        placeholder="e.g. 82"
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Maximum Score *
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="0.5"
                        value={maxScoreInput}
                        onChange={(e) => setMaxScoreInput(e.target.value)}
                        placeholder="e.g. 100"
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Question Breakdown ({rows.length} item{rows.length === 1 ? "" : "s"})
                      </span>
                      <button
                        type="button"
                        onClick={() => setRows((prev) => [...prev, createEmptyRow(prev.length + 1)])}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold inline-flex items-center gap-1 hover:opacity-90 cursor-pointer"
                      >
                        <Plus size={13} /> Add Question
                      </button>
                    </div>

                    <div className="space-y-3 max-h-[290px] overflow-y-auto pr-1">
                      {rows.map((row, idx) => (
                        <div
                          key={row.id}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                              Question #{idx + 1}
                            </span>
                            {rows.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRows((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-red-600 hover:text-red-700 p-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                aria-label={`Remove question ${idx + 1}`}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={row.prompt}
                            onChange={(e) => updateRow(idx, { prompt: e.target.value })}
                            placeholder="Question prompt or topic *"
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={row.studentAnswer}
                              onChange={(e) => updateRow(idx, { studentAnswer: e.target.value })}
                              placeholder="Student's answer"
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                            />
                            <input
                              type="text"
                              value={row.correctAnswer}
                              onChange={(e) => updateRow(idx, { correctAnswer: e.target.value })}
                              placeholder="Expected / correct answer (optional)"
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                                Marks Awarded
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={row.pointsAwarded}
                                onChange={(e) => updateRow(idx, { pointsAwarded: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                                Max Marks
                              </label>
                              <input
                                type="number"
                                min="0.5"
                                step="0.5"
                                value={row.maxPoints}
                                onChange={(e) => updateRow(idx, { maxPoints: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2">
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useManualTotalOverride}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setUseManualTotalOverride(checked);
                            if (checked) {
                              setScoreInput(String(qaTotals.awarded));
                              setMaxScoreInput(String(qaTotals.max || 100));
                            }
                          }}
                          className="w-3.5 h-3.5 accent-[#B91C1C]"
                        />
                        Override auto-calculated total ({qaTotals.awarded} / {qaTotals.max})
                      </label>
                      {useManualTotalOverride && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={scoreInput}
                            onChange={(e) => setScoreInput(e.target.value)}
                            placeholder="Total score"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                          />
                          <input
                            type="number"
                            min="1"
                            step="0.5"
                            value={maxScoreInput}
                            onChange={(e) => setMaxScoreInput(e.target.value)}
                            placeholder="Max score"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Tutor Remarks / Feedback */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Tutor / Examiner Feedback (Optional)
                  </label>
                  <textarea
                    rows={3}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="Add strengths, key observations, or next steps for the student and parent…"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                {/* Action Footer */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Close
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingMode !== null}
                      onClick={() => void handleSave("DRAFT")}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {savingMode === "DRAFT" ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Save size={14} />
                      )}
                      Save as Draft
                    </button>
                    <button
                      type="button"
                      disabled={savingMode !== null}
                      onClick={() => void handleSave("RELEASE")}
                      className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {savingMode === "RELEASE" ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Send size={14} />
                      )}
                      Save &amp; Release Result
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
