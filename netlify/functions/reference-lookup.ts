import type { Handler } from "@netlify/functions";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getDefaultAdminDb,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin";
import {
  coerceIsoString,
  collectCandidateNormalizedRefs,
  formatDocumentRefNo,
  normalizeReferenceCode,
  resolveAttemptReferenceNumber,
  resolveExamReferenceNumber,
  resolveTutorProgressReportReference,
  upsertAcademicReferenceIndex,
} from "../../api/_lib/document-reference";
import {
  computeExamMaxScore,
  calculateScorePercentage,
  isAttemptResultReleased,
  resolvePartnerSchoolName,
} from "../../api/_lib/jdi-assessment.js";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

const KNOWN_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

const ADMIN_ROLES = new Set([
  "ADMIN",
  "SUPER_ADMIN",
  "EDUCATION_ADMIN",
  "CONTENT_ADMIN",
  "SUPPORT_ADMIN",
  "SERVICES_ADMIN",
  "MARKETING_ADMIN",
]);
const TUTOR_ROLES = new Set(["TUTOR", "STAFF", "TEACHER", "INSTRUCTOR"]);
const SCHOOL_ROLES = new Set(["SCHOOL", "SCHOOL_ADMIN", "PARTNER_SCHOOL", "INSTITUTION_ADMIN"]);
const PARENT_ROLES = new Set(["PARENT", "GUARDIAN"]);

interface CallerAuthority {
  uid: string;
  email: string;
  name: string;
  role: string;
  isPlatformAdmin: boolean;
  isAuthorizedTutor: boolean;
  isSchoolAdmin: boolean;
  isParent: boolean;
  isStudent: boolean;
  authorizedSchoolIds: Set<string>;
  authorizedSchoolNames: Set<string>;
  authorizedStudentIds: Set<string>;
  parentLinkedStudentIds: Set<string>;
  ownStudentIds: Set<string>;
}

const normStr = (v: unknown) => String(v ?? "").trim();
const normUpper = (v: unknown) => normStr(v).toUpperCase();
const normLower = (v: unknown) => normStr(v).toLowerCase();

function computeLetterGrade(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "N/A";
  if (pct >= 80) return "A";
  if (pct >= 70) return "B";
  if (pct >= 60) return "C";
  if (pct >= 50) return "D";
  if (pct >= 40) return "E";
  return "F";
}

function classifyOfficialReportType(reportType: string): {
  recordType: string;
  recordTypeLabel: string;
} {
  switch (String(reportType || "").toUpperCase()) {
    case "SCHOOL_SESSION":
      return { recordType: "SCHOOL_SESSION_REPORT", recordTypeLabel: "End-of-Session Report" };
    case "PRIVATE_PROGRAMME":
      return { recordType: "PRIVATE_PROGRAMME_REPORT", recordTypeLabel: "End-of-Programme Report" };
    case "PRIVATE_ANNUAL":
      return { recordType: "PRIVATE_ANNUAL_REPORT", recordTypeLabel: "End-of-Year Report" };
    default:
      return { recordType: "SCHOOL_TERM_REPORT", recordTypeLabel: "End-of-Term Report" };
  }
}

async function resolveCallerAuthority(db: Firestore, event: any): Promise<CallerAuthority> {
  const authHeader = event.headers?.authorization || event.headers?.Authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw Object.assign(new Error("Missing authentication token."), { statusCode: 401 });
  }
  const token = authHeader.slice(7).trim();
  const decoded = await adminAuth.verifyIdToken(token);
  const uid = decoded.uid;
  const email = normLower(decoded.email || "");

  const [userSnap, staffSnap] = await Promise.all([
    db.collection("users").doc(uid).get().catch(() => null),
    db.collection("staff").doc(uid).get().catch(() => null),
  ]);
  const userData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};
  const staffData = staffSnap?.exists ? (staffSnap.data() as Record<string, any>) : {};

  let role = normUpper(userData.role || staffData.role || (decoded as any).role || "STUDENT");
  if (KNOWN_ADMIN_EMAILS.has(email) || decoded.admin === true) {
    role = "SUPER_ADMIN";
  }

  const isPlatformAdmin = ADMIN_ROLES.has(role);
  const isAuthorizedTutor = !isPlatformAdmin && TUTOR_ROLES.has(role);
  const isSchoolAdmin = !isPlatformAdmin && !isAuthorizedTutor && SCHOOL_ROLES.has(role);
  const isParent = !isPlatformAdmin && !isAuthorizedTutor && !isSchoolAdmin && PARENT_ROLES.has(role);
  const isStudent = !isPlatformAdmin && !isAuthorizedTutor && !isSchoolAdmin && !isParent;

  const authorizedSchoolIds = new Set<string>();
  const authorizedSchoolNames = new Set<string>();
  const authorizedStudentIds = new Set<string>();
  const parentLinkedStudentIds = new Set<string>();
  const ownStudentIds = new Set<string>();

  const addSchool = (id?: unknown, name?: unknown) => {
    const sId = normStr(id);
    if (sId) authorizedSchoolIds.add(sId);
    const sName = normLower(name);
    if (sName) authorizedSchoolNames.add(sName);
  };

  if (isAuthorizedTutor) {
    for (const src of [userData, staffData]) {
      addSchool(src.schoolId, src.schoolName);
      addSchool(src.school_id, src.schoolName);
      addSchool(src.schoolDocId, src.schoolName);
      for (const field of ["assignedSchools", "schoolIds", "assignedSchoolIds"]) {
        if (Array.isArray(src[field])) {
          src[field].forEach((entry: any) => {
            if (typeof entry === "string") addSchool(entry);
            else if (entry && typeof entry === "object") addSchool(entry.schoolId || entry.id, entry.schoolName || entry.name);
          });
        }
      }
      for (const field of ["assignedStudentIds", "studentIds"]) {
        if (Array.isArray(src[field])) {
          src[field].forEach((id: any) => {
            const clean = normStr(id);
            if (clean) authorizedStudentIds.add(clean);
          });
        }
      }
    }

    const [
      tutorSchoolA,
      tutorSchoolB,
      tutorStudA,
      tutorStudB,
      indTutorA,
      indTutorB,
      schTutorA,
      schTutorB,
    ] = await Promise.all([
      db.collection("tutorSchoolAssignments").where("tutorId", "==", uid).limit(100).get().catch(() => null),
      db.collection("tutorSchoolAssignments").where("staffId", "==", uid).limit(100).get().catch(() => null),
      db.collection("tutorStudentAssignments").where("tutorId", "==", uid).limit(200).get().catch(() => null),
      db.collection("tutorStudentAssignments").where("staffId", "==", uid).limit(200).get().catch(() => null),
      db.collection("individualStudents").where("tutorId", "==", uid).limit(200).get().catch(() => null),
      db.collection("individualStudents").where("assignedTutorId", "==", uid).limit(200).get().catch(() => null),
      db.collection("students").where("tutorId", "==", uid).limit(200).get().catch(() => null),
      db.collection("students").where("assignedTutorId", "==", uid).limit(200).get().catch(() => null),
    ]);

    for (const snap of [tutorSchoolA, tutorSchoolB]) {
      snap?.docs.forEach((d) => {
        const data = d.data() || {};
        if (normUpper(data.status || "ACTIVE") === "INACTIVE" || normUpper(data.status || "ACTIVE") === "REVOKED") return;
        addSchool(data.schoolId || data.schoolDocId, data.schoolName);
      });
    }
    for (const snap of [tutorStudA, tutorStudB]) {
      snap?.docs.forEach((d) => {
        const data = d.data() || {};
        if (normUpper(data.status || "ACTIVE") === "INACTIVE" || normUpper(data.status || "ACTIVE") === "REVOKED") return;
        const sid = normStr(data.studentId || data.learnerId || data.studentDocId);
        if (sid) authorizedStudentIds.add(sid);
        if (data.studentUid) authorizedStudentIds.add(normStr(data.studentUid));
      });
    }
    for (const snap of [indTutorA, indTutorB, schTutorA, schTutorB]) {
      snap?.docs.forEach((d) => {
        const data = d.data() || {};
        authorizedStudentIds.add(d.id);
        if (data.firebaseUid) authorizedStudentIds.add(normStr(data.firebaseUid));
        if (data.schoolId) addSchool(data.schoolId, data.schoolName);
      });
    }
  } else if (isSchoolAdmin) {
    addSchool(userData.schoolId, userData.schoolName);
    addSchool(userData.school_id, userData.schoolName);
    addSchool(userData.schoolDocId, userData.schoolName);
    addSchool(uid, userData.schoolName);

    const [schByUid, schByEmail, schByContact] = await Promise.all([
      db.collection("schools").doc(uid).get().catch(() => null),
      email ? db.collection("schools").where("email", "==", email).limit(5).get().catch(() => null) : Promise.resolve(null),
      email ? db.collection("schools").where("contactEmail", "==", email).limit(5).get().catch(() => null) : Promise.resolve(null),
    ]);
    if (schByUid?.exists) {
      const sd = schByUid.data() || {};
      addSchool(schByUid.id, sd.name || sd.schoolName);
      if (sd.schoolCode) addSchool(sd.schoolCode);
    }
    for (const snap of [schByEmail, schByContact]) {
      snap?.docs.forEach((d) => {
        const sd = d.data() || {};
        addSchool(d.id, sd.name || sd.schoolName);
        if (sd.schoolCode) addSchool(sd.schoolCode);
      });
    }
  } else if (isParent) {
    const [pInd, pSch, pGuard] = await Promise.all([
      db.collection("individualStudents").where("parentId", "==", uid).limit(50).get().catch(() => null),
      db.collection("students").where("parentId", "==", uid).limit(50).get().catch(() => null),
      db.collection("individualStudents").where("guardianId", "==", uid).limit(50).get().catch(() => null),
    ]);
    for (const snap of [pInd, pSch, pGuard]) {
      snap?.docs.forEach((d) => {
        parentLinkedStudentIds.add(d.id);
        const data = d.data() || {};
        if (data.firebaseUid) parentLinkedStudentIds.add(normStr(data.firebaseUid));
      });
    }
  } else if (isStudent) {
    ownStudentIds.add(uid);
    if (userData.studentDocId) ownStudentIds.add(normStr(userData.studentDocId));
    const [sInd, sSch] = await Promise.all([
      db.collection("individualStudents").where("firebaseUid", "==", uid).limit(10).get().catch(() => null),
      db.collection("students").where("firebaseUid", "==", uid).limit(10).get().catch(() => null),
    ]);
    for (const snap of [sInd, sSch]) {
      snap?.docs.forEach((d) => ownStudentIds.add(d.id));
    }
  }

  return {
    uid,
    email,
    name: normStr(userData.fullName || userData.name || staffData.fullName || decoded.name || email || "Portal User"),
    role,
    isPlatformAdmin,
    isAuthorizedTutor,
    isSchoolAdmin,
    isParent,
    isStudent,
    authorizedSchoolIds,
    authorizedSchoolNames,
    authorizedStudentIds,
    parentLinkedStudentIds,
    ownStudentIds,
  };
}

function isRecordAuthorized(
  auth: CallerAuthority,
  meta: {
    studentId?: string;
    studentUid?: string;
    schoolId?: string;
    schoolName?: string;
    tutorId?: string;
    createdBy?: string;
    parentId?: string;
    isReleased?: boolean;
  }
): boolean {
  if (auth.isPlatformAdmin) return true;

  const stuIds = [normStr(meta.studentId), normStr(meta.studentUid)].filter(Boolean);
  const sId = normStr(meta.schoolId);
  const sName = normLower(meta.schoolName);

  if (auth.isAuthorizedTutor) {
    if (normStr(meta.tutorId) === auth.uid || normStr(meta.createdBy) === auth.uid) return true;
    if (stuIds.some((id) => auth.authorizedStudentIds.has(id))) return true;
    if (sId && auth.authorizedSchoolIds.has(sId)) return true;
    if (sName && auth.authorizedSchoolNames.has(sName)) return true;
    return false;
  }

  if (auth.isSchoolAdmin) {
    if (sId && auth.authorizedSchoolIds.has(sId)) return true;
    if (sName && auth.authorizedSchoolNames.has(sName)) return true;
    return false;
  }

  if (auth.isParent) {
    const linked =
      normStr(meta.parentId) === auth.uid ||
      stuIds.some((id) => auth.parentLinkedStudentIds.has(id));
    return linked && meta.isReleased !== false;
  }

  if (auth.isStudent) {
    const own = stuIds.some((id) => auth.ownStudentIds.has(id));
    return own && meta.isReleased !== false;
  }

  return false;
}

function buildRestrictedItem(item: Record<string, any>): Record<string, any> {
  return {
    refNo: item.refNo,
    normalizedRef: item.normalizedRef,
    recordType: item.recordType,
    recordTypeLabel: item.recordTypeLabel,
    title: "Restricted Institutional Record",
    studentName: "Protected Learner Record",
    enrolmentCategory: "school_wide",
    enrolmentLabel: "Protected Scope",
    className: "Restricted",
    programName: "Restricted",
    periodLabel: "Protected",
    generatedAt: "",
    status: "RESTRICTED",
    scoreSummary: "Restricted",
    percentage: null,
    grade: "—",
    version: item.version || 1,
    sourceCollection: item.sourceCollection,
    sourceId: item.sourceId,
    accessRestricted: true,
    restrictedReason:
      "This report or resource is not available to your account because the student or school is not currently assigned to you. Please contact the administration if you require access.",
  };
}

function stripLargeFields(data: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v && typeof v === "object" && typeof (v as any).toDate === "function") {
      out[k] = coerceIsoString(v);
    } else if (v && typeof v === "object" && typeof (v as any).seconds === "number") {
      out[k] = coerceIsoString(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Converts any Firestore document across all institutional collections into a unified
 * `AcademicReferenceLookupItem` (matching `src/lib/academic-reporting/types.ts`).
 */
async function hydrateRecordToLookupItem(
  db: Firestore,
  sourceCollection: string,
  docId: string,
  data: Record<string, any>,
  examCache: Map<string, Record<string, any>>,
  schoolCache: Map<string, string>,
  overrideRefNo?: string
): Promise<{ item: Record<string, any>; authMeta: Parameters<typeof isRecordAuthorized>[1] }> {
  const resolveSchool = async (sid?: string, fallbackName?: string): Promise<string> => {
    const cleanId = normStr(sid);
    if (cleanId && schoolCache.has(cleanId)) {
      return resolvePartnerSchoolName(schoolCache.get(cleanId), fallbackName) || "";
    }
    if (cleanId && cleanId.toLowerCase() !== "private") {
      const snap = await db.collection("schools").doc(cleanId).get().catch(() => null);
      if (snap?.exists) {
        const sd = snap.data() || {};
        const name = resolvePartnerSchoolName(sd.name, sd.schoolName, sd.institutionName) || "";
        if (name) schoolCache.set(cleanId, name);
        return name || resolvePartnerSchoolName(fallbackName) || "";
      }
    }
    return resolvePartnerSchoolName(fallbackName) || "";
  };

  if (sourceCollection === "academicPerformanceReports") {
    const refNo = normUpper(overrideRefNo || data.reportRef || formatDocumentRefNo("JDI-RPT", docId));
    const { recordType, recordTypeLabel } = classifyOfficialReportType(String(data.reportType || ""));
    const pct = typeof data.overallPercentage === "number" ? data.overallPercentage : null;
    const status = normUpper(data.status || "DRAFT");
    const serialized = stripLargeFields({ id: docId, ...data, reportRef: refNo });
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType,
        recordTypeLabel,
        title: `${data.periodLabel || data.sessionName || "Official Academic Report"} — ${data.studentName || "Learner"}`,
        studentId: normStr(data.studentId),
        studentName: normStr(data.studentName || "Learner"),
        enrolmentCategory: data.enrolmentCategory || (data.schoolId ? "school_student" : "private_individual"),
        enrolmentLabel: normStr(data.enrolmentLabel || (data.schoolId ? "Partner School Learner" : "Private Individual")),
        schoolId: normStr(data.schoolId) || undefined,
        schoolName: normStr(data.schoolName) || undefined,
        className: normStr(data.className || "General"),
        programName: normStr(data.programName || "General Programme"),
        periodLabel: normStr(data.periodLabel || data.sessionName || "Academic Period"),
        generatedAt: coerceIsoString(data.issuedAt || data.generatedAt || data.updatedAt),
        status,
        scoreSummary: pct !== null ? `${pct.toFixed(1)}% (${data.overallGrade || computeLetterGrade(pct)})` : "Pending",
        percentage: pct,
        grade: normStr(data.overallGrade || computeLetterGrade(pct)),
        version: Number(data.version || 1) || 1,
        sourceCollection,
        sourceId: docId,
        reportSnapshot: serialized,
      },
      authMeta: {
        studentId: normStr(data.studentId),
        schoolId: normStr(data.schoolId),
        schoolName: normStr(data.schoolName),
        tutorId: normStr(data.assignedTutorId || data.generatedBy),
        createdBy: normStr(data.generatedBy),
        parentId: normStr(data.parentId),
        isReleased: status === "ISSUED",
      },
    };
  }

  if (sourceCollection === "jdiExamAttempts") {
    const examId = normStr(data.examId);
    let examData: Record<string, any> = {};
    if (examId) {
      if (examCache.has(examId)) {
        examData = examCache.get(examId)!;
      } else {
        let eSnap = await db.collection("jdiExams").doc(examId).get().catch(() => null);
        if (!eSnap?.exists) eSnap = await db.collection("schoolExams").doc(examId).get().catch(() => null);
        if (!eSnap?.exists) eSnap = await db.collection("exams").doc(examId).get().catch(() => null);
        examData = eSnap?.exists ? stripLargeFields({ id: eSnap.id, ...(eSnap.data() || {}) }) : {};
        examCache.set(examId, examData);
      }
    }

    const refNo = normUpper(overrideRefNo || resolveAttemptReferenceNumber(docId, data));
    const maxScore = computeExamMaxScore(examData, data) || Number(data.maxScore || examData.totalMarks || 100);
    const score = typeof data.score === "number" ? data.score : typeof data.totalScore === "number" ? data.totalScore : null;
    const pct =
      typeof data.percentage === "number"
        ? data.percentage
        : score !== null && maxScore > 0
        ? calculateScorePercentage(score, maxScore)
        : null;
    const grade = computeLetterGrade(pct);
    const schoolId = normStr(data.schoolId || examData.schoolId);
    const schoolName = await resolveSchool(schoolId, data.schoolName || examData.schoolName);
    const released = isAttemptResultReleased(data);
    const serializedAttempt = stripLargeFields({ id: docId, ...data, referenceNumber: refNo });

    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType: "ASSESSMENT_ATTEMPT_REPORT",
        recordTypeLabel: "Assessment Attempt Report",
        title: normStr(data.examTitle || examData.title || "Official Assessment Script"),
        studentId: normStr(data.studentId),
        studentName: normStr(data.studentName || "Learner"),
        enrolmentCategory: schoolId && schoolId.toLowerCase() !== "private" ? "school_student" : "private_individual",
        enrolmentLabel: schoolName ? `${schoolName} Learner` : "Private Individual Learner",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: normStr(data.className || examData.targetClass || "General"),
        programName: normStr(data.programName || examData.programName || examData.subject || data.subject || "General Programme"),
        periodLabel: normStr(examData.termName || examData.sessionName || "Assessment Record"),
        generatedAt: coerceIsoString(data.submittedAt || data.gradedAt || data.updatedAt || data.createdAt),
        status: normUpper(released ? "RELEASED" : data.status || "SUBMITTED"),
        scoreSummary:
          score !== null
            ? `${score}/${maxScore}${pct !== null ? ` (${pct.toFixed(1)}% · ${grade})` : ""}`
            : normUpper(data.status || "PENDING"),
        percentage: pct,
        grade,
        version: 1,
        sourceCollection,
        sourceId: docId,
        examId: examId || undefined,
        attemptId: docId,
        rawAttemptData: serializedAttempt,
        rawAssessmentData: examData,
      },
      authMeta: {
        studentId: normStr(data.studentId),
        studentUid: normStr(data.studentUid),
        schoolId,
        schoolName,
        tutorId: normStr(data.tutorId || examData.tutorId || examData.createdBy),
        createdBy: normStr(examData.createdBy),
        isReleased: released,
      },
    };
  }

  if (sourceCollection === "jdiExams" || sourceCollection === "schoolExams" || sourceCollection === "exams") {
    const refNo = normUpper(overrideRefNo || resolveExamReferenceNumber(docId, data));
    const schoolId = normStr(data.schoolId);
    const schoolName = await resolveSchool(schoolId, data.schoolName);
    const maxScore = computeExamMaxScore(data);
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType: "ASSESSMENT",
        recordTypeLabel: "Official Assessment / Exam Master",
        title: normStr(data.title || "Official Assessment"),
        studentName: schoolName ? `School-Wide (${schoolName})` : "Assigned Learners",
        enrolmentCategory: schoolId && schoolId.toLowerCase() !== "private" ? "school_student" : "school_wide",
        enrolmentLabel: schoolName || "Institutional Assessment",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: normStr(data.targetClass || data.className || (Array.isArray(data.classIds) ? data.classIds.join(", ") : "All Classes")),
        programName: normStr(data.programName || data.programTitle || data.subject || "General Programme"),
        periodLabel: normStr(data.termName || data.sessionName || "Assessment Schedule"),
        generatedAt: coerceIsoString(data.createdAt || data.updatedAt),
        status: normUpper(data.status || "PUBLISHED"),
        scoreSummary: `${maxScore} marks (${Array.isArray(data.questions) ? data.questions.length : Number(data.questionCount || 0)} questions)`,
        percentage: null,
        grade: "—",
        version: 1,
        sourceCollection,
        sourceId: docId,
        examId: docId,
        rawAssessmentData: stripLargeFields({ id: docId, ...data, referenceNumber: refNo }),
      },
      authMeta: {
        schoolId,
        schoolName,
        tutorId: normStr(data.tutorId || data.createdBy),
        createdBy: normStr(data.createdBy),
        isReleased: false, // Master answer keys stay staff/admin/school-only
      },
    };
  }

  if (sourceCollection === "tutorProgressReports") {
    const refNo = normUpper(overrideRefNo || resolveTutorProgressReportReference(docId, data));
    const schoolId = normStr(data.schoolId);
    const schoolName = await resolveSchool(schoolId, data.schoolName);
    const status = normUpper(data.status || "DRAFT");
    const serialized = stripLargeFields({ id: docId, ...data, referenceNumber: refNo, reportRef: refNo });
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType: "TUTOR_PROGRESS_REPORT",
        recordTypeLabel: "Tutor Progress Report",
        title: normStr(data.title || `Progress Report — ${data.studentName || "Learner"}`),
        studentId: normStr(data.studentId),
        studentName: normStr(data.studentName || "Learner"),
        enrolmentCategory: data.learnerType === "SCHOOL" || schoolId ? "school_student" : "private_individual",
        enrolmentLabel: schoolName ? `${schoolName} Learner` : "Private Individual Learner",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: normStr(data.className || "General"),
        programName: normStr(data.programName || "General Programme"),
        periodLabel: normStr(data.reportingPeriod || data.academicTerm || "Progress Period"),
        generatedAt: coerceIsoString(data.sentAt || data.updatedAt || data.createdAt),
        status,
        scoreSummary: normStr(data.overallRating || data.attendanceSummary || status),
        percentage: null,
        grade: normStr(data.overallRating || "—"),
        version: Number(data.version || 1) || 1,
        sourceCollection,
        sourceId: docId,
        rawResourceData: serialized,
      },
      authMeta: {
        studentId: normStr(data.studentId),
        schoolId,
        schoolName,
        tutorId: normStr(data.tutorId || data.createdBy),
        createdBy: normStr(data.tutorId || data.createdBy),
        parentId: normStr(data.parentId),
        isReleased: status === "SENT",
      },
    };
  }

  if (sourceCollection === "agreements") {
    const versionNum = Number(data.version || 1) || 1;
    const refNo = normUpper(
      overrideRefNo ||
        data.referenceNumber ||
        data.refNo ||
        data.reportRef ||
        formatDocumentRefNo("JDI-AGR", `${docId}:v${versionNum}`)
    );
    const schoolId = normStr(data.schoolId);
    const schoolName = await resolveSchool(schoolId, data.schoolName || data.counterpartyName || data.recipientName);
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType: "INSTITUTIONAL_DOCUMENT",
        recordTypeLabel: normStr(data.documentTypeLabel || data.documentType || "Official Institutional Document"),
        title: normStr(data.title || "Official Agreement / Communique"),
        studentName: normStr(data.recipientName || data.counterpartyName || schoolName || "Institutional Recipient"),
        enrolmentCategory: "school_wide",
        enrolmentLabel: schoolName || "Institutional Document",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: "Official Registry",
        programName: normStr(data.category || data.documentType || "Governance & Legal"),
        periodLabel: normStr(data.effectiveDate || "Institutional Record"),
        generatedAt: coerceIsoString(data.updatedAt || data.createdAt),
        status: normUpper(data.status || "PUBLISHED"),
        scoreSummary: normUpper(data.status || "OFFICIAL"),
        percentage: null,
        grade: "—",
        version: versionNum,
        sourceCollection,
        sourceId: docId,
        rawResourceData: stripLargeFields({ id: docId, ...data, referenceNumber: refNo }),
      },
      authMeta: {
        schoolId,
        schoolName,
        createdBy: normStr(data.createdBy || data.authorUid),
        isReleased: normUpper(data.status) === "PUBLISHED" || normUpper(data.status) === "SIGNED",
      },
    };
  }

  if (
    sourceCollection === "assignments" ||
    sourceCollection === "assignmentSubmissions" ||
    sourceCollection === "academic_assessments" ||
    sourceCollection === "codingLabSubmissions" ||
    sourceCollection === "codingLabGameSubmissions"
  ) {
    const refNo = normUpper(
      overrideRefNo || data.referenceNumber || data.refNo || formatDocumentRefNo("JDI", docId)
    );
    const schoolId = normStr(data.schoolId);
    const schoolName = await resolveSchool(schoolId, data.schoolName);
    const score =
      typeof data.grade === "number"
        ? data.grade
        : typeof data.score === "number"
        ? data.score
        : null;
    const maxScore = Number(data.maxMarks || data.maxPoints || data.maxScore || 100) || 100;
    const pct = score !== null && maxScore > 0 ? calculateScorePercentage(score, maxScore) : null;
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType:
          sourceCollection === "assignments" ? "ASSESSMENT" : "ASSESSMENT_ATTEMPT_REPORT",
        recordTypeLabel:
          sourceCollection === "assignments"
            ? "Assignment Brief"
            : sourceCollection === "academic_assessments"
            ? "Academic Assessment Record"
            : sourceCollection.startsWith("codingLab")
            ? "Coding Lab Submission"
            : "Assignment Submission",
        title: normStr(data.title || data.assignmentTitle || data.challengeTitle || "Academic Work Record"),
        studentId: normStr(data.studentId),
        studentName: normStr(data.studentName || (schoolName ? `School (${schoolName})` : "Learner")),
        enrolmentCategory: schoolId && schoolId.toLowerCase() !== "private" ? "school_student" : "private_individual",
        enrolmentLabel: schoolName || "Private Individual",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: normStr(data.className || data.targetClass || "General"),
        programName: normStr(data.programName || data.subject || "General Programme"),
        periodLabel: normStr(data.termName || "Academic Work"),
        generatedAt: coerceIsoString(data.submittedAt || data.gradedAt || data.updatedAt || data.createdAt),
        status: normUpper(data.status || (score !== null ? "GRADED" : "RECORDED")),
        scoreSummary: score !== null ? `${score}/${maxScore}${pct !== null ? ` (${pct.toFixed(1)}%)` : ""}` : "Recorded",
        percentage: pct,
        grade: computeLetterGrade(pct),
        version: 1,
        sourceCollection,
        sourceId: docId,
        rawResourceData: stripLargeFields({ id: docId, ...data, referenceNumber: refNo }),
      },
      authMeta: {
        studentId: normStr(data.studentId),
        studentUid: normStr(data.studentUid),
        schoolId,
        schoolName,
        tutorId: normStr(data.tutorId || data.createdBy),
        createdBy: normStr(data.createdBy),
        isReleased: true,
      },
    };
  }

  if (sourceCollection === "students" || sourceCollection === "individualStudents") {
    const schoolId = normStr(data.schoolId || data.school_id);
    const schoolName = await resolveSchool(schoolId, data.schoolName);
    const refNo = normUpper(
      overrideRefNo ||
        (schoolId ? formatDocumentRefNo("JDI-PRG", `${schoolId}:${docId}`) : formatDocumentRefNo("JDI-ID", docId))
    );
    const studentName = normStr(
      data.fullName || data.studentName || data.name || [data.firstName, data.lastName].filter(Boolean).join(" ") || "Learner"
    );
    return {
      item: {
        refNo,
        normalizedRef: normalizeReferenceCode(refNo),
        recordType: "LEARNER_INSIGHTS_REPORT",
        recordTypeLabel: "Learner Progress Insights Report",
        title: `Learner Progress Summary — ${studentName}`,
        studentId: docId,
        studentName,
        enrolmentCategory: schoolId ? "school_student" : "private_individual",
        enrolmentLabel: schoolName ? `${schoolName} Learner` : "Private Individual Learner",
        schoolId: schoolId || undefined,
        schoolName: schoolName || undefined,
        className: normStr(data.className || data.class || data.grade || "General"),
        programName: normStr(data.programName || data.track || data.plan || "General Programme"),
        periodLabel: "Learner Profile & Insights",
        generatedAt: coerceIsoString(data.updatedAt || data.createdAt),
        status: normUpper(data.accountStatus || data.status || "ACTIVE"),
        scoreSummary: normStr(data.studentCode || data.admissionNumber || "Verified Learner"),
        percentage: null,
        grade: "—",
        version: 1,
        sourceCollection,
        sourceId: docId,
        rawResourceData: stripLargeFields({ id: docId, ...data, referenceNumber: refNo }),
      },
      authMeta: {
        studentId: docId,
        studentUid: normStr(data.firebaseUid || data.userId),
        schoolId,
        schoolName,
        tutorId: normStr(data.tutorId || data.assignedTutorId || data.staffId),
        parentId: normStr(data.parentId || data.guardianId),
        isReleased: true,
      },
    };
  }

  // Default: resources / schoolResources / personalResources / certificates / payments / invoices / index-only
  const refNo = normUpper(
    overrideRefNo || data.referenceNumber || data.refNo || formatDocumentRefNo("JDI", docId)
  );
  const schoolId = normStr(data.schoolId);
  const schoolName = await resolveSchool(schoolId, data.schoolName);
  return {
    item: {
      refNo,
      normalizedRef: normalizeReferenceCode(refNo),
      recordType: "CURRICULUM_RESOURCE",
      recordTypeLabel:
        sourceCollection === "certificates"
          ? "Official Certificate"
          : sourceCollection === "payments" || sourceCollection === "invoices"
          ? "Financial Receipt / Statement"
          : "Curriculum Resource",
      title: normStr(data.title || data.name || data.fileName || "Official Institutional Resource"),
      studentId: normStr(data.studentId) || undefined,
      studentName: normStr(data.studentName || (schoolName ? `School (${schoolName})` : "Institutional Resource")),
      enrolmentCategory: schoolId ? "school_student" : "school_wide",
      enrolmentLabel: schoolName || "Jaystarbliss Digital Library",
      schoolId: schoolId || undefined,
      schoolName: schoolName || undefined,
      className: normStr(data.targetClass || data.className || "All Classes"),
      programName: normStr(data.programName || data.subject || data.category || "Curriculum"),
      periodLabel: normStr(data.academicTerm || "Resource Registry"),
      generatedAt: coerceIsoString(data.updatedAt || data.createdAt),
      status: normUpper(data.status || "PUBLISHED"),
      scoreSummary: normStr(data.fileType || data.category || "Document"),
      percentage: null,
      grade: "—",
      version: 1,
      sourceCollection,
      sourceId: docId,
      rawResourceData: stripLargeFields({ id: docId, ...data, referenceNumber: refNo }),
    },
    authMeta: {
      studentId: normStr(data.studentId),
      schoolId,
      schoolName,
      tutorId: normStr(data.tutorId || data.createdBy || data.uploadedBy),
      createdBy: normStr(data.createdBy || data.uploadedBy),
      isReleased: true,
    },
  };
}

/**
 * Persists missing referenceNumber + academicReferenceIndex on a matched historical doc
 * so all subsequent lookups are O(1) instant!
 */
async function autoBackfillMatchedDoc(
  db: Firestore,
  sourceCollection: string,
  docId: string,
  item: Record<string, any>,
  matchedRefNo?: string
): Promise<void> {
  try {
    const writes: Promise<any>[] = [];
    const refToStore = normUpper(item.refNo);
    const normalizedRef = normalizeReferenceCode(refToStore);

    if (
      [
        "jdiExamAttempts",
        "jdiExams",
        "schoolExams",
        "exams",
        "tutorProgressReports",
        "agreements",
        "assignments",
        "assignmentSubmissions",
        "academic_assessments",
        "resources",
        "schoolResources",
        "personalResources",
      ].includes(sourceCollection)
    ) {
      const patch: Record<string, any> = {
        referenceNumber: refToStore,
        normalizedRef,
      };
      if (sourceCollection === "tutorProgressReports") {
        patch.reportRef = refToStore;
      }
      writes.push(
        db
          .collection(sourceCollection)
          .doc(docId)
          .set(patch, { merge: true })
          .catch(() => undefined)
      );
    }

    writes.push(
      upsertAcademicReferenceIndex(db, {
        refNo: refToStore,
        normalizedRef,
        recordType: item.recordType,
        sourceCollection,
        sourceId: docId,
        title: item.title,
        studentId: item.studentId,
        studentName: item.studentName,
        schoolId: item.schoolId,
        schoolName: item.schoolName,
        className: item.className,
        programName: item.programName,
        periodLabel: item.periodLabel,
        enrolmentCategory: item.enrolmentCategory,
        enrolmentLabel: item.enrolmentLabel,
        examId: item.examId,
        attemptId: item.attemptId,
        status: item.status,
        scoreSummary: item.scoreSummary,
        percentage: item.percentage,
        grade: item.grade,
        version: item.version,
        generatedAt: item.generatedAt,
        aliasRefs: matchedRefNo && normalizeReferenceCode(matchedRefNo) !== normalizedRef ? [matchedRefNo] : [],
      }).catch(() => undefined)
    );

    await Promise.all(writes);
  } catch {
    // Non-blocking best-effort backfill
  }
}

async function handleLookup(db: Firestore, auth: CallerAuthority, rawQuery: string) {
  const queryText = normStr(rawQuery);
  const normalizedQuery = normalizeReferenceCode(queryText);
  const queryLower = normLower(queryText);
  const isSpecificRefQuery =
    normalizedQuery.length >= 8 &&
    (normalizedQuery.startsWith("JDI") || normalizedQuery.startsWith("JDS") || queryText.toUpperCase().includes("JDI-"));

  const examCache = new Map<string, Record<string, any>>();
  const schoolCache = new Map<string, string>();
  const resultsMap = new Map<string, Record<string, any>>();

  const addCandidate = async (
    sourceCollection: string,
    docId: string,
    data: Record<string, any>,
    matchedRefNo?: string,
    shouldBackfill = false
  ) => {
    const key = `${sourceCollection}:${docId}`;
    if (resultsMap.has(key)) return;
    const { item, authMeta } = await hydrateRecordToLookupItem(
      db,
      sourceCollection,
      docId,
      data,
      examCache,
      schoolCache,
      matchedRefNo
    );
    const allowed = isRecordAuthorized(auth, authMeta);
    if (allowed) {
      resultsMap.set(key, item);
      if (shouldBackfill) {
        await autoBackfillMatchedDoc(db, sourceCollection, docId, item, matchedRefNo);
      }
    } else if (isSpecificRefQuery && (auth.isAuthorizedTutor || auth.isSchoolAdmin)) {
      resultsMap.set(key, buildRestrictedItem(item));
    }
  };

  // =========================================================================
  // PHASE 1: O(1) Fast Indexed Lookups (1-20 reads total, sub-200ms)
  // =========================================================================
  if (normalizedQuery) {
    const upperQuery = queryText.toUpperCase().trim();
    const fastQueries: Promise<any>[] = [
      db.collection("academicReferenceIndex").doc(normalizedQuery).get().catch(() => null),
      db.collection("academicReferenceIndex").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("academicPerformanceReports").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("academicPerformanceReports").where("reportRef", "==", upperQuery).limit(10).get().catch(() => null),
      db.collection("tutorProgressReports").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("tutorProgressReports").where("referenceNumber", "==", upperQuery).limit(10).get().catch(() => null),
      db.collection("jdiExamAttempts").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("jdiExamAttempts").where("referenceNumber", "==", upperQuery).limit(10).get().catch(() => null),
      db.collection("jdiExams").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("jdiExams").where("referenceNumber", "==", upperQuery).limit(10).get().catch(() => null),
      db.collection("schoolExams").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("agreements").where("normalizedRef", "==", normalizedQuery).limit(10).get().catch(() => null),
      db.collection("agreements").where("referenceNumber", "==", upperQuery).limit(10).get().catch(() => null),
    ];

    // Also try direct doc ID lookups in case the user pasted a raw ID or clean-alpha JDI ID
    const idCandidates = Array.from(
      new Set([queryText, upperQuery, queryLower, normalizedQuery].filter((s) => s.length >= 4 && !s.includes("/")))
    );
    const directDocCollections = [
      "academicPerformanceReports",
      "jdiExamAttempts",
      "jdiExams",
      "schoolExams",
      "tutorProgressReports",
      "agreements",
    ];
    for (const cid of idCandidates.slice(0, 2)) {
      for (const col of directDocCollections) {
        fastQueries.push(db.collection(col).doc(cid).get().catch(() => null));
      }
    }

    const fastResults = await Promise.all(fastQueries);

    // 1a. Handle academicReferenceIndex direct doc + query hits
    const indexDocs: any[] = [];
    if (fastResults[0]?.exists) indexDocs.push(fastResults[0]);
    if (fastResults[1]?.docs?.length) indexDocs.push(...fastResults[1].docs);

    for (const idxDoc of indexDocs) {
      const idxData = idxDoc.data() || {};
      const srcCol = normStr(idxData.sourceCollection);
      const srcId = normStr(idxData.sourceId);
      if (srcCol && srcId) {
        const liveSnap = await db.collection(srcCol).doc(srcId).get().catch(() => null);
        if (liveSnap?.exists) {
          await addCandidate(srcCol, liveSnap.id, liveSnap.data() || {}, idxData.refNo || upperQuery, false);
        } else {
          // Record exists in index (e.g. snapshot/ephemeral PDF registered on download)
          const item = {
            refNo: normUpper(idxData.refNo || upperQuery),
            normalizedRef: normalizeReferenceCode(idxData.refNo || upperQuery),
            recordType: normStr(idxData.recordType || "LEARNER_INSIGHTS_REPORT"),
            recordTypeLabel:
              idxData.recordType === "LEARNER_INSIGHTS_REPORT"
                ? "Learner Progress Insights Report"
                : idxData.recordType === "TUTOR_PROGRESS_REPORT"
                ? "Tutor Progress Report"
                : "Registered Official Report",
            title: normStr(idxData.title || "Official Registered Report"),
            studentId: normStr(idxData.studentId) || undefined,
            studentName: normStr(idxData.studentName || "Learner"),
            enrolmentCategory: idxData.enrolmentCategory || (idxData.schoolId ? "school_student" : "private_individual"),
            enrolmentLabel: normStr(idxData.enrolmentLabel || idxData.schoolName || "Official Registry"),
            schoolId: normStr(idxData.schoolId) || undefined,
            schoolName: normStr(idxData.schoolName) || undefined,
            className: normStr(idxData.className || "General"),
            programName: normStr(idxData.programName || "General Programme"),
            periodLabel: normStr(idxData.periodLabel || "Registered Document"),
            generatedAt: coerceIsoString(idxData.generatedAt || idxData.updatedAt),
            status: normUpper(idxData.status || "RECORDED"),
            scoreSummary: normStr(idxData.scoreSummary || "Verified"),
            percentage: typeof idxData.percentage === "number" ? idxData.percentage : null,
            grade: normStr(idxData.grade || "—"),
            version: Number(idxData.version || 1) || 1,
            sourceCollection: srcCol || "academicReferenceIndex",
            sourceId: srcId || idxDoc.id,
            examId: normStr(idxData.examId) || undefined,
            attemptId: normStr(idxData.attemptId) || undefined,
            rawResourceData: stripLargeFields(idxData),
          };
          const allowed = isRecordAuthorized(auth, {
            studentId: idxData.studentId,
            studentUid: idxData.studentUid,
            schoolId: idxData.schoolId,
            schoolName: idxData.schoolName,
            tutorId: idxData.tutorId || idxData.generatedBy,
            createdBy: idxData.generatedBy,
            parentId: idxData.parentId,
            isReleased: true,
          });
          if (allowed) {
            resultsMap.set(`index:${idxDoc.id}`, item);
          } else if (isSpecificRefQuery && (auth.isAuthorizedTutor || auth.isSchoolAdmin)) {
            resultsMap.set(`index:${idxDoc.id}`, buildRestrictedItem(item));
          }
        }
      }
    }

    // 1b. Handle direct indexed query matches from fastResults[2..12]
    const indexedCollections = [
      "academicPerformanceReports",
      "academicPerformanceReports",
      "tutorProgressReports",
      "tutorProgressReports",
      "jdiExamAttempts",
      "jdiExamAttempts",
      "jdiExams",
      "jdiExams",
      "schoolExams",
      "agreements",
      "agreements",
    ];
    for (let i = 0; i < indexedCollections.length; i += 1) {
      const snap = fastResults[2 + i];
      if (snap?.docs?.length) {
        for (const d of snap.docs) {
          await addCandidate(indexedCollections[i], d.id, d.data() || {}, undefined, false);
        }
      }
    }

    // 1c. Handle direct doc ID hits
    let ptr = 2 + indexedCollections.length;
    for (const _cid of idCandidates.slice(0, 2)) {
      for (const col of directDocCollections) {
        const snap = fastResults[ptr++];
        if (snap?.exists) {
          await addCandidate(col, snap.id, snap.data() || {}, undefined, true);
        }
      }
    }
  }

  // If we already got an exact match for a specific JDI reference code, return immediately (minimal reads!)
  if (isSpecificRefQuery && resultsMap.size > 0) {
    return {
      items: Array.from(resultsMap.values()),
      source: "server_indexed",
      autoBackfilled: false,
    };
  }

  // =========================================================================
  // PHASE 2: Bounded Parallel Historical Scan + Deterministic Hash Resolution
  // Runs ONLY when a specific reference wasn't in the index yet (historical PDFs
  // like JDI-1S5VBT01XGC / JDI-OP3C4D26A001) or when doing a broad text/blank search.
  // =========================================================================
  const scanLimit = isSpecificRefQuery ? 2000 : 250;
  const collectionsToScan = [
    "jdiExamAttempts",
    "academicPerformanceReports",
    "tutorProgressReports",
    "jdiExams",
    "schoolExams",
    "exams",
    "agreements",
    "assignments",
    "assignmentSubmissions",
    "academic_assessments",
    "codingLabSubmissions",
    "codingLabGameSubmissions",
    "resources",
    "schoolResources",
    "personalResources",
    "certificates",
  ];

  // For JDI-PRG / JDI-ID / JDI-CRED / studentCode searches, also scan learners
  if (
    !queryText ||
    !isSpecificRefQuery ||
    normalizedQuery.startsWith("JDIPRG") ||
    normalizedQuery.startsWith("JDIID") ||
    normalizedQuery.startsWith("JDICRED") ||
    normalizedQuery.startsWith("JDI")
  ) {
    collectionsToScan.push("students", "individualStudents");
  }
  if (normalizedQuery.startsWith("JDIRCP") || normalizedQuery.startsWith("JDISTMT")) {
    collectionsToScan.push("payments", "invoices");
  }

  const snapshots = await Promise.all(
    collectionsToScan.map((col) =>
      db
        .collection(col)
        .limit(col === "jdiExamAttempts" || col === "academicPerformanceReports" ? scanLimit : Math.min(scanLimit, 1000))
        .get()
        .catch(() => ({ docs: [] as any[] }))
    )
  );

  let autoBackfilled = false;
  const strippedQuery = normalizedQuery.startsWith("JDI") && normalizedQuery.length > 6 ? normalizedQuery.slice(3) : "";

  for (let i = 0; i < collectionsToScan.length; i += 1) {
    const col = collectionsToScan[i];
    const docs = snapshots[i]?.docs || [];
    for (const d of docs) {
      const data = d.data() || {};
      const { canonicalRef, candidateRefs, candidateNormalized } = collectCandidateNormalizedRefs({
        sourceCollection: col,
        id: d.id,
        data,
      });

      let matched = false;
      let matchedRefNo: string | undefined;

      if (!queryText) {
        // Blank browse query: prioritize reports, attempts, exams, progress reports
        if (
          [
            "academicPerformanceReports",
            "jdiExamAttempts",
            "tutorProgressReports",
            "jdiExams",
            "schoolExams",
            "agreements",
          ].includes(col)
        ) {
          matched = true;
        }
      } else if (isSpecificRefQuery) {
        if (
          candidateNormalized.has(normalizedQuery) ||
          (strippedQuery && candidateNormalized.has(strippedQuery))
        ) {
          matched = true;
          matchedRefNo =
            candidateRefs.find((r) => normalizeReferenceCode(r) === normalizedQuery) ||
            queryText.toUpperCase().trim() ||
            canonicalRef;
        } else {
          // Substring match on normalized candidates for partial reference queries
          for (const cn of candidateNormalized) {
            if (cn.includes(normalizedQuery)) {
              matched = true;
              matchedRefNo = canonicalRef;
              break;
            }
          }
        }
      } else {
        // Free-text search across ref, student name, title, school, programme, class
        const haystack = [
          canonicalRef,
          ...candidateRefs,
          data.studentName,
          data.fullName,
          data.title,
          data.examTitle,
          data.schoolName,
          data.programName,
          data.subject,
          data.className,
          data.studentCode,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (
          haystack.includes(queryLower) ||
          (normalizedQuery.length >= 4 &&
            Array.from(candidateNormalized).some((cn) => cn.includes(normalizedQuery)))
        ) {
          matched = true;
        }
      }

      if (matched) {
        const needsBackfill = Boolean(
          isSpecificRefQuery &&
            (!data.referenceNumber || !data.normalizedRef) &&
            col !== "students" &&
            col !== "individualStudents"
        );
        await addCandidate(col, d.id, data, matchedRefNo, needsBackfill);
        if (needsBackfill) autoBackfilled = true;
        if (!isSpecificRefQuery && resultsMap.size >= 80) break;
      }
    }
    if (!isSpecificRefQuery && resultsMap.size >= 80) break;
  }

  const items = Array.from(resultsMap.values()).sort((a, b) => {
    if (normalizedQuery) {
      const aExact = a.normalizedRef === normalizedQuery ? 1 : 0;
      const bExact = b.normalizedRef === normalizedQuery ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
    }
    return String(b.generatedAt || "").localeCompare(String(a.generatedAt || ""));
  });

  return {
    items: items.slice(0, 60),
    source: "server_resolved",
    autoBackfilled,
  };
}

async function handleLearnerExamsConsolidation(
  db: Firestore,
  auth: CallerAuthority,
  studentId: string,
  studentUid?: string
) {
  if (!auth.isPlatformAdmin && !auth.isAuthorizedTutor && !auth.isSchoolAdmin) {
    throw Object.assign(new Error("Not authorised to consolidate learner examination evidence."), { statusCode: 403 });
  }
  const cleanId = normStr(studentId);
  const cleanUid = normStr(studentUid);
  if (!cleanId && !cleanUid) {
    throw Object.assign(new Error("studentId is required."), { statusCode: 400 });
  }

  // Verify learner profile & scope
  let learnerSnap = cleanId ? await db.collection("individualStudents").doc(cleanId).get().catch(() => null) : null;
  if (!learnerSnap?.exists && cleanId) {
    learnerSnap = await db.collection("students").doc(cleanId).get().catch(() => null);
  }
  const learnerData = learnerSnap?.exists ? (learnerSnap.data() || {}) : {};
  const schoolId = normStr(learnerData.schoolId || learnerData.school_id);
  const schoolName = normStr(learnerData.schoolName);

  const authorized = isRecordAuthorized(auth, {
    studentId: cleanId,
    studentUid: cleanUid || normStr(learnerData.firebaseUid || learnerData.userId),
    schoolId,
    schoolName,
    tutorId: normStr(learnerData.tutorId || learnerData.assignedTutorId),
    isReleased: true,
  });
  if (!authorized) {
    throw Object.assign(new Error("This learner is outside your assigned school or learner scope."), { statusCode: 403 });
  }

  const queries: Promise<any>[] = [];
  if (cleanId) {
    queries.push(db.collection("jdiExamAttempts").where("studentId", "==", cleanId).limit(300).get().catch(() => ({ docs: [] })));
  }
  const resolvedUid = cleanUid || normStr(learnerData.firebaseUid || learnerData.userId);
  if (resolvedUid && resolvedUid !== cleanId) {
    queries.push(db.collection("jdiExamAttempts").where("studentUid", "==", resolvedUid).limit(300).get().catch(() => ({ docs: [] })));
    queries.push(db.collection("jdiExamAttempts").where("studentId", "==", resolvedUid).limit(300).get().catch(() => ({ docs: [] })));
  }

  const attemptSnaps = await Promise.all(queries);
  const attemptMap = new Map<string, Record<string, any>>();
  const examIds = new Set<string>();

  for (const snap of attemptSnaps) {
    for (const d of snap?.docs || []) {
      const data = d.data() || {};
      const refNo = resolveAttemptReferenceNumber(d.id, data);
      attemptMap.set(d.id, stripLargeFields({ id: d.id, ...data, referenceNumber: refNo }));
      if (data.examId) examIds.add(normStr(data.examId));
    }
  }

  // Batch fetch exam masters using getAll() — zero serial N+1 loops!
  const examsMap: Record<string, Record<string, any>> = {};
  const examIdList = Array.from(examIds).filter(Boolean);
  if (examIdList.length > 0) {
    const jdiRefs = examIdList.map((id) => db.collection("jdiExams").doc(id));
    const jdiSnaps = await db.getAll(...jdiRefs).catch(() => []);
    const missingForSchool: string[] = [];
    for (let i = 0; i < jdiSnaps.length; i += 1) {
      const s = jdiSnaps[i];
      if (s?.exists) {
        const d = s.data() || {};
        examsMap[s.id] = stripLargeFields({ id: s.id, ...d, referenceNumber: resolveExamReferenceNumber(s.id, d) });
      } else {
        missingForSchool.push(examIdList[i]);
      }
    }
    if (missingForSchool.length > 0) {
      const schRefs = missingForSchool.map((id) => db.collection("schoolExams").doc(id));
      const schSnaps = await db.getAll(...schRefs).catch(() => []);
      for (const s of schSnaps) {
        if (s?.exists) {
          const d = s.data() || {};
          examsMap[s.id] = stripLargeFields({ id: s.id, ...d, referenceNumber: resolveExamReferenceNumber(s.id, d) });
        }
      }
    }
  }

  return {
    attempts: Array.from(attemptMap.values()),
    exams: examsMap,
  };
}

async function handleRegisterReference(db: Firestore, auth: CallerAuthority, body: Record<string, any>) {
  const refNo = normUpper(body.refNo || body.referenceNumber || body.reportRef);
  if (!refNo || refNo.length < 6 || refNo.length > 40) {
    throw Object.assign(new Error("A valid reference number is required."), { statusCode: 400 });
  }
  const sourceCollection = normStr(body.sourceCollection || "academicReferenceIndex").slice(0, 64);
  const sourceId = normStr(body.sourceId || refNo).slice(0, 140);

  const authorized = isRecordAuthorized(auth, {
    studentId: normStr(body.studentId),
    studentUid: normStr(body.studentUid),
    schoolId: normStr(body.schoolId),
    schoolName: normStr(body.schoolName),
    tutorId: auth.uid,
    createdBy: auth.uid,
    isReleased: true,
  });

  if (!authorized && !auth.isPlatformAdmin && !auth.isAuthorizedTutor && !auth.isSchoolAdmin) {
    throw Object.assign(new Error("Not authorised to register this report reference."), { statusCode: 403 });
  }

  const normalizedRef = await upsertAcademicReferenceIndex(db, {
    refNo,
    recordType: normStr(body.recordType || "LEARNER_INSIGHTS_REPORT"),
    sourceCollection,
    sourceId,
    title: normStr(body.title || "Official Report"),
    studentId: normStr(body.studentId),
    studentUid: normStr(body.studentUid),
    studentName: normStr(body.studentName),
    schoolId: normStr(body.schoolId),
    schoolName: normStr(body.schoolName),
    className: normStr(body.className),
    programName: normStr(body.programName),
    periodLabel: normStr(body.periodLabel),
    enrolmentCategory: normStr(body.enrolmentCategory),
    enrolmentLabel: normStr(body.enrolmentLabel),
    examId: normStr(body.examId),
    attemptId: normStr(body.attemptId),
    tutorId: normStr(body.tutorId || (auth.isAuthorizedTutor ? auth.uid : "")),
    status: normStr(body.status || "RECORDED"),
    scoreSummary: normStr(body.scoreSummary || "—"),
    percentage: typeof body.percentage === "number" ? body.percentage : null,
    grade: normStr(body.grade || "—"),
    version: Number(body.version || 1) || 1,
    generatedAt: normStr(body.generatedAt || new Date().toISOString()),
    generatedBy: auth.uid,
    aliasRefs: Array.isArray(body.aliasRefs) ? body.aliasRefs.map(String) : [],
  });

  return { ok: true, refNo, normalizedRef };
}

async function handleAdminBackfill(db: Firestore, auth: CallerAuthority, body: Record<string, any>) {
  if (!auth.isPlatformAdmin) {
    throw Object.assign(new Error("Only Platform Administrators can run historical reference indexing."), {
      statusCode: 403,
    });
  }

  const perCollectionLimit = Math.min(250, Math.max(25, Number(body.batchSize || 150) || 150));
  const targetCollections = [
    "jdiExamAttempts",
    "jdiExams",
    "schoolExams",
    "academicPerformanceReports",
    "tutorProgressReports",
    "agreements",
    "assignments",
    "assignmentSubmissions",
    "academic_assessments",
    "resources",
    "schoolResources",
    "personalResources",
  ];

  const snapshots = await Promise.all(
    targetCollections.map((col) =>
      db
        .collection(col)
        .limit(perCollectionLimit)
        .get()
        .catch(() => ({ docs: [] as any[] }))
    )
  );

  let scanned = 0;
  let updatedDocs = 0;
  let indexedRefs = 0;
  const countsByCollection: Record<string, { scanned: number; indexed: number }> = {};

  // Use Firestore WriteBatch (max 450 ops per batch) for fast, timeout-proof bulk indexing
  let batch = db.batch();
  let opsInBatch = 0;
  const flushBatch = async () => {
    if (opsInBatch === 0) return;
    await batch.commit();
    batch = db.batch();
    opsInBatch = 0;
  };

  for (let i = 0; i < targetCollections.length; i += 1) {
    const col = targetCollections[i];
    const docs = snapshots[i]?.docs || [];
    let colIndexed = 0;

    for (const d of docs) {
      scanned += 1;
      const data = d.data() || {};
      const { canonicalRef, candidateRefs } = collectCandidateNormalizedRefs({
        sourceCollection: col,
        id: d.id,
        data,
      });
      const normalizedRef = normalizeReferenceCode(canonicalRef);
      if (!normalizedRef) continue;

      const needsSourceUpdate =
        !data.normalizedRef ||
        (col === "academicPerformanceReports" ? !data.reportRef : !data.referenceNumber);

      if (needsSourceUpdate) {
        const patch: Record<string, any> = {
          normalizedRef,
          ...(col === "academicPerformanceReports"
            ? { reportRef: canonicalRef }
            : col === "tutorProgressReports"
            ? { referenceNumber: canonicalRef, reportRef: canonicalRef }
            : { referenceNumber: canonicalRef }),
        };
        batch.set(db.collection(col).doc(d.id), patch, { merge: true });
        opsInBatch += 1;
        updatedDocs += 1;
      }

      const recordType =
        col === "jdiExamAttempts"
          ? "ASSESSMENT_ATTEMPT_REPORT"
          : col === "jdiExams" || col === "schoolExams"
          ? "ASSESSMENT"
          : col === "academicPerformanceReports"
          ? classifyOfficialReportType(String(data.reportType || "")).recordType
          : col === "tutorProgressReports"
          ? "TUTOR_PROGRESS_REPORT"
          : col === "agreements"
          ? "INSTITUTIONAL_DOCUMENT"
          : col === "assignments" || col === "assignmentSubmissions" || col === "academic_assessments"
          ? "ASSESSMENT_ATTEMPT_REPORT"
          : "CURRICULUM_RESOURCE";

      const indexDoc = {
        refNo: canonicalRef,
        normalizedRef,
        recordType,
        sourceCollection: col,
        sourceId: d.id,
        title: normStr(data.title || data.examTitle || data.name || "Official Record"),
        studentId: normStr(data.studentId),
        studentUid: normStr(data.studentUid),
        studentName: normStr(data.studentName || data.fullName || ""),
        schoolId: normStr(data.schoolId),
        schoolName: normStr(data.schoolName),
        className: normStr(data.className || data.targetClass || ""),
        programName: normStr(data.programName || data.subject || ""),
        periodLabel: normStr(data.periodLabel || data.reportingPeriod || data.termName || ""),
        examId: normStr(data.examId),
        attemptId: col === "jdiExamAttempts" ? d.id : "",
        tutorId: normStr(data.tutorId || data.assignedTutorId || data.createdBy),
        status: normUpper(data.status || "RECORDED"),
        version: Number(data.version || 1) || 1,
        generatedAt: coerceIsoString(
          data.issuedAt || data.submittedAt || data.sentAt || data.updatedAt || data.createdAt
        ),
        updatedAt: FieldValue.serverTimestamp(),
      };

      batch.set(db.collection("academicReferenceIndex").doc(normalizedRef), indexDoc, { merge: true });
      opsInBatch += 1;
      indexedRefs += 1;
      colIndexed += 1;

      // Also index legacy versioned alias for tutorProgressReports/agreements if distinct
      if (col === "tutorProgressReports" || col === "agreements") {
        for (const alias of candidateRefs) {
          const aliasNorm = normalizeReferenceCode(alias);
          if (aliasNorm && aliasNorm !== normalizedRef && aliasNorm.startsWith("JDI") && aliasNorm.length >= 10) {
            batch.set(
              db.collection("academicReferenceIndex").doc(aliasNorm),
              { ...indexDoc, aliasOfNormalizedRef: normalizedRef, aliasRefNo: alias },
              { merge: true }
            );
            opsInBatch += 1;
            if (opsInBatch >= 400) await flushBatch();
            break;
          }
        }
      }

      if (opsInBatch >= 400) {
        await flushBatch();
      }
    }

    countsByCollection[col] = { scanned: docs.length, indexed: colIndexed };
  }

  await flushBatch();

  return {
    ok: true,
    scanned,
    updatedDocs,
    indexedRefs,
    countsByCollection,
  };
}

export const handler: Handler = async (event) => {
  try {
    applyRequestDatabaseHeader(event.headers as any);
    if (!hasAdminAuth() || !hasAdminDb()) {
      return json(503, { error: "Reference verification backend is temporarily unavailable." });
    }
    const db = getDefaultAdminDb();
    if (!db) {
      return json(503, { error: "Database connection unavailable." });
    }

    const auth = await resolveCallerAuthority(db, event);

    if (event.httpMethod === "GET") {
      const qs = event.queryStringParameters || {};
      const action = normLower(qs.action || "lookup");

      if (action === "learner_exams") {
        const result = await handleLearnerExamsConsolidation(
          db,
          auth,
          normStr(qs.studentId),
          normStr(qs.studentUid)
        );
        return json(200, result);
      }

      const q = normStr(qs.q || qs.ref || "");
      const result = await handleLookup(db, auth, q);
      return json(200, result);
    }

    if (event.httpMethod === "POST") {
      const body = event.body ? JSON.parse(event.body) : {};
      const action = normLower(body?.action || "register");

      if (action === "register") {
        const result = await handleRegisterReference(db, auth, body);
        return json(200, result);
      }

      if (action === "backfill") {
        const result = await handleAdminBackfill(db, auth, body);
        return json(200, result);
      }

      return json(400, { error: "Unsupported action." });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err: any) {
    const status = Number(err?.statusCode || 500);
    if (status >= 500) {
      console.error("[reference-lookup] error:", err);
    }
    return json(status, {
      error: status < 500 ? err?.message || "Request denied." : "Unable to complete reference verification.",
    });
  }
};
