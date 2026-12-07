import { Handler } from "@netlify/functions";
import { adminAuth, adminDb } from "../../api/_lib/firebase-admin";
import {
  assertZeroFinancialMutation,
  evaluateStudentStageProgression,
  sanitizeTutorStudentUpdate,
  validateTutorStageTransition,
  verifyTutorAssignedToStudent,
  type StudentProgressionHistoryRecord,
  type TutorProgressionActionType,
} from "../../api/_lib/tutor-progression-core";
import {
  getRootCategoryId,
  buildProgramHierarchyIndex,
  normalizeProgramRecord,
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

export const handler: Handler = async (event) => {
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

    // Read-only progression history retrieval (allowed for admin, assigned tutor, or the student/parent owner)
    if (action === "get_progression_history") {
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

      if (!caller.isAdmin && !isStudentOwner) {
        if (!caller.isTutor) {
          return jsonResponse(403, { error: "Unauthorized to view progression history." });
        }
        const assignmentCheck = verifyTutorAssignedToStudent({
          tutorUid: caller.uid,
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

    // Mutating actions require admin or assigned tutor
    if (!caller.isTutor && !caller.isAdmin) {
      return jsonResponse(403, {
        error: "Only authorized tutors or administrators can manage programme progression.",
      });
    }

    const actorRole: "tutor" | "admin" = caller.isAdmin ? "admin" : "tutor";

    // Block any financial field in the request body for tutors
    assertZeroFinancialMutation(body, actorRole);

    if (!caller.isAdmin) {
      const assignmentCheck = verifyTutorAssignedToStudent({
        tutorUid: caller.uid,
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

    const allPrograms = await loadAllProgramRecords();
    const index = buildProgramHierarchyIndex(allPrograms);

    // Gather existing completed stages from courseProgress + student doc
    const progressSnap = await adminDb!
      .collection("courseProgress")
      .where("studentId", "==", studentId)
      .get();

    const completedStageSet = new Set<string>(
      Array.isArray(studentData.completedStageProgramIds)
        ? studentData.completedStageProgramIds.map(String)
        : []
    );
    progressSnap.docs.forEach((d) => {
      const p = d.data() || {};
      const status = String(p.status || "").toLowerCase();
      if (status === "completed" || Number(p.progressPercent || 0) >= 100) {
        const pid = String(p.programId || p.courseId || "").trim();
        if (pid) completedStageSet.add(pid);
      }
    });

    // Gather enrolled root programme IDs (commercial enrolment scope)
    const enrolledRootIds = new Set<string>();
    const rawEnrolledCandidates = [
      studentData.enrolledProgramId,
      studentData.programId,
      ...(Array.isArray(studentData.enrolledProgramIds) ? studentData.enrolledProgramIds : []),
      ...(Array.isArray(studentData.selectedPrograms)
        ? studentData.selectedPrograms.map((p: any) =>
            typeof p === "string" ? p : p?.programId || p?.id
          )
        : []),
    ]
      .map((v) => String(v || "").trim())
      .filter(Boolean);

    for (const cid of rawEnrolledCandidates) {
      const rootId = getRootCategoryId(cid, index);
      if (rootId) enrolledRootIds.add(rootId);
    }

    // Also inspect programmeEnrollments for this student
    const enrollmentSnap = await adminDb!
      .collection("programmeEnrollments")
      .where("studentId", "==", studentId)
      .get();
    enrollmentSnap.docs.forEach((d) => {
      const e = d.data() || {};
      const status = String(e.status || "").toUpperCase();
      if (status !== "CANCELLED" && status !== "ARCHIVED") {
        const pid = String(e.programmeId || e.programId || "").trim();
        if (pid) {
          const r = getRootCategoryId(pid, index);
          if (r) enrolledRootIds.add(r);
        }
      }
    });

    const assignedStageIds: string[] = Array.isArray(studentData.assignedStageProgramIds)
      ? studentData.assignedStageProgramIds.map(String).filter(Boolean)
      : [];
    const currentStageId = String(
      studentData.currentStageProgramId ||
        studentData.programId ||
        assignedStageIds[0] ||
        ""
    ).trim();

    const nowIso = new Date().toISOString();

    if (action === "mark_stage_completed" || action === "advance_to_next_stage" || action === "correct_progression_stage") {
      const targetStageId = String(body.stageProgramId || body.targetStageId || "").trim();
      const nextStageId = String(body.nextStageProgramId || "").trim();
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

      const transitionValidation = validateTutorStageTransition({
        allPrograms,
        enrolledRootProgramIds: Array.from(enrolledRootIds),
        assignedStageIds,
        completedStageIds: Array.from(completedStageSet),
        currentStageId,
        targetStageId: action === "advance_to_next_stage" && nextStageId ? nextStageId : targetStageId,
        actionType,
        actorRole,
        progressionRuleOverride:
          studentData.progressionMode === "flexible" || studentData.progressionMode === "sequential"
            ? studentData.progressionMode
            : null,
      });

      if (!transitionValidation.allowed) {
        return jsonResponse(400, {
          ok: false,
          code: transitionValidation.code,
          error: transitionValidation.message,
        });
      }

      const targetProg = index.byId.get(targetStageId);
      const previousProg = currentStageId ? index.byId.get(currentStageId) : null;

      // Mark targetStageId completed in courseProgress when action is mark_stage_completed or advance_to_next_stage
      if (action === "mark_stage_completed" || (action === "advance_to_next_stage" && body.markCurrentCompleted !== false)) {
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
              programTitle: targetProg?.title || "",
              progressPercent: 100,
              status: "completed",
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

      // Re-evaluate student stage progression to determine next stage
      const evalAfter = evaluateStudentStageProgression({
        allPrograms,
        enrolledProgramIds: Array.from(enrolledRootIds),
        assignedStageIds,
        completedStageIds: Array.from(completedStageSet),
        currentStageId:
          action === "advance_to_next_stage" && nextStageId
            ? nextStageId
            : action === "correct_progression_stage"
            ? targetStageId
            : currentStageId,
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

      // Update ONLY academic stage pointers on the student document — NEVER financial fields
      const studentAcademicPatch = sanitizeTutorStudentUpdate(
        {
          currentStageProgramId: resolvedNewStage?.id || targetStageId,
          currentStageTitle: resolvedNewStage?.title || targetProg?.title || "",
          completedStageProgramIds: Array.from(completedStageSet),
          assignedStageProgramIds: updatedAssignedStageIds,
          lastProgressionUpdatedAt: nowIso,
          lastProgressionUpdatedByUid: caller.uid,
          lastProgressionUpdatedByName: caller.displayName,
        },
        actorRole
      );

      await studentResolved.ref.set(studentAcademicPatch, { merge: true });

      // Ensure new current stage has an active courseProgress entry if not already completed
      if (resolvedNewStage && !completedStageSet.has(resolvedNewStage.id)) {
        const nextProgressId = `${studentId}_${resolvedNewStage.id}`;
        const existingNextSnap = await adminDb!.collection("courseProgress").doc(nextProgressId).get();
        if (!existingNextSnap.exists) {
          await adminDb!.collection("courseProgress").doc(nextProgressId).set({
            studentId,
            studentName,
            programId: resolvedNewStage.id,
            courseId: resolvedNewStage.id,
            programTitle: resolvedNewStage.title,
            progressPercent: 10,
            status: "in_progress",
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
        previousStageId: previousProg?.id || currentStageId || null,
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
            ? `Marked "${targetProg?.title || targetStageId}" as completed.`
            : actionType === "ADVANCE_TO_NEXT_STAGE"
            ? `Advanced learner to "${resolvedNewStage?.title || targetStageId}".`
            : `Updated stage progression to "${resolvedNewStage?.title || targetStageId}".`),
        evidenceReference,
        createdAt: nowIso,
      };

      await historyRef.set(historyRecord);

      return jsonResponse(200, {
        ok: true,
        historyRecord,
        currentStageProgramId: studentAcademicPatch.currentStageProgramId,
        currentStageTitle: studentAcademicPatch.currentStageTitle,
        completedStageProgramIds: studentAcademicPatch.completedStageProgramIds,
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

      // Verify all requested stages belong to an enrolled root programme for tutors
      for (const sid of requestedStageIds) {
        const check = validateTutorStageTransition({
          allPrograms,
          enrolledRootProgramIds: Array.from(enrolledRootIds),
          assignedStageIds,
          completedStageIds: Array.from(completedStageSet),
          currentStageId,
          targetStageId: sid,
          actionType: "ASSIGN_STAGE",
          actorRole,
          progressionRuleOverride: "flexible",
        });
        if (!check.allowed && check.code === "REQUIRES_ADMIN_ENROLLMENT") {
          return jsonResponse(400, {
            ok: false,
            code: check.code,
            error: check.message,
          });
        }
      }

      const evalAfter = evaluateStudentStageProgression({
        allPrograms,
        enrolledProgramIds: Array.from(enrolledRootIds),
        assignedStageIds: requestedStageIds,
        completedStageIds: Array.from(completedStageSet),
        currentStageId,
        progressionRuleOverride: progressionMode,
      });

      const resolvedCurrent =
        evalAfter.currentStage ||
        (requestedStageIds[0] ? index.byId.get(requestedStageIds[0]) || null : null);

      const studentAcademicPatch = sanitizeTutorStudentUpdate(
        {
          assignedStageProgramIds: requestedStageIds,
          progressionMode,
          currentStageProgramId: resolvedCurrent?.id || currentStageId,
          currentStageTitle: resolvedCurrent?.title || "",
          pathwayNotes: notes,
          pathwayConfiguredByUid: caller.uid,
          pathwayConfiguredByRole: actorRole,
          pathwayUpdatedAt: nowIso,
        },
        actorRole
      );

      await studentResolved.ref.set(studentAcademicPatch, { merge: true });

      const historyRef = adminDb!.collection("studentProgressionHistory").doc();
      const historyRecord: StudentProgressionHistoryRecord = {
        id: historyRef.id,
        studentId,
        studentName,
        studentSourceCollection: studentResolved.collectionName,
        schoolId: studentData.schoolId ? String(studentData.schoolId) : null,
        parentId: studentData.parentId ? String(studentData.parentId) : null,
        rootProgramId: evalAfter.rootProgramId || currentStageId,
        rootProgramName: evalAfter.rootProgramName || "",
        previousStageId: currentStageId || null,
        previousStageName: currentStageId ? index.byId.get(currentStageId)?.title || null : null,
        newStageId: resolvedCurrent?.id || currentStageId,
        newStageName: resolvedCurrent?.title || "",
        actionType: "ASSIGN_STAGE",
        completionDate: null,
        tutorId: caller.uid,
        tutorName: caller.displayName,
        actorRole,
        notes:
          notes ||
          `Configured ${requestedStageIds.length} stage(s) in ${progressionMode} mode.`,
        evidenceReference: null,
        createdAt: nowIso,
      };
      await historyRef.set(historyRecord);

      return jsonResponse(200, {
        ok: true,
        historyRecord,
        currentStageProgramId: studentAcademicPatch.currentStageProgramId,
        currentStageTitle: studentAcademicPatch.currentStageTitle,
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
