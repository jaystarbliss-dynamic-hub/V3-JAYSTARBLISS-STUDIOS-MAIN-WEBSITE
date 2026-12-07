/**
 * Pure Domain Engine for Tutor-Led Programme Progression & Academic Stage Management
 *
 * Guarantees:
 * 1. Strict separation between:
 *    - Financial Enrolment (admin/payment controlled)
 *    - Learning Pathway (tutor-managed academic progression within approved scope)
 *    - Programme Access Entitlement (union of active programme capabilities)
 * 2. Zero financial mutation by tutor actions (never mutates approvedFee, amountPaid,
 *    remainingBalance, billingResponsibility, pricingArrangement, invoiceId, subscriptionId).
 * 3. Server-verifiable tutor-to-student assignment across private students, parent-managed
 *    learners, school students, and multi-tutor allocations.
 * 4. Sequential vs flexible prerequisite validation and out-of-scope commercial programme
 *    boundary checks (`REQUIRES_ADMIN_ENROLLMENT`).
 */

import {
  buildProgramHierarchyIndex,
  getDescendantStagePrograms,
  getRootCategoryId,
  normalizeProgramRecord,
  type ProgramProgressionRule,
  type ProgramRecord,
} from "../../src/lib/programHierarchy";

export type TutorProgressionActionType =
  | "MARK_STAGE_COMPLETED"
  | "ADVANCE_TO_NEXT_STAGE"
  | "UNLOCK_STAGE"
  | "ASSIGN_STAGE"
  | "ADMIN_CORRECTION";

export interface StudentProgressionHistoryRecord {
  id: string;
  studentId: string;
  studentName: string;
  studentSourceCollection: "students" | "individualStudents";
  schoolId?: string | null;
  parentId?: string | null;
  rootProgramId: string;
  rootProgramName: string;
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

export const FORBIDDEN_TUTOR_FINANCIAL_FIELDS = [
  "approvedFee",
  "agreedFee",
  "amountPaid",
  "remainingBalance",
  "billingResponsibility",
  "pricingArrangement",
  "customFee",
  "discountAmount",
  "discountPercent",
  "invoiceId",
  "subscriptionId",
  "paystackSubscriptionCode",
  "paystackCustomerCode",
  "paymentStatus",
  "feeStatus",
] as const;

/**
 * Throws if a tutor mutation payload attempts to touch any financial or billing field.
 */
export function assertZeroFinancialMutation(
  payload: Record<string, unknown>,
  actorRole: "tutor" | "admin"
): void {
  if (actorRole === "admin") return;
  for (const field of FORBIDDEN_TUTOR_FINANCIAL_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field) && payload[field] !== undefined) {
      throw new Error(
        `SECURITY_VIOLATION: Tutors are not permitted to modify financial or billing field "${field}".`
      );
    }
  }
}

/**
 * Strips any financial fields from a student update object produced by a tutor action.
 */
export function sanitizeTutorStudentUpdate<T extends Record<string, unknown>>(
  updatePatch: T,
  actorRole: "tutor" | "admin"
): T {
  if (actorRole === "admin") return updatePatch;
  const copy: Record<string, unknown> = { ...updatePatch };
  for (const field of FORBIDDEN_TUTOR_FINANCIAL_FIELDS) {
    delete copy[field];
  }
  return copy as T;
}

export interface TutorAssignmentVerificationInput {
  tutorUid: string;
  tutorDocIds: string[];
  tutorAssignedSchoolIds: string[];
  tutorAssignedStudentIds: string[];
  tutorAssignedProgramIds: string[];
  studentId: string;
  studentDoc: Record<string, any>;
}

/**
 * Verifies whether a tutor is authorized to manage academic progression for a given learner.
 * Supports:
 * - Direct student.tutorId / assignedTutorId / assignedTutorUid match
 * - Multi-tutor array on student (tutorIds / assignedTutorIds / assignedTutors)
 * - Tutor profile assignedStudents / studentIds list containing studentId
 * - School student whose schoolId is in tutorAssignedSchoolIds (and optional class/programme match)
 */
export function verifyTutorAssignedToStudent(
  input: TutorAssignmentVerificationInput
): { authorized: boolean; reason: string } {
  const tutorIdSet = new Set<string>(
    [input.tutorUid, ...(input.tutorDocIds || [])]
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );

  if (tutorIdSet.size === 0) {
    return { authorized: false, reason: "Missing tutor identity." };
  }

  const s = input.studentDoc || {};
  const directFields = [
    s.tutorId,
    s.assignedTutorId,
    s.assignedTutorUid,
    s.primaryTutorId,
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  for (const f of directFields) {
    if (tutorIdSet.has(f)) {
      return { authorized: true, reason: "Direct tutor assignment on student record." };
    }
  }

  const multiTutorArrays = [
    ...(Array.isArray(s.tutorIds) ? s.tutorIds : []),
    ...(Array.isArray(s.assignedTutorIds) ? s.assignedTutorIds : []),
    ...(Array.isArray(s.assignedTutors)
      ? s.assignedTutors.map((t: any) => (typeof t === "string" ? t : t?.id || t?.tutorId || t?.uid))
      : []),
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  for (const tId of multiTutorArrays) {
    if (tutorIdSet.has(tId)) {
      return { authorized: true, reason: "Multi-tutor assignment on student record." };
    }
  }

  const assignedStudentSet = new Set(
    (input.tutorAssignedStudentIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  if (assignedStudentSet.has(String(input.studentId || "").trim())) {
    return { authorized: true, reason: "Student listed in tutor profile assigned students." };
  }

  const studentSchoolId = String(s.schoolId || "").trim();
  const assignedSchoolSet = new Set(
    (input.tutorAssignedSchoolIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  if (studentSchoolId && assignedSchoolSet.has(studentSchoolId)) {
    return { authorized: true, reason: "Tutor is assigned to the student's partner school." };
  }

  return {
    authorized: false,
    reason: "You are not assigned to this student. Only assigned tutors or administrators can update academic progression.",
  };
}

export interface StageProgressionEvaluation {
  rootProgramId: string;
  rootProgramName: string;
  progressionRule: ProgramProgressionRule;
  orderedStages: ProgramRecord[];
  currentStage: ProgramRecord | null;
  completedStageIds: string[];
  nextEligibleStage: ProgramRecord | null;
  eligibleStageIds: string[];
  lockedStageReasons: Record<string, string>;
}

/**
 * Evaluates a student's stage progression within their enrolled root programme family.
 */
export function evaluateStudentStageProgression(params: {
  allPrograms: ProgramRecord[];
  enrolledProgramIds: string[];
  assignedStageIds: string[];
  completedStageIds: string[];
  currentStageId?: string | null;
  progressionRuleOverride?: ProgramProgressionRule | null;
}): StageProgressionEvaluation {
  const normalizedPrograms = params.allPrograms.map((p) => normalizeProgramRecord(p.id, p));
  const index = buildProgramHierarchyIndex(normalizedPrograms);

  const completedSet = new Set(
    (params.completedStageIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  const assignedSet = new Set(
    (params.assignedStageIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  const enrolledSet = new Set(
    (params.enrolledProgramIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );

  // Determine root programme from currentStageId, assignedStageIds, or enrolledProgramIds
  const candidateIds = [
    params.currentStageId,
    ...params.assignedStageIds,
    ...params.enrolledProgramIds,
  ]
    .map((id) => String(id || "").trim())
    .filter(Boolean);

  let rootProgramId = "";
  for (const cid of candidateIds) {
    const resolvedRoot = getRootCategoryId(cid, index);
    if (resolvedRoot && index.byId.has(resolvedRoot)) {
      rootProgramId = resolvedRoot;
      break;
    }
  }

  const rootProg = rootProgramId ? index.byId.get(rootProgramId) || null : null;
  const descendantStages = rootProgramId ? getDescendantStagePrograms(rootProgramId, index) : [];

  // If the root programme has no child stages, treat the root programme itself as a single stage
  const orderedStages =
    descendantStages.length > 0
      ? descendantStages
      : rootProg
      ? [rootProg]
      : [];

  const progressionRule: ProgramProgressionRule =
    params.progressionRuleOverride ||
    rootProg?.progressionRule ||
    "sequential";

  const eligibleStageIds: string[] = [];
  const lockedStageReasons: Record<string, string> = {};

  for (let i = 0; i < orderedStages.length; i++) {
    const stage = orderedStages[i];
    const prereqs = (stage.prerequisiteProgramIds || []).filter((pid) => index.byId.has(pid));
    const missingPrereqs = prereqs.filter((pid) => !completedSet.has(pid));

    if (missingPrereqs.length > 0) {
      const names = missingPrereqs
        .map((pid) => index.byId.get(pid)?.title || pid)
        .join(", ");
      lockedStageReasons[stage.id] = `Requires completion of prerequisite: ${names}`;
      continue;
    }

    if (progressionRule === "sequential" && i > 0) {
      const priorIncomplete = orderedStages
        .slice(0, i)
        .filter((prev) => {
          // If assignedStageIds explicitly subsets stages, only enforce assigned prior stages
          if (assignedSet.size > 0 && !assignedSet.has(prev.id)) return false;
          return !completedSet.has(prev.id);
        });

      if (priorIncomplete.length > 0) {
        lockedStageReasons[stage.id] = `Requires completion of earlier stage: ${priorIncomplete[0].title}`;
        continue;
      }
    }

    eligibleStageIds.push(stage.id);
  }

  // Resolve current stage
  let currentStage: ProgramRecord | null = null;
  if (params.currentStageId && index.byId.has(params.currentStageId)) {
    const candidate = index.byId.get(params.currentStageId)!;
    if (!completedSet.has(candidate.id)) {
      currentStage = candidate;
    }
  }

  if (!currentStage) {
    currentStage =
      orderedStages.find((s) => !completedSet.has(s.id) && eligibleStageIds.includes(s.id)) ||
      orderedStages.find((s) => !completedSet.has(s.id)) ||
      (orderedStages.length > 0 ? orderedStages[orderedStages.length - 1] : null);
  }

  // Next eligible stage after currentStage
  let nextEligibleStage: ProgramRecord | null = null;
  if (currentStage) {
    const currentIdx = orderedStages.findIndex((s) => s.id === currentStage!.id);
    for (let i = currentIdx + 1; i < orderedStages.length; i++) {
      const candidate = orderedStages[i];
      if (!completedSet.has(candidate.id)) {
        nextEligibleStage = candidate;
        break;
      }
    }
  }

  return {
    rootProgramId: rootProg?.id || rootProgramId,
    rootProgramName: rootProg?.title || "",
    progressionRule,
    orderedStages,
    currentStage,
    completedStageIds: Array.from(completedSet),
    nextEligibleStage,
    eligibleStageIds,
    lockedStageReasons,
  };
}

export interface ValidateTutorProgressionTransitionInput {
  allPrograms: ProgramRecord[];
  enrolledRootProgramIds: string[];
  assignedStageIds: string[];
  completedStageIds: string[];
  currentStageId?: string | null;
  targetStageId: string;
  actionType: TutorProgressionActionType;
  actorRole: "tutor" | "admin";
  progressionRuleOverride?: ProgramProgressionRule | null;
}

export interface ValidateTutorProgressionTransitionResult {
  allowed: boolean;
  code:
    | "OK"
    | "STAGE_NOT_FOUND"
    | "REQUIRES_ADMIN_ENROLLMENT"
    | "PREREQUISITE_NOT_MET"
    | "SEQUENTIAL_ORDER_VIOLATION";
  message: string;
  targetStage?: ProgramRecord;
  targetRootProgramId?: string;
}

/**
 * Validates whether a tutor (or admin) can transition a student to or complete `targetStageId`.
 * Specifically checks:
 * 1. Whether `targetStageId` belongs to the learner's enrolled root programme scope.
 *    If it belongs to a different commercial root programme that the learner is not enrolled in,
 *    returns `REQUIRES_ADMIN_ENROLLMENT` for tutors.
 * 2. Whether prerequisites and sequential ordering are satisfied when advancing/completing.
 */
export function validateTutorStageTransition(
  input: ValidateTutorProgressionTransitionInput
): ValidateTutorProgressionTransitionResult {
  const normalizedPrograms = input.allPrograms.map((p) => normalizeProgramRecord(p.id, p));
  const index = buildProgramHierarchyIndex(normalizedPrograms);

  const targetStage = index.byId.get(String(input.targetStageId || "").trim());
  if (!targetStage) {
    return {
      allowed: false,
      code: "STAGE_NOT_FOUND",
      message: "The selected programme stage does not exist.",
    };
  }

  const targetRootId = getRootCategoryId(targetStage.id, index);
  const enrolledRootSet = new Set(
    (input.enrolledRootProgramIds || [])
      .map((id) => getRootCategoryId(String(id || "").trim(), index))
      .filter(Boolean)
  );

  // Also include roots of currently assigned stages
  for (const sid of input.assignedStageIds || []) {
    const r = getRootCategoryId(String(sid || "").trim(), index);
    if (r) enrolledRootSet.add(r);
  }
  if (input.currentStageId) {
    const r = getRootCategoryId(String(input.currentStageId).trim(), index);
    if (r) enrolledRootSet.add(r);
  }

  // Enforce commercial enrolment scope boundary for tutors
  if (
    input.actorRole === "tutor" &&
    enrolledRootSet.size > 0 &&
    targetRootId &&
    !enrolledRootSet.has(targetRootId)
  ) {
    const rootTitle = index.byId.get(targetRootId)?.title || targetStage.title;
    return {
      allowed: false,
      code: "REQUIRES_ADMIN_ENROLLMENT",
      message: `Advancing to "${targetStage.title}" requires enrolment in "${rootTitle}". Please request administrative programme enrolment or billing approval.`,
      targetStage,
      targetRootProgramId: targetRootId,
    };
  }

  // Admins performing corrections can bypass sequential lock
  if (input.actorRole === "admin" && input.actionType === "ADMIN_CORRECTION") {
    return {
      allowed: true,
      code: "OK",
      message: "Admin stage progression correction permitted.",
      targetStage,
      targetRootProgramId: targetRootId,
    };
  }

  // Evaluate prerequisites and sequential order within the target root programme
  const completedForCheck = new Set(
    (input.completedStageIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  // When advancing to the next stage after marking current stage complete, include currentStageId as completed if applicable
  if (input.actionType === "ADVANCE_TO_NEXT_STAGE" && input.currentStageId) {
    completedForCheck.add(String(input.currentStageId).trim());
  }

  const evalState = evaluateStudentStageProgression({
    allPrograms: normalizedPrograms,
    enrolledProgramIds: [targetRootId],
    assignedStageIds: input.assignedStageIds,
    completedStageIds: Array.from(completedForCheck),
    currentStageId: input.currentStageId,
    progressionRuleOverride: input.progressionRuleOverride,
  });

  if (
    !evalState.eligibleStageIds.includes(targetStage.id) &&
    evalState.lockedStageReasons[targetStage.id]
  ) {
    const reason = evalState.lockedStageReasons[targetStage.id];
    const isPrereq = reason.toLowerCase().includes("prerequisite");
    return {
      allowed: false,
      code: isPrereq ? "PREREQUISITE_NOT_MET" : "SEQUENTIAL_ORDER_VIOLATION",
      message: reason,
      targetStage,
      targetRootProgramId: targetRootId,
    };
  }

  return {
    allowed: true,
    code: "OK",
    message: "Stage progression validated.",
    targetStage,
    targetRootProgramId: targetRootId,
  };
}
