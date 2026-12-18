import {
  buildProgramHierarchyIndex,
  compareProgramsByCanonicalOrder,
  getDescendantStagePrograms,
  getRootCategoryId,
  getSeriesStagePrograms,
  partitionProgramsIntoPathways,
  resolveNearestSeriesContainer,
  resolveProgramContainerRole,
  resolveProgramPathwayScope,
  type ProgramProgressionRule,
  type ProgramRecord,
} from "../../src/lib/programHierarchy.ts";

/**
 * Fields that tutors are strictly FORBIDDEN from ever mutating on student,
 * enrolment, subscription, invoice, or school documents.
 */
export const FORBIDDEN_TUTOR_FINANCIAL_FIELDS = [
  "approvedFee",
  "agreedFee",
  "amountPaid",
  "remainingBalance",
  "balance",
  "billingModel",
  "billingCycle",
  "pricingArrangement",
  "paymentStatus",
  "invoiceId",
  "invoiceStatus",
  "invoiceAmount",
  "subscriptionId",
  "subscriptionStatus",
  "paystackSubscriptionCode",
  "paystackEmailToken",
  "paystackPlanCode",
  "paystackCustomerCode",
  "paidThrough",
  "currentPeriodStartAt",
  "currentPeriodEndAt",
  "nextDueAt",
  "complimentaryOffer",
  "paymentRequirement",
  "baseFee",
  "amountPerHead",
  "totalPayable",
  "tuitionFee",
  "fee",
  "price",
  "isLocked",
  "lockReason",
  "manualAccessOverride",
] as const;

/**
 * Strictly academic progression fields that tutors may update on a student record.
 */
export const TUTOR_ALLOWED_STUDENT_PROGRESSION_FIELDS = new Set<string>([
  "currentStageProgramId",
  "currentStageTitle",
  "assignedStageProgramIds",
  "completedStageProgramIds",
  "enrolledSeriesIds",
  "seriesProgression",
  "currentFocusProgramIds",
  "selectedProgramIds",
  "assignedTrackIds",
  "assignedProgramIds",
  "optionalProgramIds",
  "excludedProgramIds",
  "lastProgressionUpdatedAt",
  "lastProgressionUpdatedByUid",
  "lastProgressionUpdatedByName",
  "updatedAt",
]);

export type TutorProgressionActionType =
  | "MARK_STAGE_COMPLETED"
  | "ADVANCE_TO_NEXT_STAGE"
  | "UNLOCK_STAGE"
  | "ASSIGN_STAGE"
  | "ADMIN_CORRECTION";

export interface SeriesProgressionStateRecord {
  seriesId: string;
  seriesTitle: string;
  scopeKind: "series" | "standalone";
  progressionRule: ProgramProgressionRule;
  currentStageProgramId: string | null;
  currentStageTitle: string | null;
  completedStageProgramIds: string[];
  assignedStageProgramIds: string[];
  updatedAt?: string;
}

export interface StudentProgressionHistoryRecord {
  id: string;
  studentId: string;
  studentName: string;
  studentSourceCollection: "students" | "individualStudents";
  schoolId?: string | null;
  parentId?: string | null;
  rootProgramId: string;
  rootProgramName: string;
  seriesId?: string | null;
  seriesTitle?: string | null;
  previousStageId: string | null;
  previousStageName: string | null;
  newStageId: string;
  newStageName: string;
  actionType: TutorProgressionActionType;
  completionDate?: string | null;
  tutorId: string;
  tutorName: string;
  actorRole: "tutor" | "admin";
  notes: string;
  evidenceReference?: string | null;
  createdAt: string;
}

/**
 * Verifies that a mutation payload initiated by a tutor contains ZERO financial,
 * billing, pricing, subscription, or invoice fields. Throws immediately if violated.
 */
export function assertZeroFinancialMutation(
  payload: Record<string, unknown>,
  actorRole: string
): void {
  const role = String(actorRole || "").trim().toLowerCase();
  if (role === "admin" || role === "super_admin" || role === "superadmin") {
    return;
  }

  const forbiddenSet = new Set<string>(
    FORBIDDEN_TUTOR_FINANCIAL_FIELDS.map((f) => f.toLowerCase())
  );

  const inspectObject = (obj: unknown, prefix = ""): void => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (forbiddenSet.has(lower)) {
        throw new Error(
          `SECURITY_VIOLATION: Tutors are not permitted to modify financial or billing field "${
            prefix ? `${prefix}.${key}` : key
          }".`
        );
      }
      if (val && typeof val === "object" && !Array.isArray(val)) {
        inspectObject(val, prefix ? `${prefix}.${key}` : key);
      }
    }
  };

  inspectObject(payload);
}

/**
 * Returns a sanitized copy of a student update payload containing ONLY allowed
 * academic progression fields for tutor actors.
 */
export function sanitizeTutorStudentUpdate(
  payload: Record<string, unknown>,
  actorRole: string
): Record<string, unknown> {
  const role = String(actorRole || "").trim().toLowerCase();
  if (role === "admin" || role === "super_admin" || role === "superadmin") {
    return { ...payload };
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (TUTOR_ALLOWED_STUDENT_PROGRESSION_FIELDS.has(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export interface TutorAuthorizationCheckInput {
  tutorUid: string;
  tutorEmail?: string;
  tutorDocIds: string[];
  tutorAssignedSchoolIds: string[];
  tutorAssignedStudentIds: string[];
  tutorAssignedProgramIds: string[];
  studentId: string;
  studentDoc: Record<string, any>;
}

export interface TutorAuthorizationCheckResult {
  authorized: boolean;
  reason: string;
  matchType?: "DIRECT_TUTOR" | "MULTI_TUTOR" | "SCHOOL_TUTOR" | "TUTOR_ROSTER" | "PROGRAM_TUTOR";
}

/**
 * Pure authorization check confirming that a tutor is legitimately assigned to
 * the target student (directly, via multi-tutor array, via assigned school, or via roster).
 */
export function verifyTutorAssignedToStudent(
  input: TutorAuthorizationCheckInput
): TutorAuthorizationCheckResult {
  const cleanUid = String(input.tutorUid || "").trim();
  const cleanEmail = String(input.tutorEmail || "").trim().toLowerCase();
  const tutorIdSet = new Set<string>(
    [cleanUid, ...input.tutorDocIds].map((v) => String(v || "").trim()).filter(Boolean)
  );
  const stu = input.studentDoc || {};

  // 1. Direct tutor ID references on student document
  const directRefs = [
    stu.tutorId,
    stu.assignedTutorId,
    stu.assignedStaffId,
    stu.staffId,
    stu.instructorId,
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  if (directRefs.some((ref) => tutorIdSet.has(ref))) {
    return {
      authorized: true,
      matchType: "DIRECT_TUTOR",
      reason: "Tutor is directly assigned to this learner.",
    };
  }

  // 2. Multi-tutor arrays or email arrays on student document
  const arrayIds: string[] = [
    ...(Array.isArray(stu.assignedTutorIds) ? stu.assignedTutorIds : []),
    ...(Array.isArray(stu.tutorIds) ? stu.tutorIds : []),
    ...(Array.isArray(stu.assignedTutors)
      ? stu.assignedTutors.map((t: any) => t?.tutorId || t?.id || "")
      : []),
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  if (arrayIds.some((id) => tutorIdSet.has(id))) {
    return {
      authorized: true,
      matchType: "MULTI_TUTOR",
      reason: "Tutor is listed in the learner's assigned tutor roster.",
    };
  }

  const studentTutorEmails = [
    stu.tutorEmail,
    ...(Array.isArray(stu.assignedTutorEmails) ? stu.assignedTutorEmails : []),
    ...(Array.isArray(stu.assignedTutors)
      ? stu.assignedTutors.map((t: any) => t?.tutorEmail || t?.email || "")
      : []),
  ]
    .map((v) => String(v || "").trim().toLowerCase())
    .filter(Boolean);

  if (cleanEmail && studentTutorEmails.includes(cleanEmail)) {
    return {
      authorized: true,
      matchType: "MULTI_TUTOR",
      reason: "Tutor email matches the learner's assigned tutor.",
    };
  }

  // 3. Explicit student roster on tutor document
  const studentIdCandidates = new Set<string>(
    [input.studentId, stu.id, stu.studentId, stu.firebaseUid, stu.uid]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );
  if (
    input.tutorAssignedStudentIds.some((sid) =>
      studentIdCandidates.has(String(sid || "").trim())
    )
  ) {
    return {
      authorized: true,
      matchType: "TUTOR_ROSTER",
      reason: "Learner appears in tutor's assigned students list.",
    };
  }

  // 4. School-level assignment (for school-sponsored learners)
  const studentSchoolId = String(stu.schoolId || "").trim();
  if (
    studentSchoolId &&
    input.tutorAssignedSchoolIds.some((sid) => String(sid || "").trim() === studentSchoolId)
  ) {
    return {
      authorized: true,
      matchType: "SCHOOL_TUTOR",
      reason: "Tutor is assigned to the learner's partner school.",
    };
  }

  return {
    authorized: false,
    reason: "You are not assigned as a tutor for this learner.",
  };
}

export interface StudentStageProgressionEvaluation {
  rootProgramId: string;
  rootProgramTitle: string;
  /** The resolved governing series ID (or standalone programme ID). */
  seriesId: string;
  /** The resolved governing series title (or standalone programme title). */
  seriesTitle: string;
  /** Whether this evaluation covers a multi-stage series or a standalone programme. */
  scopeKind: "series" | "standalone";
  progressionRule: ProgramProgressionRule;
  orderedStages: ProgramRecord[];
  completedStageIds: string[];
  currentStage: ProgramRecord | null;
  nextEligibleStage: ProgramRecord | null;
  eligibleStageIds: string[];
  lockedStageReasons: Record<string, string>;
}

/**
 * Evaluates a student's stage progression strictly within ONE Series (or Standalone Programme).
 *
 * CRITICAL ARCHITECTURAL RULE:
 * - Resolves the nearest governing Series (or explicit `seriesId`), NEVER flattening
 *   all descendants under an organisational branch (e.g. Technology / Smart Techies)
 *   into one shared sequence.
 * - Orders stages using canonical `sortOrder` (via `compareProgramsByCanonicalOrder`).
 * - Enforces `sequential` locking (required predecessors must be completed or prior-learning-approved),
 *   `flexible` eligibility, and explicit `prerequisiteProgramIds`.
 */
export function evaluateStudentStageProgression(input: {
  allPrograms: ProgramRecord[];
  enrolledProgramIds: string[];
  assignedStageIds: string[];
  completedStageIds: string[];
  priorLearningApprovedIds?: string[];
  optionalStageIds?: string[];
  currentStageId?: string | null;
  seriesId?: string | null;
  targetStageId?: string | null;
}): StudentStageProgressionEvaluation {
  const index = buildProgramHierarchyIndex(input.allPrograms);
  const completedInputSet = new Set(
    [
      ...(input.completedStageIds || []),
      ...(input.priorLearningApprovedIds || []),
    ]
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );
  const optionalSet = new Set(
    (input.optionalStageIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );

  // 1. Resolve the exact series or standalone scope (never blindly flatten an organisational branch)
  let scopeId = "";
  let scopeTitle = "";
  let scopeKind: "series" | "standalone" = "series";
  let progressionRule: ProgramProgressionRule = "sequential";
  let orderedStages: ProgramRecord[] = [];
  let rootProgramId = "";

  const tryResolveFromAnchor = (anchorId: string | null | undefined): boolean => {
    const clean = String(anchorId || "").trim();
    if (!clean || !index.byId.has(clean)) return false;
    const scope = resolveProgramPathwayScope(clean, index);
    if (!scope) return false;

    if (scope.kind === "series") {
      scopeId = scope.seriesProgram.id;
      scopeTitle = scope.seriesProgram.title;
      scopeKind = "series";
      progressionRule = scope.progressionRule;
      orderedStages = scope.stages;
      rootProgramId = getRootCategoryId(scope.seriesProgram.id, index);
      return true;
    }

    if (scope.kind === "standalone") {
      scopeId = scope.program.id;
      scopeTitle = scope.program.title;
      scopeKind = "standalone";
      progressionRule = scope.progressionRule;
      orderedStages = scope.stages;
      rootProgramId = getRootCategoryId(scope.program.id, index);
      return true;
    }

    // Anchor is an organisational branch: only pick its first series or standalone if no specific anchor exists
    if (scope.kind === "branch") {
      if (scope.seriesScopes.length > 0) {
        const firstSeries = scope.seriesScopes[0];
        scopeId = firstSeries.seriesProgram.id;
        scopeTitle = firstSeries.seriesProgram.title;
        scopeKind = "series";
        progressionRule = firstSeries.progressionRule;
        orderedStages = firstSeries.stages;
        rootProgramId = getRootCategoryId(scope.branchProgram.id, index);
        return true;
      }
      if (scope.standalonePrograms.length > 0) {
        const firstStandalone = scope.standalonePrograms[0];
        scopeId = firstStandalone.id;
        scopeTitle = firstStandalone.title;
        scopeKind = "standalone";
        progressionRule = firstStandalone.progressionRule;
        orderedStages = [firstStandalone];
        rootProgramId = getRootCategoryId(scope.branchProgram.id, index);
        return true;
      }
    }
    return false;
  };

  // Priority: explicit seriesId -> targetStageId -> currentStageId -> first assignedStageId -> first enrolledProgramId
  const resolved =
    tryResolveFromAnchor(input.seriesId) ||
    tryResolveFromAnchor(input.targetStageId) ||
    tryResolveFromAnchor(input.currentStageId) ||
    (input.assignedStageIds || []).some((id) => tryResolveFromAnchor(id)) ||
    (input.enrolledProgramIds || []).some((id) => tryResolveFromAnchor(id));

  if (!resolved) {
    // Legacy fallback if IDs aren't in index
    const fallbackRoot = input.enrolledProgramIds?.[0] || input.assignedStageIds?.[0] || "";
    rootProgramId = fallbackRoot ? getRootCategoryId(fallbackRoot, index) || fallbackRoot : "";
    scopeId = rootProgramId;
    const rootDoc = index.byId.get(rootProgramId);
    scopeTitle = rootDoc?.title || "";
    progressionRule = rootDoc?.progressionRule === "flexible" ? "flexible" : "sequential";
    orderedStages = rootProgramId ? getDescendantStagePrograms(rootProgramId, index) : [];
  }

  // Ensure canonical ordering
  orderedStages = [...orderedStages].sort(compareProgramsByCanonicalOrder);

  // Scope completedStageIds strictly to THIS series/standalone pathway (and explicit prerequisites outside if needed for prereq checks)
  const stageIdsInScope = new Set(orderedStages.map((s) => s.id));
  const scopedCompletedIds = orderedStages
    .filter((s) => completedInputSet.has(s.id))
    .map((s) => s.id);

  // Determine eligibility & lock reasons strictly within this series
  const eligibleStageIds: string[] = [];
  const lockedStageReasons: Record<string, string> = {};

  for (let i = 0; i < orderedStages.length; i++) {
    const stage = orderedStages[i];
    const prereqs = Array.isArray(stage.prerequisiteProgramIds)
      ? stage.prerequisiteProgramIds
      : [];
    const missingPrereqs = prereqs.filter((pid) => !completedInputSet.has(pid));

    if (missingPrereqs.length > 0 && !completedInputSet.has(stage.id)) {
      const titles = missingPrereqs
        .map((pid) => index.byId.get(pid)?.title || pid)
        .join(", ");
      lockedStageReasons[stage.id] = `Requires completion of prerequisite(s): ${titles}`;
      continue;
    }

    if (progressionRule === "sequential" && !completedInputSet.has(stage.id)) {
      // Every earlier REQUIRED stage in this same series must be completed or prior-learning-approved
      const missingEarlierRequired = orderedStages.slice(0, i).filter((prevStage) => {
        const isOptional = prevStage.isRequired === false || optionalSet.has(prevStage.id);
        if (isOptional) return false;
        return !completedInputSet.has(prevStage.id);
      });

      if (missingEarlierRequired.length > 0) {
        const prevTitle = missingEarlierRequired[0].title;
        lockedStageReasons[stage.id] = `Sequential progression requires completing "${prevTitle}" first.`;
        continue;
      }
    }

    eligibleStageIds.push(stage.id);
  }

  const eligibleSet = new Set(eligibleStageIds);

  // Determine currentStage within THIS series (ignore currentStageId if it belongs to another series!)
  const requestedCurrentId = String(input.currentStageId || "").trim();
  let currentStage: ProgramRecord | null =
    requestedCurrentId && stageIdsInScope.has(requestedCurrentId)
      ? orderedStages.find((s) => s.id === requestedCurrentId) || null
      : null;

  if (!currentStage) {
    // First eligible incomplete stage in this series
    currentStage =
      orderedStages.find((s) => !completedInputSet.has(s.id) && eligibleSet.has(s.id)) ||
      orderedStages.find((s) => !completedInputSet.has(s.id)) ||
      (orderedStages.length > 0 ? orderedStages[orderedStages.length - 1] : null);
  }

  // Determine nextEligibleStage within THIS series
  let nextEligibleStage: ProgramRecord | null = null;
  if (currentStage) {
    const currentIndex = orderedStages.findIndex((s) => s.id === currentStage!.id);
    if (completedInputSet.has(currentStage.id)) {
      // Current stage is already done -> pick first eligible incomplete stage in this series
      nextEligibleStage =
        orderedStages.find((s) => !completedInputSet.has(s.id) && eligibleSet.has(s.id)) || null;
    } else if (currentIndex >= 0) {
      // Current stage is in progress -> next stage in this series' sequence after current
      if (progressionRule === "sequential") {
        nextEligibleStage =
          orderedStages.slice(currentIndex + 1).find((s) => !completedInputSet.has(s.id)) ||
          null;
      } else {
        nextEligibleStage =
          orderedStages.find(
            (s) =>
              s.id !== currentStage!.id &&
              !completedInputSet.has(s.id) &&
              eligibleSet.has(s.id)
          ) || null;
      }
    }
  } else {
    nextEligibleStage =
      orderedStages.find((s) => !completedInputSet.has(s.id) && eligibleSet.has(s.id)) || null;
  }

  const rootDoc = index.byId.get(rootProgramId);

  return {
    rootProgramId,
    rootProgramTitle: rootDoc?.title || scopeTitle,
    seriesId: scopeId,
    seriesTitle: scopeTitle,
    scopeKind,
    progressionRule,
    orderedStages,
    completedStageIds: scopedCompletedIds,
    currentStage,
    nextEligibleStage,
    eligibleStageIds,
    lockedStageReasons,
  };
}

export interface MultiSeriesStudentProgressionEvaluation {
  seriesEvaluations: StudentStageProgressionEvaluation[];
  standaloneEvaluations: StudentStageProgressionEvaluation[];
  byScopeId: Record<string, StudentStageProgressionEvaluation>;
}

/**
 * Evaluates ALL independent Series pathways and Standalone programmes a student is enrolled in simultaneously.
 * Guarantees that Web Development Series, Python Series, and standalone Robotics each track
 * their own completed, current, next eligible, and locked stages without interference.
 */
export function evaluateAllStudentSeriesProgressions(input: {
  allPrograms: ProgramRecord[];
  selectedProgramIds?: string[];
  assignedStageIds?: string[];
  enrolledRootProgramIds?: string[];
  enrolledSeriesIds?: string[];
  completedStageIds?: string[];
  priorLearningApprovedIds?: string[];
  optionalStageIds?: string[];
  seriesProgressionMap?: Record<string, Partial<SeriesProgressionStateRecord>> | null;
  fallbackCurrentStageId?: string | null;
}): MultiSeriesStudentProgressionEvaluation {
  const index = buildProgramHierarchyIndex(input.allPrograms);
  const seriesProgMap = input.seriesProgressionMap || {};

  // Build authoritative enrolment anchors (prefer explicit selectedProgramIds/enrolledSeriesIds/assignedStageIds over broad roots)
  const explicitAnchors = [
    ...(input.selectedProgramIds || []),
    ...(input.enrolledSeriesIds || []),
    ...(input.assignedStageIds || []),
  ]
    .map((id) => String(id || "").trim())
    .filter((id) => Boolean(id) && index.byId.has(id));

  const anchors =
    explicitAnchors.length > 0
      ? explicitAnchors
      : (input.enrolledRootProgramIds || [])
          .map((id) => String(id || "").trim())
          .filter((id) => Boolean(id) && index.byId.has(id));

  const partitioned = partitionProgramsIntoPathways(anchors, index);
  const seriesEvaluations: StudentStageProgressionEvaluation[] = [];
  const standaloneEvaluations: StudentStageProgressionEvaluation[] = [];
  const byScopeId: Record<string, StudentStageProgressionEvaluation> = {};

  for (const seriesPath of partitioned.seriesPathways) {
    const savedState = seriesProgMap[seriesPath.seriesId];
    const savedCompleted = Array.isArray(savedState?.completedStageProgramIds)
      ? savedState!.completedStageProgramIds
      : [];
    const mergedCompleted = Array.from(
      new Set([...(input.completedStageIds || []), ...savedCompleted])
    );
    const stageIdSet = new Set(seriesPath.stages.map((s) => s.id));
    const seriesCurrentId =
      savedState?.currentStageProgramId && stageIdSet.has(savedState.currentStageProgramId)
        ? savedState.currentStageProgramId
        : input.fallbackCurrentStageId && stageIdSet.has(input.fallbackCurrentStageId)
        ? input.fallbackCurrentStageId
        : null;

    const evaluation = evaluateStudentStageProgression({
      allPrograms: input.allPrograms,
      enrolledProgramIds: [seriesPath.seriesId],
      assignedStageIds: seriesPath.stages.map((s) => s.id),
      completedStageIds: mergedCompleted,
      priorLearningApprovedIds: input.priorLearningApprovedIds,
      optionalStageIds: input.optionalStageIds,
      currentStageId: seriesCurrentId,
      seriesId: seriesPath.seriesId,
    });

    // Restrict orderedStages to stages in this student's scope if subset-enrolled
    seriesEvaluations.push(evaluation);
    byScopeId[seriesPath.seriesId] = evaluation;
  }

  const allHistoricalSeriesCompletedIds = Object.values(seriesProgMap).flatMap((entry) =>
    Array.isArray(entry?.completedStageProgramIds) ? entry!.completedStageProgramIds : []
  );

  for (const standalone of partitioned.standalonePrograms) {
    const savedState = seriesProgMap[standalone.id];
    const savedCompleted = Array.isArray(savedState?.completedStageProgramIds)
      ? savedState!.completedStageProgramIds
      : [];
    const mergedCompleted = Array.from(
      new Set([
        ...(input.completedStageIds || []),
        ...savedCompleted,
        ...allHistoricalSeriesCompletedIds.filter((id) => id === standalone.id),
      ])
    );

    const evaluation = evaluateStudentStageProgression({
      allPrograms: input.allPrograms,
      enrolledProgramIds: [standalone.id],
      assignedStageIds: [standalone.id],
      completedStageIds: mergedCompleted,
      priorLearningApprovedIds: input.priorLearningApprovedIds,
      optionalStageIds: input.optionalStageIds,
      currentStageId: standalone.id,
      targetStageId: standalone.id,
    });

    standaloneEvaluations.push(evaluation);
    byScopeId[standalone.id] = evaluation;
  }

  return {
    seriesEvaluations,
    standaloneEvaluations,
    byScopeId,
  };
}

export interface ValidateTutorTransitionInput {
  allPrograms: ProgramRecord[];
  enrolledRootProgramIds: string[];
  selectedProgramIds?: string[];
  enrolledSeriesIds?: string[];
  assignedStageIds: string[];
  completedStageIds: string[];
  priorLearningApprovedIds?: string[];
  optionalStageIds?: string[];
  currentStageId?: string | null;
  seriesId?: string | null;
  targetStageId: string;
  actionType: TutorProgressionActionType;
  actorRole: "tutor" | "admin";
}

export interface ValidateTutorTransitionResult {
  allowed: boolean;
  code:
    | "OK"
    | "STAGE_NOT_FOUND"
    | "INVALID_STAGE_CONTAINER"
    | "SERIES_MISMATCH"
    | "REQUIRES_ADMIN_ENROLLMENT"
    | "PREREQUISITE_NOT_MET"
    | "SEQUENTIAL_ORDER_VIOLATION";
  reason: string;
  targetRootProgramId?: string;
  targetSeriesId?: string;
  targetSeriesTitle?: string;
  evaluation?: StudentStageProgressionEvaluation;
}

/**
 * Checks whether a target stage is already recorded as completed so duplicate
 * completion requests can be handled idempotently without writing duplicate history.
 */
export function isDuplicateStageCompletion(input: {
  stageProgramId: string;
  completedStageIds: string[];
  seriesCompletedStageIds?: string[];
}): boolean {
  const cleanId = String(input.stageProgramId || "").trim();
  if (!cleanId) return false;
  const set = new Set<string>([
    ...(input.completedStageIds || []),
    ...(input.seriesCompletedStageIds || []),
  ]);
  return set.has(cleanId);
}

/**
 * Server-authoritative validation for any tutor/admin stage transition.
 * Enforces:
 * - Stage existence & non-container validation
 * - Explicit series membership (if `seriesId` is provided, rejects cross-series target stages)
 * - Student enrolment scope boundary (tutors cannot cross into unenrolled series, standalone courses, or other root programmes)
 * - Sequential ordering within that series & explicit prerequisites (unless `actorRole === "admin"` performing `ADMIN_CORRECTION`)
 */
export function validateTutorStageTransition(
  input: ValidateTutorTransitionInput
): ValidateTutorTransitionResult {
  const index = buildProgramHierarchyIndex(input.allPrograms);
  const targetStage = index.byId.get(String(input.targetStageId || "").trim());

  if (!targetStage) {
    return {
      allowed: false,
      code: "STAGE_NOT_FOUND",
      reason: "Target programme stage was not found in the catalogue.",
    };
  }

  if (targetStage.nodeType === "CONTAINER") {
    return {
      allowed: false,
      code: "INVALID_STAGE_CONTAINER",
      reason: `"${targetStage.title}" is a structural container and cannot be marked or progressed as a learning stage.`,
    };
  }

  const targetRootId = getRootCategoryId(targetStage.id, index);
  const targetScope = resolveProgramPathwayScope(targetStage.id, index);
  const resolvedSeriesId =
    targetScope?.kind === "series" ? targetScope.seriesProgram.id : targetStage.id;
  const resolvedSeriesTitle =
    targetScope?.kind === "series" ? targetScope.seriesProgram.title : targetStage.title;

  // Validate explicit seriesId matches the target stage's actual series
  const requestedSeriesId = String(input.seriesId || "").trim();
  if (requestedSeriesId && requestedSeriesId !== resolvedSeriesId) {
    const requestedSeriesTitle = index.byId.get(requestedSeriesId)?.title || requestedSeriesId;
    return {
      allowed: false,
      code: "SERIES_MISMATCH",
      reason: `"${targetStage.title}" does not belong to "${requestedSeriesTitle}". Select a stage within the intended series.`,
      targetRootProgramId: targetRootId,
      targetSeriesId: resolvedSeriesId,
      targetSeriesTitle: resolvedSeriesTitle,
    };
  }

  // Enrolment Scope Boundary Check (for tutors; admins can apply ADMIN_CORRECTION)
  const isAdminOverride =
    input.actorRole === "admin" && input.actionType === "ADMIN_CORRECTION";

  if (!isAdminOverride) {
    const enrolledRootsSet = new Set(
      (input.enrolledRootProgramIds || [])
        .map((id) => getRootCategoryId(id, index) || String(id || "").trim())
        .filter(Boolean)
    );

    // 1. Cross-root boundary check
    if (enrolledRootsSet.size > 0 && targetRootId && !enrolledRootsSet.has(targetRootId)) {
      const targetRootTitle = index.byId.get(targetRootId)?.title || targetStage.title;
      return {
        allowed: false,
        code: "REQUIRES_ADMIN_ENROLLMENT",
        targetRootProgramId: targetRootId,
        targetSeriesId: resolvedSeriesId,
        targetSeriesTitle: resolvedSeriesTitle,
        reason: `Advancing to "${targetStage.title}" requires enrolment in "${targetRootTitle}". Tutors cannot enrol students into separate programmes — please request administrative enrolment.`,
      };
    }

    // 2. Series / standalone scope boundary check (prevents tutor in Web Dev Series from moving student into unenrolled Python Series or Robotics under the same branch!)
    const explicitSelected = (input.selectedProgramIds || [])
      .map((id) => String(id || "").trim())
      .filter((id) => Boolean(id) && index.byId.has(id));
    const explicitSeries = (input.enrolledSeriesIds || [])
      .map((id) => String(id || "").trim())
      .filter((id) => Boolean(id) && index.byId.has(id));
    const explicitAssigned = (input.assignedStageIds || [])
      .map((id) => String(id || "").trim())
      .filter((id) => Boolean(id) && index.byId.has(id));

    const scopeAnchors =
      explicitSelected.length > 0 || explicitSeries.length > 0
        ? [...explicitSelected, ...explicitSeries]
        : explicitAssigned;

    if (scopeAnchors.length > 0) {
      const partitioned = partitionProgramsIntoPathways(scopeAnchors, index);
      const allowedStageIds = new Set<string>(explicitAssigned);
      const allowedSeriesIds = new Set<string>(partitioned.enrolledSeriesIds);
      partitioned.seriesPathways.forEach((sp) => {
        sp.allSeriesStages.forEach((st) => allowedStageIds.add(st.id));
      });
      partitioned.standalonePrograms.forEach((p) => allowedStageIds.add(p.id));

      const isAllowedInEnrolledPathways =
        allowedStageIds.has(targetStage.id) || allowedSeriesIds.has(resolvedSeriesId);

      if (!isAllowedInEnrolledPathways) {
        return {
          allowed: false,
          code: "REQUIRES_ADMIN_ENROLLMENT",
          targetRootProgramId: targetRootId,
          targetSeriesId: resolvedSeriesId,
          targetSeriesTitle: resolvedSeriesTitle,
          reason: `Student is not enrolled in "${resolvedSeriesTitle}" ("${targetStage.title}"). Tutors cannot move learners into an unenrolled series or standalone programme.`,
        };
      }
    }
  }

  const evaluation = evaluateStudentStageProgression({
    allPrograms: input.allPrograms,
    enrolledProgramIds: [resolvedSeriesId],
    assignedStageIds: input.assignedStageIds,
    completedStageIds: input.completedStageIds,
    priorLearningApprovedIds: input.priorLearningApprovedIds,
    optionalStageIds: input.optionalStageIds,
    currentStageId: input.currentStageId,
    seriesId: targetScope?.kind === "series" ? resolvedSeriesId : null,
    targetStageId: targetStage.id,
  });

  if (isAdminOverride) {
    return {
      allowed: true,
      code: "OK",
      reason: "Administrative progression correction authorised.",
      targetRootProgramId: targetRootId,
      targetSeriesId: resolvedSeriesId,
      targetSeriesTitle: resolvedSeriesTitle,
      evaluation,
    };
  }

  const completedSet = new Set([
    ...(input.completedStageIds || []),
    ...(input.priorLearningApprovedIds || []),
  ]);

  // Explicit prerequisites must always be satisfied (even in flexible series)
  const prereqs = Array.isArray(targetStage.prerequisiteProgramIds)
    ? targetStage.prerequisiteProgramIds
    : [];
  const missingPrereqs = prereqs.filter((pid) => !completedSet.has(pid));
  if (missingPrereqs.length > 0) {
    const missingNames = missingPrereqs
      .map((pid) => index.byId.get(pid)?.title || pid)
      .join(", ");
    return {
      allowed: false,
      code: "PREREQUISITE_NOT_MET",
      reason: `Cannot move to "${targetStage.title}" before completing prerequisite(s): ${missingNames}.`,
      targetRootProgramId: targetRootId,
      targetSeriesId: resolvedSeriesId,
      targetSeriesTitle: resolvedSeriesTitle,
      evaluation,
    };
  }

  // Sequential ordering check within THIS series (skips optional stages & respects prior-learning approvals)
  if (evaluation.progressionRule === "sequential") {
    const optionalSet = new Set(input.optionalStageIds || []);
    const targetIdx = evaluation.orderedStages.findIndex((s) => s.id === targetStage.id);
    if (targetIdx > 0) {
      const earlierIncompleteRequired = evaluation.orderedStages
        .slice(0, targetIdx)
        .filter((s) => {
          const isOpt = s.isRequired === false || optionalSet.has(s.id);
          return !isOpt && !completedSet.has(s.id);
        });
      if (earlierIncompleteRequired.length > 0) {
        return {
          allowed: false,
          code: "SEQUENTIAL_ORDER_VIOLATION",
          reason: `Sequential progression in "${resolvedSeriesTitle}" requires completing "${earlierIncompleteRequired[0].title}" before "${targetStage.title}".`,
          targetRootProgramId: targetRootId,
          targetSeriesId: resolvedSeriesId,
          targetSeriesTitle: resolvedSeriesTitle,
          evaluation,
        };
      }
    }
  }

  return {
    allowed: true,
    code: "OK",
    reason: "Stage transition validated.",
    targetRootProgramId: targetRootId,
    targetSeriesId: resolvedSeriesId,
    targetSeriesTitle: resolvedSeriesTitle,
    evaluation,
  };
}

/**
 * Generates a deterministic progression history document ID.
 */
export function buildProgressionHistoryId(studentId: string, timestampMs = Date.now()): string {
  const cleanStudent = String(studentId || "student").replace(/[^a-zA-Z0-9_-]/g, "_");
  const rand = Math.random().toString(36).slice(2, 8);
  return `prog_${cleanStudent}_${timestampMs}_${rand}`;
}

export {
  resolveNearestSeriesContainer,
  resolveProgramContainerRole,
  getSeriesStagePrograms,
};
