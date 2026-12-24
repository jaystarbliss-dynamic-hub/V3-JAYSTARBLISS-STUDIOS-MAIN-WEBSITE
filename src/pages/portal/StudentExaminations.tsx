import { useMemo, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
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
  ExternalLink,
  CheckCircle2,
  Lock,
  Play,
  RotateCcw,
  Code2,
  Download,
  FileText,
  X,
} from "lucide-react";
import {
  FloatingActionMenu,
  RowActionMenuButton,
  useRowActionMenu,
  type RowActionItem,
} from "../../components/ui/RowActionMenu";
import { generateExamReportPdf } from "../../lib/examReportPdfGenerator";
import { ReleasedOfficialReportsSection } from "../../components/academic-reporting/ReleasedOfficialReportsSection";
import { IndividualStudentProgressReportsSection } from "../../components/documents/ParentProgressReportsSection";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db, getAllClientDatabases, getDatabaseHeaders } from "../../lib/firebase";
import { cachedRead } from "../../lib/firestoreReadCache";
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  limit,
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
  type AssessmentLayout,
  type WorkType,
} from "../../lib/classes";
import { ExamListSkeleton } from "../../components/ui/Skeleton";
import EmbeddedLearningMedia from "../../components/portal/EmbeddedLearningMedia";
import { getFriendlyErrorMessage, logInternalDiagnostic } from "../../utils/friendlyErrors";
import {
  buildActiveSessionScopeKey,
  getPortalCache,
  setPortalCache,
} from "../../lib/portalDataCache";
import { getActiveImpersonation, getEffectiveAuth } from "../../utils/impersonation";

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
  startedAtMs?: number;
  submittedAt?: unknown;
  submittedAtMs?: number;
  completedSortMs?: number;
  examSortMs?: number;
  answers?: Record<string, any>;
  questionResults?: any[];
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
  assessmentLayout?: AssessmentLayout | null;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  deliverables?: string;
  learningResources?: any[];
};

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof (val as any)?.toMillis === "function") return (val as any).toMillis();
  if (typeof (val as any)?.toDate === "function") return (val as any).toDate().getTime();
  if (typeof (val as any)?.seconds === "number") return (val as any).seconds * 1000;
  if (typeof val === "string") {
    const parsed = new Date(val).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function formatCompletedTimestamp(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  try {
    return new Date(ms).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function StudentExaminations() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"active" | "upcoming" | "completed">("active");
  const [workTypeTab, setWorkTypeTab] = useState<"ALL" | WorkType>("ALL");
  const [exams, setExams] = useState<ExamCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [passcodes, setPasscodes] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [unlockedExternalUrls, setUnlockedExternalUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [downloadingReportId, setDownloadingReportId] = useState<string | null>(null);
  const [previewCompletedExam, setPreviewCompletedExam] = useState<ExamCard | null>(null);
  const completedRowMenu = useRowActionMenu<ExamCard>();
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
    hasLinkedParent?: boolean;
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
    hasLinkedParent: Boolean(sessionStorage.getItem("parentId") || sessionStorage.getItem("studentParentId")),
    programIds: [],
    programTitles: [],
  });

  // 1. Resolve Current Student Identity & School Aliases (across users, individualStudents, students, schools, and schoolPrograms)
  const resolveStudentContext = async (forceRefresh = false) => {
    const effective = getEffectiveAuth();
    const activeImp = getActiveImpersonation();
    const isMasquerading = Boolean(effective.isMasquerading && activeImp?.targetUser);
    const impTarget = isMasquerading ? activeImp?.targetUser : null;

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
        }>("student_exam_context_v5", "student", 15 * 60 * 1000)
      : null;
    if (
      cachedCtx?.data &&
      cachedCtx.isFresh &&
      (cachedCtx.data.schoolId || cachedCtx.data.schoolName || cachedCtx.data.class) &&
      Array.isArray(cachedCtx.data.studentIds) &&
      cachedCtx.data.studentIds.length > 0
    ) {
      setStudentInfo(cachedCtx.data);
      return cachedCtx.data;
    }
    const user = auth.currentUser;
    const adminAuthUid = user?.uid || "";
    const cachedSchId = isMasquerading
      ? String(effective.effectiveSchoolId || impTarget?.schoolId || "").trim()
      : sessionStorage.getItem("schoolId") ||
        sessionStorage.getItem("studentSchoolId") ||
        sessionStorage.getItem("schoolDocId") ||
        "";
    const cachedSchName = isMasquerading
      ? String(impTarget?.schoolName || "").trim()
      : sessionStorage.getItem("schoolName") ||
        sessionStorage.getItem("studentSchoolName") ||
        "";
    const cachedClass = isMasquerading
      ? String(effective.effectiveClass || impTarget?.class || impTarget?.classLevel || "").trim()
      : sessionStorage.getItem("studentClass") || "";
    const cachedDocId = isMasquerading
      ? String(effective.effectiveStudentDocId || impTarget?.studentDocId || impTarget?.id || "").trim()
      : sessionStorage.getItem("studentDocId") ||
        localStorage.getItem("jaystar_cached_student_doc_id") ||
        "";
    const cachedUsername = isMasquerading
      ? ""
      : sessionStorage.getItem("studentUsername") ||
        localStorage.getItem("jaystar_cached_student_username") ||
        "";
    const cachedName = isMasquerading
      ? String(effective.effectiveName || impTarget?.name || "").trim()
      : sessionStorage.getItem("userName") ||
        localStorage.getItem("jaystar_cached_user_name") ||
        "";

    const PLACEHOLDER_CLASSES = new Set(["general", "none", "n/a", "na", "unassigned", "unknown"]);
    const pickRealClass = (...candidates: unknown[]) => {
      let fallback = "";
      for (const c of candidates) {
        const s = String(c ?? "").trim();
        if (!s) continue;
        if (!fallback) fallback = s;
        if (!PLACEHOLDER_CLASSES.has(s.toLowerCase())) return s;
      }
      return fallback;
    };

    const rawImpersonatedUid = isMasquerading
      ? String(effective.effectiveUid || impTarget?.uid || "").trim()
      : "";
    let resolvedUid = isMasquerading
      ? rawImpersonatedUid && rawImpersonatedUid !== adminAuthUid
        ? rawImpersonatedUid
        : ""
      : user?.uid ||
        sessionStorage.getItem("userId") ||
        localStorage.getItem("jaystar_cached_user_id") ||
        "";
    let resolvedDocId = cachedDocId;
    let resolvedSchId = cachedSchId;
    let resolvedSchName = cachedSchName;
    let resolvedClass = pickRealClass(cachedClass);
    let resolvedName = cachedName;
    let resolvedHasLinkedParent = Boolean(
      !isMasquerading && (sessionStorage.getItem("parentId") || sessionStorage.getItem("studentParentId"))
    );
    const studentIdSet = new Set<string>();
    const addStudentId = (val: unknown) => {
      const s = String(val ?? "").trim();
      if (!s) return;
      if (isMasquerading && adminAuthUid && s === adminAuthUid) return;
      studentIdSet.add(s);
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
    const collectProgramEntry = (entry: any, depth = 0) => {
      if (!entry || depth > 4) return;
      if (typeof entry === "string") {
        const s = entry.trim();
        if (s) programTitleSet.add(s);
        return;
      }
      if (Array.isArray(entry)) {
        entry.forEach((item) => collectProgramEntry(item, depth + 1));
        return;
      }
      if (typeof entry === "object") {
        [entry.id, entry.programId, entry.code].forEach((val) => {
          const s = String(val || "").trim();
          if (s) programIdSet.add(s);
        });
        [
          entry.title,
          entry.name,
          entry.programName,
          entry.programTitle,
          entry.subProgramName,
          entry.category,
          entry.subject,
        ].forEach((val) => {
          const s = String(val || "").trim();
          if (s) programTitleSet.add(s);
        });
        [entry.subPrograms, entry.children, entry.tracks, entry.programs].forEach((nested) => {
          if (Array.isArray(nested)) collectProgramEntry(nested, depth + 1);
        });
      }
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
        rec.subProgramName,
        rec.program,
        rec.category,
        rec.track,
        rec.learningTrack,
        rec.plan,
        rec.chosenProgram,
      ].forEach((val) => {
        const s = String(val || "").trim();
        if (s) programTitleSet.add(s);
      });
      [
        rec.enrolledPrograms,
        rec.programs,
        rec.registeredPrograms,
        rec.selectedPrograms,
        rec.subPrograms,
        rec.subjects,
      ].forEach((arr) => {
        if (Array.isArray(arr)) collectProgramEntry(arr, 0);
      });
    };
    addAlias(cachedSchId);
    addAlias(cachedSchName);

    try {
      const allDbs = getAllClientDatabases();
      if (resolvedUid && (!isMasquerading || resolvedUid !== adminAuthUid)) {
        const userSnaps = await Promise.all(
          allDbs.map((dbInst) => getDoc(doc(dbInst, "users", resolvedUid)).catch(() => null))
        );
        for (const userDocSnap of userSnaps) {
          if (userDocSnap?.exists()) {
            const udata = userDocSnap.data();
            const uRole = String(udata?.role || "").toUpperCase();
            const isNonStudentUser =
              isMasquerading &&
              uRole &&
              !["STUDENT", "SCHOLAR", "CADET", "INDIVIDUAL_STUDENT"].includes(uRole);
            if (!isNonStudentUser) {
              collectPrograms(udata);
              if (udata.studentDocId) {
                if (!resolvedDocId) resolvedDocId = udata.studentDocId;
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
              if (udata.schoolName || udata.school) {
                resolvedSchName = udata.schoolName || udata.school;
                addAlias(udata.schoolName);
                addAlias(udata.school);
              }
              const userRealClass = pickRealClass(
                udata.class,
                udata.className,
                udata.grade,
                udata.classLevel,
                udata.level
              );
              if (userRealClass) {
                resolvedClass = pickRealClass(userRealClass, resolvedClass);
              }
              if (udata.name || udata.fullName) resolvedName = udata.name || udata.fullName;
              if (
                Boolean(String(udata.parentId || udata.parentUid || "").trim()) ||
                udata.managedByParent === true ||
                String(udata.studentRegistrationType || udata.registrationType || "").toLowerCase() === "parent"
              ) {
                resolvedHasLinkedParent = true;
              }
            }
          }
        }
      }

      const populateFromStudentDoc = (sData: any, docId: string) => {
        if (!sData) return;
        addStudentId(docId);
        if (sData.firebaseUid) {
          addStudentId(sData.firebaseUid);
          if (!resolvedUid && (!isMasquerading || sData.firebaseUid !== adminAuthUid)) {
            resolvedUid = String(sData.firebaseUid).trim();
          }
        }
        if (sData.userId) {
          addStudentId(sData.userId);
          if (!resolvedUid && (!isMasquerading || sData.userId !== adminAuthUid)) {
            resolvedUid = String(sData.userId).trim();
          }
        }
        if (sData.uid) addStudentId(sData.uid);
        if (sData.studentDocId) addStudentId(sData.studentDocId);
        if (!resolvedDocId || resolvedDocId === resolvedUid) resolvedDocId = docId;
        if (
          Boolean(String(sData.parentId || sData.parentUid || "").trim()) ||
          sData.managedByParent === true ||
          String(sData.studentType || sData.registrationType || "").toLowerCase() === "parent"
        ) {
          resolvedHasLinkedParent = true;
        }
        collectPrograms(sData);
        const docRealClass = pickRealClass(
          sData.class,
          sData.className,
          sData.grade,
          sData.classLevel,
          sData.level
        );
        if (docRealClass) {
          resolvedClass = pickRealClass(docRealClass, resolvedClass);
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
        const docSchoolName = sData.schoolName || sData.school || sData.institutionName || "";
        if (docSchoolName) {
          resolvedSchName = docSchoolName;
          addAlias(docSchoolName);
        }
        if (sData.fullName || sData.studentName || sData.name) {
          resolvedName = sData.fullName || sData.studentName || sData.name;
        }
      };

      // Always resolve student docs across students + individualStudents across all client databases
      const studentLookups: Promise<any>[] = [];
      for (const dbInst of allDbs) {
        if (resolvedDocId) {
          studentLookups.push(
            getDoc(doc(dbInst, "individualStudents", resolvedDocId))
              .then((snap) => (snap?.exists() ? populateFromStudentDoc(snap.data(), snap.id) : null))
              .catch(() => null),
            getDoc(doc(dbInst, "students", resolvedDocId))
              .then((snap) => (snap?.exists() ? populateFromStudentDoc(snap.data(), snap.id) : null))
              .catch(() => null)
          );
        }
        if (resolvedUid && (!isMasquerading || resolvedUid !== adminAuthUid)) {
          studentLookups.push(
            getDocs(query(collection(dbInst, "individualStudents"), where("userId", "==", resolvedUid)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null),
            getDocs(query(collection(dbInst, "students"), where("userId", "==", resolvedUid)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null),
            getDocs(query(collection(dbInst, "individualStudents"), where("firebaseUid", "==", resolvedUid)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null),
            getDocs(query(collection(dbInst, "students"), where("firebaseUid", "==", resolvedUid)))
              .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
              .catch(() => null)
          );
        }
        if (cachedUsername && !isMasquerading) {
          const cleanUser = cachedUsername.toLowerCase().replace(/^@/, "").trim();
          if (cleanUser) {
            studentLookups.push(
              getDocs(query(collection(dbInst, "individualStudents"), where("username", "==", cleanUser)))
                .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
                .catch(() => null),
              getDocs(query(collection(dbInst, "students"), where("username", "==", cleanUser)))
                .then((s) => s.docs?.forEach((d) => populateFromStudentDoc(d.data(), d.id)))
                .catch(() => null)
            );
          }
        }
      }
      await Promise.all(studentLookups);

      // Fallback lookup by student name or email when student doc ID / class / school was not hydrated directly
      const targetEmailLower = String(
        (isMasquerading ? impTarget?.email : user?.email) || ""
      )
        .trim()
        .toLowerCase();
      const targetNameNorm = String(resolvedName || impTarget?.name || "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
      if ((!resolvedClass || !resolvedSchId || studentIdSet.size <= 1) && (targetNameNorm || targetEmailLower)) {
        const fallbackQueries: Promise<any>[] = [];
        for (const dbInst of allDbs) {
          if (targetEmailLower) {
            fallbackQueries.push(
              getDocs(query(collection(dbInst, "students"), where("email", "==", targetEmailLower), limit(10))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(dbInst, "individualStudents"), where("email", "==", targetEmailLower), limit(10))).catch(() => ({ docs: [] } as any))
            );
          }
          const exactName = String(resolvedName || impTarget?.name || "").trim();
          if (exactName) {
            fallbackQueries.push(
              getDocs(query(collection(dbInst, "students"), where("fullName", "==", exactName), limit(10))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(dbInst, "individualStudents"), where("fullName", "==", exactName), limit(10))).catch(() => ({ docs: [] } as any))
            );
          }
        }
        const fallbackSnaps = await Promise.all(fallbackQueries);
        for (const snap of fallbackSnaps) {
          for (const d of snap.docs || []) {
            const sd = d.data() || {};
            const docEmail = String(sd.email || "").trim().toLowerCase();
            const docNames = [sd.fullName, sd.studentName, sd.name]
              .map((v) => String(v || "").replace(/\s+/g, " ").trim().toLowerCase())
              .filter(Boolean);
            const emailMatches = Boolean(targetEmailLower && docEmail && docEmail === targetEmailLower);
            const nameMatches = Boolean(targetNameNorm && docNames.includes(targetNameNorm));
            if (emailMatches || nameMatches) {
              populateFromStudentDoc(sd, d.id);
            }
          }
        }
      }

      const normalizeCompact = (val: unknown) =>
        String(val || "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "");

      let matchedSchoolDoc: { id: string; data: Record<string, any> } | null = null;
      if (resolvedSchId) {
        addAlias(resolvedSchId);
        for (const dbInst of allDbs) {
          const schSnap = await getDoc(doc(dbInst, "schools", resolvedSchId)).catch(() => null);
          if (schSnap?.exists()) {
            matchedSchoolDoc = { id: schSnap.id, data: schSnap.data() || {} };
            break;
          }
          const [bySchoolIdSnap, bySchoolCodeSnap, byCodeSnap] = await Promise.all([
            getDocs(query(collection(dbInst, "schools"), where("schoolId", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
            getDocs(query(collection(dbInst, "schools"), where("schoolCode", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
            getDocs(query(collection(dbInst, "schools"), where("code", "==", resolvedSchId))).catch(
              () => ({ docs: [] } as any)
            ),
          ]);
          const found =
            bySchoolIdSnap.docs?.[0] || bySchoolCodeSnap.docs?.[0] || byCodeSnap.docs?.[0];
          if (found) {
            matchedSchoolDoc = { id: found.id, data: found.data() || {} };
            break;
          }
        }
      }

      if (!matchedSchoolDoc && (resolvedSchName || resolvedSchId)) {
        const normalizedTargetName = String(resolvedSchName || resolvedSchId)
          .replace(/\s+/g, " ")
          .trim()
          .toLowerCase();
        const compactTarget = normalizeCompact(resolvedSchName || resolvedSchId);
        const allSchoolsSnaps = await Promise.all(
          allDbs.map((dbInst) =>
            cachedRead(
              "student_exams_schools_catalog_v1",
              10 * 60 * 1000,
              () => getDocs(query(collection(dbInst, "schools"), limit(150)))
            ).catch(() => ({ docs: [] } as any))
          )
        );
        for (const allSchoolsSnap of allSchoolsSnaps) {
          const byNameDoc = (allSchoolsSnap.docs || []).find((d: any) => {
            const sd = d.data() || {};
            return [sd.name, sd.schoolName, sd.institutionName, d.id, sd.schoolId, sd.schoolCode].some(
              (v) => {
                const candidate = String(v || "").replace(/\s+/g, " ").trim().toLowerCase();
                if (!candidate) return false;
                if (candidate === normalizedTargetName) return true;
                const compactCand = normalizeCompact(candidate);
                return Boolean(
                  compactTarget &&
                    compactCand &&
                    (compactTarget === compactCand ||
                      (compactTarget.length >= 10 &&
                        compactCand.length >= 10 &&
                        (compactTarget.includes(compactCand) || compactCand.includes(compactTarget))))
                );
              }
            );
          });
          if (byNameDoc) {
            matchedSchoolDoc = { id: byNameDoc.id, data: byNameDoc.data() || {} };
            break;
          }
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
          const schoolProgramLookupIds = Array.from(
            new Set(
              [matchedSchoolDoc.id, s.schoolId, s.code, s.schoolCode]
                .map((v) => String(v || "").trim())
                .filter(Boolean)
            )
          ).slice(0, 6);
          const spSnaps = await Promise.all(
            allDbs.flatMap((dbInst) =>
              schoolProgramLookupIds.map((sid) =>
                getDocs(
                  query(collection(dbInst, "schoolPrograms"), where("schoolId", "==", sid))
                ).catch(() => ({ docs: [] } as any))
              )
            )
          );
          spSnaps.forEach((spSnap) => {
            (spSnap.docs || []).forEach((spDoc: any) => {
              const sp = spDoc.data() || {};
              if (spDoc.id) programIdSet.add(String(spDoc.id).trim());
              collectPrograms(sp);
              if (sp.title) programTitleSet.add(String(sp.title).trim());
              if (sp.name) programTitleSet.add(String(sp.name).trim());
            });
          });
        } catch {
          // non-fatal
        }
      }
    } catch (e) {
      console.warn("Could not load user profile doc:", e);
    }

    const canonicalClass =
      resolvedClass && !PLACEHOLDER_CLASSES.has(resolvedClass.toLowerCase())
        ? normalizeClassName(resolvedClass, "") || resolvedClass
        : "";
    const cleanSchoolName = resolvePartnerSchoolName(resolvedSchName);
    if (cleanSchoolName) addAlias(cleanSchoolName);

    if (!isMasquerading) {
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
    }

    const ctx = {
      id: resolvedDocId || resolvedUid,
      uid: resolvedUid,
      studentIds: Array.from(studentIdSet),
      schoolId: resolvedSchId,
      schoolAliases: Array.from(aliasSet),
      schoolName: cleanSchoolName,
      class: canonicalClass,
      name: resolvedName,
      hasLinkedParent: resolvedHasLinkedParent,
      programIds: Array.from(programIdSet),
      programTitles: Array.from(programTitleSet),
    };
    setStudentInfo(ctx);
    setPortalCache("student_exam_context_v6", ctx, { roleHint: "student", sessionOnly: true });
    return ctx;
  };

  // 2. Load Examinations with Canonical Class Matching
  const load = async (forceRefresh = false) => {
    const effective = getEffectiveAuth();
    const isMasquerading = Boolean(effective.isMasquerading && getActiveImpersonation()?.targetUser);

    const cachedExams = !forceRefresh
      ? getPortalCache<ExamCard[]>("student_exams_list_v5", "student", 10 * 60 * 1000)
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

      // 1. Try server endpoint only when NOT in Admin Impersonation (otherwise the Bearer token belongs to the Admin, not the student)
      let serverLoadedAuthoritatively = false;
      let serverQuotaError = false;
      try {
        if (auth.currentUser && !isMasquerading) {
          const token = await auth.currentUser.getIdToken();
          const response = await fetch("/.netlify/functions/student-examinations", {
            headers: { Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
          });
          if (response.ok) {
            const data = await response.json().catch(() => ({}));
            if (!data.fallback && Array.isArray(data.exams)) {
              serverLoadedAuthoritatively = true;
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
          } else if (response.status === 503) {
            const errData = await response.json().catch(() => ({}));
            if (errData?.code === "QUOTA_EXHAUSTED" || /quota|resource-exhausted/i.test(String(errData?.error || ""))) {
              serverQuotaError = true;
            }
          }
        }
      } catch (apiErr) {
        console.warn("Server student-examinations notice, engaging direct Firestore fallback:", apiErr);
      }

      // 2. Direct Firestore merge ONLY when server endpoint was unavailable or during Admin Impersonation.
      // Under hardened firestore.rules, jdiExams and jdiExamAttempts are server-only for students, so skipping
      // redundant client scans after an authoritative server response avoids guaranteed permission-denied errors and cuts reads by >90%.
      const studentClass = ctx.class || (isMasquerading ? "" : sessionStorage.getItem("studentClass") || "");
      const currentSchId = ctx.schoolId || (isMasquerading ? "" : sessionStorage.getItem("schoolId") || "");
      const currentUid = isMasquerading ? ctx.uid : auth.currentUser?.uid || ctx.uid || "";
      const currentStudentId =
        ctx.id || (isMasquerading ? "" : sessionStorage.getItem("studentDocId") || "");

      const allDbs = getAllClientDatabases();
      const rawDocsMap = new Map<string, any>();
      let examReadPermissionDenied = false;
      let examReadQuotaHit = serverQuotaError;
      const handleExamReadErr = (err: any) => {
        const code = String(err?.code || "").toLowerCase();
        const msg = String(err?.message || "").toLowerCase();
        if (code.includes("resource-exhausted") || msg.includes("quota")) {
          examReadQuotaHit = true;
        }
        if (code.includes("permission-denied") || code.includes("unauthenticated")) {
          examReadPermissionDenied = true;
        }
        logInternalDiagnostic("StudentExaminations::ReadCollection", err);
        return { docs: [] } as any;
      };
      const [jdiSnaps, schoolExamsSnaps, legacyExamsSnaps] = serverLoadedAuthoritatively
        ? [[], [], []]
        : await Promise.all([
            Promise.all(
              allDbs.map((dbInst) =>
                getDocs(query(collection(dbInst, "jdiExams"), limit(150))).catch(handleExamReadErr)
              )
            ),
            Promise.all(
              allDbs.map((dbInst) =>
                getDocs(query(collection(dbInst, "schoolExams"), limit(150))).catch(handleExamReadErr)
              )
            ),
            Promise.all(
              allDbs.map((dbInst) =>
                getDocs(query(collection(dbInst, "exams"), limit(150))).catch(() => ({ docs: [] } as any))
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

      const studentIdentitySet = new Set(
        [...ctx.studentIds, currentStudentId, currentUid]
          .map((v) => String(v || "").trim())
          .filter(Boolean)
      );

      // Collect examIds from in-app assessment notifications sent directly to this student (only needed in direct client fallback)
      const notifiedExamIds = new Set<string>();
      if (!serverLoadedAuthoritatively && studentIdentitySet.size > 0) {
        try {
          const identityList = Array.from(studentIdentitySet).slice(0, 6);
          const notifSnaps = await Promise.all(
            allDbs.flatMap((dbInst) =>
              identityList.flatMap((sid) => [
                getDocs(
                  query(collection(dbInst, "notifications"), where("recipientId", "==", sid), limit(40))
                ).catch(() => ({ docs: [] } as any)),
                getDocs(
                  query(collection(dbInst, "notifications"), where("studentId", "==", sid), limit(40))
                ).catch(() => ({ docs: [] } as any)),
                getDocs(
                  query(collection(dbInst, "jdiNotifications"), where("recipientUid", "==", sid), limit(40))
                ).catch(() => ({ docs: [] } as any)),
              ])
            )
          );
          notifSnaps.forEach((nSnap) => {
            (nSnap.docs || []).forEach((nd: any) => {
              const n = nd.data() || {};
              const directExamId = String(n.examId || n.assessmentId || "").trim();
              if (directExamId) {
                notifiedExamIds.add(directExamId);
              }
              const docIdStr = String(nd.id || "");
              if (docIdStr) {
                allRawExams.forEach((rawEx: any) => {
                  const exId = String(rawEx.id || "").trim();
                  if (exId && docIdStr.includes(exId)) {
                    notifiedExamIds.add(exId);
                  }
                });
              }
            });
          });
        } catch {
          // non-fatal
        }
      }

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
            notifiedExamIds: Array.from(notifiedExamIds),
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

      // Purge any draft, archived, or non-eligible assessments that might have been returned by a stale endpoint
      const eligibleExamIdSet = new Set(classEligibleExams.map((e: any) => String(e.id)));
      allRawExams.forEach((exam: any) => {
        const exId = String(exam.id);
        const canonicalStatus = resolveCanonicalExamStatus(exam, now);
        if (
          canonicalStatus === "draft" ||
          canonicalStatus === "archived" ||
          !eligibleExamIdSet.has(exId)
        ) {
          examMap.delete(exId);
        }
      });

      const attemptKeys = Array.from(new Set([currentUid, currentStudentId].filter(Boolean)));
      const attemptsSnaps = serverLoadedAuthoritatively
        ? []
        : await Promise.all(
            allDbs.flatMap((dbInst) =>
              attemptKeys.length > 0
                ? [
                    getDocs(query(collection(dbInst, "jdiExamAttempts"), where("studentUid", "in", attemptKeys.slice(0, 10)), limit(100))).catch(() => ({ docs: [] } as any)),
                    getDocs(query(collection(dbInst, "jdiExamAttempts"), where("studentId", "in", attemptKeys.slice(0, 10)), limit(100))).catch(() => ({ docs: [] } as any)),
                    getDocs(query(collection(dbInst, "jdiExamAttempts"), where("userId", "in", attemptKeys.slice(0, 10)), limit(100))).catch(() => ({ docs: [] } as any)),
                  ]
                : []
            )
          );
      const attemptsByExam: Record<string, any> = {};

      attemptsSnaps.forEach((attemptsSnap) => {
        attemptsSnap.docs?.forEach((ad: any) => {
          const a = ad.data();
          const attemptStudentUid = String(a.studentUid || "").trim();
          const attemptStudentId = String(a.studentId || "").trim();
          if (
            (attemptStudentUid && studentIdentitySet.has(attemptStudentUid)) ||
            (attemptStudentId && studentIdentitySet.has(attemptStudentId))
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
              !isMasquerading &&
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
              !isMasquerading &&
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
            // Never leak unreleased Draft external exam results to students
            if (a.externalResultEntry && !isReleased) {
              return;
            }
            const prev = attemptsByExam[examKey];
            const isCurrentInProgress = effectiveStatus.toLowerCase() === "in_progress";
            const isPrevInProgress = prev
              ? String(prev.attemptStatus || "").toLowerCase() === "in_progress"
              : false;
            const prevStartedMs = Number(prev?.startedAtMs || 0);

            const submittedAtMs = Math.max(
              toTimestampMs(a.submittedAt),
              toTimestampMs(a.releasedAt),
              toTimestampMs(a.updatedAt),
              startedAtMs
            );
            const prevSubmittedMs = Number(prev?.submittedAtMs || prev?.startedAtMs || 0);

            // Always prioritize an active in_progress attempt, or the most recent attempt by submittedAtMs / startedAtMs
            const shouldReplacePrev =
              !prev ||
              (isCurrentInProgress && !isPrevInProgress) ||
              (isCurrentInProgress === isPrevInProgress &&
                Math.max(submittedAtMs, startedAtMs) >= Math.max(prevSubmittedMs, prevStartedMs));

            if (shouldReplacePrev) {
              attemptsByExam[examKey] = {
                attemptId: ad.id,
                attemptStatus: effectiveStatus,
                startedAtMs,
                submittedAt: a.submittedAt || a.updatedAt || a.startedAt || null,
                submittedAtMs,
                answers: a.answers || {},
                questions: Array.isArray(a.questionsSnapshot)
                  ? a.questionsSnapshot
                  : Array.isArray(a.questions)
                  ? a.questions
                  : undefined,
                questionResults: Array.isArray(a.questionResults) ? a.questionResults : [],
                externalResultEntry: Boolean(a.externalResultEntry),
                entryMode: a.entryMode || undefined,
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
          !isMasquerading &&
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
        if (
          !isMasquerading &&
          String(exam._rawOriginalStatus || "").toLowerCase() === "scheduled" &&
          effectiveExamStatus === "active" &&
          from > 0 &&
          now >= from &&
          !isPastDeadline
        ) {
          const activeStudentUid = auth.currentUser?.uid || ctx.uid;
          allDbs.forEach((dbInst) => {
            setDoc(doc(dbInst, "jdiExams", String(exam.id)), { status: "active", updatedAt: serverTimestamp() }, { merge: true }).catch(() => undefined);
            setDoc(doc(dbInst, "schoolExams", String(exam.id)), { status: "active", updatedAt: serverTimestamp() }, { merge: true }).catch(() => undefined);
            if (activeStudentUid) {
              const notifDocId = `exam_active_${exam.id}_${activeStudentUid}`;
              const workLabel = getWorkTypeLabels(exam.workType, exam).singular;
              const requiresCode = ["TEST", "EXAMINATION"].includes(normalizeWorkType(exam.workType, exam));
              const codeInfo = requiresCode && exam.passcode ? ` • Passcode: ${String(exam.passcode).toUpperCase()}` : "";
              setDoc(
                doc(dbInst, "notifications", notifDocId),
                {
                  recipientId: activeStudentUid,
                  recipientUid: activeStudentUid,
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

        const examSortMs = Math.max(
          toTimestampMs(exam.manuallyReopenedAt),
          toTimestampMs(exam.manuallyOpenedAt),
          toTimestampMs(exam.activatedAt),
          toTimestampMs(exam.publishedAt),
          toTimestampMs(exam.updatedAt),
          toTimestampMs(exam.availableFrom),
          toTimestampMs(exam.createdAt)
        );
        const attemptCompletionMs = Math.max(
          Number(att.submittedAtMs || 0),
          toTimestampMs(att.submittedAt),
          toTimestampMs(att.releasedAt),
          toTimestampMs(existingServerItem?.releasedAt),
          Number(att.startedAtMs || 0)
        );
        const completedSortMs =
          attemptCompletionMs > 0
            ? attemptCompletionMs
            : Math.max(
                toTimestampMs(exam.manuallyClosedAt),
                toTimestampMs(exam.autoClosedAt),
                toTimestampMs(exam.updatedAt),
                toTimestampMs(exam.availableUntil),
                dueDateDeadline < Number.MAX_SAFE_INTEGER ? dueDateDeadline : 0,
                toTimestampMs(exam.createdAt)
              );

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
          assessmentLayout: exam.assessmentLayout || null,
          shuffleQuestions: Boolean(exam.shuffleQuestions),
          shuffleOptions: Boolean(exam.shuffleOptions),
          deliverables: exam.deliverables || "",
          learningResources: Array.isArray(exam.learningResources) ? exam.learningResources : [],
          ...att,
          completedSortMs,
          examSortMs,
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

      setExams(loadedExams);
      if (loadedExams.length === 0 && examReadQuotaHit) {
        setMessage({
          id: "list",
          text: "The database daily read quota has been reached. Please ask your administrator to switch to the standby database in Settings or retry after the Midnight PT (8:00 AM WAT) quota reset.",
          error: true,
        });
      } else if (loadedExams.length === 0 && !serverLoadedAuthoritatively && (examReadPermissionDenied || !auth.currentUser)) {
        setMessage({
          id: "list",
          text: "Your student sign-in session needs to be refreshed before active assessments can load. Please sign out and log back in with your student credentials.",
          error: true,
        });
      } else {
        setPortalCache("student_exams_list_v5", loadedExams, { roleHint: "student" });
      }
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
    let lastScope = buildActiveSessionScopeKey("student");
    const unsub = onAuthStateChanged(auth, (user) => {
      const nextScope = buildActiveSessionScopeKey("student");
      if ((user && user.uid !== lastUid) || nextScope !== lastScope) {
        lastUid = user?.uid || "";
        lastScope = nextScope;
        void load(true);
      }
    });
    const onScopeChanged = () => {
      lastScope = buildActiveSessionScopeKey("student");
      void load(true);
    };
    window.addEventListener("jaystar:session-scope-changed", onScopeChanged);
    return () => {
      unsub();
      window.removeEventListener("jaystar:session-scope-changed", onScopeChanged);
    };
  }, []);

  const filtered = useMemo(() => {
    const matching = exams.filter((e) => {
      if (workTypeTab !== "ALL" && normalizeWorkType(e.workType, e) !== workTypeTab) {
        return false;
      }
      return e.status === tab;
    });

    return [...matching].sort((a, b) => {
      if (tab === "completed") {
        // Prioritize assessments the student actually submitted/completed over unattempted closed assessments,
        // and within each group order strictly from newest (most recently completed) down to oldest.
        const aHasAttempt = Boolean(a.attemptId) ? 1 : 0;
        const bHasAttempt = Boolean(b.attemptId) ? 1 : 0;
        if (bHasAttempt !== aHasAttempt) {
          return bHasAttempt - aHasAttempt;
        }
        const bTime = Number(b.completedSortMs || b.submittedAtMs || b.examSortMs || 0);
        const aTime = Number(a.completedSortMs || a.submittedAtMs || a.examSortMs || 0);
        if (bTime !== aTime) {
          return bTime - aTime;
        }
      } else if (tab === "active") {
        const bTime = Number(b.examSortMs || b.completedSortMs || 0);
        const aTime = Number(a.examSortMs || a.completedSortMs || 0);
        if (bTime !== aTime) {
          return bTime - aTime;
        }
      } else if (tab === "upcoming") {
        const aFrom = toTimestampMs(a.availableFrom) || Number.MAX_SAFE_INTEGER;
        const bFrom = toTimestampMs(b.availableFrom) || Number.MAX_SAFE_INTEGER;
        if (aFrom !== bFrom) {
          return aFrom - bFrom;
        }
      }
      return String(a.title || "").localeCompare(String(b.title || ""));
    });
  }, [exams, tab, workTypeTab]);

  const upcomingCount = useMemo(
    () => exams.filter((e) => e.status === "upcoming").length,
    [exams]
  );
  const activeCount = useMemo(() => exams.filter((e) => e.status === "active").length, [exams]);
  const completedCount = useMemo(
    () => exams.filter((e) => e.status === "completed").length,
    [exams]
  );

  // Open a completed assessment directly on click (navigates to the attempt view or opens inline details modal)
  const handleOpenCompletedAssessment = (exam: ExamCard) => {
    const isExternal = exam.deliveryMode === "EXTERNAL_LINK";
    const isCodingLab = exam.deliveryMode === "CODING_LAB";
    if (!isExternal && exam.attemptId) {
      navigate(
        isCodingLab
          ? `/coding-lab/assessment/${encodeURIComponent(exam.attemptId)}`
          : `/portal/student/exams/${encodeURIComponent(exam.attemptId)}`
      );
      return;
    }
    setPreviewCompletedExam(exam);
  };

  // Download Official Assessment Report PDF directly from the completed list context menu
  const handleDownloadCompletedReport = async (exam: ExamCard) => {
    const isReleased = Boolean(exam.releasedAt || exam.resultReleased);
    if (!exam.attemptId || !isReleased) {
      handleOpenCompletedAssessment(exam);
      return;
    }
    setDownloadingReportId(exam.id);
    try {
      let attemptRecord: Record<string, any> = {
        id: exam.attemptId,
        examId: exam.id,
        examTitle: exam.title,
        studentName: studentInfo.name || "Student",
        className: studentInfo.class || exam.targetClass || "General",
        schoolId: studentInfo.schoolId || exam.schoolId || "",
        schoolName: studentInfo.schoolName || exam.schoolName || "",
        score: exam.score,
        maxScore: exam.maxScore,
        percentage: exam.percentage,
        status: exam.attemptStatus || "submitted",
        submittedAt: exam.submittedAt,
        releasedAt: exam.releasedAt,
        resultReleased: true,
        feedback: exam.feedback || "",
        answers: exam.answers || {},
        questionResults: exam.questionResults || [],
      };

      for (const dbInst of getAllClientDatabases()) {
        const snap = await getDoc(doc(dbInst, "jdiExamAttempts", exam.attemptId)).catch(() => null);
        if (snap?.exists()) {
          attemptRecord = { ...attemptRecord, ...snap.data(), id: snap.id };
          break;
        }
      }

      const pdfBytes = await generateExamReportPdf(
        attemptRecord,
        {
          id: exam.id,
          title: exam.title,
          subject: exam.subject,
          workType: exam.workType,
          schoolId: exam.schoolId || studentInfo.schoolId,
          schoolName: exam.schoolName || studentInfo.schoolName,
          maxScore: exam.maxScore,
          durationMinutes: exam.durationMinutes,
          questions: Array.isArray(exam.questions) ? exam.questions : [],
        },
        { callerRole: "STUDENT", includeAnswerKey: true }
      );

      const blob = new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeTitle = String(exam.title || "Assessment_Report")
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "");
      a.download = `${safeTitle}_Official_Report.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      logInternalDiagnostic("StudentExaminations::DownloadReport", err);
      // Fallback to opening the attempt report page where the student can print/download
      handleOpenCompletedAssessment(exam);
    } finally {
      setDownloadingReportId(null);
    }
  };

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
    const canBypassPasscodeOnRetake =
      isRetake &&
      Boolean(targetExam?.attemptId) &&
      (targetExam?.limitOneAttempt === false ||
        Number(targetExam?.maxAttempts || 1) > 1 ||
        (targetExam?.attemptStatus === "expired" && Boolean(targetExam?.hasEmptyExpiredAttempt)));
    const requiresCode =
      !canBypassPasscodeOnRetake &&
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
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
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

        // Re-check latest Firestore assessment status & rich layout before creating an attempt
        let latestExamData: any = targetExam;
        for (const dbInst of getAllClientDatabases()) {
          const jdiSnap = await getDoc(doc(dbInst, "jdiExams", examId)).catch(() => null);
          if (jdiSnap?.exists()) {
            latestExamData = mergeExamRecordByPrecedence(latestExamData, jdiSnap.data(), "jdiExams");
          }
          const schSnap = await getDoc(doc(dbInst, "schoolExams", examId)).catch(() => null);
          if (schSnap?.exists()) {
            latestExamData = mergeExamRecordByPrecedence(latestExamData, schSnap.data(), "schoolExams");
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

          const storedPlain = String(latestExamData.passcode || targetExam.passcode || "").trim().toUpperCase();
          const storedHash = String(latestExamData.passcodeHash || targetExam.passcodeHash || "").trim().toLowerCase();

          const isValid =
            (storedPlain && storedPlain === cleanInput) || (storedHash && storedHash === inputHash);
          if (!isValid) {
            throw new Error(
              "Invalid assessment passcode. Please contact your tutor or school coordinator."
            );
          }
        }

        if (isExternalExam) {
          unlockedExternalUrl = String(latestExamData.externalUrl || targetExam.externalUrl || "").trim();
          if (!unlockedExternalUrl) {
            throw new Error("The external assessment link has not been configured by the tutor.");
          }
        } else {
          const newAttemptId = `att_${Date.now().toString(36)}_${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          const hasTimeLimit =
            latestExamData.hasTimeLimit !== undefined
              ? Boolean(latestExamData.hasTimeLimit)
              : Number(latestExamData.durationMinutes) > 0;
          const durationMin = hasTimeLimit
            ? Math.max(1, Number(latestExamData.durationMinutes) || 30)
            : 0;
          const deadlineAt =
            durationMin > 0
              ? new Date(Date.now() + durationMin * 60 * 1000).toISOString()
              : null;
          const maxScore = computeExamMaxScore(latestExamData);
          const schoolName = resolvePartnerSchoolName(
            latestExamData.schoolName,
            targetExam.schoolName,
            studentInfo.schoolName,
            sessionStorage.getItem("schoolName") || ""
          );

          const examQuestions =
            Array.isArray(latestExamData.questions) && latestExamData.questions.length > 0
              ? latestExamData.questions
              : Array.isArray(targetExam.questions)
              ? targetExam.questions
              : [];
          const ordering = generateAttemptOrdering(latestExamData, examQuestions);
          const effectiveUnlock = getEffectiveAuth();
          const isUnlockMasquerading = Boolean(
            effectiveUnlock.isMasquerading && getActiveImpersonation()?.targetUser
          );
          const attemptStudentUid = isUnlockMasquerading
            ? studentInfo.uid || studentInfo.id
            : auth.currentUser?.uid || studentInfo.uid;
          const attemptPayload = {
            id: newAttemptId,
            examId,
            examTitle: targetExam.title,
            studentUid: attemptStudentUid,
            studentId: studentInfo.id || attemptStudentUid || "student",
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
            allocatedDurationMinutes: durationMin > 0 ? durationMin : null,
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
      navigate(targetUrl);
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
      {/* OFFICIAL RELEASED ACADEMIC PERFORMANCE REPORTS (Hidden for parent-linked learners — delivered exclusively to Parent/Guardian) */}
      {!studentInfo.hasLinkedParent && (
        <>
          <ReleasedOfficialReportsSection
            viewerRole="STUDENT"
            studentId={studentInfo.id || undefined}
            schoolId={studentInfo.schoolId || undefined}
          />
          {!studentInfo.schoolId && (
            <IndividualStudentProgressReportsSection
              studentUid={studentInfo.uid || studentInfo.id}
              studentIds={studentInfo.studentIds}
            />
          )}
        </>
      )}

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

        {/* ASSESSMENT LIST (COMPLETED TAB) OR CARDS (ACTIVE / UPCOMING TABS) */}
        {loading ? (
          <ExamListSkeleton count={3} />
        ) : tab === "completed" ? (
          filtered.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Sorted from <strong className="text-slate-700 dark:text-slate-200">most recent</strong> to oldest. Click any assessment to view what you did, or right-click for more options.
                </span>
                <span className="font-semibold tabular-nums">
                  Showing {filtered.length} completed {filtered.length === 1 ? "assessment" : "assessments"}
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden shadow-xs">
                {filtered.map((exam, index) => {
                  const isExternal = exam.deliveryMode === "EXTERNAL_LINK";
                  const isCodingLab = exam.deliveryMode === "CODING_LAB";
                  const maxScore = computeExamMaxScore(exam);
                  const isReleased = Boolean(exam.releasedAt || exam.resultReleased);
                  const pct =
                    isReleased && typeof exam.score === "number"
                      ? calculateScorePercentage(exam.score, maxScore)
                      : undefined;
                  const typeLabels = getWorkTypeLabels(exam.workType, exam);
                  const completedTimeMs = Number(
                    exam.submittedAtMs || exam.completedSortMs || exam.examSortMs || 0
                  );
                  const completedDateText = formatCompletedTimestamp(completedTimeMs);
                  const canRetake =
                    !isExternal &&
                    Boolean(exam.attemptId) &&
                    exam.rawStatus !== "completed" &&
                    !isExamPastEffectiveDeadline(exam, Date.now()) &&
                    (exam.limitOneAttempt === false ||
                      Number(exam.maxAttempts || 1) > 1 ||
                      (exam.attemptStatus === "expired" && exam.hasEmptyExpiredAttempt));
                  const isMostRecent = index === 0 && Boolean(exam.attemptId);

                  return (
                    <div
                      key={exam.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleOpenCompletedAssessment(exam)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleOpenCompletedAssessment(exam);
                        }
                      }}
                      onContextMenu={(e) => completedRowMenu.openFromContextMenu(e, exam)}
                      aria-label={`Open completed ${typeLabels.lowerSingular} ${exam.title}`}
                      className="group relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-slate-50 dark:hover:bg-slate-800/60 focus:outline-none focus:bg-slate-50 dark:focus:bg-slate-800/60 transition-colors cursor-pointer select-none"
                    >
                      <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                        <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2.5 text-[#1E293B] dark:text-slate-200 shrink-0 group-hover:bg-white dark:group-hover:bg-slate-700 transition-colors">
                          {isCodingLab ? (
                            <Code2 size={20} />
                          ) : isExternal ? (
                            <ExternalLink size={20} />
                          ) : (
                            <BookOpenCheck size={20} />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                            <span className="font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                              {typeLabels.singular}
                            </span>
                            {isMostRecent && (
                              <span className="inline-flex items-center rounded-md bg-red-50 dark:bg-red-950/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-300 border border-red-200/80 dark:border-red-800/70">
                                Most Recent
                              </span>
                            )}
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                              ·
                            </span>
                            <span className="font-semibold text-slate-600 dark:text-slate-300 truncate">
                              {exam.subject}
                            </span>
                            {completedDateText && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                  ·
                                </span>
                                <span className="font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                  {exam.attemptId ? `Completed ${completedDateText}` : `Closed ${completedDateText}`}
                                </span>
                              </>
                            )}
                          </div>

                          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white group-hover:text-[#B91C1C] dark:group-hover:text-red-400 transition-colors truncate">
                            {exam.title}
                          </h3>

                          {isReleased && exam.feedback && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-1">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Tutor Remark:{" "}
                              </span>
                              {exam.feedback}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-end gap-2.5 sm:gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800/80 shrink-0">
                        {/* Status & Official Score Pill */}
                        {isReleased && exam.score !== undefined ? (
                          <div className="inline-flex items-center gap-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-3 py-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-200 tabular-nums">
                            <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>
                              {exam.score} / {maxScore} ({pct}%)
                            </span>
                          </div>
                        ) : exam.attemptId ? (
                          <div className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                            <Clock3 size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>Submitted · Awaiting Release</span>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                            <span>Closed</span>
                          </div>
                        )}

                        <div
                          className="inline-flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenCompletedAssessment(exam)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                          >
                            <Eye size={14} />
                            <span>{exam.attemptId ? "View Work" : "View Details"}</span>
                          </button>

                          {isReleased && exam.attemptId && !isExternal && (
                            <button
                              type="button"
                              disabled={downloadingReportId === exam.id}
                              onClick={() => void handleDownloadCompletedReport(exam)}
                              title="Download Official Assessment Report (PDF)"
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] dark:bg-slate-800 hover:bg-[#0F172A] dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <Download size={13} />
                              <span className="hidden md:inline">
                                {downloadingReportId === exam.id ? "PDF…" : "Report"}
                              </span>
                            </button>
                          )}

                          {canRetake && (
                            <button
                              type="button"
                              disabled={busy === exam.id}
                              onClick={() =>
                                void unlock(
                                  exam.id,
                                  exam.passcode || passcodes[exam.id] || "",
                                  true
                                )
                              }
                              title={`Retake ${typeLabels.singular}`}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <RotateCcw size={13} />
                              <span className="hidden lg:inline">Retake</span>
                            </button>
                          )}

                          <RowActionMenuButton
                            onClick={(e) => completedRowMenu.openFromButton(e, exam)}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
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

                      {((!isExternal && exam.attemptStatus) || (isExternal && isReleased)) && (
                        <div className="mt-2.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 tabular-nums">
                          <span>
                            Status:{" "}
                            <span className="capitalize font-bold text-slate-900 dark:text-white">
                              {isReleased ? "Released" : (exam.attemptStatus || "").replace("_", " ")}
                            </span>
                          </span>
                          {isReleased && exam.score !== undefined ? (
                            <span className="text-slate-900 dark:text-white font-bold">
                              · Official Score: {exam.score} / {maxScore} ({pct}%)
                            </span>
                          ) : !isExternal && ["submitted", "expired", "graded"].includes(exam.attemptStatus || "") ? (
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
                            navigate(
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
                            navigate(
                              isCodingLab
                                ? `/coding-lab/assessment/${encodeURIComponent(exam.attemptId!)}`
                                : `/portal/student/exams/${encodeURIComponent(exam.attemptId!)}`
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

                  {/* RELEASED EXTERNAL LINK RESULT ACTIONS */}
                  {isExternal && isReleased && exam.attemptId && (
                    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setPreviewCompletedExam(exam)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[#1E293B] dark:border-slate-600 bg-white dark:bg-slate-800 px-5 py-2.5 text-sm font-bold text-[#1E293B] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        <Eye size={16} />
                        View Released Result &amp; Breakdown
                      </button>
                      <button
                        type="button"
                        disabled={downloadingReportId === exam.id}
                        onClick={() => void handleDownloadCompletedReport(exam)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] dark:bg-slate-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-[#0F172A] dark:hover:bg-slate-600 disabled:opacity-50 cursor-pointer"
                      >
                        <Download size={16} />
                        {downloadingReportId === exam.id ? "Generating PDF…" : "Download Official Report PDF"}
                      </button>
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
                                    name={`jdi_exam_access_token_${exam.id}`}
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="characters"
                                    spellCheck={false}
                                    data-lpignore="true"
                                    data-1p-ignore="true"
                                    data-bwignore="true"
                                    data-form-type="other"
                                    value={passcodes[exam.id] || ""}
                                    onChange={(e) =>
                                      setPasscodes((prev) => ({ ...prev, [exam.id]: e.target.value }))
                                    }
                                    type="text"
                                    style={
                                      visible[exam.id] === false
                                        ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                                        : undefined
                                    }
                                    maxLength={128}
                                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 pr-12 text-slate-900 dark:text-white outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-slate-200 dark:focus:ring-slate-700 text-sm font-semibold tracking-wider"
                                    placeholder="Enter passcode (e.g. JDI-XXXXXX)"
                                  />
                                  <button
                                    type="button"
                                    aria-label={visible[exam.id] === false ? "Show passcode" : "Hide passcode"}
                                    onClick={() =>
                                      setVisible((prev) => ({
                                        ...prev,
                                        [exam.id]: prev[exam.id] === false ? true : false,
                                      }))
                                    }
                                    className="absolute right-3 top-3.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                                  >
                                    {visible[exam.id] === false ? <Eye size={18} /> : <EyeOff size={18} />}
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

      {/* FLOATING RIGHT-CLICK / ACTION CONTEXT MENU FOR COMPLETED ASSESSMENTS */}
      <FloatingActionMenu
        coords={completedRowMenu.coords}
        title={completedRowMenu.state?.data?.title || "Completed Assessment Options"}
        onClose={completedRowMenu.close}
        items={(() => {
          const item = completedRowMenu.state?.data;
          if (!item) return [];
          const isExternal = item.deliveryMode === "EXTERNAL_LINK";
          const isReleased = Boolean(item.releasedAt || item.resultReleased);
          const typeLabels = getWorkTypeLabels(item.workType, item);
          const mediaUrl = item.learningVideoUrl || item.videoUrl || item.resourceUrl || "";
          const canRetake =
            !isExternal &&
            Boolean(item.attemptId) &&
            item.rawStatus !== "completed" &&
            !isExamPastEffectiveDeadline(item, Date.now()) &&
            (item.limitOneAttempt === false ||
              Number(item.maxAttempts || 1) > 1 ||
              (item.attemptStatus === "expired" && item.hasEmptyExpiredAttempt));

          const actions: RowActionItem[] = [
            {
              id: "open-work",
              label: item.attemptId
                ? `Open & View What You Did (${typeLabels.singular})`
                : `View ${typeLabels.singular} Summary`,
              icon: <Eye size={15} />,
              onClick: () => handleOpenCompletedAssessment(item),
            },
            {
              id: "quick-summary",
              label: "Quick Summary & Instructions",
              icon: <FileText size={15} />,
              onClick: () => setPreviewCompletedExam(item),
            },
            {
              id: "download-report",
              label:
                isReleased && item.attemptId
                  ? "Download Official Report (PDF)"
                  : item.attemptId && !isExternal
                  ? "Download Report (Awaiting Tutor Release)"
                  : "Official PDF Report Unavailable",
              icon: isReleased && item.attemptId ? <Download size={15} /> : <Lock size={15} />,
              disabled: !isReleased || !item.attemptId,
              dividerBefore: true,
              onClick: () => {
                void handleDownloadCompletedReport(item);
              },
            },
          ];

          if (mediaUrl) {
            actions.push({
              id: "open-resource",
              label: "View Attached Learning Resource",
              icon: <BookOpenCheck size={15} />,
              onClick: () => setPreviewCompletedExam(item),
            });
          }

          if (canRetake) {
            actions.push({
              id: "retake",
              label: `Retake ${typeLabels.singular}`,
              icon: <RotateCcw size={15} />,
              dividerBefore: true,
              onClick: () => {
                void unlock(item.id, item.passcode || passcodes[item.id] || "", true);
              },
            });
          }

          return actions;
        })()}
      />

      {/* QUICK SUMMARY & INSTRUCTIONS MODAL FOR COMPLETED ASSESSMENTS */}
      {previewCompletedExam && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="completed-exam-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
          onClick={() => setPreviewCompletedExam(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl space-y-4 my-8"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const ex = previewCompletedExam;
              const isExternal = ex.deliveryMode === "EXTERNAL_LINK";
              const maxScore = computeExamMaxScore(ex);
              const isReleased = Boolean(ex.releasedAt || ex.resultReleased);
              const pct =
                isReleased && typeof ex.score === "number"
                  ? calculateScorePercentage(ex.score, maxScore)
                  : undefined;
              const typeLabels = getWorkTypeLabels(ex.workType, ex);
              const mediaUrl = ex.learningVideoUrl || ex.videoUrl || ex.resourceUrl || "";
              const completedTimeMs = Number(
                ex.submittedAtMs || ex.completedSortMs || ex.examSortMs || 0
              );
              const completedDateText = formatCompletedTimestamp(completedTimeMs);

              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div className="min-w-0">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                        {typeLabels.singular} · Completed
                      </span>
                      <h2
                        id="completed-exam-preview-title"
                        className="mt-1 text-lg sm:text-xl font-bold text-slate-900 dark:text-white break-words"
                      >
                        {ex.title}
                      </h2>
                      <p className="mt-0.5 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">
                        {ex.subject}
                        {!isExternal && maxScore > 0 ? ` · Total Marks: ${maxScore}` : ""}
                        {completedDateText ? ` · ${completedDateText}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewCompletedExam(null)}
                      aria-label="Close summary modal"
                      className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  {isReleased && ex.score !== undefined ? (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                            Official Released Score
                          </p>
                          <p className="mt-0.5 text-lg font-black text-emerald-950 dark:text-white tabular-nums">
                            {ex.score} / {maxScore} ({pct}%)
                          </p>
                        </div>
                        {ex.attemptId && (
                          <button
                            type="button"
                            disabled={downloadingReportId === ex.id}
                            onClick={() => void handleDownloadCompletedReport(ex)}
                            className="inline-flex items-center gap-2 rounded-xl bg-[#1E293B] dark:bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-[#0F172A] dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                          >
                            <Download size={14} />
                            {downloadingReportId === ex.id
                              ? "Generating PDF…"
                              : "Download Official Report PDF"}
                          </button>
                        )}
                      </div>

                      {Array.isArray((ex as any).questionResults) &&
                        (ex as any).questionResults.length > 0 && (
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5 max-h-60 overflow-y-auto">
                            <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                              Question-by-Question Breakdown
                            </p>
                            {(ex as any).questionResults.map((qr: any, idx: number) => (
                              <div
                                key={String(qr.questionId || idx)}
                                className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-xs space-y-1"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-bold text-slate-900 dark:text-white">
                                    Q{idx + 1}. {qr.prompt || "Question"}
                                  </span>
                                  <span className="font-black tabular-nums text-emerald-700 dark:text-emerald-300 shrink-0">
                                    {qr.pointsAwarded ?? 0} / {qr.maxPoints ?? 0}
                                  </span>
                                </div>
                                {qr.answer !== undefined && String(qr.answer).trim() !== "" && (
                                  <p className="text-slate-600 dark:text-slate-300">
                                    <span className="font-semibold">Your Answer:</span> {String(qr.answer)}
                                  </p>
                                )}
                                {qr.correctAnswer && (
                                  <p className="text-emerald-700 dark:text-emerald-300">
                                    <span className="font-semibold">Expected Answer:</span> {String(qr.correctAnswer)}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                    </div>
                  ) : ex.attemptId ? (
                    <div className="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 text-xs text-amber-900 dark:text-amber-200">
                      <span className="font-bold">Submitted &amp; Recorded:</span> Your submission is
                      saved. Official scores and the printable report will unlock once your tutor
                      releases the results. You can still open your submission below to view what you
                      answered.
                    </div>
                  ) : (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 text-xs text-slate-700 dark:text-slate-300">
                      This {typeLabels.lowerSingular} window has closed.
                    </div>
                  )}

                  {ex.description && (
                    <div className="space-y-1">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Instructions &amp; Description
                      </p>
                      <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {ex.description}
                      </p>
                    </div>
                  )}

                  {isReleased && ex.feedback && (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 text-xs text-slate-800 dark:text-slate-200">
                      <span className="font-bold text-[#1E293B] dark:text-white block mb-0.5">
                        Tutor Feedback:
                      </span>
                      {ex.feedback}
                    </div>
                  )}

                  {mediaUrl && (
                    <div>
                      <EmbeddedLearningMedia
                        url={mediaUrl}
                        title={`${ex.title} — Learning Resource`}
                        hideExternalLink={true}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                    {!isExternal && ex.attemptId && (
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewCompletedExam(null);
                          handleOpenCompletedAssessment(ex);
                        }}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-2.5 text-xs sm:text-sm font-bold text-white cursor-pointer"
                      >
                        <Eye size={15} />
                        Open Full Submission &amp; View What You Did
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewCompletedExam(null)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </main>
  );
}
