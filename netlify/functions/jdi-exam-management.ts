import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  getDefaultAdminDb,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { enforceEntitlementOrLock } from "../../api/_lib/subscription-service";
import {
  normalizeReferenceCode,
  resolveAttemptReferenceNumber,
  upsertAcademicReferenceIndex,
} from "../../api/_lib/document-reference";

function getAllAdminDbs() {
  const defaultDb = getDefaultAdminDb();
  return defaultDb ? [defaultDb] : [adminDb];
}
import { createHash, randomBytes } from "node:crypto";
import {
  schoolSafeQuestion,
  schoolSafeQuestionResult,
  canAuthorOrMutateExam,
  canManageExamRecord,
  resolveExamDeletionMode,
  classesMatch,
  normalizeClassName,
  normalizeClassList,
  computeExamMaxScore,
  calculateScorePercentage,
  resolvePartnerSchoolName,
  resolveAttemptQuestions,
  normalizeQuestions,
  normalizeDeliveryMode,
  validateExternalExamUrl,
  isAttemptResultReleased,
  recalculateAttemptForUpdatedExam,
  resolveCanonicalExamStatus,
  isExamPastEffectiveDeadline,
  normalizeAssessmentLayout,
} from "../../api/_lib/jdi-assessment.js";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const norm = (v: unknown) => String(v || "").trim().toUpperCase();

const KNOWN_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

async function authUser(event: any) {
  applyRequestDatabaseHeader(event.headers as any);
  if (!hasAdminAuth() || !hasAdminDb()) throw new Error("UNCONFIGURED");
  const h = event.headers?.authorization || event.headers?.Authorization || "";
  if (!h.startsWith("Bearer ")) throw new Error("AUTH");
  const d = await adminAuth.verifyIdToken(h.slice(7));
  const emailLower = String(d.email || "").toLowerCase().trim();
  const hasAdminClaim = d.admin === true || d.isAdmin === true || d.super_admin === true;

  let userSnap: FirebaseFirestore.DocumentSnapshot | null = null;
  let dbLookupErrored = false;
  try {
    userSnap = await adminDb.collection("users").doc(d.uid).get();
  } catch (err) {
    console.warn("[jdi-exam-management] Primary users/{uid} lookup failed:", err);
    dbLookupErrored = true;
  }

  let u: Record<string, any> | null = userSnap?.exists ? userSnap.data() || {} : null;

  if (!u && !dbLookupErrored) {
    const [adminSnap, tutorSnap, staffSnap, schoolSnap] = await Promise.all([
      adminDb.collection("admins").doc(d.uid).get().catch(() => null),
      adminDb.collection("tutors").doc(d.uid).get().catch(() => null),
      adminDb.collection("staff").doc(d.uid).get().catch(() => null),
      adminDb.collection("schools").doc(d.uid).get().catch(() => null),
    ]);

    if (adminSnap?.exists) {
      u = { uid: d.uid, email: emailLower, role: "SUPER_ADMIN", status: "ACTIVE", ...(adminSnap.data() || {}) };
    } else if (tutorSnap?.exists) {
      u = { uid: d.uid, email: emailLower, role: "STAFF", status: "ACTIVE", ...(tutorSnap.data() || {}) };
    } else if (staffSnap?.exists) {
      u = { uid: d.uid, email: emailLower, role: "STAFF", status: "ACTIVE", ...(staffSnap.data() || {}) };
    } else if (schoolSnap?.exists) {
      u = { uid: d.uid, email: emailLower, role: "SCHOOL", schoolId: schoolSnap.id, status: "ACTIVE", ...(schoolSnap.data() || {}) };
    } else {
      const queries: Array<Promise<{ roleHint: string; snap: any }>> = [
        adminDb.collection("users").where("firebaseUid", "==", d.uid).limit(1).get().then(snap => ({ roleHint: "", snap })).catch(() => ({ roleHint: "", snap: null })),
        adminDb.collection("tutors").where("firebaseUid", "==", d.uid).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
        adminDb.collection("staff").where("firebaseUid", "==", d.uid).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
        adminDb.collection("schools").where("adminUid", "==", d.uid).limit(1).get().then(snap => ({ roleHint: "SCHOOL", snap })).catch(() => ({ roleHint: "SCHOOL", snap: null })),
      ];
      if (emailLower) {
        queries.push(
          adminDb.collection("users").where("email", "==", emailLower).limit(3).get().then(snap => ({ roleHint: "", snap })).catch(() => ({ roleHint: "", snap: null })),
          adminDb.collection("admins").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "SUPER_ADMIN", snap })).catch(() => ({ roleHint: "SUPER_ADMIN", snap: null })),
          adminDb.collection("tutors").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
          adminDb.collection("staff").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "STAFF", snap })).catch(() => ({ roleHint: "STAFF", snap: null })),
          adminDb.collection("schools").where("email", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "SCHOOL", snap })).catch(() => ({ roleHint: "SCHOOL", snap: null })),
          adminDb.collection("schools").where("contactEmail", "==", emailLower).limit(1).get().then(snap => ({ roleHint: "SCHOOL", snap })).catch(() => ({ roleHint: "SCHOOL", snap: null }))
        );
      }
      const results = await Promise.all(queries);
      for (const res of results) {
        const docSnap = res.snap?.docs?.[0];
        if (docSnap) {
          const data = docSnap.data() || {};
          u = {
            uid: d.uid,
            email: emailLower,
            ...(res.roleHint ? { role: res.roleHint } : {}),
            ...(res.roleHint === "SCHOOL" ? { schoolId: docSnap.id } : {}),
            status: "ACTIVE",
            ...data,
          };
          break;
        }
      }
    }
  }

  if (!u) {
    if (KNOWN_ADMIN_EMAILS.has(emailLower) || hasAdminClaim) {
      u = { uid: d.uid, email: emailLower, role: "SUPER_ADMIN", status: "ACTIVE" };
    } else if (dbLookupErrored) {
      throw new Error("UNCONFIGURED");
    } else {
      throw new Error("PROFILE");
    }
  }

  if (["DISABLED", "SUSPENDED", "BANNED"].includes(norm(u.status || u.accountStatus))) {
    throw new Error("INACTIVE");
  }
  const resolvedRole =
    KNOWN_ADMIN_EMAILS.has(emailLower) || hasAdminClaim
      ? "SUPER_ADMIN"
      : norm(u.role || (typeof d.role === "string" ? d.role : ""));
  return { uid: d.uid, email: String(emailLower || u.email || "").toLowerCase(), role: resolvedRole, user: u };
}

const admins = [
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
const tutors = ["TUTOR", "STAFF", "INSTRUCTOR", "TEACHER", "FACULTY"];
const schoolRoles = ["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN", "PARTNER_SCHOOL", "INSTITUTION"];

const statusTransitions: Record<string, string[]> = {
  draft: ["draft", "scheduled", "active", "archived"],
  scheduled: ["draft", "scheduled", "active", "completed", "closed", "archived"],
  active: ["scheduled", "active", "completed", "closed", "archived"],
  completed: ["scheduled", "active", "completed", "closed", "archived"],
  closed: ["scheduled", "active", "completed", "closed", "archived"],
  archived: ["draft", "scheduled", "archived"],
};

async function resolveCallerSchoolAliases(c: any): Promise<{ primaryId: string; name: string; aliases: string[] }> {
  const aliases = new Set<string>();
  let primaryId = String(c.user?.schoolId || c.user?.school_id || c.user?.schoolDocId || "").trim();
  let schoolName = resolvePartnerSchoolName(c.user?.schoolName);

  if (primaryId) aliases.add(primaryId);

  const ownSchool = await adminDb.collection("schools").doc(c.uid).get().catch(() => null);
  if (ownSchool?.exists) {
    if (!primaryId) primaryId = ownSchool.id;
    aliases.add(ownSchool.id);
    const sd = ownSchool.data() || {};
    schoolName = resolvePartnerSchoolName(sd.name, sd.schoolName, schoolName);
    if (sd.schoolId) aliases.add(String(sd.schoolId).trim());
    if (sd.schoolCode) aliases.add(String(sd.schoolCode).trim());
  }

  for (const candidateId of Array.from(aliases)) {
    const snap = await adminDb.collection("schools").doc(candidateId).get().catch(() => null);
    if (snap?.exists) {
      primaryId = snap.id;
      aliases.add(snap.id);
      const sd = snap.data() || {};
      schoolName = resolvePartnerSchoolName(sd.name, sd.schoolName, schoolName);
      if (sd.schoolId) aliases.add(String(sd.schoolId).trim());
      if (sd.schoolCode) aliases.add(String(sd.schoolCode).trim());
    }
  }

  if (c.email || c.uid) {
    const queries = [
      c.email ? adminDb.collection("schools").where("email", "==", c.email).limit(3).get() : Promise.resolve({ docs: [] as any[] }),
      c.email ? adminDb.collection("schools").where("contactEmail", "==", c.email).limit(3).get() : Promise.resolve({ docs: [] as any[] }),
      adminDb.collection("schools").where("adminUid", "==", c.uid).limit(3).get(),
      adminDb.collection("schools").where("firebaseUid", "==", c.uid).limit(3).get(),
    ];
    const snaps = await Promise.all(queries.map(q => q.catch(() => ({ docs: [] as any[] }))));
    for (const snap of snaps) {
      for (const doc of snap.docs) {
        if (!primaryId) primaryId = doc.id;
        aliases.add(doc.id);
        const sd = doc.data() || {};
        schoolName = resolvePartnerSchoolName(sd.name, sd.schoolName, schoolName);
        if (sd.schoolId) aliases.add(String(sd.schoolId).trim());
        if (sd.schoolCode) aliases.add(String(sd.schoolCode).trim());
      }
    }
  }

  return {
    primaryId: primaryId || c.uid,
    name: schoolName,
    aliases: Array.from(aliases).filter(Boolean),
  };
}

async function resolveTutorSchoolIds(c: any): Promise<string[]> {
  const ids = new Set<string>();
  const addCandidate = (val: any) => {
    if (!val) return;
    if (typeof val === "string" && val.trim()) ids.add(val.trim());
    else if (typeof val === "object") {
      const id = val.id || val.schoolId || val.code;
      if (id) ids.add(String(id).trim());
    }
  };
  addCandidate(c.user?.schoolId || c.user?.school_id);
  if (Array.isArray(c.user?.schoolIds)) c.user.schoolIds.forEach(addCandidate);
  if (Array.isArray(c.user?.assignedSchools)) c.user.assignedSchools.forEach(addCandidate);
  if (Array.isArray(c.user?.assignedSchoolIds)) c.user.assignedSchoolIds.forEach(addCandidate);

  for (const dbInst of getAllAdminDbs()) {
    try {
      const s = await dbInst.collection("staffSchoolAccess").doc(c.uid).get();
      if (s.exists) {
        const d = s.data() || {};
        addCandidate(d.schoolId);
        if (Array.isArray(d.schoolIds)) d.schoolIds.forEach(addCandidate);
        if (Array.isArray(d.assignedSchools)) d.assignedSchools.forEach(addCandidate);
      }
    } catch {
      // ignore
    }
    try {
      const schoolsSnap = await dbInst.collection("schools").limit(200).get();
      schoolsSnap.docs.forEach(doc => {
        const sd = doc.data() || {};
        const matchDirect =
          sd.tutorId === c.uid ||
          sd.assignedTutorId === c.uid ||
          sd.assignedStaffId === c.uid ||
          sd.staffId === c.uid;
        const matchesTutorEntry = (t: any) => {
          if (!t) return false;
          if (typeof t === "string") return t === c.uid;
          const entryIds = [t.tutorId, t.id, t.uid, t.staffId, t.userId]
            .map((x: any) => String(x || "").trim())
            .filter(Boolean);
          if (entryIds.length > 0) {
            return entryIds.includes(c.uid);
          }
          const entryEmail = String(t.tutorEmail || t.email || "").trim().toLowerCase();
          return Boolean(c.email && entryEmail && entryEmail === c.email);
        };
        const matchAssignedTutors =
          Array.isArray(sd.assignedTutors) && sd.assignedTutors.some(matchesTutorEntry);
        const matchAssignedStaff =
          Array.isArray(sd.assignedStaff) && sd.assignedStaff.some(matchesTutorEntry);
        const matchTutors = Array.isArray(sd.tutors) && sd.tutors.some(matchesTutorEntry);
        const matchPrograms =
          Array.isArray(sd.programs) &&
          sd.programs.some(
            (prog: any) =>
              (Array.isArray(prog?.assignedTutors) &&
                prog.assignedTutors.some(matchesTutorEntry)) ||
              (Array.isArray(prog?.tutors) && prog.tutors.some(matchesTutorEntry))
          );
        if (
          matchDirect ||
          matchAssignedTutors ||
          matchAssignedStaff ||
          matchTutors ||
          matchPrograms
        ) {
          ids.add(doc.id);
        }
      });
    } catch {
      // ignore
    }
  }
  return Array.from(ids).filter(Boolean);
}

async function canSchool(c: any, schoolId: string): Promise<boolean> {
  if (!schoolId) return false;
  if (admins.includes(c.role)) return true;
  if (schoolRoles.includes(c.role)) {
    const resolved = await resolveCallerSchoolAliases(c);
    return resolved.aliases.includes(schoolId) || resolved.primaryId === schoolId;
  }
  if (tutors.includes(c.role)) {
    const tutorSchools = await resolveTutorSchoolIds(c);
    return tutorSchools.includes(schoolId);
  }
  return false;
}

async function canManageExam(c: any, exam: any): Promise<boolean> {
  if (!canAuthorOrMutateExam(c.role)) return false;
  if (admins.includes(c.role)) return true;
  const tutorSchools = tutors.includes(c.role) ? await resolveTutorSchoolIds(c) : [];
  if (!canManageExamRecord(exam, c.uid, c.role, tutorSchools)) return false;
  const schoolId = String(exam.schoolId || "").trim();
  if (schoolId) return canSchool(c, schoolId);
  return true;
}

async function notify(uids: string[], payload: any, dedupeKey?: string) {
  const recipients = [...new Set(uids.map(uid => String(uid || "").trim()).filter(Boolean))];
  if (!recipients.length) return;
  if (dedupeKey) {
    for (let offset = 0; offset < recipients.length; offset += 50) {
      await Promise.all(
        recipients.slice(offset, offset + 50).map(async uid => {
          const id = createHash("sha256")
            .update(dedupeKey + ":" + uid)
            .digest("hex");
          const notificationRef = adminDb.collection("jdiNotifications").doc(id);
          await adminDb
            .runTransaction(async tx => {
              const existing = await tx.get(notificationRef);
              if (existing.exists) return;
              tx.create(notificationRef, {
                ...payload,
                recipientUid: uid,
                isRead: false,
                createdAt: FieldValue.serverTimestamp(),
              });
            })
            .catch(() => undefined);
        })
      );
    }
    return;
  }
  for (let offset = 0; offset < recipients.length; offset += 400) {
    const batch = adminDb.batch();
    for (const uid of recipients.slice(offset, offset + 400)) {
      const ref = adminDb.collection("jdiNotifications").doc();
      batch.set(ref, {
        ...payload,
        recipientUid: uid,
        isRead: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

async function collectEligibleExamRecipients(exam: any): Promise<string[]> {
  const recipients = new Set<string>();
  if (exam.audienceType === "individual") {
    if (Array.isArray(exam.studentUids)) exam.studentUids.forEach((u: any) => recipients.add(String(u || "")));
    if (Array.isArray(exam.studentIds)) exam.studentIds.forEach((s: any) => recipients.add(String(s || "")));
  } else {
    const schoolId = String(exam.schoolId || "").trim();
    const targetClasses = normalizeClassList(
      Array.isArray(exam.classIds) && exam.classIds.length
        ? exam.classIds
        : exam.targetClass
          ? [exam.targetClass]
          : []
    );
    if (schoolId) {
      for (const coll of ["individualStudents", "students"]) {
        const snap = await adminDb
          .collection(coll)
          .where("schoolId", "==", schoolId)
          .limit(500)
          .get()
          .catch(() => ({ docs: [] as any[] }));
        snap.docs.forEach(d => {
          const data = d.data() || {};
          const rawClass = data.class || data.className || data.grade || data.classLevel || data.classId || "";
          if (classesMatch(rawClass, targetClasses, { allowEmptyTarget: true })) {
            const uid = String(data.firebaseUid || data.userId || data.uid || d.id).trim();
            if (uid) recipients.add(uid);
            recipients.add(d.id);
          }
        });
      }
      const schoolUsers = await adminDb
        .collection("users")
        .where("schoolId", "==", schoolId)
        .limit(50)
        .get()
        .catch(() => null);
      schoolUsers?.docs.forEach(d => {
        const role = String(d.data().role || "").toUpperCase();
        if (schoolRoles.includes(role)) recipients.add(d.id);
      });
    }
  }
  if (exam.createdBy) recipients.add(String(exam.createdBy));
  return Array.from(recipients).filter(Boolean);
}

export const handler: Handler = async event => {
  try {
    const c = await authUser(event);
    if (schoolRoles.includes(c.role)) {
      const lockCheck: Record<string, any> = await enforceEntitlementOrLock(event);
      if (!lockCheck.ok) return lockCheck.response;
    }
    const method = event.httpMethod || "GET";
    const body = event.body ? JSON.parse(event.body || "{}") : {};
    const action = String(body.action || "");

    if (method === "GET") {
      const examId = String(event.queryStringParameters?.examId || "").trim();
      const requestedSchoolId = String(event.queryStringParameters?.schoolId || "").trim();

      let targetSchoolIds: string[] = [];
      const examDocMap = new Map<string, any>();

      const allDbs = getAllAdminDbs();
      const addExamDoc = (d: any) => {
        if (!d?.exists) return;
        const prev = examDocMap.get(d.id);
        if (!prev) {
          examDocMap.set(d.id, d);
          return;
        }
        const prevQuestions = Array.isArray(prev.data()?.questions) ? prev.data().questions.length : 0;
        const nextQuestions = Array.isArray(d.data()?.questions) ? d.data().questions.length : 0;
        if (nextQuestions >= prevQuestions) examDocMap.set(d.id, d);
      };

      if (schoolRoles.includes(c.role)) {
        const resolvedSchool = await resolveCallerSchoolAliases(c);
        if (requestedSchoolId && !resolvedSchool.aliases.includes(requestedSchoolId)) {
          return json(403, { error: "Not authorised for this school." });
        }
        targetSchoolIds = resolvedSchool.aliases.length ? resolvedSchool.aliases : [resolvedSchool.primaryId];
        for (const dbInst of allDbs) {
          for (const sid of targetSchoolIds.slice(0, 10)) {
            const [jdiSnap, schSnap] = await Promise.all([
              dbInst.collection("jdiExams").where("schoolId", "==", sid).limit(150).get().catch(() => ({ docs: [] as any[] })),
              dbInst.collection("schoolExams").where("schoolId", "==", sid).limit(150).get().catch(() => ({ docs: [] as any[] })),
            ]);
            schSnap.docs.forEach(addExamDoc);
            jdiSnap.docs.forEach(addExamDoc);
          }
        }
      } else if (admins.includes(c.role)) {
        if (requestedSchoolId) {
          targetSchoolIds = [requestedSchoolId];
          for (const dbInst of allDbs) {
            const [jdiSnap, schSnap] = await Promise.all([
              dbInst.collection("jdiExams").where("schoolId", "==", requestedSchoolId).limit(200).get().catch(() => ({ docs: [] as any[] })),
              dbInst.collection("schoolExams").where("schoolId", "==", requestedSchoolId).limit(200).get().catch(() => ({ docs: [] as any[] })),
            ]);
            schSnap.docs.forEach(addExamDoc);
            jdiSnap.docs.forEach(addExamDoc);
          }
        } else {
          for (const dbInst of allDbs) {
            const [jdiSnap, schSnap] = await Promise.all([
              dbInst.collection("jdiExams").limit(250).get().catch(() => ({ docs: [] as any[] })),
              dbInst.collection("schoolExams").limit(250).get().catch(() => ({ docs: [] as any[] })),
            ]);
            schSnap.docs.forEach(addExamDoc);
            jdiSnap.docs.forEach(addExamDoc);
          }
        }
      } else if (tutors.includes(c.role)) {
        const tutorSchools = await resolveTutorSchoolIds(c);
        if (requestedSchoolId) {
          if (!tutorSchools.includes(requestedSchoolId)) {
            return json(403, { error: "Not authorised for this school." });
          }
          targetSchoolIds = [requestedSchoolId];
        } else {
          targetSchoolIds = tutorSchools;
        }
        for (const dbInst of allDbs) {
          for (const sid of targetSchoolIds.slice(0, 10)) {
            const [jdiSnap, schSnap] = await Promise.all([
              dbInst.collection("jdiExams").where("schoolId", "==", sid).limit(150).get().catch(() => ({ docs: [] as any[] })),
              dbInst.collection("schoolExams").where("schoolId", "==", sid).limit(150).get().catch(() => ({ docs: [] as any[] })),
            ]);
            schSnap.docs.forEach(addExamDoc);
            jdiSnap.docs.forEach(addExamDoc);
          }
          const [ownCreated, ownTutor, ownSchCreated, ownSchTutor] = await Promise.all([
            dbInst.collection("jdiExams").where("createdBy", "==", c.uid).limit(150).get().catch(() => ({ docs: [] as any[] })),
            dbInst.collection("jdiExams").where("tutorId", "==", c.uid).limit(150).get().catch(() => ({ docs: [] as any[] })),
            dbInst.collection("schoolExams").where("createdBy", "==", c.uid).limit(150).get().catch(() => ({ docs: [] as any[] })),
            dbInst.collection("schoolExams").where("tutorId", "==", c.uid).limit(150).get().catch(() => ({ docs: [] as any[] })),
          ]);
          for (const snap of [ownSchCreated, ownSchTutor, ownCreated, ownTutor]) {
            snap.docs.forEach((d: any) => {
              const ed = d.data() || {};
              const dSchoolId = String(ed.schoolId || "").trim();
              if (requestedSchoolId && dSchoolId !== requestedSchoolId) return;
              // Never return a partner-school exam for a school outside the tutor's assigned targetSchoolIds
              if (
                dSchoolId &&
                dSchoolId.toLowerCase() !== "private" &&
                String(ed.recipientMode || "").toUpperCase() !== "PRIVATE_LEARNERS" &&
                !targetSchoolIds.includes(dSchoolId)
              ) {
                return;
              }
              addExamDoc(d);
            });
          }
        }
      } else {
        return json(403, { error: "Not authorised to view examination history." });
      }

      let examDocs = Array.from(examDocMap.values());
      if (examId) examDocs = examDocs.filter(d => d.id === examId);

      // Resolve authoritative school names from schools/{schoolId}
      const schoolIdsToResolve = new Set<string>(targetSchoolIds);
      const examMap: Record<string, any> = {};
      for (const d of examDocs) {
        const ed = d.data() || {};
        examMap[d.id] = ed;
        if (ed.schoolId) schoolIdsToResolve.add(String(ed.schoolId).trim());
      }

      const schoolNameMap = new Map<string, string>();
      await Promise.all(
        Array.from(schoolIdsToResolve)
          .filter(Boolean)
          .map(async sid => {
            const snap = await adminDb.collection("schools").doc(sid).get().catch(() => null);
            if (snap?.exists) {
              const sd = snap.data() || {};
              const resolved = resolvePartnerSchoolName(sd.name, sd.schoolName, sd.institutionName);
              if (resolved) schoolNameMap.set(sid, resolved);
            }
          })
      );

      const attemptMap = new Map<string, any>();
      const rankStatus = (st?: string) => {
        if (st === "graded" || st === "released") return 4;
        if (st === "submitted" || st === "completed" || st === "expired") return 3;
        if (st === "in_progress") return 2;
        return 1;
      };
      const addAttemptDoc = (d: any) => {
        if (!d?.exists) return;
        const prev = attemptMap.get(d.id);
        if (!prev) {
          attemptMap.set(d.id, d);
          return;
        }
        const prevData = prev.data() || {};
        const nextData = d.data() || {};
        const prevRel = isAttemptResultReleased(prevData);
        const nextRel = isAttemptResultReleased(nextData);
        if ((nextRel && !prevRel) || (nextRel === prevRel && rankStatus(nextData.status) >= rankStatus(prevData.status))) {
          attemptMap.set(d.id, d);
        }
      };

      for (const dbInst of allDbs) {
        if (admins.includes(c.role) && !requestedSchoolId) {
          const allAttempts = await dbInst.collection("jdiExamAttempts").limit(500).get().catch(() => ({ docs: [] as any[] }));
          allAttempts.docs.forEach(addAttemptDoc);
        } else {
          for (const sid of targetSchoolIds.slice(0, 10)) {
            const attempts = await dbInst.collection("jdiExamAttempts").where("schoolId", "==", sid).limit(500).get().catch(() => ({ docs: [] as any[] }));
            attempts.docs.forEach(addAttemptDoc);
          }
        }
        if (examDocs.length > 0 && examDocs.length <= 40) {
          const examAttempts = await Promise.all(
            examDocs.map((d: any) =>
              dbInst.collection("jdiExamAttempts").where("examId", "==", d.id).limit(300).get().catch(() => ({ docs: [] as any[] }))
            )
          );
          examAttempts.forEach(s =>
            s.docs.forEach((attDoc: any) => {
              if (!admins.includes(c.role)) {
                const attData = attDoc.data() || {};
                const attSchoolId = String(attData.schoolId || "").trim();
                if (
                  attSchoolId &&
                  attSchoolId.toLowerCase() !== "private" &&
                  !targetSchoolIds.includes(attSchoolId)
                ) {
                  return;
                }
              }
              addAttemptDoc(attDoc);
            })
          );
        }
      }
      const attemptDocs = Array.from(attemptMap.values());
      for (const ad of attemptDocs) {
        const aData = ad.data() || {};
        if (aData.schoolId) schoolIdsToResolve.add(String(aData.schoolId).trim());
      }

      // Resolve student names & canonical classes from both individualStudents and students
      const studentMap: Record<string, { name: string; className: string; schoolId: string; schoolName: string }> = {};
      for (const sid of targetSchoolIds.slice(0, 10)) {
        for (const coll of ["individualStudents", "students"]) {
          const students = await adminDb
            .collection(coll)
            .where("schoolId", "==", sid)
            .limit(500)
            .get()
            .catch(() => ({ docs: [] as any[] }));
          for (const d of students.docs) {
            const s = d.data() || {};
            const rawClass = String(s.class || s.className || s.grade || s.classLevel || s.classId || "").trim();
            studentMap[d.id] = {
              name: String(
                s.fullName || s.studentName || s.name || [s.firstName, s.lastName].filter(Boolean).join(" ") || "Student"
              ),
              className: normalizeClassName(rawClass) || rawClass,
              schoolId: String(s.schoolId || sid),
              schoolName: resolvePartnerSchoolName(schoolNameMap.get(String(s.schoolId || sid)), s.schoolName),
            };
          }
        }
      }

      const missingStudentIds = new Set<string>();
      for (const e of Object.values(examMap) as any[]) {
        for (const id of Array.isArray(e.studentIds) ? e.studentIds : []) {
          if (!studentMap[String(id)]) missingStudentIds.add(String(id));
        }
      }
      for (const aDoc of attemptDocs) {
        const sid = String(aDoc.data()?.studentId || "").trim();
        if (sid && !studentMap[sid]) missingStudentIds.add(sid);
      }

      const missingList = Array.from(missingStudentIds).slice(0, 200).filter(id => !studentMap[id]);
      if (missingList.length > 0) {
        const chunkedGetAll = async (collName: string, ids: string[]) => {
          const out = new Map<string, any>();
          for (let i = 0; i < ids.length; i += 100) {
            const slice = ids.slice(i, i + 100);
            const refs = slice.map(id => adminDb.collection(collName).doc(id));
            const snaps = await adminDb.getAll(...refs).catch(() => []);
            for (const snap of snaps) {
              if (snap?.exists) out.set(snap.id, snap.data() || {});
            }
          }
          return out;
        };

        const indFound = await chunkedGetAll("individualStudents", missingList);
        const stillMissing1 = missingList.filter(id => !indFound.has(id));
        const stuFound = stillMissing1.length > 0 ? await chunkedGetAll("students", stillMissing1) : new Map();
        const stillMissing2 = stillMissing1.filter(id => !stuFound.has(id));
        const usrFound = stillMissing2.length > 0 ? await chunkedGetAll("users", stillMissing2) : new Map();

        const extraSchoolIds = new Set<string>();
        for (const studentId of missingList) {
          const s = indFound.get(studentId) || stuFound.get(studentId) || usrFound.get(studentId);
          if (!s) continue;
          const stuSchoolId = String(s.schoolId || s.school_id || "").trim();
          if (stuSchoolId && !schoolNameMap.has(stuSchoolId)) extraSchoolIds.add(stuSchoolId);
        }

        if (extraSchoolIds.size > 0) {
          const schFound = await chunkedGetAll("schools", Array.from(extraSchoolIds));
          for (const [sid, sd] of schFound.entries()) {
            const resolved = resolvePartnerSchoolName(sd.name, sd.schoolName);
            if (resolved) schoolNameMap.set(sid, resolved);
          }
        }

        for (const studentId of missingList) {
          const s = indFound.get(studentId) || stuFound.get(studentId) || usrFound.get(studentId);
          if (!s) continue;
          const rawClass = String(s.class || s.className || s.grade || s.classLevel || s.classId || "").trim();
          const stuSchoolId = String(s.schoolId || s.school_id || "").trim();
          studentMap[studentId] = {
            name: String(
              s.fullName || s.studentName || s.name || [s.firstName, s.lastName].filter(Boolean).join(" ") || "Student"
            ),
            className: normalizeClassName(rawClass) || rawClass,
            schoolId: stuSchoolId,
            schoolName: resolvePartnerSchoolName(schoolNameMap.get(stuSchoolId), s.schoolName),
          };
        }
      }

      const allowedExamIdSet = new Set(examDocs.map(d => d.id));
      const rows = attemptDocs
        .filter(d => {
          const a = d.data() || {};
          if (examId && a.examId !== examId) return false;
          return allowedExamIdSet.has(String(a.examId));
        })
        .map(d => {
          const a = d.data() || {};
          const student = studentMap[String(a.studentId)] || { name: "", className: "", schoolId: "", schoolName: "" };
          const e = examMap[String(a.examId)] || {};
          const effectiveQuestions = resolveAttemptQuestions(e, a);
          const maxScore = computeExamMaxScore(e, a);
          const resolvedSchoolId = String(a.schoolId || e.schoolId || student.schoolId || "");
          const resolvedSchoolName = resolvePartnerSchoolName(
            schoolNameMap.get(resolvedSchoolId),
            a.schoolName,
            e.schoolName,
            student.schoolName
          );
          const resolvedClassName =
            normalizeClassName(a.className || student.className || (Array.isArray(e.classIds) ? e.classIds[0] : "")) ||
            a.className ||
            student.className ||
            "";

          const released = isAttemptResultReleased(a);
          const canSeeScore = Boolean(
            released || tutors.includes(c.role) || admins.includes(c.role)
          );
          const numericScore = canSeeScore && typeof a.score === "number" ? Number(a.score) : undefined;
          const percentage =
            numericScore !== undefined && maxScore > 0 ? calculateScorePercentage(numericScore, maxScore) : undefined;
          const resolvedReleasedAt = a.releasedAt?.toDate
            ? a.releasedAt.toDate().toISOString()
            : a.releasedAt || (a.resultReleased === true ? (a.updatedAt?.toDate ? a.updatedAt.toDate().toISOString() : a.updatedAt || a.submittedAt || new Date().toISOString()) : null);

          const row: any = {
            id: d.id,
            referenceNumber: resolveAttemptReferenceNumber(d.id, a),
            examId: a.examId,
            examTitle: e.title || a.examTitle || "Assessment",
            subject: e.subject || a.subject || "General",
            schoolId: resolvedSchoolId,
            schoolName: resolvedSchoolName,
            studentId: a.studentId,
            studentName: a.studentName || student.name || "Student",
            className: resolvedClassName,
            status: a.status,
            score: numericScore,
            maxScore,
            percentage,
            submittedAt: a.submittedAt?.toDate ? a.submittedAt.toDate().toISOString() : a.submittedAt || null,
            deadlineAt: a.deadlineAt || null,
            releasedAt: resolvedReleasedAt,
            resultReleased: released,
            autoGraded: a.autoGraded,
          };

          if (tutors.includes(c.role) || admins.includes(c.role)) {
            row.feedback = String(a.feedback || "");
            row.answers = a.answers || {};
            row.questionResults = Array.isArray(a.questionResults) ? a.questionResults : [];
            row.manualMarks = Array.isArray(a.manualMarks) ? a.manualMarks : [];
            row.questions = effectiveQuestions.map((q: any) => ({
              id: q.id,
              prompt: q.prompt,
              points: Number(q.points ?? 1),
              type: q.type,
              options: Array.isArray(q.options) ? q.options : [],
              correctOptionIds: Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [],
              acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [],
              explanation: q.explanation || "",
            }));
          } else if (released) {
            row.feedback = String(a.feedback || "");
            row.questionResults = Array.isArray(a.questionResults)
              ? a.questionResults.map(schoolSafeQuestionResult)
              : [];
            row.questions = effectiveQuestions.map(schoolSafeQuestion);
          }
          return row;
        });

      let auditEvents: any[] = [];
      if (examId && allowedExamIdSet.has(examId)) {
        const events = await adminDb
          .collection("jdiExams")
          .doc(examId)
          .collection("events")
          .orderBy("createdAt", "desc")
          .limit(100)
          .get()
          .catch(() => null);
        auditEvents = (events?.docs || [])
          .map(d => {
            const e = d.data();
            const base: any = {
              id: d.id,
              type: e.type,
              createdAt: e.createdAt?.toDate ? e.createdAt.toDate().toISOString() : String(e.createdAt || ""),
              actorUid: e.actorUid || "",
            };
            if (tutors.includes(c.role) || admins.includes(c.role)) return { ...e, ...base };
            return {
              ...base,
              ...(e.reason ? { reason: e.reason } : {}),
              ...(e.regradedAttemptCount !== undefined ? { regradedAttemptCount: e.regradedAttemptCount } : {}),
            };
          })
          .filter(
            e =>
              tutors.includes(c.role) ||
              admins.includes(c.role) ||
              e.type === "result_released" ||
              e.type === "answer_key_corrected"
          );
      }

      return json(200, {
        exams: examDocs.map(d => {
          const e = d.data() || {};
          const sid = String(e.schoolId || "");
          const resolvedSchoolName = resolvePartnerSchoolName(schoolNameMap.get(sid), e.schoolName);
          const normalizedClassIds = normalizeClassList(
            Array.isArray(e.classIds) && e.classIds.length ? e.classIds : e.targetClass ? [e.targetClass] : []
          );
          const maxScore = computeExamMaxScore(e);
          const item: any = {
            id: d.id,
            title: e.title,
            subject: e.subject,
            status: e.status,
            schoolId: sid,
            schoolName: resolvedSchoolName,
            durationMinutes: e.durationMinutes,
            classIds: normalizedClassIds,
            targetClass: normalizedClassIds[0] || normalizeClassName(e.targetClass || "") || "",
            audienceType: e.audienceType || "school",
            studentIds: e.studentIds || [],
            maxScore,
            deliveryMode: e.deliveryMode || "NATIVE",
            ...(e.codingLabConfig ? { codingLabConfig: e.codingLabConfig } : {}),
            ...(e.assessmentLayout ? { assessmentLayout: e.assessmentLayout } : {}),
            questionCount: Array.isArray(e.questions) ? e.questions.length : Number(e.questionCount || 0),
            passcode: e.passcode || undefined, // Authorised school admin, owning tutor, and admin can see passcode to distribute to students
            createdBy: e.createdBy || e.tutorId || "",
            tutorId: e.tutorId || e.createdBy || "",
            tutorName: e.tutorName || "",
            createdAt: e.createdAt,
            availableFrom: e.availableFrom,
            availableUntil: e.availableUntil,
            dueDate: e.dueDate || undefined,
            allowInProgressFinish: e.allowInProgressFinish === true,
            manuallyOpenedAt: e.manuallyOpenedAt || null,
            manuallyOpenedBy: e.manuallyOpenedBy || null,
            manuallyClosedAt: e.manuallyClosedAt || null,
            manuallyClosedBy: e.manuallyClosedBy || null,
            manuallyReopenedAt: e.manuallyReopenedAt || null,
            manuallyReopenedBy: e.manuallyReopenedBy || null,
            autoClosedAt: e.autoClosedAt?.toDate ? e.autoClosedAt.toDate().toISOString() : e.autoClosedAt || null,
            closureReason: e.closureReason || null,
            statusHistory: Array.isArray(e.statusHistory) ? e.statusHistory : [],
          };
          if (tutors.includes(c.role) || admins.includes(c.role)) {
            item.questions = Array.isArray(e.questions)
              ? e.questions.map((q: any) => ({
                  id: q.id,
                  prompt: q.prompt,
                  points: Number(q.points ?? 1),
                  type: q.type,
                  options: Array.isArray(q.options) ? q.options : [],
                  correctOptionIds: Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [],
                  acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [],
                }))
              : [];
          } else {
            item.questions = Array.isArray(e.questions) ? e.questions.map(schoolSafeQuestion) : [];
          }
          return item;
        }),
        attempts: rows,
        auditEvents,
      });
    }

    if (method === "POST") {
      if (!canAuthorOrMutateExam(c.role)) {
        return json(403, { error: "School accounts have read-only access to assessments and reports." });
      }
      const examId = String(body.examId || "").trim();
      if (!examId) return json(400, { error: "Assessment ID is required." });
      const ref = adminDb.collection("jdiExams").doc(examId);
      let snap = await ref.get();
      if (!snap.exists) {
        for (const dbInst of getAllAdminDbs()) {
          const candidateJdi = await dbInst.collection("jdiExams").doc(examId).get().catch(() => null);
          if (candidateJdi?.exists) {
            snap = candidateJdi;
            break;
          }
          const candidateSch = await dbInst.collection("schoolExams").doc(examId).get().catch(() => null);
          if (candidateSch?.exists) {
            snap = candidateSch;
            break;
          }
        }
      }
      if (!snap.exists) return json(404, { error: "Assessment not found." });
      const exam = snap.data() || {};
      if (!(await canManageExam(c, exam))) {
        return json(403, { error: "Not authorised to manage this assessment." });
      }

      if (action === "delete") {
        const forceDelete = body.forceDelete === true;
        const attemptsSnap = await adminDb
          .collection("jdiExamAttempts")
          .where("examId", "==", examId)
          .limit(5)
          .get();
        const mode = forceDelete ? "delete" : resolveExamDeletionMode(attemptsSnap.size);
        if (mode === "delete") {
          await ref.delete();
          await adminDb.collection("schoolExams").doc(examId).delete().catch(() => undefined);
          return json(200, { ok: true, examId, mode: "deleted", deleted: true, attemptCount: attemptsSnap.size });
        } else {
          await ref.update({
            status: "archived",
            archivedAt: FieldValue.serverTimestamp(),
            archivedBy: c.uid,
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: c.uid,
          });
          await adminDb
            .collection("schoolExams")
            .doc(examId)
            .update({ status: "archived", updatedAt: FieldValue.serverTimestamp() })
            .catch(() => undefined);
          return json(200, {
            ok: true,
            examId,
            mode: "archived",
            archived: true,
            attemptCount: attemptsSnap.size,
            message: "Assessment has student attempts and was archived to preserve historical records.",
          });
        }
      }

      if (action === "update" || action === "republish") {
        const updates = body.updates || body;
        if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
          return json(400, { error: "Provide valid assessment settings." });
        }

        const attemptsSnap = await adminDb
          .collection("jdiExamAttempts")
          .where("examId", "==", examId)
          .get();

        const patch: any = { updatedAt: FieldValue.serverTimestamp(), updatedBy: c.uid };
        if (updates.title !== undefined) {
          const value = String(updates.title).trim();
          if (!value || value.length > 200) return json(400, { error: "Title must be 1–200 characters." });
          patch.title = value;
        }
        if (updates.subject !== undefined) {
          const value = String(updates.subject).trim();
          if (!value || value.length > 120) return json(400, { error: "Subject must be 1–120 characters." });
          patch.subject = value;
        }
        if (updates.instructions !== undefined) patch.instructions = String(updates.instructions).slice(0, 5000);
        if (updates.seriesName !== undefined) patch.seriesName = String(updates.seriesName).trim().slice(0, 160);
        if (updates.courseName !== undefined) patch.courseName = String(updates.courseName).trim().slice(0, 160);
        if (updates.learningVideoUrl !== undefined) {
          const value = String(updates.learningVideoUrl || "").trim();
          if (value) {
            try {
              const url = new URL(value);
              if (!["http:", "https:"].includes(url.protocol)) throw new Error("URL");
            } catch {
              return json(400, { error: "Learning video URL must be a valid http or https link." });
            }
          }
          patch.learningVideoUrl = value || null;
        }
        if (updates.durationMinutes !== undefined) {
          const value = Number(updates.durationMinutes);
          if (!Number.isInteger(value) || value < 1 || value > 525600) {
            return json(400, { error: "Duration must be a whole number of at least 1 minute." });
          }
          patch.durationMinutes = value;
        }
        if (updates.maxAttempts !== undefined) {
          const value = Number(updates.maxAttempts);
          if (!Number.isInteger(value) || value < 1 || value > 10) {
            return json(400, { error: "Maximum attempts must be an integer from 1 to 10." });
          }
          patch.maxAttempts = value;
        }
        if (updates.shuffleQuestions !== undefined) {
          patch.shuffleQuestions = Boolean(updates.shuffleQuestions);
        }
        if (updates.shuffleOptions !== undefined) {
          patch.shuffleOptions = Boolean(updates.shuffleOptions);
        }
        if (updates.gradingMode !== undefined) {
          if (!["automatic", "manual"].includes(String(updates.gradingMode))) {
            return json(400, { error: "Invalid grading mode." });
          }
          patch.gradingMode = String(updates.gradingMode);
        }
        if (updates.status !== undefined) {
          const nextStatus = String(updates.status);
          if (!["draft", "scheduled", "active", "completed", "archived"].includes(nextStatus)) {
            return json(400, { error: "Invalid assessment status." });
          }
          patch.status = nextStatus;
        }
        if (updates.classIds !== undefined) {
          if (!Array.isArray(updates.classIds) || updates.classIds.length > 100) {
            return json(400, { error: "Invalid class assignment." });
          }
          const normClasses = normalizeClassList(updates.classIds);
          patch.classIds = normClasses;
          patch.targetClass = normClasses[0] || "";
        }

        const nextAvailableFrom =
          updates.availableFrom !== undefined ? (updates.availableFrom ? String(updates.availableFrom) : null) : exam.availableFrom || null;
        const nextAvailableUntil =
          updates.availableUntil !== undefined ? (updates.availableUntil ? String(updates.availableUntil) : null) : exam.availableUntil || null;
        const fromTime = nextAvailableFrom ? Date.parse(nextAvailableFrom) : null;
        const untilTime = nextAvailableUntil ? Date.parse(nextAvailableUntil) : null;
        if (
          (fromTime !== null && !Number.isFinite(fromTime)) ||
          (untilTime !== null && !Number.isFinite(untilTime)) ||
          (fromTime !== null && untilTime !== null && untilTime <= fromTime)
        ) {
          return json(400, {
            error: "The assessment closing time must be after its opening time, and both dates must be valid.",
          });
        }
        if (String(patch.status ?? exam.status ?? "draft") === "scheduled" && !nextAvailableFrom) {
          return json(400, { error: "Scheduled assessments need an opening date and time." });
        }
        if (updates.availableFrom !== undefined) patch.availableFrom = nextAvailableFrom;
        if (updates.availableUntil !== undefined) patch.availableUntil = nextAvailableUntil;

        if (updates.passcode !== undefined) {
          const code = String(updates.passcode).trim().toUpperCase();
          if (code.length < 6 || code.length > 128) {
            return json(400, { error: "Passcode must be 6–128 characters." });
          }
          const salt = randomBytes(16).toString("hex");
          patch.passcode = code;
          patch.passcodeSalt = salt;
          patch.passcodeHash = createHash("sha256")
            .update(salt + ":" + code)
            .digest("hex");
        }

        if (updates.codingLabConfig !== undefined && updates.codingLabConfig && typeof updates.codingLabConfig === "object") {
          patch.codingLabConfig = updates.codingLabConfig;
        }
        if (updates.questions !== undefined && String(exam.deliveryMode || "NATIVE") !== "CODING_LAB") {
          const mode = String(updates.gradingMode || exam.gradingMode || "automatic");
          const normalized = normalizeQuestions(updates.questions, mode);
          if (normalized.error) return json(400, { error: normalized.error });
          const normalizedQuestions = normalized.questions || [];
          patch.questions = normalizedQuestions;
          patch.questionCount = normalizedQuestions.length;
          patch.maxScore = normalized.maxScore;
        }
        if (String(exam.deliveryMode || "NATIVE") !== "CODING_LAB") {
          const effectiveQuestions = Array.isArray(patch.questions)
            ? patch.questions
            : Array.isArray(exam.questions)
            ? exam.questions
            : [];
          if (updates.assessmentLayout !== undefined) {
            const layoutResult = normalizeAssessmentLayout(
              updates.assessmentLayout,
              effectiveQuestions
            );
            if (layoutResult.error) return json(400, { error: layoutResult.error });
            patch.assessmentLayout = layoutResult.layout;
          } else if (updates.questions !== undefined && exam.assessmentLayout) {
            const layoutResult = normalizeAssessmentLayout(
              exam.assessmentLayout,
              effectiveQuestions
            );
            if (!layoutResult.error && layoutResult.layout) {
              patch.assessmentLayout = layoutResult.layout;
            }
          }
        }

        await ref.update(patch);

        const mergedExam = { ...exam, ...patch };
        await adminDb
          .collection("schoolExams")
          .doc(examId)
          .set(
            {
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
              ...(patch.status !== undefined ? { status: patch.status } : {}),
              ...(patch.questions !== undefined ? { questions: patch.questions, questionCount: patch.questionCount } : {}),
              ...(patch.assessmentLayout !== undefined ? { assessmentLayout: patch.assessmentLayout } : {}),
              ...(patch.maxScore !== undefined ? { maxScore: patch.maxScore } : {}),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          )
          .catch(() => undefined);

        let recalculatedAttemptsCount = 0;
        const previousDurationMinutes = Number(exam.durationMinutes || 0) || null;
        if (
          !attemptsSnap.empty &&
          (updates.questions !== undefined ||
            updates.assessmentLayout !== undefined ||
            updates.gradingMode !== undefined ||
            updates.codingLabConfig !== undefined ||
            updates.maxScore !== undefined ||
            updates.durationMinutes !== undefined)
        ) {
          const pendingUpdates: Array<{ ref: any; data: Record<string, any> }> = [];
          for (const aDoc of attemptsSnap.docs) {
            const aData = aDoc.data() || {};
            const recalc = recalculateAttemptForUpdatedExam(mergedExam, aData, {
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
            await batch.commit().catch(err => console.warn("Exam update attempt recalculation warning:", err));
          }
        }

        if (mergedExam.status === "scheduled" || mergedExam.status === "active") {
          const recipients = await collectEligibleExamRecipients(mergedExam);
          const classLabel = Array.isArray(mergedExam.classIds) && mergedExam.classIds.length
            ? mergedExam.classIds.join(", ")
            : "Assigned Class";
          await notify(
            recipients,
            {
              type: mergedExam.status === "active" ? "exam_active" : "exam_scheduled",
              title: `Assessment ${mergedExam.status === "active" ? "Active" : "Scheduled"}: ${mergedExam.title}`,
              message: `${mergedExam.title} (${mergedExam.subject || "General"} • ${classLabel}) is ${mergedExam.status}.`,
              examId,
            },
            `exam-publish:${examId}:${mergedExam.status}`
          );
        }

        return json(200, {
          ok: true,
          examId,
          recalculatedAttemptsCount,
          updatedFields: Object.keys(patch).filter(k => !["updatedAt", "updatedBy"].includes(k)),
        });
      }

      if (action === "correctAnswerKey") {
        const questionId = String(body.questionId || "").trim();
        const reason = String(body.reason || "").trim();
        if (!questionId || reason.length < 5 || reason.length > 1000) {
          return json(400, { error: "Select a question and provide a correction reason (5–1000 characters)." });
        }
        const questions = Array.isArray(exam.questions) ? exam.questions.map((q: any) => ({ ...q })) : [];
        const index = questions.findIndex((q: any) => String(q.id) === questionId);
        if (index < 0) return json(404, { error: "Question not found." });
        const q = questions[index];
        const oldKey = {
          correctOptionIds: Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [],
          acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [],
        };
        if (["single_choice", "multiple_choice", "true_false"].includes(String(q.type))) {
          if (!Array.isArray(body.correctOptionIds) || !body.correctOptionIds.length) {
            return json(400, { error: "Provide at least one correct option ID." });
          }
          const ids: string[] = [...new Set<string>(body.correctOptionIds.map(String))];
          const valid = new Set((Array.isArray(q.options) ? q.options : []).map((o: any) => String(o.id)));
          if (ids.some((id: string) => !valid.has(id)) || (q.type === "single_choice" && ids.length !== 1)) {
            return json(400, { error: "Correct option IDs must match this question's options." });
          }
          q.correctOptionIds = ids;
        } else if (q.type === "short_answer") {
          if (!Array.isArray(body.acceptedAnswers) || !body.acceptedAnswers.some((v: any) => String(v).trim())) {
            return json(400, { error: "Provide at least one accepted short answer." });
          }
          q.acceptedAnswers = body.acceptedAnswers
            .map((v: any) => String(v).trim().slice(0, 500))
            .filter(Boolean)
            .slice(0, 20);
        } else {
          return json(409, {
            error: "Essay questions require manual grading; an answer-key correction cannot regrade them automatically.",
          });
        }
        questions[index] = q;
        const maxScore = computeExamMaxScore({ questions });
        await ref.update({
          questions,
          maxScore,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: c.uid,
        });

        const attemptSnap = await adminDb.collection("jdiExamAttempts").where("examId", "==", examId).get();
        const changed: Array<{ id: string; studentUid: string; oldScore: number; newScore: number; released: boolean }> = [];
        const batchWrites: any[] = [];
        for (const attemptDoc of attemptSnap.docs) {
          const a = attemptDoc.data();
          if (
            !["submitted", "expired", "graded"].includes(String(a.status)) ||
            a.autoGraded !== true ||
            (Array.isArray(a.manualMarks) && a.manualMarks.length)
          ) {
            continue;
          }
          const answers = a.answers || {};
          let score = 0;
          const results: any[] = [];
          for (const question of questions) {
            const answer = answers[question.id];
            let correct = false;
            let points = 0;
            if (["single_choice", "multiple_choice", "true_false"].includes(String(question.type))) {
              const expected = (Array.isArray(question.correctOptionIds) ? question.correctOptionIds : [])
                .map(String)
                .sort();
              const actual = (Array.isArray(answer) ? answer : [String(answer || "")]).map(String).sort();
              correct =
                expected.length > 0 &&
                expected.length === actual.length &&
                expected.every((v: string, i: number) => v === actual[i]);
            } else if (question.type === "short_answer") {
              const normAnswer = (value: any) => String(value || "").trim().toLowerCase();
              correct =
                Array.isArray(question.acceptedAnswers) &&
                question.acceptedAnswers.some((v: string) => normAnswer(v) === normAnswer(answer));
            }
            const maxPts = Math.max(0, Number(question.points ?? 1) || 0);
            if (correct) {
              points = maxPts;
              score += points;
            }
            results.push({
              questionId: question.id,
              ...(answer === undefined ? {} : { answer }),
              correct,
              pointsAwarded: points,
              maxPoints: maxPts,
            });
          }
          changed.push({
            id: attemptDoc.id,
            studentUid: String(a.studentUid || ""),
            oldScore: Number(a.score || 0),
            newScore: score,
            released: Boolean(a.releasedAt),
          });
          batchWrites.push({
            ref: attemptDoc.ref,
            data: {
              score,
              maxScore,
              percentage: calculateScorePercentage(score, maxScore),
              questionResults: results,
              regradedAt: FieldValue.serverTimestamp(),
              regradedBy: c.uid,
              updatedAt: FieldValue.serverTimestamp(),
            },
          });
        }
        for (let i = 0; i < batchWrites.length; i += 400) {
          const batch = adminDb.batch();
          batchWrites.slice(i, i + 400).forEach(w => batch.update(w.ref, w.data));
          await batch.commit();
        }
        const auditRef = ref.collection("events").doc();
        await auditRef.set({
          type: "answer_key_corrected",
          questionId,
          reason,
          actorUid: c.uid,
          oldAnswerKey: oldKey,
          newAnswerKey: { correctOptionIds: q.correctOptionIds || [], acceptedAnswers: q.acceptedAnswers || [] },
          regradedAttemptCount: changed.length,
          attempts: changed.map(a => ({
            attemptId: a.id,
            studentUid: a.studentUid,
            oldScore: a.oldScore,
            newScore: a.newScore,
            released: a.released,
          })),
          createdAt: FieldValue.serverTimestamp(),
        });
        const affectedReleased = changed.filter(a => a.released);
        const schoolRecipients = new Set<string>();
        if (exam.createdBy) schoolRecipients.add(String(exam.createdBy));
        if (String(exam.schoolId || "")) {
          const schoolUsers = await adminDb
            .collection("users")
            .where("schoolId", "==", String(exam.schoolId))
            .limit(100)
            .get()
            .catch(() => null);
          schoolUsers?.docs.forEach(d => {
            if (schoolRoles.includes(String(d.data().role || "").toUpperCase())) schoolRecipients.add(d.id);
          });
        }
        for (const a of affectedReleased) {
          const recipients = [a.studentUid, ...schoolRecipients].filter(Boolean);
          const attemptData = attemptSnap.docs.find(d => d.id === a.id)?.data() || {};
          let studentRecord = await adminDb.collection("individualStudents").doc(String(attemptData.studentId || "")).get();
          if (!studentRecord.exists) {
            studentRecord = await adminDb.collection("students").doc(String(attemptData.studentId || "")).get();
          }
          const parentId = String(studentRecord.data()?.parentId || studentRecord.data()?.guardianId || "");
          if (parentId) recipients.push(parentId);
          await notify(recipients, {
            type: "exam_result_corrected",
            title: "Assessment result corrected",
            message:
              "A correction was made to the answer key for " +
              String(exam.title || "an assessment") +
              ". The affected result has been recalculated.",
            examId,
            attemptId: a.id,
          });
        }
        return json(200, {
          ok: true,
          questionId,
          regradedAttempts: changed.length,
          releasedResultsUpdated: affectedReleased.length,
          auditId: auditRef.id,
        });
      }

      if (action === "grade") {
        const attemptId = String(body.attemptId || "");
        const aRef = adminDb.collection("jdiExamAttempts").doc(attemptId);
        let aSnap = await aRef.get();
        if (!aSnap.exists) {
          for (const dbInst of getAllAdminDbs()) {
            const candidate = await dbInst.collection("jdiExamAttempts").doc(attemptId).get().catch(() => null);
            if (candidate?.exists) {
              aSnap = candidate;
              break;
            }
          }
        }
        if (!aSnap.exists || aSnap.data()?.examId !== examId) return json(404, { error: "Attempt not found." });
        const attemptData = aSnap.data() || {};
        if (!["submitted", "expired", "graded", "completed"].includes(String(attemptData.status))) {
          return json(409, { error: "The student must submit or time out before grading." });
        }
        const rawReason = String(body.reason || "").trim();
        if (body.reason !== undefined && (rawReason.length < 5 || rawReason.length > 1000)) {
          return json(400, { error: "Provide a grading reason (5–1000 characters)." });
        }
        const reason = rawReason || "Tutor manual review and score update";
        const feedback = String(body.feedback ?? body.tutorFeedback ?? "").trim().slice(0, 4000);

        const gradingQuestions = resolveAttemptQuestions(exam, attemptData);
        let finalScore = 0;
        let finalMaxScore = 0;
        let result: any[] = [];
        let updatedQuestionResults: any[] = [];

        if (body.marks && typeof body.marks === "object" && !Array.isArray(body.marks)) {
          const marks = body.marks;
          if (Object.values(marks).some((value: any) => !Number.isFinite(Number(value)) || Number(value) < 0)) {
            return json(400, { error: "Marks must be finite non-negative numbers." });
          }
          const validIds = new Set(gradingQuestions.map((q: any) => String(q.id)));
          if (Object.keys(marks).some(key => !validIds.has(key))) {
            return json(400, { error: "Marks contain an unknown question ID." });
          }
          const missingMarks = gradingQuestions.filter(
            (q: any) => !Object.prototype.hasOwnProperty.call(marks, String(q.id))
          );
          if (missingMarks.length) {
            return json(409, {
              error:
                "Grade every question before finalizing this result. Missing marks for question(s): " +
                missingMarks.map((q: any) => String(q.id)).join(", "),
            });
          }
          let score = 0;
          let maxScore = 0;
          for (const q of gradingQuestions) {
            const mark = Number(marks[q.id]);
            const max = Math.max(0, Number(q.points ?? 1) || 0);
            if (!Number.isFinite(mark) || mark < 0 || mark > max) {
              return json(400, { error: "Each mark must be finite and between 0 and the question maximum." });
            }
            score += mark;
            maxScore += max;
            const rawAnswer = attemptData.answers?.[q.id];
            result.push({ questionId: q.id, pointsAwarded: mark, maxPoints: max });
            updatedQuestionResults.push({
              questionId: q.id,
              ...(rawAnswer !== undefined ? { answer: rawAnswer } : {}),
              correct: mark >= max && max > 0,
              manualReview: false,
              gradedByTutor: true,
              pointsAwarded: mark,
              maxPoints: max,
            });
          }
          finalScore = Number(score.toFixed(2));
          finalMaxScore = Number(maxScore.toFixed(2));
        } else if (Array.isArray(body.manualMarks) || Array.isArray(body.questionResults) || typeof body.score === "number") {
          result = Array.isArray(body.manualMarks)
            ? body.manualMarks.map((m: any, idx: number) => ({
                questionId: String(m?.questionId || `q${idx + 1}`),
                pointsAwarded: Math.max(0, Number(m?.pointsAwarded ?? 0) || 0),
                maxPoints: Math.max(0, Number(m?.maxPoints ?? 1) || 0),
              }))
            : Array.isArray(attemptData.manualMarks)
            ? attemptData.manualMarks
            : [];
          updatedQuestionResults = Array.isArray(body.questionResults)
            ? body.questionResults.map((r: any, idx: number) => {
                const qId = String(r?.questionId || `q${idx + 1}`);
                const maxPts = Math.max(0, Number(r?.maxPoints ?? 1) || 0);
                const awarded = Math.max(0, Number(r?.pointsAwarded ?? 0) || 0);
                const ans = r?.answer !== undefined ? r.answer : attemptData.answers?.[qId];
                return {
                  questionId: qId,
                  ...(ans !== undefined ? { answer: ans } : {}),
                  correct: typeof r?.correct === "boolean" ? r.correct : awarded >= maxPts && maxPts > 0,
                  manualReview: false,
                  gradedByTutor: true,
                  pointsAwarded: Number(awarded.toFixed(2)),
                  maxPoints: Number(maxPts.toFixed(2)),
                };
              })
            : result;
          const computedMax = computeExamMaxScore(exam, attemptData);
          finalMaxScore = Number(
            (Number(body.maxScore) > 0 ? Number(body.maxScore) : computedMax > 0 ? computedMax : 100).toFixed(2)
          );
          const rawScore =
            typeof body.score === "number" && Number.isFinite(body.score)
              ? body.score
              : updatedQuestionResults.reduce((sum, r) => sum + Number(r.pointsAwarded || 0), 0);
          finalScore = Number(Math.max(0, rawScore).toFixed(2));
        } else {
          return json(400, { error: "Provide marks by question ID." });
        }

        const percentage = calculateScorePercentage(finalScore, finalMaxScore);
        const priorScore = Number(attemptData.score || 0);
        const auditRef = ref.collection("events").doc();
        const alreadyReleased = isAttemptResultReleased(attemptData);
        const gradePayload: Record<string, any> = {
          manualMarks: result,
          questionResults: updatedQuestionResults,
          score: finalScore,
          maxScore: finalMaxScore,
          percentage,
          gradingReason: reason,
          feedback,
          tutorFeedback: feedback,
          gradingAuditId: auditRef.id,
          gradedBy: c.uid,
          gradedAt: FieldValue.serverTimestamp(),
          ...(alreadyReleased
            ? {}
            : {
                releasedAt: FieldValue.delete(),
                releasedBy: FieldValue.delete(),
              }),
          status: "graded",
          updatedAt: FieldValue.serverTimestamp(),
        };
        await Promise.all([
          auditRef
            .set({
              type: "attempt_manually_graded",
              attemptId,
              actorUid: c.uid,
              reason,
              feedback,
              previousScore: priorScore,
              newScore: finalScore,
              maxScore: finalMaxScore,
              manualMarks: result,
              createdAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined),
          ...getAllAdminDbs().map(dbInst =>
            dbInst
              .collection("jdiExamAttempts")
              .doc(attemptId)
              .set(gradePayload, { merge: true })
              .catch(() => undefined)
          ),
        ]);
        return json(200, { ok: true, score: finalScore, maxScore: finalMaxScore, percentage, auditId: auditRef.id });
      }

      if (action === "release") {
        const attemptId = String(body.attemptId || "");
        const customFeedback = String(body.feedback ?? body.tutorFeedback ?? "").trim().slice(0, 4000);
        const aRef = adminDb.collection("jdiExamAttempts").doc(attemptId);
        let aSnap = await aRef.get();
        if (!aSnap.exists) {
          for (const dbInst of getAllAdminDbs()) {
            const candidate = await dbInst.collection("jdiExamAttempts").doc(attemptId).get().catch(() => null);
            if (candidate?.exists) {
              aSnap = candidate;
              break;
            }
          }
        }
        if (!aSnap.exists || aSnap.data()?.examId !== examId) return json(404, { error: "Attempt not found." });
        const a = aSnap.data() || {};
        if (!["submitted", "expired", "graded", "completed"].includes(String(a.status))) {
          return json(409, { error: "Attempt must be submitted before releasing results." });
        }
        const hasIncomingScoreUpdate =
          typeof body.score === "number" ||
          Array.isArray(body.manualMarks) ||
          Array.isArray(body.questionResults);
        if (a.autoGraded === false && a.status !== "graded" && !hasIncomingScoreUpdate) {
          return json(409, { error: "Manually graded questions must be marked before releasing this result." });
        }
        const resultRecipients = [String(a.studentUid || "")];
        if (exam.createdBy) resultRecipients.push(String(exam.createdBy));
        let studentRecord = await adminDb.collection("individualStudents").doc(String(a.studentId || "")).get();
        if (!studentRecord.exists) {
          studentRecord = await adminDb.collection("students").doc(String(a.studentId || "")).get();
        }
        const parentId = String(studentRecord.data()?.parentId || studentRecord.data()?.guardianId || "");
        if (parentId) resultRecipients.push(parentId);
        if (String(exam.schoolId || "")) {
          const schoolUsers = await adminDb
            .collection("users")
            .where("schoolId", "==", String(exam.schoolId))
            .limit(50)
            .get()
            .catch(() => null);
          schoolUsers?.docs.forEach(d => {
            const role = String(d.data().role || "").toUpperCase();
            if (schoolRoles.includes(role)) resultRecipients.push(d.id);
          });
        }
        const notificationPayload = {
          type: "exam_result_released",
          title: "Assessment result released",
          message: "The result for " + String(exam.title || "an assessment") + " has been released.",
          examId,
          attemptId,
        };
        const releaseAudit = ref.collection("events").doc();
        const computedMax = computeExamMaxScore(exam, a);
        const maxScore = Number(
          (Number(body.maxScore) > 0 ? Number(body.maxScore) : computedMax > 0 ? computedMax : Number(a.maxScore) || 0).toFixed(2)
        );
        const nextScore =
          typeof body.score === "number" && Number.isFinite(body.score)
            ? Number(Math.max(0, body.score).toFixed(2))
            : a.score;
        const nextPercentage =
          typeof nextScore === "number" && maxScore > 0
            ? calculateScorePercentage(nextScore, maxScore)
            : typeof body.percentage === "number"
            ? body.percentage
            : a.percentage;
        const nextManualMarks = Array.isArray(body.manualMarks)
          ? body.manualMarks.map((m: any, idx: number) => ({
              questionId: String(m?.questionId || `q${idx + 1}`),
              pointsAwarded: Math.max(0, Number(m?.pointsAwarded ?? 0) || 0),
              maxPoints: Math.max(0, Number(m?.maxPoints ?? 1) || 0),
            }))
          : a.manualMarks;
        const nextQuestionResults = Array.isArray(body.questionResults)
          ? body.questionResults.map((r: any, idx: number) => {
              const qId = String(r?.questionId || `q${idx + 1}`);
              const maxPts = Math.max(0, Number(r?.maxPoints ?? 1) || 0);
              const awarded = Math.max(0, Number(r?.pointsAwarded ?? 0) || 0);
              const ans = r?.answer !== undefined ? r.answer : a.answers?.[qId];
              return {
                questionId: qId,
                ...(ans !== undefined ? { answer: ans } : {}),
                correct: typeof r?.correct === "boolean" ? r.correct : awarded >= maxPts && maxPts > 0,
                manualReview: false,
                gradedByTutor: true,
                pointsAwarded: Number(awarded.toFixed(2)),
                maxPoints: Number(maxPts.toFixed(2)),
              };
            })
          : a.questionResults;

        const alreadyReleased = Boolean(a.releasedAt || a.resultReleased);

        const releaseRefNo = resolveAttemptReferenceNumber(attemptId, a);
        const releaseNormRef = normalizeReferenceCode(releaseRefNo);
        const releasePayload: Record<string, any> = {
          ...a,
          referenceNumber: releaseRefNo,
          normalizedRef: releaseNormRef,
          ...(nextScore !== undefined ? { score: nextScore } : {}),
          maxScore,
          ...(nextPercentage !== undefined ? { percentage: nextPercentage } : {}),
          ...(nextManualMarks !== undefined ? { manualMarks: nextManualMarks } : {}),
          ...(nextQuestionResults !== undefined ? { questionResults: nextQuestionResults } : {}),
          status: "graded",
          resultReleased: true,
          releasedAt: a.releasedAt || FieldValue.serverTimestamp(),
          releasedBy: c.uid,
          gradedBy: c.uid,
          gradedAt: FieldValue.serverTimestamp(),
          releaseAuditId: a.releaseAuditId || releaseAudit.id,
          ...(customFeedback ? { feedback: customFeedback, tutorFeedback: customFeedback } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        };

        await Promise.all([
          ...getAllAdminDbs().map(dbInst =>
            dbInst
              .collection("jdiExamAttempts")
              .doc(attemptId)
              .set(releasePayload, { merge: true })
              .catch(() => undefined)
          ),
          upsertAcademicReferenceIndex(adminDb, {
            refNo: releaseRefNo,
            normalizedRef: releaseNormRef,
            recordType: "ASSESSMENT_ATTEMPT_REPORT",
            sourceCollection: "jdiExamAttempts",
            sourceId: attemptId,
            title: String(exam.title || a.examTitle || "Official Assessment Script"),
            studentId: String(a.studentId || ""),
            studentUid: String(a.studentUid || ""),
            studentName: String(a.studentName || "Learner"),
            schoolId: String(a.schoolId || exam.schoolId || ""),
            schoolName: String(a.schoolName || exam.schoolName || ""),
            className: String(a.className || ""),
            programName: String(exam.programName || exam.subject || a.subject || ""),
            examId,
            attemptId,
            tutorId: String(exam.tutorId || exam.createdBy || c.uid),
            status: "RELEASED",
            scoreSummary:
              typeof nextScore === "number" && maxScore > 0
                ? `${nextScore}/${maxScore}${typeof nextPercentage === "number" ? ` (${nextPercentage.toFixed(1)}%)` : ""}`
                : "RELEASED",
            percentage: typeof nextPercentage === "number" ? nextPercentage : null,
            generatedAt: new Date().toISOString(),
            generatedBy: c.uid,
          }).catch(() => undefined),
        ]);

        if (!alreadyReleased || hasIncomingScoreUpdate) {
          await releaseAudit
            .set({
              type: alreadyReleased ? "attempt_manually_graded" : "result_released",
              attemptId,
              actorUid: c.uid,
              score: nextScore ?? null,
              maxScore,
              ...(customFeedback ? { feedback: customFeedback } : {}),
              createdAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined);
        }
        if (!alreadyReleased) {
          await notify(resultRecipients, notificationPayload, "result-release:" + examId + ":" + attemptId);
        }

        return json(200, {
          ok: true,
          score: nextScore,
          maxScore,
          percentage: nextPercentage,
          unchanged: alreadyReleased && !hasIncomingScoreUpdate,
          auditId: String(a.releaseAuditId || releaseAudit.id),
        });
      }

      if (action === "record_external_result") {
        const deliveryModeNorm = String(exam.deliveryMode || "").trim().toUpperCase();
        const isExternalExam =
          deliveryModeNorm === "EXTERNAL_LINK" ||
          Boolean(String(exam.externalUrl || exam.url || "").trim());
        if (!isExternalExam) {
          return json(400, {
            error: "External result recording is only available for external-link assessments.",
          });
        }

        const studentId = String(body.studentId || "").trim();
        if (!studentId) {
          return json(400, { error: "Select a student before recording a result." });
        }

        const entryMode =
          String(body.entryMode || "SCORE_ONLY").trim().toUpperCase() === "DETAILED_QA"
            ? "DETAILED_QA"
            : "SCORE_ONLY";
        const saveMode =
          String(body.saveMode || "DRAFT").trim().toUpperCase() === "RELEASE"
            ? "RELEASE"
            : "DRAFT";
        const feedback = String(body.feedback ?? body.tutorFeedback ?? "").trim().slice(0, 4000);

        // Resolve canonical student metadata server-side
        let studentRecordData: Record<string, any> = {};
        for (const col of ["individualStudents", "students", "users"]) {
          const snap = await adminDb.collection(col).doc(studentId).get().catch(() => null);
          if (snap?.exists) {
            studentRecordData = { ...studentRecordData, ...(snap.data() || {}) };
          }
        }
        const resolvedStudentUid = String(
          body.studentUid || studentRecordData.firebaseUid || studentRecordData.uid || studentId
        ).trim();
        const resolvedStudentName = String(
          body.studentName ||
            studentRecordData.fullName ||
            studentRecordData.studentName ||
            studentRecordData.name ||
            "Student"
        )
          .trim()
          .slice(0, 160);
        const resolvedClassName = String(
          body.className ||
            studentRecordData.className ||
            studentRecordData.class ||
            studentRecordData.grade ||
            exam.targetClass ||
            exam.className ||
            ""
        ).trim();
        const resolvedSchoolId = String(
          body.schoolId || studentRecordData.schoolId || exam.schoolId || ""
        ).trim();
        const resolvedSchoolName = String(
          body.schoolName || studentRecordData.schoolName || exam.schoolName || ""
        ).trim();

        const safeStudentKey = studentId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
        const attemptId = String(body.attemptId || `ext_${examId}_${safeStudentKey}`).trim();
        if (!attemptId || attemptId.includes("/")) {
          return json(400, { error: "Invalid attempt identifier." });
        }

        let existingAttemptData: Record<string, any> = {};
        for (const dbInst of getAllAdminDbs()) {
          const snap = await dbInst.collection("jdiExamAttempts").doc(attemptId).get().catch(() => null);
          if (snap?.exists) {
            existingAttemptData = snap.data() || {};
            break;
          }
        }

        let finalScore = 0;
        let finalMaxScore = 0;
        let recordedQuestions: any[] = [];
        let recordedAnswers: Record<string, any> = {};
        let recordedQuestionResults: any[] = [];
        let recordedManualMarks: any[] = [];

        if (entryMode === "DETAILED_QA") {
          const rawItems = Array.isArray(body.items) ? body.items : [];
          if (rawItems.length === 0) {
            return json(400, {
              error: "Add at least one question entry when using Detailed Questions & Answers mode.",
            });
          }
          if (rawItems.length > 200) {
            return json(400, { error: "A maximum of 200 question entries is supported per result." });
          }
          let sumScore = 0;
          let sumMax = 0;
          for (let i = 0; i < rawItems.length; i++) {
            const item = rawItems[i] || {};
            const qId = String(item.questionId || item.id || `ext_q_${i + 1}`).trim();
            const prompt = String(item.prompt || item.question || "").trim().slice(0, 2000);
            if (!prompt) {
              return json(400, { error: `Question #${i + 1} requires a question prompt.` });
            }
            const studentAnswer = String(item.studentAnswer ?? item.answer ?? "").trim().slice(0, 4000);
            const correctAnswer = String(item.correctAnswer ?? item.expectedAnswer ?? "").trim().slice(0, 4000);
            const maxPts = Number(item.maxPoints ?? item.points ?? 1);
            const awardedPts = Number(item.pointsAwarded ?? item.score ?? 0);
            if (!Number.isFinite(maxPts) || maxPts <= 0) {
              return json(400, { error: `Question #${i + 1} must have max marks greater than 0.` });
            }
            if (!Number.isFinite(awardedPts) || awardedPts < 0 || awardedPts > maxPts) {
              return json(400, {
                error: `Question #${i + 1} awarded marks must be between 0 and ${maxPts}.`,
              });
            }
            sumScore += awardedPts;
            sumMax += maxPts;
            recordedQuestions.push({
              id: qId,
              prompt,
              type: "short_answer",
              points: Number(maxPts.toFixed(2)),
              correctAnswer,
            });
            recordedAnswers[qId] = studentAnswer;
            recordedManualMarks.push({
              questionId: qId,
              pointsAwarded: Number(awardedPts.toFixed(2)),
              maxPoints: Number(maxPts.toFixed(2)),
            });
            recordedQuestionResults.push({
              questionId: qId,
              prompt,
              answer: studentAnswer,
              correctAnswer,
              correct: awardedPts >= maxPts && maxPts > 0,
              manualReview: false,
              gradedByTutor: true,
              pointsAwarded: Number(awardedPts.toFixed(2)),
              maxPoints: Number(maxPts.toFixed(2)),
            });
          }

          const hasOverrideMax =
            body.maxScore !== undefined &&
            body.maxScore !== null &&
            String(body.maxScore).trim() !== "";
          const hasOverrideScore =
            body.score !== undefined &&
            body.score !== null &&
            String(body.score).trim() !== "";

          finalMaxScore = hasOverrideMax ? Number(body.maxScore) : sumMax;
          finalScore = hasOverrideScore ? Number(body.score) : sumScore;
          if (!Number.isFinite(finalMaxScore) || finalMaxScore <= 0) {
            return json(400, { error: "Maximum score must be a valid number greater than 0." });
          }
          if (!Number.isFinite(finalScore) || finalScore < 0 || finalScore > finalMaxScore) {
            return json(400, {
              error: `Total score must be between 0 and ${finalMaxScore}.`,
            });
          }
          finalScore = Number(finalScore.toFixed(2));
          finalMaxScore = Number(finalMaxScore.toFixed(2));
        } else {
          finalScore = Number(body.score);
          finalMaxScore = Number(body.maxScore);
          if (!Number.isFinite(finalMaxScore) || finalMaxScore <= 0) {
            return json(400, { error: "Provide a valid maximum score greater than 0." });
          }
          if (!Number.isFinite(finalScore) || finalScore < 0 || finalScore > finalMaxScore) {
            return json(400, {
              error: `Score must be between 0 and ${finalMaxScore}.`,
            });
          }
          finalScore = Number(finalScore.toFixed(2));
          finalMaxScore = Number(finalMaxScore.toFixed(2));
        }

        const percentage = calculateScorePercentage(finalScore, finalMaxScore);
        const alreadyReleased = Boolean(
          existingAttemptData.resultReleased || existingAttemptData.releasedAt
        );
        const shouldRelease = saveMode === "RELEASE";
        const refNo = resolveAttemptReferenceNumber(attemptId, existingAttemptData);
        const normRef = normalizeReferenceCode(refNo);
        const auditRef = ref.collection("events").doc();

        const externalPayload: Record<string, any> = {
          examId,
          examTitle: String(exam.title || "External Assessment"),
          subject: String(exam.subject || "General"),
          deliveryMode: "EXTERNAL_LINK",
          externalResultEntry: true,
          entryMode,
          studentId,
          studentUid: resolvedStudentUid,
          studentName: resolvedStudentName,
          className: resolvedClassName,
          schoolId: resolvedSchoolId,
          schoolName: resolvedSchoolName,
          referenceNumber: refNo,
          normalizedRef: normRef,
          score: finalScore,
          maxScore: finalMaxScore,
          percentage,
          feedback,
          tutorFeedback: feedback,
          questions: recordedQuestions,
          questionsSnapshot: recordedQuestions,
          answers: recordedAnswers,
          manualMarks: recordedManualMarks,
          questionResults: recordedQuestionResults,
          status: "graded",
          autoGraded: false,
          resultReleased: shouldRelease,
          submittedAt: existingAttemptData.submittedAt || FieldValue.serverTimestamp(),
          gradedBy: c.uid,
          gradedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          ...(shouldRelease
            ? {
                releasedAt: existingAttemptData.releasedAt || FieldValue.serverTimestamp(),
                releasedBy: c.uid,
                releaseAuditId: existingAttemptData.releaseAuditId || auditRef.id,
              }
            : {
                releasedAt: FieldValue.delete(),
                releasedBy: FieldValue.delete(),
              }),
        };

        const writes: Promise<any>[] = [
          ...getAllAdminDbs().map(dbInst =>
            dbInst
              .collection("jdiExamAttempts")
              .doc(attemptId)
              .set(externalPayload, { merge: true })
              .catch(() => undefined)
          ),
          auditRef
            .set({
              type: shouldRelease ? "external_result_released" : "external_result_saved_draft",
              attemptId,
              studentId,
              studentName: resolvedStudentName,
              entryMode,
              actorUid: c.uid,
              score: finalScore,
              maxScore: finalMaxScore,
              percentage,
              feedback,
              createdAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined),
        ];

        if (shouldRelease) {
          writes.push(
            upsertAcademicReferenceIndex(adminDb, {
              refNo,
              normalizedRef: normRef,
              recordType: "ASSESSMENT_ATTEMPT_REPORT",
              sourceCollection: "jdiExamAttempts",
              sourceId: attemptId,
              title: String(exam.title || "Official Assessment Script"),
              studentId,
              studentUid: resolvedStudentUid,
              studentName: resolvedStudentName,
              schoolId: resolvedSchoolId,
              schoolName: resolvedSchoolName,
              className: resolvedClassName,
              programName: String(exam.programName || exam.subject || ""),
              examId,
              attemptId,
              tutorId: String(exam.tutorId || exam.createdBy || c.uid),
              status: "RELEASED",
              scoreSummary: `${finalScore}/${finalMaxScore} (${percentage.toFixed(1)}%)`,
              percentage,
              generatedAt: new Date().toISOString(),
              generatedBy: c.uid,
            }).catch(() => undefined)
          );
        }

        await Promise.all(writes);

        if (shouldRelease && !alreadyReleased) {
          const resultRecipients = [resolvedStudentUid];
          if (exam.createdBy) resultRecipients.push(String(exam.createdBy));
          const parentId = String(
            studentRecordData.parentId ||
              studentRecordData.parentUid ||
              studentRecordData.guardianId ||
              ""
          );
          if (parentId) resultRecipients.push(parentId);
          if (resolvedSchoolId) {
            const schoolUsers = await adminDb
              .collection("users")
              .where("schoolId", "==", resolvedSchoolId)
              .limit(50)
              .get()
              .catch(() => null);
            schoolUsers?.docs.forEach(d => {
              const role = String(d.data().role || "").toUpperCase();
              if (schoolRoles.includes(role)) resultRecipients.push(d.id);
            });
          }
          await notify(
            resultRecipients,
            {
              type: "exam_result_released",
              title: "Assessment result released",
              message:
                "The result for " +
                String(exam.title || "an assessment") +
                " has been released.",
              examId,
              attemptId,
            },
            "result-release:" + examId + ":" + attemptId
          );
        }

        return json(200, {
          ok: true,
          attemptId,
          studentId,
          studentName: resolvedStudentName,
          entryMode,
          resultReleased: shouldRelease,
          score: finalScore,
          maxScore: finalMaxScore,
          percentage,
          auditId: auditRef.id,
        });
      }

      if (action === "activate") {
        const rawRequestedStatus = String(body.status || "active").trim().toLowerCase();
        if (!["active", "scheduled", "completed", "closed", "archived", "draft"].includes(rawRequestedStatus)) {
          return json(400, { error: "Invalid status." });
        }
        // Normalize "closed" to "completed" in storage while supporting both terms seamlessly
        const status = rawRequestedStatus === "closed" ? "completed" : rawRequestedStatus;
        const currentStatusRaw = String(exam.status || "draft").trim().toLowerCase();
        const currentStatus = currentStatusRaw === "closed" ? "completed" : currentStatusRaw;
        const canonicalCurrentStatus = resolveCanonicalExamStatus(exam);
        const pastEffectiveDeadline = isExamPastEffectiveDeadline(exam);
        if (
          !(statusTransitions[currentStatusRaw] || statusTransitions[currentStatus] || []).includes(rawRequestedStatus) &&
          !(statusTransitions[canonicalCurrentStatus] || []).includes(rawRequestedStatus)
        ) {
          return json(409, {
            error: "This assessment status transition is not allowed.",
          });
        }
        const nowIso = new Date().toISOString();
        const isCallerAdmin = admins.includes(c.role);
        const actorRoleLabel = isCallerAdmin ? "Administrator" : "Tutor";
        const actorName = String(c.user?.name || c.user?.fullName || c.email || actorRoleLabel);
        const isManualClose = status === "completed" && (currentStatus !== "completed" || canonicalCurrentStatus !== "completed");
        const isManualReopen =
          status === "active" &&
          (currentStatus === "completed" || canonicalCurrentStatus === "completed" || pastEffectiveDeadline);
        const isManualOpen =
          status === "active" &&
          !isManualReopen &&
          (currentStatus === "draft" || currentStatus === "scheduled" || canonicalCurrentStatus === "scheduled");
        const unchanged = currentStatus === status && !isManualReopen && !isManualClose && !isManualOpen;
        // When manually closing an assessment, block new learner submissions by default unless explicitly overridden
        const allowInProgressFinish = isManualClose ? Boolean(body.allowInProgressFinish === true) : true;
        const actionType = isManualClose
          ? "manual_closure"
          : isManualReopen
            ? "manual_reopen"
            : isManualOpen
              ? "manual_activation"
              : "status_update";

        if (!unchanged) {
          const statusEvent = ref.collection("events").doc();
          const auditLogRef = adminDb.collection("academicAuditLogs").doc();
          const statusBatch = adminDb.batch();
          const examTitle = String(exam.title || "Assessment");
          const historyEntry = {
            examId,
            examTitle,
            fromStatus: currentStatusRaw,
            toStatus: status,
            previousStatus: currentStatusRaw,
            newStatus: status,
            actionType,
            actorUid: c.uid,
            actorName,
            actorRole: c.role,
            timestamp: nowIso,
            note:
              typeof body.note === "string" && body.note.trim()
                ? body.note.trim().slice(0, 300)
                : isManualClose
                  ? `Manually closed by ${actorName} (${actorRoleLabel})`
                  : isManualReopen
                    ? `Manually reopened by ${actorName} (${actorRoleLabel})`
                    : isManualOpen
                      ? `Manually activated by ${actorName} (${actorRoleLabel})`
                      : `Status updated to ${status} by ${actorName}`,
          };

          const updatePayload: Record<string, any> = {
            status,
            allowInProgressFinish,
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: c.uid,
            statusHistory: FieldValue.arrayUnion(historyEntry),
            ...(isManualOpen
              ? {
                  manuallyOpenedAt: nowIso,
                  manuallyOpenedBy: c.uid,
                  manuallyOpenedByName: actorName,
                  manuallyOpenedByRole: c.role,
                  closureReason: null,
                }
              : {}),
            ...(isManualClose
              ? {
                  manuallyClosedAt: nowIso,
                  manuallyClosedBy: c.uid,
                  manuallyClosedByName: actorName,
                  manuallyClosedByRole: c.role,
                  closureReason: "manual",
                }
              : {}),
            ...(isManualReopen
              ? {
                  manuallyReopenedAt: nowIso,
                  manuallyReopenedBy: c.uid,
                  manuallyReopenedByName: actorName,
                  manuallyReopenedByRole: c.role,
                  closureReason: null,
                }
              : {}),
          };

          statusBatch.update(ref, updatePayload);
          statusBatch.set(statusEvent, {
            type: isManualClose
              ? "exam_manually_closed"
              : isManualReopen
                ? "exam_manually_reopened"
                : isManualOpen
                  ? "exam_manually_opened"
                  : "exam_status_changed",
            actionType,
            examId,
            examTitle,
            status,
            newStatus: status,
            previousStatus: currentStatusRaw,
            actorUid: c.uid,
            actorName,
            actorRole: c.role,
            allowInProgressFinish,
            timestamp: nowIso,
            createdAt: FieldValue.serverTimestamp(),
          });
          statusBatch.set(auditLogRef, {
            action: isManualClose
              ? "ASSESSMENT_MANUALLY_CLOSED"
              : isManualReopen
                ? "ASSESSMENT_MANUALLY_REOPENED"
                : isManualOpen
                  ? "ASSESSMENT_MANUALLY_ACTIVATED"
                  : "ASSESSMENT_STATUS_CHANGED",
            actionType,
            examId,
            examTitle,
            previousStatus: currentStatusRaw,
            newStatus: status,
            actorUid: c.uid,
            actorName,
            actorRole: c.role,
            schoolId: exam.schoolId || null,
            schoolName: exam.schoolName || null,
            timestamp: nowIso,
            createdAt: FieldValue.serverTimestamp(),
          });
          await statusBatch.commit();

          // Mirror status update safely to schoolExams if a mirror exists
          const schoolExamRef = adminDb.collection("schoolExams").doc(examId);
          const schoolExamSnap = await schoolExamRef.get().catch(() => null);
          if (schoolExamSnap?.exists) {
            await schoolExamRef.set(updatePayload, { merge: true }).catch(() => undefined);
          }
        }

        if (!unchanged && (status === "active" || status === "completed")) {
          const recipients = await collectEligibleExamRecipients(exam);
          const notifTitle = isManualClose
            ? "Assessment Closed"
            : isManualReopen
              ? "Assessment Reopened"
              : "Assessment Now Open";
          const notifMessage = isManualClose
            ? `${String(exam.title || "An assessment")} has been closed and is no longer accepting new responses.`
            : isManualReopen
              ? `${String(exam.title || "An assessment")} has been reopened and is available again in your portal.`
              : `${String(exam.title || "An assessment")} is now open and available in your portal.`;
          await notify(
            recipients,
            {
              type: "exam_status_changed",
              title: notifTitle,
              message: notifMessage,
              examId,
            },
            `exam-status:${examId}:${status}:${nowIso.slice(0, 16)}`
          );
        }
        return json(200, {
          ok: true,
          examId,
          status,
          previousStatus: currentStatusRaw,
          actionType,
          unchanged,
          allowInProgressFinish,
          actorUid: c.uid,
          actorName,
          actorRole: c.role,
          timestamp: nowIso,
          manuallyOpenedAt: isManualOpen ? nowIso : exam.manuallyOpenedAt || null,
          manuallyClosedAt: isManualClose ? nowIso : exam.manuallyClosedAt || null,
          manuallyReopenedAt: isManualReopen ? nowIso : exam.manuallyReopenedAt || null,
        });
      }

      return json(404, { error: "Unknown assessment management action." });
    }

    return json(405, { error: "Method not allowed." });
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (m === "UNCONFIGURED") {
      return json(200, {
        ok: false,
        fallback: true,
        exams: [],
        attempts: [],
        error: "Assessment server SDK unconfigured; using client Firestore.",
      });
    }
    if (m === "AUTH") return json(401, { error: "Authentication required." });
    if (m === "PROFILE") return json(403, { error: "Portal profile not found." });
    if (m === "INACTIVE") return json(403, { error: "Account is inactive." });
    console.error("JDI exam management error", e);
    return json(500, { error: "Unable to complete assessment management request." });
  }
};
