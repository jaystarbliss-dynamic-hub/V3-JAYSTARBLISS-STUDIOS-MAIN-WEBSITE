import { Fragment, useEffect, useState, useMemo, useRef, useCallback } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  LearningOperationsWorkspaceNav,
  AssessmentsSubWorkspaceNav,
} from "../../components/admin/ui/AdminWorkspacePrimitives";
import { auth, db, getAllClientDatabases, getDatabaseHeaders } from "../../lib/firebase";
import {
  collection,
  getDocs,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  arrayUnion,
  serverTimestamp,
  getDoc,
  limit,
  query,
  where,
} from "firebase/firestore";
import { cachedRead } from "../../lib/firestoreReadCache";
import { createZip } from "../../modules/examinations/zip";
import { createXlsx } from "../../modules/examinations/xlsx";
import { generateExamReportPdf } from "../../lib/examReportPdfGenerator";
import {
  computeExamMaxScore,
  calculateScorePercentage,
  normalizeClassName,
  expandGradeRange,
  resolvePartnerSchoolName,
  canManageExamRecord,
  normalizeDeliveryMode,
  normalizeWorkType,
  getWorkTypeLabels,
  isAttemptResultReleased,
  classifyStudentEnrolment,
  isAttemptOverdueForExpiry,
  isExamPastEffectiveDeadline,
  resolveCanonicalExamStatus,
  mergeExamRecordByPrecedence,
  gradeAnswers,
  resolveAttemptQuestions,
  type WorkType,
} from "../../lib/classes";
import {
  fetchAcademicStudentsFallback,
  resolveTutorAssignedContext,
} from "../../lib/academicFallback";
import {
  TUTOR_REMARK_PRESETS,
  getSuggestedTutorRemark,
} from "../../lib/tutorRemarks";
import { ReferenceLookupPanel } from "../../components/academic-reporting/ReferenceLookupPanel";
import { ReleasedOfficialReportsSection } from "../../components/academic-reporting/ReleasedOfficialReportsSection";
import { getEffectiveAuth } from "../../utils/impersonation";
import {
  FloatingActionMenu,
  RowActionMenuButton,
  type RowActionItem,
  useRowActionMenu,
} from "../../components/ui/RowActionMenu";
import {
  School,
  BookOpenCheck,
  CheckCircle2,
  FileSpreadsheet,
  FileArchive,
  Download,
  KeyRound,
  Copy,
  Check,
  Clock,
  Calendar,
  Search,
  RefreshCw,
  ExternalLink,
  Layers,
  History,
  FileText,
  AlertCircle,
  Lock,
  MessageSquare,
  X,
  Eye,
  Link2,
  Users,
  User,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Award,
  Play,
  RotateCcw,
  ArrowUpDown,
} from "lucide-react";
import {
  sortAssessments,
  groupAssessmentsByRecency,
  formatAssessmentRecencyLabel,
  sortDropdownLabels,
  sortNamedEntities,
  toTimestampMs,
  type AssessmentSortOrder,
} from "../../lib/assessmentOrdering";
import { TableSkeleton, MetricGridSkeleton } from "../../components/ui/Skeleton";

function attemptStatusRank(status?: string): number {
  const s = String(status || "").toLowerCase();
  if (s === "graded") return 4;
  if (s === "submitted" || s === "completed") return 3;
  if (s === "expired") return 2;
  if (s === "in_progress") return 1;
  return 0;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (
    value &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function resolveQuestionMaxPoints(
  q: any,
  fallbackResult?: any,
  fallbackManual?: any
): number {
  if (String(q?.type || "") === "learning_resource") return 0;
  const raw =
    q?.points ??
    q?.maxPoints ??
    q?.marks ??
    fallbackManual?.maxPoints ??
    fallbackResult?.maxPoints ??
    fallbackResult?.points ??
    1;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : 1;
}

function resolveReviewQuestionsForAttempt(
  exam: Exam | undefined,
  attempt: Attempt
): Question[] {
  const base = resolveAttemptQuestions(exam || {}, attempt) as any[];
  const existingResults = Array.isArray(attempt?.questionResults)
    ? attempt.questionResults
    : [];
  const existingManual = Array.isArray(attempt?.manualMarks)
    ? attempt.manualMarks
    : [];

  if (base.length > 0) {
    return base.map((q, idx) => {
      const qId = String(q?.id ?? `q${idx + 1}`);
      const resMatch =
        existingResults.find((r: any) => String(r?.questionId ?? "") === qId) ||
        existingResults[idx];
      const manMatch =
        existingManual.find((m: any) => String(m?.questionId ?? "") === qId) ||
        existingManual[idx];
      return {
        ...q,
        id: qId,
        prompt: String(q?.prompt || q?.title || q?.label || `Question ${idx + 1}`),
        type: String(q?.type || "single_choice"),
        points: resolveQuestionMaxPoints(q, resMatch, manMatch),
      };
    });
  }

  if (existingResults.length > 0) {
    return existingResults.map((r: any, idx: number) => {
      const qId = String(r?.questionId ?? r?.criterionId ?? r?.id ?? `q${idx + 1}`);
      const manMatch =
        existingManual.find((m: any) => String(m?.questionId ?? "") === qId) ||
        existingManual[idx];
      return {
        id: qId,
        prompt: String(r?.prompt || r?.label || r?.title || `Item ${idx + 1}`),
        type: String(r?.type || "practical_task"),
        points: resolveQuestionMaxPoints(r, r, manMatch),
      };
    });
  }

  return [];
}

function isTutorAssignedToSchoolData(
  s: Record<string, any>,
  uidOrAliases: string | Set<string>,
  emailLower: string
): boolean {
  const uidSet =
    typeof uidOrAliases === "string"
      ? new Set([uidOrAliases].filter(Boolean))
      : uidOrAliases;

  const matchesEntry = (entry: any): boolean => {
    if (!entry) return false;
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      return uidSet.has(trimmed) || (Boolean(emailLower) && trimmed.toLowerCase() === emailLower);
    }
    if (typeof entry === "object") {
      const ids = [entry.id, entry.uid, entry.tutorId, entry.staffId, entry.userId]
        .map((x) => String(x || "").trim())
        .filter(Boolean);
      if (ids.length > 0) {
        return ids.some((id) => uidSet.has(id));
      }
      if (emailLower) {
        const emails = [entry.email, entry.tutorEmail, entry.staffEmail]
          .map((x) => String(x || "").trim().toLowerCase())
          .filter(Boolean);
        if (emails.includes(emailLower)) return true;
      }
    }
    return false;
  };

  if (
    [s.tutorId, s.staffId, s.assignedTutorId, s.assignedStaffId]
      .map((x) => String(x || "").trim())
      .some((id) => Boolean(id) && uidSet.has(id))
  ) {
    return true;
  }

  const topArrays = [
    s.tutors,
    s.assignedTutors,
    s.assignedTutorIds,
    s.assignedStaff,
    s.staffIds,
    s.tutorIds,
  ];
  for (const arr of topArrays) {
    if (Array.isArray(arr) && arr.some(matchesEntry)) return true;
  }

  if (Array.isArray(s.programs)) {
    for (const p of s.programs) {
      if (!p || typeof p !== "object") continue;
      if (matchesEntry(p.tutorId) || matchesEntry(p.staffId)) return true;
      if (Array.isArray(p.assignedTutors) && p.assignedTutors.some(matchesEntry)) return true;
      if (Array.isArray(p.tutors) && p.tutors.some(matchesEntry)) return true;
      if (Array.isArray(p.assignedStaff) && p.assignedStaff.some(matchesEntry)) return true;
    }
  }

  return false;
}

type Question = {
  id: string;
  prompt: string;
  points: number;
  type: string;
  options?: { id: string; text: string }[];
  correctOptionIds?: string[];
  acceptedAnswers?: string[];
  explanation?: string;
  deliverableInstructions?: string;
  submissionMethod?: string;
};

type Exam = {
  id: string;
  title: string;
  subject: string;
  status: string;
  workType?: WorkType;
  gradingMode?: "automatic" | "manual" | string;
  deliveryMode?: "NATIVE" | "EXTERNAL_LINK" | "CODING_LAB";
  externalUrl?: string;
  durationMinutes: number;
  schoolId?: string;
  schoolName?: string;
  targetSchoolIds?: string[];
  schoolIds?: string[];
  recipientMode?: string;
  targetStudentIds?: string[];
  excludedStudentIds?: string[];
  targetClass?: string;
  className?: string;
  classIds?: string[];
  gradeTargetMode?: "ALL" | "SPECIFIC" | "RANGE";
  gradeRange?: { from: string; to: string } | null;
  targetProgramIds?: string[];
  targetProgramTitles?: string[];
  passcode?: string;
  dueDate?: string;
  availableFrom?: string;
  availableUntil?: string;
  maxScore?: number;
  questionCount?: number;
  questions?: Question[];
  createdBy?: string;
  tutorId?: string;
  authorUid?: string;
  assignedTutorId?: string;
  authorizedTutorIds?: string[];
  permittedTutorIds?: string[];
  collaboratorUids?: string[];
  assignedTutorIds?: string[];
  allowInProgressFinish?: boolean;
  manuallyOpenedAt?: string | null;
  manuallyClosedAt?: string | null;
  manuallyReopenedAt?: string | null;
  updatedAt?: any;
  createdAt?: any;
};

type Attempt = {
  id: string;
  examId: string;
  studentId: string;
  studentUid?: string;
  studentName: string;
  className: string;
  schoolId?: string;
  schoolName?: string;
  status: string;
  deadlineAt?: string;
  score?: number;
  maxScore?: number;
  percentage?: number;
  submittedAt?: any;
  gradedAt?: any;
  releasedAt?: any;
  updatedAt?: any;
  startedAt?: any;
  resultReleased?: boolean;
  autoGraded?: boolean;
  answers?: Record<string, any>;
  submissionUrl?: string;
  deliverableUrl?: string;
  questions?: Question[];
  questionsSnapshot?: Question[];
  questionResults?: {
    questionId: string;
    answer?: any;
    correct?: boolean;
    manualReview?: boolean;
    autoScored?: boolean;
    gradedByTutor?: boolean;
    pointsAwarded?: number;
    maxPoints?: number;
  }[];
  manualMarks?: {
    questionId: string;
    pointsAwarded: number;
    maxPoints: number;
  }[];
  feedback?: string;
  tutorFeedback?: string;
};

interface PrivateLearnerRecord {
  id: string;
  uid?: string;
  name: string;
  className: string;
  subType: "parent" | "individual";
}

interface SchoolLearnerRecord {
  id: string;
  uid?: string;
  name: string;
  schoolId: string;
  schoolName: string;
  className: string;
}

interface ParsedStructuredSubmission {
  textResponse?: string;
  linkUrl?: string;
  fileDataUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
}

function parseAnswerObject(raw: any): ParsedStructuredSubmission {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as ParsedStructuredSubmission;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        return JSON.parse(trimmed) as ParsedStructuredSubmission;
      } catch {
        // fall through
      }
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return { linkUrl: trimmed };
    }
    if (trimmed.startsWith("data:")) {
      return { fileDataUrl: trimmed, fileName: "submitted-file" };
    }
    const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    if (urlMatch) {
      return { textResponse: raw, linkUrl: urlMatch[0] };
    }
    return { textResponse: raw };
  }
  return {};
}

function extractAttemptSubmittedLinks(
  attempt: Attempt,
  exam?: Exam
): { label: string; url: string; questionId?: string }[] {
  const found: { label: string; url: string; questionId?: string }[] = [];
  const seen = new Set<string>();
  const addLink = (urlRaw: any, label: string, questionId?: string) => {
    const u = String(urlRaw || "").trim();
    if (!u || !/^https?:\/\//i.test(u)) return;
    if (seen.has(u)) return;
    seen.add(u);
    found.push({ label, url: u, questionId });
  };

  addLink(attempt.submissionUrl, "Submitted Deliverable Link");
  addLink(attempt.deliverableUrl, "Submitted Project Link");

  const questions = resolveAttemptQuestions(exam || {}, attempt) as Question[];
  const qMap = new Map<string, { index: number; prompt: string }>();
  questions.forEach((q, idx) => {
    if (q?.id) qMap.set(String(q.id), { index: idx + 1, prompt: q.prompt || `Item ${idx + 1}` });
  });

  if (attempt.answers && typeof attempt.answers === "object") {
    Object.entries(attempt.answers).forEach(([qId, rawVal]) => {
      const parsed = parseAnswerObject(rawVal);
      if (parsed.linkUrl) {
        const qInfo = qMap.get(qId);
        addLink(
          parsed.linkUrl,
          qInfo ? `Q${qInfo.index} Link` : "Submitted Link",
          qId
        );
      }
    });
  }

  return found;
}

function formatQuestionAnswerForTutor(q: Question, rawAnswer: any): {
  displayText: string;
  linkUrl?: string;
  fileDataUrl?: string;
  fileName?: string;
} {
  if (rawAnswer === undefined || rawAnswer === null || rawAnswer === "") {
    return { displayText: "No answer submitted" };
  }
  if (["single_choice", "true_false", "dropdown"].includes(q.type)) {
    const opt = (q.options || []).find((o) => String(o.id) === String(rawAnswer));
    return { displayText: opt ? `${opt.text} (${opt.id})` : String(rawAnswer) };
  }
  if (q.type === "multiple_choice") {
    const arr = Array.isArray(rawAnswer) ? rawAnswer : [rawAnswer];
    const labels = arr.map((id) => {
      const opt = (q.options || []).find((o) => String(o.id) === String(id));
      return opt ? opt.text : String(id);
    });
    return { displayText: labels.join(", ") || "No option selected" };
  }
  const parsed = parseAnswerObject(rawAnswer);
  const parts: string[] = [];
  if (parsed.textResponse?.trim()) parts.push(parsed.textResponse.trim());
  if (parsed.linkUrl?.trim() && !parts.includes(parsed.linkUrl.trim())) {
    parts.push(`Link: ${parsed.linkUrl.trim()}`);
  }
  if (parsed.fileName?.trim()) {
    parts.push(`Attached File: ${parsed.fileName.trim()}`);
  }
  return {
    displayText: parts.join("\n") || String(rawAnswer),
    linkUrl: parsed.linkUrl?.trim(),
    fileDataUrl: parsed.fileDataUrl?.trim(),
    fileName: parsed.fileName?.trim(),
  };
}

function formatExpectedKeyForTutor(q: Question): string {
  if (["single_choice", "true_false", "dropdown", "multiple_choice"].includes(q.type)) {
    const ids = Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [];
    if (!ids.length) return "Manual / Tutor Evaluation";
    return ids
      .map((id) => {
        const opt = (q.options || []).find((o) => String(o.id) === String(id));
        return opt ? opt.text : String(id);
      })
      .join(", ");
  }
  if (Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0) {
    return q.acceptedAnswers.join(" | ");
  }
  return "Practical / Manual Tutor Review";
}

function formatTimestampShort(val: any): string {
  if (!val) return "—";
  try {
    if (typeof val?.toDate === "function") {
      return val.toDate().toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    if (typeof val?.seconds === "number") {
      return new Date(val.seconds * 1000).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
  } catch {
    // ignore
  }
  return String(val);
}

interface ExaminationHistoryProps {
  mode?: "overview" | "history";
}

export default function ExaminationHistory({ mode }: ExaminationHistoryProps = {}) {
  const location = useLocation();
  const isSchoolPortal = location.pathname.startsWith("/portal/school");
  const isAdminWorkspace = location.pathname.startsWith("/admin/");

  const effectiveMode: "overview" | "history" = useMemo(() => {
    if (mode) return mode;
    const clean = location.pathname.replace(/\/+$/, "");
    if (clean.endsWith("/exams")) return "overview";
    return "history";
  }, [mode, location.pathname]);

  const [userRole, setUserRole] = useState<string>(isSchoolPortal ? "SCHOOL" : "");
  const [schoolId, setSchoolId] = useState<string>(() =>
    isSchoolPortal
      ? sessionStorage.getItem("schoolId") || sessionStorage.getItem("schoolDocId") || ""
      : ""
  );
  const [schoolAliases, setSchoolAliases] = useState<string[]>([]);
  const [availableSchools, setAvailableSchools] = useState<{ id: string; name: string }[]>([]);
  const [schoolNameMap, setSchoolNameMap] = useState<Record<string, string>>({});
  const [privateLearners, setPrivateLearners] = useState<PrivateLearnerRecord[]>([]);
  const [schoolLearners, setSchoolLearners] = useState<SchoolLearnerRecord[]>([]);
  const [scopeReady, setScopeReady] = useState(false);

  // Recipient Category Filtering (All | Partner Schools | Private Students)
  const [recipientCategory, setRecipientCategory] = useState<
    "all" | "partner_schools" | "private_students"
  >("all");
  const [privateSubFilter, setPrivateSubFilter] = useState<"all" | "parent" | "individual">("all");
  const [selectedStudentId, setSelectedStudentId] = useState<string>("");

  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [selected, setSelected] = useState("");
  const [selectedClass, setSelectedClass] = useState("");
  const [attemptStateFilter, setAttemptStateFilter] = useState<
    "all" | "released" | "submitted" | "in_progress" | "expired"
  >("all");
  const [overviewStatusFilter, setOverviewStatusFilter] = useState<"all" | "active" | "upcoming">(
    "all"
  );
  const [workTypeTab, setWorkTypeTab] = useState<"ALL" | WorkType>("ALL");
  const [overviewSearch, setOverviewSearch] = useState("");
  const [archiveSearch, setArchiveSearch] = useState("");
  const [assessmentDropdownSort, setAssessmentDropdownSort] =
    useState<AssessmentSortOrder>("newest");
  const [overviewSortOrder, setOverviewSortOrder] = useState<AssessmentSortOrder>("newest");
  const [archiveSortOrder, setArchiveSortOrder] = useState<AssessmentSortOrder>("newest");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState("");
  const [copiedExamId, setCopiedExamId] = useState<string | null>(null);
  const [copiedUrlKey, setCopiedUrlKey] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [bulkReleaseBusy, setBulkReleaseBusy] = useState(false);
  const [releaseModalAttempt, setReleaseModalAttempt] = useState<Attempt | null>(null);
  const [releaseRemarkInput, setReleaseRemarkInput] = useState<string>("");

  // Compact Actions Dropdown state
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement | null>(null);

  // Detailed Submission Review & Marking Modal state
  const [reviewModalAttempt, setReviewModalAttempt] = useState<Attempt | null>(null);
  const [reviewMarksMap, setReviewMarksMap] = useState<Record<string, number>>({});
  const [reviewMarksInputMap, setReviewMarksInputMap] = useState<Record<string, string>>({});
  const [reviewTotalOverride, setReviewTotalOverride] = useState<string>("");
  const [reviewHasCustomTotalOverride, setReviewHasCustomTotalOverride] = useState<boolean>(false);
  const [reviewRemarkInput, setReviewRemarkInput] = useState<string>("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const serverManagementUnavailableRef = useRef<boolean>(false);

  // Detailed Archived Assessment Modal state
  const [archivedDetailExam, setArchivedDetailExam] = useState<Exam | null>(null);
  const deepLinkHandledRef = useRef<string>("");

  // Contextual Assessment Options Menu & Manual Status Confirmation Modal state
  const examContextMenu = useRowActionMenu<Exam>();
  const [pendingStatusAction, setPendingStatusAction] = useState<{
    exam: Exam;
    nextStatus: "active" | "completed";
    mode: "open" | "close" | "reopen";
  } | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);

  const [tutorAliasIds, setTutorAliasIds] = useState<string[]>([]);

  const isSchoolUser =
    isSchoolPortal || ["SCHOOL", "SCHOOL_ADMIN"].includes(userRole.toUpperCase());
  const isPlatformAdmin =
    !getEffectiveAuth().isMasquerading &&
    (isAdminWorkspace || ["ADMIN", "SUPER_ADMIN", "SUPERADMIN"].includes(userRole.toUpperCase()));

  const canManageExamForCaller = useCallback(
    (ex?: Exam | null): boolean => {
      if (!ex || isSchoolUser) return false;
      if (isPlatformAdmin) return true;
      const effectiveAuth = getEffectiveAuth();
      const callerUid = effectiveAuth.effectiveUid || auth.currentUser?.uid || "";
      const callerRole =
        effectiveAuth.effectiveRole || userRole || sessionStorage.getItem("userRole") || "STAFF";
      const schoolKeys = availableSchools.flatMap((s) =>
        [s.id, (s as any).code, s.name].filter(Boolean).map(String)
      );
      return canManageExamRecord({
        exam: ex,
        uid: callerUid,
        callerIds: tutorAliasIds,
        role: callerRole,
        assignedSchoolIds: schoolKeys,
      });
    },
    [isSchoolUser, isPlatformAdmin, userRole, availableSchools, tutorAliasIds]
  );

  const handleManualExamStatusChange = async (
    exam: Exam,
    nextStatus: "active" | "completed"
  ) => {
    setMessage("");
    const currentUser = auth.currentUser;
    const effectiveAuth = getEffectiveAuth();
    const callerUid = effectiveAuth.effectiveUid || currentUser?.uid || "";
    const callerRole =
      effectiveAuth.effectiveRole ||
      (isPlatformAdmin ? "SUPER_ADMIN" : userRole || sessionStorage.getItem("userRole") || "STAFF");
    if (!currentUser || !callerUid) {
      throw new Error("Please sign in again.");
    }
    if (!canManageExamForCaller(exam)) {
      const msg =
        "You do not have permission to change the status of an assessment belonging to another tutor.";
      setMessage(msg);
      throw new Error(msg);
    }

    const token = await currentUser.getIdToken();
    const prevStatus = String(exam.status || "draft").toLowerCase();
    const nowIso = new Date().toISOString();
    const actorRoleLabel = isPlatformAdmin ? "Administrator" : "Tutor";
    const actorName =
      effectiveAuth.effectiveName ||
      currentUser.displayName ||
      currentUser.email ||
      sessionStorage.getItem("userName") ||
      actorRoleLabel;
    const isManualClose = nextStatus === "completed";
    const isManualReopen =
      nextStatus === "active" &&
      (prevStatus === "completed" ||
        prevStatus === "closed" ||
        isExamPastEffectiveDeadline(exam));
    const actionType = isManualClose
      ? "manual_closure"
      : isManualReopen
        ? "manual_reopen"
        : "manual_activation";

    let handledServerSide = false;
    if (!serverManagementUnavailableRef.current) {
      try {
        const res = await fetch("/.netlify/functions/jdi-exam-management", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify({
            action: "activate",
            examId: exam.id,
            status: nextStatus,
            allowInProgressFinish: false,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 503 || data?.fallback) {
          serverManagementUnavailableRef.current = true;
        }
        const isRecoverableProfileFallback =
          res.status === 403 &&
          typeof data?.error === "string" &&
          /portal profile not found/i.test(data.error);
        if (res.ok && !data.fallback) {
          handledServerSide = true;
        } else if (
          !data.fallback &&
          !isRecoverableProfileFallback &&
          res.status !== 404 &&
          res.status !== 503
        ) {
          throw new Error(data.error || "Unable to update assessment status.");
        }
      } catch (serverErr) {
        if (serverErr instanceof Error && !serverErr.message.includes("Failed to fetch")) {
          setMessage(serverErr.message);
          throw serverErr;
        }
      }
    }

    if (!handledServerSide) {
      const historyEntry = {
        examId: exam.id,
        examTitle: exam.title || "Assessment",
        fromStatus: prevStatus,
        toStatus: nextStatus,
        previousStatus: prevStatus,
        newStatus: nextStatus,
        actionType,
        actorUid: callerUid,
        actorName,
        actorRole: callerRole,
        timestamp: nowIso,
        note: isManualClose
          ? `Manually closed by ${actorName} (${actorRoleLabel})`
          : isManualReopen
            ? `Manually reopened by ${actorName} (${actorRoleLabel})`
            : `Manually activated by ${actorName} (${actorRoleLabel})`,
      };
      const updatePayload: Record<string, any> = {
        status: nextStatus,
        allowInProgressFinish: !isManualClose,
        updatedAt: serverTimestamp(),
        updatedBy: callerUid,
        statusHistory: arrayUnion(historyEntry),
        ...(isManualClose
          ? {
              manuallyClosedAt: nowIso,
              manuallyClosedBy: callerUid,
              manuallyClosedByName: actorName,
              manuallyClosedByRole: callerRole,
              closureReason: "manual",
            }
          : isManualReopen
            ? {
                manuallyReopenedAt: nowIso,
                manuallyReopenedBy: callerUid,
                manuallyReopenedByName: actorName,
                manuallyReopenedByRole: callerRole,
                closureReason: null,
              }
            : {
                manuallyOpenedAt: nowIso,
                manuallyOpenedBy: callerUid,
                manuallyOpenedByName: actorName,
                manuallyOpenedByRole: callerRole,
                closureReason: null,
              }),
      };
      let wroteAtLeastOne = false;
      for (const dbInstance of getAllClientDatabases()) {
        const [jdiOk, schOk] = await Promise.all([
          updateDoc(doc(dbInstance, "jdiExams", exam.id), updatePayload)
            .then(() => true)
            .catch(() => false),
          updateDoc(doc(dbInstance, "schoolExams", exam.id), updatePayload)
            .then(() => true)
            .catch(() => false),
        ]);
        if (jdiOk || schOk) wroteAtLeastOne = true;
        await Promise.all([
          addDoc(collection(dbInstance, "jdiExams", exam.id, "events"), {
            type: isManualClose
              ? "exam_manually_closed"
              : isManualReopen
                ? "exam_manually_reopened"
                : "exam_manually_opened",
            actionType,
            examId: exam.id,
            examTitle: exam.title || "Assessment",
            status: nextStatus,
            newStatus: nextStatus,
            previousStatus: prevStatus,
            actorUid: callerUid,
            actorName,
            actorRole: callerRole,
            allowInProgressFinish: !isManualClose,
            timestamp: nowIso,
            createdAt: serverTimestamp(),
          }).catch(() => undefined),
          addDoc(collection(dbInstance, "academicAuditLogs"), {
            action: isManualClose
              ? "ASSESSMENT_MANUALLY_CLOSED"
              : isManualReopen
                ? "ASSESSMENT_MANUALLY_REOPENED"
                : "ASSESSMENT_MANUALLY_ACTIVATED",
            actionType,
            examId: exam.id,
            examTitle: exam.title || "Assessment",
            previousStatus: prevStatus,
            newStatus: nextStatus,
            actorUid: callerUid,
            actorName,
            actorRole: callerRole,
            schoolId: exam.schoolId || null,
            schoolName: exam.schoolName || null,
            timestamp: nowIso,
            createdAt: serverTimestamp(),
          }).catch(() => undefined),
        ]);
      }
      if (!wroteAtLeastOne) {
        const msg =
          "Could not save the assessment status change. Please verify your connection and permissions.";
        setMessage(msg);
        throw new Error(msg);
      }
    }

    const updatedExamPatch: Partial<Exam> = {
      status: nextStatus,
      allowInProgressFinish: !isManualClose,
      ...(isManualClose
        ? { manuallyClosedAt: nowIso }
        : isManualReopen
          ? { manuallyReopenedAt: nowIso }
          : { manuallyOpenedAt: nowIso }),
    };

    setExams((prev) =>
      prev.map((item) => (item.id === exam.id ? { ...item, ...updatedExamPatch } : item))
    );
    setArchivedDetailExam((prev) =>
      prev && prev.id === exam.id ? { ...prev, ...updatedExamPatch } : prev
    );

    if (isManualClose) {
      setMessage(
        `"${exam.title}" is now closed. Learners can no longer start or submit responses while it remains closed.`
      );
    } else if (isManualReopen) {
      setMessage(
        `"${exam.title}" has been reopened by ${actorName} and is now active for eligible learners.`
      );
    } else {
      setMessage(`"${exam.title}" is now active and available to eligible learners.`);
    }
  };

  const buildExamContextMenuItems = (ex: Exam): RowActionItem[] => {
    const canonicalStatus = resolveCanonicalExamStatus(ex);
    const isClosedState = canonicalStatus === "completed";
    const isActiveState = canonicalStatus === "active";
    const isScheduledState = canonicalStatus === "scheduled";
    const canManage = canManageExamForCaller(ex);

    const statusItems: RowActionItem[] = [];
    if (canManage) {
      if (isActiveState) {
        statusItems.push({
          id: "close-assessment",
          label: "Close Assessment",
          icon: <Lock size={14} />,
          onClick: () =>
            setPendingStatusAction({ exam: ex, nextStatus: "completed", mode: "close" }),
          dividerBefore: true,
        });
      } else if (isClosedState) {
        statusItems.push({
          id: "reopen-assessment",
          label: "Reopen Assessment",
          icon: <RotateCcw size={14} />,
          onClick: () =>
            setPendingStatusAction({ exam: ex, nextStatus: "active", mode: "reopen" }),
          dividerBefore: true,
        });
      } else if (isScheduledState) {
        statusItems.push({
          id: "activate-assessment",
          label: "Activate Assessment",
          icon: <Play size={14} />,
          onClick: () =>
            setPendingStatusAction({ exam: ex, nextStatus: "active", mode: "open" }),
          dividerBefore: true,
        });
      }
    }

    return [
      {
        id: "view-records",
        label: "View Participation Records",
        icon: <Eye size={14} />,
        onClick: () => setArchivedDetailExam(ex),
      },
      {
        id: "filter-submissions",
        label: "Filter Submissions by Assessment",
        icon: <Search size={14} />,
        onClick: () => setSelected(ex.id),
      },
      {
        id: "copy-passcode",
        label: "Copy Access Code",
        icon: <KeyRound size={14} />,
        onClick: () => copyPasscode(ex.id, ex.passcode),
        hidden: !ex.passcode,
      },
      ...statusItems,
    ];
  };

  // Close compact actions dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Copy arbitrary link helper
  const handleCopySubmittedLink = (key: string, url: string) => {
    if (!url) return;
    navigator.clipboard.writeText(url);
    setCopiedUrlKey(key);
    setTimeout(() => setCopiedUrlKey(null), 2000);
  };

  // 1. Resolve User Scope, Authorised Partner Schools & Genuine Private Students
  useEffect(() => {
    let isMounted = true;
    const resolveScope = async () => {
      try {
        const effectiveAuth = getEffectiveAuth();
        const currentUser = auth.currentUser;
        const effectiveUid = String(effectiveAuth.effectiveUid || currentUser?.uid || "").trim();
        const cachedSchId =
          effectiveAuth.effectiveSchoolId ||
          sessionStorage.getItem("schoolId") ||
          sessionStorage.getItem("schoolDocId") ||
          "";
        const cachedSchName = sessionStorage.getItem("schoolName") || "";

        if (!currentUser && !effectiveAuth.isMasquerading) {
          if (isMounted) setScopeReady(true);
          return;
        }

        const userSnap = effectiveUid
          ? await getDoc(doc(db, "users", effectiveUid)).catch(() => null)
          : null;
        const userData = userSnap?.exists() ? userSnap.data() : {};
        const detectedRole = String(
          effectiveAuth.effectiveRole ||
            userData.role ||
            sessionStorage.getItem("userRole") ||
            (isSchoolPortal ? "SCHOOL" : isAdminWorkspace ? "ADMIN" : "TUTOR")
        ).toUpperCase();

        if (isMounted) setUserRole(detectedRole);

        // CASE A: School Administrator — strictly locked to their own school ONLY
        if (isSchoolPortal || ["SCHOOL", "SCHOOL_ADMIN"].includes(detectedRole)) {
          const aliases = new Set<string>();
          const addAlias = (v: any) => {
            if (typeof v === "string" && v.trim()) aliases.add(v.trim());
          };
          addAlias(cachedSchId);
          addAlias(sessionStorage.getItem("schoolDocId"));
          addAlias(userData.schoolId);
          addAlias(userData.schoolCode);

          let canonicalId = cachedSchId || String(userData.schoolId || "").trim();
          let resolvedName = resolvePartnerSchoolName(cachedSchName, userData.schoolName);

          if (canonicalId) {
            const directSchSnap = await getDoc(doc(db, "schools", canonicalId)).catch(() => null);
            if (directSchSnap?.exists()) {
              const s = directSchSnap.data();
              canonicalId = directSchSnap.id;
              addAlias(directSchSnap.id);
              addAlias(s.schoolId);
              addAlias(s.code);
              addAlias(s.schoolCode);
              resolvedName = resolvePartnerSchoolName(s.name, s.schoolName, resolvedName);
            }
          }

          if ((!resolvedName || aliases.size === 0) && effectiveUid) {
            const byAdminSnap = await getDocs(
              query(collection(db, "schools"), where("adminUid", "==", effectiveUid))
            ).catch(() => ({ docs: [] } as any));
            byAdminSnap.docs?.forEach((d: any) => {
              const s = d.data();
              if (!canonicalId) canonicalId = d.id;
              addAlias(d.id);
              addAlias(s.schoolId);
              addAlias(s.code);
              addAlias(s.schoolCode);
              resolvedName = resolvePartnerSchoolName(s.name, s.schoolName, resolvedName);
            });
          }

          const finalName = resolvedName || "Assigned Partner School";
          if (resolvedName) addAlias(resolvedName);
          const aliasList = Array.from(aliases);
          if (isMounted) {
            setSchoolAliases(aliasList);
            setSchoolId(canonicalId || aliasList[0] || "");
            setRecipientCategory("partner_schools");
            const singleSchoolList = canonicalId
              ? [{ id: canonicalId, name: finalName }]
              : [];
            setAvailableSchools(singleSchoolList);
            const nameMap: Record<string, string> = {};
            aliasList.forEach((a) => {
              nameMap[a] = finalName;
              nameMap[a.toLowerCase()] = finalName;
            });
            setSchoolNameMap(nameMap);
            setScopeReady(true);
          }
          return;
        }

        // CASE B: Tutor or Platform Admin
        const tutorCtx = await resolveTutorAssignedContext();
        const isAdmin =
          !effectiveAuth.isMasquerading &&
          (isAdminWorkspace || ["ADMIN", "SUPER_ADMIN", "SUPERADMIN"].includes(detectedRole));

        const aliasSet = new Set<string>(Array.from(tutorCtx.aliasTutorIds));
        if (effectiveUid) aliasSet.add(effectiveUid);
        if (isMounted) {
          setTutorAliasIds(Array.from(aliasSet));
        }

        const authorizedSchoolIdSet = new Set<string>(
          Array.from(tutorCtx.assignedSchoolIds).map((id) => String(id || "").trim()).filter(Boolean)
        );
        tutorCtx.assignedSchools.forEach((sch) => {
          if (sch.id) authorizedSchoolIdSet.add(sch.id);
          if (sch.code) authorizedSchoolIdSet.add(sch.code);
        });

        const schoolDocMap = new Map<string, any>();
        for (const dbInstance of getAllClientDatabases()) {
          const snap = await cachedRead("exam_history_schools_v1", 5 * 60 * 1000, () =>
            getDocs(query(collection(dbInstance, "schools"), limit(200)))
          ).catch(() => ({ docs: [] } as any));
          snap.docs?.forEach((d: any) => {
            if (!schoolDocMap.has(d.id)) {
              schoolDocMap.set(d.id, d.data());
            }
          });
        }

        const list: { id: string; name: string; code?: string }[] = [];
        const nameMap: Record<string, string> = {};
        const assignedSchoolKeySet = new Set<string>();

        schoolDocMap.forEach((s: any, sId: string) => {
          const sCode = String(s.schoolId || s.code || s.schoolCode || "").trim();
          const sName =
            resolvePartnerSchoolName(s.name, s.schoolName) || `Partner School (${sId})`;
          nameMap[sId] = sName;
          nameMap[sId.toLowerCase()] = sName;
          if (sCode) {
            nameMap[sCode] = sName;
            nameMap[sCode.toLowerCase()] = sName;
          }

          if (
            isAdmin ||
            authorizedSchoolIdSet.has(sId) ||
            (sCode && authorizedSchoolIdSet.has(sCode)) ||
            isTutorAssignedToSchoolData(s, aliasSet, tutorCtx.email)
          ) {
            list.push({ id: sId, name: sName, code: sCode });
            assignedSchoolKeySet.add(sId);
            if (sCode) assignedSchoolKeySet.add(sCode);
          }
        });

        // Ensure any school resolved by tutorCtx is included even if only present in primary db
        tutorCtx.assignedSchools.forEach((sch) => {
          if (sch.id && !list.some((item) => item.id === sch.id)) {
            list.push({ id: sch.id, name: sch.name, code: sch.code });
            assignedSchoolKeySet.add(sch.id);
            if (sch.code) assignedSchoolKeySet.add(sch.code);
          }
        });

        list.sort((a, b) => a.name.localeCompare(b.name));

        // Load genuine Private Students (parent-enrolled & individual) and Partner School Students strictly within scope
        const privateMap = new Map<string, PrivateLearnerRecord>();
        const schoolStdMap = new Map<string, SchoolLearnerRecord>();

        try {
          const fallbackStudents = await fetchAcademicStudentsFallback({
            scope: isAdmin ? "all" : "tutor",
          });
          fallbackStudents.forEach((st) => {
            if (st.isPrivate) {
              privateMap.set(st.id, {
                id: st.id,
                uid: st.firebaseUid || undefined,
                name: st.fullName || "Private Student",
                className: normalizeClassName(st.class || "") || st.class || "Private",
                subType: st.privateSubType === "parent" ? "parent" : "individual",
              });
            } else if (!st.isPrivate && st.schoolId) {
              if (!isAdmin && !assignedSchoolKeySet.has(String(st.schoolId).trim())) {
                return;
              }
              schoolStdMap.set(st.id, {
                id: st.id,
                uid: st.firebaseUid || undefined,
                name: st.fullName || "School Student",
                schoolId: st.schoolId,
                schoolName: nameMap[st.schoolId] || st.schoolName || "Partner School",
                className: normalizeClassName(st.class || "") || st.class || "General",
              });
            }
          });
        } catch {
          // ignore fallback error
        }

        if (isMounted) {
          setSchoolNameMap(nameMap);
          setAvailableSchools(list);
          setPrivateLearners(
            Array.from(privateMap.values()).sort((a, b) => a.name.localeCompare(b.name))
          );
          setSchoolLearners(
            Array.from(schoolStdMap.values()).sort((a, b) => a.name.localeCompare(b.name))
          );
          if (schoolId && !list.some((item) => item.id === schoolId)) {
            setSchoolId("");
          }
          setScopeReady(true);
        }
      } catch (e) {
        console.warn("Could not resolve school scope:", e);
        if (isMounted) setScopeReady(true);
      }
    };

    void resolveScope();
    return () => {
      isMounted = false;
    };
  }, [isSchoolPortal, isAdminWorkspace]);

  const privateLearnerById = useMemo(() => {
    const map = new Map<string, PrivateLearnerRecord>();
    privateLearners.forEach((p) => {
      map.set(p.id, p);
      if (p.uid) map.set(p.uid, p);
    });
    return map;
  }, [privateLearners]);

  const isPrivateAttemptOrExam = (record: {
    schoolId?: string;
    schoolName?: string;
    studentId?: string;
    studentUid?: string;
    recipientMode?: string;
  }): boolean => {
    const sId = String(record.schoolId || "").trim().toLowerCase();
    const sName = String(record.schoolName || "").trim().toLowerCase();
    if (record.recipientMode === "PRIVATE_LEARNERS") return true;
    if (sId === "private" || sId === "private_parent" || sId === "private_individual") return true;
    if (sName.includes("private")) return true;
    if (record.studentId && privateLearnerById.has(record.studentId)) return true;
    if (record.studentUid && privateLearnerById.has(record.studentUid)) return true;
    if (!sId && record.studentId && !schoolLearners.some((s) => s.id === record.studentId)) {
      return true;
    }
    return false;
  };

  const resolveSchoolLabel = (
    id?: string,
    fallbackName?: string,
    studentId?: string,
    studentUid?: string
  ) => {
    const priv =
      (studentId && privateLearnerById.get(studentId)) ||
      (studentUid && privateLearnerById.get(studentUid));
    if (priv) {
      return priv.subType === "parent"
        ? "Private Learner (Parent-Enrolled)"
        : "Private Learner (Individual)";
    }
    const key = String(id || "").trim();
    if (
      key.toLowerCase() === "private" ||
      String(fallbackName || "").toLowerCase().includes("private")
    ) {
      return "Private Mentorship";
    }
    const mapped = key ? schoolNameMap[key] || schoolNameMap[key.toLowerCase()] : "";
    return resolvePartnerSchoolName(
      mapped,
      fallbackName,
      key ? "Assigned Partner School" : "Private Mentorship"
    );
  };

  // 2. Load Examinations & Attempts within Authorised Scope (Auto-Expiring Overdue Attempts)
  const load = async () => {
    if (!scopeReady) return;
    setLoading(true);
    setMessage("");
    try {
      const serverExams: Exam[] = [];
      const serverAttempts: Attempt[] = [];

      // 1. Try server function (skipped automatically if server Admin SDK reported fallback/503)
      if (!serverManagementUnavailableRef.current) {
        try {
          if (auth.currentUser) {
            const token = await auth.currentUser.getIdToken();
            const url =
              "/.netlify/functions/jdi-exam-management?schoolId=" +
              encodeURIComponent(schoolId || "");
            const r = await fetch(url, { headers: { Authorization: "Bearer " + token, ...getDatabaseHeaders() } });
            const d = await r.json().catch(() => ({}));
            if (r.status === 503 || d?.fallback) {
              serverManagementUnavailableRef.current = true;
            } else if (r.ok && Array.isArray(d.exams)) {
              serverExams.push(...d.exams);
              if (Array.isArray(d.attempts)) serverAttempts.push(...d.attempts);
            }
          }
        } catch (err) {
          console.warn("Server exam history notice, merging with Firestore:", err);
        }
      }

      // 2. Direct Firestore merge across all client databases
      const effectiveAuth = getEffectiveAuth();
      const currentUid = String(effectiveAuth.effectiveUid || auth.currentUser?.uid || "").trim();
      const callerTutorIdSet = new Set<string>([currentUid, ...tutorAliasIds].filter(Boolean));
      const compactSchoolKey = (v: any) =>
        String(v || "")
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");

      const allowedSchoolKeys = new Set<string>();
      const allowedSchoolCompactKeys = new Set<string>();
      const addAllowedSchoolKey = (val: any) => {
        const clean = String(val || "").trim().toLowerCase();
        if (!clean || clean === "private" || clean === "all") return;
        allowedSchoolKeys.add(clean);
        const comp = compactSchoolKey(clean);
        if (comp) allowedSchoolCompactKeys.add(comp);
      };

      if (isSchoolUser) {
        schoolAliases.forEach(addAllowedSchoolKey);
        if (schoolId) {
          addAllowedSchoolKey(schoolId);
          if (schoolNameMap[schoolId]) addAllowedSchoolKey(schoolNameMap[schoolId]);
        }
      } else if (schoolId) {
        addAllowedSchoolKey(schoolId);
        if (schoolNameMap[schoolId]) addAllowedSchoolKey(schoolNameMap[schoolId]);
        const foundSch = availableSchools.find((s) => s.id === schoolId);
        if (foundSch) {
          addAllowedSchoolKey(foundSch.name);
          addAllowedSchoolKey((foundSch as any).code);
        }
      } else {
        availableSchools.forEach((s) => {
          addAllowedSchoolKey(s.id);
          addAllowedSchoolKey(s.name);
          addAllowedSchoolKey((s as any).code);
          if (schoolNameMap[s.id]) addAllowedSchoolKey(schoolNameMap[s.id]);
        });
      }

      const isRecordOwnedByTutor = (record?: any): boolean => {
        if (!record) return false;
        const ownerCandidates = [
          record.tutorId,
          record.createdBy,
          record.authorUid,
          record.assignedTutorId,
          ...(Array.isArray(record.authorizedTutorIds) ? record.authorizedTutorIds : []),
          ...(Array.isArray(record.permittedTutorIds) ? record.permittedTutorIds : []),
          ...(Array.isArray(record.collaboratorUids) ? record.collaboratorUids : []),
          ...(Array.isArray(record.assignedTutorIds) ? record.assignedTutorIds : []),
        ]
          .map((x) => String(x || "").trim())
          .filter(Boolean);
        return ownerCandidates.some((id) => callerTutorIdSet.has(id));
      };

      const isRecordForAssignedPrivateLearner = (record?: any): boolean => {
        if (!record) return false;
        if (record.studentId && privateLearnerById.has(String(record.studentId).trim())) return true;
        if (record.studentUid && privateLearnerById.has(String(record.studentUid).trim())) return true;
        if (
          Array.isArray(record.targetStudentIds) &&
          record.targetStudentIds.some((sid: any) => privateLearnerById.has(String(sid || "").trim()))
        ) {
          return true;
        }
        return false;
      };

      const matchesScope = (recordSchoolId: any, record?: any): boolean => {
        if (isPlatformAdmin && !schoolId) return true;

        const sKey = String(recordSchoolId || record?.schoolId || "").trim().toLowerCase();
        const isPrivateRecord =
          sKey === "private" ||
          sKey === "private_parent" ||
          sKey === "private_individual" ||
          String(record?.recipientMode || "").trim().toUpperCase() === "PRIVATE_LEARNERS";

        if (isPrivateRecord) {
          if (isSchoolUser || schoolId) return false;
          return isRecordOwnedByTutor(record) || isRecordForAssignedPrivateLearner(record);
        }

        const candidateSchoolKeys = [
          recordSchoolId,
          record?.schoolId,
          ...(Array.isArray(record?.targetSchoolIds) ? record.targetSchoolIds : []),
          ...(Array.isArray(record?.schoolIds) ? record.schoolIds : []),
          resolvePartnerSchoolName(record?.schoolName),
        ]
          .map((x) => String(x || "").trim().toLowerCase())
          .filter((x) => Boolean(x) && x !== "private" && x !== "all" && x !== "*");

        if (candidateSchoolKeys.length === 0) {
          if (isSchoolUser || schoolId) return false;
          // Legacy record with no school key: only visible to tutor if they created it or it belongs to their private learner
          return isRecordOwnedByTutor(record) || isRecordForAssignedPrivateLearner(record);
        }

        return candidateSchoolKeys.some((k) => {
          if (allowedSchoolKeys.has(k)) return true;
          const comp = compactSchoolKey(k);
          return Boolean(comp && allowedSchoolCompactKeys.has(comp));
        });
      };

      const nowForExams = Date.now();
      const examMap = new Map<string, Exam>();
      serverExams.forEach((ex) => {
        const canonicalStatus = resolveCanonicalExamStatus(ex, nowForExams);
        if (isSchoolUser && (canonicalStatus === "draft" || canonicalStatus === "archived")) return;
        if (!matchesScope(ex.schoolId, ex)) return;
        const sLabel = resolveSchoolLabel(ex.schoolId, ex.schoolName);
        const maxScore = computeExamMaxScore(ex);
        examMap.set(ex.id, {
          ...ex,
          status: canonicalStatus,
          deliveryMode: normalizeDeliveryMode(ex),
          schoolName: sLabel,
          maxScore,
        });
      });

      const dbInstances = getAllClientDatabases();
      const [schoolExamSnaps, jdiExamSnaps] = await Promise.all([
        Promise.all(
          dbInstances.map((dbInst) =>
            getDocs(query(collection(dbInst, "schoolExams"), limit(250))).catch(() => ({ docs: [] } as any))
          )
        ),
        Promise.all(
          dbInstances.map((dbInst) =>
            getDocs(query(collection(dbInst, "jdiExams"), limit(250))).catch(() => ({ docs: [] } as any))
          )
        ),
      ]);

      const rawMergedExamMap = new Map<string, Record<string, any>>();
      schoolExamSnaps.flatMap((s) => s.docs || []).forEach((d: any) => {
        rawMergedExamMap.set(
          d.id,
          mergeExamRecordByPrecedence(
            rawMergedExamMap.get(d.id),
            { id: d.id, ...(d.data() || {}) },
            "schoolExams",
            nowForExams
          )
        );
      });
      jdiExamSnaps.flatMap((s) => s.docs || []).forEach((d: any) => {
        rawMergedExamMap.set(
          d.id,
          mergeExamRecordByPrecedence(
            rawMergedExamMap.get(d.id),
            { id: d.id, ...(d.data() || {}) },
            "jdiExams",
            nowForExams
          )
        );
      });

      rawMergedExamMap.forEach((data: any, docId: string) => {
        const canonicalStatus = resolveCanonicalExamStatus(data, nowForExams);
        if (canonicalStatus === "archived" && isSchoolUser) {
          examMap.delete(docId);
          return;
        }
        if (isSchoolUser && canonicalStatus === "draft") {
          examMap.delete(docId);
          return;
        }
        if (!matchesScope(data.schoolId, data)) {
          examMap.delete(docId);
          return;
        }

        const sLabel = resolveSchoolLabel(data.schoolId, data.schoolName);
        const maxScore = computeExamMaxScore(data);
        const existing = examMap.get(docId);
        examMap.set(docId, {
          ...(existing || {}),
          id: docId,
          ...data,
          status: canonicalStatus,
          deliveryMode: normalizeDeliveryMode(data),
          schoolName: sLabel,
          maxScore,
          questionCount: Array.isArray(data.questions)
            ? data.questions.length
            : existing?.questionCount || 0,
        });
      });

      const loadedExams = Array.from(examMap.values());

      // Merge attempts from server + all client databases
      const rawAttemptMap = new Map<string, any>();
      serverAttempts.forEach((att) => {
        if (att && att.id) rawAttemptMap.set(att.id, att);
      });

      const attemptSnaps = await Promise.all(
        dbInstances.map((dbInst) =>
          getDocs(query(collection(dbInst, "jdiExamAttempts"), limit(300))).catch(() => ({ docs: [] } as any))
        )
      );

      attemptSnaps.flatMap((s) => s.docs || []).forEach((d: any) => {
        const incoming = { id: d.id, ...d.data() };
        const existing = rawAttemptMap.get(d.id);
        if (!existing) {
          rawAttemptMap.set(d.id, incoming);
          return;
        }
        const exRel = isAttemptResultReleased(existing);
        const inRel = isAttemptResultReleased(incoming);
        const exUpdatedMs = Math.max(
          toTimestampMs(existing.updatedAt),
          toTimestampMs(existing.gradedAt),
          toTimestampMs(existing.releasedAt),
          toTimestampMs(existing.submittedAt)
        );
        const inUpdatedMs = Math.max(
          toTimestampMs(incoming.updatedAt),
          toTimestampMs(incoming.gradedAt),
          toTimestampMs(incoming.releasedAt),
          toTimestampMs(incoming.submittedAt)
        );
        if (inRel && !exRel) {
          rawAttemptMap.set(d.id, { ...existing, ...incoming });
        } else if (exRel && !inRel) {
          rawAttemptMap.set(d.id, { ...incoming, ...existing });
        } else if (inUpdatedMs > exUpdatedMs && exUpdatedMs > 0) {
          rawAttemptMap.set(d.id, { ...existing, ...incoming });
        } else if (exUpdatedMs > inUpdatedMs && inUpdatedMs > 0) {
          rawAttemptMap.set(d.id, { ...incoming, ...existing });
        } else if (attemptStatusRank(incoming.status) >= attemptStatusRank(existing.status)) {
          rawAttemptMap.set(d.id, { ...existing, ...incoming });
        }
      });

      const nowMs = Date.now();
      const attList: Attempt[] = [];
      rawAttemptMap.forEach((data: any) => {
        const parentExam = examMap.get(data.examId);
        const attemptHasOwnSchool = Boolean(
          String(data.schoolId || "").trim() || resolvePartnerSchoolName(data.schoolName)
        );
        const attemptMatches = attemptHasOwnSchool
          ? matchesScope(data.schoolId, data)
          : Boolean(parentExam && matchesScope(parentExam.schoolId, parentExam));
        if (!attemptMatches) {
          return;
        }

        // Auto-expire overdue in_progress attempts (timer elapsed or dueDate/availableUntil passed on a previous date)
        if (
          data.status === "in_progress" &&
          isAttemptOverdueForExpiry(data, parentExam, nowMs)
        ) {
          const attemptQuestions = resolveAttemptQuestions(parentExam || {}, data);
          const grading = gradeAnswers(
            { ...(parentExam || {}), questions: attemptQuestions },
            data.answers || {}
          );
          data.status = "expired";
          data.score = grading.score;
          data.maxScore = grading.maxScore;
          data.percentage = grading.percentage;
          data.autoGraded = grading.autoGraded;
          data.questionResults = grading.questionResults;

          dbInstances.forEach((dbInst) => {
            setDoc(
              doc(dbInst, "jdiExamAttempts", data.id),
              {
                status: "expired",
                score: grading.score,
                maxScore: grading.maxScore,
                percentage: grading.percentage,
                autoGraded: grading.autoGraded,
                questionResults: grading.questionResults,
                isOnline: false,
                submittedAt: data.submittedAt || serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => undefined);
          });
        }

        const isReleased = isAttemptResultReleased(data);
        const canSeeScore = isReleased || !isSchoolUser;
        const maxScore = computeExamMaxScore(parentExam, data);
        const score = canSeeScore && typeof data.score === "number" ? data.score : undefined;
        const percentage =
          score !== undefined ? calculateScorePercentage(score, maxScore) : undefined;
        const sLabel = resolveSchoolLabel(
          data.schoolId || parentExam?.schoolId,
          data.schoolName || parentExam?.schoolName,
          data.studentId,
          data.studentUid
        );

        attList.push({
          ...data,
          id: data.id,
          score,
          percentage,
          resultReleased: isReleased,
          releasedAt: isReleased
            ? data.releasedAt || data.updatedAt || data.submittedAt || new Date().toISOString()
            : undefined,
          feedback: canSeeScore ? data.feedback || data.tutorFeedback : undefined,
          tutorFeedback: canSeeScore ? data.tutorFeedback || data.feedback : undefined,
          questionResults: canSeeScore ? data.questionResults : undefined,
          manualMarks: canSeeScore ? data.manualMarks : undefined,
          answers: canSeeScore ? data.answers : undefined,
          className: normalizeClassName(data.className || "") || data.className || "—",
          schoolName: sLabel,
          maxScore,
        });
      });

      setExams(loadedExams);
      setAttempts(attList);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to load assessment records.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (scopeReady) {
      void load();
    }
  }, [scopeReady, schoolId]);

  // Open Detailed Submission Review & Marking Modal
  const openReviewSubmissionModal = (attempt: Attempt) => {
    const exam = exams.find((e) => e.id === attempt.examId);
    const questions = resolveReviewQuestionsForAttempt(exam, attempt);
    const initialMarks: Record<string, number> = {};
    const initialInputs: Record<string, string> = {};

    const resultsList = Array.isArray(attempt.questionResults) ? attempt.questionResults : [];
    const manualList = Array.isArray(attempt.manualMarks) ? attempt.manualMarks : [];
    const resultsMap = new Map<string, any>();
    const manualMarkKeys = new Set<string>();

    resultsList.forEach((r, idx) => {
      const key = String(r?.questionId ?? (r as any)?.criterionId ?? `q${idx + 1}`);
      resultsMap.set(key, r);
    });
    manualList.forEach((m, idx) => {
      const key = String(m?.questionId ?? `q${idx + 1}`);
      manualMarkKeys.add(key);
      resultsMap.set(key, {
        ...(resultsMap.get(key) || {}),
        pointsAwarded: m.pointsAwarded,
        maxPoints: m.maxPoints,
      });
    });

    // Compute auto-scores for any question that has answer keys (covers both fresh & legacy manual-mode submissions)
    const autoPreview =
      questions.length > 0
        ? gradeAnswers(
            { ...(exam || {}), gradingMode: exam?.gradingMode || "manual", questions },
            attempt.answers || {}
          )
        : null;
    const autoResMap = new Map<string, any>();
    (autoPreview?.questionResults || []).forEach((ar: any, idx: number) => {
      autoResMap.set(String(ar?.questionId ?? `q${idx + 1}`), ar);
    });

    let sumMarks = 0;
    let appliedLegacyAutoFill = false;
    questions.forEach((q, idx) => {
      const qId = String(q.id || `q${idx + 1}`);
      const r = resultsMap.get(qId) || resultsList[idx] || manualList[idx];
      const autoRes = autoResMap.get(qId);
      const alreadyTutorGraded =
        Boolean(r?.gradedByTutor) || manualMarkKeys.has(qId) || attempt.status === "graded";
      const shouldUseAutoScore =
        !alreadyTutorGraded &&
        Boolean(autoRes?.autoScored) &&
        (!r || r.manualReview !== false || r.pointsAwarded === undefined);

      let numVal = 0;
      if (shouldUseAutoScore) {
        numVal = Math.max(0, Number(autoRes.pointsAwarded ?? 0) || 0);
        if (numVal > 0 && Number(r?.pointsAwarded ?? 0) !== numVal) {
          appliedLegacyAutoFill = true;
        }
      } else if (r && Number.isFinite(Number(r.pointsAwarded))) {
        numVal = Math.max(0, Number(r.pointsAwarded));
      }
      initialMarks[qId] = numVal;
      initialInputs[qId] = String(numVal);
      sumMarks += numVal;
    });

    const existingTotal =
      appliedLegacyAutoFill
        ? Number(sumMarks.toFixed(2))
        : typeof attempt.score === "number" && Number.isFinite(attempt.score)
        ? Number(attempt.score.toFixed(2))
        : questions.length > 0
        ? Number(sumMarks.toFixed(2))
        : 0;
    const hasCustomTotal =
      !appliedLegacyAutoFill &&
      questions.length > 0 &&
      typeof attempt.score === "number" &&
      Math.abs(attempt.score - sumMarks) > 0.01 &&
      resultsList.length === 0 &&
      manualList.length === 0;

    setReviewMarksMap(initialMarks);
    setReviewMarksInputMap(initialInputs);
    setReviewTotalOverride(String(existingTotal));
    setReviewHasCustomTotalOverride(hasCustomTotal);
    const existingRemark = String(attempt.feedback || attempt.tutorFeedback || "").trim();
    if (existingRemark) {
      setReviewRemarkInput(existingRemark);
    } else {
      const rawMax = computeExamMaxScore(exam, attempt);
      const max = rawMax > 0 ? rawMax : 100;
      const pct = calculateScorePercentage(existingTotal, max);
      setReviewRemarkInput(getSuggestedTutorRemark(pct));
    }
    setReviewModalAttempt(attempt);
  };

  // Auto-select & auto-open specific student assessment attempt when navigated via URL query params (?examId=...&attemptId=...&studentId=...&studentName=...)
  useEffect(() => {
    if (loading || !scopeReady || (exams.length === 0 && attempts.length === 0)) return;
    const params = new URLSearchParams(location.search);
    const qExamId = (params.get("examId") || "").trim();
    const qAttemptId = (params.get("attemptId") || "").trim();
    const qStudentId = (params.get("studentId") || "").trim();
    const qStudentName = (params.get("studentName") || "").trim().toLowerCase();

    if (!qExamId && !qAttemptId && !qStudentId) return;
    const querySignature = `${qExamId}|${qAttemptId}|${qStudentId}|${qStudentName}|${attempts.length}|${exams.length}`;
    if (deepLinkHandledRef.current === querySignature) return;
    deepLinkHandledRef.current = querySignature;

    setWorkTypeTab("ALL");
    setRecipientCategory("all");
    setAttemptStateFilter("all");
    setSelectedClass("");

    if (qExamId) {
      setSelected(qExamId);
    }

    // Find the exact matching attempt for this student and assessment
    const matchedAttempt =
      (qAttemptId ? attempts.find((a) => a.id === qAttemptId) : undefined) ||
      attempts.find((a) => {
        if (qExamId && a.examId !== qExamId) return false;
        if (qStudentId && (a.studentId === qStudentId || a.studentUid === qStudentId)) {
          return true;
        }
        if (qStudentName && String(a.studentName || "").trim().toLowerCase() === qStudentName) {
          return true;
        }
        return false;
      });

    if (matchedAttempt) {
      setSelected(matchedAttempt.examId);
      if (qStudentId) {
        setSelectedStudentId(matchedAttempt.studentId || qStudentId);
      }
      if (!isSchoolUser) {
        openReviewSubmissionModal(matchedAttempt);
      }
    } else if (qExamId) {
      const matchedExam = exams.find((e) => e.id === qExamId);
      if (matchedExam) {
        setArchivedDetailExam(matchedExam);
      }
    }
  }, [loading, scopeReady, exams, attempts, location.search, isSchoolUser]);

  // Save Marks & Feedback from Review Modal (with or without releasing result)
  const handleSaveReviewAndMarks = async (releaseNow: boolean) => {
    if (!reviewModalAttempt || isSchoolUser || reviewSaving) return;
    setReviewSaving(true);
    setMessage("");
    try {
      const exam = exams.find((e) => e.id === reviewModalAttempt.examId);
      const questions = resolveReviewQuestionsForAttempt(exam, reviewModalAttempt);
      const existingResults = Array.isArray(reviewModalAttempt.questionResults)
        ? reviewModalAttempt.questionResults
        : [];

      let computedSum = 0;
      let computedQuestionsMax = 0;
      const manualMarksList: { questionId: string; pointsAwarded: number; maxPoints: number }[] = [];
      const updatedQuestionResults = questions.map((q, idx) => {
        const qId = String(q.id || `q${idx + 1}`);
        const prevRes =
          existingResults.find((r: any) => String(r?.questionId ?? "") === qId) ||
          existingResults[idx] ||
          {};
        const maxPts = resolveQuestionMaxPoints(q, prevRes);
        const rawInputVal = reviewMarksInputMap[qId];
        const parsedInput =
          rawInputVal !== undefined && rawInputVal.trim() !== ""
            ? Number(rawInputVal)
            : Number(reviewMarksMap[qId] ?? 0);
        const safeNum = Number.isFinite(parsedInput) ? parsedInput : 0;
        const awarded = Number(Math.max(0, Math.min(maxPts, safeNum)).toFixed(2));
        computedSum += awarded;
        computedQuestionsMax += maxPts;

        manualMarksList.push({
          questionId: qId,
          pointsAwarded: awarded,
          maxPoints: maxPts,
        });

        const rawAnswer =
          reviewModalAttempt.answers?.[qId] !== undefined
            ? reviewModalAttempt.answers[qId]
            : reviewModalAttempt.answers?.[String(idx + 1)] !== undefined
            ? reviewModalAttempt.answers[String(idx + 1)]
            : prevRes?.answer;

        return stripUndefinedDeep({
          ...prevRes,
          questionId: qId,
          ...(rawAnswer !== undefined ? { answer: rawAnswer } : {}),
          correct: maxPts > 0 ? awarded >= maxPts : true,
          manualReview: false,
          gradedByTutor: true,
          pointsAwarded: awarded,
          maxPoints: maxPts,
        });
      });

      const baseMaxScore = computeExamMaxScore(exam, reviewModalAttempt);
      const maxScore = Number(
        (
          computedQuestionsMax > 0
            ? computedQuestionsMax
            : baseMaxScore > 0
            ? baseMaxScore
            : Number(reviewModalAttempt.maxScore || exam?.maxScore || 100) || 100
        ).toFixed(2)
      );

      const hasOverrideScore =
        (questions.length === 0 || reviewHasCustomTotalOverride) &&
        reviewTotalOverride.trim() !== "" &&
        Number.isFinite(Number(reviewTotalOverride));

      const finalScore = Number(
        (hasOverrideScore
          ? Math.max(0, Math.min(maxScore, Number(reviewTotalOverride)))
          : questions.length > 0
          ? computedSum
          : typeof reviewModalAttempt.score === "number"
          ? reviewModalAttempt.score
          : 0
        ).toFixed(2)
      );

      const finalPercentage = calculateScorePercentage(finalScore, maxScore);
      const trimmedRemark = reviewRemarkInput.trim();
      const willBeReleased = releaseNow || isAttemptResultReleased(reviewModalAttempt);
      const nowIso = new Date().toISOString();

      const patch: Record<string, any> = stripUndefinedDeep({
        score: finalScore,
        maxScore,
        percentage: finalPercentage,
        manualMarks: manualMarksList,
        ...(updatedQuestionResults.length > 0 ? { questionResults: updatedQuestionResults } : {}),
        feedback: trimmedRemark,
        tutorFeedback: trimmedRemark,
        status: "graded",
        gradedAt: serverTimestamp(),
        ...(auth.currentUser?.uid ? { gradedBy: auth.currentUser.uid } : {}),
        ...(willBeReleased
          ? {
              resultReleased: true,
              releasedAt: reviewModalAttempt.releasedAt || serverTimestamp(),
            }
          : {}),
        updatedAt: serverTimestamp(),
      });

      let wroteToFirestore = false;
      let lastFirestoreError: unknown = null;

      for (const dbInstance of getAllClientDatabases()) {
        try {
          await setDoc(doc(dbInstance, "jdiExamAttempts", reviewModalAttempt.id), patch, {
            merge: true,
          });
          wroteToFirestore = true;
        } catch (setErr) {
          try {
            await updateDoc(doc(dbInstance, "jdiExamAttempts", reviewModalAttempt.id), patch);
            wroteToFirestore = true;
          } catch (updErr) {
            lastFirestoreError = updErr || setErr;
          }
        }
      }

      if (!serverManagementUnavailableRef.current && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/jdi-exam-management", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...getDatabaseHeaders() },
            body: JSON.stringify({
              examId: reviewModalAttempt.examId,
              attemptId: reviewModalAttempt.id,
              action: willBeReleased ? "release" : "grade",
              score: finalScore,
              maxScore,
              percentage: finalPercentage,
              manualMarks: manualMarksList,
              questionResults: updatedQuestionResults,
              feedback: trimmedRemark,
              tutorFeedback: trimmedRemark,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 503 || data?.fallback) {
            serverManagementUnavailableRef.current = true;
          } else if (res.ok && !data?.fallback) {
            wroteToFirestore = true;
          }
        } catch {
          // client Firestore write above already handled persistence
        }
      }

      if (!wroteToFirestore) {
        throw lastFirestoreError instanceof Error
          ? lastFirestoreError
          : new Error("Could not save updated scores to the database. Please check your connection.");
      }

      const targetAttemptId = reviewModalAttempt.id;
      const targetStudentName = reviewModalAttempt.studentName;

      // Immediately update local state so table & modal reflect the new score without delay
      setAttempts((prev) =>
        prev.map((item) =>
          item.id === targetAttemptId
            ? {
                ...item,
                score: finalScore,
                maxScore,
                percentage: finalPercentage,
                manualMarks: manualMarksList,
                ...(updatedQuestionResults.length > 0
                  ? { questionResults: updatedQuestionResults }
                  : {}),
                feedback: trimmedRemark,
                tutorFeedback: trimmedRemark,
                status: "graded",
                ...(willBeReleased
                  ? {
                      resultReleased: true,
                      releasedAt: item.releasedAt || nowIso,
                    }
                  : {}),
                gradedAt: nowIso,
                updatedAt: nowIso,
              }
            : item
        )
      );

      setReviewModalAttempt(null);
      await load();
      setMessage(
        releaseNow
          ? `Marks, feedback, and official result released for ${targetStudentName} (${finalScore}/${maxScore} · ${finalPercentage}%)!`
          : `Marks and tutor feedback saved for ${targetStudentName} (${finalScore}/${maxScore} · ${finalPercentage}%).`
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save marks.");
    } finally {
      setReviewSaving(false);
    }
  };

  const openReleaseRemarkModal = (attempt: Attempt) => {
    if (isSchoolUser) return;
    const existingRemark = String(attempt.feedback || attempt.tutorFeedback || "").trim();
    if (existingRemark) {
      setReleaseRemarkInput(existingRemark);
    } else {
      const ex = exams.find((e) => e.id === attempt.examId);
      const max = computeExamMaxScore(ex, attempt);
      const pct =
        typeof attempt.score === "number" ? calculateScorePercentage(attempt.score, max) : 0;
      setReleaseRemarkInput(getSuggestedTutorRemark(pct));
    }
    setReleaseModalAttempt(attempt);
  };

  const manage = async (attempt: Attempt, action: "release", customRemark?: string) => {
    if (isSchoolUser) return;
    const trimmedRemark = String(
      customRemark !== undefined
        ? customRemark
        : attempt.feedback || attempt.tutorFeedback || ""
    ).trim();
    setActionBusy(attempt.id + action);
    setMessage("");
    try {
      if (!serverManagementUnavailableRef.current && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/jdi-exam-management", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...getDatabaseHeaders() },
            body: JSON.stringify({
              examId: attempt.examId,
              attemptId: attempt.id,
              action,
              feedback: trimmedRemark,
              tutorFeedback: trimmedRemark,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 503 || data?.fallback) {
            serverManagementUnavailableRef.current = true;
          }
        } catch (netErr) {
          console.warn("Server action notice, mirroring to Firestore:", netErr);
        }
      }

      const releasePatch: Record<string, any> = stripUndefinedDeep({
        resultReleased: true,
        releasedAt: serverTimestamp(),
        status: "graded",
        ...(trimmedRemark
          ? { feedback: trimmedRemark, tutorFeedback: trimmedRemark }
          : {}),
        updatedAt: serverTimestamp(),
      });

      for (const dbInstance of getAllClientDatabases()) {
        await setDoc(doc(dbInstance, "jdiExamAttempts", attempt.id), releasePatch, {
          merge: true,
        }).catch(() =>
          updateDoc(doc(dbInstance, "jdiExamAttempts", attempt.id), releasePatch).catch(
            () => undefined
          )
        );
      }

      setReleaseModalAttempt(null);
      await load();
      setMessage(
        trimmedRemark
          ? `Result and official tutor remark released for ${attempt.studentName}!`
          : `Result released for ${attempt.studentName}!`
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not complete action.");
    } finally {
      setActionBusy(null);
    }
  };

  const releaseAllPendingInView = async (pendingList: Attempt[]) => {
    if (isSchoolUser || !pendingList.length || bulkReleaseBusy) return;
    setBulkReleaseBusy(true);
    setMessage("");
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => "") : "";
      const dbInstances = getAllClientDatabases();
      let releasedCount = 0;

      for (const attempt of pendingList) {
        const ex = exams.find((e) => e.id === attempt.examId);
        const max = computeExamMaxScore(ex, attempt);
        const pct =
          typeof attempt.score === "number" ? calculateScorePercentage(attempt.score, max) : 0;
        const remark =
          String(attempt.feedback || attempt.tutorFeedback || "").trim() ||
          getSuggestedTutorRemark(pct);

        if (token) {
          fetch("/.netlify/functions/jdi-exam-management", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...getDatabaseHeaders() },
            body: JSON.stringify({
              examId: attempt.examId,
              attemptId: attempt.id,
              action: "release",
              feedback: remark,
              tutorFeedback: remark,
            }),
          }).catch(() => undefined);
        }

        const releasePatch: Record<string, any> = {
          resultReleased: true,
          releasedAt: serverTimestamp(),
          status: "graded",
          feedback: remark,
          tutorFeedback: remark,
          updatedAt: serverTimestamp(),
        };

        await Promise.all(
          dbInstances.map((dbInstance) =>
            setDoc(doc(dbInstance, "jdiExamAttempts", attempt.id), releasePatch, {
              merge: true,
            }).catch(() =>
              updateDoc(doc(dbInstance, "jdiExamAttempts", attempt.id), releasePatch).catch(
                () => undefined
              )
            )
          )
        );
        releasedCount++;
      }

      await load();
      setMessage(
        `Successfully released ${releasedCount} assessment result(s) with official tutor remarks to Student and School portals!`
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not complete bulk release.");
    } finally {
      setBulkReleaseBusy(false);
    }
  };

  // Categorise exams into upcoming, active, and completed/past
  const categorizedExams = useMemo(() => {
    const now = Date.now();
    const upcoming: Exam[] = [];
    const active: Exam[] = [];
    const completed: Exam[] = [];

    exams.forEach((ex) => {
      const canonicalStatus = resolveCanonicalExamStatus(ex, now);
      if (canonicalStatus === "draft" || canonicalStatus === "archived") return;

      if (canonicalStatus === "completed") {
        completed.push({ ...ex, status: "completed" });
      } else if (canonicalStatus === "scheduled") {
        upcoming.push({ ...ex, status: "scheduled" });
      } else {
        active.push({ ...ex, status: "active" });
      }
    });

    return { upcoming, active, completed };
  }, [exams]);

  // Attempt counts per exam for Overview cards & History archive
  const attemptCountsByExam = useMemo(() => {
    const map: Record<string, { total: number; submitted: number; inProgress: number }> = {};
    attempts.forEach((a) => {
      if (!map[a.examId]) {
        map[a.examId] = { total: 0, submitted: 0, inProgress: 0 };
      }
      map[a.examId].total += 1;
      if (a.status === "in_progress") {
        map[a.examId].inProgress += 1;
      } else {
        map[a.examId].submitted += 1;
      }
    });
    return map;
  }, [attempts]);

  // Alphabetically sorted partner schools for all dropdown selectors
  const sortedAvailableSchools = useMemo(
    () => sortNamedEntities(availableSchools),
    [availableSchools]
  );

  // Filtered Private Learners for selector dropdown (Alphabetical A–Z)
  const filteredPrivateLearnerOptions = useMemo(() => {
    const matches = privateLearners.filter((p) => {
      if (privateSubFilter !== "all" && p.subType !== privateSubFilter) return false;
      return true;
    });
    return sortNamedEntities(matches);
  }, [privateLearners, privateSubFilter]);

  // Filtered Partner School Learners for selector dropdown (Alphabetical A–Z)
  const filteredSchoolLearnerOptions = useMemo(() => {
    const matches = schoolLearners.filter((s) => {
      if (schoolId && s.schoolId !== schoolId) return false;
      if (selectedClass && normalizeClassName(s.className) !== normalizeClassName(selectedClass)) {
        return false;
      }
      return true;
    });
    return sortNamedEntities(matches);
  }, [schoolLearners, schoolId, selectedClass]);

  // Helper: Resolve all normalized classes associated with an exam (explicit classIds, gradeRange, targetClass)
  const getExamClassSet = useCallback((ex: Exam): Set<string> => {
    const set = new Set<string>();
    const pushCls = (raw?: string) => {
      const norm = normalizeClassName(raw || "");
      if (norm && norm.toLowerCase() !== "all") set.add(norm);
    };
    if (Array.isArray(ex.classIds)) {
      ex.classIds.forEach((c) => pushCls(c));
    }
    if (ex.gradeRange?.from && ex.gradeRange?.to) {
      expandGradeRange(ex.gradeRange.from, ex.gradeRange.to).forEach((c) => pushCls(c));
    }
    if (ex.targetClass) {
      String(ex.targetClass)
        .split(",")
        .forEach((part) => pushCls(part));
    }
    if (ex.className) {
      String(ex.className)
        .split(",")
        .forEach((part) => pushCls(part));
    }
    return set;
  }, []);

  // Helper: Check if an exam matches the active Work Type + Recipient Category + School + Private Subtype
  const examMatchesUpstreamScope = useCallback(
    (ex: Exam): boolean => {
      if (workTypeTab !== "ALL" && normalizeWorkType(ex.workType, ex) !== workTypeTab) {
        return false;
      }

      const mode = String(ex.recipientMode || "").toUpperCase();
      const targetSchools = [
        ...(Array.isArray(ex.targetSchoolIds) ? ex.targetSchoolIds : []),
        ...(Array.isArray(ex.schoolIds) ? ex.schoolIds : []),
        ...(ex.schoolId && ex.schoolId !== "private" && ex.schoolId !== "all" ? [ex.schoolId] : []),
      ].filter(Boolean);

      const hasTargetStudents = Array.isArray(ex.targetStudentIds) && ex.targetStudentIds.length > 0;
      const examIsPrivate = isPrivateAttemptOrExam({
        schoolId: ex.schoolId,
        schoolName: ex.schoolName,
        recipientMode: ex.recipientMode,
      });

      const examAttempts = attempts.filter((a) => a.examId === ex.id);

      if (recipientCategory === "partner_schools") {
        // Reject private-only exams unless they explicitly target a partner school or have a partner-school attempt
        const hasPartnerSchoolAttempt = examAttempts.some(
          (a) =>
            !isPrivateAttemptOrExam({
              schoolId: a.schoolId || ex.schoolId,
              schoolName: a.schoolName || ex.schoolName,
              studentId: a.studentId,
              studentUid: a.studentUid,
              recipientMode: ex.recipientMode,
            })
        );
        if (examIsPrivate && targetSchools.length === 0 && mode !== "MULTI_TARGET" && !hasPartnerSchoolAttempt) {
          return false;
        }
        if (schoolId) {
          const matchesSelectedSchool =
            targetSchools.includes(schoolId) ||
            ex.schoolId === schoolId ||
            examAttempts.some((a) => a.schoolId === schoolId);
          if (!matchesSelectedSchool) return false;
        }
      } else if (recipientCategory === "private_students") {
        // Strict isolation: ONLY show exams targeting private students or having a genuine private student attempt
        const targetsPrivateStudent =
          hasTargetStudents &&
          ex.targetStudentIds!.some((sid) => {
            const pRec = privateLearnerById.get(sid);
            if (!pRec) return false;
            if (privateSubFilter !== "all" && pRec.subType !== privateSubFilter) return false;
            return true;
          });

        const hasMatchingPrivateAttempt = examAttempts.some((a) => {
          const isPrivAtt = isPrivateAttemptOrExam({
            schoolId: a.schoolId || ex.schoolId,
            schoolName: a.schoolName || ex.schoolName,
            studentId: a.studentId,
            studentUid: a.studentUid,
            recipientMode: ex.recipientMode,
          });
          if (!isPrivAtt) return false;
          if (privateSubFilter !== "all") {
            const pRec =
              privateLearnerById.get(a.studentId) ||
              (a.studentUid ? privateLearnerById.get(a.studentUid) : undefined);
            if (pRec && pRec.subType !== privateSubFilter) return false;
          }
          return true;
        });

        const isDedicatedPrivateExam =
          mode === "PRIVATE_LEARNERS" ||
          mode === "PRIVATE" ||
          ex.schoolId === "private" ||
          (examIsPrivate && targetSchools.length === 0);

        if (privateSubFilter !== "all") {
          if (!targetsPrivateStudent && !hasMatchingPrivateAttempt && !(isDedicatedPrivateExam && !hasTargetStudents)) {
            return false;
          }
        } else {
          if (!isDedicatedPrivateExam && !targetsPrivateStudent && !hasMatchingPrivateAttempt) {
            return false;
          }
        }
      } else if (schoolId) {
        const matchesSelectedSchool =
          targetSchools.includes(schoolId) ||
          ex.schoolId === schoolId ||
          examAttempts.some((a) => a.schoolId === schoolId);
        if (!matchesSelectedSchool) return false;
      }

      return true;
    },
    [workTypeTab, recipientCategory, privateSubFilter, schoolId, attempts, privateLearnerById]
  );

  // Cascading Class / Level options strictly scoped to Work Type + Recipient Category + School + Student
  const availableClassesForFilter = useMemo(() => {
    const classSet = new Set<string>();
    const addClass = (raw?: string) => {
      const norm = normalizeClassName(raw || "");
      if (norm && norm.toLowerCase() !== "all") classSet.add(norm);
    };

    // 1. Classes from upstream-scoped attempts
    attempts.forEach((a) => {
      const exam = exams.find((e) => e.id === a.examId);
      if (workTypeTab !== "ALL" && normalizeWorkType(exam?.workType, exam) !== workTypeTab) {
        return;
      }
      const isPriv = isPrivateAttemptOrExam({
        schoolId: a.schoolId || exam?.schoolId,
        schoolName: a.schoolName || exam?.schoolName,
        studentId: a.studentId,
        studentUid: a.studentUid,
        recipientMode: exam?.recipientMode,
      });
      if (recipientCategory === "partner_schools" && isPriv) return;
      if (recipientCategory === "private_students") {
        if (!isPriv) return;
        if (privateSubFilter !== "all") {
          const pRec =
            privateLearnerById.get(a.studentId) ||
            (a.studentUid ? privateLearnerById.get(a.studentUid) : undefined);
          if (pRec && pRec.subType !== privateSubFilter) return;
        }
      }
      if (schoolId && recipientCategory !== "private_students" && a.schoolId !== schoolId) return;
      if (selectedStudentId) {
        const pSel = privateLearnerById.get(selectedStudentId);
        const matchesStd =
          a.studentId === selectedStudentId ||
          a.studentUid === selectedStudentId ||
          (pSel?.uid && (a.studentUid === pSel.uid || a.studentId === pSel.uid));
        if (!matchesStd) return;
      }
      addClass(a.className);
    });

    // 2. Classes from upstream-scoped exams (even before attempts exist)
    exams.forEach((ex) => {
      if (!examMatchesUpstreamScope(ex)) return;
      if (selectedStudentId) {
        const pSel = privateLearnerById.get(selectedStudentId);
        const sIds = [selectedStudentId, pSel?.uid].filter(Boolean) as string[];
        const targetsStd =
          Array.isArray(ex.targetStudentIds) &&
          ex.targetStudentIds.some((tid) => sIds.includes(tid));
        const hasStdAttempt = attempts.some(
          (a) => a.examId === ex.id && (sIds.includes(a.studentId) || (a.studentUid && sIds.includes(a.studentUid)))
        );
        if (!targetsStd && !hasStdAttempt) return;
      }
      getExamClassSet(ex).forEach((c) => classSet.add(c));
    });

    return Array.from(classSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [
    attempts,
    exams,
    workTypeTab,
    recipientCategory,
    privateSubFilter,
    schoolId,
    selectedStudentId,
    privateLearnerById,
    examMatchesUpstreamScope,
    getExamClassSet,
  ]);

  // Cascading Assessment options strictly scoped to Work Type + Recipient Category + School + Class + Student
  const availableExamsForFilter = useMemo(() => {
    const normSelectedClass = selectedClass ? normalizeClassName(selectedClass) : "";

    return exams.filter((ex) => {
      if (!examMatchesUpstreamScope(ex)) return false;

      const examAttempts = attempts.filter((a) => a.examId === ex.id);

      // Filter by selected class (strictly narrows Assessment dropdown when Class changes!)
      if (normSelectedClass) {
        const examClasses = getExamClassSet(ex);
        const hasAttemptInClass = examAttempts.some(
          (a) => normalizeClassName(a.className || "") === normSelectedClass
        );
        // Only include exam if it explicitly targets that class, has an attempt in that class, or explicitly targets ALL classes (empty class set)
        if (examClasses.size > 0) {
          if (!examClasses.has(normSelectedClass) && !hasAttemptInClass) return false;
        } else {
          // Broad exam with no class restriction: only show if it targets the current scope AND either has an attempt in that class or is an open school/private exam
          if (!hasAttemptInClass && ex.targetClass && ex.targetClass.toLowerCase() !== "all") {
            return false;
          }
        }
      }

      // Filter by selected individual student (private or school student)
      if (selectedStudentId) {
        const pSel = privateLearnerById.get(selectedStudentId);
        const sSel = schoolLearners.find((s) => s.id === selectedStudentId);
        const idCandidates = [selectedStudentId, pSel?.uid].filter(Boolean) as string[];
        const stdClass = normalizeClassName(pSel?.className || sSel?.className || "");

        const targetedDirectly =
          Array.isArray(ex.targetStudentIds) &&
          ex.targetStudentIds.some((tid) => idCandidates.includes(tid));
        const hasStudentAttempt = examAttempts.some(
          (a) =>
            idCandidates.includes(a.studentId) ||
            (a.studentUid ? idCandidates.includes(a.studentUid) : false)
        );
        const examClasses = getExamClassSet(ex);
        const eligibleByClass =
          (!ex.targetStudentIds || ex.targetStudentIds.length === 0) &&
          (!stdClass || examClasses.size === 0 || examClasses.has(stdClass));

        if (!targetedDirectly && !hasStudentAttempt && !eligibleByClass) return false;
      }

      return true;
    });
  }, [
    exams,
    attempts,
    selectedClass,
    selectedStudentId,
    privateLearnerById,
    schoolLearners,
    examMatchesUpstreamScope,
    getExamClassSet,
  ]);

  // Ordered Assessment dropdown options (Newest → Oldest by default, or Oldest / A–Z)
  const sortedAvailableExamsForFilter = useMemo(
    () => sortAssessments(availableExamsForFilter, assessmentDropdownSort, { mode: "concluded" }),
    [availableExamsForFilter, assessmentDropdownSort]
  );

  // Auto-clear downstream selections whenever upstream filters invalidate them
  useEffect(() => {
    if (selectedClass && !availableClassesForFilter.includes(selectedClass)) {
      setSelectedClass("");
    }
  }, [selectedClass, availableClassesForFilter]);

  useEffect(() => {
    if (selected && !availableExamsForFilter.some((e) => e.id === selected)) {
      setSelected("");
    }
  }, [selected, availableExamsForFilter]);

  // Filtered attempts for Examination History
  const filtered = useMemo(() => {
    return attempts.filter((a) => {
      const exam = exams.find((e) => e.id === a.examId);
      if (workTypeTab !== "ALL" && normalizeWorkType(exam?.workType, exam) !== workTypeTab) {
        return false;
      }
      // Recipient Category Filter (Partner Schools vs Private Students)
      const isPriv = isPrivateAttemptOrExam({
        schoolId: a.schoolId || exam?.schoolId,
        schoolName: a.schoolName || exam?.schoolName,
        studentId: a.studentId,
        studentUid: a.studentUid,
        recipientMode: exam?.recipientMode,
      });

      if (recipientCategory === "partner_schools" && isPriv) return false;
      if (recipientCategory === "private_students") {
        if (!isPriv) return false;
        if (privateSubFilter !== "all") {
          const pRec =
            privateLearnerById.get(a.studentId) ||
            (a.studentUid ? privateLearnerById.get(a.studentUid) : undefined);
          if (pRec && pRec.subType !== privateSubFilter) return false;
        }
      }

      if (selectedStudentId) {
        const qStudentName = (new URLSearchParams(location.search).get("studentName") || "")
          .trim()
          .toLowerCase();
        const matchesStd =
          a.studentId === selectedStudentId ||
          a.studentUid === selectedStudentId ||
          privateLearnerById.get(selectedStudentId)?.uid === a.studentUid ||
          privateLearnerById.get(selectedStudentId)?.uid === a.studentId ||
          (Boolean(qStudentName) &&
            String(a.studentName || "").trim().toLowerCase() === qStudentName);
        if (!matchesStd) return false;
      }

      if (selected && a.examId !== selected) return false;
      if (selectedClass && a.className !== selectedClass) return false;
      const isReleased = Boolean(a.releasedAt || a.resultReleased);
      if (attemptStateFilter === "released" && !isReleased) return false;
      if (
        attemptStateFilter === "submitted" &&
        !["submitted", "graded", "completed"].includes(a.status)
      ) {
        return false;
      }
      if (attemptStateFilter === "in_progress" && a.status !== "in_progress") return false;
      if (attemptStateFilter === "expired" && a.status !== "expired") return false;
      return true;
    }).sort((a, b) => {
      const tsB = Math.max(
        toTimestampMs(b.submittedAt),
        toTimestampMs(b.gradedAt),
        toTimestampMs(b.releasedAt),
        toTimestampMs(b.updatedAt),
        toTimestampMs(b.startedAt)
      );
      const tsA = Math.max(
        toTimestampMs(a.submittedAt),
        toTimestampMs(a.gradedAt),
        toTimestampMs(a.releasedAt),
        toTimestampMs(a.updatedAt),
        toTimestampMs(a.startedAt)
      );
      if (tsB !== tsA) return tsB - tsA;
      return String(a.studentName || "").localeCompare(String(b.studentName || ""), undefined, {
        sensitivity: "base",
      });
    });
  }, [
    attempts,
    exams,
    workTypeTab,
    recipientCategory,
    privateSubFilter,
    selectedStudentId,
    selected,
    selectedClass,
    attemptStateFilter,
    privateLearnerById,
  ]);

  // Filtered Completed & Past Assessments Archive (respecting search & recipient filters)
  const filteredArchivedExams = useMemo(() => {
    // Include exams in categorizedExams.completed PLUS any exam that already has submitted attempts
    const archiveMap = new Map<string, Exam>();
    categorizedExams.completed.forEach((ex) => archiveMap.set(ex.id, ex));
    exams.forEach((ex) => {
      if (ex.status === "draft") return;
      const counts = attemptCountsByExam[ex.id];
      if (counts && counts.total > 0 && !archiveMap.has(ex.id)) {
        archiveMap.set(ex.id, ex);
      }
    });

    const list = Array.from(archiveMap.values());
    return list.filter((ex) => {
      if (workTypeTab !== "ALL" && normalizeWorkType(ex.workType, ex) !== workTypeTab) {
        return false;
      }
      const isPriv = isPrivateAttemptOrExam({
        schoolId: ex.schoolId,
        schoolName: ex.schoolName,
        recipientMode: ex.recipientMode,
      });
      if (recipientCategory === "partner_schools" && isPriv && ex.recipientMode !== "ALL") {
        return false;
      }
      if (recipientCategory === "private_students" && !isPriv && ex.recipientMode !== "ALL") {
        // Also allow if a private student has an attempt on this exam
        const hasPrivAttempt = attempts.some(
          (a) =>
            a.examId === ex.id &&
            isPrivateAttemptOrExam({
              schoolId: a.schoolId,
              schoolName: a.schoolName,
              studentId: a.studentId,
              studentUid: a.studentUid,
            })
        );
        if (!hasPrivAttempt) return false;
      }
      if (archiveSearch.trim()) {
        const q = archiveSearch.trim().toLowerCase();
        const schoolText = resolveSchoolLabel(ex.schoolId, ex.schoolName).toLowerCase();
        const clsText = (ex.targetClass || ex.className || "").toLowerCase();
        const typeText = getWorkTypeLabels(ex.workType, ex).singular.toLowerCase();
        const match =
          (ex.title || "").toLowerCase().includes(q) ||
          (ex.subject || "").toLowerCase().includes(q) ||
          schoolText.includes(q) ||
          clsText.includes(q) ||
          typeText.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [
    categorizedExams.completed,
    exams,
    attempts,
    attemptCountsByExam,
    workTypeTab,
    recipientCategory,
    archiveSearch,
  ]);

  const sortedArchivedExams = useMemo(
    () => sortAssessments(filteredArchivedExams, archiveSortOrder, { mode: "concluded" }),
    [filteredArchivedExams, archiveSortOrder]
  );

  const archivedRecencyGroups = useMemo(
    () => groupAssessmentsByRecency(sortedArchivedExams, { mode: "concluded" }),
    [sortedArchivedExams]
  );

  // Filtered current & upcoming exams for Examination Overview (sorted newest → oldest by default)
  const currentAndUpcomingExams = useMemo(() => {
    const combined = [
      ...categorizedExams.active.map((e) => ({ ...e, computedLifecycle: "active" as const })),
      ...categorizedExams.upcoming.map((e) => ({ ...e, computedLifecycle: "upcoming" as const })),
    ];
    const filteredList = combined.filter((ex) => {
      if (workTypeTab !== "ALL" && normalizeWorkType(ex.workType, ex) !== workTypeTab) {
        return false;
      }
      if (overviewStatusFilter !== "all" && ex.computedLifecycle !== overviewStatusFilter) {
        return false;
      }
      const targetCls = normalizeClassName(ex.targetClass || ex.className || "");
      if (selectedClass && targetCls !== selectedClass && !ex.classIds?.includes(selectedClass)) {
        return false;
      }
      if (overviewSearch.trim()) {
        const q = overviewSearch.trim().toLowerCase();
        const matchTitle = (ex.title || "").toLowerCase().includes(q);
        const matchSub = (ex.subject || "").toLowerCase().includes(q);
        const matchCls = (ex.targetClass || ex.className || "").toLowerCase().includes(q);
        if (!matchTitle && !matchSub && !matchCls) return false;
      }
      return true;
    });
    return sortAssessments(filteredList, overviewSortOrder, { mode: "general" });
  }, [
    categorizedExams,
    workTypeTab,
    overviewStatusFilter,
    selectedClass,
    overviewSearch,
    overviewSortOrder,
  ]);

  const overviewRecencyGroups = useMemo(
    () => groupAssessmentsByRecency(currentAndUpcomingExams, { mode: "general" }),
    [currentAndUpcomingExams]
  );

  const overviewClasses = useMemo(() => {
    const set = new Set<string>();
    [...categorizedExams.active, ...categorizedExams.upcoming].forEach((ex) => {
      const cls = normalizeClassName(ex.targetClass || ex.className || "");
      if (cls) set.add(cls);
      ex.classIds?.forEach((c) => {
        const norm = normalizeClassName(c);
        if (norm) set.add(norm);
      });
    });
    return sortDropdownLabels(Array.from(set));
  }, [categorizedExams]);

  // Average Released Score calculated from accurate percentages (score / maxScore * 100)
  const releasedPercentages = useMemo(() => {
    return filtered
      .filter((a) => (a.releasedAt || a.resultReleased) && typeof a.score === "number")
      .map((a) => {
        const exam = exams.find((e) => e.id === a.examId);
        const maxScore = computeExamMaxScore(exam, a);
        return calculateScorePercentage(a.score, maxScore);
      });
  }, [filtered, exams]);

  const averageReleasedScore =
    releasedPercentages.length > 0
      ? releasedPercentages.reduce((sum, val) => sum + val, 0) / releasedPercentages.length
      : null;

  const submittedCount = filtered.filter((a) =>
    ["submitted", "graded", "completed"].includes(a.status)
  ).length;
  const inProgressCount = filtered.filter((a) => a.status === "in_progress").length;
  const expiredCount = filtered.filter((a) => a.status === "expired").length;

  const copyPasscode = (examId: string, code?: string) => {
    if (!code) return;
    navigator.clipboard.writeText(code);
    setCopiedExamId(examId);
    setTimeout(() => setCopiedExamId(null), 2000);
  };

  const releasedFiltered = useMemo(
    () => filtered.filter((a) => isAttemptResultReleased(a)),
    [filtered]
  );

  const unreleasedSubmittedFiltered = useMemo(
    () =>
      filtered.filter(
        (a) =>
          !isAttemptResultReleased(a) &&
          ["submitted", "expired", "graded", "completed"].includes(a.status)
      ),
    [filtered]
  );

  const csv = () => {
    const exportSource = isSchoolUser ? releasedFiltered : filtered;
    if (!exportSource.length) {
      setMessage(
        isSchoolUser
          ? "No released assessment results are available to export yet. Results must be released by the tutor first."
          : "No assessment records are available in the current view to export."
      );
      return;
    }
    const rows: (string | number | null | undefined)[][] = [
      [
        "Student",
        "Class",
        "School / Enrolment",
        "Assessment",
        "Status",
        "Score",
        "Maximum Score",
        "Percentage",
        "Submitted",
        "Released",
        "Teacher Feedback",
      ],
      ...exportSource.map((a) => {
        const exam = exams.find((e) => e.id === a.examId);
        const isReleased = isAttemptResultReleased(a);
        const canSeeScore = isReleased || !isSchoolUser;
        const maxScore = computeExamMaxScore(exam, a);
        const pct =
          canSeeScore && typeof a.score === "number"
            ? calculateScorePercentage(a.score, maxScore)
            : null;
        return [
          a.studentName,
          a.className,
          resolveSchoolLabel(
            a.schoolId || exam?.schoolId,
            a.schoolName || exam?.schoolName,
            a.studentId,
            a.studentUid
          ),
          exam?.title || a.examId,
          isReleased ? "released" : a.status,
          !canSeeScore
            ? "Awaiting Tutor Release"
            : a.score === undefined
            ? "Not graded"
            : a.score,
          maxScore,
          pct !== null ? `${pct}%` : "",
          a.submittedAt?.toDate ? a.submittedAt.toDate().toISOString() : String(a.submittedAt || ""),
          String(a.releasedAt || (isReleased ? "Released" : "")),
          canSeeScore ? a.feedback || "" : "",
        ];
      }),
    ];
    const file = createXlsx(rows, "JDI Assessment Results");
    const url = URL.createObjectURL(
      new Blob([file.buffer as ArrayBuffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "JDI-assessment-history.xlsx";
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderPdfBytes = async (a: Attempt) => {
    if (isSchoolUser && !isAttemptResultReleased(a)) {
      throw new Error(
        "Assessment results have not been released by the tutor yet. Printing is disabled until results are released."
      );
    }
    const exam = exams.find((e) => e.id === a.examId);
    const priv =
      (a.studentId ? privateLearnerById.get(a.studentId) : undefined) ||
      (a.studentUid ? privateLearnerById.get(a.studentUid) : undefined);
    const isPriv =
      Boolean(priv) ||
      isPrivateAttemptOrExam({ ...a, schoolId: a.schoolId || exam?.schoolId });
    const authoritativeSchoolName = isPriv
      ? ""
      : resolveSchoolLabel(
          a.schoolId || exam?.schoolId,
          a.schoolName || exam?.schoolName,
          a.studentId,
          a.studentUid
        );
    const effectiveSchoolId = isPriv
      ? priv?.subType === "parent"
        ? "private_parent"
        : "private_individual"
      : String(a.schoolId || exam?.schoolId || "");
    const maxScore = computeExamMaxScore(exam, a);

    return await generateExamReportPdf(
      {
        ...a,
        schoolId: effectiveSchoolId,
        schoolName: authoritativeSchoolName,
        enrolmentType: isPriv ? "private" : "school",
        maxScore,
        questions: a.questionsSnapshot || a.questions || exam?.questions,
        callerRole: isSchoolUser ? "school" : "tutor",
      },
      exam
        ? {
            id: exam.id,
            title: exam.title,
            subject: exam.subject,
            workType: exam.workType,
            schoolId: effectiveSchoolId,
            schoolName: authoritativeSchoolName,
            maxScore,
            durationMinutes: exam.durationMinutes,
            questions: exam.questions,
          }
        : {
            title: "Assessment",
            subject: "General",
            schoolId: effectiveSchoolId,
            schoolName: authoritativeSchoolName,
            maxScore,
          },
      {
        schoolDirectory: schoolNameMap,
      }
    );
  };

  const downloadPdf = async (a: Attempt) => {
    const bytes = await renderPdfBytes(a);
    const url = URL.createObjectURL(
      new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `JDI-Report-${(a.studentName || "Student").replace(
      /[^a-z0-9]+/gi,
      "-"
    )}-${a.id.slice(-6)}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const bulkZip = async () => {
    if (!releasedFiltered.length) {
      setMessage(
        "No released student reports are available in the current view to package. Results must be released by the tutor before printing."
      );
      return;
    }
    setZipBusy(true);
    setZipProgress(`Preparing 0 / ${releasedFiltered.length} PDF reports…`);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      const batchSize = 5;
      for (let i = 0; i < releasedFiltered.length; i += batchSize) {
        const chunk = releasedFiltered.slice(i, i + batchSize);
        const generatedChunk = await Promise.all(
          chunk.map(async (a) => ({
            name: `${(a.className || "Class").replace(/[^a-z0-9]+/gi, "-")}_${(
              a.studentName || "Student"
            ).replace(/[^a-z0-9]+/gi, "-")}_${a.id.slice(-6)}.pdf`,
            data: await renderPdfBytes(a),
          }))
        );
        files.push(...generatedChunk);
        setZipProgress(
          `Generating ${Math.min(releasedFiltered.length, i + batchSize)} / ${releasedFiltered.length} PDF reports…`
        );
      }

      const zip = createZip(files);
      const selectedExamObj = exams.find((e) => e.id === selected);
      const schoolSlug = resolveSchoolLabel(schoolId, availableSchools[0]?.name)
        .replace(/[^a-z0-9]+/gi, "-")
        .toLowerCase();
      const examSlug = (selectedExamObj?.title || "all-assessments")
        .replace(/[^a-z0-9]+/gi, "-")
        .toLowerCase();

      const url = URL.createObjectURL(
        new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" })
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${schoolSlug}-${examSlug}-reports.zip`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage(`Successfully packaged ${files.length} released PDF report(s) into a ZIP archive.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not generate bulk PDF ZIP.");
    } finally {
      setZipBusy(false);
      setZipProgress("");
    }
  };

  const pdf = async (a: Attempt) => {
    if (isSchoolUser && !isAttemptResultReleased(a)) {
      setMessage(
        "Assessment results have not been released by the tutor yet. Printing is disabled until results are released."
      );
      return;
    }
    try {
      await downloadPdf(a);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Could not generate this report. Please try again."
      );
    }
  };

  // ============================================================================
  // VIEW A: ASSESSMENT OVERVIEW (/portal/school/exams)
  // ============================================================================
  if (effectiveMode === "overview") {
    return (
      <main className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              Assessment Overview
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Monitor active and upcoming assessments, class assignments, schedules, and student access codes.
            </p>
          </div>
        </header>

        {/* WORK TYPE CATEGORY TABS */}
        <div className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-slate-800 touch-pan-x">
          {(
            [
              { id: "ALL", label: "All Assessments" },
              { id: "ASSIGNMENT", label: "Assignments" },
              { id: "ACTIVITY", label: "Activities" },
              { id: "TEST", label: "Tests" },
              { id: "EXAMINATION", label: "Examinations" },
            ] as const
          ).map((wt) => {
            const active = workTypeTab === wt.id;
            return (
              <button
                key={wt.id}
                type="button"
                onClick={() => setWorkTypeTab(wt.id)}
                className={`relative pb-3 text-xs sm:text-sm font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "text-[#14284B] dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                {wt.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#B91C1C] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* SUMMARY COUNTS */}
        {loading ? (
          <MetricGridSkeleton count={4} />
        ) : (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <article className="p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Current &amp; Upcoming
              </p>
              <p className="mt-2 text-3xl font-black tabular-nums text-slate-900 dark:text-white">
                {categorizedExams.active.length + categorizedExams.upcoming.length}
              </p>
            </article>
            <article className="p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Active Now
              </p>
              <p className="mt-2 text-3xl font-black tabular-nums text-[#B91C1C] dark:text-red-400">
                {categorizedExams.active.length}
              </p>
            </article>
            <article className="p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Scheduled / Upcoming
              </p>
              <p className="mt-2 text-3xl font-black tabular-nums text-[#1E293B] dark:text-white">
                {categorizedExams.upcoming.length}
              </p>
            </article>
            <article className="p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Classes Assigned
              </p>
              <p className="mt-2 text-3xl font-black tabular-nums text-slate-700 dark:text-slate-200">
                {overviewClasses.length}
              </p>
            </article>
          </section>
        )}

        {/* FILTER & ACTION CONTROLS */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {isSchoolUser ? (
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Partner School
                <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 text-sm font-bold text-slate-900 dark:text-white normal-case tracking-normal">
                  <School size={16} className="text-[#1E293B] dark:text-slate-200 shrink-0" />
                  <span className="truncate">
                    {availableSchools[0]?.name || resolveSchoolLabel(schoolId)}
                  </span>
                </div>
              </div>
            ) : (
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Partner School
                <select
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-sm font-medium text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                  value={schoolId}
                  onChange={(e) => setSchoolId(e.target.value)}
                >
                  <option value="">
                    {isPlatformAdmin ? "All Partner Schools" : "All Assigned Schools"}
                  </option>
                  {sortedAvailableSchools.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Filter by Class
              <select
                className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-sm font-medium text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                value={selectedClass}
                onChange={(e) => setSelectedClass(e.target.value)}
              >
                <option value="">All Classes</option>
                {overviewClasses.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Search Assessments
              <div className="relative mt-1.5">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={overviewSearch}
                  onChange={(e) => setOverviewSearch(e.target.value)}
                  placeholder="Title, subject or class…"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-3 text-sm font-normal text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                />
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "All Current & Upcoming"],
                  ["active", "Active Now"],
                  ["upcoming", "Upcoming / Scheduled"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setOverviewStatusFilter(id)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                    overviewStatusFilter === id
                      ? "bg-[#1E293B] text-white dark:bg-[#B91C1C]"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5">
                <ArrowUpDown size={13} className="text-slate-400 shrink-0" />
                <select
                  aria-label="Sort school assessments"
                  value={overviewSortOrder}
                  onChange={(e) => setOverviewSortOrder(e.target.value as AssessmentSortOrder)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:border-[#1E293B] dark:focus:border-white cursor-pointer"
                >
                  <option value="newest">Newest First (Grouped)</option>
                  <option value="oldest">Oldest First</option>
                  <option value="alpha">Alphabetical (A–Z)</option>
                </select>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void load()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1E293B] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0F172A] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
                {loading ? "Refreshing…" : "Refresh"}
              </button>
              <Link
                to={
                  isSchoolPortal
                    ? "/portal/school/exam-history"
                    : isAdminWorkspace
                    ? "/admin/examination-history"
                    : "/portal/staff/exam-history"
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <History size={14} className="text-[#B91C1C] dark:text-red-400" />
                Assessment History &amp; Reports
              </Link>
            </div>
          </div>
        </section>

        {message && (
          <p
            role="alert"
            className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-4 text-sm font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
          >
            {message}
          </p>
        )}

        {/* CURRENT & UPCOMING ASSESSMENTS CARDS */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                Assigned School Assessments &amp; Access Codes
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Share the assessment access passcode with eligible students in the target class when their assessment window is active.
              </p>
            </div>
          </div>

          {currentAndUpcomingExams.length === 0 ? (
            <div className="p-12 text-center text-slate-500">
              <FileText size={38} className="mx-auto mb-3 text-slate-400" />
              <p className="font-bold text-slate-700 dark:text-slate-200">
                No current or upcoming assessments found
              </p>
              <p className="text-xs text-slate-500 mt-1">
                When an assessment is scheduled or activated for your school, its schedule and student access code will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {(overviewSortOrder === "newest"
                ? overviewRecencyGroups
                : [{ key: "flat" as const, label: "", subtitle: "", items: currentAndUpcomingExams }]
              ).map((group) => (
                <div key={group.key} className="space-y-3">
                  {group.label && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            group.key === "most_recent"
                              ? "bg-[#B91C1C]"
                              : group.key === "this_month"
                              ? "bg-[#1E293B] dark:bg-slate-300"
                              : "bg-slate-400 dark:bg-slate-500"
                          }`}
                        />
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
                          {group.label}
                        </h3>
                        <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                          · {group.subtitle}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                        {group.items.length} assessment{group.items.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  )}
                  <div className="grid gap-4 md:grid-cols-2">
                    {group.items.map((ex) => {
                      const isUpcoming = ex.computedLifecycle === "upcoming";
                      const isExternal = ex.deliveryMode === "EXTERNAL_LINK";
                      const recencyStamp = formatAssessmentRecencyLabel(ex, { mode: "general" });
                      const stats = attemptCountsByExam[ex.id] || {
                        total: 0,
                        submitted: 0,
                        inProgress: 0,
                      };
                      return (
                        <article
                          key={ex.id}
                          onContextMenu={(e) => {
                            if (!isSchoolUser) {
                              examContextMenu.openFromContextMenu(e, ex);
                            }
                          }}
                          {...(!isSchoolUser ? examContextMenu.getTouchHandlers(ex) : {})}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:p-5 flex flex-col justify-between gap-4"
                        >
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold uppercase tracking-wider">
                                <span className="text-[#B91C1C] dark:text-red-400">
                                  {getWorkTypeLabels(ex.workType, ex).singular}
                                </span>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                                <span
                                  className={
                                    isUpcoming
                                      ? "text-slate-600 dark:text-slate-300"
                                      : "text-[#1E293B] dark:text-white"
                                  }
                                >
                                  {isUpcoming ? "Upcoming / Scheduled" : "Active Now"}
                                </span>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                                  {isExternal ? <ExternalLink size={11} /> : <Layers size={11} />}
                                  {isExternal ? "External Link" : "Native CBT"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                  {recencyStamp}
                                </span>
                                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                  Class: {ex.targetClass || ex.classIds?.join(", ") || "All"}
                                </span>
                                {!isSchoolUser && (
                                  <RowActionMenuButton
                                    onClick={(e) => {
                                      if (examContextMenu.state?.data?.id === ex.id) {
                                        examContextMenu.close();
                                      } else {
                                        examContextMenu.openFromButton(e, ex);
                                      }
                                    }}
                                    ariaLabel={`Actions for ${ex.title}`}
                                  />
                                )}
                              </div>
                            </div>

                            <h3 className="font-bold text-base text-slate-900 dark:text-white">
                              {ex.title}
                            </h3>

                            <p className="text-xs text-slate-600 dark:text-slate-400">
                              <strong>{ex.subject}</strong>
                              {!isExternal && (
                                <>
                                  {" "}
                                  · {ex.durationMinutes || 30} mins ·{" "}
                                  <span className="tabular-nums">
                                    {ex.maxScore ?? computeExamMaxScore(ex)} Marks
                                  </span>
                                </>
                              )}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                              {ex.availableFrom && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar size={12} /> Opens:{" "}
                                  {new Date(ex.availableFrom).toLocaleString()}
                                </span>
                              )}
                              {ex.availableUntil && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock size={12} /> Closes:{" "}
                                  {new Date(ex.availableUntil).toLocaleString()}
                                </span>
                              )}
                              {!isExternal && (
                                <span className="tabular-nums">
                                  Attempts: <strong>{stats.total}</strong> ({stats.submitted} submitted
                                  {stats.inProgress > 0 ? `, ${stats.inProgress} in progress` : ""})
                                </span>
                              )}
                            </div>
                          </div>

                          {ex.passcode && (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <KeyRound size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                                  Access Code:
                                </span>
                                <code className="font-mono text-sm font-black tracking-wider text-slate-900 dark:text-white truncate">
                                  {ex.passcode}
                                </code>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyPasscode(ex.id, ex.passcode)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#1E293B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0F172A] shrink-0 cursor-pointer"
                              >
                                {copiedExamId === ex.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedExamId === ex.id ? "Copied" : "Copy Code"}
                              </button>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {examContextMenu.state && !isSchoolUser && (
          <FloatingActionMenu
            coords={examContextMenu.coords}
            items={buildExamContextMenuItems(examContextMenu.state.data)}
            onClose={examContextMenu.close}
            title={examContextMenu.state.data.title || "Assessment Actions"}
          />
        )}

        {pendingStatusAction && !isSchoolUser && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {pendingStatusAction.mode === "close"
                      ? "Close Assessment?"
                      : pendingStatusAction.mode === "reopen"
                        ? "Reopen Assessment?"
                        : "Activate Assessment?"}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                    {pendingStatusAction.exam.title}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={statusSubmitting}
                  onClick={() => setPendingStatusAction(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                >
                  <X size={16} />
                </button>
              </div>

              <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                {pendingStatusAction.mode === "close"
                  ? "Learners will no longer be able to start or submit responses while this assessment is closed. All existing learner submissions, scores, attempts, and assessment history will remain intact and accessible."
                  : pendingStatusAction.mode === "reopen"
                    ? "This assessment will become active and available again to eligible learners according to its target school, class, programme, or learner settings. Existing learner submissions, scores, and attempt limits will be preserved."
                    : "This assessment will become active and available to eligible learners according to its target school, class, programme, or learner settings."}
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={statusSubmitting}
                  onClick={() => setPendingStatusAction(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={statusSubmitting}
                  onClick={async () => {
                    setStatusSubmitting(true);
                    try {
                      await handleManualExamStatusChange(
                        pendingStatusAction.exam,
                        pendingStatusAction.nextStatus
                      );
                      setPendingStatusAction(null);
                    } catch {
                      // Error message displayed in banner
                    } finally {
                      setStatusSubmitting(false);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors disabled:opacity-60 ${
                    pendingStatusAction.mode === "close"
                      ? "bg-[#991B1B] hover:bg-[#7F1D1D]"
                      : "bg-emerald-700 hover:bg-emerald-800"
                  }`}
                >
                  {statusSubmitting
                    ? "Updating..."
                    : pendingStatusAction.mode === "close"
                      ? "Close Assessment"
                      : pendingStatusAction.mode === "reopen"
                        ? "Reopen Assessment"
                        : "Activate Assessment"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    );
  }

  // ============================================================================
  // VIEW B: ASSESSMENT HISTORY (/portal/school/exam-history, /portal/staff/exam-history, /admin/examination-history)
  // ============================================================================
  return (
    <main className="mx-auto max-w-6xl space-y-6">
      {location.pathname.startsWith("/admin") && (
        <div className="space-y-2.5">
          <LearningOperationsWorkspaceNav />
          <AssessmentsSubWorkspaceNav />
        </div>
      )}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Assessment History
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Review student assessment submissions, mark responses, manage result release, and print official performance reports.
          </p>
        </div>
      </header>

      {isSchoolUser ? (
        <ReleasedOfficialReportsSection viewerRole="SCHOOL_ADMIN" />
      ) : (
        <ReferenceLookupPanel compact />
      )}

      {/* SECTION NAVIGATION + COMPACT RIGHT-SIDE ACTION TOOLBAR (Deliverable 10) */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-2">
        {/* Left: Work-Type Category Tabs */}
        <div className="flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar touch-pan-x">
          {(
            [
              { id: "ALL", label: "All Assessments" },
              { id: "ASSIGNMENT", label: "Assignments" },
              { id: "ACTIVITY", label: "Activities" },
              { id: "TEST", label: "Tests" },
              { id: "EXAMINATION", label: "Examinations" },
            ] as const
          ).map((wt) => {
            const active = workTypeTab === wt.id;
            return (
              <button
                key={wt.id}
                type="button"
                onClick={() => setWorkTypeTab(wt.id)}
                className={`relative pb-2.5 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? "text-[#14284B] dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                {wt.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#B91C1C] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Right: Compact Action Toolbar */}
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            title="Refresh assessment records"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw
              size={13}
              className={
                loading
                  ? "animate-spin text-[#1E293B] dark:text-slate-200"
                  : "text-[#1E293B] dark:text-slate-200"
              }
            />
            <span>{loading ? "Refreshing…" : "Refresh"}</span>
          </button>

          {!isSchoolUser && unreleasedSubmittedFiltered.length > 0 && (
            <button
              type="button"
              disabled={bulkReleaseBusy}
              onClick={() => void releaseAllPendingInView(unreleasedSubmittedFiltered)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer shadow-xs whitespace-nowrap tabular-nums"
            >
              <CheckCircle2 size={13} />
              <span>
                {bulkReleaseBusy
                  ? "Releasing…"
                  : `Release Pending (${unreleasedSubmittedFiltered.length})`}
              </span>
            </button>
          )}

          {/* Compact Dropdown for Exports & Document Header Customizer */}
          <div className="relative" ref={actionsMenuRef}>
            <button
              type="button"
              onClick={() => setShowActionsMenu((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#0F172A] cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal size={13} />
              <span>Tools &amp; Exports</span>
              <ChevronDown size={13} />
            </button>

            {showActionsMenu && (
              <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl z-40 space-y-1">
                {!isSchoolUser && unreleasedSubmittedFiltered.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkReleaseBusy}
                    onClick={() => {
                      setShowActionsMenu(false);
                      void releaseAllPendingInView(unreleasedSubmittedFiltered);
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#B91C1C] dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer tabular-nums"
                  >
                    <CheckCircle2 size={14} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                    <span>Release All Pending Results ({unreleasedSubmittedFiltered.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isSchoolUser ? !releasedFiltered.length : !filtered.length}
                  onClick={() => {
                    setShowActionsMenu(false);
                    csv();
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <FileSpreadsheet size={14} className="text-[#1E293B] dark:text-slate-300 shrink-0" />
                  <span>Download Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  disabled={!releasedFiltered.length || zipBusy}
                  onClick={() => {
                    setShowActionsMenu(false);
                    void bulkZip();
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer tabular-nums"
                >
                  <FileArchive size={14} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                  <span>
                    {zipBusy
                      ? zipProgress || "Packaging ZIP…"
                      : `Download Released PDFs (ZIP) (${releasedFiltered.length})`}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* METRIC OVERVIEW */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <article className="p-5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Past / Closed Assessments
          </p>
          <p className="mt-2 text-3xl font-black tabular-nums text-slate-900 dark:text-white">
            {filteredArchivedExams.length}
          </p>
          <p className="text-xs text-slate-400 mt-1 tabular-nums">{exams.length} total in scope</p>
        </article>
        <article className="p-5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Attempts in View
          </p>
          <p className="mt-2 text-3xl font-black tabular-nums text-[#1E293B] dark:text-white">
            {filtered.length}
          </p>
          {(inProgressCount > 0 || expiredCount > 0) && (
            <p className="text-xs text-[#B91C1C] dark:text-red-400 mt-1 font-medium tabular-nums">
              {inProgressCount > 0 ? `${inProgressCount} in progress` : ""}
              {inProgressCount > 0 && expiredCount > 0 ? " · " : ""}
              {expiredCount > 0 ? `${expiredCount} expired` : ""}
            </p>
          )}
        </article>
        <article className="p-5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Submitted &amp; Graded
          </p>
          <p className="mt-2 text-3xl font-black tabular-nums text-[#B91C1C] dark:text-red-400">
            {submittedCount}
          </p>
        </article>
        <article className="p-5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Average Released Score
          </p>
          <p className="mt-2 text-3xl font-black tabular-nums text-slate-900 dark:text-white">
            {averageReleasedScore === null ? "—" : `${averageReleasedScore.toFixed(1)}%`}
          </p>
          <p className="text-xs text-slate-400 mt-1">Based on released attempts</p>
        </article>
      </section>

      {/* RECIPIENT CATEGORY & FILTER CONTROLS (Deliverable 6) */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 sm:p-5 shadow-xs space-y-4">
        {!isSchoolUser && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All Recipients", icon: Layers },
                  { id: "partner_schools", label: "Partner Schools", icon: School },
                  { id: "private_students", label: "Private Students", icon: Users },
                ] as const
              ).map((cat) => {
                const Icon = cat.icon;
                const active = recipientCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setRecipientCategory(cat.id);
                      setSelectedStudentId("");
                      setSelected("");
                      setSelectedClass("");
                      if (cat.id === "private_students") {
                        setSchoolId("");
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-[#1E293B] text-white dark:bg-[#B91C1C] shadow-xs"
                        : "bg-slate-100 dark:bg-[#18181B] text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <Icon size={14} />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>

            {recipientCategory === "private_students" && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "All Private" },
                    { id: "parent", label: "Parent-Enrolled" },
                    { id: "individual", label: "Individual Private" },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setPrivateSubFilter(sub.id);
                      setSelectedStudentId("");
                      setSelected("");
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                      privateSubFilter === sub.id
                        ? "bg-[#B91C1C] text-white"
                        : "bg-slate-100 dark:bg-[#18181B] text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {isSchoolUser ? (
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Partner School Scope
              <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-2.5 text-sm font-bold text-slate-900 dark:text-white normal-case tracking-normal">
                <School size={16} className="text-[#1E293B] dark:text-slate-200 shrink-0" />
                <span className="truncate">
                  {availableSchools[0]?.name || resolveSchoolLabel(schoolId)}
                </span>
              </div>
            </div>
          ) : recipientCategory === "private_students" ? (
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Private Student ({filteredPrivateLearnerOptions.length})
              <select
                className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm font-normal text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
              >
                <option value="">All Genuine Private Students</option>
                {filteredPrivateLearnerOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.subType === "parent" ? "Parent-Enrolled" : "Individual"})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Partner School
              <select
                className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm font-normal text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                value={schoolId}
                onChange={(e) => {
                  setSchoolId(e.target.value);
                  setSelectedStudentId("");
                }}
              >
                <option value="">
                  {isPlatformAdmin ? "All Partner Schools" : "All Assigned Schools"}
                </option>
                {sortedAvailableSchools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="assessment-history-filter-select">
                Assessment ({sortedAvailableExamsForFilter.length})
              </label>
              <select
                aria-label="Order assessment dropdown list"
                value={assessmentDropdownSort}
                onChange={(e) => setAssessmentDropdownSort(e.target.value as AssessmentSortOrder)}
                className="rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-1.5 py-0.5 text-[10px] font-bold normal-case tracking-normal text-slate-600 dark:text-zinc-300 outline-none focus:border-[#1E293B] cursor-pointer"
              >
                <option value="newest">Newest → Oldest</option>
                <option value="oldest">Oldest → Newest</option>
                <option value="alpha">A → Z</option>
              </select>
            </div>
            <select
              id="assessment-history-filter-select"
              className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] p-2.5 text-sm font-normal text-slate-800 dark:text-zinc-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">
                {sortedAvailableExamsForFilter.length === 0
                  ? "No assessments in current scope"
                  : `All Matching Assessments (${sortedAvailableExamsForFilter.length})`}
              </option>
              {sortedAvailableExamsForFilter.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} — {e.subject} ({formatAssessmentRecencyLabel(e, { mode: "concluded" })})
                </option>
              ))}
            </select>
          </div>

          {recipientCategory !== "private_students" ? (
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Class {recipientCategory === "partner_schools" ? "/ Narrow by Student" : ""}
              <div className="mt-1.5 flex gap-2 normal-case tracking-normal">
                <select
                  className="block w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] p-2.5 text-sm font-normal text-slate-800 dark:text-zinc-100 outline-none focus:border-[#1E293B] dark:focus:border-white"
                  value={selectedClass}
                  onChange={(e) => {
                    setSelectedClass(e.target.value);
                    setSelectedStudentId("");
                  }}
                >
                  <option value="">All Classes ({availableClassesForFilter.length})</option>
                  {availableClassesForFilter.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                {!isSchoolUser && recipientCategory === "partner_schools" && (
                  <select
                    className="block w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] p-2.5 text-sm font-normal text-slate-800 dark:text-zinc-100 outline-none focus:border-[#1E293B] dark:focus:border-white"
                    value={selectedStudentId}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                  >
                    <option value="">All Students</option>
                    {filteredSchoolLearnerOptions.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </label>
          ) : (
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Class / Level
              <select
                className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] p-2.5 text-sm font-normal text-slate-800 dark:text-zinc-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
                value={selectedClass}
                onChange={(e) => setSelectedClass(e.target.value)}
              >
                <option value="">All Levels ({availableClassesForFilter.length})</option>
                {availableClassesForFilter.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Attempt State
            <select
              className="mt-1.5 block w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm font-normal text-slate-800 dark:text-slate-100 outline-none focus:border-[#1E293B] dark:focus:border-white normal-case tracking-normal"
              value={attemptStateFilter}
              onChange={(e) => setAttemptStateFilter(e.target.value as any)}
            >
              <option value="all">All Attempt States</option>
              <option value="released">Released Results</option>
              <option value="submitted">Submitted / Graded</option>
              <option value="in_progress">In Progress</option>
              <option value="expired">Expired</option>
            </select>
          </label>
        </div>
      </section>

      {message && (
        <p
          role="alert"
          className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-4 text-sm font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
        >
          {message}
        </p>
      )}

      {/* STUDENT ATTEMPTS TABLE */}
      <section className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        <div className="border-b border-slate-100 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Student Assessment Attempts &amp; Official Reports
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {filtered.length} attempt record(s) matching current filters
              {!isSchoolUser && " · Click any student submission to inspect answers, open submitted links, or mark responses."}
            </p>
          </div>
          {(selected || selectedStudentId || recipientCategory !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSelected("");
                setSelectedStudentId("");
                if (!isSchoolUser) setRecipientCategory("all");
              }}
              className="text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:underline cursor-pointer"
            >
              Reset active filters
            </button>
          )}
        </div>
        {loading ? (
          <TableSkeleton rows={5} columns={6} />
        ) : !filtered.length ? (
          <div className="p-12 text-center text-slate-500">
            <BookOpenCheck size={40} className="mx-auto mb-3 text-slate-400" />
            <p className="font-semibold text-slate-700 dark:text-slate-200">
              No assessment attempts to show
            </p>
            <p className="text-xs text-slate-500 mt-1">
              When students take an assessment, their submissions, grading statuses and printable PDF reports appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Responsive Attempt Cards */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
              {filtered.map((a) => {
                const exam = exams.find((e) => e.id === a.examId);
                const isReleased = isAttemptResultReleased(a);
                const canSeeScore = isReleased || !isSchoolUser;
                const maxScore = computeExamMaxScore(exam, a);
                const pct =
                  canSeeScore && typeof a.score === "number"
                    ? calculateScorePercentage(a.score, maxScore)
                    : null;
                const schoolDisplay = resolveSchoolLabel(
                  a.schoolId || exam?.schoolId,
                  a.schoolName || exam?.schoolName,
                  a.studentId,
                  a.studentUid
                );
                const submittedLinks = extractAttemptSubmittedLinks(a, exam);
                const primaryLink = submittedLinks[0];
                const stateLabel = isReleased
                  ? "Released"
                  : a.status === "in_progress"
                  ? "In Progress"
                  : a.status === "expired"
                  ? "Expired"
                  : a.status === "graded"
                  ? "Graded"
                  : "Submitted";

                return (
                  <article key={a.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 dark:text-white break-words">
                          {a.studentName}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {a.className || "—"} · {schoolDisplay}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider ${
                          isReleased || a.status === "graded"
                            ? "text-[#1E293B] dark:text-white"
                            : a.status === "submitted"
                            ? "text-slate-700 dark:text-slate-200"
                            : a.status === "expired"
                            ? "text-[#B91C1C] dark:text-red-400"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {a.status === "expired" && !isReleased && <AlertCircle size={12} />}
                        {stateLabel}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                        {exam?.title || a.examId}
                      </span>
                      <span className="font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                        {canSeeScore && typeof a.score === "number" ? (
                          <span>
                            {a.score} / {maxScore}{" "}
                            <span className="text-[#B91C1C] dark:text-red-400">({pct}%)</span>
                          </span>
                        ) : a.status === "in_progress" ? (
                          <span className="text-slate-600 dark:text-slate-300 font-sans">
                            In progress
                          </span>
                        ) : !isReleased && isSchoolUser ? (
                          <span className="text-slate-600 dark:text-slate-300 font-sans">
                            Awaiting Tutor Release
                          </span>
                        ) : a.status === "expired" ? (
                          <span className="text-[#B91C1C] dark:text-red-400 font-sans">
                            Expired
                          </span>
                        ) : (
                          <span className="text-slate-400 font-sans font-normal">Pending</span>
                        )}
                      </span>
                    </div>

                    {/* Direct Link Open & Copy actions if student submitted a link */}
                    {primaryLink && !isSchoolUser && (
                      <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-2.5 text-xs">
                        <Link2 size={14} className="text-[#1E293B] dark:text-slate-200 shrink-0" />
                        <span className="truncate flex-1 font-medium text-slate-800 dark:text-slate-200">
                          {primaryLink.url}
                        </span>
                        <a
                          href={primaryLink.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0F172A] shrink-0"
                        >
                          <ExternalLink size={11} />
                          Open Link
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopySubmittedLink(a.id, primaryLink.url)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                        >
                          {copiedUrlKey === a.id ? <Check size={11} /> : <Copy size={11} />}
                          {copiedUrlKey === a.id ? "Copied" : "Copy"}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!isSchoolUser && (
                        <button
                          type="button"
                          onClick={() => openReviewSubmissionModal(a)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-[#1E293B] dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <Eye size={14} />
                          Review / Mark
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isSchoolUser && !isReleased}
                        aria-disabled={isSchoolUser && !isReleased}
                        title={
                          !isSchoolUser || isReleased
                            ? "Download official assessment report PDF"
                            : "Printing is disabled until the tutor releases the assessment result."
                        }
                        onClick={() => void pdf(a)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                          !isSchoolUser || isReleased
                            ? "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                            : "border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 opacity-60 cursor-not-allowed"
                        }`}
                      >
                        {!isSchoolUser || isReleased ? (
                          <Download size={14} className="text-[#1E293B] dark:text-slate-200" />
                        ) : (
                          <Lock size={14} className="text-slate-400" />
                        )}
                        {!isSchoolUser || isReleased ? "Print Official PDF" : "PDF Locked"}
                      </button>
                      {!isSchoolUser &&
                        ["submitted", "expired", "graded"].includes(a.status) &&
                        !isReleased && (
                          <button
                            type="button"
                            disabled={actionBusy === a.id + "release"}
                            onClick={() => openReleaseRemarkModal(a)}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#B91C1C] px-3 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 size={14} />
                            Release Result
                          </button>
                        )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Desktop Semantic Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs uppercase font-semibold text-slate-600 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="p-4">Student</th>
                    <th className="p-4">Class</th>
                    <th className="p-4">School / Enrolment</th>
                    <th className="p-4">Assessment</th>
                    <th className="p-4">State</th>
                    <th className="p-4">Score &amp; Percentage</th>
                    <th className="p-4 text-right">Submission &amp; Official Report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((a) => {
                    const exam = exams.find((e) => e.id === a.examId);
                    const isReleased = isAttemptResultReleased(a);
                    const canSeeScore = isReleased || !isSchoolUser;
                    const maxScore = computeExamMaxScore(exam, a);
                    const pct =
                      canSeeScore && typeof a.score === "number"
                        ? calculateScorePercentage(a.score, maxScore)
                        : null;
                    const schoolDisplay = resolveSchoolLabel(
                      a.schoolId || exam?.schoolId,
                      a.schoolName || exam?.schoolName,
                      a.studentId,
                      a.studentUid
                    );
                    const submittedLinks = extractAttemptSubmittedLinks(a, exam);
                    const primaryLink = submittedLinks[0];
                    const stateLabel = isReleased
                      ? "Released"
                      : a.status === "in_progress"
                      ? "In Progress"
                      : a.status === "expired"
                      ? "Expired"
                      : a.status === "graded"
                      ? "Graded"
                      : "Submitted";

                    return (
                      <tr
                        key={a.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="p-4 font-semibold text-slate-900 dark:text-white">
                          {!isSchoolUser ? (
                            <button
                              type="button"
                              onClick={() => openReviewSubmissionModal(a)}
                              className="text-left hover:text-[#B91C1C] dark:hover:text-red-400 hover:underline cursor-pointer"
                              title="Click to open and review student submission"
                            >
                              {a.studentName}
                            </button>
                          ) : (
                            a.studentName
                          )}
                        </td>
                        <td className="p-4 text-slate-600 dark:text-slate-300">
                          {a.className || "—"}
                        </td>
                        <td className="p-4 text-slate-700 dark:text-slate-300 font-medium">
                          {schoolDisplay}
                        </td>
                        <td className="p-4 text-slate-700 dark:text-slate-200">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                              {getWorkTypeLabels(exam?.workType, exam).singular}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                            <span>{exam?.title || a.examId}</span>
                          </div>
                          {primaryLink && !isSchoolUser && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <a
                                href={primaryLink.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] font-bold text-[#1E293B] dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                              >
                                <ExternalLink size={11} />
                                Open Submitted Link
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopySubmittedLink(a.id, primaryLink.url)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
                              >
                                {copiedUrlKey === a.id ? <Check size={11} /> : <Copy size={11} />}
                                {copiedUrlKey === a.id ? "Copied!" : "Copy Link"}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="p-4">
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider ${
                              isReleased || a.status === "graded"
                                ? "text-[#1E293B] dark:text-white"
                                : a.status === "submitted"
                                ? "text-slate-700 dark:text-slate-200"
                                : a.status === "expired"
                                ? "text-[#B91C1C] dark:text-red-400"
                                : "text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            {a.status === "expired" && !isReleased && <AlertCircle size={12} />}
                            {stateLabel}
                          </span>
                        </td>
                        <td className="p-4 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {canSeeScore && typeof a.score === "number" ? (
                            <span>
                              {a.score} / {maxScore}{" "}
                              <span className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                                ({pct}%)
                              </span>
                            </span>
                          ) : a.status === "in_progress" ? (
                            <span className="text-slate-600 dark:text-slate-300 text-xs font-sans font-semibold">
                              Attempt in progress
                            </span>
                          ) : !isReleased && isSchoolUser ? (
                            <span className="text-slate-600 dark:text-slate-300 text-xs font-sans font-semibold">
                              Awaiting Tutor Release
                            </span>
                          ) : a.status === "expired" ? (
                            <span className="text-[#B91C1C] dark:text-red-400 text-xs font-sans font-semibold">
                              Time expired (ungraded)
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans font-normal">
                              Pending Grading
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-right space-x-1.5 whitespace-nowrap">
                          {!isSchoolUser && (
                            <button
                              type="button"
                              onClick={() => openReviewSubmissionModal(a)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-[#1E293B] dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                            >
                              <Eye size={13} />
                              Review / Mark
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isSchoolUser && !isReleased}
                            aria-disabled={isSchoolUser && !isReleased}
                            title={
                              !isSchoolUser || isReleased
                                ? "Download official assessment report PDF"
                                : "Printing is disabled until the tutor releases the assessment result."
                            }
                            onClick={() => void pdf(a)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                              !isSchoolUser || isReleased
                                ? "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                                : "border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 opacity-60 cursor-not-allowed"
                            }`}
                          >
                            {!isSchoolUser || isReleased ? (
                              <Download size={13} className="text-[#1E293B] dark:text-slate-200" />
                            ) : (
                              <Lock size={13} className="text-slate-400" />
                            )}
                            Print Official PDF
                          </button>
                          {!isSchoolUser &&
                            ["submitted", "expired", "graded"].includes(a.status) && (
                              <>
                                {!isReleased ? (
                                  <button
                                    type="button"
                                    disabled={actionBusy === a.id + "release"}
                                    onClick={() => openReleaseRemarkModal(a)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#B91C1C] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    <CheckCircle2 size={13} />
                                    Release Result
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={actionBusy === a.id + "release"}
                                    onClick={() => openReleaseRemarkModal(a)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    <MessageSquare size={13} />
                                    Remark
                                  </button>
                                )}
                              </>
                            )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* COMPLETED & PAST ASSESSMENTS ARCHIVE — LIST-BASED INTERFACE WITH SEARCH & CLICKABLE DETAIL MODAL (Deliverable 11) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Completed &amp; Past Assessments Archive
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any archived assessment row to inspect full participation records, student submissions, and individual reports.
            </p>
          </div>
          {/* Sort Selector & Search Bar beside the Completed & Past Assessments Archive heading */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto shrink-0">
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <ArrowUpDown size={13} className="text-slate-400 shrink-0" />
              <select
                aria-label="Sort archived assessments"
                value={archiveSortOrder}
                onChange={(e) => setArchiveSortOrder(e.target.value as AssessmentSortOrder)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 outline-none focus:border-[#1E293B] dark:focus:border-white cursor-pointer"
              >
                <option value="newest">Newest First (Grouped)</option>
                <option value="oldest">Oldest First</option>
                <option value="alpha">Alphabetical (A–Z)</option>
              </select>
            </div>
            <div className="relative w-full sm:w-64 shrink-0">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={archiveSearch}
                onChange={(e) => setArchiveSearch(e.target.value)}
                placeholder="Search title, subject, school or class…"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-white focus:bg-white dark:focus:bg-slate-900"
              />
              {archiveSearch && (
                <button
                  type="button"
                  onClick={() => setArchiveSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        </div>

        {sortedArchivedExams.length === 0 ? (
          <div className="p-10 text-center text-slate-500">
            <History size={34} className="mx-auto mb-2 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No archived assessments match your search
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Completed, closed, and past-deadline assessments appear in this structured archive list.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase font-bold text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <tr>
                  <th className="p-3.5 sm:p-4">Assessment Title</th>
                  <th className="p-3.5 sm:p-4">Category</th>
                  <th className="p-3.5 sm:p-4">Subject</th>
                  <th className="p-3.5 sm:p-4">Partner School / Cohort</th>
                  <th className="p-3.5 sm:p-4">Class</th>
                  <th className="p-3.5 sm:p-4 text-center">Participants</th>
                  <th className="p-3.5 sm:p-4">Closing / Completion Date</th>
                  <th className="p-3.5 sm:p-4 text-right">Records</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(archiveSortOrder === "newest"
                  ? archivedRecencyGroups
                  : [{ key: "flat" as const, label: "", subtitle: "", items: sortedArchivedExams }]
                ).map((group) => (
                  <Fragment key={group.key}>
                    {group.label && (
                      <tr className="bg-slate-50/95 dark:bg-slate-800/80 border-y border-slate-200/80 dark:border-slate-700">
                        <td colSpan={8} className="px-4 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full shrink-0 ${
                                  group.key === "most_recent"
                                    ? "bg-[#B91C1C]"
                                    : group.key === "this_month"
                                    ? "bg-[#1E293B] dark:bg-slate-300"
                                    : "bg-slate-400 dark:bg-slate-500"
                                }`}
                              />
                              <span className="text-[11px] font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
                                {group.label}
                              </span>
                              <span className="text-[11px] font-medium text-slate-400 dark:text-slate-400">
                                · {group.subtitle}
                              </span>
                            </div>
                            <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                              {group.items.length} assessment{group.items.length === 1 ? "" : "s"}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {group.items.map((ex) => {
                      const stats = attemptCountsByExam[ex.id] || {
                        total: 0,
                        submitted: 0,
                        inProgress: 0,
                      };
                      const typeLabels = getWorkTypeLabels(ex.workType, ex);
                      const isPriv = isPrivateAttemptOrExam({
                        schoolId: ex.schoolId,
                        schoolName: ex.schoolName,
                        recipientMode: ex.recipientMode,
                      });
                      const schoolDisplay = isPriv
                        ? "Private Students Cohort"
                        : resolveSchoolLabel(ex.schoolId, ex.schoolName);
                      const classDisplay =
                        ex.targetClass ||
                        ex.className ||
                        (Array.isArray(ex.classIds) && ex.classIds.length > 0
                          ? ex.classIds.join(", ")
                          : "All Eligible");
                      const closingDateDisplay = formatTimestampShort(
                        (ex as any).manuallyClosedAt ||
                          ex.dueDate ||
                          ex.availableUntil ||
                          ex.updatedAt ||
                          ex.createdAt
                      );
                      const recencyStamp = formatAssessmentRecencyLabel(ex, { mode: "concluded" });

                      const rawSt = String(ex.status || "completed").toLowerCase();
                      const isClosedRow =
                        rawSt === "completed" ||
                        rawSt === "closed" ||
                        isExamPastEffectiveDeadline(ex);

                      return (
                        <tr
                          key={ex.id}
                          onClick={() => setArchivedDetailExam(ex)}
                          onContextMenu={(e) => {
                            if (!isSchoolUser) {
                              examContextMenu.openFromContextMenu(e, ex);
                            }
                          }}
                          {...(!isSchoolUser ? examContextMenu.getTouchHandlers(ex) : {})}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer group"
                        >
                          <td className="p-3.5 sm:p-4 font-bold text-slate-900 dark:text-white group-hover:text-[#B91C1C] dark:group-hover:text-red-400">
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{ex.title}</span>
                              <span
                                className={`text-[10px] font-black uppercase tracking-wider ${
                                  isClosedRow
                                    ? "text-[#B91C1C] dark:text-red-400"
                                    : "text-emerald-700 dark:text-emerald-400"
                                }`}
                              >
                                · {isClosedRow ? "Closed" : "Active"}
                              </span>
                            </div>
                          </td>
                          <td className="p-3.5 sm:p-4">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                              {typeLabels.singular}
                            </span>
                          </td>
                          <td className="p-3.5 sm:p-4 text-slate-700 dark:text-slate-300 font-medium">
                            {ex.subject || "General"}
                          </td>
                          <td className="p-3.5 sm:p-4 text-slate-700 dark:text-slate-300">
                            {schoolDisplay}
                          </td>
                          <td className="p-3.5 sm:p-4 text-slate-600 dark:text-slate-400">
                            {classDisplay}
                          </td>
                          <td className="p-3.5 sm:p-4 text-center">
                            <span className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-[#1E293B] dark:text-slate-200">
                              <Users size={12} />
                              {stats.total} student{stats.total === 1 ? "" : "s"}
                            </span>
                          </td>
                          <td className="p-3.5 sm:p-4 text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                            <div>
                              <p className="font-semibold text-slate-700 dark:text-slate-200">
                                {closingDateDisplay}
                              </p>
                              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                                {recencyStamp}
                              </p>
                            </div>
                          </td>
                          <td
                            className="p-3.5 sm:p-4 text-right whitespace-nowrap"
                            onClick={(e) => {
                              // Prevent row modal open when clicking the options button container
                              if ((e.target as HTMLElement).closest("button")) {
                                e.stopPropagation();
                              }
                            }}
                          >
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#B91C1C] dark:text-red-400 group-hover:translate-x-0.5 transition-transform">
                                View Records
                                <ChevronRight size={14} />
                              </span>
                              {!isSchoolUser && (
                                <RowActionMenuButton
                                  onClick={(e) => {
                                    if (examContextMenu.state?.data?.id === ex.id) {
                                      examContextMenu.close();
                                    } else {
                                      examContextMenu.openFromButton(e, ex);
                                    }
                                  }}
                                  ariaLabel={`Actions for ${ex.title}`}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* CLICKABLE ARCHIVE ROW DETAIL MODAL (Deliverable 11) */}
      {archivedDetailExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={`Archived Assessment Details: ${archivedDetailExam.title}`}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                  <span className="text-[#B91C1C] dark:text-red-400">
                    {getWorkTypeLabels(archivedDetailExam.workType, archivedDetailExam).singular}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="text-slate-600 dark:text-slate-300">
                    {archivedDetailExam.status === "completed" ||
                    archivedDetailExam.status === "closed" ||
                    isExamPastEffectiveDeadline(archivedDetailExam)
                      ? "Closed Assessment"
                      : "Active Assessment"}
                  </span>
                </div>
                <h3 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white break-words">
                  {archivedDetailExam.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  Subject: <strong>{archivedDetailExam.subject}</strong> · Duration:{" "}
                  <strong>{archivedDetailExam.durationMinutes || 30} mins</strong> · Max Score:{" "}
                  <strong>{computeExamMaxScore(archivedDetailExam)} pts</strong>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {canManageExamForCaller(archivedDetailExam) && (
                  <button
                    type="button"
                    onClick={() => {
                      const isClosedNow =
                        archivedDetailExam.status === "completed" ||
                        archivedDetailExam.status === "closed" ||
                        isExamPastEffectiveDeadline(archivedDetailExam);
                      setPendingStatusAction({
                        exam: archivedDetailExam,
                        nextStatus: isClosedNow ? "active" : "completed",
                        mode: isClosedNow ? "reopen" : "close",
                      });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-white cursor-pointer ${
                      archivedDetailExam.status === "completed" ||
                      archivedDetailExam.status === "closed" ||
                      isExamPastEffectiveDeadline(archivedDetailExam)
                        ? "bg-emerald-700 hover:bg-emerald-800"
                        : "bg-[#991B1B] hover:bg-[#7F1D1D]"
                    }`}
                  >
                    {archivedDetailExam.status === "completed" ||
                    archivedDetailExam.status === "closed" ||
                    isExamPastEffectiveDeadline(archivedDetailExam) ? (
                      <>
                        <RotateCcw size={13} />
                        Reopen Assessment
                      </>
                    ) : (
                      <>
                        <Lock size={13} />
                        Close Assessment
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setArchivedDetailExam(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {(() => {
              const examAttempts = attempts.filter((a) => a.examId === archivedDetailExam.id);
              const isPriv = isPrivateAttemptOrExam({
                schoolId: archivedDetailExam.schoolId,
                schoolName: archivedDetailExam.schoolName,
                recipientMode: archivedDetailExam.recipientMode,
              });
              const schoolText = isPriv
                ? "Private Students Cohort"
                : resolveSchoolLabel(archivedDetailExam.schoolId, archivedDetailExam.schoolName);
              const classText =
                archivedDetailExam.targetClass ||
                archivedDetailExam.className ||
                (Array.isArray(archivedDetailExam.classIds) &&
                archivedDetailExam.classIds.length > 0
                  ? archivedDetailExam.classIds.join(", ")
                  : "All Classes");

              return (
                <div className="p-5 overflow-y-auto space-y-5 flex-1">
                  {/* Summary Strip */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 grid sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
                    <div className="p-3.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        School / Cohort
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                        {schoolText}
                      </p>
                    </div>
                    <div className="p-3.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Target Class
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                        {classText}
                      </p>
                    </div>
                    <div className="p-3.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Student Participation
                      </p>
                      <p className="mt-1 text-sm font-bold tabular-nums text-[#B91C1C] dark:text-red-400">
                        {examAttempts.length} Participating Student{examAttempts.length === 1 ? "" : "s"}
                      </p>
                    </div>
                  </div>

                  {/* Participating Students List */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        Participating Students &amp; Individual Results ({examAttempts.length})
                      </h4>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(archivedDetailExam.id);
                          setArchivedDetailExam(null);
                        }}
                        className="text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Filter main table by this assessment
                      </button>
                    </div>

                    {examAttempts.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500">
                        No student attempts were recorded for this assessment.
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead className="bg-slate-100 dark:bg-slate-800 text-[11px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="p-3">Student Name</th>
                              <th className="p-3">Class</th>
                              <th className="p-3">Status</th>
                              <th className="p-3">Score</th>
                              <th className="p-3 text-right">Submission &amp; Report</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {examAttempts.map((att) => {
                              const isRel = isAttemptResultReleased(att);
                              const canSee = isRel || !isSchoolUser;
                              const max = computeExamMaxScore(archivedDetailExam, att);
                              const pct =
                                canSee && typeof att.score === "number"
                                  ? calculateScorePercentage(att.score, max)
                                  : null;
                              const links = extractAttemptSubmittedLinks(att, archivedDetailExam);
                              return (
                                <tr
                                  key={att.id}
                                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                >
                                  <td className="p-3 font-bold text-slate-900 dark:text-white">
                                    {att.studentName}
                                  </td>
                                  <td className="p-3 text-slate-600 dark:text-slate-300">
                                    {att.className || "—"}
                                  </td>
                                  <td className="p-3">
                                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                                      {isRel ? "Released" : att.status}
                                    </span>
                                  </td>
                                  <td className="p-3 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                                    {canSee && typeof att.score === "number"
                                      ? `${att.score}/${max} (${pct}%)`
                                      : "Pending"}
                                  </td>
                                  <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                                    {links[0] && !isSchoolUser && (
                                      <>
                                        <a
                                          href={links[0].url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-bold text-[#1E293B] dark:text-slate-200 hover:bg-slate-200"
                                        >
                                          <ExternalLink size={11} />
                                          Open Link
                                        </a>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleCopySubmittedLink(`arch_${att.id}`, links[0].url)
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                                        >
                                          {copiedUrlKey === `arch_${att.id}` ? (
                                            <Check size={11} />
                                          ) : (
                                            <Copy size={11} />
                                          )}
                                          {copiedUrlKey === `arch_${att.id}` ? "Copied" : "Copy"}
                                        </button>
                                      </>
                                    )}
                                    {!isSchoolUser && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setArchivedDetailExam(null);
                                          openReviewSubmissionModal(att);
                                        }}
                                        className="inline-flex items-center gap-1 rounded-lg bg-[#1E293B] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#0F172A] cursor-pointer"
                                      >
                                        <Eye size={12} />
                                        Review / Mark
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isSchoolUser && !isRel}
                                      onClick={() => void pdf(att)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                                    >
                                      <Download size={12} className="text-[#1E293B] dark:text-slate-200" />
                                      PDF Report
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setArchivedDetailExam(null)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                Close Archive View
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DETAILED SUBMISSION REVIEW & MARKING MODAL (Deliverables 7, 8 & 9) */}
      {reviewModalAttempt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={`Review and Mark Submission for ${reviewModalAttempt.studentName}`}
        >
          {(() => {
            const exam = exams.find((e) => e.id === reviewModalAttempt.examId);
            const questions = resolveReviewQuestionsForAttempt(exam, reviewModalAttempt);
            const questionsMaxSum = questions.reduce(
              (sum, q) => sum + resolveQuestionMaxPoints(q),
              0
            );
            const baseMax = computeExamMaxScore(exam, reviewModalAttempt);
            const maxScore = Number(
              (
                questionsMaxSum > 0
                  ? questionsMaxSum
                  : baseMax > 0
                  ? baseMax
                  : Number(reviewModalAttempt.maxScore || exam?.maxScore || 100) || 100
              ).toFixed(2)
            );
            const submittedLinks = extractAttemptSubmittedLinks(reviewModalAttempt, exam);
            const isReleased = isAttemptResultReleased(reviewModalAttempt);
            const schoolDisplay = resolveSchoolLabel(
              reviewModalAttempt.schoolId || exam?.schoolId,
              reviewModalAttempt.schoolName || exam?.schoolName,
              reviewModalAttempt.studentId,
              reviewModalAttempt.studentUid
            );

            const perQuestionSum = Number(
              questions
                .reduce((sum, q, idx) => {
                  const qId = String(q.id || `q${idx + 1}`);
                  const maxPts = resolveQuestionMaxPoints(q);
                  const rawStr = reviewMarksInputMap[qId];
                  const numVal =
                    rawStr !== undefined && rawStr.trim() !== ""
                      ? Number(rawStr)
                      : Number(reviewMarksMap[qId] ?? 0);
                  return (
                    sum +
                    Math.max(0, Math.min(maxPts, Number.isFinite(numVal) ? numVal : 0))
                  );
                }, 0)
                .toFixed(2)
            );

            const currentCalculatedScore =
              (questions.length === 0 || reviewHasCustomTotalOverride) &&
              reviewTotalOverride.trim() !== "" &&
              Number.isFinite(Number(reviewTotalOverride))
                ? Number(
                    Math.max(0, Math.min(maxScore, Number(reviewTotalOverride))).toFixed(2)
                  )
                : questions.length > 0
                ? perQuestionSum
                : Number(reviewModalAttempt.score || 0);
            const currentPct = calculateScorePercentage(currentCalculatedScore, maxScore);

            return (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
                {/* Modal Header */}
                <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                      <span className="text-[#B91C1C] dark:text-red-400">
                        Submission Inspection &amp; Marking
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                      <span
                        className={
                          isReleased
                            ? "text-[#1E293B] dark:text-white"
                            : "text-slate-600 dark:text-slate-300"
                        }
                      >
                        {isReleased ? "Result Released" : `Status: ${reviewModalAttempt.status}`}
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white break-words">
                      {reviewModalAttempt.studentName} — {exam?.title || "Assessment"}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {reviewModalAttempt.className || "General"} · {schoolDisplay} · Submitted:{" "}
                      {formatTimestampShort(reviewModalAttempt.submittedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void pdf(reviewModalAttempt)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download size={14} className="text-[#1E293B] dark:text-slate-200" />
                      Print Official PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => setReviewModalAttempt(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X size={20} />
                    </button>
                  </div>
                </div>

                {/* Modal Body */}
                <div className="p-5 overflow-y-auto space-y-5 flex-1">
                  {/* Prominent Submitted Link Bar (Deliverable 8) */}
                  {submittedLinks.length > 0 && (
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-slate-200">
                        <Link2 size={15} className="text-[#B91C1C] dark:text-red-400" />
                        <span>Submitted Student Deliverable Link(s)</span>
                      </div>
                      <div className="space-y-2">
                        {submittedLinks.map((lnk, idx) => (
                          <div
                            key={lnk.url + idx}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400 block">
                                {lnk.label}
                              </span>
                              <p className="text-xs sm:text-sm font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                                {lnk.url}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <a
                                href={lnk.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0F172A] shadow-xs"
                              >
                                <ExternalLink size={13} />
                                Open Submitted Link
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopySubmittedLink(`modal_${idx}`, lnk.url)
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                              >
                                {copiedUrlKey === `modal_${idx}` ? (
                                  <Check size={13} className="text-[#1E293B] dark:text-white" />
                                ) : (
                                  <Copy size={13} />
                                )}
                                {copiedUrlKey === `modal_${idx}` ? "Copied!" : "Copy Link"}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Question-by-Question Responses & Marking */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        Submitted Responses &amp; Question Marking ({questions.length})
                      </h4>
                      <div className="inline-flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-bold tabular-nums text-[#1E293B] dark:text-white">
                        <Award size={14} className="text-[#B91C1C] dark:text-red-400" />
                        <span>
                          Total Score: {currentCalculatedScore} / {maxScore} ({currentPct}%)
                        </span>
                      </div>
                    </div>

                    {questions.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          No structured question items were snapshotted for this assessment. You can enter or adjust the total score directly below:
                        </p>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                          Total Score Awarded (out of {maxScore})
                          <input
                            type="number"
                            min={0}
                            max={maxScore}
                            step="0.5"
                            value={reviewTotalOverride}
                            onChange={(e) => {
                              setReviewTotalOverride(e.target.value);
                              setReviewHasCustomTotalOverride(true);
                            }}
                            className="mt-1.5 w-40 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-bold text-slate-900 dark:text-white"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {(() => {
                          const autoReviewPreview = gradeAnswers(
                            { ...(exam || {}), gradingMode: exam?.gradingMode || "manual", questions },
                            reviewModalAttempt.answers || {}
                          );
                          const autoByQId = new Map<string, any>();
                          (autoReviewPreview.questionResults || []).forEach((ar: any, i: number) => {
                            autoByQId.set(String(ar?.questionId ?? `q${i + 1}`), ar);
                          });
                          return questions.map((q, idx) => {
                          const qId = String(q.id || `q${idx + 1}`);
                          const existingRes = Array.isArray(reviewModalAttempt.questionResults)
                            ? reviewModalAttempt.questionResults.find(
                                (r: any) => String(r?.questionId ?? "") === qId
                              ) || reviewModalAttempt.questionResults[idx]
                            : undefined;
                          const autoRes = autoByQId.get(qId);
                          const isAutoScoredItem =
                            !existingRes?.gradedByTutor &&
                            (Boolean(existingRes?.autoScored) ||
                              (Boolean(autoRes?.autoScored) &&
                                (!existingRes || existingRes.manualReview !== false)));
                          const autoIsCorrect =
                            typeof existingRes?.correct === "boolean" && !existingRes?.manualReview
                              ? existingRes.correct
                              : Boolean(autoRes?.correct);
                          const needsManual =
                            !existingRes?.gradedByTutor &&
                            !isAutoScoredItem &&
                            String(q.type || "") !== "learning_resource";
                          const rawAns =
                            reviewModalAttempt.answers?.[qId] !== undefined
                              ? reviewModalAttempt.answers[qId]
                              : reviewModalAttempt.answers?.[String(idx + 1)] !== undefined
                              ? reviewModalAttempt.answers[String(idx + 1)]
                              : existingRes?.answer;
                          const formatted = formatQuestionAnswerForTutor(q, rawAns);
                          const expectedKey = formatExpectedKeyForTutor(q);
                          const maxPts = resolveQuestionMaxPoints(q, existingRes);
                          const inputVal =
                            reviewMarksInputMap[qId] !== undefined
                              ? reviewMarksInputMap[qId]
                              : String(reviewMarksMap[qId] ?? 0);

                          return (
                            <div
                              key={qId}
                              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 space-y-3"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                <div className="space-y-1 flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded bg-[#1E293B] text-white px-2 py-0.5 text-[11px] font-bold tabular-nums">
                                      Q{idx + 1}
                                    </span>
                                    <span className="text-[11px] font-semibold uppercase text-slate-500">
                                      {String(q.type || "question").replace("_", " ")}
                                    </span>
                                    {isAutoScoredItem && (
                                      <span
                                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                          autoIsCorrect
                                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                            : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                                        }`}
                                      >
                                        Auto-scored · {autoIsCorrect ? "Correct" : "Incorrect"}
                                      </span>
                                    )}
                                    {needsManual && (
                                      <span className="rounded bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                                        Manual Review Required
                                      </span>
                                    )}
                                    {existingRes?.gradedByTutor && (
                                      <span className="rounded bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                                        Tutor Graded
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-sm font-bold text-slate-900 dark:text-white break-words">
                                    {q.prompt}
                                  </p>
                                </div>

                                {/* Marks Input per Question */}
                                <div className="flex items-center gap-2 shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5">
                                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                                    Marks:
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={maxPts}
                                    step="0.5"
                                    value={inputVal}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setReviewHasCustomTotalOverride(false);
                                      setReviewMarksInputMap((prev) => ({
                                        ...prev,
                                        [qId]: raw,
                                      }));
                                      if (raw.trim() === "") {
                                        setReviewMarksMap((prev) => ({ ...prev, [qId]: 0 }));
                                        return;
                                      }
                                      const parsed = Number(raw);
                                      if (Number.isFinite(parsed)) {
                                        const clamped = Math.max(0, Math.min(maxPts, parsed));
                                        setReviewMarksMap((prev) => ({
                                          ...prev,
                                          [qId]: clamped,
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw = reviewMarksInputMap[qId];
                                      const parsed =
                                        raw !== undefined && raw.trim() !== ""
                                          ? Number(raw)
                                          : 0;
                                      const clamped = Number.isFinite(parsed)
                                        ? Math.max(0, Math.min(maxPts, parsed))
                                        : 0;
                                      setReviewMarksMap((prev) => ({
                                        ...prev,
                                        [qId]: clamped,
                                      }));
                                      setReviewMarksInputMap((prev) => ({
                                        ...prev,
                                        [qId]: String(clamped),
                                      }));
                                    }}
                                    className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-center text-xs font-bold tabular-nums text-slate-900 dark:text-white"
                                  />
                                  <span className="text-xs font-bold tabular-nums text-slate-500">
                                    / {maxPts}
                                  </span>
                                </div>
                              </div>

                              <div className="grid gap-2.5 sm:grid-cols-2 text-xs pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                                <div className="rounded-lg bg-white dark:bg-slate-900 p-3 border border-slate-200/80 dark:border-slate-800 space-y-2">
                                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Student's Submitted Answer
                                  </span>
                                  <p className="font-semibold text-slate-900 dark:text-white whitespace-pre-wrap break-words">
                                    {formatted.displayText}
                                  </p>
                                  {formatted.linkUrl && (
                                    <div className="flex flex-wrap items-center gap-2 pt-1">
                                      <a
                                        href={formatted.linkUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0F172A]"
                                      >
                                        <ExternalLink size={11} />
                                        Open Submitted Link
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleCopySubmittedLink(
                                            `q_${q.id}`,
                                            formatted.linkUrl!
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                                      >
                                        {copiedUrlKey === `q_${q.id}` ? (
                                          <Check size={11} />
                                        ) : (
                                          <Copy size={11} />
                                        )}
                                        {copiedUrlKey === `q_${q.id}` ? "Copied!" : "Copy Link"}
                                      </button>
                                    </div>
                                  )}
                                  {formatted.fileDataUrl && (
                                    <div className="pt-1">
                                      <a
                                        href={formatted.fileDataUrl}
                                        download={formatted.fileName || "submitted-deliverable"}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0F172A]"
                                      >
                                        <Download size={11} />
                                        Download File ({formatted.fileName || "Attachment"})
                                      </a>
                                    </div>
                                  )}
                                </div>

                                <div className="rounded-lg bg-white dark:bg-slate-900 p-3 border border-slate-200/80 dark:border-slate-800 space-y-1">
                                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Expected Answer / Marking Guide
                                  </span>
                                  <p className="font-medium text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                                    {expectedKey}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        });
                        })()}
                      </div>
                    )}
                  </div>

                  {/* Tutor Remark & Feedback Section */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Official Tutor Feedback &amp; Remark
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setReviewRemarkInput(getSuggestedTutorRemark(currentPct))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-[#1E293B] dark:text-slate-200 hover:bg-slate-100 cursor-pointer tabular-nums"
                      >
                        <MessageSquare size={12} className="text-[#B91C1C] dark:text-red-400" />
                        Suggest Remark for {currentPct}%
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={reviewRemarkInput}
                      onChange={(e) => setReviewRemarkInput(e.target.value)}
                      placeholder="Enter feedback or marking comments for this student…"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-white"
                    />
                  </div>
                </div>

                {/* Modal Footer — Independent Marking vs Releasing */}
                <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewModalAttempt(null)}
                    className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
                  >
                    Close
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={reviewSaving}
                      onClick={() => void handleSaveReviewAndMarks(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B] dark:border-slate-500 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-[#1E293B] dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                    >
                      {reviewSaving ? "Saving…" : "Save Marks & Feedback"}
                    </button>
                    <button
                      type="button"
                      disabled={reviewSaving}
                      onClick={() => void handleSaveReviewAndMarks(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] px-5 py-2 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer shadow-xs"
                    >
                      <CheckCircle2 size={14} />
                      {reviewSaving
                        ? "Saving & Releasing…"
                        : isReleased
                        ? "Save & Update Released Report"
                        : "Save Marks & Release Result"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Tutor Remark Selection & Custom Input Modal when Releasing Results */}
      {releaseModalAttempt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Select or Write Tutor Remark Before Releasing Result"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/40 text-[#B91C1C] dark:text-red-400 flex items-center justify-center">
                  <MessageSquare size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isAttemptResultReleased(releaseModalAttempt)
                      ? "Update Official Tutor Remark"
                      : "Release Result with Official Tutor Remark"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Candidate: <strong>{releaseModalAttempt.studentName}</strong> ({releaseModalAttempt.className})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReleaseModalAttempt(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  1. Quick-Select a Preset Remark (Optional)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const ex = exams.find((e) => e.id === releaseModalAttempt.examId);
                    const max = computeExamMaxScore(ex, releaseModalAttempt);
                    const pct =
                      typeof releaseModalAttempt.score === "number"
                        ? calculateScorePercentage(releaseModalAttempt.score, max)
                        : 0;
                    setReleaseRemarkInput(getSuggestedTutorRemark(pct));
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 text-[11px] font-bold hover:bg-slate-100 cursor-pointer"
                >
                  <MessageSquare size={12} className="text-[#B91C1C] dark:text-red-400" />
                  Suggest Remark for Score
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                {TUTOR_REMARK_PRESETS.map((preset) => {
                  const selectedPreset = releaseRemarkInput.trim() === preset.text.trim();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setReleaseRemarkInput(preset.text)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                        selectedPreset
                          ? "border-[#1E293B] bg-[#1E293B] text-white dark:border-[#B91C1C] dark:bg-[#B91C1C]"
                          : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  2. Or Type / Customize Your Personal Tutor Remark
                </label>
                <textarea
                  rows={4}
                  value={releaseRemarkInput}
                  onChange={(e) => setReleaseRemarkInput(e.target.value)}
                  placeholder="Write a custom tutor remark or edit a selected preset above. This remark will accompany the student's released result and PDF report..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-xs text-slate-900 dark:text-white focus:border-[#1E293B] dark:focus:border-white focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReleaseModalAttempt(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy === releaseModalAttempt.id + "release"}
                onClick={() =>
                  void manage(releaseModalAttempt, "release", releaseRemarkInput)
                }
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold disabled:opacity-50 cursor-pointer shadow-xs"
              >
                <CheckCircle2 size={14} />
                {actionBusy === releaseModalAttempt.id + "release"
                  ? "Saving & Releasing..."
                  : isAttemptResultReleased(releaseModalAttempt)
                  ? "Save Tutor Remark"
                  : "Release Result & Remark"}
              </button>
            </div>
          </div>
        </div>
      )}

      {examContextMenu.state && !isSchoolUser && (
        <FloatingActionMenu
          coords={examContextMenu.coords}
          items={buildExamContextMenuItems(examContextMenu.state.data)}
          onClose={examContextMenu.close}
          title={examContextMenu.state.data.title || "Assessment Actions"}
        />
      )}

      {pendingStatusAction && !isSchoolUser && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {pendingStatusAction.mode === "close"
                    ? "Close Assessment?"
                    : pendingStatusAction.mode === "reopen"
                      ? "Reopen Assessment?"
                      : "Activate Assessment?"}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                  {pendingStatusAction.exam.title}
                </p>
              </div>
              <button
                type="button"
                disabled={statusSubmitting}
                onClick={() => setPendingStatusAction(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
              {pendingStatusAction.mode === "close"
                ? "Learners will no longer be able to start or submit responses while this assessment is closed. All existing learner submissions, scores, attempts, and assessment history will remain intact and accessible."
                : pendingStatusAction.mode === "reopen"
                  ? "This assessment will become active and available again to eligible learners according to its target school, class, programme, or learner settings. Existing learner submissions, scores, and attempt limits will be preserved."
                  : "This assessment will become active and available to eligible learners according to its target school, class, programme, or learner settings."}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={statusSubmitting}
                onClick={() => setPendingStatusAction(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={statusSubmitting}
                onClick={async () => {
                  setStatusSubmitting(true);
                  try {
                    await handleManualExamStatusChange(
                      pendingStatusAction.exam,
                      pendingStatusAction.nextStatus
                    );
                    setPendingStatusAction(null);
                  } catch {
                    // Error message displayed in banner
                  } finally {
                    setStatusSubmitting(false);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors disabled:opacity-60 ${
                  pendingStatusAction.mode === "close"
                    ? "bg-[#991B1B] hover:bg-[#7F1D1D]"
                    : "bg-emerald-700 hover:bg-emerald-800"
                }`}
              >
                {statusSubmitting
                  ? "Updating..."
                  : pendingStatusAction.mode === "close"
                    ? "Close Assessment"
                    : pendingStatusAction.mode === "reopen"
                      ? "Reopen Assessment"
                      : "Activate Assessment"}
              </button>
            </div>
          </div>
        </div>
      )}

    </main>
  );
}

export function SchoolExaminationOverview() {
  return <ExaminationHistory mode="overview" />;
}
