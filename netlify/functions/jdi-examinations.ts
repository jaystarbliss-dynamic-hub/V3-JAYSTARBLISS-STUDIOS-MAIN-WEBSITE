import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  getActiveAdminDatabaseId,
  getDefaultAdminDb,
  getLegacyNamedAdminDb,
} from "../../api/_lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { enforceEntitlementOrLock } from "../../api/_lib/subscription-service";

// Short-lived per-database exam catalog cache (60s TTL) to avoid reading 500+ exam docs
// on every single student portal visit while staying immediately fresh after any exam mutation.
const EXAM_CATALOG_CACHE_TTL_MS = 60 * 1000;
const examCatalogCache = new Map<
  string,
  {
    fetchedAt: number;
    jdiDocs: Array<{ id: string; data: Record<string, any> }>;
    schoolDocs: Array<{ id: string; data: Record<string, any> }>;
  }
>();

function invalidateExamCatalogCache() {
  examCatalogCache.clear();
}

function isFirestoreQuotaErr(err: any): boolean {
  const txt = `${err?.code || ""} ${err?.message || err || ""}`.toLowerCase();
  return txt.includes("resource-exhausted") || txt.includes("quota");
}

function getStandbyAdminDb(): FirebaseFirestore.Firestore | null {
  const activeId = getActiveAdminDatabaseId();
  const def = getDefaultAdminDb();
  const leg = getLegacyNamedAdminDb();
  if (activeId === "(default)") return leg && leg !== def ? leg : null;
  return def && def !== leg ? def : null;
}

async function loadCachedExamCatalog(
  dbInst: FirebaseFirestore.Firestore,
  cacheKey: string
): Promise<{
  jdiDocs: Array<{ id: string; data: Record<string, any> }>;
  schoolDocs: Array<{ id: string; data: Record<string, any> }>;
  quotaHit: boolean;
}> {
  const now = Date.now();
  const hit = examCatalogCache.get(cacheKey);
  if (hit && now - hit.fetchedAt < EXAM_CATALOG_CACHE_TTL_MS) {
    return { jdiDocs: hit.jdiDocs, schoolDocs: hit.schoolDocs, quotaHit: false };
  }

  let quotaHit = false;
  const [jdiSnap, schoolSnap] = await Promise.all([
    dbInst
      .collection("jdiExams")
      .limit(250)
      .get()
      .catch((err) => {
        if (isFirestoreQuotaErr(err)) quotaHit = true;
        return null;
      }),
    dbInst
      .collection("schoolExams")
      .limit(250)
      .get()
      .catch((err) => {
        if (isFirestoreQuotaErr(err)) quotaHit = true;
        return null;
      }),
  ]);

  if (quotaHit && !jdiSnap && !schoolSnap) {
    return { jdiDocs: [], schoolDocs: [], quotaHit: true };
  }

  const jdiDocs = (jdiSnap?.docs || []).map((d) => ({ id: d.id, data: d.data() || {} }));
  const schoolDocs = (schoolSnap?.docs || []).map((d) => ({ id: d.id, data: d.data() || {} }));
  examCatalogCache.set(cacheKey, { fetchedAt: now, jdiDocs, schoolDocs });
  return { jdiDocs, schoolDocs, quotaHit: false };
}
import {
  normalizeReferenceCode,
  resolveAttemptReferenceNumber,
  resolveExamReferenceNumber,
  upsertAcademicReferenceIndex,
} from "../../api/_lib/document-reference";
import {
  normalizeQuestions,
  isAssessmentStudentRole,
  canAuthorOrMutateExam,
  canManageExamRecord,
  normalizeClassName,
  normalizeClassList,
  computeExamMaxScore,
  calculateScorePercentage,
  resolvePartnerSchoolName,
  normalizeDeliveryMode,
  validateExamCreationPayload,
  isStudentEligibleForWork,
  isAttemptResultReleased,
  isExamPastEffectiveDeadline,
  resolveCanonicalExamStatus,
  mergeExamRecordByPrecedence,
  normalizeWorkType,
  recalculateAttemptForUpdatedExam,
  generateAttemptOrdering,
  canPauseAssessmentWorkType,
} from "../../api/_lib/jdi-assessment.js";


const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const bearer = (event: any) => {
  const value = event.headers?.authorization || event.headers?.Authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
};

const hashCode = (salt: string, code: string) =>
  createHash("sha256")
    .update(salt + ":" + code.trim().toUpperCase())
    .digest("hex");

const hashLegacyExact = (salt: string, code: string) =>
  createHash("sha256")
    .update(salt + ":" + code)
    .digest("hex");

const constantEqual = (a: string, b: string) => {
  const aa = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};

const norm = (value: unknown) => String(value || "").trim().toUpperCase();
const staffRoles = ["TUTOR", "STAFF", "INSTRUCTOR", "TEACHER", "FACULTY"];
const adminRoles = [
  "SUPER_ADMIN",
  "SUPERADMIN",
  "ADMIN",
  "ACADEMIC_ADMIN",
  "ACADEMIC_SUPPORT_ADMIN",
  "CMS_ADMIN",
  "CONTENT_ADMIN",
  "EDUCATION_ADMIN",
  "SERVICES_ADMIN",
  "MARKETING_ADMIN",
  "SUPPORT_ADMIN",
  "FINANCE_ADMIN",
  "BILLING_ADMIN",
  "DIRECTOR",
];
const KNOWN_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

async function caller(event: any) {
  applyRequestDatabaseHeader(event.headers as any);
  const token = bearer(event);
  if (!token) throw new Error("AUTH");
  const decoded = await adminAuth.verifyIdToken(token);
  const emailLower = String(decoded.email || "").toLowerCase().trim();
  const hasAdminClaim = decoded.admin === true || decoded.isAdmin === true || decoded.super_admin === true;

  let userSnap: FirebaseFirestore.DocumentSnapshot | null = null;
  let dbFailed = false;
  try {
    userSnap = await adminDb.collection("users").doc(decoded.uid).get();
  } catch (err) {
    console.warn("[jdi-examinations] Primary users/{uid} lookup failed:", err);
    dbFailed = true;
  }

  let user: Record<string, any> | null = userSnap?.exists ? userSnap.data() || {} : null;

  if (!user && !dbFailed) {
    const [adminSnap, tutorSnap, staffSnap, schoolSnap, studentSnap, indStudentSnap] = await Promise.all([
      adminDb.collection("admins").doc(decoded.uid).get().catch(() => null),
      adminDb.collection("tutors").doc(decoded.uid).get().catch(() => null),
      adminDb.collection("staff").doc(decoded.uid).get().catch(() => null),
      adminDb.collection("schools").doc(decoded.uid).get().catch(() => null),
      adminDb.collection("students").doc(decoded.uid).get().catch(() => null),
      adminDb.collection("individualStudents").doc(decoded.uid).get().catch(() => null),
    ]);

    if (adminSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "SUPER_ADMIN", status: "ACTIVE", ...(adminSnap.data() || {}) };
    } else if (tutorSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "STAFF", status: "ACTIVE", ...(tutorSnap.data() || {}) };
    } else if (staffSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "STAFF", status: "ACTIVE", ...(staffSnap.data() || {}) };
    } else if (schoolSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "SCHOOL", schoolId: schoolSnap.id, status: "ACTIVE", ...(schoolSnap.data() || {}) };
    } else if (studentSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "STUDENT", studentDocId: studentSnap.id, status: "ACTIVE", ...(studentSnap.data() || {}) };
    } else if (indStudentSnap?.exists) {
      user = { uid: decoded.uid, email: emailLower, role: "STUDENT", studentDocId: indStudentSnap.id, status: "ACTIVE", ...(indStudentSnap.data() || {}) };
    } else {
      const queries: Array<Promise<{ roleHint: string; snap: any }>> = [
        adminDb.collection("students").where("firebaseUid", "==", decoded.uid).limit(1).get().then(snap => ({ roleHint: "STUDENT", snap })).catch(() => ({ roleHint: "STUDENT", snap: null })),
        adminDb.collection("individualStudents").where("firebaseUid", "==", decoded.uid).limit(1).get().then(snap => ({ roleHint: "STUDENT", snap })).catch(() => ({ roleHint: "STUDENT", snap: null })),
        adminDb.collection("users").where("firebaseUid", "==", decoded.uid).limit(1).get().then(snap => ({ roleHint: "", snap })).catch(() => ({ roleHint: "", snap: null })),
        adminDb.collection("tutors").where("firebaseUid", "==", decoded.uid).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
        adminDb.collection("staff").where("firebaseUid", "==", decoded.uid).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
      ];
      if (emailLower) {
        queries.push(
          adminDb.collection("users").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "", snap })).catch(() => ({ roleHint: "", snap: null })),
          adminDb.collection("admins").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "SUPER_ADMIN", snap })).catch(() => ({ roleHint: "SUPER_ADMIN", snap: null })),
          adminDb.collection("tutors").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
          adminDb.collection("staff").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null }))
        );
      }
      const results = await Promise.all(queries);
      for (const res of results) {
        const docSnap = res.snap?.docs?.[0];
        if (docSnap) {
          const data = docSnap.data() || {};
          user = {
            uid: decoded.uid,
            email: emailLower,
            ...(res.roleHint ? { role: res.roleHint } : {}),
            ...(res.roleHint === "STUDENT" ? { studentDocId: docSnap.id } : {}),
            status: "ACTIVE",
            ...data,
          };
          break;
        }
      }
    }
  }

  if (!user) {
    // If active DB hit quota or user profile hasn't mirrored yet, check standby Admin DB
    const standby = getStandbyAdminDb();
    if (standby) {
      try {
        const [sbUser, sbStd, sbInd] = await Promise.all([
          standby.collection("users").doc(decoded.uid).get().catch(() => null),
          standby.collection("students").doc(decoded.uid).get().catch(() => null),
          standby.collection("individualStudents").doc(decoded.uid).get().catch(() => null),
        ]);
        if (sbUser?.exists) {
          user = { uid: decoded.uid, email: emailLower, ...(sbUser.data() || {}) };
        } else if (sbStd?.exists) {
          user = { uid: decoded.uid, email: emailLower, role: "STUDENT", studentDocId: sbStd.id, status: "ACTIVE", ...(sbStd.data() || {}) };
        } else if (sbInd?.exists) {
          user = { uid: decoded.uid, email: emailLower, role: "STUDENT", studentDocId: sbInd.id, status: "ACTIVE", ...(sbInd.data() || {}) };
        }
      } catch {
        // ignore standby failure
      }
    }
  }

  if (!user) {
    if (KNOWN_ADMIN_EMAILS.has(emailLower) || hasAdminClaim) {
      user = { uid: decoded.uid, email: emailLower, role: "SUPER_ADMIN", status: "ACTIVE" };
    } else if (dbFailed) {
      throw new Error("FALLBACK_UNAVAILABLE");
    } else {
      throw new Error("PROFILE");
    }
  }

  if (["DISABLED", "SUSPENDED", "BANNED"].includes(norm(user.accountStatus || user.status))) {
    throw new Error("INACTIVE");
  }
  const resolvedRole =
    KNOWN_ADMIN_EMAILS.has(emailLower) || hasAdminClaim
      ? "SUPER_ADMIN"
      : norm(user.role || (typeof decoded.role === "string" ? decoded.role : ""));
  return { uid: decoded.uid, email: String(emailLower || user.email || "").toLowerCase(), role: resolvedRole, user };
}

async function getStudent(uid: string, userDoc?: Record<string, any>): Promise<{ id: string; data: Record<string, any> } | null> {
  const studentDocId = String(userDoc?.studentDocId || "").trim();
  const mergeStudentFields = (primary: Record<string, any>, secondary: Record<string, any> = {}): Record<string, any> => ({
    ...secondary,
    ...primary,
    schoolId: primary.schoolId || secondary.schoolId || userDoc?.schoolId || "",
    schoolName: primary.schoolName || secondary.schoolName || userDoc?.schoolName || "",
    class:
      primary.class ||
      primary.className ||
      primary.grade ||
      secondary.class ||
      secondary.className ||
      secondary.grade ||
      userDoc?.class ||
      userDoc?.className ||
      "",
    fullName:
      primary.fullName ||
      primary.studentName ||
      primary.name ||
      secondary.fullName ||
      secondary.studentName ||
      secondary.name ||
      userDoc?.fullName ||
      userDoc?.name ||
      "",
  });

  if (studentDocId) {
    const [indSnap, stdSnap] = await Promise.all([
      adminDb.collection("individualStudents").doc(studentDocId).get().catch(() => null),
      adminDb.collection("students").doc(studentDocId).get().catch(() => null),
    ]);
    if (stdSnap?.exists || indSnap?.exists) {
      return {
        id: studentDocId,
        data: mergeStudentFields(stdSnap?.data() || {}, indSnap?.data() || {}),
      };
    }
  }
  for (const collectionName of ["students", "individualStudents"]) {
    const direct = await adminDb.collection(collectionName).doc(uid).get();
    if (direct.exists) return { id: direct.id, data: mergeStudentFields(direct.data() || {}) };
  }
  for (const collectionName of ["students", "individualStudents"]) {
    const q = await adminDb.collection(collectionName).where("firebaseUid", "==", uid).limit(1).get();
    if (!q.empty) return { id: q.docs[0].id, data: mergeStudentFields(q.docs[0].data()) };
    const q2 = await adminDb.collection(collectionName).where("userId", "==", uid).limit(1).get();
    if (!q2.empty) return { id: q2.docs[0].id, data: mergeStudentFields(q2.docs[0].data()) };
  }
  if (userDoc && isAssessmentStudentRole(userDoc.role)) {
    return { id: studentDocId || uid, data: userDoc };
  }
  return null;
}

async function resolveSchoolNameById(schoolId: string, fallback = ""): Promise<string> {
  if (!schoolId) return resolvePartnerSchoolName(fallback);
  try {
    const snap = await adminDb.collection("schools").doc(schoolId).get();
    if (snap.exists) {
      const data = snap.data() || {};
      return resolvePartnerSchoolName(data.name, data.schoolName, data.institutionName, fallback);
    }
    const byCode = await adminDb.collection("schools").where("schoolCode", "==", schoolId).limit(1).get();
    if (!byCode.empty) {
      const data = byCode.docs[0].data() || {};
      return resolvePartnerSchoolName(data.name, data.schoolName, data.institutionName, fallback);
    }
  } catch (err) {
    console.warn("Could not resolve school name for", schoolId, err);
  }
  return resolvePartnerSchoolName(fallback);
}

async function resolveTutorSchoolIds(callerInfo: any): Promise<string[]> {
  const ids = new Set<string>();
  const direct = String(callerInfo.user?.schoolId || callerInfo.user?.school_id || "").trim();
  if (direct) ids.add(direct);
  if (Array.isArray(callerInfo.user?.schoolIds)) {
    callerInfo.user.schoolIds.forEach((s: any) => {
      if (s) ids.add(String(s).trim());
    });
  }
  if (Array.isArray(callerInfo.user?.assignedSchools)) {
    callerInfo.user.assignedSchools.forEach((s: any) => {
      const sid = typeof s === "string" ? s : s?.id || s?.schoolId;
      if (sid) ids.add(String(sid).trim());
    });
  }
  try {
    const access = await adminDb.collection("staffSchoolAccess").doc(callerInfo.uid).get();
    if (access.exists) {
      const data = access.data() || {};
      if (data.schoolId) ids.add(String(data.schoolId).trim());
      if (Array.isArray(data.schoolIds)) {
        data.schoolIds.forEach((s: any) => {
          if (s) ids.add(String(s).trim());
        });
      }
    }
  } catch {
    // ignore
  }
  try {
    const schoolsSnap = await adminDb.collection("schools").limit(200).get();
    schoolsSnap.docs.forEach(doc => {
      const sd = doc.data() || {};
      const matchDirect =
        sd.tutorId === callerInfo.uid ||
        sd.assignedTutorId === callerInfo.uid ||
        sd.assignedStaffId === callerInfo.uid ||
        sd.staffId === callerInfo.uid;
      const matchesTutorEntry = (t: any) => {
        if (!t) return false;
        if (typeof t === "string") return t === callerInfo.uid;
        const entryIds = [t?.id, t?.uid, t?.tutorId, t?.staffId, t?.userId]
          .map((x: any) => String(x || "").trim())
          .filter(Boolean);
        if (entryIds.length > 0) {
          return entryIds.includes(callerInfo.uid);
        }
        const entryEmail = String(t?.tutorEmail || t?.email || "").trim().toLowerCase();
        return Boolean(callerInfo.email && entryEmail && entryEmail === callerInfo.email);
      };
      const matchAssignedTutors =
        Array.isArray(sd.assignedTutors) && sd.assignedTutors.some(matchesTutorEntry);
      const matchAssignedStaff =
        Array.isArray(sd.assignedStaff) && sd.assignedStaff.some(matchesTutorEntry);
      const matchTutors =
        Array.isArray(sd.tutors) && sd.tutors.some(matchesTutorEntry);
      if (matchDirect || matchAssignedTutors || matchAssignedStaff || matchTutors) {
        ids.add(doc.id);
      }
    });
  } catch {
    // ignore
  }
  return Array.from(ids).filter(Boolean);
}

async function permittedSchool(callerInfo: any, schoolId: string): Promise<boolean> {
  if (!schoolId) return false;
  if (adminRoles.includes(callerInfo.role)) return true;
  if (["SCHOOL", "SCHOOL_ADMIN"].includes(callerInfo.role)) {
    return String(callerInfo.user.schoolId || callerInfo.user.school_id || callerInfo.uid) === schoolId;
  }
  if (staffRoles.includes(callerInfo.role)) {
    const assigned = await resolveTutorSchoolIds(callerInfo);
    return assigned.includes(schoolId);
  }
  return false;
}

function studentSafe(exam: any) {
  const { passcodeHash, passcodeSalt, passcode, questions, answerKey, createdBy, studentIds, studentUids, ...safe } = exam;
  const normalizedClasses = normalizeClassList(exam.classIds?.length ? exam.classIds : exam.targetClass ? [exam.targetClass] : []);
  const hasTimeLimit =
    exam.hasTimeLimit !== undefined
      ? Boolean(exam.hasTimeLimit)
      : exam.durationMinutes !== null && exam.durationMinutes !== undefined && Number(exam.durationMinutes) > 0;
  const limitOneAttempt = exam.limitOneAttempt !== undefined ? Boolean(exam.limitOneAttempt) : Number(exam.maxAttempts || 1) <= 1;
  return {
    ...safe,
    hasTimeLimit,
    limitOneAttempt,
    maxAttempts: limitOneAttempt ? 1 : Math.max(2, Number(exam.maxAttempts || 10)),
    classIds: normalizedClasses,
    targetClass: normalizedClasses[0] || normalizeClassName(exam.targetClass || "") || "",
    maxScore: computeExamMaxScore(exam),
    questionCount: Array.isArray(questions) ? questions.length : Number(exam.questionCount || 0),
    questions: Array.isArray(questions)
      ? questions.map((q: any) => {
          const { correctOptionIds, acceptedAnswers, answer, explanation, ...studentQuestion } = q;
          return studentQuestion;
        })
      : [],
  };
}

function tutorSafe(exam: any, callerInfo: any, schoolNameMap: Map<string, string>) {
  const { passcodeHash, passcodeSalt, studentUids, answerKey, ...safe } = exam;
  const canSeePasscode =
    adminRoles.includes(callerInfo.role) ||
    String(exam.createdBy || exam.tutorId || "") === callerInfo.uid ||
    staffRoles.includes(callerInfo.role);
  const normalizedClasses = normalizeClassList(exam.classIds?.length ? exam.classIds : exam.targetClass ? [exam.targetClass] : []);
  const resolvedSchoolName = resolvePartnerSchoolName(
    schoolNameMap.get(String(exam.schoolId || "")),
    exam.schoolName
  );
  return {
    ...safe,
    schoolName: resolvedSchoolName || (exam.audienceType === "individual" ? "Individual Learners" : ""),
    classIds: normalizedClasses,
    targetClass: normalizedClasses[0] || normalizeClassName(exam.targetClass || "") || "",
    maxScore: computeExamMaxScore(exam),
    questionCount: Array.isArray(exam.questions) ? exam.questions.length : Number(exam.questionCount || 0),
    passcode: canSeePasscode ? String(exam.passcode || "") : undefined,
    questions: Array.isArray(exam.questions) ? exam.questions : [],
  };
}

async function notifyStudentsOfPublishedExam(examId: string, examData: Record<string, any>) {
  const status = String(examData.status || "draft");
  if (status !== "active") return;

  const recipients = new Set<string>();
  const schoolId = String(examData.schoolId || "").trim();
  const targetClasses = normalizeClassList(
    Array.isArray(examData.classIds) && examData.classIds.length
      ? examData.classIds
      : examData.targetClass
        ? [examData.targetClass]
        : []
  );

  const isIndividual =
    examData.audienceType === "individual" ||
    String(examData.recipientMode || "").toUpperCase() === "PRIVATE_LEARNERS" ||
    schoolId === "private";

  if (isIndividual) {
    for (const arr of [examData.studentUids, examData.studentIds, examData.targetStudentIds]) {
      if (Array.isArray(arr)) {
        arr.forEach((idVal: any) => {
          if (idVal) recipients.add(String(idVal).trim());
        });
      }
    }
    // Resolve firebaseUid for any student doc IDs
    const currentIds = Array.from(recipients);
    for (const sid of currentIds) {
      for (const coll of ["individualStudents", "students"]) {
        try {
          const snap = await adminDb.collection(coll).doc(sid).get();
          if (snap.exists) {
            const d = snap.data() || {};
            const fUid = String(d.firebaseUid || d.userId || d.uid || "").trim();
            if (fUid) recipients.add(fUid);
          }
        } catch {
          // ignore
        }
      }
    }
  } else {
    const targetSchoolIds = Array.from(
      new Set(
        [
          schoolId,
          ...(Array.isArray(examData.targetSchoolIds) ? examData.targetSchoolIds : []),
        ]
          .map((idVal: any) => String(idVal || "").trim())
          .filter(idVal => idVal && idVal !== "private" && idVal !== "none")
      )
    );
    for (const sid of targetSchoolIds) {
      const schAliases = new Set<string>([sid]);
      const schProgIds: string[] = [];
      const schProgTitles: string[] = [];
      try {
        const schDoc = await adminDb.collection("schools").doc(sid).get();
        if (schDoc.exists) {
          const sd = schDoc.data() || {};
          [schDoc.id, sd.schoolId, sd.code, sd.schoolCode, sd.name, sd.schoolName]
            .map(v => String(v || "").trim())
            .filter(Boolean)
            .forEach(v => schAliases.add(v));
          if (Array.isArray(sd.programs)) {
            sd.programs.forEach((p: any) => {
              if (typeof p === "string" && p.trim()) schProgTitles.push(p.trim());
              else if (p && typeof p === "object") {
                if (p.id) schProgIds.push(String(p.id).trim());
                if (p.programId) schProgIds.push(String(p.programId).trim());
                if (p.name) schProgTitles.push(String(p.name).trim());
                if (p.title) schProgTitles.push(String(p.title).trim());
              }
            });
          }
        }
      } catch {
        // non-fatal
      }
      for (const coll of ["individualStudents", "students"]) {
        try {
          const snap = await adminDb.collection(coll).where("schoolId", "==", sid).limit(500).get();
          snap.docs.forEach(doc => {
            const d = doc.data() || {};
            const studentClass = d.class || d.className || d.grade || d.classLevel || d.classId || "";
            const uid = String(d.firebaseUid || d.userId || d.uid || doc.id).trim();
            const eligible = isStudentEligibleForWork(
              {
                id: doc.id,
                uid,
                studentIds: [doc.id, d.firebaseUid, d.userId, d.uid].filter(Boolean),
                schoolId: sid,
                schoolAliases: Array.from(schAliases),
                schoolName: d.schoolName || "",
                class: studentClass,
                programIds: d.programIds,
                selectedProgramIds: d.selectedProgramIds,
                assignedProgramIds: d.assignedProgramIds,
                assignedTrackIds: d.assignedTrackIds,
                enrolledProgramIds: d.enrolledProgramIds,
                enrolledPrograms: d.enrolledPrograms,
                programs: d.programs,
                subjects: d.subjects,
                programId: d.programId,
                programName: d.programName || d.programTitle,
                track: d.track || d.plan,
                schoolProgramIds: schProgIds,
                schoolProgramTitles: schProgTitles,
              },
              examData
            );
            if (eligible) {
              if (uid) recipients.add(uid);
              recipients.add(doc.id);
            }
          });
        } catch (err) {
          console.warn("Failed to query students for exam notification", coll, err);
        }
      }
    }
  }

  const recipientList = Array.from(recipients).filter(Boolean);
  if (!recipientList.length) return;

  const workType = normalizeWorkType(examData.workType, examData);
  const workLabel =
    workType === "ASSIGNMENT"
      ? "Assignment"
      : workType === "ACTIVITY"
      ? "Activity"
      : workType === "TEST"
      ? "Test"
      : "Examination";
  const classLabel = targetClasses.length ? targetClasses.join(", ") : "Assigned Cohort";
  const tutorName = String(examData.tutorName || "Your Tutor").trim();
  const requiresPasscode = workType === "TEST" || workType === "EXAMINATION";
  const passcodeText =
    requiresPasscode && examData.passcode ? ` • Passcode: ${String(examData.passcode).toUpperCase()}` : "";

  const title = `New ${workLabel} Active: ${examData.title}`;
  const message = `${tutorName} published ${workLabel.toLowerCase()} "${examData.title}" (${
    examData.subject || "General"
  } • ${classLabel})${passcodeText}. Open your portal to begin.`;
  const portalLink =
    workType === "ASSIGNMENT" ? "/portal/student/assignments" : "/portal/student/exams";

  for (let offset = 0; offset < recipientList.length; offset += 50) {
    const chunk = recipientList.slice(offset, offset + 50);
    await Promise.all(
      chunk.map(async uid => {
        const dedupeId = createHash("sha256")
          .update(`exam-publish:${examId}:active:${uid}`)
          .digest("hex");
        const jdiNotifRef = adminDb.collection("jdiNotifications").doc(dedupeId);
        const mainNotifRef = adminDb.collection("notifications").doc(dedupeId);
        await Promise.all([
          adminDb
            .runTransaction(async tx => {
              const existing = await tx.get(jdiNotifRef);
              if (existing.exists) return;
              tx.create(jdiNotifRef, {
                recipientUid: uid,
                type: "exam_active",
                title,
                message,
                examId,
                examTitle: examData.title,
                workType,
                subject: examData.subject || "",
                className: classLabel,
                schoolId: schoolId || null,
                schoolName: examData.schoolName || null,
                availableFrom: examData.availableFrom || null,
                availableUntil: examData.availableUntil || null,
                status: "active",
                link: portalLink,
                isRead: false,
                createdAt: FieldValue.serverTimestamp(),
              });
            })
            .catch(() => undefined),
          adminDb
            .runTransaction(async tx => {
              const existing = await tx.get(mainNotifRef);
              if (existing.exists) return;
              tx.create(mainNotifRef, {
                recipientId: uid,
                recipientUid: uid,
                type: "broadcast",
                title,
                message,
                examId,
                assignmentId: examId,
                workType,
                subject: examData.subject || "",
                link: portalLink,
                read: false,
                priority: "normal",
                timestamp: FieldValue.serverTimestamp(),
                createdAt: FieldValue.serverTimestamp(),
              });
            })
            .catch(() => undefined),
        ]);
      })
    );
  }
}

export const handler: Handler = async event => {
  try {
    const entitlementGuard = await enforceEntitlementOrLock(event);
    if ("response" in entitlementGuard) return entitlementGuard.response;
    const c = await caller(event);
    const method = event.httpMethod || "GET";
    const path = String(event.path || "");
    if (method !== "GET") {
      invalidateExamCatalogCache();
    }

    if (method === "GET" && path.endsWith("/student-examinations")) {
      if (!isAssessmentStudentRole(c.role)) return json(403, { error: "Student access required." });
      const student = await getStudent(c.uid, c.user);
      if (!student) return json(200, { exams: [] });

      const schoolId = String(
        student.data.schoolId || student.data.school_id || student.data.schoolDocId || c.user.schoolId || ""
      ).trim();
      const PLACEHOLDER_CLASS_SET = new Set(["general", "none", "n/a", "na", "unassigned", "unknown"]);
      const classCandidates = [
        student.data.class,
        student.data.className,
        student.data.grade,
        student.data.classLevel,
        student.data.level,
        student.data.classId,
        student.data.class_id,
        c.user.class,
        c.user.className,
        c.user.grade,
      ]
        .map(v => String(v || "").trim())
        .filter(Boolean);
      const studentClassRaw =
        classCandidates.find(val => !PLACEHOLDER_CLASS_SET.has(val.toLowerCase())) ||
        classCandidates[0] ||
        "";
      const studentClassNormalized = normalizeClassName(studentClassRaw);

      const resolvedSchoolName = schoolId
        ? await resolveSchoolNameById(schoolId, student.data.schoolName || c.user.schoolName || "")
        : resolvePartnerSchoolName(student.data.schoolName || c.user.schoolName || "");

      const schoolAliases = new Set<string>(
        [schoolId, student.data.schoolDocId, student.data.schoolCode, resolvedSchoolName]
          .map(v => String(v || "").trim())
          .filter(v => v && v !== "private" && v !== "none")
      );
      const schoolProgramIds = new Set<string>();
      const schoolProgramTitles = new Set<string>();
      let canonicalSchoolId = schoolId;

      if (schoolId || resolvedSchoolName) {
        try {
          let schDoc: any = schoolId ? await adminDb.collection("schools").doc(schoolId).get() : null;
          if (!schDoc?.exists && schoolId) {
            const [bySid, byScode, byCode] = await Promise.all([
              adminDb.collection("schools").where("schoolId", "==", schoolId).limit(1).get().catch(() => null),
              adminDb.collection("schools").where("schoolCode", "==", schoolId).limit(1).get().catch(() => null),
              adminDb.collection("schools").where("code", "==", schoolId).limit(1).get().catch(() => null),
            ]);
            schDoc = bySid?.docs?.[0] || byScode?.docs?.[0] || byCode?.docs?.[0] || null;
          }
          if (!schDoc?.exists && (resolvedSchoolName || schoolId)) {
            const normTarget = String(resolvedSchoolName || schoolId).replace(/\s+/g, " ").trim().toLowerCase();
            const compactTarget = normTarget.replace(/[^a-z0-9]+/g, "");
            const allSchoolsSnap = await adminDb.collection("schools").limit(250).get().catch(() => null);
            schDoc =
              (allSchoolsSnap?.docs || []).find((d: any) => {
                const sd = d.data() || {};
                return [sd.name, sd.schoolName, sd.institutionName, d.id, sd.schoolId, sd.schoolCode].some(v => {
                  const candidate = String(v || "").replace(/\s+/g, " ").trim().toLowerCase();
                  if (!candidate) return false;
                  if (candidate === normTarget) return true;
                  const compactCand = candidate.replace(/[^a-z0-9]+/g, "");
                  return Boolean(
                    compactTarget &&
                      compactCand &&
                      (compactTarget === compactCand ||
                        (compactTarget.length >= 10 &&
                          compactCand.length >= 10 &&
                          (compactTarget.includes(compactCand) || compactCand.includes(compactTarget))))
                  );
                });
              }) || null;
          }
          const collectSchoolPrograms = (entry: any, depth = 0) => {
            if (!entry || depth > 4) return;
            if (typeof entry === "string" && entry.trim()) {
              schoolProgramTitles.add(entry.trim());
              return;
            }
            if (Array.isArray(entry)) {
              entry.forEach(item => collectSchoolPrograms(item, depth + 1));
              return;
            }
            if (typeof entry === "object") {
              [entry.id, entry.programId, entry.code].forEach(val => {
                const s = String(val || "").trim();
                if (s) schoolProgramIds.add(s);
              });
              [entry.name, entry.title, entry.programName, entry.programTitle, entry.subProgramName, entry.category].forEach(val => {
                const s = String(val || "").trim();
                if (s) schoolProgramTitles.add(s);
              });
              [entry.programs, entry.registeredPrograms, entry.subPrograms, entry.children, entry.tracks].forEach(nested => {
                if (Array.isArray(nested)) collectSchoolPrograms(nested, depth + 1);
              });
            }
          };
          const schoolProgramLookupIds = new Set<string>();
          if (schoolId) schoolProgramLookupIds.add(schoolId);
          if (schDoc?.exists) {
            canonicalSchoolId = schDoc.id;
            const sd = schDoc.data() || {};
            [schDoc.id, sd.schoolId, sd.code, sd.schoolCode]
              .map(v => String(v || "").trim())
              .filter(Boolean)
              .forEach(v => {
                schoolAliases.add(v);
                schoolProgramLookupIds.add(v);
              });
            [sd.name, sd.schoolName, sd.institutionName]
              .map(v => String(v || "").trim())
              .filter(Boolean)
              .forEach(v => schoolAliases.add(v));
            collectSchoolPrograms(sd.programs);
            collectSchoolPrograms(sd.registeredPrograms);
          }
          if (schoolProgramLookupIds.size > 0) {
            try {
              const spSnaps = await Promise.all(
                Array.from(schoolProgramLookupIds)
                  .slice(0, 6)
                  .map(sid =>
                    adminDb
                      .collection("schoolPrograms")
                      .where("schoolId", "==", sid)
                      .limit(100)
                      .get()
                      .catch(() => null)
                  )
              );
              spSnaps.forEach(spSnap => {
                spSnap?.docs?.forEach(spDoc => {
                  const sp = spDoc.data() || {};
                  schoolProgramIds.add(spDoc.id);
                  collectSchoolPrograms(sp);
                });
              });
            } catch {
              // ignore
            }
          }
        } catch {
          // ignore
        }
      }

      // Collect all matching student doc IDs across students + individualStudents
      const studentIdentitySet = new Set<string>(
        [student.id, c.uid, student.data.studentDocId, student.data.firebaseUid, student.data.userId, c.user.studentDocId]
          .map(v => String(v || "").trim())
          .filter(Boolean)
      );
      try {
        const [stdByFb, stdByUser, indByFb, indByUser] = await Promise.all([
          adminDb.collection("students").where("firebaseUid", "==", c.uid).limit(5).get().catch(() => null),
          adminDb.collection("students").where("userId", "==", c.uid).limit(5).get().catch(() => null),
          adminDb.collection("individualStudents").where("firebaseUid", "==", c.uid).limit(5).get().catch(() => null),
          adminDb.collection("individualStudents").where("userId", "==", c.uid).limit(5).get().catch(() => null),
        ]);
        [
          ...(stdByFb?.docs || []),
          ...(stdByUser?.docs || []),
          ...(indByFb?.docs || []),
          ...(indByUser?.docs || []),
        ].forEach(d => studentIdentitySet.add(d.id));
      } catch {
        // ignore
      }

      const activeDbKey = getActiveAdminDatabaseId();
      let catalog = await loadCachedExamCatalog(adminDb, activeDbKey);
      // Automatic failover: if the active DB hit quota OR has 0 exams (e.g. switched before mirroring jdiExams),
      // read from the standby DB catalog so learners never lose access to assessments.
      if (catalog.quotaHit || (catalog.jdiDocs.length === 0 && catalog.schoolDocs.length === 0)) {
        const standby = getStandbyAdminDb();
        if (standby) {
          const standbyKey = activeDbKey === "(default)" ? "legacy" : "(default)";
          const standbyCatalog = await loadCachedExamCatalog(standby, standbyKey);
          if (!standbyCatalog.quotaHit && (standbyCatalog.jdiDocs.length > 0 || standbyCatalog.schoolDocs.length > 0)) {
            catalog = standbyCatalog;
          } else if (catalog.quotaHit && standbyCatalog.quotaHit) {
            return json(503, {
              code: "QUOTA_EXHAUSTED",
              error: "Daily Firestore read quota has been reached on both databases. Please retry after Midnight PT (8:00 AM WAT).",
            });
          }
        } else if (catalog.quotaHit) {
          return json(503, {
            code: "QUOTA_EXHAUSTED",
            error: "Daily Firestore read quota has been reached. Please switch database in Admin Settings or retry after Midnight PT (8:00 AM WAT).",
          });
        }
      }

      const now = Date.now();
      const mergedExamMap = new Map<string, Record<string, any>>();
      const registerEntries = (
        entries: Array<{ id: string; data: Record<string, any> }>,
        source: "jdiExams" | "schoolExams"
      ) => {
        entries.forEach((d) => {
          mergedExamMap.set(
            d.id,
            mergeExamRecordByPrecedence(
              mergedExamMap.get(d.id) || null,
              { id: d.id, ...(d.data || {}) },
              source,
              now
            )
          );
        });
      };
      registerEntries(catalog.schoolDocs, "schoolExams");
      registerEntries(catalog.jdiDocs, "jdiExams");

      const notifiedExamIds = new Set<string>();
      try {
        const identityList = Array.from(studentIdentitySet).slice(0, 6);
        const notifSnaps = await Promise.all(
          identityList.flatMap(sid => [
            adminDb.collection("notifications").where("recipientId", "==", sid).limit(50).get().catch(() => null),
            adminDb.collection("notifications").where("studentId", "==", sid).limit(50).get().catch(() => null),
            adminDb.collection("jdiNotifications").where("recipientUid", "==", sid).limit(50).get().catch(() => null),
          ])
        );
        const allMergedExams = Array.from(mergedExamMap.values());
        notifSnaps.forEach(nSnap => {
          nSnap?.docs?.forEach((nd: any) => {
            const n = nd.data() || {};
            const directExamId = String(n.examId || n.assessmentId || "").trim();
            if (directExamId) notifiedExamIds.add(directExamId);
            const docIdStr = String(nd.id || "");
            if (docIdStr) {
              allMergedExams.forEach(rawEx => {
                const exId = String(rawEx.id || "").trim();
                if (exId && docIdStr.includes(exId)) {
                  notifiedExamIds.add(exId);
                }
              });
            }
          });
        });
      } catch {
        // ignore
      }

      const rows = Array.from(mergedExamMap.values())
        .map(raw => {
          const canonicalStatus = resolveCanonicalExamStatus(raw, now);
          const metadata: any = { ...studentSafe(raw) };
          delete metadata.questions;
          return {
            id: String(raw.id),
            ...metadata,
            schoolName: resolvePartnerSchoolName(raw.schoolName, resolvedSchoolName),
            _raw: { ...raw, status: canonicalStatus },
            _rawStatus: canonicalStatus,
          };
        })
        .filter((exam: any) => {
          if (exam._rawStatus === "draft" || exam._rawStatus === "archived") {
            return false;
          }
          return isStudentEligibleForWork(
            {
              id: student.id,
              uid: c.uid,
              studentIds: Array.from(studentIdentitySet),
              notifiedExamIds: Array.from(notifiedExamIds),
              schoolId: canonicalSchoolId || schoolId,
              schoolAliases: Array.from(schoolAliases),
              schoolName: resolvedSchoolName,
              class: studentClassNormalized || studentClassRaw,
              programIds: student.data.programIds,
              schoolProgramIds: Array.from(schoolProgramIds),
              schoolProgramTitles: Array.from(schoolProgramTitles),
              selectedProgramIds: student.data.selectedProgramIds,
              assignedProgramIds: student.data.assignedProgramIds,
              assignedTrackIds: student.data.assignedTrackIds,
              enrolledProgramIds: student.data.enrolledProgramIds,
              enrolledPrograms: student.data.enrolledPrograms,
              programs: student.data.programs,
              subjects: student.data.subjects,
              programId: student.data.programId || c.user.programId,
              programName: student.data.programName || c.user.programName,
              track: student.data.track || student.data.plan || c.user.track,
            },
            exam._raw
          );
        })
        .map((exam: any) => {
          const { _raw, _rawStatus, ...safeExam } = exam;
          const rawFrom = exam.availableFrom ? new Date(exam.availableFrom).getTime() : 0;
          const from = Number.isFinite(rawFrom) ? rawFrom : 0;
          const rawUntil = exam.availableUntil ? new Date(exam.availableUntil).getTime() : Number.MAX_SAFE_INTEGER;
          let until = Number.isFinite(rawUntil) ? rawUntil : Number.MAX_SAFE_INTEGER;
          if (from > 0 && until < Number.MAX_SAFE_INTEGER && until <= from) {
            const plus12h = until + 12 * 60 * 60 * 1000;
            until = plus12h > from ? plus12h : Number.MAX_SAFE_INTEGER;
          }
          // Automatic scheduled activation: if status is scheduled and activation time has arrived, promote to active
          let effectiveRawStatus = _rawStatus;
          if (
            effectiveRawStatus === "scheduled" &&
            from > 0 &&
            now >= from &&
            now < until
          ) {
            effectiveRawStatus = "active";
            const activatedData = { ..._raw, status: "active" };
            void Promise.all([
              adminDb.collection("jdiExams").doc(exam.id).set({ status: "active", updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined),
              adminDb.collection("schoolExams").doc(exam.id).set({ status: "active", updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined),
              notifyStudentsOfPublishedExam(exam.id, activatedData).catch(() => undefined),
            ]);
          }
          const manuallyOpenedOrReopened = Boolean(_raw?.manuallyOpenedAt || _raw?.manuallyReopenedAt);
          const pastEffectiveDeadline = isExamPastEffectiveDeadline(_raw, now);
          const status =
            effectiveRawStatus === "completed" || effectiveRawStatus === "closed" || pastEffectiveDeadline
              ? "completed"
              : (!manuallyOpenedOrReopened && Number.isFinite(from) && from > 0 && now < from) || effectiveRawStatus === "scheduled"
                ? "upcoming"
                : effectiveRawStatus === "active"
                  ? "active"
                  : "completed";
          return {
            ...safeExam,
            rawStatus: effectiveRawStatus,
            status,
            manuallyOpenedAt: _raw?.manuallyOpenedAt || null,
            manuallyClosedAt: _raw?.manuallyClosedAt || null,
            manuallyReopenedAt: _raw?.manuallyReopenedAt || null,
            allowInProgressFinish: _raw?.allowInProgressFinish === true,
            // Passcode becomes visible to eligible student recipients once the assessment is active
            passcode: status === "active" && _raw?.passcode ? String(_raw.passcode) : undefined,
          };
        });

      const [attemptsByStudentId, attemptsByUid] = await Promise.all([
        adminDb.collection("jdiExamAttempts").where("studentId", "==", student.id).limit(200).get(),
        c.uid !== student.id
          ? adminDb.collection("jdiExamAttempts").where("studentUid", "==", c.uid).limit(200).get()
          : Promise.resolve({ docs: [] as any[] }),
      ]);

      const attemptsByExam: Record<string, any> = {};
      for (const attemptDoc of [...attemptsByStudentId.docs, ...attemptsByUid.docs]) {
        const a = attemptDoc.data() || {};
        const current = attemptsByExam[String(a.examId)];
        const startedMs = a.startedAt?.toMillis?.() || (a.startedAt ? new Date(a.startedAt).getTime() : 0) || 0;
        if (!current || startedMs >= (current.startedAtMs || 0)) {
          const examDoc = mergedExamMap.get(String(a.examId)) || {};
          const maxScore = computeExamMaxScore(examDoc, a);
          const released = isAttemptResultReleased(a, examDoc);
          const resolvedReleasedAt = a.releasedAt?.toDate
            ? a.releasedAt.toDate().toISOString()
            : a.releasedAt || (released ? (a.updatedAt?.toDate ? a.updatedAt.toDate().toISOString() : a.updatedAt || a.submittedAt || new Date().toISOString()) : undefined);
          attemptsByExam[String(a.examId)] = {
            attemptId: attemptDoc.id,
            attemptStatus: a.status,
            score: released ? a.score : undefined,
            maxScore,
            percentage: released && typeof a.score === "number" ? calculateScorePercentage(a.score, maxScore) : undefined,
            releasedAt: released ? resolvedReleasedAt : undefined,
            resultReleased: released,
            startedAtMs: startedMs,
          };
        }
      }

      const withAttempts = rows.map((exam: any) => {
        const a = attemptsByExam[String(exam.id)];
        if (!a) return exam;
        const { startedAtMs, ...safeAttempt } = a;
        return { ...exam, ...safeAttempt };
      });

      return json(200, {
        exams: withAttempts,
        studentClass: studentClassNormalized || studentClassRaw,
        schoolId,
        schoolName: resolvedSchoolName,
      });
    }

    if (method === "POST" && path.endsWith("/examination-passcode")) {
      if (!isAssessmentStudentRole(c.role)) return json(403, { error: "Student access required." });
      if (String(event.body || "").length > 20000) return json(413, { error: "Request too large." });
      const body = JSON.parse(event.body || "{}");
      const examId = String(body.examId || "").trim();
      const passcode = String(body.passcode || "").trim();
      if (!examId) {
        return json(400, { error: "Assessment ID is required." });
      }
      const student = await getStudent(c.uid, c.user);
      if (!student) return json(403, { error: "This account is not assigned to a student record." });

      let ref = adminDb.collection("jdiExams").doc(examId);
      let examSnap = await ref.get().catch(() => null);
      if (!examSnap?.exists) {
        ref = adminDb.collection("schoolExams").doc(examId);
        examSnap = await ref.get().catch(() => null);
      }
      if (!examSnap?.exists) {
        const standby = getStandbyAdminDb();
        if (standby) {
          const sbJdi = await standby.collection("jdiExams").doc(examId).get().catch(() => null);
          if (sbJdi?.exists) {
            ref = sbJdi.ref;
            examSnap = sbJdi;
          } else {
            const sbSch = await standby.collection("schoolExams").doc(examId).get().catch(() => null);
            if (sbSch?.exists) {
              ref = sbSch.ref;
              examSnap = sbSch;
            }
          }
        }
      }
      if (!examSnap?.exists) return json(403, { error: "The assessment details could not be found." });
      const exam = examSnap.data() || {};

      const workType = normalizeWorkType(exam.workType, exam);
      // Phase 2 Access Control Policy:
      // TESTS & EXAMINATIONS require access code if one is set.
      // ASSIGNMENTS & ACTIVITIES do NOT require an access code!
      const requiresCode = (workType === "TEST" || workType === "EXAMINATION") && Boolean(exam.passcode || exam.passcodeHash);

      if (requiresCode && !passcode) {
        return json(400, { error: `Enter the passcode to access this ${workType.toLowerCase()}.` });
      }

      const now = Date.now();
      const rawFrom = exam.availableFrom ? new Date(exam.availableFrom).getTime() : 0;
      const from = Number.isFinite(rawFrom) ? rawFrom : 0;
      const rawUntil = exam.availableUntil ? new Date(exam.availableUntil).getTime() : Number.MAX_SAFE_INTEGER;
      let until = Number.isFinite(rawUntil) ? rawUntil : Number.MAX_SAFE_INTEGER;
      if (from > 0 && until < Number.MAX_SAFE_INTEGER && until <= from) {
        const plus12h = until + 12 * 60 * 60 * 1000;
        until = plus12h > from ? plus12h : Number.MAX_SAFE_INTEGER;
      }
      const schoolId = String(
        student.data.schoolId || student.data.school_id || student.data.schoolDocId || c.user.schoolId || ""
      ).trim();
      const studentClass = String(
        student.data.class ||
          student.data.className ||
          student.data.grade ||
          student.data.classLevel ||
          student.data.classId ||
          student.data.class_id ||
          c.user.class ||
          ""
      ).trim();

      const studentSchoolName = schoolId
        ? await resolveSchoolNameById(schoolId, student.data.schoolName || c.user.schoolName || "")
        : resolvePartnerSchoolName(student.data.schoolName || c.user.schoolName || "");
      const passcodeStudentIdentitySet = new Set<string>(
        [student.id, c.uid, student.data.studentDocId, student.data.firebaseUid, student.data.userId, c.user.studentDocId]
          .map(v => String(v || "").trim())
          .filter(Boolean)
      );
      const passcodeNotifiedExamIds = new Set<string>();
      try {
        const identityList = Array.from(passcodeStudentIdentitySet).slice(0, 6);
        const notifSnaps = await Promise.all(
          identityList.flatMap(sid => [
            adminDb.collection("notifications").where("recipientId", "==", sid).limit(30).get().catch(() => null),
            adminDb.collection("jdiNotifications").where("recipientUid", "==", sid).limit(30).get().catch(() => null),
          ])
        );
        notifSnaps.forEach(nSnap => {
          nSnap?.docs?.forEach((nd: any) => {
            const n = nd.data() || {};
            const directExamId = String(n.examId || n.assessmentId || "").trim();
            if (directExamId) passcodeNotifiedExamIds.add(directExamId);
            if (String(nd.id || "").includes(examId)) passcodeNotifiedExamIds.add(examId);
          });
        });
      } catch {
        // ignore
      }
      const passcodeSchoolAliases = Array.from(
        new Set(
          [schoolId, student.data.schoolDocId, student.data.schoolCode, studentSchoolName, student.data.schoolName]
            .map(v => String(v || "").trim())
            .filter(Boolean)
        )
      );
      const assigned = isStudentEligibleForWork(
        {
          id: student.id,
          uid: c.uid,
          studentIds: Array.from(passcodeStudentIdentitySet),
          notifiedExamIds: Array.from(passcodeNotifiedExamIds),
          schoolId,
          schoolAliases: passcodeSchoolAliases,
          schoolName: studentSchoolName,
          class: studentClass,
          grade: student.data.grade,
          classLevel: student.data.classLevel,
          className: student.data.className,
          programIds: student.data.programIds,
          selectedProgramIds: student.data.selectedProgramIds,
          assignedProgramIds: student.data.assignedProgramIds,
          assignedTrackIds: student.data.assignedTrackIds,
          enrolledProgramIds: student.data.enrolledProgramIds,
          enrolledPrograms: student.data.enrolledPrograms,
          programs: student.data.programs,
          subjects: student.data.subjects,
          programId: student.data.programId || c.user.programId,
          programName: student.data.programName || c.user.programName,
          track: student.data.track || student.data.plan || c.user.track,
        },
        exam
      );

      // Auto-promote scheduled assessment when its scheduled activation time has arrived
      if (exam.status === "scheduled" && from > 0 && now >= from && now < until) {
        exam.status = "active";
        await Promise.all([
          adminDb.collection("jdiExams").doc(examId).set({ status: "active", updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined),
          adminDb.collection("schoolExams").doc(examId).set({ status: "active", updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined),
          notifyStudentsOfPublishedExam(examId, { ...exam, status: "active" }).catch(() => undefined),
        ]);
      }

      const manuallyOpenedOrReopened = Boolean(exam.manuallyOpenedAt || exam.manuallyReopenedAt);
      const pastEffectiveDeadline = isExamPastEffectiveDeadline(exam, now);
      const active =
        exam.status === "active" &&
        (manuallyOpenedOrReopened || !Number.isFinite(from) || now >= from) &&
        !pastEffectiveDeadline;

      const isRetakeRequest = body.retake === true;
      const examAllowsRetake =
        exam.limitOneAttempt === false ||
        Number(exam.maxAttempts || 1) > 1;

      let priorAuthorizedForRetake = false;
      if (isRetakeRequest && requiresCode && !passcode && assigned && active) {
        const candidateLockId = createHash("sha256")
          .update(examId + ":" + student.id)
          .digest("hex");
        const [priorLockSnap, priorLegacySnap, priorAttemptQuery] = await Promise.all([
          adminDb.collection("jdiAttemptLimits").doc(candidateLockId).get().catch(() => null),
          adminDb.collection("jdiExamAttempts").doc(candidateLockId).get().catch(() => null),
          adminDb
            .collection("jdiExamAttempts")
            .where("examId", "==", examId)
            .where("studentUid", "==", c.uid)
            .limit(1)
            .get()
            .catch(() => null),
        ]);
        const hasPriorAttempt = Boolean(
          priorLockSnap?.exists ||
            priorLegacySnap?.exists ||
            (priorAttemptQuery && !priorAttemptQuery.empty)
        );
        if (hasPriorAttempt && (examAllowsRetake || Boolean(priorLegacySnap?.exists))) {
          priorAuthorizedForRetake = true;
        }
      }

      let validCode = !requiresCode || priorAuthorizedForRetake;
      if (requiresCode && !priorAuthorizedForRetake) {
        const validHash = typeof exam.passcodeHash === "string" && typeof exam.passcodeSalt === "string";
        const candidateUpper = validHash ? hashCode(exam.passcodeSalt, passcode) : "";
        const candidateExact = validHash ? hashLegacyExact(exam.passcodeSalt, passcode) : "";
        const hashMatched =
          validHash &&
          (constantEqual(candidateUpper, exam.passcodeHash) || constantEqual(candidateExact, exam.passcodeHash));
        const directMatched =
          !validHash &&
          typeof exam.passcode === "string" &&
          exam.passcode.trim().toUpperCase() === passcode.toUpperCase();
        validCode = hashMatched || directMatched;
      }

      if (requiresCode && !priorAuthorizedForRetake) {
        const throttleRef = adminDb.collection("jdiPasscodeAttempts").doc(c.uid + "_" + examId);
        const throttleDecision = await adminDb.runTransaction(async tx => {
          const snap = await tx.get(throttleRef);
          const data = snap.data() || {};
          const nowMs = Date.now();
          const oldStart = Number(data.windowStart || 0);
          const count = nowMs - oldStart > 15 * 60 * 1000 ? 0 : Number(data.failedCount || 0);
          if (count >= 5) return { blocked: true };
          if (!validCode) {
            tx.set(
              throttleRef,
              {
                windowStart: count === 0 ? nowMs : oldStart || nowMs,
                failedCount: count + 1,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          } else if (assigned && active && snap.exists) {
            tx.delete(throttleRef);
          }
          return { blocked: false };
        });

        if (throttleDecision.blocked) {
          return json(429, { error: "Too many incorrect attempts. Wait 15 minutes before trying again." });
        }
      }

      if (!assigned || !active || !validCode) {
        return json(403, { error: "The passcode could not be validated for this assessment." });
      }

      const resolvedDeliveryMode = normalizeDeliveryMode(exam.deliveryMode, exam);
      const externalUrl = String(exam.externalUrl || exam.url || exam.link || "").trim();

      // Universal Coding Lab access: all authenticated learners assigned to this assessment may launch it.
      // School/account billing locks and passcode/assignment checks above remain enforced.

      // For external link examinations, verify passcode and return the external URL directly without creating native attempt locks
      if (resolvedDeliveryMode === "EXTERNAL_LINK" && externalUrl) {
        return json(200, {
          unlocked: true,
          deliveryMode: "EXTERNAL_LINK",
          externalUrl,
        });
      }

      const legacyAttemptId = createHash("sha256")
        .update(examId + ":" + student.id)
        .digest("hex");
      const legacyAttempt = await adminDb.collection("jdiExamAttempts").doc(legacyAttemptId).get();
      if (legacyAttempt.exists && !isRetakeRequest) {
        const legacy = legacyAttempt.data() || {};
        if (
          legacy.status === "in_progress" &&
          legacy.studentUid === c.uid &&
          (!legacy.deadlineAt || new Date(legacy.deadlineAt).getTime() > now)
        ) {
          return json(200, { attemptId: legacyAttemptId, resumed: true, deliveryMode: resolvedDeliveryMode });
        }
      }
      const legacyData = legacyAttempt.exists ? legacyAttempt.data() || {} : {};
      const legacyWasEmptyExpired =
        legacyData.status === "expired" && Object.keys(legacyData.answers || {}).length === 0;
      const legacyAttemptsUsed = legacyAttempt.exists && !legacyWasEmptyExpired ? 1 : 0;
      const lockId = createHash("sha256")
        .update(examId + ":" + student.id)
        .digest("hex");
      const lockRef = adminDb.collection("jdiAttemptLimits").doc(lockId);
      const attemptId = randomBytes(16).toString("hex");
      const attemptRef = adminDb.collection("jdiExamAttempts").doc(attemptId);
      const hasTimeLimit =
        exam.hasTimeLimit !== undefined
          ? Boolean(exam.hasTimeLimit)
          : exam.durationMinutes !== null &&
            exam.durationMinutes !== undefined &&
            Number(exam.durationMinutes) > 0;
      const duration = hasTimeLimit
        ? Math.min(525600, Math.max(1, Number(exam.durationMinutes || 30)))
        : null;
      const questions = Array.isArray(exam.questions) ? exam.questions : [];
      const ordering = generateAttemptOrdering(exam, questions);
      const {
        questionOrder,
        optionOrderMap,
        assessmentLayoutSnapshot,
        questionOrderByGroup,
      } = ordering;

      const resolvedSchoolName = await resolveSchoolNameById(
        schoolId || String(exam.schoolId || ""),
        exam.schoolName || student.data.schoolName || ""
      );
      const studentFullName = String(
        student.data.fullName ||
          student.data.studentName ||
          student.data.name ||
          [student.data.firstName, student.data.lastName].filter(Boolean).join(" ") ||
          c.user.name ||
          c.user.fullName ||
          "Student"
      ).trim();
      const canonicalStudentClass = normalizeClassName(studentClass) || studentClass;
      const maxScore = computeExamMaxScore(exam);
      const attemptReferenceNumber = resolveAttemptReferenceNumber(attemptId);
      const attemptNormalizedRef = normalizeReferenceCode(attemptReferenceNumber);

      const attempt = {
        examId,
        examTitle: String(exam.title || "Assessment"),
        subject: String(exam.subject || "General"),
        referenceNumber: attemptReferenceNumber,
        normalizedRef: attemptNormalizedRef,
        studentId: student.id,
        studentUid: c.uid,
        studentName: studentFullName,
        className: canonicalStudentClass,
        schoolId: schoolId || String(exam.schoolId || ""),
        schoolName: resolvedSchoolName,
        status: "in_progress",
        deliveryMode: resolvedDeliveryMode,
        maxScore,
        questionsSnapshot: questions,
        assessmentLayoutSnapshot,
        questionOrderByGroup,
        startedAt: FieldValue.serverTimestamp(),
        deadlineAt: duration ? new Date(now + duration * 60000).toISOString() : null,
        allocatedDurationMinutes: duration || null,
        isPaused: false,
        answers: {},
        questionOrder,
        optionOrderMap,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      let resumed = false;
      let finalAttemptId = attemptId;
      await adminDb.runTransaction(async tx => {
        const [lockSnap, existingExam] = await Promise.all([tx.get(lockRef), tx.get(ref)]);
        const currentExam = existingExam.data() || {};
        const rawCurrentFrom = currentExam.availableFrom ? Date.parse(String(currentExam.availableFrom)) : 0;
        const currentFrom = Number.isFinite(rawCurrentFrom) ? rawCurrentFrom : 0;
        const rawCurrentUntil = currentExam.availableUntil
          ? Date.parse(String(currentExam.availableUntil))
          : Number.MAX_SAFE_INTEGER;
        let currentUntil = Number.isFinite(rawCurrentUntil) ? rawCurrentUntil : Number.MAX_SAFE_INTEGER;
        if (currentFrom > 0 && currentUntil < Number.MAX_SAFE_INTEGER && currentUntil <= currentFrom) {
          const plus12h = currentUntil + 12 * 60 * 60 * 1000;
          currentUntil = plus12h > currentFrom ? plus12h : Number.MAX_SAFE_INTEGER;
        }
        const effectiveStatus =
          currentExam.status === "scheduled" && currentFrom > 0 && Date.now() >= currentFrom
            ? "active"
            : currentExam.status;
        const lock = lockSnap.data() || {};
        const allowRetakes =
          currentExam.limitOneAttempt === false ||
          Number(currentExam.maxAttempts || 1) > 1;
        const maxAttempts = allowRetakes
          ? Math.max(50, Number(currentExam.maxAttempts || 50))
          : Math.min(50, Math.max(1, Number(currentExam.maxAttempts || 1)));
        let previousActiveWasEmptyExpired = false;
        if (lock.activeAttemptId) {
          const activeRef = adminDb.collection("jdiExamAttempts").doc(String(lock.activeAttemptId));
          const activeSnap = await tx.get(activeRef);
          const activeData = activeSnap.data() || {};
          const allowFinishAfterManualClose = currentExam.allowInProgressFinish === true;
          const isPausedPausable =
            activeData.isPaused === true && canPauseAssessmentWorkType(currentExam.workType);
          const notExpiredOrPaused =
            isPausedPausable ||
            !activeData.deadlineAt ||
            new Date(activeData.deadlineAt).getTime() > Date.now();
          if (
            !isRetakeRequest &&
            activeSnap.exists &&
            activeData.status === "in_progress" &&
            activeData.studentUid === c.uid &&
            notExpiredOrPaused &&
            (effectiveStatus === "active" ||
              ((effectiveStatus === "completed" || effectiveStatus === "closed") && allowFinishAfterManualClose))
          ) {
            if (isPausedPausable) {
              const remSec = Number(activeData.remainingSecondsAtPause || 0);
              const resumedDeadline =
                Number.isFinite(remSec) && remSec > 0
                  ? new Date(Date.now() + remSec * 1000).toISOString()
                  : null;
              tx.update(activeRef, {
                isPaused: false,
                pausedAt: FieldValue.delete(),
                remainingSecondsAtPause: FieldValue.delete(),
                deadlineAt: resumedDeadline ? resumedDeadline : FieldValue.delete(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
            resumed = true;
            finalAttemptId = activeRef.id;
            return;
          }
          if (
            activeSnap.exists &&
            activeData.status === "expired" &&
            Object.keys(activeData.answers || {}).length === 0
          ) {
            previousActiveWasEmptyExpired = true;
          }
        }
        const currentManuallyOpened = Boolean(currentExam.manuallyOpenedAt || currentExam.manuallyReopenedAt);
        const currentPastEffectiveDeadline = isExamPastEffectiveDeadline(currentExam, Date.now());
        if (
          !existingExam.exists ||
          effectiveStatus !== "active" ||
          (!currentManuallyOpened && Number.isFinite(currentFrom) && Date.now() < currentFrom) ||
          currentPastEffectiveDeadline
        ) {
          throw new Error("INACTIVE_EXAM");
        }
        const usedAttempts = previousActiveWasEmptyExpired
          ? 0
          : Math.max(Number(lock.attemptCount || 0), legacyAttemptsUsed);
        if (!allowRetakes && usedAttempts >= maxAttempts) throw new Error("ATTEMPT_LIMIT");
        tx.create(attemptRef, attempt);
        tx.set(
          lockRef,
          {
            examId,
            studentId: student.id,
            studentUid: c.uid,
            schoolId: schoolId || String(exam.schoolId || ""),
            attemptCount: usedAttempts + 1,
            activeAttemptId: attemptId,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });
      return json(200, { attemptId: finalAttemptId, resumed, deliveryMode: resolvedDeliveryMode });
    }

    if (method === "GET" && path.endsWith("/tutor-examinations")) {
      if (!canAuthorOrMutateExam(c.role)) {
        return json(403, { error: "Only authorised tutors and Super Admins can access assessment authoring data." });
      }
      const requestedSchoolId = event.queryStringParameters?.schoolId;
      const schoolId =
        adminRoles.includes(c.role) && requestedSchoolId === ""
          ? ""
          : String(requestedSchoolId || "").trim();

      const docs = new Map<string, any>();
      if (schoolId) {
        if (!(await permittedSchool(c, schoolId))) {
          return json(403, { error: "You do not have access to this school." });
        }
        const schoolExams = await adminDb.collection("jdiExams").where("schoolId", "==", schoolId).limit(150).get();
        schoolExams.docs.forEach((d: any) => docs.set(d.id, d));
      } else if (adminRoles.includes(c.role)) {
        const allExams = await adminDb.collection("jdiExams").limit(250).get();
        allExams.docs.forEach((d: any) => docs.set(d.id, d));
      } else if (staffRoles.includes(c.role)) {
        const tutorSchoolIds = await resolveTutorSchoolIds(c);
        const [byCreatedBy, byTutorId, ...schoolSnaps] = await Promise.all([
          adminDb.collection("jdiExams").where("createdBy", "==", c.uid).limit(150).get(),
          adminDb.collection("jdiExams").where("tutorId", "==", c.uid).limit(150).get(),
          ...tutorSchoolIds.slice(0, 10).map(sid =>
            adminDb.collection("jdiExams").where("schoolId", "==", sid).limit(100).get()
          ),
        ]);
        for (const snap of [byCreatedBy, byTutorId, ...schoolSnaps]) {
          snap.docs.forEach((d: any) => {
            const ed = d.data() || {};
            const dSchoolId = String(ed.schoolId || "").trim();
            if (
              dSchoolId &&
              dSchoolId.toLowerCase() !== "private" &&
              String(ed.recipientMode || "").toUpperCase() !== "PRIVATE_LEARNERS" &&
              !tutorSchoolIds.includes(dSchoolId)
            ) {
              return;
            }
            docs.set(d.id, d);
          });
        }
      }

      const referencedSchoolIds = Array.from(
        new Set(
          Array.from(docs.values())
            .map((d: any) => String(d.data()?.schoolId || "").trim())
            .filter(Boolean)
        )
      );
      const schoolNameMap = new Map<string, string>();
      await Promise.all(
        referencedSchoolIds.map(async sid => {
          const sName = await resolveSchoolNameById(sid);
          if (sName) schoolNameMap.set(sid, sName);
        })
      );

      const examRows = Array.from(docs.values())
        .map((d: any) => ({
          id: d.id,
          ...tutorSafe(d.data(), c, schoolNameMap),
        }))
        .sort((a: any, b: any) => {
          const ta = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
          const tb = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
          return tb - ta;
        });

      const result: any = { exams: examRows };

      if (String(event.queryStringParameters?.includeStudents || "") === "true") {
        const tutorSchoolIds = staffRoles.includes(c.role) ? await resolveTutorSchoolIds(c) : [];
        const allowedSchoolIds = schoolId ? [schoolId] : tutorSchoolIds;
        const [individuals, schoolStudents] = await Promise.all([
          adminDb.collection("individualStudents").limit(500).get(),
          adminDb.collection("students").limit(500).get(),
        ]);
        const studentMap = new Map<string, any>();
        for (const snap of [individuals, schoolStudents]) {
          for (const d of snap.docs) {
            const s = d.data() || {};
            const linkedSchool = String(s.schoolId || s.school_id || s.schoolDocId || "").trim();
            const assigned = [s.tutorId, s.staffId, s.assignedTutorId, s.assignedStaffId, s.instructorId]
              .map((v: any) => String(v || ""))
              .includes(c.uid);
            const visible =
              adminRoles.includes(c.role) ||
              assigned ||
              (linkedSchool && allowedSchoolIds.includes(linkedSchool));
            if (visible) {
              const rawClass = String(s.className || s.classLevel || s.classId || s.class || s.grade || "").trim();
              studentMap.set(d.id, {
                id: d.id,
                name: String(s.fullName || s.studentName || s.name || "Student"),
                className: normalizeClassName(rawClass) || rawClass,
                schoolId: linkedSchool,
              });
            }
          }
        }
        result.students = Array.from(studentMap.values()).slice(0, 500);
      }
      return json(200, result);
    }

    if (method === "POST" && path.endsWith("/tutor-examinations")) {
      if (String(event.body || "").length > 500000) {
        return json(413, { error: "Assessment draft is too large." });
      }
      if (!canAuthorOrMutateExam(c.role)) {
        return json(403, { error: "Only authorised tutors and Super Admins can create or edit assessments." });
      }
      const body = JSON.parse(event.body || "{}");
      const requestedExamId = String(body.examId || body.id || "").trim();

      let existingDoc: any = null;
      if (requestedExamId) {
        const existingSnap = await adminDb.collection("jdiExams").doc(requestedExamId).get();
        if (existingSnap.exists) {
          existingDoc = existingSnap.data() || {};
          const tutorSchoolIds = staffRoles.includes(c.role) ? await resolveTutorSchoolIds(c) : undefined;
          if (!canManageExamRecord(existingDoc, c.uid, c.role, tutorSchoolIds)) {
            return json(403, { error: "You can only edit or republish assessments for your assigned schools." });
          }
        }
      }

      let schoolId = String(body.schoolId ?? existingDoc?.schoolId ?? c.user.schoolId ?? "").trim();
      const audienceType = body.audienceType === "individual" ? "individual" : "school";
      const studentIds: string[] =
        audienceType === "individual" && Array.isArray(body.studentIds)
          ? [...new Set<string>(body.studentIds.map((v: any) => String(v).trim()).filter(Boolean))].slice(0, 200)
          : [];
      const studentUids: string[] = [];

      if (audienceType === "school") {
        if (!schoolId || !(await permittedSchool(c, schoolId))) {
          return json(403, { error: "You do not have access to this school." });
        }
      } else {
        if (!studentIds.length) {
          return json(400, { error: "Select at least one individually enrolled student." });
        }
        for (const studentId of studentIds) {
          let record: any = null;
          for (const name of ["individualStudents", "students"]) {
            const snap = await adminDb.collection(name).doc(studentId).get();
            if (snap.exists) {
              record = snap.data() || {};
              break;
            }
          }
          if (!record) return json(404, { error: "Student record not found: " + studentId });
          if (!adminRoles.includes(c.role)) {
            const assignedToTutor = [
              record.tutorId,
              record.staffId,
              record.assignedTutorId,
              record.assignedStaffId,
              record.instructorId,
            ]
              .map((v: any) => String(v || ""))
              .includes(c.uid);
            const linkedSchool = String(record.schoolId || record.school_id || "");
            const hasSchoolAccess = Boolean(linkedSchool && (await permittedSchool(c, linkedSchool)));
            if (!assignedToTutor && !hasSchoolAccess) {
              return json(403, { error: "You are not authorised to assign an assessment to student " + studentId });
            }
          }
          const uid = String(record.firebaseUid || record.userId || record.uid || studentId);
          studentUids.push(uid);
        }
        schoolId = "";
      }

      const seriesName = String(body.seriesName || "").trim().slice(0, 160);
      const courseName = String(body.courseName || "").trim().slice(0, 160);
      const learningVideoUrl = String(body.learningVideoUrl || "").trim().slice(0, 2000);
      if (learningVideoUrl) {
        try {
          const url = new URL(learningVideoUrl);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error("URL");
        } catch {
          return json(400, { error: "Learning video URL must be a valid http or https link." });
        }
      }

      const validatedExam = validateExamCreationPayload(body, existingDoc);
      if ("error" in validatedExam && validatedExam.error) {
        return json(400, { error: validatedExam.error });
      }

      const {
        deliveryMode,
        workType: validatedWorkType,
        hasTimeLimit: validatedHasTimeLimit,
        limitOneAttempt: validatedLimitOneAttempt,
        maxAttempts: validatedMaxAttempts,
        releaseGradesPolicy: validatedReleasePolicy,
        title,
        subject,
        description,
        externalUrl,
        questions: normalizedQuestions,
        questionCount,
        assessmentLayout: validatedAssessmentLayout,
        maxScore: computedMaxScore,
        durationMinutes,
        gradingMode,
        engineVersion: validatedEngineVersion,
        codingLabConfig: validatedCodingLabConfig,
        codingLabGameConfig: validatedCodingLabGameConfig,
      } = validatedExam as Exclude<typeof validatedExam, { error: string }> & Record<string, any>;

      const resolvedLimitOneAttempt =
        body.limitOneAttempt !== undefined
          ? Boolean(body.limitOneAttempt)
          : validatedLimitOneAttempt !== undefined
          ? Boolean(validatedLimitOneAttempt)
          : existingDoc?.limitOneAttempt !== false;
      const requestedMaxAttempts = resolvedLimitOneAttempt
        ? 1
        : Math.min(50, Math.max(2, Number(body.maxAttempts ?? validatedMaxAttempts ?? existingDoc?.maxAttempts ?? 10) || 10));

      const fromTime = body.availableFrom ? new Date(String(body.availableFrom)).getTime() : null;
      const untilTime = body.availableUntil ? new Date(String(body.availableUntil)).getTime() : null;
      if (
        (fromTime !== null && !Number.isFinite(fromTime)) ||
        (untilTime !== null && !Number.isFinite(untilTime)) ||
        (fromTime !== null && untilTime !== null && untilTime <= fromTime)
      ) {
        return json(400, { error: "The assessment closing time must be after its opening time." });
      }

      const rawPasscode = String(body.passcode || existingDoc?.passcode || randomBytes(4).toString("hex").toUpperCase()).trim();
      if (rawPasscode.length < 4 || rawPasscode.length > 128) {
        return json(400, { error: "Passcodes must be between 4 and 128 characters." });
      }
      const passcode = rawPasscode.toUpperCase();
      const salt = randomBytes(16).toString("hex");
      const status =
        body.status === "active"
          ? "active"
          : body.status === "scheduled"
            ? "scheduled"
            : body.status === "completed"
              ? "completed"
              : body.status === "archived"
                ? "archived"
                : "draft";
      if (status === "scheduled" && fromTime === null) {
        return json(400, { error: "Scheduled assessments need an opening date and time." });
      }

      const normalizedClassIds =
        audienceType === "school"
          ? normalizeClassList(
              Array.isArray(body.classIds) && body.classIds.length
                ? body.classIds
                : body.targetClass
                  ? [body.targetClass]
                  : existingDoc?.classIds || []
            )
          : [];

      // Universal Coding Lab authoring: tutors can assign Coding Lab (game-v2) assessments to any authorized school or individual learner
      let verifiedCodingLabProgramId = String(body.schoolProgramId || existingDoc?.schoolProgramId || "").trim();
      let verifiedCodingLabProgramName = "";
      if (deliveryMode === "CODING_LAB" && audienceType === "school" && schoolId && schoolId.toLowerCase() !== "private") {
        const candidateSchoolIds = Array.from(
          new Set(
            [schoolId, ...(Array.isArray(body.targetSchoolIds) ? body.targetSchoolIds : [])]
              .map((v: any) => String(v || "").trim())
              .filter((v) => v && v.toLowerCase() !== "private")
          )
        );
        for (const sid of candidateSchoolIds) {
          if (!(await permittedSchool(c, sid))) {
            return json(403, {
              error: "You are not assigned to the selected school for this Coding Lab assessment.",
            });
          }
        }
      }

      const resolvedSchoolName =
        audienceType === "school"
          ? await resolveSchoolNameById(schoolId, body.schoolName || existingDoc?.schoolName || "")
          : "Individual Learners";

      const maxScore = deliveryMode === "EXTERNAL_LINK" ? 0 : computedMaxScore;
      const targetDocId =
        requestedExamId && /^[a-zA-Z0-9_-]{4,120}$/.test(requestedExamId)
          ? requestedExamId
          : adminDb.collection("jdiExams").doc().id;
      const targetRef = adminDb.collection("jdiExams").doc(targetDocId);
      const examReferenceNumber = resolveExamReferenceNumber(targetDocId, existingDoc);
      const examNormalizedRef = normalizeReferenceCode(examReferenceNumber);

      const payload: Record<string, any> = {
        referenceNumber: examReferenceNumber,
        normalizedRef: examNormalizedRef,
        schoolId,
        schoolName: resolvedSchoolName,
        audienceType,
        studentIds: audienceType === "individual" ? studentIds : [],
        studentUids: audienceType === "individual" ? [...new Set(studentUids)] : [],
        ...(Array.isArray(body.targetSchoolIds) ? { targetSchoolIds: body.targetSchoolIds } : {}),
        ...(Array.isArray(body.targetStudentIds) ? { targetStudentIds: body.targetStudentIds } : {}),
        ...(Array.isArray(body.targetStudentUids) ? { targetStudentUids: body.targetStudentUids } : {}),
        ...(Array.isArray(body.excludedStudentIds) ? { excludedStudentIds: body.excludedStudentIds } : {}),
        ...(Array.isArray(body.targetProgramIds) ? { targetProgramIds: body.targetProgramIds } : {}),
        ...(Array.isArray(body.targetProgramTitles) ? { targetProgramTitles: body.targetProgramTitles } : {}),
        ...(body.gradeTargetMode ? { gradeTargetMode: body.gradeTargetMode } : {}),
        ...(body.gradeRange !== undefined ? { gradeRange: body.gradeRange } : {}),
        ...(body.recipientMode ? { recipientMode: body.recipientMode } : {}),
        ...(body.programId !== undefined ? { programId: String(body.programId || "") } : {}),
        ...(body.programTitle !== undefined ? { programTitle: String(body.programTitle || "") } : {}),
        ...(body.programName !== undefined ? { programName: String(body.programName || "") } : {}),
        ...(body.subProgramName !== undefined ? { subProgramName: String(body.subProgramName || "") } : {}),
        ...(body.programPath !== undefined ? { programPath: String(body.programPath || "") } : {}),
        ...(body.programBreadcrumbs !== undefined ? { programBreadcrumbs: String(body.programBreadcrumbs || "") } : {}),
        ...(body.primaryCategory !== undefined ? { primaryCategory: String(body.primaryCategory || "") } : {}),
        classIds: normalizedClassIds,
        targetClass: normalizedClassIds[0] || (audienceType === "school" ? "All Classes" : "Individual"),
        className: normalizedClassIds[0] || (audienceType === "school" ? "All Classes" : "Individual"),
        workType: validatedWorkType || body.workType || existingDoc?.workType || "EXAMINATION",
        title,
        subject,
        description,
        instructions: description,
        ...(body.deliverables !== undefined ? { deliverables: String(body.deliverables || "") } : {}),
        ...(Array.isArray(body.learningResources) ? { learningResources: body.learningResources } : {}),
        deliveryMode,
        externalUrl: deliveryMode === "EXTERNAL_LINK" ? externalUrl : "",
        url: deliveryMode === "EXTERNAL_LINK" ? externalUrl : "",
        seriesName,
        courseName,
        learningVideoUrl: learningVideoUrl || null,
        questions: deliveryMode === "NATIVE" ? normalizedQuestions : [],
        questionCount: deliveryMode === "NATIVE" ? questionCount : 0,
        ...(deliveryMode === "NATIVE" && validatedAssessmentLayout
          ? { assessmentLayout: validatedAssessmentLayout }
          : {}),
        ...(deliveryMode === "CODING_LAB" && validatedCodingLabGameConfig
          ? {
              engineVersion: validatedEngineVersion || "game-v2",
              codingLabGameConfig: validatedCodingLabGameConfig,
              schoolProgramId: verifiedCodingLabProgramId || String(body.programId || ""),
            }
          : deliveryMode === "CODING_LAB" && validatedCodingLabConfig
          ? {
              engineVersion: "scratch-v1",
              codingLabConfig: validatedCodingLabConfig,
              schoolProgramId: verifiedCodingLabProgramId || String(body.programId || ""),
              ...(verifiedCodingLabProgramName && !body.programTitle
                ? { programTitle: verifiedCodingLabProgramName, programName: verifiedCodingLabProgramName }
                : {}),
            }
          : {}),
        maxScore,
        hasTimeLimit: Boolean(validatedHasTimeLimit),
        durationMinutes,
        limitOneAttempt: resolvedLimitOneAttempt,
        maxAttempts: requestedMaxAttempts,
        shuffleQuestions: body.shuffleQuestions === true,
        shuffleOptions: body.shuffleOptions === true,
        gradingMode,
        releaseGradesPolicy: validatedReleasePolicy || body.releaseGradesPolicy || (gradingMode === "manual" ? "manual" : "immediate"),
        dueDate: body.dueDate !== undefined ? body.dueDate : existingDoc?.dueDate || null,
        availableFrom: body.availableFrom ? String(body.availableFrom) : null,
        availableUntil: body.availableUntil ? String(body.availableUntil) : null,
        status,
        ...(status === "active"
          ? {
              manuallyOpenedAt:
                body.manuallyOpenedAt ||
                existingDoc?.manuallyOpenedAt ||
                (fromTime === null || fromTime <= Date.now() ? new Date().toISOString() : null),
              ...(body.manuallyReopenedAt
                ? { manuallyReopenedAt: String(body.manuallyReopenedAt) }
                : existingDoc?.status === "completed" || existingDoc?.status === "closed"
                  ? { manuallyReopenedAt: new Date().toISOString() }
                  : {}),
              closureReason: null,
            }
          : {}),
        passcode,
        passcodeSalt: salt,
        passcodeHash: hashCode(salt, passcode),
        tutorId: existingDoc?.tutorId || existingDoc?.createdBy || c.uid,
        tutorName: String(body.tutorName || existingDoc?.tutorName || c.user.name || c.user.fullName || "Faculty Tutor"),
        createdBy: existingDoc?.createdBy || c.uid,
        updatedBy: c.uid,
        updatedAt: FieldValue.serverTimestamp(),
        ...(existingDoc ? {} : { createdAt: FieldValue.serverTimestamp() }),
        ...(status === "active" || status === "scheduled" ? { publishedAt: FieldValue.serverTimestamp() } : {}),
      };

      await targetRef.set(payload, { merge: true });

      // Index exam master permanently in academicReferenceIndex
      await upsertAcademicReferenceIndex(adminDb, {
        refNo: examReferenceNumber,
        normalizedRef: examNormalizedRef,
        recordType: "ASSESSMENT",
        sourceCollection: "jdiExams",
        sourceId: targetDocId,
        title,
        schoolId,
        schoolName: resolvedSchoolName,
        className: normalizedClassIds[0] || (audienceType === "school" ? "All Classes" : "Individual"),
        programName: String(body.programName || body.programTitle || subject || "General Programme"),
        examId: targetDocId,
        tutorId: String(existingDoc?.tutorId || existingDoc?.createdBy || c.uid),
        status: String(status || "ACTIVE").toUpperCase(),
        scoreSummary: `${maxScore} marks`,
        generatedAt: new Date().toISOString(),
        generatedBy: c.uid,
      }).catch(() => undefined);

      //Also mirror metadata safely to schoolExams for backward compatibility if schoolId is present
      if (schoolId) {
        const { passcodeHash: _ph, passcodeSalt: _ps, ...schoolMirror } = payload;
        await adminDb
          .collection("schoolExams")
          .doc(targetDocId)
          .set({ ...schoolMirror, id: targetDocId }, { merge: true })
          .catch(() => undefined);
      }

      // Automatically recalculate all existing student attempts whenever an exam is updated
      // (whether active, completed/inactive, scheduled, archived, or draft).
      let recalculatedAttemptsCount = 0;
      const existingAttemptsSnap = await adminDb
        .collection("jdiExamAttempts")
        .where("examId", "==", targetDocId)
        .get()
        .catch(() => null);
      if (existingAttemptsSnap && !existingAttemptsSnap.empty) {
        const previousDurationMinutes = Number(existingDoc?.durationMinutes || 0) || null;
        const pendingUpdates: Array<{ ref: any; data: Record<string, any> }> = [];
        for (const aDoc of existingAttemptsSnap.docs) {
          const aData = aDoc.data() || {};
          const recalc = recalculateAttemptForUpdatedExam(payload, aData, {
            previousDurationMinutes,
          });
          if (recalc.skipped || !recalc.changed) continue;
          if (recalc.isSubmitted) {
            recalculatedAttemptsCount += 1;
            pendingUpdates.push({
              ref: aDoc.ref,
              data: {
                score: recalc.score,
                maxScore: recalc.maxScore,
                percentage: recalc.percentage,
                ...(recalc.questionResults ? { questionResults: recalc.questionResults } : {}),
                ...(recalc.questionsSnapshot ? { questionsSnapshot: recalc.questionsSnapshot } : {}),
                regradedAt: FieldValue.serverTimestamp(),
                regradedBy: c.uid,
                updatedAt: FieldValue.serverTimestamp(),
              },
            });
          } else {
            pendingUpdates.push({
              ref: aDoc.ref,
              data: {
                maxScore: recalc.maxScore,
                ...(recalc.questionsSnapshot ? { questionsSnapshot: recalc.questionsSnapshot } : {}),
                ...(recalc.assessmentLayoutSnapshot
                  ? { assessmentLayoutSnapshot: recalc.assessmentLayoutSnapshot }
                  : {}),
                ...(recalc.deadlineAt !== undefined ? { deadlineAt: recalc.deadlineAt } : {}),
                ...(recalc.allocatedDurationMinutes !== undefined
                  ? { allocatedDurationMinutes: recalc.allocatedDurationMinutes }
                  : {}),
                ...(recalc.remainingSecondsAtPause !== undefined
                  ? { remainingSecondsAtPause: recalc.remainingSecondsAtPause }
                  : {}),
                updatedAt: FieldValue.serverTimestamp(),
              },
            });
          }
        }
        for (let i = 0; i < pendingUpdates.length; i += 400) {
          const batch = adminDb.batch();
          pendingUpdates.slice(i, i + 400).forEach(u => batch.update(u.ref, u.data));
          await batch.commit().catch(err => console.warn("Server attempt recalculation batch warning:", err));
        }
      }

      if (status === "scheduled" || status === "active") {
        await notifyStudentsOfPublishedExam(targetDocId, payload).catch(err =>
          console.warn("Student exam notification warning:", err)
        );
      }

      return json(existingDoc ? 200 : 201, {
        updated: Boolean(existingDoc),
        recalculatedAttemptsCount,
        exam: {
          id: targetDocId,
          title,
          subject,
          status,
          deliveryMode,
          externalUrl: deliveryMode === "EXTERNAL_LINK" ? externalUrl : "",
          schoolId,
          schoolName: resolvedSchoolName,
          classIds: normalizedClassIds,
          durationMinutes,
          questionCount: deliveryMode === "NATIVE" ? questionCount : 0,
          maxScore,
          ...(deliveryMode === "CODING_LAB" && validatedCodingLabGameConfig
            ? { engineVersion: "game-v2", codingLabGameConfig: validatedCodingLabGameConfig }
            : deliveryMode === "CODING_LAB" && validatedCodingLabConfig
            ? { engineVersion: "scratch-v1", codingLabConfig: validatedCodingLabConfig }
            : {}),
        },
        passcode,
      });
    }


    return json(404, { error: "Assessment endpoint not found." });
  } catch (error) {
    if (error instanceof Error && error.message === "AUTH") return json(401, { error: "Authentication required." });
    if (error instanceof Error && error.message === "PROFILE") return json(403, { error: "Portal profile not found." });
    if (error instanceof Error && error.message === "INACTIVE") return json(403, { error: "Your account is not active." });
    if (error instanceof Error && error.message === "INACTIVE_EXAM")
      return json(409, { error: "This assessment is no longer active." });
    if (error instanceof Error && error.message === "ATTEMPT_EXISTS")
      return json(409, { error: "An attempt for this assessment has already been submitted." });
    if (error instanceof Error && error.message === "ATTEMPT_LIMIT")
      return json(409, { error: "You have used all allowed attempts for this assessment." });
    console.error("JDI assessment handler failed", error);
    return json(200, { fallback: true, exams: [], error: "Server handler unavailable; using client resolver." });
  }
};
