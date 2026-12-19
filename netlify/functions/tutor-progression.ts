import { Handler } from "@netlify/functions";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  assertZeroFinancialMutation,
  evaluateAllStudentSeriesProgressions,
  evaluateStudentStageProgression,
  isDuplicateStageCompletion,
  sanitizeTutorStudentUpdate,
  validateTutorStageTransition,
  verifyTutorAssignedToStudent,
  type SeriesProgressionStateRecord,
  type StudentProgressionHistoryRecord,
  type TutorProgressionActionType,
} from "../../api/_lib/tutor-progression-core";
import {
  buildProgramHierarchyIndex,
  getRootCategoryId,
  normalizeProgramRecord,
  partitionProgramsIntoPathways,
  resolveProgramPathwayScope,
  type ProgramRecord,
} from "../../src/lib/programHierarchy";

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function jsonResponse(statusCode: number, body: Record<string, unknown>) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  };
}

async function resolveCallerContext(authHeader?: string) {
  if (!authHeader?.startsWith("Bearer ")) {
    throw new Error("Missing or invalid Authorization header.");
  }
  if (!adminAuth || !adminDb) {
    throw new Error("Server authentication is not configured.");
  }
  const token = authHeader.slice("Bearer ".length).trim();
  const decoded = await adminAuth.verifyIdToken(token);
  const uid = decoded.uid;
  const email = String(decoded.email || "").trim().toLowerCase();

  const userDoc = await adminDb.collection("users").doc(uid).get();
  const userData = userDoc.exists ? userDoc.data() || {} : {};
  const role = String(userData.role || decoded.role || "").trim().toLowerCase();
  const displayName = String(
    userData.name || userData.fullName || decoded.name || email || "Tutor"
  ).trim();

  const isAdmin =
    role === "admin" ||
    role === "super_admin" ||
    role === "superadmin" ||
    decoded.admin === true ||
    email === "jaystarbliss@gmail.com" ||
    email === "johnrufai242@gmail.com";

  const isTutor = role === "tutor" || role === "staff" || role === "instructor" || isAdmin;

  // Gather tutor profile documents matching uid or email
  const tutorDocIds: string[] = [uid];
  const tutorAssignedSchoolIds: string[] = [];
  const tutorAssignedStudentIds: string[] = [];
  const tutorAssignedProgramIds: string[] = [];

  if (Array.isArray(userData.assignedSchools)) {
    tutorAssignedSchoolIds.push(...userData.assignedSchools.map(String));
  }
  if (Array.isArray(userData.assignedStudents)) {
    tutorAssignedStudentIds.push(...userData.assignedStudents.map(String));
  }

  const tutorByUidSnap = await adminDb.collection("tutors").doc(uid).get();
  const collectTutorDoc = (docSnap: FirebaseFirestore.DocumentSnapshot) => {
    if (!docSnap.exists) return;
    const d = docSnap.data() || {};
    tutorDocIds.push(docSnap.id);
    if (Array.isArray(d.assignedSchools)) {
      tutorAssignedSchoolIds.push(...d.assignedSchools.map(String));
    }
    if (Array.isArray(d.schoolIds)) {
      tutorAssignedSchoolIds.push(...d.schoolIds.map(String));
    }
    if (d.schoolId) {
      tutorAssignedSchoolIds.push(String(d.schoolId));
    }
    if (Array.isArray(d.assignedStudents)) {
      tutorAssignedStudentIds.push(...d.assignedStudents.map(String));
    }
    if (Array.isArray(d.studentIds)) {
      tutorAssignedStudentIds.push(...d.studentIds.map(String));
    }
    if (Array.isArray(d.assignedPrograms)) {
      tutorAssignedProgramIds.push(...d.assignedPrograms.map(String));
    }
  };

  collectTutorDoc(tutorByUidSnap);

  const byUserIdQuery = await adminDb
    .collection("tutors")
    .where("userId", "==", uid)
    .limit(5)
    .get();
  byUserIdQuery.docs.forEach(collectTutorDoc);

  if (email) {
    const byEmailQuery = await adminDb
      .collection("tutors")
      .where("email", "==", email)
      .limit(5)
      .get();
    byEmailQuery.docs.forEach(collectTutorDoc);
  }

  return {
    uid,
    email,
    role,
    displayName,
    isAdmin,
    isTutor,
    tutorDocIds: Array.from(new Set(tutorDocIds)),
    tutorAssignedSchoolIds: Array.from(new Set(tutorAssignedSchoolIds)),
    tutorAssignedStudentIds: Array.from(new Set(tutorAssignedStudentIds)),
    tutorAssignedProgramIds: Array.from(new Set(tutorAssignedProgramIds)),
  };
}

async function resolveStudentDocument(
  studentId: string,
  preferredCollection?: "students" | "individualStudents"
) {
  if (!adminDb) throw new Error("Firestore Admin not initialized.");
  const collections: Array<"students" | "individualStudents"> =
    preferredCollection === "individualStudents"
      ? ["individualStudents", "students"]
      : ["students", "individualStudents"];

  for (const col of collections) {
    const snap = await adminDb.collection(col).doc(studentId).get();
    if (snap.exists) {
      return {
        collectionName: col,
        ref: snap.ref,
        data: snap.data() || {},
      };
    }
  }
  return null;
}

async function loadAllProgramRecords(): Promise<ProgramRecord[]> {
  if (!adminDb) return [];
  const snap = await adminDb.collection("programs").get();
  return snap.docs.map((d) => normalizeProgramRecord(d.id, d.data()));
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((item) => {
          if (typeof item === "string") return item.trim();
          if (item && typeof item === "object") {
            const obj = item as Record<string, unknown>;
            return String(obj.programId || obj.programmeId || obj.id || "").trim();
          }
          return "";
        })
        .filter(Boolean)
    )
  );
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method Not Allowed" });
  }

  try {
    const caller = await resolveCallerContext(
      event.headers.authorization || event.headers.Authorization
    );
    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").trim();
    const studentId = String(body.studentId || "").trim();

    if (!studentId) {
      return jsonResponse(400, { error: "studentId is required." });
    }

    const studentResolved = await resolveStudentDocument(
      studentId,
      body.sourceCollection === "individualStudents" ? "individualStudents" : "students"
    );
    if (!studentResolved) {
      return jsonResponse(404, { error: "Student record not found." });
    }

    const studentData = studentResolved.data;
    const studentName = String(
      studentData.name || studentData.studentName || studentData.fullName || "Learner"
    ).trim();

    const parentEmailNorm = String(studentData.parentEmail || "").trim().toLowerCase();
    const studentEmailNorm = String(studentData.email || "").trim().toLowerCase();
    const isStudentOwner =
      caller.uid === studentId ||
      caller.uid === String(studentData.userId || "") ||
      caller.uid === String(studentData.firebaseUid || "") ||
      caller.uid === String(studentData.parentId || "") ||
      caller.uid === String(studentData.parentUid || "") ||
      (Boolean(caller.email) &&
        (caller.email === parentEmailNorm || caller.email === studentEmailNorm));

    // Read-only progression history retrieval (allowed for admin, assigned tutor, or the student/parent owner)
    if (action === "get_progression_history") {
      if (!caller.isAdmin && !isStudentOwner) {
        if (!caller.isTutor) {
          return jsonResponse(403, { error: "Unauthorized to view progression history." });
        }
        const assignmentCheck = verifyTutorAssignedToStudent({
          tutorUid: caller.uid,
          tutorEmail: caller.email,
          tutorDocIds: caller.tutorDocIds,
          tutorAssignedSchoolIds: caller.tutorAssignedSchoolIds,
          tutorAssignedStudentIds: caller.tutorAssignedStudentIds,
          tutorAssignedProgramIds: caller.tutorAssignedProgramIds,
          studentId,
          studentDoc: studentData,
        });
        if (!assignmentCheck.authorized) {
          return jsonResponse(403, { error: assignmentCheck.reason });
        }
      }

      const historySnap = await adminDb!
        .collection("studentProgressionHistory")
        .where("studentId", "==", studentId)
        .limit(100)
        .get();

      const includeInternalNotes = caller.isAdmin || caller.isTutor;
      const records: StudentProgressionHistoryRecord[] = historySnap.docs
        .map((d) => {
          const raw = d.data() as Omit<StudentProgressionHistoryRecord, "id">;
          return {
            id: d.id,
            ...raw,
            notes: includeInternalNotes ? String(raw.notes || "") : "",
          };
        })
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

      return jsonResponse(200, {
        ok: true,
        history: records,
      });
    }

    // Read-only multi-series progression state inspection
    if (action === "get_student_progression_state") {
      if (!caller.isAdmin && !isStudentOwner) {
        if (!caller.isTutor) {
          return jsonResponse(403, { error: "Unauthorized to view progression state." });
        }
        const assignmentCheck = verifyTutorAssignedToStudent({
          tutorUid: caller.uid,
          tutorEmail: caller.email,
          tutorDocIds: caller.tutorDocIds,
          tutorAssignedSchoolIds: caller.tutorAssignedSchoolIds,
          tutorAssignedStudentIds: caller.tutorAssignedStudentIds,
          tutorAssignedProgramIds: caller.tutorAssignedProgramIds,
          studentId,
          studentDoc: studentData,
        });
        if (!assignmentCheck.authorized) {
          return jsonResponse(403, { error: assignmentCheck.reason });
        }
      }
    } else {
      // Mutating actions require admin or assigned tutor
      if (!caller.isTutor && !caller.isAdmin) {
        return jsonResponse(403, {
          error: "Only authorized tutors or administrators can manage programme progression.",
        });
      }
    }

    const actorRole: "tutor" | "admin" = caller.isAdmin ? "admin" : "tutor";

    if (action !== "get_student_progression_state") {
      // Block any financial field in the request body for tutors
      assertZeroFinancialMutation(body, actorRole);

      if (!caller.isAdmin) {
        const assignmentCheck = verifyTutorAssignedToStudent({
          tutorUid: caller.uid,
          tutorEmail: caller.email,
          tutorDocIds: caller.tutorDocIds,
          tutorAssignedSchoolIds: caller.tutorAssignedSchoolIds,
          tutorAssignedStudentIds: caller.tutorAssignedStudentIds,
          tutorAssignedProgramIds: caller.tutorAssignedProgramIds,
          studentId,
          studentDoc: studentData,
        });
        if (!assignmentCheck.authorized) {
          return jsonResponse(403, { error: assignmentCheck.reason });
        }
      }
    }

    const allPrograms = await loadAllProgramRecords();
    const index = buildProgramHierarchyIndex(allPrograms);

    // Gather existing completed stages from courseProgress + student doc + seriesProgression map
    const [progressSnap, priorLearningSnap, legacyEnrollSnap, snakeEnrollByStudentIdSnap] =
      await Promise.all([
        adminDb!.collection("courseProgress").where("studentId", "==", studentId).get(),
        adminDb!.collection("priorLearningRecognitions").where("studentId", "==", studentId).get(),
        adminDb!.collection("programmeEnrollments").where("studentId", "==", studentId).get(),
        adminDb!.collection("programme_enrollments").where("studentId", "==", studentId).get(),
      ]);

    const studentUidCandidate = String(
      studentData.userId || studentData.firebaseUid || studentId
    ).trim();
    const snakeEnrollByUidSnap =
      studentUidCandidate && studentUidCandidate !== studentId
        ? await adminDb!
            .collection("programme_enrollments")
            .where("studentUid", "==", studentUidCandidate)
            .get()
        : await adminDb!
            .collection("programme_enrollments")
            .where("studentUid", "==", studentId)
            .get();

    const completedStageSet = new Set<string>(
      normalizeStringArray(studentData.completedStageProgramIds)
    );
    progressSnap.docs.forEach((d) => {
      const p = d.data() || {};
      const status = String(p.status || "").toLowerCase();
      if (
        status === "completed" ||
        Number(p.progressPercent || 0) >= 100 ||
        Number(p.progress || 0) >= 100
      ) {
        const pid = String(p.programId || p.courseId || "").trim();
        if (pid) completedStageSet.add(pid);
      }
    });

    const existingSeriesProgressionMap: Record<string, SeriesProgressionStateRecord> =
      studentData.seriesProgression && typeof studentData.seriesProgression === "object"
        ? { ...(studentData.seriesProgression as Record<string, SeriesProgressionStateRecord>) }
        : {};

    Object.values(existingSeriesProgressionMap).forEach((entry) => {
      if (Array.isArray(entry?.completedStageProgramIds)) {
        entry.completedStageProgramIds.forEach((id) => {
          const clean = String(id || "").trim();
          if (clean) completedStageSet.add(clean);
        });
      }
    });

    // Gather approved Prior-Learning Recognition program IDs
    const priorLearningApprovedSet = new Set<string>();
    priorLearningSnap.docs.forEach((d) => {
      const rec = d.data() || {};
      if (String(rec.status || "").toUpperCase() === "APPROVED") {
        const pid = String(rec.programId || rec.programmeId || "").trim();
        if (pid) priorLearningApprovedSet.add(pid);
      }
    });

    // Gather commercial enrolment scope (selectedProgramIds, enrolledSeriesIds, enrolledRootIds)
    const selectedProgramSet = new Set<string>([
      ...normalizeStringArray(studentData.selectedProgramIds),
      ...normalizeStringArray(studentData.selectedPrograms),
      ...normalizeStringArray(studentData.assignedProgramIds),
      ...normalizeStringArray(studentData.assignedTrackIds),
    ]);
    const enrolledSeriesSet = new Set<string>(
      normalizeStringArray(studentData.enrolledSeriesIds)
    );
    const enrolledRootIds = new Set<string>(
      normalizeStringArray(studentData.enrolledRootProgramIds)
        .map((id) => getRootCategoryId(id, index) || id)
        .filter(Boolean)
    );

    const rawEnrolledCandidates = [
      studentData.enrolledProgramId,
      studentData.programId,
      ...normalizeStringArray(studentData.enrolledProgramIds),
      ...Array.from(selectedProgramSet),
      ...Array.from(enrolledSeriesSet),
    ]
      .map((v) => String(v || "").trim())
      .filter(Boolean);

    for (const cid of rawEnrolledCandidates) {
      const rootId = getRootCategoryId(cid, index);
      if (rootId) enrolledRootIds.add(rootId);
    }

    const collectEnrollmentDocs = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
      docs.forEach((d) => {
        const e = d.data() || {};
        const status = String(e.status || "").toUpperCase();
        if (status !== "CANCELLED" && status !== "ARCHIVED" && status !== "REJECTED") {
          const pid = String(e.programmeId || e.programId || "").trim();
          if (pid) {
            selectedProgramSet.add(pid);
            const r = getRootCategoryId(pid, index);
            if (r) enrolledRootIds.add(r);
          }
        }
      });
    };

    collectEnrollmentDocs(legacyEnrollSnap.docs);
    collectEnrollmentDocs(snakeEnrollByStudentIdSnap.docs);
    collectEnrollmentDocs(snakeEnrollByUidSnap.docs);

    const assignedStageIds: string[] = Array.from(
      new Set([
        ...normalizeStringArray(studentData.assignedStageProgramIds),
        ...normalizeStringArray(studentData.assignedProgramIds),
        ...normalizeStringArray(studentData.assignedTrackIds),
      ])
    );
    const optionalStageIds: string[] = normalizeStringArray(studentData.optionalProgramIds);

    const globalCurrentStageId = String(
      studentData.currentStageProgramId ||
        studentData.programId ||
        assignedStageIds[0] ||
        ""
    ).trim();

    if (action === "get_student_progression_state") {
      const multiEval = evaluateAllStudentSeriesProgressions({
        allPrograms,
        selectedProgramIds: Array.from(selectedProgramSet),
        assignedStageIds,
        enrolledRootProgramIds: Array.from(enrolledRootIds),
        enrolledSeriesIds: Array.from(enrolledSeriesSet),
        completedStageIds: Array.from(completedStageSet),
        priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
        optionalStageIds,
        seriesProgressionMap: existingSeriesProgressionMap,
        fallbackCurrentStageId: globalCurrentStageId || null,
      });

      return jsonResponse(200, {
        ok: true,
        seriesEvaluations: multiEval.seriesEvaluations,
        standaloneEvaluations: multiEval.standaloneEvaluations,
        seriesProgression: existingSeriesProgressionMap,
        completedStageProgramIds: Array.from(completedStageSet),
        priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
      });
    }

    const nowIso = new Date().toISOString();

    if (
      action === "mark_stage_completed" ||
      action === "advance_to_next_stage" ||
      action === "correct_progression_stage"
    ) {
      const targetStageId = String(body.stageProgramId || body.targetStageId || "").trim();
      const nextStageId = String(body.nextStageProgramId || "").trim();
      const requestedSeriesId = String(body.seriesId || body.pathwayId || "").trim() || null;
      const notes = String(body.notes || body.tutorComment || "").trim();
      const evidenceReference = String(body.evidenceReference || "").trim() || null;
      const completionDate = String(body.completionDate || nowIso).trim();

      if (!targetStageId) {
        return jsonResponse(400, { error: "stageProgramId is required." });
      }

      const actionType: TutorProgressionActionType =
        action === "correct_progression_stage"
          ? "ADMIN_CORRECTION"
          : action === "advance_to_next_stage"
          ? "ADVANCE_TO_NEXT_STAGE"
          : "MARK_STAGE_COMPLETED";

      const effectiveTargetId =
        action === "advance_to_next_stage" && nextStageId ? nextStageId : targetStageId;
      const targetScope = resolveProgramPathwayScope(effectiveTargetId, index);
      const resolvedScopeKey =
        targetScope?.kind === "series" ? targetScope.seriesProgram.id : effectiveTargetId;
      const existingSeriesState = existingSeriesProgressionMap[resolvedScopeKey];

      // Determine the current stage scoped strictly to this series/standalone unit
      const scopeStageIdSet = new Set<string>(
        targetScope?.kind === "series"
          ? targetScope.orderedStages.map((s) => s.id)
          : [effectiveTargetId]
      );
      const scopedCurrentStageId =
        existingSeriesState?.currentStageProgramId &&
        scopeStageIdSet.has(existingSeriesState.currentStageProgramId)
          ? existingSeriesState.currentStageProgramId
          : globalCurrentStageId && scopeStageIdSet.has(globalCurrentStageId)
          ? globalCurrentStageId
          : null;

      // If advancing to nextStageId while also marking current stageProgramId completed, validate step 1 first
      let validationCompletedIds = Array.from(completedStageSet);
      if (
        action === "advance_to_next_stage" &&
        nextStageId &&
        targetStageId !== nextStageId &&
        body.markCurrentCompleted !== false
      ) {
        const currentCheck = validateTutorStageTransition({
          allPrograms,
          enrolledRootProgramIds: Array.from(enrolledRootIds),
          selectedProgramIds: Array.from(selectedProgramSet),
          enrolledSeriesIds: Array.from(enrolledSeriesSet),
          assignedStageIds,
          completedStageIds: validationCompletedIds,
          priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
          optionalStageIds,
          currentStageId: scopedCurrentStageId,
          seriesId: requestedSeriesId,
          targetStageId,
          actionType: "MARK_STAGE_COMPLETED",
          actorRole,
        });
        if (!currentCheck.allowed) {
          return jsonResponse(400, {
            ok: false,
            code: currentCheck.code,
            error: currentCheck.reason,
          });
        }
        validationCompletedIds = Array.from(new Set([...validationCompletedIds, targetStageId]));
      }

      const transitionValidation = validateTutorStageTransition({
        allPrograms,
        enrolledRootProgramIds: Array.from(enrolledRootIds),
        selectedProgramIds: Array.from(selectedProgramSet),
        enrolledSeriesIds: Array.from(enrolledSeriesSet),
        assignedStageIds,
        completedStageIds: validationCompletedIds,
        priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
        optionalStageIds,
        currentStageId: scopedCurrentStageId,
        seriesId: requestedSeriesId,
        targetStageId: effectiveTargetId,
        actionType,
        actorRole,
      });

      if (!transitionValidation.allowed) {
        return jsonResponse(400, {
          ok: false,
          code: transitionValidation.code,
          error: transitionValidation.reason,
        });
      }

      const resolvedSeriesId =
        transitionValidation.targetSeriesId || resolvedScopeKey || targetStageId;
      const resolvedSeriesTitle =
        transitionValidation.targetSeriesTitle ||
        (targetScope?.kind === "series"
          ? targetScope.seriesProgram.title
          : index.byId.get(targetStageId)?.title || targetStageId);

      // Idempotent duplicate completion guard — prevent duplicate studentProgressionHistory docs
      const alreadyCompletedTarget = isDuplicateStageCompletion({
        stageProgramId: targetStageId,
        completedStageIds: Array.from(completedStageSet),
        seriesCompletedStageIds: existingSeriesState?.completedStageProgramIds,
      });

      if (
        action === "mark_stage_completed" &&
        alreadyCompletedTarget &&
        !body.autoAdvanceToNext
      ) {
        const evalExisting = evaluateStudentStageProgression({
          allPrograms,
          enrolledProgramIds: [resolvedSeriesId],
          assignedStageIds,
          completedStageIds: Array.from(completedStageSet),
          priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
          optionalStageIds,
          currentStageId: scopedCurrentStageId,
          seriesId: targetScope?.kind === "series" ? resolvedSeriesId : null,
          targetStageId,
        });

        return jsonResponse(200, {
          ok: true,
          alreadyCompleted: true,
          seriesId: resolvedSeriesId,
          seriesTitle: resolvedSeriesTitle,
          currentStageProgramId:
            evalExisting.currentStage?.id || scopedCurrentStageId || targetStageId,
          currentStageTitle: evalExisting.currentStage?.title || "",
          completedStageProgramIds: Array.from(completedStageSet),
          seriesProgression: existingSeriesProgressionMap,
          nextEligibleStage: evalExisting.nextEligibleStage
            ? {
                id: evalExisting.nextEligibleStage.id,
                title: evalExisting.nextEligibleStage.title,
              }
            : null,
        });
      }

      const targetProg = index.byId.get(targetStageId);
      const previousProg = scopedCurrentStageId
        ? index.byId.get(scopedCurrentStageId)
        : null;

      // Mark targetStageId completed in courseProgress when action is mark_stage_completed or advance_to_next_stage
      if (
        action === "mark_stage_completed" ||
        (action === "advance_to_next_stage" && body.markCurrentCompleted !== false)
      ) {
        completedStageSet.add(targetStageId);
        const progressDocId = `${studentId}_${targetStageId}`;
        await adminDb!
          .collection("courseProgress")
          .doc(progressDocId)
          .set(
            {
              studentId,
              studentName,
              programId: targetStageId,
              courseId: targetStageId,
              seriesId: targetScope?.kind === "series" ? resolvedSeriesId : null,
              programTitle: targetProg?.title || "",
              progress: 100,
              progressPercent: 100,
              selfProgress: 100,
              status: "COMPLETED",
              completedAt: completionDate,
              completedByUid: caller.uid,
              completedByName: caller.displayName,
              completedByRole: actorRole,
              tutorNotes: notes || null,
              evidenceReference,
              updatedAt: nowIso,
            },
            { merge: true }
          );
      }

      // Re-evaluate progression strictly within THIS series / standalone scope
      const evalAfter = evaluateStudentStageProgression({
        allPrograms,
        enrolledProgramIds: [resolvedSeriesId],
        assignedStageIds,
        completedStageIds: Array.from(completedStageSet),
        priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
        optionalStageIds,
        currentStageId:
          action === "advance_to_next_stage" && nextStageId
            ? nextStageId
            : action === "correct_progression_stage"
            ? targetStageId
            : scopedCurrentStageId,
        seriesId: targetScope?.kind === "series" ? resolvedSeriesId : null,
        targetStageId: effectiveTargetId,
      });

      const resolvedNewStage =
        action === "advance_to_next_stage" && nextStageId
          ? index.byId.get(nextStageId) || evalAfter.nextEligibleStage || evalAfter.currentStage
          : action === "correct_progression_stage"
          ? targetProg || evalAfter.currentStage
          : body.autoAdvanceToNext && evalAfter.nextEligibleStage
          ? evalAfter.nextEligibleStage
          : evalAfter.currentStage;

      const updatedAssignedStageIds = Array.from(
        new Set([
          ...assignedStageIds,
          targetStageId,
          ...(resolvedNewStage?.id ? [resolvedNewStage.id] : []),
        ])
      );

      // Update ONLY THIS series's entry in seriesProgression — sibling series remain 100% untouched!
      const seriesStageIds = evalAfter.orderedStages.map((s) => s.id);
      const seriesStageIdSet = new Set(seriesStageIds);
      const seriesCompletedIds = Array.from(completedStageSet).filter((id) =>
        seriesStageIdSet.has(id)
      );
      const seriesAssignedIds = Array.from(
        new Set([
          ...(existingSeriesState?.assignedStageProgramIds || []),
          ...seriesStageIds.filter((id) => updatedAssignedStageIds.includes(id)),
          targetStageId,
          ...(resolvedNewStage?.id && seriesStageIdSet.has(resolvedNewStage.id)
            ? [resolvedNewStage.id]
            : []),
        ])
      );

      const updatedSeriesProgressionMap: Record<string, SeriesProgressionStateRecord> = {
        ...existingSeriesProgressionMap,
        [resolvedSeriesId]: {
          seriesId: resolvedSeriesId,
          seriesTitle: resolvedSeriesTitle,
          scopeKind: evalAfter.scopeKind,
          progressionRule: evalAfter.progressionRule,
          currentStageProgramId: resolvedNewStage?.id || targetStageId,
          currentStageTitle: resolvedNewStage?.title || targetProg?.title || "",
          completedStageProgramIds: seriesCompletedIds,
          assignedStageProgramIds: seriesAssignedIds,
          updatedAt: nowIso,
        },
      };

      const updatedEnrolledSeriesIds = Array.from(
        new Set([
          ...Array.from(enrolledSeriesSet),
          ...(evalAfter.scopeKind === "series" ? [resolvedSeriesId] : []),
        ])
      );

      // Update ONLY academic stage pointers on the student document — NEVER financial fields
      const rawAcademicPatch: Record<string, unknown> = {
        currentStageProgramId: resolvedNewStage?.id || targetStageId,
        currentStageTitle: resolvedNewStage?.title || targetProg?.title || "",
        completedStageProgramIds: Array.from(completedStageSet),
        assignedStageProgramIds: updatedAssignedStageIds,
        enrolledSeriesIds: updatedEnrolledSeriesIds,
        seriesProgression: updatedSeriesProgressionMap,
        lastProgressionUpdatedAt: nowIso,
        lastProgressionUpdatedByUid: caller.uid,
        lastProgressionUpdatedByName: caller.displayName,
        updatedAt: nowIso,
      };

      assertZeroFinancialMutation(rawAcademicPatch, actorRole);
      const studentAcademicPatch = sanitizeTutorStudentUpdate(rawAcademicPatch, actorRole);

      await studentResolved.ref.set(studentAcademicPatch, { merge: true });

      // Ensure new current stage within THIS series has an active courseProgress entry if not already completed
      if (resolvedNewStage && !completedStageSet.has(resolvedNewStage.id)) {
        const nextProgressId = `${studentId}_${resolvedNewStage.id}`;
        const existingNextSnap = await adminDb!
          .collection("courseProgress")
          .doc(nextProgressId)
          .get();
        if (!existingNextSnap.exists) {
          await adminDb!.collection("courseProgress").doc(nextProgressId).set({
            studentId,
            studentName,
            programId: resolvedNewStage.id,
            courseId: resolvedNewStage.id,
            seriesId: evalAfter.scopeKind === "series" ? resolvedSeriesId : null,
            programTitle: resolvedNewStage.title,
            progress: 10,
            progressPercent: 10,
            selfProgress: 10,
            status: "CURRENT",
            startedAt: nowIso,
            unlockedByUid: caller.uid,
            unlockedByName: caller.displayName,
            updatedAt: nowIso,
          });
        }
      }

      // Record immutable progression history audit record
      const rootId =
        transitionValidation.targetRootProgramId ||
        evalAfter.rootProgramId ||
        getRootCategoryId(targetStageId, index);
      const rootProg = rootId ? index.byId.get(rootId) : null;

      const historyRef = adminDb!.collection("studentProgressionHistory").doc();
      const historyRecord: StudentProgressionHistoryRecord = {
        id: historyRef.id,
        studentId,
        studentName,
        studentSourceCollection: studentResolved.collectionName,
        schoolId: studentData.schoolId ? String(studentData.schoolId) : null,
        parentId: studentData.parentId ? String(studentData.parentId) : null,
        rootProgramId: rootId || targetStageId,
        rootProgramName: rootProg?.title || targetProg?.title || "",
        seriesId: evalAfter.scopeKind === "series" ? resolvedSeriesId : null,
        seriesTitle: resolvedSeriesTitle,
        previousStageId: previousProg?.id || scopedCurrentStageId || null,
        previousStageName: previousProg?.title || null,
        newStageId: resolvedNewStage?.id || targetStageId,
        newStageName: resolvedNewStage?.title || targetProg?.title || "",
        actionType,
        completionDate,
        tutorId: caller.uid,
        tutorName: caller.displayName,
        actorRole,
        notes:
          notes ||
          (actionType === "MARK_STAGE_COMPLETED"
            ? `Marked "${targetProg?.title || targetStageId}" as completed in "${resolvedSeriesTitle}".`
            : actionType === "ADVANCE_TO_NEXT_STAGE"
            ? `Advanced learner to "${resolvedNewStage?.title || targetStageId}" in "${resolvedSeriesTitle}".`
            : `Updated stage progression to "${resolvedNewStage?.title || targetStageId}" in "${resolvedSeriesTitle}".`),
        evidenceReference,
        createdAt: nowIso,
      };

      await historyRef.set(historyRecord);

      return jsonResponse(200, {
        ok: true,
        alreadyCompleted: false,
        seriesId: resolvedSeriesId,
        seriesTitle: resolvedSeriesTitle,
        historyRecord,
        currentStageProgramId: studentAcademicPatch.currentStageProgramId,
        currentStageTitle: studentAcademicPatch.currentStageTitle,
        completedStageProgramIds: studentAcademicPatch.completedStageProgramIds,
        seriesProgression: updatedSeriesProgressionMap,
        nextEligibleStage: evalAfter.nextEligibleStage
          ? {
              id: evalAfter.nextEligibleStage.id,
              title: evalAfter.nextEligibleStage.title,
            }
          : null,
      });
    }

    if (action === "update_pathway_stages") {
      const requestedStageIds: string[] = Array.isArray(body.assignedStageProgramIds)
        ? body.assignedStageProgramIds.map(String).filter(Boolean)
        : [];
      const progressionMode =
        body.progressionMode === "flexible" ? "flexible" : "sequential";
      const notes = String(body.notes || "").trim();

      // Verify all requested stages belong to an enrolled pathway/root for tutors
      for (const sid of requestedStageIds) {
        const check = validateTutorStageTransition({
          allPrograms,
          enrolledRootProgramIds: Array.from(enrolledRootIds),
          selectedProgramIds: Array.from(selectedProgramSet),
          enrolledSeriesIds: Array.from(enrolledSeriesSet),
          assignedStageIds,
          completedStageIds: Array.from(completedStageSet),
          priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
          optionalStageIds,
          currentStageId: globalCurrentStageId,
          targetStageId: sid,
          actionType: "ASSIGN_STAGE",
          actorRole,
        });
        if (
          !check.allowed &&
          (check.code === "REQUIRES_ADMIN_ENROLLMENT" ||
            check.code === "INVALID_STAGE_CONTAINER" ||
            check.code === "STAGE_NOT_FOUND")
        ) {
          return jsonResponse(400, {
            ok: false,
            code: check.code,
            error: check.reason,
          });
        }
      }

      const partitioned = partitionProgramsIntoPathways(
        requestedStageIds.length > 0 ? requestedStageIds : Array.from(selectedProgramSet),
        index
      );
      const nextSeriesProgressionMap: Record<string, SeriesProgressionStateRecord> = {
        ...existingSeriesProgressionMap,
      };

      for (const sp of partitioned.seriesPathways) {
        const existingEntry = nextSeriesProgressionMap[sp.seriesId];
        const seriesEval = evaluateStudentStageProgression({
          allPrograms,
          enrolledProgramIds: [sp.seriesId],
          assignedStageIds: sp.stages.map((s) => s.id),
          completedStageIds: Array.from(completedStageSet),
          priorLearningApprovedIds: Array.from(priorLearningApprovedSet),
          optionalStageIds,
          currentStageId: existingEntry?.currentStageProgramId || null,
          seriesId: sp.seriesId,
        });
        const spStageSet = new Set(seriesEval.orderedStages.map((s) => s.id));
        nextSeriesProgressionMap[sp.seriesId] = {
          seriesId: sp.seriesId,
          seriesTitle: sp.seriesProgram.title,
          scopeKind: "series",
          progressionRule: seriesEval.progressionRule,
          currentStageProgramId: seriesEval.currentStage?.id || sp.stages[0]?.id || null,
          currentStageTitle: seriesEval.currentStage?.title || sp.stages[0]?.title || null,
          completedStageProgramIds: Array.from(completedStageSet).filter((id) =>
            spStageSet.has(id)
          ),
          assignedStageProgramIds: sp.stages.map((s) => s.id),
          updatedAt: nowIso,
        };
      }

      const firstSeriesEval = partitioned.seriesPathways[0]
        ? nextSeriesProgressionMap[partitioned.seriesPathways[0].seriesId]
        : null;
      const resolvedCurrentId =
        firstSeriesEval?.currentStageProgramId ||
        requestedStageIds[0] ||
        globalCurrentStageId;
      const resolvedCurrentTitle =
        firstSeriesEval?.currentStageTitle ||
        (resolvedCurrentId ? index.byId.get(resolvedCurrentId)?.title || "" : "");

      const rawAcademicPatch: Record<string, unknown> = {
        assignedStageProgramIds: requestedStageIds,
        enrolledSeriesIds: Array.from(
          new Set([...Array.from(enrolledSeriesSet), ...partitioned.enrolledSeriesIds])
        ),
        seriesProgression: nextSeriesProgressionMap,
        currentStageProgramId: resolvedCurrentId,
        currentStageTitle: resolvedCurrentTitle,
        lastProgressionUpdatedAt: nowIso,
        lastProgressionUpdatedByUid: caller.uid,
        lastProgressionUpdatedByName: caller.displayName,
        updatedAt: nowIso,
      };
      if (actorRole === "admin") {
        rawAcademicPatch.progressionMode = progressionMode;
        rawAcademicPatch.pathwayNotes = notes;
        rawAcademicPatch.pathwayConfiguredByUid = caller.uid;
        rawAcademicPatch.pathwayConfiguredByRole = actorRole;
        rawAcademicPatch.pathwayUpdatedAt = nowIso;
      }

      assertZeroFinancialMutation(rawAcademicPatch, actorRole);
      const studentAcademicPatch = sanitizeTutorStudentUpdate(rawAcademicPatch, actorRole);

      await studentResolved.ref.set(studentAcademicPatch, { merge: true });

      const rootId = resolvedCurrentId ? getRootCategoryId(resolvedCurrentId, index) : "";
      const historyRef = adminDb!.collection("studentProgressionHistory").doc();
      const historyRecord: StudentProgressionHistoryRecord = {
        id: historyRef.id,
        studentId,
        studentName,
        studentSourceCollection: studentResolved.collectionName,
        schoolId: studentData.schoolId ? String(studentData.schoolId) : null,
        parentId: studentData.parentId ? String(studentData.parentId) : null,
        rootProgramId: rootId || resolvedCurrentId,
        rootProgramName: (rootId ? index.byId.get(rootId)?.title : "") || "",
        seriesId: partitioned.seriesPathways[0]?.seriesId || null,
        seriesTitle: partitioned.seriesPathways[0]?.seriesProgram.title || null,
        previousStageId: globalCurrentStageId || null,
        previousStageName: globalCurrentStageId
          ? index.byId.get(globalCurrentStageId)?.title || null
          : null,
        newStageId: resolvedCurrentId,
        newStageName: resolvedCurrentTitle,
        actionType: "ASSIGN_STAGE",
        completionDate: null,
        tutorId: caller.uid,
        tutorName: caller.displayName,
        actorRole,
        notes:
          notes ||
          `Configured ${requestedStageIds.length} stage(s) across ${partitioned.seriesPathways.length} series.`,
        evidenceReference: null,
        createdAt: nowIso,
      };
      await historyRef.set(historyRecord);

      return jsonResponse(200, {
        ok: true,
        historyRecord,
        currentStageProgramId: studentAcademicPatch.currentStageProgramId,
        currentStageTitle: studentAcademicPatch.currentStageTitle,
        seriesProgression: nextSeriesProgressionMap,
        enrolledSeriesIds: studentAcademicPatch.enrolledSeriesIds,
      });
    }

    return jsonResponse(400, { error: `Unsupported action: ${action}` });
  } catch (err: any) {
    console.error("[tutor-progression] error:", err);
    return jsonResponse(400, {
      ok: false,
      error: err?.message || "Failed to process tutor progression request.",
    });
  }
};
