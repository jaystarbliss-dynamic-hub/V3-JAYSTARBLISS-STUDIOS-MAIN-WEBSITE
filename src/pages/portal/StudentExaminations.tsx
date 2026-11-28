import { useMemo, useState, useEffect } from "react";
import {
  BookOpenCheck,
  Clock3,
  LockKeyhole,
  ShieldCheck,
  Eye,
  EyeOff,
  CircleAlert,
  CalendarDays,
  ArrowRight,
  Bell,
  ExternalLink,
  CheckCircle2,
  Lock,
  Play,
  RotateCcw,
  Code2,
} from "lucide-react";
import { ReleasedOfficialReportsSection } from "../../components/academic-reporting/ReleasedOfficialReportsSection";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db, getAllClientDatabases } from "../../lib/firebase";
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import {
  classesMatch,
  normalizeClassName,
  computeExamMaxScore,
  calculateScorePercentage,
  resolvePartnerSchoolName,
  normalizeDeliveryMode,
  normalizeWorkType,
  getWorkTypeLabels,
  isStudentEligibleForWork,
  isAttemptResultReleased,
  shouldAutoReleaseAttemptResult,
  isAttemptOverdueForExpiry,
  isExamPastEffectiveDeadline,
  resolveCanonicalExamStatus,
  mergeExamRecordByPrecedence,
  gradeAnswers,
  resolveAttemptQuestions,
  generateAttemptOrdering,
  type WorkType,
} from "../../lib/classes";
import { ExamListSkeleton } from "../../components/ui/Skeleton";
import EmbeddedLearningMedia from "../../components/portal/EmbeddedLearningMedia";
import { getFriendlyErrorMessage, logInternalDiagnostic } from "../../utils/friendlyErrors";
import { getPortalCache, setPortalCache } from "../../lib/portalDataCache";

type ExamCard = {
  id: string;
  title: string;
  description?: string;
  subject: string;
  workType?: WorkType;
  dueDate?: string;
  isUngradedActivity?: boolean;
  deliveryMode?: "EXTERNAL_LINK" | "NATIVE" | "CODING_LAB";
  externalUrl?: string;
  resourceUrl?: string;
  videoUrl?: string;
  status: "active" | "upcoming" | "completed";
  rawStatus?: string;
  manuallyReopenedAt?: unknown;
  manuallyClosedAt?: unknown;
  allowInProgressFinish?: boolean;
  hasTimeLimit?: boolean;
  durationMinutes: number;
  limitOneAttempt?: boolean;
  maxAttempts?: number;
  hasEmptyExpiredAttempt?: boolean;
  maxScore?: number;
  questionCount?: number;
  seriesName?: string;
  courseName?: string;
  learningVideoUrl?: string;
  availableFrom?: string;
  availableUntil?: string;
  attemptId?: string;
  attemptStatus?: string;
  score?: number;
  percentage?: number;
  feedback?: string;
  releasedAt?: unknown;
  resultReleased?: boolean;
  schoolId?: string;
  schoolName?: string;
  classIds?: string[];
  targetClass?: string;
  className?: string;
  passcode?: string;
  passcodeHash?: string;
  questions?: any[];
};

export default function StudentExaminations() {
  const [tab, setTab] = useState<"active" | "upcoming" | "completed">("active");
  const [workTypeTab, setWorkTypeTab] = useState<"ALL" | WorkType>("ALL");
  const [exams, setExams] = useState<ExamCard[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [passcodes, setPasscodes] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [unlockedExternalUrls, setUnlockedExternalUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; text: string; error?: boolean } | null>(
    null
  );

  // Student Profile details
  const [studentInfo, setStudentInfo] = useState<{
    id: string;
    uid: string;
    studentIds: string[];
    schoolId: string;
    schoolAliases: string[];
    schoolName: string;
    class: string;
    name: string;
    programIds?: string[];
    programTitles?: string[];
  }>({
    id: "",
    uid: "",
    studentIds: [],
    schoolId: "",
    schoolAliases: [],
    schoolName: "",
    class: "",
    name: "",
    programIds: [],
    programTitles: [],
  });

  // 1. Resolve Current Student Identity & School Aliases (across users, individualStudents, students, schools, and schoolPrograms)
  const resolveStudentContext = async (forceRefresh = false) => {
    const cachedCtx = !forceRefresh
      ? getPortalCache<{
          id: string;
          uid: string;
          studentIds: string[];
          schoolId: string;
          schoolAliases: string[];
          schoolName: string;
          class: string;
          name: string;
          programIds?: string[];
          programTitles?: string[];
        }>("student_exam_context_v2", "student", 15 * 60 * 1000)
      : null;
    if (
      cachedCtx?.data &&
      cachedCtx.isFresh &&
      (cachedCtx.data.schoolId || cachedCtx.data.class) &&
      Array.isArray(cachedCtx.data.studentIds) &&
      cachedCtx.data.studentIds.length > 0
    ) {
      setStudentInfo(cachedCtx.data);
      return cachedCtx.data;
    }
    const user = auth.currentUser;
    const cachedSchId =
      sessionStorage.getItem("schoolId") ||
      sessionStorage.getItem("studentSchoolId") ||
      sessionStorage.getItem("schoolDocId") ||
      "";
    const cachedSchName =
      sessionStorage.getItem("schoolName") ||
      sessionStorage.getItem("studentSchoolName") ||
      "";
    const cachedClass = sessionStorage.getItem("studentClass") || "";
    const cachedDocId =
      sessionStorage.getItem("studentDocId") ||
      localStorage.getItem("jaystar_cached_student_doc_id") ||
      "";
    const cachedUsername =
      sessionStorage.getItem("studentUsername") ||
      localStorage.getItem("jaystar_cached_student_username") ||
      "";
    const cachedName =
      sessionStorage.getItem("userName") ||
      localStorage.getItem("jaystar_cached_user_name") ||
      "";

    const resolvedUid =
      user?.uid ||
      sessionStorage.getItem("userId") ||
      localStorage.getItem("jaystar_cached_user_id") ||
      "";
    let resolvedDocId = cachedDocId;
    let resolvedSchId = cachedSchId;
    let resolvedSchName = cachedSchName;
    let resolvedClass = cachedClass;
    let resolvedName = cachedName;
    const studentIdSet = new Set<string>();
    const addStudentId = (val: unknown) => {
      const s = String(val ?? "").trim();
      if (s) studentIdSet.add(s);
    };
    addStudentId(resolvedUid);
    addStudentId(cachedDocId);

    const aliasSet = new Set<string>();
    const programIdSet = new Set<string>();
    const programTitleSet = new Set<string>();
    const addAlias = (val: unknown) => {
      const s = String(val ?? "").trim();
      if (s && s !== "private" && s !== "none") aliasSet.add(s);
    };
    const collectPrograms = (rec: any) => {
      if (!rec) return;
      [
        rec.selectedProgramIds,
        rec.assignedProgramIds,
        rec.assignedTrackIds,
        rec.enrolledProgramIds,
        rec.programIds,
      ].forEach((arr) => {
        if (Array.isArray(arr)) {
          arr.forEach((id) => {
            const s = String(id || "").trim();
            if (s) programIdSet.add(s);
          });
        }
      });
      if (rec.programId) programIdSet.add(String(rec.programId).trim());
      [
        rec.programName,
        rec.programTitle,
        rec.program,
        rec.track,
        rec.learningTrack,
        rec.plan,
        rec.chosenProgram,
      ].forEach((val) => {
        const s = String(val || "").trim();
        if (s) programTitleSet.add(s);
      });
      [rec.enrolledPrograms, rec.programs, rec.subjects].forEach((arr) => {
        if (!Array.isArray(arr)) return;
        arr.forEach((ep: any) => {
          if (typeof ep === "string" && ep.trim()) {
            programTitleSet.add(ep.trim());
          } else if (ep && typeof ep === "object") {
            if (ep.id) programIdSet.add(String(ep.id).trim());
            if (ep.programId) programIdSet.add(String(ep.programId).trim());
            if (ep.title) programTitleSet.add(String(ep.title).trim());
            if (ep.name) programTitleSet.add(String(ep.name).trim());
            if (ep.subject) programTitleSet.add(String(ep.subject).trim());
          }
        });
      });
    };
    addAlias(cachedSchId);
    addAlias(cachedSchName);

    try {
      if (resolvedUid) {
        const userDocSnap = await getDoc(doc(db, "users", resolvedUid)).catch(() => null);
        if (userDocSnap?.exists()) {
          const udata = userDocSnap.data();
          collectPrograms(udata);
          if (udata.studentDocId) {
            resolvedDocId = udata.studentDocId;
            addStudentId(udata.studentDocId);
          }
          if (udata.studentId) addStudentId(udata.studentId);
          if (udata.schoolId || udata.schoolDocId || udata.school_id) {
            resolvedSchId = udata.schoolId || udata.schoolDocId || udata.school_id;
            addAlias(udata.schoolId);
            addAlias(udata.schoolDocId);
            addAlias(udata.school_id);
          }
          if (udata.schoolCode) addAlias(udata.schoolCode);
          if (udata.schoolName) {
            resolvedSchName = udata.schoolName;
            addAlias(udata.schoolName);
          }
          if (udata.class || udata.grade || udata.className) {
            resolvedClass = udata.class || udata.grade || udata.className;
          }
          if (udata.name || udata.fullName) resolvedName = udata.name || udata.fullName;
        }
      }

      const populateFromStudentDoc = (sData: any, docId: string) => {
        if (!sData) return;
        addStudentId(docId);
        if (sData.firebaseUid) addStudentId(sData.firebaseUid);
        if (sData.userId) addStudentId(sData.userId);
        if (sData.uid) addStudentId(sData.uid);
        if (sData.studentDocId) addStudentId(sData.studentDocId);
        if (!resolvedDocId || resolvedDocId === resolvedUid) resolvedDocId = docId;
        collectPrograms(sData);
        if (sData.class || sData.grade || sData.className || sData.classLevel) {
          resolvedClass = sData.class || sData.grade || sData.className || sData.classLevel;
        }
        if (sData.schoolId || sData.schoolDocId || sData.school_id) {
          resolvedSchId = sData.schoolId || sData.schoolDocId || sData.school_id;
          addAlias(sData.schoolId);
          addAlias(sData.schoolDocId);
          addAlias(sData.school_id);
        }
        if (sData.schoolCode || sData.school) {
          addAlias(sData.schoolCode);
          addAlias(sData.school);
        }
        if (sData.schoolName) {
          resolvedSchName = sData.schoolName;
          addAlias(sData.schoolName);
        }
        if (sData.fullName || sData.studentName || sData.name) {
          resolvedName = sData.fullName || sData.studentName || sData.name;
        }
      };

      // Always resolve student docs across students + individualStudents so studentDocId,
      // school aliases, and enrolled programmes are completely hydrated even if sessionStorage
      // already held a partial schoolId/class.
      const studentLookups: Promise<any>[] = [];
      if (resolvedDocId) {
        studentLookups.push(
          getDoc(doc(db, "individualStudents", resolvedDocId))
            .then((snap) => (snap?.exists() ? populateFromStudentDoc(snap.data(), snap.id) : null))
            .catch(() => null),
          getDoc(doc(db, "students", resolvedDocId))
            .then((snap) => (snap?.exists() ? populateFromStudentDoc(snap.data(), snap.id) : null))
            .catch(() => null)
        );
      }
      if (resolvedUid) {
        studentLookups.push(
          getDocs(query(collection(db, "individualStudents"), where("userId", "==", resolvedUid)))
            .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
            .catch(() => null),
          getDocs(query(collection(db, "students"), where("userId", "==", resolvedUid)))
            .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
            .catch(() => null),
          getDocs(query(collection(db, "individualStudents"), where("firebaseUid", "==", resolvedUid)))
            .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
            .catch(() => null),
          getDocs(query(collection(db, "students"), where("firebaseUid", "==", resolvedUid)))
            .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
            .catch(() => null)
        );
      }
      if (cachedUsername) {
        const cleanUser = cachedUsername.toLowerCase().replace(/^@/, "").trim();
        if (cleanUser) {
          studentLookups.push(
            getDocs(query(collection(db, "individualStudents"), where("username", "==", cleanUser)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null),
            getDocs(query(collection(db, "students"), where("username", "==", cleanUser)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null)
          );
        }
      }
      await Promise.all(studentLookups);

      let matchedSchoolDoc: { id: string; data: Record<string, any> } | null = null;
      if (resolvedSchId) {
        addAlias(resolvedSchId);
        const schSnap = await getDoc(doc(db, "schools", resolvedSchId)).catch(() => null);
        if (schSnap?.exists()) {
          matchedSchoolDoc = { id: schSnap.id, data: schSnap.data() || {} };
        } else {
          const [bySchoolIdSnap, bySchoolCodeSnap, byCodeSnap] = await Promise.all([
            getDocs(query(collection(db, "schools"), where("schoolId", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
            getDocs(query(collection(db, "schools"), where("schoolCode", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
            getDocs(query(collection(db, "schools"), where("code", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
          ]);
          const found =
            bySchoolIdSnap.docs?.[0] || bySchoolCodeSnap.docs?.[0] || byCodeSnap.docs?.[0];
          if (found) {
            matchedSchoolDoc = { id: found.id, data: found.data() || {} };
          }
        }
      }

      if (!matchedSchoolDoc && resolvedSchName) {
        const normalizedTargetName = resolvedSchName.replace(/\s+/g, " ").trim().toLowerCase();
        const allSchoolsSnap = await getDocs(collection(db, "schools")).catch(
          () => ({ docs: [] } as any)
        );
        const byNameDoc = (allSchoolsSnap.docs || []).find((d: any) => {
          const sd = d.data() || {};
          return [sd.name, sd.schoolName, sd.institutionName]
            .map((v) => String(v || "").replace(/\s+/g, " ").trim().toLowerCase())
            .some((candidate) => candidate && candidate === normalizedTargetName);
        });
        if (byNameDoc) {
          matchedSchoolDoc = { id: byNameDoc.id, data: byNameDoc.data() || {} };
        }
      }

      if (matchedSchoolDoc) {
        const s = matchedSchoolDoc.data;
        resolvedSchId = matchedSchoolDoc.id;
        addAlias(matchedSchoolDoc.id);
        addAlias(s.schoolId);
        addAlias(s.code);
        addAlias(s.schoolCode);
        addAlias(s.name);
        addAlias(s.schoolName);
        addAlias(s.institutionName);
        resolvedSchName = resolvePartnerSchoolName(
          s.name,
          s.schoolName,
          s.institutionName,
          resolvedSchName
        );
        // Hydrate school-level registered programmes so school students match school-wide programme targets
        collectPrograms(s);
        try {
          const spSnap = await getDocs(
            query(collection(db, "schoolPrograms"), where("schoolId", "==", matchedSchoolDoc.id))
          ).catch(() => ({ docs: [] } as any));
          (spSnap.docs || []).forEach((spDoc: any) => {
            const sp = spDoc.data() || {};
            if (spDoc.id) programIdSet.add(String(spDoc.id).trim());
            collectPrograms(sp);
            if (sp.title) programTitleSet.add(String(sp.title).trim());
            if (sp.name) programTitleSet.add(String(sp.name).trim());
          });
        } catch {
          // non-fatal
        }
      }
    } catch (e) {
      console.warn("Could not load user profile doc:", e);
    }

    const canonicalClass = normalizeClassName(resolvedClass) || resolvedClass;
    const cleanSchoolName = resolvePartnerSchoolName(resolvedSchName);
    if (cleanSchoolName) addAlias(cleanSchoolName);

    if (resolvedSchId) {
      sessionStorage.setItem("schoolId", resolvedSchId);
      sessionStorage.setItem("studentSchoolId", resolvedSchId);
    }
    if (cleanSchoolName) {
      sessionStorage.setItem("schoolName", cleanSchoolName);
      sessionStorage.setItem("studentSchoolName", cleanSchoolName);
    }
    if (canonicalClass) sessionStorage.setItem("studentClass", canonicalClass);
    if (resolvedDocId) sessionStorage.setItem("studentDocId", resolvedDocId);

    const ctx = {
      id: resolvedDocId || resolvedUid,
      uid: resolvedUid,
      studentIds: Array.from(studentIdSet),
      schoolId: resolvedSchId,
      schoolAliases: Array.from(aliasSet),
      schoolName: cleanSchoolName,
      class: canonicalClass,
      name: resolvedName,
      programIds: Array.from(programIdSet),
      programTitles: Array.from(programTitleSet),
    };
    setStudentInfo(ctx);
    setPortalCache("student_exam_context_v2", ctx, { roleHint: "student", sessionOnly: true });
    return ctx;
  };

  // 2. Load Examinations with Canonical Class Matching & Upcoming Notifications
  const load = async (forceRefresh = false) => {
    const cachedExams = !forceRefresh
      ? getPortalCache<ExamCard[]>("student_exams_list", "student", 10 * 60 * 1000)
      : null;
    if (cachedExams?.data && Array.isArray(cachedExams.data) && cachedExams.data.length > 0) {
      setExams(cachedExams.data);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setMessage(null);
    try {
      const ctx = await resolveStudentContext(forceRefresh);
      const examMap = new Map<string, ExamCard>();
      const now = Date.now();

      // 1. Try server endpoint (ignore fallback: true responses)
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const response = await fetch("/.netlify/functions/student-examinations", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (response.ok) {
            const data = await response.json().catch(() => ({}));
            if (!data.fallback && Array.isArray(data.exams)) {
              data.exams.forEach((exam: any) => {
                const canonicalStatus = resolveCanonicalExamStatus(exam, now);
                if (canonicalStatus === "draft" || canonicalStatus === "archived") {
                  return;
                }
                const attStatus = String(exam.attemptStatus || "").toLowerCase();
                const isAttemptDone =
                  attStatus === "submitted" ||
                  attStatus === "completed" ||
                  attStatus === "graded" ||
                  attStatus === "expired" ||
                  Boolean(exam.releasedAt);
                const resolvedCardStatus: "active" | "upcoming" | "completed" =
                  isAttemptDone || canonicalStatus === "completed"
                    ? "completed"
                    : canonicalStatus === "scheduled" || exam.status === "upcoming"
                    ? "upcoming"
                    : "active";
                examMap.set(String(exam.id), {
                  ...exam,
                  status: resolvedCardStatus,
                  rawStatus: canonicalStatus,
                  workType: normalizeWorkType(exam.workType, exam),
                  deliveryMode: normalizeDeliveryMode(exam),
                  externalUrl: String(exam.externalUrl || "").trim(),
                  description: String(exam.description || exam.instructions || "").trim(),
                });
              });
            }
          }
        }
      } catch (apiErr) {
        console.warn("Server student-examinations notice, engaging direct Firestore fallback:", apiErr);
      }

      // 2. Direct Firestore merge across jdiExams, schoolExams, and legacy exams
      const studentClass = ctx.class || sessionStorage.getItem("studentClass") || "";
      const currentSchId = ctx.schoolId || sessionStorage.getItem("schoolId") || "";
      const currentUid = auth.currentUser?.uid || ctx.uid || "";
      const currentStudentId = ctx.id || sessionStorage.getItem("studentDocId") || "";

      const allDbs = getAllClientDatabases();
      const rawDocsMap = new Map<string, any>();
      const [jdiSnaps, schoolExamsSnaps, legacyExamsSnaps] = await Promise.all([
        Promise.all(
          allDbs.map((dbInst) =>
            getDocs(collection(dbInst, "jdiExams")).catch(() => ({ docs: [] } as any))
          )
        ),
        Promise.all(
          allDbs.map((dbInst) =>
            getDocs(collection(dbInst, "schoolExams")).catch(() => ({ docs: [] } as any))
          )
        ),
        Promise.all(
          allDbs.map((dbInst) =>
            getDocs(collection(dbInst, "exams")).catch(() => ({ docs: [] } as any))
          )
        ),
      ]);

      legacyExamsSnaps.forEach((s) =>
        s.docs?.forEach((d: any) => {
          const rawData = d.data() || {};
          rawDocsMap.set(
            d.id,
            mergeExamRecordByPrecedence(
              rawDocsMap.get(d.id),
              { id: d.id, ...rawData, _rawOriginalStatus: rawData.status },
              "exams",
              now
            )
          );
        })
      );
      schoolExamsSnaps.forEach((s) =>
        s.docs?.forEach((d: any) => {
          const rawData = d.data() || {};
          rawDocsMap.set(
            d.id,
            mergeExamRecordByPrecedence(
              rawDocsMap.get(d.id),
              { id: d.id, ...rawData, _rawOriginalStatus: rawData.status },
              "schoolExams",
              now
            )
          );
        })
      );
      jdiSnaps.forEach((s) =>
        s.docs?.forEach((d: any) => {
          const rawData = d.data() || {};
          rawDocsMap.set(
            d.id,
            mergeExamRecordByPrecedence(
              rawDocsMap.get(d.id),
              { id: d.id, ...rawData, _rawOriginalStatus: rawData.status },
              "jdiExams",
              now
            )
          );
        })
      );

      const allRawExams = Array.from(rawDocsMap.values());

      // Purge any draft or archived assessments that might have been returned by a stale endpoint
      allRawExams.forEach((exam: any) => {
        const canonicalStatus = resolveCanonicalExamStatus(exam, now);
        if (canonicalStatus === "draft" || canonicalStatus === "archived") {
          examMap.delete(String(exam.id));
        }
      });

      const classEligibleExams = allRawExams.filter((exam: any) => {
        const canonicalStatus = resolveCanonicalExamStatus(exam, now);
        if (canonicalStatus === "draft" || canonicalStatus === "archived") {
          return false;
        }
        return isStudentEligibleForWork(
          {
            id: currentStudentId,
            uid: currentUid,
            studentIds: ctx.studentIds,
            schoolId: currentSchId,
            schoolAliases: ctx.schoolAliases,
            schoolName: ctx.schoolName,
            class: studentClass,
            programIds: ctx.programIds,
            programTitles: ctx.programTitles,
          },
          { ...exam, status: canonicalStatus }
        );
      });

      const attemptsSnaps = await Promise.all(
        allDbs.map((dbInst) =>
          getDocs(collection(dbInst, "jdiExamAttempts")).catch(() => ({ docs: [] } as any))
        )
      );
      const attemptsByExam: Record<string, any> = {};

      attemptsSnaps.forEach((attemptsSnap) => {
        attemptsSnap.docs?.forEach((ad: any) => {
          const a = ad.data();
          if (
            (currentUid && a.studentUid === currentUid) ||
            (currentStudentId && a.studentId === currentStudentId) ||
            (currentUid && a.studentId === currentUid)
          ) {
            const examKey = String(a.examId);
            const parentExam = rawDocsMap.get(examKey) || examMap.get(examKey);
            let effectiveStatus = String(a.status || "");

            const startedAtMs =
              typeof a.startedAt?.toMillis === "function"
                ? a.startedAt.toMillis()
                : typeof a.startedAt?.toDate === "function"
                ? a.startedAt.toDate().getTime()
                : a.startedAt
                ? new Date(a.startedAt).getTime()
                : typeof a.createdAt?.toMillis === "function"
                ? a.createdAt.toMillis()
                : 0;
            const hasNoAnswers = Object.keys(a.answers || {}).length === 0;
            const parentHasTimeLimit =
              parentExam?.hasTimeLimit !== undefined
                ? Boolean(parentExam.hasTimeLimit)
                : parentExam?.durationMinutes != null && Number(parentExam.durationMinutes) > 0;
            const parentDurationMin = parentHasTimeLimit
              ? Math.max(1, Number(parentExam?.durationMinutes) || 30)
              : 0;
            const expectedEndMs =
              a.deadlineAt && Number.isFinite(new Date(a.deadlineAt).getTime())
                ? new Date(a.deadlineAt).getTime()
                : startedAtMs > 0 && parentDurationMin > 0
                ? startedAtMs + parentDurationMin * 60 * 1000
                : 0;

            // Self-heal attempts that were prematurely marked "expired" with 0 answers while their duration window had not elapsed
            if (
              effectiveStatus === "expired" &&
              hasNoAnswers &&
              expectedEndMs > now
            ) {
              effectiveStatus = "in_progress";
              const healedDeadline = new Date(expectedEndMs).toISOString();
              allDbs.forEach((dbInst) => {
                setDoc(
                  doc(dbInst, "jdiExamAttempts", ad.id),
                  {
                    status: "in_progress",
                    deadlineAt: healedDeadline,
                    resultReleased: false,
                    updatedAt: serverTimestamp(),
                  },
                  { merge: true }
                ).catch(() => undefined);
              });
            }

            // Auto-expire overdue in_progress attempts (timer elapsed or dueDate/availableUntil passed on a previous date)
            if (
              effectiveStatus === "in_progress" &&
              isAttemptOverdueForExpiry(a, parentExam, now)
            ) {
              effectiveStatus = "expired";
              const attemptQuestions = resolveAttemptQuestions(parentExam || {}, a);
              const effectiveParentExam = { ...(parentExam || {}), questions: attemptQuestions };
              const grading = gradeAnswers(effectiveParentExam, a.answers || {});
              const autoReleaseExpired = shouldAutoReleaseAttemptResult(effectiveParentExam, grading);
              allDbs.forEach((dbInst) => {
                setDoc(
                  doc(dbInst, "jdiExamAttempts", ad.id),
                  {
                    status: "expired",
                    score: grading.score,
                    maxScore: grading.maxScore,
                    percentage: grading.percentage,
                    autoGraded: grading.autoGraded,
                    questionResults: grading.questionResults,
                    ...(autoReleaseExpired
                      ? { resultReleased: true, releasedAt: serverTimestamp() }
                      : {}),
                    isOnline: false,
                    submittedAt: a.submittedAt || serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  },
                  { merge: true }
                ).catch(() => undefined);
              });
            }

            const isReleased =
              effectiveStatus !== "in_progress" &&
              isAttemptResultReleased({ ...a, status: effectiveStatus }, parentExam || {});
            const prev = attemptsByExam[examKey];
            const isCurrentInProgress = effectiveStatus.toLowerCase() === "in_progress";
            const isPrevInProgress = prev
              ? String(prev.attemptStatus || "").toLowerCase() === "in_progress"
              : false;
            const prevStartedMs = Number(prev?.startedAtMs || 0);

            // Always prioritize an active in_progress attempt, or the most recent attempt by startedAtMs
            const shouldReplacePrev =
              !prev ||
              (isCurrentInProgress && !isPrevInProgress) ||
              (isCurrentInProgress === isPrevInProgress && startedAtMs >= prevStartedMs);

            if (shouldReplacePrev) {
              attemptsByExam[examKey] = {
                attemptId: ad.id,
                attemptStatus: effectiveStatus,
                startedAtMs,
                hasEmptyExpiredAttempt: effectiveStatus === "expired" && hasNoAnswers,
                score: isReleased ? a.score : prev?.score,
                maxScore: a.maxScore ?? prev?.maxScore,
                feedback: isReleased ? a.feedback || a.tutorFeedback : prev?.feedback,
                releasedAt: isReleased
                  ? a.releasedAt || a.updatedAt || a.submittedAt || new Date().toISOString()
                  : prev?.releasedAt,
                resultReleased: isCurrentInProgress ? false : Boolean(isReleased || prev?.resultReleased),
              };
            }
          }
        });
      });

      classEligibleExams.forEach((exam: any) => {
        const rawFrom = exam.availableFrom ? new Date(exam.availableFrom).getTime() : 0;
        const from = Number.isFinite(rawFrom) ? rawFrom : 0;
        const rawUntil = exam.availableUntil
          ? new Date(exam.availableUntil).getTime()
          : Number.MAX_SAFE_INTEGER;
        let until = Number.isFinite(rawUntil) ? rawUntil : Number.MAX_SAFE_INTEGER;

        if (from > 0 && until < Number.MAX_SAFE_INTEGER && until <= from) {
          const plus12h = until + 12 * 60 * 60 * 1000;
          until = plus12h > from ? plus12h : Number.MAX_SAFE_INTEGER;
        }

        // Also check dueDate if set (treat YYYY-MM-DD as end of that day in local time)
        let dueDateDeadline = Number.MAX_SAFE_INTEGER;
        if (exam.dueDate) {
          const rawDueStr = String(exam.dueDate).trim();
          const parsedDue = /^\d{4}-\d{2}-\d{2}$/.test(rawDueStr)
            ? new Date(`${rawDueStr}T23:59:59.999`).getTime()
            : new Date(rawDueStr).getTime();
          if (Number.isFinite(parsedDue) && parsedDue > 0) {
            dueDateDeadline = parsedDue;
          }
        }

        const att = attemptsByExam[exam.id] || {};
        const existingServerItem = examMap.get(String(exam.id));
        const effectiveAttemptStatus = String(
          att.attemptStatus || existingServerItem?.attemptStatus || ""
        ).toLowerCase();
        const isAttemptSubmittedOrDone =
          effectiveAttemptStatus === "submitted" ||
          effectiveAttemptStatus === "completed" ||
          effectiveAttemptStatus === "graded" ||
          effectiveAttemptStatus === "expired" ||
          Boolean(att.resultReleased || existingServerItem?.releasedAt);

        const isPastDeadline = isExamPastEffectiveDeadline(exam, now);
        const deliveryMode = normalizeDeliveryMode(exam);

        // Resolve canonical status across all collections (never default missing status to "active")
        let effectiveExamStatus = resolveCanonicalExamStatus(exam, now);
        if (effectiveExamStatus === "draft" || effectiveExamStatus === "archived") {
          examMap.delete(String(exam.id));
          return;
        }

        // One-time self-heal for legacy external-link CBT assessments that resolved to "completed"
        const originalRawStatus = String(exam._rawOriginalStatus ?? "").trim().toLowerCase();
        if (
          deliveryMode === "EXTERNAL_LINK" &&
          effectiveExamStatus === "completed" &&
          originalRawStatus !== "completed"
        ) {
          allDbs.forEach((dbInst) => {
            setDoc(
              doc(dbInst, "jdiExams", String(exam.id)),
              { status: "completed", updatedAt: serverTimestamp() },
              { merge: true }
            ).catch(() => undefined);
            setDoc(
              doc(dbInst, "schoolExams", String(exam.id)),
              { status: "completed", updatedAt: serverTimestamp() },
              { merge: true }
            ).catch(() => undefined);
          });
        }

        // Automatic scheduled activation: when a scheduled assessment's availableFrom time arrives, promote it to active
        if (String(exam._rawOriginalStatus || "").toLowerCase() === "scheduled" && effectiveExamStatus === "active" && from > 0 && now >= from && !isPastDeadline) {
          const currentUid = auth.currentUser?.uid || ctx.uid;
          allDbs.forEach((dbInst) => {
            setDoc(doc(dbInst, "jdiExams", String(exam.id)), { status: "active", updatedAt: serverTimestamp() }, { merge: true }).catch(() => undefined);
            setDoc(doc(dbInst, "schoolExams", String(exam.id)), { status: "active", updatedAt: serverTimestamp() }, { merge: true }).catch(() => undefined);
            if (currentUid) {
              const notifDocId = `exam_active_${exam.id}_${currentUid}`;
              const workLabel = getWorkTypeLabels(exam.workType, exam).singular;
              const requiresCode = ["TEST", "EXAMINATION"].includes(normalizeWorkType(exam.workType, exam));
              const codeInfo = requiresCode && exam.passcode ? ` • Passcode: ${String(exam.passcode).toUpperCase()}` : "";
              setDoc(
                doc(dbInst, "notifications", notifDocId),
                {
                  recipientId: currentUid,
                  recipientUid: currentUid,
                  title: `${workLabel} Now Active: ${exam.title || "Assessment"}`,
                  message: `Your scheduled ${workLabel.toLowerCase()} "${exam.title || "Assessment"}" (${exam.subject || "General"}) is now active${codeInfo}.`,
                  type: "broadcast",
                  read: false,
                  priority: "normal",
                  examId: exam.id,
                  link: "/portal/student/exams",
                  timestamp: serverTimestamp(),
                  createdAt: serverTimestamp(),
                },
                { merge: true }
              ).catch(() => undefined);
            }
          });
        }

        const isExamClosedStatus = effectiveExamStatus === "completed";
        const manuallyOpenedOrReopened = Boolean(exam.manuallyOpenedAt || exam.manuallyReopenedAt);

        const computedStatus: "active" | "upcoming" | "completed" =
          isAttemptSubmittedOrDone || isExamClosedStatus || isPastDeadline
            ? "completed"
            : (!manuallyOpenedOrReopened && from > 0 && now < from) || effectiveExamStatus === "scheduled"
            ? "upcoming"
            : "active";
        const maxScore = computeExamMaxScore(exam, att);
        const releasedFlag = Boolean(
          att.resultReleased ||
            existingServerItem?.resultReleased ||
            existingServerItem?.releasedAt ||
            isAttemptResultReleased(att, exam)
        );
        const resolvedScore =
          releasedFlag
            ? att.score !== undefined
              ? att.score
              : existingServerItem?.score
            : undefined;
        const percentage =
          releasedFlag && typeof resolvedScore === "number"
            ? calculateScorePercentage(resolvedScore, maxScore)
            : undefined;

        const hasTimeLimit =
          exam.hasTimeLimit !== undefined
            ? Boolean(exam.hasTimeLimit)
            : exam.durationMinutes !== null &&
              exam.durationMinutes !== undefined &&
              Number(exam.durationMinutes) > 0;
        const resolvedDurationMinutes = hasTimeLimit
          ? Math.max(1, Number(exam.durationMinutes) || 30)
          : 0;
        const limitOneAttempt =
          exam.limitOneAttempt !== undefined
            ? Boolean(exam.limitOneAttempt)
            : Number(exam.maxAttempts || 1) <= 1;
        const maxAttempts = limitOneAttempt
          ? 1
          : Math.max(2, Number(exam.maxAttempts || 10));

        examMap.set(String(exam.id), {
          id: exam.id,
          title: exam.title || "Assessment",
          description: String(exam.description || exam.instructions || "").trim(),
          subject: exam.subject || "Computer Technology",
          workType: normalizeWorkType(exam.workType, exam),
          dueDate: exam.dueDate || undefined,
          isUngradedActivity: Boolean(exam.isUngradedActivity),
          deliveryMode,
          externalUrl: String(exam.externalUrl || exam.url || exam.link || "").trim(),
          resourceUrl: String(exam.resourceUrl || exam.videoUrl || exam.learningVideoUrl || "").trim(),
          videoUrl: String(exam.videoUrl || exam.learningVideoUrl || "").trim(),
          status: computedStatus,
          rawStatus: effectiveExamStatus,
          manuallyReopenedAt: exam.manuallyReopenedAt,
          manuallyClosedAt: exam.manuallyClosedAt,
          allowInProgressFinish: exam.allowInProgressFinish,
          hasTimeLimit,
          durationMinutes: resolvedDurationMinutes,
          limitOneAttempt,
          maxAttempts,
          maxScore,
          questionCount: Array.isArray(exam.questions) ? exam.questions.length : 0,
          seriesName: exam.seriesName,
          courseName: exam.courseName,
          learningVideoUrl: exam.learningVideoUrl || exam.videoUrl || exam.resourceUrl,
          availableFrom: exam.availableFrom,
          availableUntil: exam.availableUntil,
          schoolId: exam.schoolId,
          schoolName: resolvePartnerSchoolName(exam.schoolName, ctx.schoolName),
          targetClass: normalizeClassName(exam.targetClass || exam.className || ""),
          // Hide passcode while assessment is scheduled/upcoming or manually closed; reveal once active or when eligible for retake
          passcode:
            computedStatus === "active" ||
            (computedStatus === "completed" &&
              !isExamClosedStatus &&
              (!limitOneAttempt || att.hasEmptyExpiredAttempt) &&
              !isPastDeadline)
              ? exam.passcode
              : undefined,
          passcodeHash: exam.passcodeHash,
          questions: exam.questions,
          ...att,
          resultReleased: releasedFlag,
          score: resolvedScore,
          ...(existingServerItem?.attemptId && !att.attemptId
            ? {
                attemptId: existingServerItem.attemptId,
                attemptStatus: existingServerItem.attemptStatus,
                score: resolvedScore,
                releasedAt: existingServerItem.releasedAt || att.releasedAt,
                resultReleased: releasedFlag,
                percentage: existingServerItem.percentage ?? percentage,
              }
            : { percentage }),
        });
      });

      const loadedExams = Array.from(examMap.values());

      // Load student's examination notifications
      if (auth.currentUser) {
        const uid = auth.currentUser.uid;
        const [notifByUidSnap, notifByUserSnap] = await Promise.all([
          getDocs(query(collection(db, "jdiNotifications"), where("recipientUid", "==", uid))).catch(
            () => ({ docs: [] } as any)
          ),
          getDocs(query(collection(db, "jdiNotifications"), where("userId", "==", uid))).catch(
            () => ({ docs: [] } as any)
          ),
        ]);
        const notifMap = new Map<string, any>();
        [...(notifByUidSnap.docs || []), ...(notifByUserSnap.docs || [])].forEach((d: any) => {
          notifMap.set(d.id, { id: d.id, ...d.data() });
        });
        const notifs = Array.from(notifMap.values())
          .filter((n: any) =>
            [
              "examination_published",
              "exam_active",
              "exam_scheduled",
              "examination",
              "test",
              "assignment",
              "activity",
            ].includes(String(n.type || "").toLowerCase())
          )
          .slice(0, 5);
        setNotifications(notifs);
      }

      setExams(loadedExams);
      setPortalCache("student_exams_list", loadedExams, { roleHint: "student" });
    } catch (error) {
      setMessage({
        id: "list",
        text:
          error instanceof Error
            ? error.message
            : "Assessments could not be loaded. Please refresh.",
        error: true,
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    let lastUid = auth.currentUser?.uid || "";
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user && user.uid !== lastUid) {
        lastUid = user.uid;
        void load(true);
      }
    });
    return () => unsub();
  }, []);

  const filtered = useMemo(
    () =>
      exams.filter((e) => {
        if (workTypeTab !== "ALL" && normalizeWorkType(e.workType, e) !== workTypeTab) {
          return false;
        }
        return e.status === tab;
      }),
    [exams, tab, workTypeTab]
  );
  const upcomingCount = useMemo(
    () => exams.filter((e) => e.status === "upcoming").length,
    [exams]
  );
  const activeCount = useMemo(() => exams.filter((e) => e.status === "active").length, [exams]);
  const completedCount = useMemo(
    () => exams.filter((e) => e.status === "completed").length,
    [exams]
  );

  // Compute SHA-256 for passcode check
  const computeHash = async (val: string) => {
    try {
      const msgBuffer = new TextEncoder().encode(val.trim());
      const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      return val.toLowerCase();
    }
  };

  // Validate Passcode & Begin Assessment or Unlock External Link (supports Retake when limitOneAttempt is false)
  const unlock = async (examId: string, overridePasscode?: string, isRetake = false) => {
    const targetExam = exams.find((e) => e.id === examId);
    const normalizedType = normalizeWorkType(targetExam?.workType, targetExam);
    const requiresCode =
      (normalizedType === "TEST" || normalizedType === "EXAMINATION") &&
      Boolean(targetExam?.passcode || targetExam?.passcodeHash);

    const inputPasscode =
      overridePasscode !== undefined
        ? overridePasscode
        : (passcodes[examId] || (isRetake ? targetExam?.passcode : "") || "").trim();
    if (requiresCode && !inputPasscode) {
      setMessage({
        id: examId,
        text: "Please enter the assessment passcode provided by your tutor.",
        error: true,
      });
      return;
    }
    setBusy(examId);
    setMessage(null);

    try {
      const isExternalExam = targetExam?.deliveryMode === "EXTERNAL_LINK";

      let attemptId = "";
      let unlockedExternalUrl = "";

      // 1. Try server function
      let serverClosureError = "";
      try {
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const response = await fetch("/.netlify/functions/examination-passcode", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ examId, passcode: inputPasscode, retake: isRetake }),
          });
          if (response.ok) {
            const result = await response.json().catch(() => ({}));
            if (result.deliveryMode === "EXTERNAL_LINK" && result.externalUrl) {
              unlockedExternalUrl = String(result.externalUrl).trim();
            } else if (result.attemptId) {
              attemptId = result.attemptId;
            }
          } else if (response.status === 403 || response.status === 409) {
            const errResult = await response.json().catch(() => ({}));
            if (errResult?.error) {
              serverClosureError = String(errResult.error);
            }
          }
        }
      } catch (err) {
        console.warn("Server passcode verification note, using direct client resolver:", err);
      }

      if (serverClosureError) {
        throw new Error(serverClosureError);
      }

      // 2. Direct Firestore fallback
      if (!attemptId && !unlockedExternalUrl) {
        if (!targetExam) throw new Error("Assessment details could not be found.");

        // Re-check latest Firestore assessment status before creating an attempt
        let latestExamData: any = targetExam;
        for (const dbInst of getAllClientDatabases()) {
          const snap = await getDoc(doc(dbInst, "jdiExams", examId)).catch(() => null);
          if (snap?.exists()) {
            latestExamData = { ...targetExam, ...snap.data() };
            break;
          }
        }
        const latestStatus = String(latestExamData.status || latestExamData.rawStatus || "active").toLowerCase();
        if (
          ["completed", "closed", "archived", "draft"].includes(latestStatus) ||
          isExamPastEffectiveDeadline(latestExamData, Date.now())
        ) {
          throw new Error("This assessment is currently closed and is not accepting responses.");
        }

        if (requiresCode) {
          const cleanInput = inputPasscode.trim().toUpperCase();
          const inputHash = await computeHash(inputPasscode.trim());

          const storedPlain = String(targetExam.passcode || "").trim().toUpperCase();
          const storedHash = String(targetExam.passcodeHash || "").trim().toLowerCase();

          const isValid =
            (storedPlain && storedPlain === cleanInput) || (storedHash && storedHash === inputHash);
          if (!isValid) {
            throw new Error(
              "Invalid assessment passcode. Please contact your tutor or school coordinator."
            );
          }
        }

        if (isExternalExam) {
          unlockedExternalUrl = String(targetExam.externalUrl || "").trim();
          if (!unlockedExternalUrl) {
            throw new Error("The external assessment link has not been configured by the tutor.");
          }
        } else {
          const newAttemptId = `att_${Date.now().toString(36)}_${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          const hasTimeLimit =
            (targetExam as any).hasTimeLimit !== undefined
              ? Boolean((targetExam as any).hasTimeLimit)
              : Number(targetExam.durationMinutes) > 0;
          const durationMin = hasTimeLimit
            ? Math.max(1, Number(targetExam.durationMinutes) || 30)
            : 0;
          const deadlineAt =
            durationMin > 0
              ? new Date(Date.now() + durationMin * 60 * 1000).toISOString()
              : null;
          const maxScore = computeExamMaxScore(targetExam);
          const schoolName = resolvePartnerSchoolName(
            targetExam.schoolName,
            studentInfo.schoolName,
            sessionStorage.getItem("schoolName") || ""
          );

          const examQuestions = Array.isArray(targetExam.questions) ? targetExam.questions : [];
          const ordering = generateAttemptOrdering(targetExam, examQuestions);
          const attemptPayload = {
            id: newAttemptId,
            examId,
            examTitle: targetExam.title,
            studentUid: auth.currentUser?.uid || studentInfo.uid,
            studentId: studentInfo.id || auth.currentUser?.uid || "student",
            studentName: studentInfo.name || "Student",
            className: normalizeClassName(studentInfo.class) || studentInfo.class || "General",
            schoolId: studentInfo.schoolId || targetExam.schoolId || null,
            schoolName,
            maxScore,
            questionsSnapshot: examQuestions,
            questionOrder: ordering.questionOrder,
            optionOrderMap: ordering.optionOrderMap,
            assessmentLayoutSnapshot: ordering.assessmentLayoutSnapshot,
            questionOrderByGroup: ordering.questionOrderByGroup,
            status: "in_progress",
            isPaused: false,
            answers: {},
            startedAt: serverTimestamp(),
            deadlineAt,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await Promise.all(
            getAllClientDatabases().map((dbInst) =>
              setDoc(doc(dbInst, "jdiExamAttempts", newAttemptId), attemptPayload).catch(
                () => undefined
              )
            )
          );

          attemptId = newAttemptId;
        }
      }

      if (unlockedExternalUrl) {
        setUnlockedExternalUrls((prev) => ({ ...prev, [examId]: unlockedExternalUrl }));
        setMessage({
          id: examId,
          text: "Access code verified. Click 'Open Assessment' below to launch your assessment.",
          error: false,
        });
        return;
      }

      const unlockedExam = exams.find((item) => item.id === examId);
      const targetUrl =
        unlockedExam?.deliveryMode === "CODING_LAB"
          ? `/coding-lab/assessment/${encodeURIComponent(attemptId)}`
          : `/portal/student/exams/${encodeURIComponent(attemptId)}`;
      window.location.assign(targetUrl);
    } catch (error) {
      logInternalDiagnostic("StudentExaminations::ValidatePasscode", error);
      setMessage({
        id: examId,
        text: getFriendlyErrorMessage(error),
        error: true,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-6xl space-y-5 p-3 sm:p-5 md:p-8 overflow-x-hidden">
      {/* UPCOMING / RECENT ASSESSMENT NOTIFICATIONS BANNER */}
      {notifications.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <Bell className="mt-0.5 text-[#B91C1C] dark:text-red-400 shrink-0" size={18} />
            <div className="space-y-1 text-xs sm:text-sm text-slate-900 dark:text-slate-100 min-w-0">
              <p className="font-bold">Class Assessment Notices</p>
              {notifications.map((n) => (
                <p key={n.id} className="text-slate-700 dark:text-slate-300 break-words">
                  • <strong>{n.title}:</strong> {n.message}
                </p>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* OFFICIAL RELEASED ACADEMIC PERFORMANCE REPORTS */}
      <ReleasedOfficialReportsSection viewerRole="STUDENT" />

      {/* TABS & REFRESH */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-4">
        {/* Clean Work-Type Category Tabs */}
        <div className="flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-slate-800 touch-pan-x">
          {(
            [
              {
                id: "ALL",
                label:
                  tab === "active"
                    ? "All Active Assessments"
                    : tab === "completed"
                    ? "All Completed Assessments"
                    : "All Upcoming Assessments",
              },
              { id: "ASSIGNMENT", label: "Assignments" },
              { id: "ACTIVITY", label: "Activities" },
              { id: "TEST", label: "Tests" },
              { id: "EXAMINATION", label: "Examinations" },
            ] as const
          ).map((wt) => {
            const active = workTypeTab === wt.id;
            const tabExams = exams.filter((e) => e.status === tab);
            const count =
              wt.id === "ALL"
                ? tabExams.length
                : tabExams.filter((e) => normalizeWorkType(e.workType, e) === wt.id).length;
            return (
              <button
                key={wt.id}
                type="button"
                onClick={() => setWorkTypeTab(wt.id)}
                className={`relative pb-3 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  active
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                <span>{wt.label}</span>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  ({count})
                </span>
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#B91C1C]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            {studentInfo.class && (
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Class:{" "}
                <span className="text-slate-900 dark:text-white">{studentInfo.class}</span>
              </span>
            )}
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {(
                [
                  { id: "active", label: "All Active Assessments", count: activeCount },
                  ...(upcomingCount > 0
                    ? [{ id: "upcoming" as const, label: "Upcoming", count: upcomingCount }]
                    : []),
                  { id: "completed", label: "Completed Assessments", count: completedCount },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-xl px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold whitespace-nowrap transition-colors text-center cursor-pointer tabular-nums ${
                    tab === item.id
                      ? "bg-[#1E293B] dark:bg-[#B91C1C] text-white shadow-sm"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {item.label} ({item.count})
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading}
            className="w-full sm:w-auto rounded-xl bg-[#1E293B] dark:bg-slate-800 px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0F172A] dark:hover:bg-slate-700 disabled:opacity-50 shadow-xs transition-colors cursor-pointer shrink-0"
          >
            {loading ? "Checking Work…" : "Refresh List"}
          </button>
        </div>

        {message?.id === "list" && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 dark:bg-red-950/40 p-4 text-sm font-medium text-red-900 dark:text-red-200 border border-red-200 dark:border-red-800"
          >
            {message.text}
          </div>
        )}

        {/* EMPTY STATE */}
        {!loading && exams.length === 0 && !message && (
          <div className="py-12 sm:py-14 text-center px-3">
            <BookOpenCheck className="mx-auto mb-3 text-[#B91C1C] dark:text-red-400" size={44} />
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              No Assessments Found For Your Class
            </h2>
            <p className="mt-1.5 max-w-md mx-auto text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Assessments are tailored strictly to your specific class level (
              {studentInfo.class || "enrolled class"}). When your tutor assigns an assessment to
              your class, it will appear here.
            </p>
            <button
              onClick={() => void load(true)}
              className="mt-5 rounded-xl bg-[#B91C1C] px-6 py-2.5 text-sm font-bold text-white hover:bg-red-800 transition-colors cursor-pointer"
            >
              Check Again
            </button>
          </div>
        )}

        {filtered.length === 0 && exams.length > 0 && (
          <p className="py-12 text-center text-sm font-medium text-slate-500 dark:text-slate-400">
            There are no{" "}
            <span className="font-bold">
              {tab === "active"
                ? "active"
                : tab === "completed"
                ? "completed"
                : "upcoming"}
            </span>{" "}
            assessments in this category right now.
          </p>
        )}

        {/* ASSESSMENT CARDS */}
        {loading ? (
          <ExamListSkeleton count={3} />
        ) : (
          <div className="grid gap-4">
            {filtered.map((exam) => {
              const isExternal = exam.deliveryMode === "EXTERNAL_LINK";
              const isCodingLab = exam.deliveryMode === "CODING_LAB";
              const maxScore = computeExamMaxScore(exam);
              const isReleased = Boolean(exam.releasedAt || exam.resultReleased);
              const pct =
                isReleased && typeof exam.score === "number"
                  ? calculateScorePercentage(exam.score, maxScore)
                  : undefined;
              const unlockedUrl = unlockedExternalUrls[exam.id];
              const typeLabels = getWorkTypeLabels(exam.workType, exam);
              const mediaUrl =
                exam.learningVideoUrl || exam.videoUrl || exam.resourceUrl || "";
              const submissionDeadlineText = exam.dueDate || exam.availableUntil || "";

              return (
                <article
                  key={exam.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 sm:p-5 shadow-sm hover:border-slate-300 dark:hover:border-slate-700 transition-all"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="rounded-2xl bg-slate-100 dark:bg-slate-800 p-3 text-[#1E293B] dark:text-slate-200 shrink-0 self-start">
                      {isCodingLab ? (
                        <Code2 size={26} />
                      ) : isExternal ? (
                        <ExternalLink size={26} />
                      ) : (
                        <BookOpenCheck size={26} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span className="font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                          {typeLabels.singular}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span
                          className={`capitalize font-bold ${
                            exam.status === "active"
                              ? "text-[#1E293B] dark:text-white"
                              : exam.status === "upcoming"
                              ? "text-slate-600 dark:text-slate-300"
                              : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {exam.status}
                        </span>
                        {isCodingLab && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="font-semibold text-[#1E293B] dark:text-slate-200">
                              Coding Lab
                            </span>
                          </>
                        )}
                        {isExternal && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              External Link
                            </span>
                          </>
                        )}
                        {exam.limitOneAttempt === false && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              Retakes Allowed
                            </span>
                          </>
                        )}
                      </div>

                      <h2 className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white break-words">
                        {exam.title}
                      </h2>

                      <p className="mt-1 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                        {exam.subject}
                        {!isExternal && maxScore > 0 ? ` · Total Marks: ${maxScore}` : ""}
                      </p>

                      {exam.description && (
                        <p className="mt-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words">
                          {exam.description}
                        </p>
                      )}

                      {/* Embedded Video / Learning Material directly in Student Hub Card */}
                      {mediaUrl && (
                        <div className="mt-3">
                          <EmbeddedLearningMedia
                            url={mediaUrl}
                            title={`${exam.title} — Learning Resource`}
                            hideExternalLink={true}
                          />
                        </div>
                      )}

                      {!isExternal && exam.attemptStatus && (
                        <div className="mt-2.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 tabular-nums">
                          <span>
                            Status:{" "}
                            <span className="capitalize font-bold text-slate-900 dark:text-white">
                              {isReleased ? "Released" : exam.attemptStatus.replace("_", " ")}
                            </span>
                          </span>
                          {isReleased && exam.score !== undefined ? (
                            <span className="text-slate-900 dark:text-white font-bold">
                              · Official Score: {exam.score} / {maxScore} ({pct}%)
                            </span>
                          ) : ["submitted", "expired", "graded"].includes(exam.attemptStatus) ? (
                            <span className="text-[#B91C1C] dark:text-red-400 font-semibold">
                              · Awaiting Tutor Release
                            </span>
                          ) : null}
                        </div>
                      )}

                      {isReleased && exam.feedback && (
                        <div className="mt-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 text-xs text-slate-800 dark:text-slate-200">
                          <span className="font-bold text-[#1E293B] dark:text-white block mb-0.5">
                            Tutor Feedback:
                          </span>
                          {exam.feedback}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap gap-3 sm:gap-4 text-xs font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                        {exam.durationMinutes > 0 && (
                          <span className="inline-flex items-center gap-1.5">
                            <Clock3 size={15} className="text-slate-400 shrink-0" />
                            Duration: {exam.durationMinutes} minutes
                          </span>
                        )}
                        {submissionDeadlineText && (
                          <span className="inline-flex items-center gap-1.5 text-[#B91C1C] dark:text-red-400">
                            <CalendarDays size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                            Submission Deadline:{" "}
                            {new Date(submissionDeadlineText).toString() !== "Invalid Date"
                              ? new Date(submissionDeadlineText).toLocaleString()
                              : submissionDeadlineText}
                          </span>
                        )}
                        {exam.availableFrom && (
                          <span className="inline-flex items-center gap-1.5">
                            <CalendarDays size={15} className="text-slate-400 shrink-0" />
                            Available: {new Date(exam.availableFrom).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* ACTION BUTTONS FOR NATIVE ATTEMPTS */}
                  {!isExternal &&
                    exam.status === "active" &&
                    exam.attemptStatus === "in_progress" &&
                    exam.attemptId && (
                      <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            window.location.assign(
                              isCodingLab
                                ? `/coding-lab/assessment/${encodeURIComponent(exam.attemptId!)}`
                                : `/portal/student/exams/${encodeURIComponent(exam.attemptId!)}`
                            )
                          }
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-5 py-2.5 text-sm font-bold text-white hover:bg-red-800 cursor-pointer"
                        >
                          {typeLabels.resumeLabel}
                          <ArrowRight size={16} />
                        </button>
                      </div>
                    )}

                  {!isExternal &&
                    exam.attemptId &&
                    ["submitted", "expired", "graded"].includes(exam.attemptStatus || "") && (
                      <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
                        {(exam.limitOneAttempt === false ||
                          Number(exam.maxAttempts || 1) > 1 ||
                          (exam.attemptStatus === "expired" && exam.hasEmptyExpiredAttempt)) && (
                          <button
                            type="button"
                            disabled={busy === exam.id}
                            onClick={() =>
                              unlock(
                                exam.id,
                                exam.passcode || passcodes[exam.id] || "",
                                true
                              )
                            }
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-2.5 text-sm font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw size={16} />
                            {busy === exam.id
                              ? "Starting Retake…"
                              : `Retake ${typeLabels.singular}`}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            window.location.assign(
                              `/portal/student/exams/${encodeURIComponent(exam.attemptId!)}`
                            )
                          }
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[#1E293B] dark:border-slate-600 bg-white dark:bg-slate-800 px-5 py-2.5 text-sm font-bold text-[#1E293B] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          {isReleased
                            ? "View Official Report & Download PDF"
                            : "View Submission Status"}
                        </button>
                        {!isReleased && (
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            title="Printing is disabled until your tutor releases the result."
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-400 opacity-60 cursor-not-allowed"
                          >
                            <Lock size={15} />
                            Print Official PDF (Awaiting Tutor Release)
                          </button>
                        )}
                      </div>
                    )}

                  {/* EXTERNAL LINK UNLOCKED STATE */}
                  {isExternal && exam.status === "active" && unlockedUrl && (
                    <div className="mt-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-4 sm:p-5 border border-slate-200 dark:border-slate-700 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <CheckCircle2
                          size={18}
                          className="text-[#1E293B] dark:text-slate-200 shrink-0"
                        />
                        Access Verified — Ready to Launch
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Your portal access code has been verified. Click the button below to open
                        your {typeLabels.lowerSingular} in a new tab.
                      </p>
                      <div className="pt-1">
                        <a
                          href={unlockedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 py-3 text-sm font-bold text-white hover:bg-red-800 shadow-sm transition-colors"
                        >
                          Open {typeLabels.singular}
                          <ExternalLink size={16} />
                        </a>
                      </div>
                    </div>
                  )}

                  {/* ATTEMPT / ACCESS UNLOCK SECTION */}
                  {exam.status === "active" &&
                    !unlockedUrl &&
                    !["in_progress", "submitted", "expired", "graded"].includes(
                      exam.attemptStatus || ""
                    ) && (
                      <div className="mt-4 sm:mt-5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 p-4 sm:p-5 border border-slate-200 dark:border-slate-700">
                        {(() => {
                          const normalizedType = normalizeWorkType(exam.workType, exam);
                          const requiresCode =
                            (normalizedType === "TEST" || normalizedType === "EXAMINATION") &&
                            Boolean(exam.passcode || exam.passcodeHash);

                          if (!requiresCode) {
                            return (
                              <div className="space-y-3">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                                  <Play size={18} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                                  Ready to Begin {typeLabels.singular}
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300">
                                  {isExternal
                                    ? `Click below to launch your external ${typeLabels.lowerSingular}.`
                                    : `This ${typeLabels.lowerSingular} is open and ready. Click below to start your attempt.`}
                                </p>
                                <div>
                                  <button
                                    type="button"
                                    disabled={busy === exam.id}
                                    onClick={() => unlock(exam.id, "")}
                                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 py-3 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50 shadow-sm cursor-pointer"
                                  >
                                    <Play size={17} />
                                    {busy === exam.id
                                      ? "Starting…"
                                      : isExternal
                                      ? `Open ${typeLabels.singular}`
                                      : `Start ${typeLabels.singular}`}
                                    <ArrowRight size={16} />
                                  </button>
                                </div>
                                {message?.id === exam.id && (
                                  <p
                                    role="alert"
                                    className={`mt-2 flex items-start gap-2 text-xs font-semibold ${
                                      message.error
                                        ? "text-red-700 dark:text-red-400"
                                        : "text-slate-900 dark:text-slate-100"
                                    }`}
                                  >
                                    <CircleAlert size={16} className="mt-0.5 shrink-0" />
                                    <span>{message.text}</span>
                                  </p>
                                )}
                              </div>
                            );
                          }

                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                                  <LockKeyhole
                                    size={18}
                                    className="text-[#1E293B] dark:text-slate-200 shrink-0"
                                  />
                                  Enter {typeLabels.singular} Passcode
                                </div>
                                {exam.status === "active" && exam.passcode && (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-black text-[#1E293B] dark:text-slate-100 font-mono">
                                    Active Passcode: {exam.passcode}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                                Enter the passcode provided by your tutor or shown above to{" "}
                                {isExternal
                                  ? `unlock the external ${typeLabels.lowerSingular} link.`
                                  : `unlock and start this ${typeLabels.lowerSingular}.`}
                              </p>
                              <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                                <div className="relative flex-1 min-w-0">
                                  <input
                                    aria-label={`Passcode for ${exam.title}`}
                                    autoComplete="off"
                                    value={passcodes[exam.id] || ""}
                                    onChange={(e) =>
                                      setPasscodes((prev) => ({ ...prev, [exam.id]: e.target.value }))
                                    }
                                    type={visible[exam.id] ? "text" : "password"}
                                    maxLength={128}
                                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 pr-12 text-slate-900 dark:text-white outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-slate-200 dark:focus:ring-slate-700 text-sm font-semibold tracking-wider"
                                    placeholder="Enter passcode (e.g. JDI-XXXXXX)"
                                  />
                                  <button
                                    type="button"
                                    aria-label={visible[exam.id] ? "Hide passcode" : "Show passcode"}
                                    onClick={() =>
                                      setVisible((prev) => ({ ...prev, [exam.id]: !prev[exam.id] }))
                                    }
                                    className="absolute right-3 top-3.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                                  >
                                    {visible[exam.id] ? <EyeOff size={18} /> : <Eye size={18} />}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy === exam.id}
                                  onClick={() => unlock(exam.id)}
                                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 py-3 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50 shadow-sm shrink-0 cursor-pointer"
                                >
                                  <LockKeyhole size={17} />
                                  {busy === exam.id
                                    ? "Validating…"
                                    : isExternal
                                    ? "Verify Access Code"
                                    : `Unlock & ${typeLabels.startLabel}`}
                                </button>
                              </div>
                              {message?.id === exam.id && (
                                <p
                                  role="alert"
                                  className={`mt-3 flex items-start gap-2 text-xs font-semibold ${
                                    message.error
                                      ? "text-red-700 dark:text-red-400"
                                      : "text-slate-900 dark:text-slate-100"
                                  }`}
                                >
                                  <CircleAlert size={16} className="mt-0.5 shrink-0" />
                                  <span>{message.text}</span>
                                </p>
                              )}
                              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <ShieldCheck
                                  size={14}
                                  className="text-[#1E293B] dark:text-slate-300 shrink-0"
                                />
                                Protected by Jaystarbliss Central CBT Assessment Security.
                              </p>
                            </>
                          );
                        })()}
                      </div>
                    )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
