import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { auth, db, getAllClientDatabases, getDatabaseHeaders } from "../../lib/firebase";
import { doc, getDoc, setDoc, updateDoc, onSnapshot, serverTimestamp } from "firebase/firestore";
import type { CodingLabAssessmentConfig, CodingLabSubmissionRecord } from "../../types/codingLab";
import {
  downloadSubmittedCodingLabSb3,
  loadCodingLabSubmissionForReview,
} from "../../services/codingLab/CodingLabSubmissionService";
const CodingLabEditorHost = lazy(() => import("../../components/coding-lab/CodingLabEditorHost"));
import {
  gradeAnswers,
  resolveAttemptQuestions,
  computeExamMaxScore,
  calculateScorePercentage,
  computeUpdatedAttemptTiming,
  normalizeClassName,
  resolvePartnerSchoolName,
  normalizeDeliveryMode,
  normalizeWorkType,
  getWorkTypeLabels,
  isAttemptResultReleased,
  shouldAutoReleaseAttemptResult,
  resolveAssessmentLayout,
  buildQuestionContextMap,
  hasRichAssessmentLayout,
  mergeExamRecordByPrecedence,
  canPauseAssessmentWorkType,
  generateAttemptOrdering,
  type AssessmentLayout,
} from "../../lib/classes";
import {
  SectionBanner,
  ContentBlockCard,
  ComprehensionPassagePanel,
} from "../../components/assessment/AssessmentContentBlocks";
import {
  buildExamReportViewModel,
  generateExamReportPdf,
} from "../../lib/examReportPdfGenerator";
import { notifyOnClientAssessmentSubmit } from "../../lib/assessmentNotificationHelpers";
import EmbeddedLearningMedia from "../../components/portal/EmbeddedLearningMedia";
import {
  Clock,
  CheckCircle2,
  ArrowLeft,
  Download,
  Award,
  School,
  User,
  ExternalLink,
  Lock,
  Link2,
  Upload,
  FileText,
  Trash2,
  Video,
  Info,
  Check,
  AlertTriangle,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Layers,
  PauseCircle,
  PlayCircle,
  CheckCircle,
  RotateCcw,
  Code2,
} from "lucide-react";

type Q = {
  id: string;
  type: string;
  prompt: string;
  options?: { id: string; text: string }[];
  points: number;
  correctOptionIds?: string[];
  acceptedAnswers?: string[];
  explanation?: string;
  resourceUrl?: string;
  videoUrl?: string;
  submissionMethod?: "both" | "link" | "file" | "text" | "none";
  acceptedFileTypes?: string;
  maxFileSizeMb?: number;
  deliverableInstructions?: string;
};

type StructuredSubmission = {
  textResponse?: string;
  linkUrl?: string;
  fileDataUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
};

type D = {
  attempt: {
    id: string;
    examId: string;
    studentId: string;
    studentName: string;
    className?: string;
    schoolId?: string;
    schoolName?: string;
    status: string;
    startedAt?: unknown;
    deadlineAt?: string | null;
    allocatedDurationMinutes?: number | null;
    isPaused?: boolean;
    pausedAt?: string | null;
    remainingSecondsAtPause?: number | null;
    assessmentLayoutSnapshot?: AssessmentLayout | null;
    questionOrder?: string[];
    questionOrderByGroup?: Record<string, string[]>;
    score?: number;
    maxScore?: number;
    percentage?: number;
    submittedAt?: unknown;
    releasedAt?: unknown;
    resultReleased?: boolean;
    autoGraded?: boolean;
    answers?: Record<string, any>;
    feedback?: string;
    tutorFeedback?: string;
    questionsSnapshot?: Q[];
    questionResults?: {
      questionId: string;
      answer?: any;
      correct?: boolean;
      pointsAwarded?: number;
      maxPoints?: number;
      manualReview?: boolean;
    }[];
    manualMarks?: {
      questionId: string;
      pointsAwarded: number;
      maxPoints: number;
    }[];
  };
  exam: {
    id?: string;
    title: string;
    subject: string;
    workType?: string;
    deliveryMode?: "EXTERNAL_LINK" | "NATIVE" | "CODING_LAB";
    engineVersion?: "game-v2" | "scratch-v1";
    codingLabConfig?: CodingLabAssessmentConfig;
    codingLabGameConfig?: any;
    tutorId?: string;
    externalUrl?: string;
    resourceTitle?: string;
    resourceUrl?: string;
    videoUrl?: string;
    learningVideoUrl?: string;
    deliverables?: string;
    learningResources?: Array<{
      id: string;
      title: string;
      instructions?: string;
      url: string;
      youtubeUrl?: string;
    }>;
    submissionFormat?: string;
    isTaskOnlyAssignment?: boolean;
    schoolId?: string;
    schoolName?: string;
    maxScore?: number;
    instructions?: string;
    hasTimeLimit?: boolean;
    durationMinutes?: number | null;
    limitOneAttempt?: boolean;
    maxAttempts?: number;
    gradingMode?: string;
    releaseGradesPolicy?: string;
    status?: string;
    allowInProgressFinish?: boolean;
    manuallyClosedAt?: unknown;
    manuallyReopenedAt?: unknown;
    assessmentLayout?: AssessmentLayout | null;
    questions?: Q[];
  };
  questions: Q[];
};

function parseStructuredAnswer(raw: any): StructuredSubmission {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as StructuredSubmission;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        return JSON.parse(trimmed) as StructuredSubmission;
      } catch {
        // fall through
      }
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return { linkUrl: trimmed };
    }
    if (trimmed.startsWith("data:")) {
      return { fileDataUrl: trimmed, fileName: "uploaded-file" };
    }
    return { textResponse: raw };
  }
  return {};
}

interface LinkValidationResult {
  hasValue: boolean;
  isValid: boolean;
  isGoogleDrive: boolean;
  normalizedUrl: string;
  errorMessage?: string;
}

function validateSubmissionLink(rawUrl?: string): LinkValidationResult {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return {
      hasValue: false,
      isValid: true,
      isGoogleDrive: false,
      normalizedUrl: "",
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      hasValue: true,
      isValid: false,
      isGoogleDrive: false,
      normalizedUrl: trimmed,
      errorMessage: "URL cannot contain spaces. Please enter a complete https:// link.",
    };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      hasValue: true,
      isValid: false,
      isGoogleDrive: false,
      normalizedUrl: trimmed,
      errorMessage: "URL must begin with https:// or http:// (for example, https://drive.google.com/...).",
    };
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const hasValidHost = host === "localhost" || (host.includes(".") && host.split(".").every((part) => part.length > 0));
    if (!hasValidHost) {
      return {
        hasValue: true,
        isValid: false,
        isGoogleDrive: false,
        normalizedUrl: trimmed,
        errorMessage: "Please enter a valid web address with a domain name (e.g. drive.google.com, scratch.mit.edu).",
      };
    }
    const isGoogleDrive =
      host === "drive.google.com" ||
      host.endsWith(".drive.google.com") ||
      host === "docs.google.com" ||
      host.endsWith(".docs.google.com");
    return {
      hasValue: true,
      isValid: true,
      isGoogleDrive,
      normalizedUrl: parsed.toString(),
    };
  } catch {
    return {
      hasValue: true,
      isValid: false,
      isGoogleDrive: false,
      normalizedUrl: trimmed,
      errorMessage: "Invalid URL format. Please paste a complete, valid web link starting with https://.",
    };
  }
}

export default function StudentExamAttempt() {
  const { attemptId = "" } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<D | null>(null);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [timerInitialized, setTimerInitialized] = useState(false);
  const [autoExpiredBanner, setAutoExpiredBanner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [uploadingQId, setUploadingQId] = useState<string | null>(null);
  const [drivePermissionConfirmed, setDrivePermissionConfirmed] = useState<Record<string, boolean>>({});
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number>(0);
  const [viewMode, setViewMode] = useState<"focused" | "all">("focused");
  const [showReviewModal, setShowReviewModal] = useState<boolean>(false);
  const [retakingBusy, setRetakingBusy] = useState<boolean>(false);
  const [pauseBusy, setPauseBusy] = useState<boolean>(false);

  // Load Exam Attempt Data (Server + Direct Firestore Fallback)
  const loadAttemptData = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (typeof (auth as any).authStateReady === "function") {
        await (auth as any).authStateReady().catch(() => undefined);
      }
      if (!auth.currentUser) throw new Error("Please sign in again.");

      let loadedData: D | null = null;

      // 1. Try server function (skip if server returns an expired attempt with empty questions so client can inspect/auto-heal if premature)
      try {
        const token = await auth.currentUser.getIdToken();
        const url = `/.netlify/functions/examination-attempt?attemptId=${encodeURIComponent(attemptId)}`;
        const res = await fetch(url, {
          method: "GET",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
        });
        if (res.ok) {
          const d = await res.json().catch(() => null);
          if (d && d.attempt && d.attempt.status !== "expired") {
            loadedData = d;
          }
        }
      } catch (err) {
        console.warn("Server exam attempt notice, engaging Firestore resolver:", err);
      }

      // 2. Direct Firestore Fallback across both client databases
      if (!loadedData) {
        const allDbs = getAllClientDatabases();
        let attemptSnap: any = null;
        for (const dbInst of allDbs) {
          const snap = await getDoc(doc(dbInst, "jdiExamAttempts", attemptId)).catch(() => null);
          if (snap?.exists()) {
            if (!attemptSnap || isAttemptResultReleased(snap.data())) {
              attemptSnap = snap;
            }
          }
        }
        if (!attemptSnap?.exists()) throw new Error("Assessment attempt record could not be found.");
        const attemptData: any = { id: attemptSnap.id, ...attemptSnap.data() };

        // Load exam document across all client databases and merge by precedence so rich assessmentLayout is preserved
        let mergedExamData: any = null;
        for (const dbInst of allDbs) {
          const jdiCandidate = await getDoc(doc(dbInst, "jdiExams", attemptData.examId)).catch(
            () => null
          );
          if (jdiCandidate?.exists()) {
            mergedExamData = mergeExamRecordByPrecedence(
              mergedExamData,
              jdiCandidate.data(),
              "jdiExams"
            );
          }
          const schCandidate = await getDoc(doc(dbInst, "schoolExams", attemptData.examId)).catch(
            () => null
          );
          if (schCandidate?.exists()) {
            mergedExamData = mergeExamRecordByPrecedence(
              mergedExamData,
              schCandidate.data(),
              "schoolExams"
            );
          }
        }
        const examData: any = mergedExamData || { title: "Assessment", subject: "General" };

        // Resolve authoritative partner school name
        const effectiveSchoolId = String(attemptData.schoolId || examData.schoolId || "").trim();
        let schoolDocName = "";
        if (effectiveSchoolId && effectiveSchoolId !== "private") {
          const schSnap = await getDoc(doc(db, "schools", effectiveSchoolId)).catch(() => null);
          if (schSnap?.exists()) {
            const s = schSnap.data();
            schoolDocName = s.name || s.schoolName || "";
          }
        }
        const resolvedSchoolName =
          effectiveSchoolId === "private" || !effectiveSchoolId
            ? attemptData.schoolName || "Private Mentorship"
            : resolvePartnerSchoolName(
                schoolDocName,
                attemptData.schoolName,
                examData.schoolName,
                sessionStorage.getItem("schoolName") || ""
              );

        const hasTimeLimit =
          examData.hasTimeLimit !== undefined
            ? Boolean(examData.hasTimeLimit)
            : examData.durationMinutes != null && Number(examData.durationMinutes) > 0;
        const configuredDurationMin = hasTimeLimit
          ? Math.max(1, Number(examData.durationMinutes) || 30)
          : null;
        const limitOneAttempt =
          examData.limitOneAttempt !== undefined
            ? Boolean(examData.limitOneAttempt)
            : Number(examData.maxAttempts || 1) <= 1;
        const maxAttempts = limitOneAttempt
          ? 1
          : Math.max(2, Number(examData.maxAttempts || 10));

        // Self-healing check: if this attempt was prematurely marked "expired" with 0 answers
        // while its duration window from startedAt (or deadlineAt) has not actually elapsed, restore it to in_progress!
        const startedMs =
          typeof attemptData.startedAt?.toDate === "function"
            ? attemptData.startedAt.toDate().getTime()
            : typeof attemptData.startedAt?.toMillis === "function"
            ? attemptData.startedAt.toMillis()
            : attemptData.startedAt
            ? new Date(attemptData.startedAt).getTime()
            : NaN;
        const existingDeadlineMs =
          typeof attemptData.deadlineAt?.toDate === "function"
            ? attemptData.deadlineAt.toDate().getTime()
            : attemptData.deadlineAt
            ? new Date(attemptData.deadlineAt).getTime()
            : NaN;
        const expectedEndMs =
          Number.isFinite(existingDeadlineMs) && existingDeadlineMs > 0
            ? existingDeadlineMs
            : Number.isFinite(startedMs) && startedMs > 0 && configuredDurationMin
            ? startedMs + configuredDurationMin * 60 * 1000
            : NaN;
        const hasNoSubmittedAnswers = Object.keys(attemptData.answers || {}).length === 0;

        if (
          attemptData.status === "expired" &&
          hasNoSubmittedAnswers &&
          ((Number.isFinite(expectedEndMs) && Date.now() < expectedEndMs) || !hasTimeLimit)
        ) {
          const restoredDeadline = hasTimeLimit
            ? new Date(
                Number.isFinite(expectedEndMs) && expectedEndMs > Date.now()
                  ? expectedEndMs
                  : Date.now() + (configuredDurationMin || 15) * 60 * 1000
              ).toISOString()
            : null;
          attemptData.status = "in_progress";
          attemptData.deadlineAt = restoredDeadline;
          attemptData.resultReleased = false;
          for (const dbInst of allDbs) {
            setDoc(
              doc(dbInst, "jdiExamAttempts", attemptId),
              {
                status: "in_progress",
                deadlineAt: restoredDeadline,
                resultReleased: false,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => undefined);
          }
        }

        const rawQuestions: Q[] = resolveAttemptQuestions(examData, attemptData) as Q[];
        const isClosed = attemptData.status !== "in_progress";
        const isReleased = isClosed && isAttemptResultReleased(attemptData, examData);

        const safeQuestions: Q[] = rawQuestions.map((q) => {
          if (!isClosed || !isReleased) {
            const { correctOptionIds, acceptedAnswers, explanation, ...rest } = q;
            return rest as Q;
          }
          return q;
        });

        const maxScore = computeExamMaxScore(examData, attemptData);
        const score = isReleased && typeof attemptData.score === "number" ? attemptData.score : undefined;

        const resolvedAttemptDeadlineIso = (() => {
          if (!hasTimeLimit) return null;
          if (attemptData.deadlineAt) {
            const dMs =
              typeof attemptData.deadlineAt?.toDate === "function"
                ? attemptData.deadlineAt.toDate().getTime()
                : new Date(attemptData.deadlineAt).getTime();
            if (Number.isFinite(dMs) && dMs > 0) {
              return new Date(dMs).toISOString();
            }
          }
          if (attemptData.status === "in_progress") {
            const freshIso = new Date(Date.now() + (configuredDurationMin || 30) * 60000).toISOString();
            for (const dbInst of allDbs) {
              setDoc(
                doc(dbInst, "jdiExamAttempts", attemptId),
                { deadlineAt: freshIso },
                { merge: true }
              ).catch(() => undefined);
            }
            return freshIso;
          }
          return null;
        })();

        loadedData = {
          attempt: {
            ...attemptData,
            score,
            percentage: score !== undefined ? calculateScorePercentage(score, maxScore) : undefined,
            questionResults: isReleased ? attemptData.questionResults : undefined,
            manualMarks: isReleased ? attemptData.manualMarks : undefined,
            feedback: isReleased ? attemptData.feedback || attemptData.tutorFeedback : undefined,
            releasedAt: isReleased
              ? attemptData.releasedAt || attemptData.updatedAt || attemptData.submittedAt || new Date().toISOString()
              : undefined,
            resultReleased: isReleased,
            studentName:
              attemptData.studentName ||
              sessionStorage.getItem("userName") ||
              auth.currentUser.displayName ||
              "Student",
            className:
              normalizeClassName(attemptData.className || sessionStorage.getItem("studentClass") || "") ||
              attemptData.className ||
              "",
            schoolId: effectiveSchoolId,
            schoolName: resolvedSchoolName,
            maxScore,
            deadlineAt: resolvedAttemptDeadlineIso,
            allocatedDurationMinutes:
              Number(attemptData.allocatedDurationMinutes || configuredDurationMin || 0) || null,
            isPaused: Boolean(attemptData.isPaused),
            pausedAt: attemptData.pausedAt || null,
            remainingSecondsAtPause:
              typeof attemptData.remainingSecondsAtPause === "number"
                ? attemptData.remainingSecondsAtPause
                : null,
            assessmentLayoutSnapshot: attemptData.assessmentLayoutSnapshot || null,
          },
          exam: {
            id: attemptData.examId,
            title: examData.title || "Assessment",
            subject: examData.subject || "General",
            workType: normalizeWorkType(examData.workType, examData),
            deliveryMode: normalizeDeliveryMode(examData),
            engineVersion:
              examData.engineVersion === "game-v2" || examData.codingLabGameConfig
                ? "game-v2"
                : "scratch-v1",
            codingLabConfig: examData.codingLabConfig || undefined,
            codingLabGameConfig: examData.codingLabGameConfig || undefined,
            tutorId: String(examData.tutorId || examData.createdBy || ""),
            externalUrl: String(examData.externalUrl || "").trim(),
            resourceTitle: String(examData.resourceTitle || "").trim(),
            resourceUrl: String(examData.resourceUrl || examData.videoUrl || examData.learningVideoUrl || "").trim(),
            videoUrl: String(examData.videoUrl || examData.learningVideoUrl || "").trim(),
            deliverables: String(examData.deliverables || "").trim(),
            learningResources: Array.isArray(examData.learningResources) ? examData.learningResources : [],
            submissionFormat: examData.submissionFormat,
            isTaskOnlyAssignment: Boolean(examData.isTaskOnlyAssignment),
            schoolId: effectiveSchoolId,
            schoolName: resolvedSchoolName,
            maxScore,
            instructions: examData.instructions || examData.description || "",
            hasTimeLimit,
            durationMinutes: configuredDurationMin,
            limitOneAttempt,
            maxAttempts,
            gradingMode: examData.gradingMode || "automatic",
            releaseGradesPolicy: examData.releaseGradesPolicy,
            status: examData.status,
            allowInProgressFinish: examData.allowInProgressFinish,
            manuallyClosedAt: examData.manuallyClosedAt,
            manuallyReopenedAt: examData.manuallyReopenedAt,
            assessmentLayout: examData.assessmentLayout || null,
            questions: isReleased ? rawQuestions : safeQuestions,
          },
          questions: safeQuestions,
        };
      } else {
        const effectiveSchoolId = String(
          loadedData.attempt.schoolId || loadedData.exam.schoolId || ""
        ).trim();
        let resolvedSchoolName =
          effectiveSchoolId === "private" || !effectiveSchoolId
            ? loadedData.attempt.schoolName || "Private Mentorship"
            : resolvePartnerSchoolName(
                loadedData.attempt.schoolName,
                loadedData.exam.schoolName
              );
        if (!resolvedSchoolName && effectiveSchoolId && effectiveSchoolId !== "private") {
          const schSnap = await getDoc(doc(db, "schools", effectiveSchoolId)).catch(() => null);
          if (schSnap?.exists()) {
            const s = schSnap.data();
            resolvedSchoolName = resolvePartnerSchoolName(s.name, s.schoolName);
          }
        }
        loadedData.attempt.schoolName = resolvedSchoolName;
        loadedData.exam.schoolName = resolvedSchoolName;
        loadedData.exam.deliveryMode = normalizeDeliveryMode(loadedData.exam);
      }

      setData(loadedData);
      setAnswers(loadedData.attempt.answers || {});
      const loadedCanPause = canPauseAssessmentWorkType(loadedData.exam.workType);
      const loadedIsPaused = loadedCanPause && Boolean(loadedData.attempt.isPaused) && loadedData.attempt.status === "in_progress";
      const hasActiveDeadline =
        (Boolean(loadedData.attempt.deadlineAt) || loadedIsPaused) &&
        loadedData.exam.hasTimeLimit !== false &&
        (loadedData.exam.hasTimeLimit === true ||
          (loadedData.exam.durationMinutes != null && Number(loadedData.exam.durationMinutes) > 0));
      if (loadedIsPaused) {
        const savedSec =
          typeof loadedData.attempt.remainingSecondsAtPause === "number" &&
          loadedData.attempt.remainingSecondsAtPause >= 0
            ? Math.floor(loadedData.attempt.remainingSecondsAtPause)
            : loadedData.attempt.deadlineAt
            ? Math.max(0, Math.ceil((new Date(loadedData.attempt.deadlineAt).getTime() - Date.now()) / 1000))
            : 0;
        setSeconds(savedSec);
        setTimerInitialized(hasActiveDeadline);
      } else if (hasActiveDeadline && loadedData.attempt.deadlineAt) {
        const remaining = Math.max(
          0,
          Math.ceil((new Date(loadedData.attempt.deadlineAt).getTime() - Date.now()) / 1000)
        );
        setSeconds(remaining);
        setTimerInitialized(true);
        if (remaining <= 0 && loadedData.attempt.status === "in_progress") {
          setAutoExpiredBanner(true);
        }
      } else {
        setSeconds(0);
        setTimerInitialized(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load assessment attempt.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setTimerInitialized(false);
    setAutoExpiredBanner(false);
    void loadAttemptData();
  }, [attemptId]);

  // Countdown timer (runs when a time limit is configured and attempt is active and NOT paused)
  useEffect(() => {
    const isPaused =
      canPauseAssessmentWorkType(data?.exam.workType) && Boolean(data?.attempt.isPaused);
    const hasDeadline =
      Boolean(data?.attempt.deadlineAt) &&
      data?.exam.hasTimeLimit !== false &&
      (data?.exam.hasTimeLimit === true ||
        (data?.exam.durationMinutes != null && Number(data?.exam.durationMinutes) > 0));
    if (
      !data ||
      data.attempt.status !== "in_progress" ||
      isPaused ||
      !hasDeadline ||
      !data.attempt.deadlineAt
    ) {
      return;
    }
    const deadlineIso = data.attempt.deadlineAt;
    const interval = window.setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((new Date(deadlineIso).getTime() - Date.now()) / 1000)
      );
      setSeconds(remaining);
      if (remaining <= 0) {
        setAutoExpiredBanner(true);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [
    data?.attempt.deadlineAt,
    data?.attempt.status,
    data?.attempt.isPaused,
    data?.exam.workType,
    data?.exam.hasTimeLimit,
    data?.exam.durationMinutes,
  ]);

  // Real-time synchronization when a tutor increases or modifies the assessment duration during an active attempt
  useEffect(() => {
    if (!attemptId || !data || data.attempt.status !== "in_progress") return;
    const activeExamId = String(data.exam.id || data.attempt.examId || "").trim();

    const unsubAttempt = onSnapshot(
      doc(db, "jdiExamAttempts", attemptId),
      (snap) => {
        if (!snap.exists()) return;
        const remote = snap.data() || {};
        if (String(remote.status || "") !== "in_progress") return;

        const remoteDeadlineIso =
          typeof remote.deadlineAt?.toDate === "function"
            ? remote.deadlineAt.toDate().toISOString()
            : typeof remote.deadlineAt === "string"
            ? remote.deadlineAt
            : null;
        const remoteAllocated =
          Number(remote.allocatedDurationMinutes || 0) || null;
        const remotePausedRemaining =
          typeof remote.remainingSecondsAtPause === "number"
            ? remote.remainingSecondsAtPause
            : null;

        setData((prev) => {
          if (!prev || prev.attempt.status !== "in_progress") return prev;
          const prevDeadlineMs = prev.attempt.deadlineAt
            ? new Date(prev.attempt.deadlineAt).getTime()
            : NaN;
          const nextDeadlineMs = remoteDeadlineIso
            ? new Date(remoteDeadlineIso).getTime()
            : NaN;
          const deadlineChanged =
            remoteDeadlineIso &&
            remoteDeadlineIso !== prev.attempt.deadlineAt &&
            Number.isFinite(nextDeadlineMs);
          const pausedRemChanged =
            Boolean(prev.attempt.isPaused) &&
            remotePausedRemaining !== null &&
            remotePausedRemaining !== prev.attempt.remainingSecondsAtPause;

          if (!deadlineChanged && !pausedRemChanged) return prev;

          if (pausedRemChanged && remotePausedRemaining !== null) {
            setSeconds(Math.max(0, Math.floor(remotePausedRemaining)));
          } else if (deadlineChanged && Number.isFinite(nextDeadlineMs)) {
            const nextSec = Math.max(0, Math.ceil((nextDeadlineMs - Date.now()) / 1000));
            setSeconds(nextSec);
            if (nextSec > 0) setAutoExpiredBanner(false);
            if (Number.isFinite(prevDeadlineMs) && nextDeadlineMs > prevDeadlineMs + 30000) {
              const addedMins = Math.round((nextDeadlineMs - prevDeadlineMs) / 60000);
              setNotice(
                `Your tutor updated the assessment duration (+${addedMins} minute${
                  addedMins === 1 ? "" : "s"
                } added to your timer).`
              );
            }
          }

          return {
            ...prev,
            attempt: {
              ...prev.attempt,
              ...(remoteDeadlineIso ? { deadlineAt: remoteDeadlineIso } : {}),
              ...(remoteAllocated ? { allocatedDurationMinutes: remoteAllocated } : {}),
              ...(remotePausedRemaining !== null
                ? { remainingSecondsAtPause: remotePausedRemaining }
                : {}),
            },
            exam: {
              ...prev.exam,
              ...(remoteAllocated ? { durationMinutes: remoteAllocated } : {}),
            },
          };
        });
      },
      () => undefined
    );

    let unsubExam: (() => void) | undefined;
    if (activeExamId) {
      unsubExam = onSnapshot(
        doc(db, "jdiExams", activeExamId),
        (examSnap) => {
          if (!examSnap.exists()) return;
          const remoteExam = examSnap.data() || {};
          setData((prev) => {
            if (!prev || prev.attempt.status !== "in_progress") return prev;
            const timing = computeUpdatedAttemptTiming(
              remoteExam,
              prev.attempt,
              prev.attempt.allocatedDurationMinutes || prev.exam.durationMinutes
            );
            const nextLayout = remoteExam.assessmentLayout ?? prev.exam.assessmentLayout ?? null;
            const layoutChanged =
              JSON.stringify(nextLayout) !== JSON.stringify(prev.exam.assessmentLayout ?? null);
            const nextInstructions =
              typeof remoteExam.instructions === "string"
                ? remoteExam.instructions
                : typeof remoteExam.description === "string"
                ? remoteExam.description
                : prev.exam.instructions;
            const nextDeliverables =
              typeof remoteExam.deliverables === "string"
                ? remoteExam.deliverables
                : prev.exam.deliverables;
            const contentChanged =
              layoutChanged ||
              nextInstructions !== prev.exam.instructions ||
              nextDeliverables !== prev.exam.deliverables;

            if (!timing.changed && !contentChanged) return prev;

            if (timing.changed) {
              for (const dbInst of getAllClientDatabases()) {
                setDoc(
                  doc(dbInst, "jdiExamAttempts", attemptId),
                  {
                    deadlineAt: timing.deadlineAt,
                    allocatedDurationMinutes: timing.allocatedDurationMinutes,
                    ...(typeof timing.remainingSecondsAtPause === "number"
                      ? { remainingSecondsAtPause: timing.remainingSecondsAtPause }
                      : {}),
                    updatedAt: serverTimestamp(),
                  },
                  { merge: true }
                ).catch(() => undefined);
              }

              if (prev.attempt.isPaused && typeof timing.remainingSecondsAtPause === "number") {
                setSeconds(Math.max(0, Math.floor(timing.remainingSecondsAtPause)));
              } else if (timing.deadlineAt) {
                const nextSec = Math.max(
                  0,
                  Math.ceil((new Date(timing.deadlineAt).getTime() - Date.now()) / 1000)
                );
                setSeconds(nextSec);
                setTimerInitialized(true);
                if (nextSec > 0) setAutoExpiredBanner(false);
              }

              const delta = Number(timing.durationDeltaMinutes || 0);
              if (delta !== 0) {
                setNotice(
                  `Your tutor updated the assessment duration (${
                    delta > 0 ? `+${delta}` : delta
                  } minute${Math.abs(delta) === 1 ? "" : "s"} ${
                    delta > 0 ? "added to" : "adjusted on"
                  } your timer).`
                );
              }
            }

            return {
              ...prev,
              attempt: timing.changed
                ? {
                    ...prev.attempt,
                    deadlineAt: timing.deadlineAt ?? prev.attempt.deadlineAt,
                    allocatedDurationMinutes:
                      timing.allocatedDurationMinutes ?? prev.attempt.allocatedDurationMinutes,
                    ...(typeof timing.remainingSecondsAtPause === "number"
                      ? { remainingSecondsAtPause: timing.remainingSecondsAtPause }
                      : {}),
                  }
                : prev.attempt,
              exam: {
                ...prev.exam,
                ...(timing.changed
                  ? {
                      durationMinutes:
                        timing.allocatedDurationMinutes ?? prev.exam.durationMinutes,
                    }
                  : {}),
                ...(layoutChanged ? { assessmentLayout: nextLayout } : {}),
                instructions: nextInstructions,
                deliverables: nextDeliverables,
              },
            };
          });
        },
        () => undefined
      );
    }

    return () => {
      unsubAttempt();
      if (unsubExam) unsubExam();
    };
  }, [attemptId, data?.attempt.status, data?.exam.id, data?.attempt.examId]);

  // Explicit Save & Pause / Resume handlers strictly for ASSIGNMENT and ACTIVITY work types
  const handlePauseAttempt = async () => {
    if (!data || pauseBusy || busy) return;
    if (!canPauseAssessmentWorkType(data.exam.workType)) return;
    setPauseBusy(true);
    setError("");
    setNotice("");
    try {
      let serverPayload: any = null;
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/examination-attempt", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
            body: JSON.stringify({ attemptId, action: "pause", answers }),
          });
          if (res.ok) {
            serverPayload = await res.json().catch(() => null);
          } else if (res.status === 403 || res.status === 409) {
            const errJson = await res.json().catch(() => ({}));
            throw new Error(errJson?.error || "This assessment cannot be paused.");
          }
        }
      } catch (err) {
        if (err instanceof Error && /cannot be paused|closed/i.test(err.message)) {
          throw err;
        }
      }

      const nowIso = new Date().toISOString();
      const computedRemaining =
        typeof serverPayload?.remainingSecondsAtPause === "number"
          ? serverPayload.remainingSecondsAtPause
          : data.attempt.deadlineAt
          ? Math.max(
              0,
              Math.ceil((new Date(data.attempt.deadlineAt).getTime() - Date.now()) / 1000)
            )
          : null;

      if (!serverPayload) {
        await Promise.all(
          getAllClientDatabases().map((dbInst) =>
            setDoc(
              doc(dbInst, "jdiExamAttempts", attemptId),
              {
                answers,
                isPaused: true,
                pausedAt: nowIso,
                remainingSecondsAtPause: computedRemaining,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => undefined)
          )
        );
      }

      setData((prev) =>
        prev
          ? {
              ...prev,
              attempt: {
                ...prev.attempt,
                answers,
                isPaused: true,
                pausedAt: serverPayload?.pausedAt || nowIso,
                remainingSecondsAtPause: computedRemaining,
              },
            }
          : prev
      );
      if (typeof computedRemaining === "number") {
        setSeconds(computedRemaining);
      }
      setSaveStatus("saved");
      setNotice("Progress saved and timer paused. You can resume whenever you are ready.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to pause this assessment.");
    } finally {
      setPauseBusy(false);
    }
  };

  const handleResumeAttempt = async () => {
    if (!data || pauseBusy || busy) return;
    if (!canPauseAssessmentWorkType(data.exam.workType)) return;
    setPauseBusy(true);
    setError("");
    setNotice("");
    try {
      let serverPayload: any = null;
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/examination-attempt", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
            body: JSON.stringify({ attemptId, action: "resume" }),
          });
          if (res.ok) {
            serverPayload = await res.json().catch(() => null);
          }
        }
      } catch {}

      const remainingSec =
        typeof data.attempt.remainingSecondsAtPause === "number"
          ? Math.max(0, Math.floor(data.attempt.remainingSecondsAtPause))
          : seconds;
      const resumedDeadline =
        serverPayload?.deadlineAt !== undefined
          ? serverPayload.deadlineAt
          : data.attempt.deadlineAt
          ? new Date(Date.now() + remainingSec * 1000).toISOString()
          : null;

      if (!serverPayload) {
        await Promise.all(
          getAllClientDatabases().map((dbInst) =>
            setDoc(
              doc(dbInst, "jdiExamAttempts", attemptId),
              {
                isPaused: false,
                pausedAt: null,
                remainingSecondsAtPause: null,
                ...(resumedDeadline ? { deadlineAt: resumedDeadline } : {}),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => undefined)
          )
        );
      }

      setData((prev) =>
        prev
          ? {
              ...prev,
              attempt: {
                ...prev.attempt,
                isPaused: false,
                pausedAt: null,
                remainingSecondsAtPause: null,
                deadlineAt: resumedDeadline,
              },
            }
          : prev
      );
      if (resumedDeadline) {
        const nextSec = Math.max(
          0,
          Math.ceil((new Date(resumedDeadline).getTime() - Date.now()) / 1000)
        );
        setSeconds(nextSec);
        setTimerInitialized(true);
      }
      setNotice("Assessment resumed from where you left off.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to resume assessment.");
    } finally {
      setPauseBusy(false);
    }
  };

  // Autosave answers with 2000ms debounce after answer changes (NATIVE exams only)
  useEffect(() => {
    if (!data || data.exam.deliveryMode === "CODING_LAB" || data.attempt.status !== "in_progress" || busy) return;
    const initialSerialized = JSON.stringify(data.attempt.answers || {});
    const currentSerialized = JSON.stringify(answers || {});
    if (currentSerialized === initialSerialized) {
      setSaveStatus("saved");
      return;
    }

    let live = true;
    const answersToSave = answers;
    setSaveStatus("pending");

    const timer = window.setTimeout(() => {
      setSaveStatus("saving");
      const queued = saveQueue.current
        .catch(() => undefined)
        .then(async () => {
          let serverOk = false;
          let closedByTutorError = "";
          try {
            if (auth.currentUser) {
              const token = await auth.currentUser.getIdToken();
              const res = await fetch("/.netlify/functions/examination-attempt", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
                body: JSON.stringify({ attemptId, action: "save", answers: answersToSave }),
              });
              if (res.ok) {
                serverOk = true;
              } else if (res.status === 409) {
                const errJson = await res.json().catch(() => ({}));
                closedByTutorError =
                  errJson?.error || "This assessment has been closed and is no longer accepting responses.";
              }
            }
          } catch {}

          if (closedByTutorError) {
            if (live) {
              setSaveStatus("error");
              setError(closedByTutorError);
            }
            return;
          }

          if (!serverOk) {
            const allDbs = getAllClientDatabases();
            for (const dbInst of allDbs) {
              const examSnap = await getDoc(doc(dbInst, "jdiExams", data.attempt.examId)).catch(
                () => null
              );
              if (examSnap?.exists()) {
                const liveExam = examSnap.data();
                const liveStatus = String(liveExam?.status || "").toLowerCase();
                if (
                  ["completed", "closed", "archived"].includes(liveStatus) &&
                  liveExam?.allowInProgressFinish !== true
                ) {
                  if (live) {
                    setSaveStatus("error");
                    setError("This assessment has been closed and is no longer accepting responses.");
                  }
                  return;
                }
                break;
              }
            }
            await Promise.all(
              allDbs.map((dbInst) =>
                setDoc(
                  doc(dbInst, "jdiExamAttempts", attemptId),
                  {
                    answers: answersToSave,
                    updatedAt: serverTimestamp(),
                    lastHeartbeat: serverTimestamp(),
                    isOnline: true,
                  },
                  { merge: true }
                ).catch(() => undefined)
              )
            );
          }
        });

      saveQueue.current = queued;
      queued
        .then(() => {
          if (live) setSaveStatus("saved");
        })
        .catch(() => {
          if (live) {
            setSaveStatus("error");
            setError("Auto-saving was delayed. Please use 'Save Answers' button.");
          }
        });
    }, 2000);

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [answers, data?.attempt.status, busy]);

  // Live Proctor Heartbeat: writes isOnline: true and lastHeartbeat every 60 seconds while taking exam (NATIVE exams only)
  useEffect(() => {
    if (!data || data.exam.deliveryMode === "CODING_LAB" || data.attempt.status !== "in_progress" || busy || !attemptId) return;

    const ping = () => {
      const attemptRef = doc(db, "jdiExamAttempts", attemptId);
      updateDoc(attemptRef, {
        isOnline: true,
        lastHeartbeat: serverTimestamp(),
      }).catch(() => undefined);
    };

    ping();
    const interval = window.setInterval(ping, 60000);

    const handleBeforeUnload = () => {
      const attemptRef = doc(db, "jdiExamAttempts", attemptId);
      updateDoc(attemptRef, {
        isOnline: false,
        lastHeartbeat: serverTimestamp(),
      }).catch(() => undefined);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      handleBeforeUnload();
    };
  }, [attemptId, data?.attempt.status, busy]);

  // Update structured answer helper (for practical_task, link_submission, file_submission)
  const updateStructuredAnswer = (qId: string, patch: Partial<StructuredSubmission>) => {
    setAnswers((prev) => {
      const current = parseStructuredAnswer(prev[qId]);
      const next = { ...current, ...patch };
      return { ...prev, [qId]: JSON.stringify(next) };
    });
  };

  // Helper to determine if a question has been answered
  const isQuestionAnswered = (q: Q): boolean => {
    if (q.type === "learning_resource") return true;
    const val = answers[q.id];
    if (val === undefined || val === null) return false;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith("{")) {
        const parsed = parseStructuredAnswer(trimmed);
        return Boolean(
          parsed.linkUrl?.trim() || parsed.fileDataUrl?.trim() || parsed.textResponse?.trim()
        );
      }
      return true;
    }
    if (typeof val === "object") {
      return Boolean(val.linkUrl?.trim() || val.fileDataUrl?.trim() || val.textResponse?.trim());
    }
    return true;
  };

  // Handle File Upload Selection
  const handleFileChange = (q: Q, file: File | null) => {
    if (!file) return;
    const maxMb = Number(q.maxFileSizeMb) || 10;
    if (file.size > maxMb * 1024 * 1024) {
      setError(`File "${file.name}" exceeds the ${maxMb}MB size limit.`);
      return;
    }
    setError("");
    setUploadingQId(q.id);

    // If file is <= 1.5MB, encode as Data URL so tutor can preview & download directly from Firestore
    if (file.size <= 1.5 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        updateStructuredAnswer(q.id, {
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type || "application/octet-stream",
          fileDataUrl: typeof reader.result === "string" ? reader.result : "",
        });
        setUploadingQId(null);
        setNotice(`File "${file.name}" attached and ready for submission.`);
      };
      reader.onerror = () => {
        setUploadingQId(null);
        setError("Could not read the selected file. Please try again.");
      };
      reader.readAsDataURL(file);
    } else {
      // For larger files (>1.5MB), store a lightweight downloadable summary Data URL so Firestore document stays within limits
      const summaryText = `Submitted File Deliverable\nFile Name: ${file.name}\nFile Size: ${(
        file.size / 1024
      ).toFixed(1)} KB\nMIME Type: ${file.type || "binary"}\nRecorded At: ${new Date().toISOString()}`;
      const dataUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(summaryText)}`;
      updateStructuredAnswer(q.id, {
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || "application/octet-stream",
        fileDataUrl: dataUrl,
      });
      setUploadingQId(null);
      setNotice(`File "${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) attached.`);
    }
  };

  // Keyboard navigation for focused quiz player (Left/Right arrows when not in an input)
  useEffect(() => {
    if (!data || data.attempt.status !== "in_progress" || viewMode !== "focused") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const tag = (activeEl?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (activeEl?.getAttribute("contenteditable") === "true") return;

      if (e.key === "ArrowRight") {
        if (currentQuestionIndex < data.questions.length - 1) {
          e.preventDefault();
          setCurrentQuestionIndex((prev) => Math.min(data.questions.length - 1, prev + 1));
        }
      } else if (e.key === "ArrowLeft") {
        if (currentQuestionIndex > 0) {
          e.preventDefault();
          setCurrentQuestionIndex((prev) => Math.max(0, prev - 1));
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [data, viewMode, currentQuestionIndex]);

  // Validate all student link submissions before final submit
  const validateAllLinkSubmissions = (): { ok: boolean; errorMsg?: string } => {
    if (!data) return { ok: true };
    for (let idx = 0; idx < data.questions.length; idx++) {
      const q = data.questions[idx];
      const subMethod =
        q.submissionMethod ||
        (q.type === "link_submission" ? "link" : q.type === "file_submission" ? "file" : "both");
      const showLinkInput =
        q.type === "link_submission" ||
        (q.type === "practical_task" && ["both", "link"].includes(subMethod));
      if (!showLinkInput) continue;

      const structured = parseStructuredAnswer(answers[q.id]);
      const linkCheck = validateSubmissionLink(structured.linkUrl);

      if (q.type === "link_submission" && !linkCheck.hasValue) {
        return {
          ok: false,
          errorMsg: `Item ${idx + 1}: Please provide a valid project or deliverable link before submitting.`,
        };
      }

      if (linkCheck.hasValue && !linkCheck.isValid) {
        return {
          ok: false,
          errorMsg: `Item ${idx + 1}: ${linkCheck.errorMessage || "Please enter a valid https:// URL for your link submission."}`,
        };
      }

      if (linkCheck.hasValue && linkCheck.isGoogleDrive && !drivePermissionConfirmed[q.id]) {
        return {
          ok: false,
          errorMsg: `Item ${idx + 1}: You entered a Google Drive / Docs link. Please check the confirmation box verifying that sharing permissions are set to "Anyone with the link can view" before submitting.`,
        };
      }
    }
    return { ok: true };
  };

  const handleInitiateSubmit = () => {
    setError("");
    const check = validateAllLinkSubmissions();
    if (!check.ok) {
      setError(check.errorMsg || "Please review your link submissions before submitting.");
      return;
    }
    setConfirmingSubmit(true);
  };

  // Submit / Expire Examination
  const send = async (action: "save" | "submit" | "expire") => {
    if (busy || !data) return;
    if (action === "submit") {
      const check = validateAllLinkSubmissions();
      if (!check.ok) {
        setError(check.errorMsg || "Please review your link submissions before submitting.");
        setConfirmingSubmit(false);
        return;
      }
    }
    setBusy(true);
    setConfirmingSubmit(false);
    setError("");
    try {
      let serverOk = false;
      let resultData: any = null;

      let serverClosureError = "";
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/examination-attempt", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
            body: JSON.stringify({ attemptId, action, answers }),
          });
          if (res.ok) {
            resultData = await res.json().catch(() => ({}));
            serverOk = true;
          } else if (res.status === 409) {
            const errJson = await res.json().catch(() => ({}));
            serverClosureError =
              errJson?.error || "This assessment has been closed and is no longer accepting responses.";
          }
        }
      } catch (e) {
        console.warn("Server action failed, engaging Firestore grading:", e);
      }

      if (serverClosureError) {
        throw new Error(serverClosureError);
      }

      if (!serverOk) {
        const allDbs = getAllClientDatabases();
        let fullExam: any = data.exam;
        for (const dbInst of allDbs) {
          const examDocSnap = await getDoc(doc(dbInst, "jdiExams", data.attempt.examId)).catch(
            () => null
          );
          if (examDocSnap?.exists()) {
            fullExam = examDocSnap.data();
            break;
          }
        }
        const liveExamStatus = String(fullExam?.status || "").toLowerCase();
        if (
          (action === "save" || action === "submit") &&
          ["completed", "closed", "archived"].includes(liveExamStatus) &&
          fullExam?.allowInProgressFinish !== true
        ) {
          throw new Error("This assessment has been closed and is no longer accepting responses.");
        }

        if (action === "save") {
          await Promise.all(
            allDbs.map((dbInst) =>
              setDoc(
                doc(dbInst, "jdiExamAttempts", attemptId),
                { answers, updatedAt: serverTimestamp() },
                { merge: true }
              ).catch(() => undefined)
            )
          );
          setNotice("Progress saved successfully.");
        } else {
          // Compute grade locally using assessment domain logic
          const attemptQuestions = resolveAttemptQuestions(fullExam, data.attempt);
          const grading = gradeAnswers({ ...fullExam, questions: attemptQuestions }, answers);
          const autoRelease = shouldAutoReleaseAttemptResult(fullExam, grading);
          const finalStatus = autoRelease
            ? "graded"
            : action === "expire"
            ? "expired"
            : "submitted";
          const attemptPatch: Record<string, any> = {
            answers,
            status: finalStatus,
            score: grading.score,
            maxScore: grading.maxScore,
            percentage: grading.percentage,
            autoGraded: grading.autoGraded,
            questionResults: grading.questionResults,
            isOnline: false,
            submittedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (autoRelease) {
            attemptPatch.resultReleased = true;
            attemptPatch.releasedAt = serverTimestamp();
          }

          await Promise.all(
            allDbs.map((dbInst) =>
              setDoc(
                doc(dbInst, "jdiExamAttempts", attemptId),
                attemptPatch,
                { merge: true }
              ).catch(() => undefined)
            )
          );

          void notifyOnClientAssessmentSubmit({
            examId: data.attempt.examId,
            attemptId,
            exam: fullExam || data.exam,
            studentUid: auth.currentUser?.uid || sessionStorage.getItem("userId") || "",
            studentId: data.attempt.studentId || sessionStorage.getItem("studentDocId") || "",
            studentName:
              (data.attempt as any).studentName ||
              sessionStorage.getItem("userName") ||
              sessionStorage.getItem("studentName") ||
              auth.currentUser?.displayName ||
              "Student",
            parentId:
              sessionStorage.getItem("parentId") ||
              sessionStorage.getItem("studentParentId") ||
              null,
            schoolId:
              (data.attempt as any).schoolId ||
              (fullExam as any)?.schoolId ||
              sessionStorage.getItem("schoolId") ||
              null,
            schoolName:
              (data.attempt as any).schoolName ||
              (fullExam as any)?.schoolName ||
              sessionStorage.getItem("schoolName") ||
              null,
            wasExpired: action === "expire",
          });

          setData((prev) => {
            if (!prev) return null;
            const released =
              autoRelease || isAttemptResultReleased(prev.attempt, fullExam || prev.exam);
            return {
              ...prev,
              attempt: {
                ...prev.attempt,
                answers,
                status: finalStatus,
                autoGraded: grading.autoGraded,
                resultReleased: released,
                releasedAt: released
                  ? prev.attempt.releasedAt || new Date().toISOString()
                  : undefined,
                score: released ? grading.score : undefined,
                maxScore: grading.maxScore,
                percentage: released ? grading.percentage : undefined,
                questionResults: released ? (grading.questionResults as any) : undefined,
              },
              exam: {
                ...prev.exam,
                questions: released ? (attemptQuestions as Q[]) : prev.exam.questions,
              },
              questions: released ? (attemptQuestions as Q[]) : prev.questions,
            };
          });

          const currentTypeLabels = getWorkTypeLabels(
            fullExam?.workType || data.exam.workType,
            fullExam || data.exam
          );
          setNotice(
            action === "expire"
              ? `Time expired! Your ${currentTypeLabels.lowerSingular} was automatically submitted.`
              : autoRelease
              ? `Your ${currentTypeLabels.lowerSingular} was submitted and automatically graded!`
              : `Your ${currentTypeLabels.lowerSingular} was submitted successfully!`
          );
        }
      } else {
        if (action === "save") {
          setNotice("Progress saved.");
        } else {
          const currentTypeLabels = getWorkTypeLabels(data.exam.workType, data.exam);
          setData((prev) => {
            if (!prev) return null;
            const released = Boolean(
              resultData?.resultReleased || isAttemptResultReleased(prev.attempt, prev.exam)
            );
            const resolvedQuestions =
              released && Array.isArray(resultData?.questions) && resultData.questions.length > 0
                ? (resultData.questions as Q[])
                : prev.exam.questions;
            return {
              ...prev,
              attempt: {
                ...prev.attempt,
                answers,
                status: released ? "graded" : action === "expire" ? "expired" : "submitted",
                resultReleased: released,
                releasedAt:
                  resultData?.releasedAt ||
                  (released ? prev.attempt.releasedAt || new Date().toISOString() : undefined),
                score: released ? (resultData?.score ?? prev.attempt.score) : undefined,
                maxScore: resultData?.maxScore ?? prev.attempt.maxScore,
                percentage: released
                  ? (resultData?.percentage ?? prev.attempt.percentage)
                  : undefined,
                questionResults: released
                  ? (resultData?.questionResults ?? prev.attempt.questionResults)
                  : undefined,
              },
              exam: {
                ...prev.exam,
                questions: resolvedQuestions,
              },
              questions: resolvedQuestions || prev.questions,
            };
          });
          setNotice(
            action === "expire"
              ? `Time expired. ${currentTypeLabels.singular} attempt closed.`
              : resultData?.resultReleased
              ? `Your ${currentTypeLabels.lowerSingular} was submitted and automatically graded!`
              : `Your ${currentTypeLabels.lowerSingular} was submitted.`
          );
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };

  // Auto-expire when timer hits 00:00 (NATIVE exams ONLY — Coding Lab handles timer expiry via its own isolated workflow)
  useEffect(() => {
    if (data?.exam.deliveryMode === "CODING_LAB") return;
    const hasDeadline =
      Boolean(data?.attempt.deadlineAt) &&
      data?.exam.hasTimeLimit !== false &&
      (data?.exam.hasTimeLimit === true ||
        (data?.exam.durationMinutes != null && Number(data?.exam.durationMinutes) > 0));
    if (
      hasDeadline &&
      timerInitialized &&
      seconds <= 0 &&
      data?.attempt.status === "in_progress" &&
      !busy
    ) {
      const deadlineMs = data?.attempt.deadlineAt
        ? new Date(data.attempt.deadlineAt).getTime()
        : Number.POSITIVE_INFINITY;
      if (Number.isFinite(deadlineMs) && Date.now() >= deadlineMs) {
        setAutoExpiredBanner(true);
        void send("expire");
      }
    }
  }, [
    seconds,
    timerInitialized,
    data?.attempt.status,
    data?.attempt.deadlineAt,
    data?.exam.deliveryMode,
    data?.exam.hasTimeLimit,
    data?.exam.durationMinutes,
    busy,
  ]);

  // Redirect active Coding Lab attempts to the dedicated full-screen workspace outside PortalLayout
  useEffect(() => {
    if (
      data?.exam.deliveryMode === "CODING_LAB" &&
      data.attempt.status === "in_progress" &&
      attemptId
    ) {
      nav(`/coding-lab/assessment/${encodeURIComponent(attemptId)}`, { replace: true });
    }
  }, [data?.exam.deliveryMode, data?.attempt.status, attemptId, nav]);

  // Start a fresh Retake Attempt when limitOneAttempt is unchecked (or after premature empty expiry)
  const handleRetakeAssessment = async () => {
    if (!data || retakingBusy) return;
    setRetakingBusy(true);
    setError("");
    try {
      const targetExamId = String(data.exam.id || data.attempt.examId || "").trim();
      if (!targetExamId) throw new Error("Assessment ID could not be resolved for retake.");

      let createdAttemptId = "";
      let resolvedDeliveryMode = normalizeDeliveryMode(data.exam.deliveryMode, data.exam);

      // 1. Try server function first so jdiAttemptLimits and activeAttemptId stay synchronized
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch("/.netlify/functions/examination-passcode", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
            body: JSON.stringify({ examId: targetExamId, passcode: "", retake: true }),
          });
          if (res.ok) {
            const payload = await res.json().catch(() => ({}));
            if (payload?.attemptId) {
              createdAttemptId = String(payload.attemptId);
              if (payload.deliveryMode) {
                resolvedDeliveryMode = normalizeDeliveryMode(payload.deliveryMode, data.exam);
              }
            }
          }
        }
      } catch (err) {
        console.warn("Server retake endpoint note, falling back to direct Firestore attempt creation:", err);
      }

      // 2. Direct Firestore fallback when server function is unavailable
      if (!createdAttemptId) {
        const allDbs = getAllClientDatabases();
        let freshExamData: any = null;
        for (const dbInst of allDbs) {
          const snap = await getDoc(doc(dbInst, "jdiExams", targetExamId)).catch(() => null);
          if (snap?.exists()) {
            freshExamData = mergeExamRecordByPrecedence(freshExamData, snap.data(), "jdiExams");
          }
          const schSnap = await getDoc(doc(dbInst, "schoolExams", targetExamId)).catch(() => null);
          if (schSnap?.exists()) {
            freshExamData = mergeExamRecordByPrecedence(freshExamData, schSnap.data(), "schoolExams");
          }
        }

        const sourceExam = freshExamData || data.exam;
        resolvedDeliveryMode = normalizeDeliveryMode(sourceExam.deliveryMode, sourceExam);
        const examHasTimeLimit =
          sourceExam.hasTimeLimit !== undefined
            ? Boolean(sourceExam.hasTimeLimit)
            : sourceExam.durationMinutes != null && Number(sourceExam.durationMinutes) > 0;
        const durationMin = examHasTimeLimit
          ? Math.max(1, Number(sourceExam.durationMinutes || data.exam.durationMinutes) || 30)
          : 0;
        const freshDeadlineAt =
          durationMin > 0
            ? new Date(Date.now() + durationMin * 60 * 1000).toISOString()
            : null;
        const newAttemptId = `att_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        const questionsSnapshot =
          Array.isArray(sourceExam.questions) && sourceExam.questions.length > 0
            ? sourceExam.questions
            : Array.isArray(data.attempt.questionsSnapshot) && data.attempt.questionsSnapshot.length > 0
            ? data.attempt.questionsSnapshot
            : data.questions;
        const ordering = generateAttemptOrdering(sourceExam, questionsSnapshot);
        const computedMax = computeExamMaxScore(sourceExam) || data.exam.maxScore || data.attempt.maxScore || 100;

        const retakePayload = {
          id: newAttemptId,
          examId: targetExamId,
          examTitle: sourceExam.title || data.exam.title,
          subject: sourceExam.subject || data.exam.subject,
          deliveryMode: resolvedDeliveryMode,
          studentUid: auth.currentUser?.uid || data.attempt.studentId,
          studentId: data.attempt.studentId || auth.currentUser?.uid || "student",
          studentName: data.attempt.studentName || "Student",
          className: data.attempt.className || "General",
          schoolId: data.attempt.schoolId || data.exam.schoolId || null,
          schoolName: data.attempt.schoolName || data.exam.schoolName || "",
          maxScore: computedMax,
          questionsSnapshot,
          questionOrder: ordering.questionOrder,
          optionOrderMap: ordering.optionOrderMap,
          assessmentLayoutSnapshot: ordering.assessmentLayoutSnapshot,
          questionOrderByGroup: ordering.questionOrderByGroup,
          status: "in_progress",
          isPaused: false,
          answers: {},
          startedAt: serverTimestamp(),
          deadlineAt: freshDeadlineAt,
          allocatedDurationMinutes: durationMin > 0 ? durationMin : null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await Promise.all(
          allDbs.map((dbInst) =>
            setDoc(doc(dbInst, "jdiExamAttempts", newAttemptId), retakePayload).catch(() => undefined)
          )
        );

        createdAttemptId = newAttemptId;
      }

      const targetUrl =
        resolvedDeliveryMode === "CODING_LAB"
          ? `/coding-lab/assessment/${encodeURIComponent(createdAttemptId)}`
          : `/portal/student/exams/${encodeURIComponent(createdAttemptId)}`;
      nav(targetUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start retake attempt.");
    } finally {
      setRetakingBusy(false);
    }
  };

  // Download PDF Report
  const handleDownloadReport = async () => {
    if (!data) return;
    if (!isAttemptResultReleased(data.attempt, data.exam)) {
      setError(
        "Assessment results have not been released by your tutor yet. Printing is disabled until results are released."
      );
      return;
    }
    setDownloadingPdf(true);
    try {
      const bytes = await generateExamReportPdf(
        {
          ...data.attempt,
          answers: data.attempt.answers || answers,
          questions: data.exam.questions || data.questions,
        },
        {
          id: data.exam.id,
          title: data.exam.title,
          subject: data.exam.subject,
          schoolId: data.exam.schoolId || data.attempt.schoolId,
          schoolName: data.exam.schoolName || data.attempt.schoolName,
          maxScore: data.exam.maxScore || data.attempt.maxScore,
          durationMinutes: data.exam.durationMinutes,
          questions: data.exam.questions || data.questions,
        }
      );
      const url = URL.createObjectURL(new Blob([bytes as any], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `JDI-Result-${(data.attempt.studentName || "Student").replace(
        /[^a-z0-9]+/gi,
        "-"
      )}-${data.attempt.id.slice(-6)}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not generate report PDF. Please try again.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (!data) {
    return (
      <main className="mx-auto max-w-4xl p-6 sm:p-8 text-center">
        <p className="text-slate-600 dark:text-slate-300 font-semibold">
          {error || "Loading assessment session…"}
        </p>
      </main>
    );
  }

  const typeLabels = getWorkTypeLabels(data.exam.workType, data.exam);

  // Handle External Link Assessment if opened via attempt route
  if (data.exam.deliveryMode === "EXTERNAL_LINK" && data.exam.externalUrl) {
    return (
      <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200">
            <ExternalLink size={28} />
          </div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
            {typeLabels.singular}
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            {data.exam.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-lg mx-auto">
            {data.exam.instructions ||
              `This ${typeLabels.lowerSingular} is hosted externally. Click the button below to launch your ${typeLabels.lowerSingular}.`}
          </p>
          {data.exam.resourceUrl && (
            <div className="text-left pt-2">
              <EmbeddedLearningMedia
                url={data.exam.resourceUrl}
                title={data.exam.resourceTitle || "Reference Learning Resource"}
                hideExternalLink={true}
              />
            </div>
          )}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <a
              href={data.exam.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 py-3 text-sm font-bold text-white hover:bg-red-800 shadow-sm"
            >
              Open {typeLabels.singular}
              <ExternalLink size={16} />
            </a>
            <button
              type="button"
              onClick={() => nav("/portal/student/exams")}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ArrowLeft size={16} />
              Return to Assessments
            </button>
          </div>
        </section>
      </main>
    );
  }

  // Handle Integrated Coding Lab Assessment Workspace
  if (data.exam.deliveryMode === "CODING_LAB") {
    const isCodingClosed = data.attempt.status !== "in_progress";
    const codingReleased = isAttemptResultReleased(data.attempt, data.exam);
    const isGameV2Attempt =
      data.exam.engineVersion === "game-v2" || Boolean(data.exam.codingLabGameConfig);

    if (!isCodingClosed) {
      if (isGameV2Attempt) {
        return (
          <main className="mx-auto max-w-2xl p-6 sm:p-10">
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-2xl bg-[#1E293B] text-white flex items-center justify-center">
                <Code2 size={24} />
              </div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {data.exam.title}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                This assessment runs inside the interactive 3D Coding Lab workspace.
              </p>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => nav(`/coding-lab/assessment/${attemptId}`)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-6 py-3 text-sm font-bold text-white cursor-pointer"
                >
                  Open 3D Coding Lab Workspace
                </button>
                <button
                  type="button"
                  onClick={() => nav("/portal/student/exams")}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Back to Assessments
                </button>
              </div>
            </section>
          </main>
        );
      }

      return (
        <Suspense
          fallback={
            <div className="flex min-h-[70vh] items-center justify-center text-sm font-semibold text-slate-600 dark:text-slate-300">
              Loading Coding Lab workspace...
            </div>
          }
        >
          <CodingLabEditorHost
            mode="assessment"
            assessmentContext={{
              assessmentId: data.exam.id || data.attempt.examId,
              attemptId: attemptId || "",
              ownerUid: auth.currentUser?.uid || sessionStorage.getItem("userId") || "",
              learnerName:
                data.attempt.studentName ||
                sessionStorage.getItem("userName") ||
                auth.currentUser?.displayName ||
                "Student",
              schoolId: data.attempt.schoolId || data.exam.schoolId || "",
              tutorId: data.exam.tutorId || "",
              title: data.exam.title,
              subject: data.exam.subject,
              instructions: data.exam.instructions,
              maxScore: data.exam.maxScore || data.attempt.maxScore || 20,
              durationMinutes: data.exam.durationMinutes ?? null,
              deadlineAt: data.attempt.deadlineAt ?? null,
              releaseGradesPolicy: data.exam.releaseGradesPolicy,
              codingConfig: data.exam.codingLabConfig,
            }}
            exitLabel="Back to Assessments"
            onExit={() => nav("/portal/student/exams")}
            onSubmitted={(submission: CodingLabSubmissionRecord) => {
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      attempt: {
                        ...prev.attempt,
                        status: submission.gradingStatus === "graded" ? "graded" : "submitted",
                        submittedAt: submission.submittedAt,
                        score: (submission.finalScore ?? submission.automaticScore) ?? undefined,
                        maxScore: submission.maxScore,
                        percentage: submission.percentage ?? undefined,
                        resultReleased: submission.resultReleased,
                        releasedAt: submission.releasedAt ?? undefined,
                        feedback: submission.tutorFeedback,
                      },
                    }
                  : prev
              );
            }}
          />
        </Suspense>
      );
    }

    return (
      <CodingLabSubmittedView
        attemptId={attemptId || ""}
        data={data}
        isReleased={codingReleased}
        onBack={() => nav("/portal/student/exams")}
      />
    );
  }

  const allowPause = canPauseAssessmentWorkType(data.exam.workType);
  const isPausedAttempt =
    allowPause && Boolean(data.attempt.isPaused) && data.attempt.status === "in_progress";
  const hasTimeLimit =
    (Boolean(data.attempt.deadlineAt) ||
      (isPausedAttempt && typeof data.attempt.remainingSecondsAtPause === "number")) &&
    data.exam.hasTimeLimit !== false &&
    (data.exam.hasTimeLimit === true ||
      (data.exam.durationMinutes != null && Number(data.exam.durationMinutes) > 0));
  const isTimeUp = hasTimeLimit && !isPausedAttempt && timerInitialized && seconds <= 0;
  const isExpiredAttempt =
    hasTimeLimit &&
    !isPausedAttempt &&
    (data.attempt.status === "expired" ||
      autoExpiredBanner ||
      (data.attempt.status === "in_progress" && isTimeUp));
  const closed = data.attempt.status !== "in_progress" || isTimeUp;
  const isReleased = isAttemptResultReleased(data.attempt, data.exam);
  const answerableQuestions = data.questions.filter((q) => q.type !== "learning_resource");
  const answeredCount = answerableQuestions.filter((q) => {
    const val = answers[q.id];
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === "string" && val.trim().startsWith("{")) {
      const parsed = parseStructuredAnswer(val);
      return Boolean(
        parsed.linkUrl?.trim() || parsed.fileDataUrl?.trim() || parsed.textResponse?.trim()
      );
    }
    return val !== undefined && val !== null && String(val).trim() !== "";
  }).length;

  // Resolve structured assessment layout (sections, content blocks, comprehension passages)
  const resolvedLayout = resolveAssessmentLayout(
    {
      assessmentLayoutSnapshot: data.attempt.assessmentLayoutSnapshot,
      assessmentLayout: data.exam.assessmentLayout,
      questionOrder: data.attempt.questionOrder,
      questionOrderByGroup: data.attempt.questionOrderByGroup,
    },
    data.questions
  );
  const questionContextMap = buildQuestionContextMap(resolvedLayout);
  const showViewModeToggle =
    data.questions.length > 1 || hasRichAssessmentLayout(resolvedLayout);

  // Detect if this is a single Practical Task / Deliverable without conventional Q&A list
  const isSingleDeliverableTask =
    Boolean(data.exam.isTaskOnlyAssignment) ||
    (data.questions.length === 1 &&
      ["practical_task", "link_submission", "file_submission", "learning_resource"].includes(
        data.questions[0]?.type
      ));

  const isCriticalTime = hasTimeLimit && !closed && !isPausedAttempt && seconds > 0 && seconds <= 60;
  const isLowTime = hasTimeLimit && !closed && !isPausedAttempt && seconds > 0 && seconds <= 300;
  const safeSeconds = isExpiredAttempt || closed ? 0 : Math.max(0, seconds);
  const formattedTime = `${Math.floor(safeSeconds / 60).toString().padStart(2, "0")}:${String(
    safeSeconds % 60
  ).padStart(2, "0")}`;

  const fullSubmissionVm = closed
    ? buildExamReportViewModel(
        {
          ...data.attempt,
          answers: data.attempt.answers || answers,
          questions: data.exam.questions || data.questions,
        },
        {
          id: data.exam.id,
          title: data.exam.title,
          subject: data.exam.subject,
          workType: data.exam.workType,
          schoolName: data.exam.schoolName || data.attempt.schoolName,
          maxScore: data.exam.maxScore || data.attempt.maxScore,
          durationMinutes: data.exam.durationMinutes,
          questions: data.exam.questions || data.questions,
        }
      )
    : null;

  const reportVm = isReleased ? fullSubmissionVm : null;

  const examResourceUrl =
    data.exam.resourceUrl || data.exam.videoUrl || data.exam.learningVideoUrl || "";
  const isPrivateStudentReport =
    !data.attempt.schoolId ||
    data.attempt.schoolId === "private" ||
    (reportVm?.schoolName || "").toLowerCase().includes("private");

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      {/* COMPACT PERSISTENT FLOATING TOP-RIGHT COUNTDOWN TIMER */}
      {hasTimeLimit && !closed && !isPausedAttempt && (
        <div
          role="timer"
          aria-live="off"
          aria-label={`Time remaining ${formattedTime}`}
          className={`fixed top-3 right-3 sm:top-4 sm:right-5 z-40 rounded-xl border px-3.5 py-2 shadow-md backdrop-blur-md transition-colors ${
            isCriticalTime
              ? "border-red-300 dark:border-red-800 bg-red-50/95 dark:bg-red-950/90 text-[#B91C1C] dark:text-red-200"
              : isLowTime
              ? "border-amber-300 dark:border-amber-800 bg-amber-50/95 dark:bg-amber-950/90 text-amber-900 dark:text-amber-200"
              : "border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-[#161B22]/95 text-slate-900 dark:text-slate-100"
          }`}
          style={{
            top: "max(0.75rem, env(safe-area-inset-top))",
            right: "max(0.75rem, env(safe-area-inset-right))",
          }}
        >
          <div className="flex items-center gap-2">
            <Clock
              size={15}
              className={
                isCriticalTime
                  ? "text-[#B91C1C] dark:text-red-400 shrink-0"
                  : isLowTime
                  ? "text-amber-600 dark:text-amber-400 shrink-0"
                  : "text-slate-500 dark:text-slate-400 shrink-0"
              }
            />
            <div className="leading-none">
              <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                {isCriticalTime ? "Final minute" : isLowTime ? "Low time" : "Time left"}
              </span>
              <span className="font-mono text-sm sm:text-base font-bold tabular-nums">
                {formattedTime}
              </span>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 md:py-10">
        {/* NATURALLY SCROLLING CLEAN ACADEMIC ASSESSMENT HEADER */}
        <header
          aria-label={`${typeLabels.singular} overview`}
          className={`space-y-4 border-b border-slate-200 dark:border-slate-800 pb-5 ${
            hasTimeLimit && !closed && !isPausedAttempt ? "pr-28 sm:pr-36" : ""
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => nav("/portal/student/exams")}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <ArrowLeft size={15} />
              <span>Assessments</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {allowPause && !closed && !isPausedAttempt && (
                <button
                  type="button"
                  disabled={pauseBusy || busy}
                  onClick={() => void handlePauseAttempt()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B22] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                >
                  <PauseCircle size={14} className="text-slate-500 dark:text-slate-400" />
                  <span>{pauseBusy ? "Pausing…" : "Save & Pause"}</span>
                </button>
              )}

              {!closed && !isPausedAttempt && showViewModeToggle && !isSingleDeliverableTask && (
                <div
                  role="group"
                  aria-label="Assessment viewing mode"
                  className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode("focused")}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      viewMode === "focused"
                        ? "bg-white dark:bg-[#161B22] text-slate-900 dark:text-white shadow-2xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <Layers size={13} />
                    <span>One at a time</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("all")}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      viewMode === "all"
                        ? "bg-white dark:bg-[#161B22] text-slate-900 dark:text-white shadow-2xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <List size={13} />
                    <span>All questions</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span className="text-[#B91C1C] dark:text-red-400">{typeLabels.singular}</span>
              <span aria-hidden="true">·</span>
              <span>{data.exam.subject}</span>
              {!closed && answerableQuestions.length > 0 && !isSingleDeliverableTask && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-slate-700 dark:text-slate-300">
                    {answeredCount} of {answerableQuestions.length} answered
                  </span>
                </>
              )}
              {isPausedAttempt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 dark:text-amber-400">Paused</span>
                </>
              )}
              {closed && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize text-slate-700 dark:text-slate-300">
                    {isReleased ? "Result Released" : data.attempt.status}
                  </span>
                </>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl md:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight leading-snug break-words">
              {data.exam.title}
            </h1>
          </div>
        </header>

      {isExpiredAttempt && (
        <div
          role="alert"
          className="rounded-2xl bg-red-50 dark:bg-red-950/60 p-4 sm:p-5 text-xs sm:text-sm text-red-900 dark:text-red-100 border border-red-200 dark:border-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-red-950 dark:text-white">
                Assessment Automatically Closed — Time Expired (00:00)
              </p>
              <p className="text-red-800 dark:text-red-200 leading-relaxed">
                Your allocated time for this {typeLabels.lowerSingular} reached{" "}
                <span className="font-mono font-bold">00:00</span>. Your attempt and all saved answers
                have been automatically submitted and locked for grading.
              </p>
            </div>
          </div>
          {(data.exam.limitOneAttempt === false ||
            Number(data.exam.maxAttempts || 1) > 1 ||
            Object.keys(data.attempt.answers || {}).length === 0) && (
            <button
              type="button"
              disabled={retakingBusy}
              onClick={() => void handleRetakeAssessment()}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
            >
              <RotateCcw size={15} />
              {retakingBusy ? "Starting Retake…" : `Retake ${typeLabels.singular}`}
            </button>
          )}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 dark:bg-red-950/50 p-4 text-xs sm:text-sm font-semibold text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl bg-slate-100 dark:bg-slate-800/80 p-4 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700"
        >
          {notice}
        </p>
      )}

      {/* CLOSED / SUBMITTED RESULT VIEW */}
      {closed ? (
        <section className="space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 md:p-8 shadow-sm">
          {reportVm ? (
            <>
              {/* UNIFIED OFFICIAL REPORT HEADER */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                    <CheckCircle2 size={14} /> Official Released Performance Report
                  </p>
                  <h2 className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white break-words">
                    {reportVm.examTitle}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                    {reportVm.examSubject} · Released {reportVm.releasedAtText}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                  {(data.exam.limitOneAttempt === false ||
                    Number(data.exam.maxAttempts || 1) > 1) && (
                    <button
                      type="button"
                      disabled={retakingBusy}
                      onClick={() => void handleRetakeAssessment()}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-2.5 text-xs sm:text-sm font-bold text-white disabled:opacity-50 cursor-pointer shadow-xs"
                    >
                      <RotateCcw size={16} />
                      {retakingBusy ? "Starting Retake…" : `Retake ${typeLabels.singular}`}
                    </button>
                  )}
                  <button
                    onClick={handleDownloadReport}
                    disabled={downloadingPdf}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] dark:bg-slate-800 px-5 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-[#0F172A] dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Download size={16} />
                    {downloadingPdf ? "Generating PDF…" : "Download Official Result PDF"}
                  </button>
                  <button
                    onClick={() => nav("/portal/student/exams")}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <ArrowLeft size={16} />
                    Return to Assessments
                  </button>
                </div>
              </div>

              {/* CANDIDATE & PARTNER SCHOOL METADATA */}
              <div className="grid gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:grid-cols-3">
                <div className="flex items-start gap-3">
                  <User className="mt-0.5 text-[#1E293B] dark:text-slate-300 shrink-0" size={18} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Candidate
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white break-words">
                      {reportVm.studentName}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Class: {reportVm.studentClass}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <School className="mt-0.5 text-[#1E293B] dark:text-slate-300 shrink-0" size={18} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {isPrivateStudentReport ? "Enrolment Category" : "Partner School"}
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white break-words">
                      {isPrivateStudentReport
                        ? "Private Mentorship (Jaystarbliss Studios)"
                        : reportVm.schoolName}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Submitted: {reportVm.submittedAtText}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Award className="mt-0.5 text-[#B91C1C] dark:text-red-400 shrink-0" size={18} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Evaluation Mode
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {reportVm.evaluationMode}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                      Ref: {reportVm.attemptId.slice(-8)}
                    </p>
                  </div>
                </div>
              </div>

              {/* SCORE & GRADE SUMMARY DIVIDED STRIP */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
                <div className="p-4 text-center">
                  <span className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Score Obtained
                  </span>
                  <span className="mt-1 block text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                    {reportVm.rawScore} / {reportVm.maxScore}
                  </span>
                </div>
                <div className="p-4 text-center">
                  <span className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Percentage
                  </span>
                  <span className="mt-1 block text-xl sm:text-2xl font-black text-[#B91C1C] dark:text-red-400 tabular-nums">
                    {reportVm.percentage}%
                  </span>
                </div>
                <div className="p-4 text-center col-span-2">
                  <span className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Assessment Grade &amp; Standing
                  </span>
                  <span className="mt-1 block text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                    {reportVm.grade}
                  </span>
                </div>
              </div>

              {/* EXAMINER FEEDBACK */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Examiner Remarks &amp; Academic Feedback
                </p>
                <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200 break-words">
                  {reportVm.feedbackText}
                </p>
              </div>

              {/* QUESTION-BY-QUESTION BREAKDOWN */}
              {reportVm.questionRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      Submission &amp; Question Review ({reportVm.questionRows.length})
                    </h3>
                    <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      Total Marks: {reportVm.maxScore}
                    </span>
                  </div>

                  {/* MOBILE CARDS FOR QUESTION REVIEW */}
                  <div className="space-y-3 md:hidden">
                    {reportVm.questionRows.map((row) => (
                      <div
                        key={row.questionId}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">
                            Q{row.index}. {row.prompt}
                          </span>
                          <span
                            className={`shrink-0 text-[11px] font-bold tabular-nums uppercase tracking-wide ${
                              row.status === "PASS"
                                ? "text-[#1E293B] dark:text-white"
                                : row.status === "PART"
                                ? "text-slate-600 dark:text-slate-300"
                                : "text-[#B91C1C] dark:text-red-400"
                            }`}
                          >
                            {row.pointsAwarded}/{row.maxPoints} · {row.status}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-1 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                          <p>
                            <span className="font-semibold text-slate-500 dark:text-slate-400">
                              Your Submission:{" "}
                            </span>
                            <span
                              className={`font-semibold ${
                                row.isCorrect
                                  ? "text-[#1E293B] dark:text-white"
                                  : "text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              {row.studentAnswerText}
                            </span>
                          </p>
                          <p>
                            <span className="font-semibold text-slate-500 dark:text-slate-400">
                              Official Key:{" "}
                            </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {row.officialAnswerText}
                            </span>
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* DESKTOP TABLE FOR QUESTION REVIEW */}
                  <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="bg-[#1E293B] text-white text-xs uppercase">
                        <tr>
                          <th className="p-3 w-10 text-center">#</th>
                          <th className="p-3">Question / Task</th>
                          <th className="p-3">Your Submission</th>
                          <th className="p-3">Official Answer Key</th>
                          <th className="p-3 text-center">Marks</th>
                          <th className="p-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {reportVm.questionRows.map((row) => (
                          <tr
                            key={row.questionId}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                          >
                            <td className="p-3 text-center font-bold tabular-nums text-slate-700 dark:text-slate-300">
                              {row.index}
                            </td>
                            <td className="p-3 font-medium text-slate-900 dark:text-white">
                              {row.prompt}
                            </td>
                            <td
                              className={`p-3 font-semibold ${
                                row.isCorrect
                                  ? "text-[#1E293B] dark:text-white"
                                  : "text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              {row.studentAnswerText}
                            </td>
                            <td className="p-3 text-slate-700 dark:text-slate-300">
                              {row.officialAnswerText}
                            </td>
                            <td className="p-3 text-center font-bold tabular-nums text-slate-900 dark:text-white">
                              {row.pointsAwarded} / {row.maxPoints}
                            </td>
                            <td className="p-3 text-center">
                              <span
                                className={`text-[11px] font-bold uppercase tracking-wider ${
                                  row.status === "PASS"
                                    ? "text-[#1E293B] dark:text-white"
                                    : row.status === "PART"
                                    ? "text-slate-600 dark:text-slate-300"
                                    : "text-[#B91C1C] dark:text-red-400"
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-6 space-y-4">
              {isExpiredAttempt ? (
                <Clock size={48} className="mx-auto text-[#B91C1C] dark:text-red-400" />
              ) : (
                <CheckCircle2 size={48} className="mx-auto text-[#1E293B] dark:text-slate-200" />
              )}
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  {isExpiredAttempt
                    ? `${typeLabels.singular} Automatically Closed — Time Expired`
                    : `${typeLabels.singular} Submitted Successfully`}
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  {isExpiredAttempt
                    ? `Your allocated time reached 00:00. Your ${typeLabels.lowerSingular} attempt was automatically submitted and recorded in the central academic ledger.`
                    : `Your ${typeLabels.lowerSingular} submission has been securely recorded in the central academic ledger.`}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 max-w-md mx-auto text-xs text-slate-800 dark:text-slate-200 space-y-1">
                <p className="font-bold flex items-center justify-center gap-1.5 text-slate-900 dark:text-white">
                  <Lock size={14} className="shrink-0 text-[#B91C1C] dark:text-red-400" />
                  Awaiting Tutor Review &amp; Result Release
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  Official scores, tutor remarks, and your printable performance report remain locked
                  until your tutor reviews and releases the results.
                </p>
              </div>
              <div className="pt-2 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3">
                {(data.exam.limitOneAttempt === false ||
                  Number(data.exam.maxAttempts || 1) > 1) && (
                  <button
                    type="button"
                    disabled={retakingBusy}
                    onClick={() => void handleRetakeAssessment()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-3 text-xs sm:text-sm font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={16} />
                    {retakingBusy ? "Starting Retake…" : `Retake ${typeLabels.singular}`}
                  </button>
                )}
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="Printing is disabled until your tutor releases the result."
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-200 dark:bg-slate-800 px-5 py-3 text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400 opacity-60 cursor-not-allowed"
                >
                  <Lock size={16} />
                  Print Official Result PDF (Awaiting Tutor Release)
                </button>
                <button
                  onClick={() => nav("/portal/student/exams")}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <ArrowLeft size={16} />
                  Return to Assessments
                </button>
              </div>

              {fullSubmissionVm && fullSubmissionVm.questionRows.length > 0 && (
                <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 text-left space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      Your Submitted Responses ({fullSubmissionVm.questionRows.length})
                    </h3>
                    <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      Submitted: {fullSubmissionVm.submittedAtText}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {fullSubmissionVm.questionRows.map((row) => (
                      <div
                        key={row.questionId}
                        className="p-3.5 sm:p-4 bg-white dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs sm:text-sm"
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <p className="font-bold text-slate-900 dark:text-white">
                            Q{row.index}. {row.prompt}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300">
                            <span className="font-semibold text-slate-500 dark:text-slate-400">
                              Your Response:{" "}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white break-words">
                              {row.studentAnswerText}
                            </span>
                          </p>
                        </div>
                        <span className="shrink-0 text-xs font-bold tabular-nums text-slate-500 dark:text-slate-400">
                          {row.maxPoints} {row.maxPoints === 1 ? "mark" : "marks"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      ) : isPausedAttempt ? (
        /* PAUSED STATE SCREEN (Strictly for ASSIGNMENT and ACTIVITY work types) */
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-6 sm:p-10 text-center space-y-5 shadow-2xs max-w-2xl mx-auto">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200">
            <PauseCircle size={26} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              {typeLabels.singular} Paused
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
              Your answers have been saved safely. You can return later or resume right now from where you stopped.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 tabular-nums">
            <span>
              Progress: <strong className="text-slate-900 dark:text-white">{answeredCount}</strong> of{" "}
              <strong className="text-slate-900 dark:text-white">{answerableQuestions.length}</strong> answered
            </span>
            {hasTimeLimit && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                <span>
                  Remaining time:{" "}
                  <strong className="font-mono text-slate-900 dark:text-white">{formattedTime}</strong>
                </span>
              </>
            )}
          </div>
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={pauseBusy}
              onClick={() => void handleResumeAttempt()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-6 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50"
            >
              <PlayCircle size={16} />
              <span>{pauseBusy ? "Resuming…" : `Resume ${typeLabels.singular}`}</span>
            </button>
            <button
              type="button"
              onClick={() => nav("/portal/student/exams")}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              <ArrowLeft size={16} />
              <span>Return to Assessments</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {viewMode === "focused" && !isSingleDeliverableTask && data.questions.length > 0 ? (
            /* ONE-AT-A-TIME FOCUSED ASSESSMENT VIEW (Light & Dark Mode + Comprehension Context) */
            (() => {
              const safeCurrentIndex = Math.max(
                0,
                Math.min(data.questions.length - 1, currentQuestionIndex)
              );
              const currentQ = data.questions[safeCurrentIndex];
              const currentCtx = questionContextMap[currentQ.id];
              const currentSection =
                currentCtx?.section || resolvedLayout.sections[currentCtx?.sectionIndex ?? 0];
              const currentQMediaUrl = currentQ.resourceUrl || currentQ.videoUrl || "";
              const structured = parseStructuredAnswer(answers[currentQ.id]);
              const subMethod =
                currentQ.submissionMethod ||
                (currentQ.type === "link_submission"
                  ? "link"
                  : currentQ.type === "file_submission"
                  ? "file"
                  : "both");
              const showLinkInput =
                currentQ.type === "link_submission" ||
                (currentQ.type === "practical_task" && ["both", "link"].includes(subMethod));
              const showFileInput =
                currentQ.type === "file_submission" ||
                (currentQ.type === "practical_task" && ["both", "file"].includes(subMethod));
              const showTextInput =
                currentQ.type === "practical_task" &&
                ["both", "text", "link", "file"].includes(subMethod);

              const currentPassageRangeLabel = (() => {
                if (!currentCtx?.comprehension) return undefined;
                const linkedIds: string[] = currentCtx.comprehension.questionIds;
                const indices = linkedIds
                  .map((id: string) => data.questions.findIndex((q) => q.id === id))
                  .filter((idx: number) => idx >= 0)
                  .sort((a: number, b: number) => a - b);
                if (indices.length === 1) return `Question ${indices[0] + 1}`;
                if (indices.length > 1) return `Questions ${indices[0] + 1}–${indices[indices.length - 1] + 1}`;
                return undefined;
              })();

              return (
                <section className="space-y-5 pb-6 max-w-3xl mx-auto">
                  {/* INSTRUCTIONS, DELIVERABLES & REFERENCE LEARNING MATERIALS */}
                  {(data.exam.instructions ||
                    data.exam.deliverables ||
                    examResourceUrl ||
                    (Array.isArray(data.exam.learningResources) &&
                      data.exam.learningResources.length > 0)) && (
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 space-y-3.5">
                      {data.exam.instructions && (
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {typeLabels.singular} Instructions
                          </p>
                          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                            {data.exam.instructions}
                          </p>
                        </div>
                      )}
                      {data.exam.deliverables && (
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                          <p className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                            Expected Deliverables
                          </p>
                          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                            {data.exam.deliverables}
                          </p>
                        </div>
                      )}
                      {examResourceUrl && (
                        <EmbeddedLearningMedia
                          url={examResourceUrl}
                          title={
                            data.exam.resourceTitle ||
                            `${typeLabels.singular} Reference Material`
                          }
                          hideExternalLink={true}
                        />
                      )}
                      {Array.isArray(data.exam.learningResources) &&
                        data.exam.learningResources
                          .filter(
                            (r) =>
                              (r.url || r.youtubeUrl) &&
                              (r.url || r.youtubeUrl) !== examResourceUrl
                          )
                          .map((resItem, rIdx) => (
                            <div key={resItem.id || rIdx} className="space-y-1.5">
                              {resItem.instructions && (
                                <p className="text-xs text-slate-600 dark:text-slate-300">
                                  {resItem.instructions}
                                </p>
                              )}
                              <EmbeddedLearningMedia
                                url={resItem.url || resItem.youtubeUrl || ""}
                                title={resItem.title || `Learning Resource ${rIdx + 1}`}
                                hideExternalLink={true}
                              />
                            </div>
                          ))}
                    </div>
                  )}

                  {/* CLEAN PROGRESS BAR */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400 tabular-nums">
                      <span>
                        Question {safeCurrentIndex + 1} of {data.questions.length}
                      </span>
                      <span>
                        {answeredCount} of {answerableQuestions.length} answered
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#B91C1C] rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(
                            4,
                            Math.min(100, ((safeCurrentIndex + 1) / data.questions.length) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* SECTION, CONTENT BLOCKS & LINKED COMPREHENSION PASSAGE CONTEXT */}
                  {(() => {
                    const trailingBlocks = currentCtx?.trailingContentBlocks || [];
                    const trailingIds = new Set(trailingBlocks.map((b) => b.id));
                    const leadingBlocks = (
                      currentCtx?.activeContentBlocks ||
                      currentCtx?.precedingContentBlocks ||
                      []
                    ).filter((b) => !trailingIds.has(b.id));

                    return (
                      <>
                        {currentSection && (
                          <SectionBanner
                            section={currentSection}
                            sectionIndex={currentCtx?.sectionIndex ?? 0}
                            totalSections={resolvedLayout.sections.length}
                            compact
                          />
                        )}
                        {leadingBlocks.map((blk) => (
                          <ContentBlockCard key={blk.id} block={blk} compact />
                        ))}
                        {currentCtx?.comprehension && (
                          <ComprehensionPassagePanel
                            comprehension={currentCtx.comprehension}
                            questionRangeLabel={currentPassageRangeLabel}
                          />
                        )}
                      </>
                    );
                  })()}

                  {/* FOCUSED QUESTION CARD (Full Light & Dark Mode Support) */}
                  <article className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 sm:p-7 shadow-2xs space-y-6">
                    <div className="flex items-start justify-between gap-4">
                      <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-relaxed whitespace-pre-line">
                        <span className="text-[#B91C1C] dark:text-red-400 font-bold mr-2 tabular-nums">
                          {safeCurrentIndex + 1}.
                        </span>
                        {currentQ.prompt}
                      </h2>
                      {currentQ.points > 0 && (
                        <span className="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {currentQ.points} {currentQ.points === 1 ? "mark" : "marks"}
                        </span>
                      )}
                    </div>

                    {currentQ.deliverableInstructions && (
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line">
                        {currentQ.deliverableInstructions}
                      </div>
                    )}

                    {currentQMediaUrl && currentQMediaUrl !== examResourceUrl && (
                      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                        <EmbeddedLearningMedia
                          url={currentQMediaUrl}
                          title={currentQ.prompt || "Question Media"}
                          hideExternalLink={true}
                        />
                      </div>
                    )}

                    {/* QUESTION OPTIONS */}
                    {currentQ.type === "learning_resource" ? (
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 flex items-center gap-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                        <Video size={18} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                        <span>
                          Review the learning resource above carefully. No written answer is required for this step.
                        </span>
                      </div>
                    ) : ["single_choice", "true_false"].includes(currentQ.type) ? (
                      <div className="space-y-2.5">
                        {(currentQ.options || []).map((o) => {
                          const isSelected = answers[currentQ.id] === o.id;
                          return (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                setAnswers((prev) => ({ ...prev, [currentQ.id]: o.id }));
                                if (error) setError("");
                              }}
                              className={`w-full text-left rounded-xl p-4 transition-colors text-sm sm:text-[15px] font-medium cursor-pointer select-none flex items-start gap-3 ${
                                isSelected
                                  ? "bg-slate-100 dark:bg-slate-800 border-2 border-[#1E293B] dark:border-slate-200 text-slate-900 dark:text-white font-semibold"
                                  : "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                              }`}
                            >
                              <span
                                className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? "border-[#B91C1C] bg-[#B91C1C] text-white"
                                    : "border-slate-300 dark:border-slate-600"
                                }`}
                              >
                                {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                              </span>
                              <span className="leading-relaxed">{o.text}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : currentQ.type === "multiple_choice" ? (
                      <div className="space-y-2.5">
                        {(currentQ.options || []).map((o) => {
                          const isSelected =
                            Array.isArray(answers[currentQ.id]) &&
                            (answers[currentQ.id] as string[]).includes(o.id);
                          return (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                const current = (answers[currentQ.id] as string[]) || [];
                                const next = isSelected
                                  ? current.filter((v) => v !== o.id)
                                  : [...current, o.id];
                                setAnswers((prev) => ({ ...prev, [currentQ.id]: next }));
                                if (error) setError("");
                              }}
                              className={`w-full text-left rounded-xl p-4 transition-colors text-sm sm:text-[15px] font-medium cursor-pointer select-none flex items-center justify-between gap-3 ${
                                isSelected
                                  ? "bg-slate-100 dark:bg-slate-800 border-2 border-[#1E293B] dark:border-slate-200 text-slate-900 dark:text-white font-semibold"
                                  : "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                              }`}
                            >
                              <span className="leading-relaxed">{o.text}</span>
                              <span
                                className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-colors ${
                                  isSelected
                                    ? "bg-[#B91C1C] border-[#B91C1C] text-white"
                                    : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                                }`}
                              >
                                {isSelected && <Check size={13} className="stroke-[3]" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : currentQ.type === "dropdown" ? (
                      <select
                        value={String(answers[currentQ.id] || "")}
                        onChange={(e) => {
                          setAnswers((prev) => ({ ...prev, [currentQ.id]: e.target.value }));
                          if (error) setError("");
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-sm sm:text-base font-medium text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-slate-300 transition-colors"
                      >
                        <option value="">Select an option…</option>
                        {(currentQ.options || []).map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.text}
                          </option>
                        ))}
                      </select>
                    ) : ["essay", "long_answer", "short_answer"].includes(currentQ.type) ? (
                      <textarea
                        rows={currentQ.type === "short_answer" ? 3 : 6}
                        maxLength={10000}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 text-sm sm:text-base text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-[#1E293B] dark:focus:border-slate-300 transition-colors leading-relaxed"
                        value={String(answers[currentQ.id] || "")}
                        onChange={(e) => {
                          setAnswers((prev) => ({ ...prev, [currentQ.id]: e.target.value }));
                          if (error) setError("");
                        }}
                        placeholder={
                          currentQ.type === "short_answer"
                            ? "Type your short answer here…"
                            : "Type your detailed response here…"
                        }
                      />
                    ) : (
                      /* Deliverables & practical task */
                      <div className="space-y-4 pt-1">
                        {subMethod === "none" ? (
                          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Complete this practical activity as instructed. No online file or link
                            upload is required.
                          </div>
                        ) : (
                          <>
                            {showLinkInput && (() => {
                              const linkValidation = validateSubmissionLink(structured.linkUrl);
                              return (
                                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                                      <Link2 size={15} className="text-[#B91C1C] dark:text-red-400" />
                                      Submit Project or Shared Link (Google Drive, Scratch, GitHub, Canva, etc.)
                                    </label>
                                    {linkValidation.hasValue && (
                                      <span
                                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                          linkValidation.isValid
                                            ? "text-emerald-700 dark:text-emerald-400"
                                            : "text-[#B91C1C] dark:text-red-400"
                                        }`}
                                      >
                                        {linkValidation.isValid ? (
                                          <>
                                            <Check size={12} /> Valid Link Format
                                          </>
                                        ) : (
                                          <>
                                            <AlertTriangle size={12} /> Invalid URL
                                          </>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  <input
                                    type="url"
                                    value={structured.linkUrl || ""}
                                    onChange={(e) => {
                                      updateStructuredAnswer(currentQ.id, {
                                        linkUrl: e.target.value,
                                      });
                                      if (error) setError("");
                                    }}
                                    placeholder="https://drive.google.com/... or https://scratch.mit.edu/projects/..."
                                    className={`w-full rounded-xl border bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none transition-colors ${
                                      linkValidation.hasValue && !linkValidation.isValid
                                        ? "border-red-500 focus:border-red-500"
                                        : linkValidation.hasValue && linkValidation.isValid
                                        ? "border-emerald-500/70 focus:border-emerald-600"
                                        : "border-slate-300 dark:border-slate-700 focus:border-[#1E293B]"
                                    }`}
                                  />
                                  {linkValidation.hasValue && !linkValidation.isValid && (
                                    <p className="flex items-start gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg p-2.5">
                                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                                      <span>{linkValidation.errorMessage}</span>
                                    </p>
                                  )}
                                  {linkValidation.hasValue && linkValidation.isGoogleDrive && (
                                    <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-2">
                                      <div className="flex items-start gap-2">
                                        <Info size={16} className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                                        <div className="text-xs text-slate-700 dark:text-slate-200 space-y-1">
                                          <p className="font-bold text-slate-900 dark:text-white">
                                            Google Drive Sharing Permission Check
                                          </p>
                                          <p className="leading-relaxed">
                                            Please ensure your file or folder is set to{" "}
                                            <strong className="underline">
                                              "Anyone with the link can view"
                                            </strong>{" "}
                                            so your tutor can access and grade your work.
                                          </p>
                                        </div>
                                      </div>
                                      <label className="flex items-center gap-2.5 cursor-pointer pt-1 border-t border-amber-200/70 dark:border-amber-900/50">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(drivePermissionConfirmed[currentQ.id])}
                                          onChange={(e) => {
                                            setDrivePermissionConfirmed((prev) => ({
                                              ...prev,
                                              [currentQ.id]: e.target.checked,
                                            }));
                                            if (error) setError("");
                                          }}
                                          className="h-4 w-4 rounded accent-[#B91C1C]"
                                        />
                                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                          I confirm that this Google Drive link is set to "Anyone with the link can view"
                                        </span>
                                      </label>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {showFileInput && (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2">
                                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                                  <Upload size={15} className="text-[#B91C1C] dark:text-red-400" />
                                  Attach File Deliverable (PDF, Code, ZIP, Scratch .sb3, Screenshots)
                                </label>
                                {structured.fileName ? (
                                  <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <FileText size={18} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                                        {structured.fileName}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateStructuredAnswer(currentQ.id, {
                                          fileName: "",
                                          fileDataUrl: "",
                                          fileSize: 0,
                                          fileType: "",
                                        })
                                      }
                                      className="text-[#B91C1C] hover:text-red-700 p-1"
                                      title="Remove file"
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  </div>
                                ) : (
                                  <label className="flex flex-col items-center justify-center p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#B91C1C] bg-white dark:bg-slate-900 cursor-pointer transition-colors text-center">
                                    <Upload size={22} className="text-slate-400 mb-2" />
                                    <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                                      {uploadingQId === currentQ.id
                                        ? "Attaching file…"
                                        : "Click to select a file from your device"}
                                    </p>
                                    <input
                                      type="file"
                                      accept={
                                        currentQ.acceptedFileTypes ||
                                        ".pdf,.png,.jpg,.jpeg,.zip,.sb3,.py,.html,.js,.doc,.docx"
                                      }
                                      className="hidden"
                                      onChange={(e) =>
                                        handleFileChange(currentQ, e.target.files?.[0] || null)
                                      }
                                    />
                                  </label>
                                )}
                              </div>
                            )}

                            {showTextInput && (
                              <div className="space-y-1.5">
                                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                  {subMethod === "text"
                                    ? "Your Written Response"
                                    : "Additional Notes (Optional)"}
                                </label>
                                <textarea
                                  rows={subMethod === "text" ? 5 : 3}
                                  maxLength={10000}
                                  value={structured.textResponse || ""}
                                  onChange={(e) =>
                                    updateStructuredAnswer(currentQ.id, {
                                      textResponse: e.target.value,
                                    })
                                  }
                                  placeholder="Add any notes or written response here…"
                                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#1E293B]"
                                />
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </article>

                  {/* TRAILING SECTION INSTRUCTIONS / TEXT BLOCKS (if placed after this question) */}
                  {(currentCtx?.trailingContentBlocks || []).map((blk) => (
                    <ContentBlockCard key={blk.id} block={blk} compact />
                  ))}

                  {/* NAVIGATION CONTROLS */}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      disabled={safeCurrentIndex === 0}
                      onClick={() => setCurrentQuestionIndex((prev) => Math.max(0, prev - 1))}
                      className="inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronLeft size={16} /> Previous
                    </button>

                    {safeCurrentIndex < data.questions.length - 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCurrentQuestionIndex((prev) =>
                            Math.min(data.questions.length - 1, prev + 1)
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 text-white font-semibold px-6 py-2.5 text-sm transition-colors"
                      >
                        Next <ChevronRight size={16} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowReviewModal(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-semibold px-6 py-2.5 text-sm transition-colors"
                      >
                        Review &amp; Finish <ChevronRight size={16} />
                      </button>
                    )}
                  </div>

                  {/* QUESTION NUMBER NAVIGATOR (Answerable Questions Only) */}
                  <div className="pt-3">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {data.questions.map((q, idx) => {
                        const isCurrent = idx === safeCurrentIndex;
                        const isAns = isQuestionAnswered(q);
                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => setCurrentQuestionIndex(idx)}
                            aria-label={`Question ${idx + 1} (${
                              isAns ? "Answered" : "Unanswered"
                            })`}
                            className={`w-9 h-9 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center transition-colors border ${
                              isCurrent
                                ? "bg-[#B91C1C] border-[#B91C1C] text-white"
                                : isAns
                                ? "bg-slate-900/10 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                                : "bg-white dark:bg-[#161B22] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400"
                            }`}
                          >
                            {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>
              );
            })()
          ) : (
            /* ALL QUESTIONS DOCUMENT VIEW (Sections -> Content Blocks -> Comprehension Passages -> Linked Questions) */
            <>
              {(data.exam.instructions || data.exam.deliverables) && (
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 text-sm text-slate-700 dark:text-slate-200 space-y-3">
                  {data.exam.instructions && (
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {typeLabels.singular} Instructions
                      </p>
                      <p className="leading-relaxed whitespace-pre-line break-words">
                        {data.exam.instructions}
                      </p>
                    </div>
                  )}
                  {data.exam.deliverables && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                      <p className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                        Expected Deliverables
                      </p>
                      <p className="leading-relaxed whitespace-pre-line break-words">
                        {data.exam.deliverables}
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* Exam-Level Embedded Learning Video / Resource */}
              {examResourceUrl && (
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-4 sm:p-5">
                  <EmbeddedLearningMedia
                    url={examResourceUrl}
                    title={
                      data.exam.resourceTitle ||
                      `${typeLabels.singular} Reference Material`
                    }
                    hideExternalLink={true}
                  />
                </section>
              )}

              {/* Additional Structured Learning Resources */}
              {Array.isArray(data.exam.learningResources) &&
                data.exam.learningResources
                  .filter(
                    (r) =>
                      (r.url || r.youtubeUrl) &&
                      (r.url || r.youtubeUrl) !== examResourceUrl
                  )
                  .map((resItem, rIdx) => (
                    <section
                      key={resItem.id || rIdx}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-4 sm:p-5 space-y-2"
                    >
                      {resItem.instructions && (
                        <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                          {resItem.instructions}
                        </p>
                      )}
                      <EmbeddedLearningMedia
                        url={resItem.url || resItem.youtubeUrl || ""}
                        title={resItem.title || `Learning Resource ${rIdx + 1}`}
                        hideExternalLink={true}
                      />
                    </section>
                  ))}

              <section className="space-y-6">
                {(() => {
                  const qIndexMap = new Map<string, { q: Q; i: number }>();
                  data.questions.forEach((q, i) => qIndexMap.set(q.id, { q, i }));

                  const renderQuestionCard = (q: Q, i: number) => {
                    const qMediaUrl = q.resourceUrl || q.videoUrl || "";
                    const structured = parseStructuredAnswer(answers[q.id]);
              const subMethod =
                q.submissionMethod ||
                (q.type === "link_submission"
                  ? "link"
                  : q.type === "file_submission"
                  ? "file"
                  : "both");
              const showLinkInput =
                q.type === "link_submission" ||
                (q.type === "practical_task" && ["both", "link"].includes(subMethod));
              const showFileInput =
                q.type === "file_submission" ||
                (q.type === "practical_task" && ["both", "file"].includes(subMethod));
              const showTextInput =
                q.type === "practical_task" && ["both", "text", "link", "file"].includes(subMethod);

              return (
                <article
                  key={q.id}
                  className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm"
                >
                  <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2 sm:gap-4">
                    <div className="space-y-1 min-w-0">
                      {isSingleDeliverableTask ? (
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                          Practical Deliverable Workspace
                        </p>
                      ) : (
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Item {i + 1} · {q.type.replace(/_/g, " ")}
                        </p>
                      )}
                      <h2 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base whitespace-pre-wrap break-words">
                        {isSingleDeliverableTask ? q.prompt : `${i + 1}. ${q.prompt}`}
                      </h2>
                    </div>
                    {q.type === "learning_resource" ? (
                      <span className="self-start text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                        Learning Material · Ungraded
                      </span>
                    ) : (
                      <span className="self-start text-xs font-bold tabular-nums text-[#1E293B] dark:text-slate-200 shrink-0">
                        {q.points} mark(s)
                      </span>
                    )}
                  </div>

                  {/* Deliverable Instructions if provided */}
                  {q.deliverableInstructions && (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {q.deliverableInstructions}
                    </div>
                  )}

                  {/* Embedded Video / Learning Material inside Question Block */}
                  {qMediaUrl && qMediaUrl !== examResourceUrl && (
                    <EmbeddedLearningMedia
                      url={qMediaUrl}
                      title={q.prompt || "Learning Media"}
                      hideExternalLink={true}
                    />
                  )}

                  {/* Content/Question Type Specific Inputs */}
                  {q.type === "learning_resource" ? (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                      <Video size={16} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                      <span>
                        Review the learning resource above carefully before proceeding to the next
                        section. No written answer is required for this block.
                      </span>
                    </div>
                  ) : ["single_choice", "true_false"].includes(q.type) ? (
                    <div className="space-y-2">
                      {(q.options || []).map((o) => (
                        <label
                          key={o.id}
                          className={`flex items-start sm:items-center gap-3 rounded-xl border p-3.5 cursor-pointer text-xs sm:text-sm font-medium transition-all ${
                            answers[q.id] === o.id
                              ? "border-[#1E293B] bg-slate-100/80 dark:border-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                              : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          }`}
                        >
                          <input
                            type="radio"
                            name={q.id}
                            className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 text-[#B91C1C] focus:ring-[#B91C1C]"
                            checked={answers[q.id] === o.id}
                            onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: o.id }))}
                          />
                          <span className="break-words min-w-0">
                            <strong className="mr-1">{o.id}.</strong> {o.text}
                          </span>
                        </label>
                      ))}
                    </div>
                  ) : q.type === "dropdown" ? (
                    <select
                      value={String(answers[q.id] || "")}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-white"
                    >
                      <option value="">Select an option…</option>
                      {(q.options || []).map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.id}. {o.text}
                        </option>
                      ))}
                    </select>
                  ) : q.type === "multiple_choice" ? (
                    <div className="space-y-2">
                      {(q.options || []).map((o) => {
                        const isChecked =
                          Array.isArray(answers[q.id]) &&
                          (answers[q.id] as string[]).includes(o.id);
                        return (
                          <label
                            key={o.id}
                            className={`flex items-start sm:items-center gap-3 rounded-xl border p-3.5 cursor-pointer text-xs sm:text-sm font-medium transition-all ${
                              isChecked
                                ? "border-[#1E293B] bg-slate-100/80 dark:border-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                                : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 rounded text-[#B91C1C] focus:ring-[#B91C1C]"
                              checked={isChecked}
                              onChange={(e) =>
                                setAnswers((prev) => {
                                  const current = (prev[q.id] as string[]) || [];
                                  const next = e.target.checked
                                    ? [...current, o.id]
                                    : current.filter((v) => v !== o.id);
                                  return { ...prev, [q.id]: next };
                                })
                              }
                            />
                            <span className="break-words min-w-0">
                              <strong className="mr-1">{o.id}.</strong> {o.text}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ) : ["practical_task", "link_submission", "file_submission"].includes(q.type) ? (
                    <div className="space-y-4 pt-1">
                      {subMethod === "none" ? (
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Complete this practical activity as instructed. No online file or link
                          upload is required.
                        </div>
                      ) : (
                        <>
                          {/* Link Submission Field */}
                          {showLinkInput && (() => {
                            const linkValidation = validateSubmissionLink(structured.linkUrl);
                            return (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                                    <Link2 size={15} className="text-[#1E293B] dark:text-slate-200" />
                                    Submit Project or Shared Link (Google Drive, Scratch, GitHub, Canva, etc.)
                                  </label>
                                  {linkValidation.hasValue && (
                                    <span
                                      className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                                        linkValidation.isValid
                                          ? "text-[#1E293B] dark:text-white"
                                          : "text-[#B91C1C] dark:text-red-400"
                                      }`}
                                    >
                                      {linkValidation.isValid ? (
                                        <>
                                          <Check size={12} /> Valid Link Format
                                        </>
                                      ) : (
                                        <>
                                          <AlertTriangle size={12} /> Invalid URL
                                        </>
                                      )}
                                    </span>
                                  )}
                                </div>
                                <input
                                  type="url"
                                  value={structured.linkUrl || ""}
                                  onChange={(e) => {
                                    updateStructuredAnswer(q.id, { linkUrl: e.target.value });
                                    if (error) setError("");
                                  }}
                                  placeholder="https://drive.google.com/... or https://scratch.mit.edu/projects/..."
                                  className={`w-full rounded-xl border bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none transition-colors ${
                                    linkValidation.hasValue && !linkValidation.isValid
                                      ? "border-[#B91C1C] dark:border-red-500 focus:border-[#B91C1C]"
                                      : linkValidation.hasValue && linkValidation.isValid
                                      ? "border-[#1E293B] dark:border-white focus:border-[#1E293B]"
                                      : "border-slate-300 dark:border-slate-700 focus:border-[#1E293B] dark:focus:border-white"
                                  }`}
                                />

                                {/* Inline URL Format Validation Error */}
                                {linkValidation.hasValue && !linkValidation.isValid && (
                                  <p className="flex items-start gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-2.5">
                                    <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#B91C1C] dark:text-red-400" />
                                    <span>{linkValidation.errorMessage}</span>
                                  </p>
                                )}

                                {/* Google Drive Sharing Permissions Reminder Prompt */}
                                {linkValidation.hasValue && linkValidation.isValid && linkValidation.isGoogleDrive ? (
                                  <div className="rounded-xl border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 p-3.5 space-y-2.5">
                                    <div className="flex items-start gap-2 text-xs text-slate-900 dark:text-slate-100">
                                      <AlertTriangle size={15} className="mt-0.5 text-[#B91C1C] dark:text-red-400 shrink-0" />
                                      <div className="space-y-1">
                                        <p className="font-bold">
                                          Google Drive / Google Docs Link Detected — Check Sharing Permissions
                                        </p>
                                        <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                                          Before submitting, open your file in Google Drive, click <strong>Share</strong>, and set General Access to{" "}
                                          <strong>&ldquo;Anyone with the link can view&rdquo;</strong> so your tutor can open and grade your submission without requesting access.
                                        </p>
                                      </div>
                                    </div>
                                    <label className="flex items-center gap-2.5 pt-1 cursor-pointer text-xs font-bold text-slate-900 dark:text-slate-100 select-none">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(drivePermissionConfirmed[q.id])}
                                        onChange={(e) => {
                                          setDrivePermissionConfirmed((prev) => ({
                                            ...prev,
                                            [q.id]: e.target.checked,
                                          }));
                                          if (e.target.checked && error) setError("");
                                        }}
                                        className="h-4 w-4 rounded border-slate-400 text-[#B91C1C] focus:ring-[#B91C1C]"
                                      />
                                      <span className="flex items-center gap-1.5">
                                        <ShieldCheck size={14} className="text-[#1E293B] dark:text-white shrink-0" />
                                        I confirm that my Google Drive link is set to &ldquo;Anyone with the link can view&rdquo;
                                      </span>
                                    </label>
                                  </div>
                                ) : (
                                  <p className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                                    <Info size={13} className="mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                                    <span>
                                      Make sure your link sharing permission is set to{" "}
                                      <strong>&ldquo;Anyone with the link can view&rdquo;</strong> so your tutor can open and grade your work.
                                    </span>
                                  </p>
                                )}
                              </div>
                            );
                          })()}

                          {/* File Upload Submission Field */}
                          {showFileInput && (
                            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                                  <Upload
                                    size={15}
                                    className="text-[#1E293B] dark:text-slate-200"
                                  />
                                  Upload Deliverable File
                                </label>
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                  Accepted:{" "}
                                  {q.acceptedFileTypes || ".pdf,.png,.jpg,.jpeg,.zip,.sb3,.doc,.docx"}{" "}
                                  (Max {q.maxFileSizeMb || 10}MB)
                                </span>
                              </div>

                              {structured.fileName ? (
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="h-9 w-9 rounded-lg bg-[#1E293B] dark:bg-white text-white dark:text-[#1E293B] flex items-center justify-center shrink-0">
                                      <Check size={18} />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                        {structured.fileName}
                                      </p>
                                      <p className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold tabular-nums">
                                        ✓ File attached{" "}
                                        {structured.fileSize
                                          ? `(${(structured.fileSize / 1024).toFixed(1)} KB)`
                                          : ""}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateStructuredAnswer(q.id, {
                                        fileName: "",
                                        fileSize: 0,
                                        fileType: "",
                                        fileDataUrl: "",
                                      })
                                    }
                                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-3 py-1.5 text-xs font-bold text-[#B91C1C] dark:text-red-300 hover:bg-red-100 cursor-pointer shrink-0"
                                  >
                                    <Trash2 size={13} />
                                    Remove / Replace File
                                  </button>
                                </div>
                              ) : (
                                <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 text-center cursor-pointer hover:border-[#1E293B] dark:hover:border-white transition-colors">
                                  <FileText
                                    size={24}
                                    className="text-[#1E293B] dark:text-slate-200"
                                  />
                                  <div className="space-y-0.5">
                                    <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                                      {uploadingQId === q.id
                                        ? "Attaching file…"
                                        : "Click to choose a file from your device"}
                                    </p>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                      Supports PDF, screenshots/images, ZIP archives, Scratch (.sb3),
                                      or documents
                                    </p>
                                  </div>
                                  <input
                                    type="file"
                                    accept={
                                      q.acceptedFileTypes ||
                                      ".pdf,.png,.jpg,.jpeg,.zip,.sb3,.py,.html,.js,.doc,.docx,.ppt,.pptx"
                                    }
                                    className="hidden"
                                    onChange={(e) =>
                                      handleFileChange(q, e.target.files?.[0] || null)
                                    }
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {/* Optional Written Notes / Explanation for Practical Task */}
                          {showTextInput && (
                            <div className="space-y-1.5">
                              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                                {subMethod === "text"
                                  ? "Your Written Response / Deliverable"
                                  : "Additional Notes or Comments for Your Tutor (Optional)"}
                              </label>
                              <textarea
                                rows={subMethod === "text" ? 5 : 3}
                                maxLength={10000}
                                value={structured.textResponse || ""}
                                onChange={(e) =>
                                  updateStructuredAnswer(q.id, { textResponse: e.target.value })
                                }
                                placeholder="Add any notes, explanation of your project, or written response here…"
                                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-white"
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ) : (
                    <textarea
                      rows={q.type === "essay" || q.type === "long_answer" ? 6 : 3}
                      maxLength={10000}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-white"
                      value={String(answers[q.id] || "")}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={
                        q.type === "short_answer"
                          ? "Type your short answer here…"
                          : "Type your detailed response here…"
                      }
                    />
                  )}
                </article>
                    );
                  };

                  return (
                    <>
                      {resolvedLayout.sections.map((section, secIdx) => (
                        <div key={section.id} className="space-y-4">
                          <SectionBanner
                            section={section}
                            sectionIndex={secIdx}
                            totalSections={resolvedLayout.sections.length}
                          />
                          {section.items.map((item) => {
                            if (item.kind === "content") {
                              return <ContentBlockCard key={item.id} block={item} />;
                            }
                            if (item.kind === "comprehension") {
                              const childEntries = item.questionIds
                                .map((qid) => qIndexMap.get(qid))
                                .filter(Boolean) as Array<{ q: Q; i: number }>;
                              const rangeLabel =
                                childEntries.length === 1
                                  ? `Question ${childEntries[0].i + 1}`
                                  : childEntries.length > 1
                                  ? `Questions ${childEntries[0].i + 1}–${childEntries[childEntries.length - 1].i + 1}`
                                  : undefined;
                              return (
                                <div key={item.id} className="space-y-4">
                                  <ComprehensionPassagePanel
                                    comprehension={item}
                                    questionRangeLabel={rangeLabel}
                                  />
                                  <div className="space-y-4">
                                    {childEntries.map(({ q, i }) => renderQuestionCard(q, i))}
                                  </div>
                                </div>
                              );
                            }
                            if (item.kind === "question") {
                              const entry = qIndexMap.get(item.questionId);
                              if (!entry) return null;
                              return renderQuestionCard(entry.q, entry.i);
                            }
                            return null;
                          })}
                        </div>
                      ))}
                    </>
                  );
                })()}
              </section>
            </>
          )}

          {/* STICKY AUTOSAVE & SUBMIT FOOTER */}
          <footer className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md p-3.5 sm:p-4 shadow-md space-y-3">
            {confirmingSubmit ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-800/70 p-3">
                <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Submit your {typeLabels.lowerSingular} now? Submissions are sent directly to your
                  tutor for grading.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmingSubmit(false)}
                    className="flex-1 sm:flex-initial rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void send("submit")}
                    className="flex-1 sm:flex-initial rounded-xl bg-[#B91C1C] px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  >
                    {busy ? "Submitting…" : `Confirm ${typeLabels.submitLabel}`}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center justify-between sm:justify-start gap-2.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {saveStatus === "pending"
                      ? "Pending autosave…"
                      : saveStatus === "saving"
                      ? "Saving progress…"
                      : saveStatus === "error"
                      ? "Autosave delayed"
                      : "All progress saved"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void send("save")}
                    className="flex-1 sm:flex-initial rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    {busy ? "Saving…" : "Save Progress"}
                  </button>
                  {allowPause && (
                    <button
                      type="button"
                      disabled={pauseBusy || busy}
                      onClick={() => void handlePauseAttempt()}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                    >
                      <PauseCircle size={15} />
                      <span>{pauseBusy ? "Pausing…" : "Pause & Exit"}</span>
                    </button>
                  )}
                  {viewMode === "focused" && (
                    <button
                      type="button"
                      onClick={() => setShowReviewModal(true)}
                      className="flex-1 sm:flex-initial rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 tabular-nums"
                    >
                      Review ({answeredCount}/{answerableQuestions.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleInitiateSubmit}
                    className="flex-1 sm:flex-initial rounded-xl bg-[#B91C1C] px-5 sm:px-6 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-red-800 shadow-xs disabled:opacity-50"
                  >
                    {typeLabels.submitLabel}
                  </button>
                </div>
              </div>
            )}
          </footer>

          {/* REVIEW & SUBMIT MODAL (Full Light & Dark Mode) */}
          {showReviewModal && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
            >
              <div className="relative w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-6 shadow-2xl text-slate-900 dark:text-slate-100 space-y-5">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="text-[#B91C1C] dark:text-red-400" size={20} />
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      Review Assessment Answers
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(false)}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white text-sm font-semibold p-1 rounded-lg"
                    aria-label="Close review modal"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Answered
                    </p>
                    <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                      {answeredCount} / {answerableQuestions.length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Unanswered
                    </p>
                    <p className="text-2xl font-bold tabular-nums text-[#B91C1C] dark:text-red-400 mt-1">
                      {Math.max(0, answerableQuestions.length - answeredCount)}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Question Quick-Jump
                  </p>
                  <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 max-h-52 overflow-y-auto pr-1">
                    {data.questions.map((q, idx) => {
                      const isAns = isQuestionAnswered(q);
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            setCurrentQuestionIndex(idx);
                            setShowReviewModal(false);
                          }}
                          title={`Go to Question ${idx + 1}`}
                          className={`py-2 rounded-lg text-xs font-bold tabular-nums border transition-colors ${
                            isAns
                              ? "bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900"
                              : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-400"
                          }`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {Math.max(0, answerableQuestions.length - answeredCount) > 0 && (
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle size={16} className="shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      You have {Math.max(0, answerableQuestions.length - answeredCount)} unanswered question(s). You can jump back to complete them or submit now.
                    </span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(false)}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold text-sm"
                  >
                    Return to Questions
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setShowReviewModal(false);
                      handleInitiateSubmit();
                    }}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-semibold text-sm disabled:opacity-50"
                  >
                    {busy ? "Submitting…" : `Submit ${typeLabels.singular}`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      </main>
    </div>
  );
}

function CodingLabSubmittedView({
  attemptId,
  data,
  isReleased,
  onBack,
}: {
  attemptId: string;
  data: D;
  isReleased: boolean;
  onBack: () => void;
}) {
  const [submission, setSubmission] = useState<CodingLabSubmissionRecord | null>(null);
  const [gameSubmission, setGameSubmission] = useState<any | null>(null);
  const [sb3Buffer, setSb3Buffer] = useState<ArrayBuffer | null>(null);
  const [loadingSub, setLoadingSub] = useState(true);
  const [showReadOnlyEditor, setShowReadOnlyEditor] = useState(false);

  const isGameV2 =
    data.exam.engineVersion === "game-v2" ||
    Boolean(data.exam.codingLabGameConfig) ||
    (data.attempt as any).engineVersion === "game-v2" ||
    String((data.attempt as any).codingLabSubmissionId || "").startsWith("clgsub_");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoadingSub(true);
      try {
        if (isGameV2) {
          const subId = (data.attempt as any).codingLabSubmissionId || `clgsub_${attemptId}`;
          const snap = await getDoc(doc(db, "codingLabGameSubmissions", subId));
          if (!cancelled && snap.exists()) {
            setGameSubmission({ id: snap.id, ...snap.data() });
          }
        } else {
          const res = await loadCodingLabSubmissionForReview({
            submissionId: (data.attempt as any).codingLabSubmissionId || `clsub_${attemptId}`,
            attemptId,
          });
          if (!cancelled) {
            setSubmission(res.submission);
            setSb3Buffer(res.sb3Buffer);
          }
        }
      } catch {
        // Fallback to attempt metadata
      } finally {
        if (!cancelled) setLoadingSub(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [attemptId, data.exam.id, data.attempt.examId, isGameV2]);

  const activeSub = isGameV2 ? gameSubmission : submission;
  const effectiveScore =
    activeSub?.finalScore ?? activeSub?.automaticScore ?? data.attempt.score;
  const effectiveMax = activeSub?.maxScore ?? data.attempt.maxScore ?? data.exam.maxScore ?? 20;
  const effectivePct =
    effectiveScore !== undefined && effectiveScore !== null
      ? calculateScorePercentage(effectiveScore, effectiveMax)
      : data.attempt.percentage;
  const criterionResults =
    activeSub?.criterionResults || (data.attempt as any).codingLabCriterionResults || [];

  if (showReadOnlyEditor && sb3Buffer) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-[70vh] items-center justify-center text-sm font-semibold text-slate-600 dark:text-slate-300">
            Opening read-only Coding Lab project...
          </div>
        }
      >
        <CodingLabEditorHost
          mode="assessment"
          readOnly={true}
          initialTitle={data.exam.title}
          initialSb3Buffer={sb3Buffer}
          assessmentContext={{
            assessmentId: data.exam.id || data.attempt.examId,
            attemptId,
            ownerUid: auth.currentUser?.uid || "",
            learnerName: data.attempt.studentName || "Student",
            title: data.exam.title,
            subject: data.exam.subject,
            instructions: data.exam.instructions,
            maxScore: effectiveMax,
            codingConfig: data.exam.codingLabConfig,
          }}
          exitLabel="Back to Receipt"
          onExit={() => setShowReadOnlyEditor(false)}
        />
      </Suspense>
    );
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-8">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-100 flex items-center justify-center">
              <Code2 size={24} />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                Coding Lab Submission
              </p>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {data.exam.title}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {data.exam.subject}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 size={14} /> Submitted
          </span>
        </div>

        {isReleased && effectiveScore !== undefined && effectiveScore !== null ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Released Score
              </span>
              <span className="text-xl font-black text-slate-900 dark:text-white tabular-nums">
                {effectiveScore} / {effectiveMax} ({effectivePct ?? 0}%)
              </span>
            </div>
            {(activeSub?.tutorFeedback || data.attempt.feedback) && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tutor Feedback
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                  {activeSub?.tutorFeedback || data.attempt.feedback}
                </p>
              </div>
            )}
            {isGameV2 && gameSubmission?.executionSummary && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {gameSubmission.executionSummary.passed ? "Completed" : "Incomplete"}
                  </div>
                  <div className="text-[10px] text-slate-500">Mission</div>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                    {gameSubmission.executionSummary.blocksExecuted} blocks
                  </div>
                  <div className="text-[10px] text-slate-500">Executed</div>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                    {gameSubmission.executionSummary.stepCount} steps
                  </div>
                  <div className="text-[10px] text-slate-500">Runtime</div>
                </div>
              </div>
            )}
            {criterionResults.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {isGameV2 ? "Execution Rubric Breakdown" : "Structural Rubric Breakdown"}
                </p>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  {criterionResults.map((cr: any) => (
                    <div key={cr.criterionId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">{cr.label}</p>
                        <p className="text-[11px] text-slate-500">{cr.feedback}</p>
                      </div>
                      <span
                        className={`font-bold tabular-nums shrink-0 ${
                          cr.passed ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500"
                        }`}
                      >
                        {cr.awardedMarks} / {cr.maxMarks}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 text-sm text-slate-600 dark:text-slate-300">
            Your Coding Lab submission has been locked and recorded. Results and tutor feedback will appear here once released by your tutor.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          {!isGameV2 && (
            <button
              type="button"
              disabled={loadingSub || !sb3Buffer}
              onClick={() => setShowReadOnlyEditor(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50"
            >
              <Code2 size={15} />
              {loadingSub ? "Loading Project..." : "Inspect Submitted Project (Read-Only)"}
            </button>
          )}
          {!isGameV2 && sb3Buffer && (
            <button
              type="button"
              onClick={() =>
                downloadSubmittedCodingLabSb3({
                  sb3Buffer,
                  learnerName: data.attempt.studentName || "Student",
                  assessmentTitle: data.exam.title,
                })
              }
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <Download size={15} />
              Download .sb3
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft size={15} />
            Back to Assessments
          </button>
        </div>
      </section>
    </main>
  );
}

