/**
 * Core pure domain logic for Programme-Specific Tutor Assignment & Revenue Allocation.
 *
 * Authoritative Business Rules:
 *  1. PUBLIC_GROUP enrolments:
 *     - Distributed according to programme-level tutor percentage allocations stored privately
 *       in `programInternalStaff/{programId}.tutorAssignments` (sum <= 100%, remainder retained by platform).
 *  2. PRIVATE_MENTORSHIP enrolments:
 *     - Credited ONLY to the tutor explicitly assigned to that student for that specific programme enrolment,
 *       using the administrator-configured fixed Naira payout per billing cycle (`tutorPayoutRate`).
 *     - NEVER distributed across programme-level public group tutors.
 *     - NEVER blindly credited to a generic student-level tutor from another programme.
 *     - Partial/instalment payments within the same billing cycle are allocated proportionally and
 *       strictly capped at the authorised per-cycle payout rate; renewals start a new cycle.
 *  3. Missing / invalid private tutor assignment or ambiguous delivery mode:
 *     - Zero tutor credits; 100% retained in platform balance and flagged for administrator review.
 *  4. School-funded institutional payments:
 *     - Excluded from individual programme-enrolment splits to preserve school compensation isolation.
 *
 * Zero Firebase/Admin SDK dependencies so every calculation can be unit-tested directly
 * and reused across Netlify functions, API helpers, and client previews.
 */

export interface ProgrammeTutorAssignment {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  percentage: number;
  assignedAt?: string;
  assignedBy?: string;
}

export interface ProgrammeTutorAssignmentValidationResult {
  valid: boolean;
  errors: string[];
  totalPercentage: number;
  remainingPlatformPercentage: number;
  normalized: ProgrammeTutorAssignment[];
}

export interface ProgrammeTutorSplitAllocation {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  percentage: number;
  earningAmount: number;
  earningMinorUnits: number;
}

export interface ProgrammeTutorSplitCalculation {
  grossPaymentAmount: number;
  grossMinorUnits: number;
  totalTutorPercentage: number;
  platformRetainedPercentage: number;
  totalTutorAmount: number;
  totalTutorMinorUnits: number;
  platformRetainedAmount: number;
  platformRetainedMinorUnits: number;
  allocations: ProgrammeTutorSplitAllocation[];
}

export type ProgrammeTutorEarningStatus = "APPROVED" | "PAID" | "REVERSED";

export type AuthoritativeDeliveryMode =
  | "PUBLIC_GROUP"
  | "PRIVATE_MENTORSHIP"
  | "AMBIGUOUS";

export type TutorAllocationModel =
  | "PUBLIC_GROUP_PERCENTAGE"
  | "PRIVATE_FIXED_CYCLE";

export type TutorPayoutMethod = "PERCENTAGE" | "FIXED_PER_CYCLE";

export type TutorAllocationDecisionType =
  | "PUBLIC_GROUP"
  | "PRIVATE_MENTORSHIP"
  | "NO_VALID_PRIVATE_TUTOR"
  | "UNCONFIGURED_PRIVATE_PAYOUT"
  | "AMBIGUOUS_DELIVERY_MODE"
  | "NO_PUBLIC_GROUP_SPLITS"
  | "SCHOOL_EXCLUDED";

export type TutorPayoutBasis = "FIXED_AMOUNT" | "PERCENTAGE_OF_PROGRAMME_FEE";

export interface EnrolmentTutorEntry {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  payoutRate: number;
  payoutBasis?: TutorPayoutBasis;
  payoutPercentage?: number | null;
  roleLabel?: string | null;
}

export interface PrivateEnrolmentTutorAssignment {
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  payoutRate: number;
  payoutBasis?: TutorPayoutBasis;
  payoutPercentage?: number | null;
  roleLabel?: string | null;
  billingCycle: string;
  assignmentStatus: "ACTIVE" | "INACTIVE" | "UNASSIGNED";
  source:
    | "PROGRAMME_ENROLLMENT"
    | "STRUCTURED_ENROLLED_PROGRAM"
    | "LEGACY_SINGLE_PROGRAMME_STUDENT";
  assignedAt: string | null;
  assignedBy: string | null;
  notes: string | null;
}

export interface PrivateMentorshipPayoutCalculation {
  paidAmount: number;
  paidMinorUnits: number;
  configuredPayoutRate: number;
  configuredPayoutMinorUnits: number;
  contractAmount: number | null;
  priorCycleCreditedAmount: number;
  priorCyclePaidAmount: number;
  remainingCycleCapBefore: number;
  remainingCycleCapAfter: number;
  earningAmount: number;
  earningMinorUnits: number;
  platformRetainedAmount: number;
  platformRetainedMinorUnits: number;
  isPartialPayment: boolean;
  isCappedByCycleLimit: boolean;
}

export interface TutorAssignmentAuditSnapshot {
  mode: TutorAllocationModel;
  deliveryMode: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP";
  tutorId?: string | null;
  tutorName?: string | null;
  payoutRate?: number | null;
  percentage?: number | null;
  billingCycle?: string | null;
  billingCycleKey?: string | null;
  assignedAt?: string | null;
  assignedBy?: string | null;
  assignmentSource?: string | null;
  priorCycleCredited?: number;
  remainingCycleCapAfter?: number;
  contractAmount?: number | null;
}

export interface ResolvedTutorAllocationItem {
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  allocationModel: TutorAllocationModel;
  payoutMethod: TutorPayoutMethod;
  deliveryMode: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP";
  percentage: number | null;
  configuredPayoutRate: number | null;
  earningAmount: number;
  earningMinorUnits: number;
  billingCycle: string | null;
  billingCycleKey: string | null;
  assignmentSnapshot: TutorAssignmentAuditSnapshot;
}

export interface AuthoritativeTutorAllocationDecision {
  decision: TutorAllocationDecisionType;
  deliveryMode: AuthoritativeDeliveryMode;
  allocationModel: TutorAllocationModel | null;
  payoutMethod: TutorPayoutMethod | null;
  paidAmount: number;
  totalAllocatedAmount: number;
  platformRetainedAmount: number;
  allocations: ResolvedTutorAllocationItem[];
  requiresAdminReview: boolean;
  flagEnrollmentRequiresTutorAssignment: boolean;
  reviewReason: string | null;
  privateAssignment: PrivateEnrolmentTutorAssignment | null;
  privateAssignments?: PrivateEnrolmentTutorAssignment[];
  privatePayoutDetails: PrivateMentorshipPayoutCalculation | null;
  publicSplitDetails: ProgrammeTutorSplitCalculation | null;
}

export interface ProgrammeTutorEarningRecord {
  id: string;
  paymentReference: string;
  itemKey: string | null;
  programmeEnrollmentId?: string | null;
  programId: string;
  programTitle: string;
  studentId: string | null;
  studentName: string;
  payerId: string | null;
  payerRole: string;
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  grossPaymentAmount: number;
  percentage: number;
  earningAmount: number;
  currency: string;
  earningSource: "PROGRAMME_ENROLMENT";
  allocationModel?: TutorAllocationModel;
  payoutMethod?: TutorPayoutMethod;
  deliveryMode?: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP";
  configuredPayoutRate?: number | null;
  billingCycle?: string | null;
  billingCycleKey?: string | null;
  contractAmount?: number | null;
  paymentSource: string;
  status: ProgrammeTutorEarningStatus;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
  reversedAt: string | null;
  reversedBy: string | null;
  reversalReason: string | null;
  clawbackDeficit: number;
  requiresFinancialReview: boolean;
  reallocationGroupId?: string | null;
  assignmentSnapshot?: TutorAssignmentAuditSnapshot | null;
  allocationSnapshot: {
    totalTutorPercentage: number;
    platformRetainedPercentage: number;
    assignments: Array<{
      tutorId: string;
      tutorName: string;
      percentage: number;
    }>;
  };
}

export interface TutorAssignedProgrammeSummary {
  programId: string;
  programTitle: string;
  programmeFee: number;
  percentage: number;
  estimatedPerEnrolment: number;
  enrolmentCount: number;
  totalGenerated: number;
  approvedAmount: number;
  paidAmount: number;
  reversedAmount: number;
}

export interface TutorPrivateMentorshipSummaryItem {
  programmeEnrollmentId: string | null;
  programId: string;
  programTitle: string;
  studentId: string | null;
  studentName: string;
  configuredPayoutRate: number;
  billingCycle: string;
  paymentCount: number;
  totalGenerated: number;
  reversedAmount: number;
}

export interface PerTutorProgrammeEarningsSummary {
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  assignedProgrammes: TutorAssignedProgrammeSummary[];
  privateMentorshipAssignments: TutorPrivateMentorshipSummaryItem[];
  totalEnrolmentCount: number;
  publicGroupEnrolmentCount: number;
  privateMentorshipPaymentCount: number;
  programmeApprovedTotal: number;
  programmePaidTotal: number;
  programmeReversedTotal: number;
  programmeBasedTotal: number;
  publicGroupProgrammeTotal: number;
  privateMentorshipTotal: number;
  schoolBasedAndDirectTotal: number;
  walletAvailableBalance: number;
  walletLifetimeEarned: number;
}

export interface ProgrammeTutorEarningsSummaryReport {
  programmeBasedTotal: number;
  publicGroupProgrammeTotal: number;
  privateMentorshipTotal: number;
  programmeApprovedTotal: number;
  programmePaidTotal: number;
  programmeReversedTotal: number;
  schoolBasedAndDirectTotal: number;
  configuredProgrammesCount: number;
  activeProgrammeEnrolmentCount: number;
  publicGroupPaymentCount: number;
  privateMentorshipPaymentCount: number;
  flaggedClawbackCount: number;
  pendingReviewPaymentsCount: number;
  perTutor: PerTutorProgrammeEarningsSummary[];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function roundTwo(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeTitle(value: unknown): string {
  return asString(value).toLowerCase().replace(/\s+/g, " ").trim();
}

function isPlaceholderTutorId(tutorId: string): boolean {
  const lower = tutorId.trim().toLowerCase();
  return (
    !lower ||
    lower === "lead_tutor" ||
    lower === "unassigned" ||
    lower === "none" ||
    lower === "null" ||
    lower === "undefined"
  );
}

/**
 * Sanitizes raw `tutorAssignments` input from Firestore or form payloads.
 */
export function normalizeProgrammeTutorAssignments(
  raw: unknown
): ProgrammeTutorAssignment[] {
  if (!Array.isArray(raw)) return [];
  const results: ProgrammeTutorAssignment[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const tutorId = asString(obj.tutorId ?? obj.staffId ?? obj.uid ?? obj.id);
    if (!tutorId || isPlaceholderTutorId(tutorId)) continue;

    const tutorName = asString(
      obj.tutorName ?? obj.staffName ?? obj.name ?? obj.displayName ?? "Faculty Tutor"
    );
    const tutorEmail = asString(obj.tutorEmail ?? obj.email);
    const parsedPct = Number(obj.percentage ?? obj.sharePercentage ?? obj.share ?? 0);
    const percentage = Number.isFinite(parsedPct) ? roundTwo(parsedPct) : NaN;

    results.push({
      tutorId,
      tutorName: tutorName || "Faculty Tutor",
      ...(tutorEmail ? { tutorEmail } : {}),
      percentage,
      ...(asString(obj.assignedAt) ? { assignedAt: asString(obj.assignedAt) } : {}),
      ...(asString(obj.assignedBy) ? { assignedBy: asString(obj.assignedBy) } : {}),
    });
  }

  return results;
}

/**
 * Strict validation for programme-level public group tutor percentage splits:
 * - No duplicate tutors on the same programme
 * - Each tutor percentage must be a finite number strictly > 0 and <= 100
 * - Sum of all tutor percentages must not exceed 100%
 */
export function validateProgrammeTutorAssignments(
  raw: unknown
): ProgrammeTutorAssignmentValidationResult {
  const normalized = normalizeProgrammeTutorAssignments(raw);
  const errors: string[] = [];
  const seen = new Set<string>();

  let totalBasisPoints = 0;

  for (const entry of normalized) {
    if (seen.has(entry.tutorId)) {
      errors.push(
        `Tutor "${entry.tutorName}" is assigned more than once on this programme.`
      );
      continue;
    }
    seen.add(entry.tutorId);

    if (!Number.isFinite(entry.percentage)) {
      errors.push(`Tutor "${entry.tutorName}" has an invalid earning percentage.`);
      continue;
    }
    if (entry.percentage <= 0) {
      errors.push(
        `Tutor "${entry.tutorName}" must have an earning percentage greater than 0%.`
      );
      continue;
    }
    if (entry.percentage > 100) {
      errors.push(
        `Tutor "${entry.tutorName}" cannot have an earning percentage above 100%.`
      );
      continue;
    }

    totalBasisPoints += Math.round(entry.percentage * 100);
  }

  if (totalBasisPoints > 10000) {
    errors.push(
      `Combined tutor earning percentages (${(totalBasisPoints / 100).toFixed(
        2
      )}%) cannot exceed 100%.`
    );
  }

  const totalPercentage = roundTwo(totalBasisPoints / 100);
  const remainingPlatformPercentage = roundTwo(Math.max(0, 100 - totalPercentage));

  return {
    valid: errors.length === 0,
    errors,
    totalPercentage,
    remainingPlatformPercentage,
    normalized,
  };
}

/**
 * Calculates exact kobo-safe (minor-unit) commission splits for a confirmed
 * PUBLIC_GROUP programme payment.
 */
export function calculateProgrammeTutorEarningsSplit(
  grossPaymentAmount: number,
  assignmentsInput: ProgrammeTutorAssignment[]
): ProgrammeTutorSplitCalculation {
  const gross = Number(grossPaymentAmount);
  if (!Number.isFinite(gross) || gross <= 0) {
    return {
      grossPaymentAmount: 0,
      grossMinorUnits: 0,
      totalTutorPercentage: 0,
      platformRetainedPercentage: 100,
      totalTutorAmount: 0,
      totalTutorMinorUnits: 0,
      platformRetainedAmount: 0,
      platformRetainedMinorUnits: 0,
      allocations: [],
    };
  }

  const validation = validateProgrammeTutorAssignments(assignmentsInput);
  if (!validation.valid) {
    throw new Error(validation.errors[0] || "INVALID_PROGRAMME_TUTOR_ASSIGNMENTS");
  }

  const grossMinorUnits = Math.round(gross * 100);
  const allocations: ProgrammeTutorSplitAllocation[] = [];
  let totalTutorMinorUnits = 0;

  for (const item of validation.normalized) {
    const pctBasisPoints = Math.round(item.percentage * 100);
    const earningMinorUnits = Math.round((grossMinorUnits * pctBasisPoints) / 10000);
    totalTutorMinorUnits += earningMinorUnits;
    allocations.push({
      tutorId: item.tutorId,
      tutorName: item.tutorName,
      ...(item.tutorEmail ? { tutorEmail: item.tutorEmail } : {}),
      percentage: item.percentage,
      earningAmount: roundTwo(earningMinorUnits / 100),
      earningMinorUnits,
    });
  }

  // Guard against minor rounding drift exceeding gross payment when total is 100%
  if (totalTutorMinorUnits > grossMinorUnits && allocations.length > 0) {
    const excess = totalTutorMinorUnits - grossMinorUnits;
    const last = allocations[allocations.length - 1];
    const adjustedMinor = Math.max(0, last.earningMinorUnits - excess);
    totalTutorMinorUnits = totalTutorMinorUnits - last.earningMinorUnits + adjustedMinor;
    last.earningMinorUnits = adjustedMinor;
    last.earningAmount = roundTwo(adjustedMinor / 100);
  }

  const platformRetainedMinorUnits = Math.max(0, grossMinorUnits - totalTutorMinorUnits);

  return {
    grossPaymentAmount: roundTwo(grossMinorUnits / 100),
    grossMinorUnits,
    totalTutorPercentage: validation.totalPercentage,
    platformRetainedPercentage: validation.remainingPlatformPercentage,
    totalTutorAmount: roundTwo(totalTutorMinorUnits / 100),
    totalTutorMinorUnits,
    platformRetainedAmount: roundTwo(platformRetainedMinorUnits / 100),
    platformRetainedMinorUnits,
    allocations,
  };
}

/**
 * Classifies a raw delivery / teaching mode string strictly without guessing.
 * Returns null if the string is ambiguous (e.g., bare "Online", "Hybrid", "Standard Delivery").
 */
export function classifyExplicitDeliveryModeString(
  raw: unknown
): "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP" | null {
  const value = asString(raw);
  if (!value) return null;
  const upper = value.toUpperCase().replace(/\s+/g, " ").trim();

  if (
    upper === "PRIVATE_MENTORSHIP" ||
    upper === "PRIVATE" ||
    upper === "PRIVATE_1_ON_1" ||
    upper === "PRIVATE_TUTORING" ||
    upper === "ONE_ON_ONE" ||
    upper === "1_ON_1" ||
    upper === "1-ON-1" ||
    upper.includes("PRIVATE_MENTORSHIP") ||
    upper.includes("PRIVATE 1-ON-1") ||
    upper.includes("PRIVATE ONE-ON-ONE") ||
    upper.includes("PRIVATE MENTORSHIP") ||
    upper.includes("1-ON-1") ||
    upper.includes("ONE-ON-ONE") ||
    upper.includes("HOME TUTORING") ||
    upper.includes("PERSONAL MENTOR") ||
    upper.startsWith("PRIVATE_") ||
    upper.startsWith("PRIVATE ")
  ) {
    return "PRIVATE_MENTORSHIP";
  }

  if (
    upper === "PUBLIC_GROUP" ||
    upper === "GROUP" ||
    upper === "PUBLIC" ||
    upper === "GROUP_CLASS" ||
    upper === "GROUP_COHORT" ||
    upper === "COHORT" ||
    upper.includes("PUBLIC_GROUP") ||
    upper.includes("PUBLIC GROUP") ||
    upper.includes("GROUP COHORT") ||
    upper.includes("GROUP CLASS") ||
    upper.includes("ACADEMY GROUP") ||
    upper.includes("WEEKEND GROUP") ||
    upper.startsWith("PUBLIC_") ||
    upper.startsWith("GROUP_") ||
    upper.startsWith("GROUP ")
  ) {
    return "PUBLIC_GROUP";
  }

  // Bare "ONLINE", "HYBRID", "PHYSICAL", "STANDARD DELIVERY" are session formats, NOT delivery models.
  return null;
}

/**
 * Finds the structured entry in `studentDoc.enrolledPrograms` (or `studentDoc.programs`)
 * matching the specific paid programme — NEVER returning a different programme's entry.
 */
export function findMatchingStructuredEnrolledProgram(params: {
  studentDoc?: Record<string, any> | null;
  programId?: string | null;
  programTitle?: string | null;
  programmeEnrollmentId?: string | null;
}): Record<string, any> | null {
  const student = params.studentDoc;
  if (!student || typeof student !== "object") return null;

  const rawList = Array.isArray(student.enrolledPrograms)
    ? student.enrolledPrograms
    : Array.isArray(student.programs)
    ? student.programs
    : [];

  const targetEnrId = asString(params.programmeEnrollmentId);
  const targetPid = asString(params.programId);
  const targetTitle = normalizeTitle(params.programTitle);

  for (const raw of rawList) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, any>;
    const entryEnrId = asString(entry.programmeEnrollmentId || entry.enrollmentId);
    const entryPid = asString(entry.programId || entry.id);
    const entryTitle = normalizeTitle(entry.programTitle || entry.programName || entry.title || entry.name);

    if (targetEnrId && entryEnrId && entryEnrId === targetEnrId) {
      return entry;
    }
    if (targetPid && entryPid && entryPid === targetPid) {
      return entry;
    }
    if (!targetPid && targetTitle && entryTitle && entryTitle === targetTitle) {
      return entry;
    }
    if (targetPid && targetTitle && !entryPid && entryTitle && entryTitle === targetTitle) {
      return entry;
    }
  }

  return null;
}

/**
 * Counts how many distinct programmes a student is enrolled in across structured records
 * to determine whether legacy student-level fields can be treated as unambiguous.
 */
export function countStudentDistinctProgrammes(
  studentDoc?: Record<string, any> | null,
  knownEnrolmentCount?: number
): number {
  if (typeof knownEnrolmentCount === "number" && knownEnrolmentCount > 1) {
    return knownEnrolmentCount;
  }
  if (!studentDoc || typeof studentDoc !== "object") {
    return typeof knownEnrolmentCount === "number" ? knownEnrolmentCount : 0;
  }

  const keys = new Set<string>();
  const addKey = (val: unknown) => {
    const s = asString(val);
    if (s && s !== "core_program" && s !== "assigned_student_plan") {
      keys.add(s.toLowerCase());
    }
  };

  if (Array.isArray(studentDoc.enrolledPrograms)) {
    for (const ep of studentDoc.enrolledPrograms) {
      if (typeof ep === "string") {
        addKey(ep);
      } else if (ep && typeof ep === "object") {
        const status = asString(ep.status || ep.enrollmentStatus).toUpperCase();
        if (status === "COMPLETED" || status === "ARCHIVED" || status === "CANCELLED") continue;
        addKey(ep.programId || ep.id || ep.programTitle || ep.programName || ep.title || ep.name);
      }
    }
  }

  if (Array.isArray(studentDoc.selectedProgramIds)) {
    const completedSet = new Set(
      [
        ...(Array.isArray(studentDoc.completedProgramIds) ? studentDoc.completedProgramIds : []),
        ...(Array.isArray(studentDoc.completedStageProgramIds) ? studentDoc.completedStageProgramIds : []),
      ].map((x) => asString(x).toLowerCase())
    );
    for (const pid of studentDoc.selectedProgramIds) {
      const k = asString(pid).toLowerCase();
      if (k && !completedSet.has(k)) keys.add(k);
    }
  }

  if (keys.size === 0) {
    addKey(studentDoc.programId || studentDoc.currentBillableProgramId || studentDoc.programTitle || studentDoc.programName || studentDoc.plan);
  }

  return Math.max(keys.size, typeof knownEnrolmentCount === "number" ? knownEnrolmentCount : 0);
}

/**
 * Checks whether a legacy student document unambiguously refers to the paid programme.
 */
function doesLegacyStudentMatchPaidProgramme(params: {
  studentDoc?: Record<string, any> | null;
  programId?: string | null;
  programTitle?: string | null;
  knownEnrolmentCount?: number;
}): boolean {
  const student = params.studentDoc;
  if (!student || typeof student !== "object") return false;

  const distinctCount = countStudentDistinctProgrammes(student, params.knownEnrolmentCount);
  if (distinctCount > 1) return false;

  const targetPid = asString(params.programId);
  const targetTitle = normalizeTitle(params.programTitle);

  const studentPid = asString(student.programId || student.currentBillableProgramId);
  const studentTitles = [
    student.programTitle,
    student.programName,
    student.currentBillableProgramTitle,
    student.plan,
    student.course,
    student.courseName,
    student.track,
  ]
    .map(normalizeTitle)
    .filter(Boolean);

  if (targetPid && studentPid) {
    return targetPid === studentPid;
  }
  if (targetTitle && studentTitles.length > 0) {
    return studentTitles.includes(targetTitle);
  }
  // If student has a single legacy programme and no conflicting ID/title
  if (!studentPid && studentTitles.length === 0) {
    return true;
  }
  if (!targetPid && !targetTitle) {
    return true;
  }
  return false;
}

/**
 * Authoritatively resolves whether a paid enrolment is PUBLIC_GROUP, PRIVATE_MENTORSHIP,
 * or AMBIGUOUS (never silently defaulting ambiguous records to PUBLIC_GROUP).
 */
export function resolveAuthoritativeDeliveryMode(params: {
  programmeEnrollment?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  programDoc?: Record<string, any> | null;
  programId?: string | null;
  programTitle?: string | null;
  explicitDeliveryMode?: string | null;
  knownEnrolmentCount?: number;
}): AuthoritativeDeliveryMode {
  const enr = params.programmeEnrollment || null;
  const matchedEntry = findMatchingStructuredEnrolledProgram({
    studentDoc: params.studentDoc,
    programId: params.programId || enr?.programId,
    programTitle: params.programTitle || enr?.programTitle || enr?.programName,
    programmeEnrollmentId: enr?.id,
  });

  // 1. Authoritative enrolment document fields
  if (enr) {
    for (const candidate of [
      enr.deliveryType,
      enr.deliveryOption,
      enr.billingModel,
      enr.teachingMode,
      enr.mode,
    ]) {
      const classified = classifyExplicitDeliveryModeString(candidate);
      if (classified) return classified;
    }
  }

  // 2. Matching structured enrolledPrograms entry for this specific programme
  if (matchedEntry) {
    for (const candidate of [
      matchedEntry.deliveryType,
      matchedEntry.deliveryOption,
      matchedEntry.billingModel,
      matchedEntry.teachingMode,
      matchedEntry.mode,
    ]) {
      const classified = classifyExplicitDeliveryModeString(candidate);
      if (classified) return classified;
    }
  }

  // 3. Explicit server-verified payment delivery mode
  if (params.explicitDeliveryMode) {
    const classified = classifyExplicitDeliveryModeString(params.explicitDeliveryMode);
    if (classified) return classified;
  }

  // 4. Legacy student-level fields ONLY when the student unambiguously maps to this single programme
  if (
    params.studentDoc &&
    doesLegacyStudentMatchPaidProgramme({
      studentDoc: params.studentDoc,
      programId: params.programId || enr?.programId,
      programTitle: params.programTitle || enr?.programTitle || enr?.programName,
      knownEnrolmentCount: params.knownEnrolmentCount,
    })
  ) {
    for (const candidate of [
      params.studentDoc.deliveryType,
      params.studentDoc.deliveryOption,
      params.studentDoc.billingModel,
      params.studentDoc.teachingMode,
      params.studentDoc.mode,
    ]) {
      const classified = classifyExplicitDeliveryModeString(candidate);
      if (classified) return classified;
    }
  }

  // 5. Program doc default ONLY if the programme exclusively supports one delivery mode
  if (params.programDoc && typeof params.programDoc === "object") {
    const p = params.programDoc;
    const publicEnabled = p.publicGroupPricing?.enabled !== false && Number(p.publicGroupPricing?.amount ?? p.price ?? 0) > 0;
    const privateEnabled = p.privateMentorshipPricing?.enabled === true && Number(p.privateMentorshipPricing?.amount ?? 0) > 0;
    if (privateEnabled && !publicEnabled) return "PRIVATE_MENTORSHIP";
    if (publicEnabled && !privateEnabled) return "PUBLIC_GROUP";
  }

  return "AMBIGUOUS";
}

function extractPayoutRate(source: Record<string, any> | null | undefined): number {
  if (!source || typeof source !== "object") return 0;
  for (const key of [
    "tutorPayoutRate",
    "privateTutorPayoutRate",
    "payoutRate",
    "tutorCyclePayout",
    "tutorFee",
  ]) {
    const val = Number(source[key]);
    if (Number.isFinite(val) && val > 0) {
      return roundTwo(val);
    }
  }
  return 0;
}

function extractBillingCycle(
  ...sources: Array<Record<string, any> | null | undefined>
): string {
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    const raw = asString(src.billingCycle || src.cycle || src.billingInterval);
    if (raw) return raw.toLowerCase();
  }
  return "monthly";
}

/**
 * Normalizes a tutor payout basis value into one of the two supported modes.
 */
export function normalizeTutorPayoutBasis(raw: unknown): TutorPayoutBasis {
  const upper = asString(raw).toUpperCase();
  if (
    upper === "PERCENTAGE_OF_PROGRAMME_FEE" ||
    upper === "PERCENTAGE" ||
    upper === "PERCENT" ||
    upper === "PCT"
  ) {
    return "PERCENTAGE_OF_PROGRAMME_FEE";
  }
  return "FIXED_AMOUNT";
}

/**
 * Resolves the effective Naira payout per cycle for a tutor entry anchored to what
 * the parent is paying for THIS specific programme.
 *  - When payoutBasis === "PERCENTAGE_OF_PROGRAMME_FEE" and payoutPercentage > 0,
 *    computes roundTwo((programmeAgreedFee * payoutPercentage) / 100).
 *  - Otherwise returns the fixed Naira payoutRate.
 */
export function resolveEffectiveTutorPayoutRate(
  entry: {
    payoutRate?: number | null;
    payoutBasis?: TutorPayoutBasis | string | null;
    payoutPercentage?: number | null;
  },
  programmeAgreedFee?: number | null
): number {
  const basis = normalizeTutorPayoutBasis(entry?.payoutBasis);
  const pct = Number(entry?.payoutPercentage ?? 0);
  const fee = Number(programmeAgreedFee ?? 0);
  if (
    basis === "PERCENTAGE_OF_PROGRAMME_FEE" &&
    Number.isFinite(pct) &&
    pct > 0 &&
    Number.isFinite(fee) &&
    fee > 0
  ) {
    const clampedPct = Math.min(100, Math.max(0, pct));
    return roundTwo((fee * clampedPct) / 100);
  }
  const fixed = Number(entry?.payoutRate ?? 0);
  return Number.isFinite(fixed) && fixed > 0 ? roundTwo(fixed) : 0;
}

/**
 * Normalizes and deduplicates a list of enrolment-level tutor assignments (1 or more tutors
 * taking the same child on a single programme), with optional fallback to legacy single-tutor fields.
 */
export function normalizeEnrolmentTutorEntries(
  rawList: unknown,
  legacyFallback?: {
    tutorId?: unknown;
    tutorName?: unknown;
    tutorEmail?: unknown;
    payoutRate?: unknown;
    payoutBasis?: unknown;
    payoutPercentage?: unknown;
    roleLabel?: unknown;
  } | null,
  programmeAgreedFee?: number | null
): EnrolmentTutorEntry[] {
  const seen = new Set<string>();
  const normalized: EnrolmentTutorEntry[] = [];

  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const tutorId = asString(
        rec.tutorId || rec.assignedTutorId || rec.staffId || rec.instructorId || rec.id
      );
      if (isPlaceholderTutorId(tutorId) || seen.has(tutorId)) continue;
      seen.add(tutorId);

      const basis = normalizeTutorPayoutBasis(rec.payoutBasis ?? rec.payoutType);
      const rawPct = Number(rec.payoutPercentage ?? rec.percentage ?? 0);
      const payoutPercentage =
        basis === "PERCENTAGE_OF_PROGRAMME_FEE" && Number.isFinite(rawPct) && rawPct > 0
          ? roundTwo(Math.min(100, Math.max(0, rawPct)))
          : null;
      const rawRate = Number(
        rec.payoutRate ?? rec.tutorPayoutRate ?? rec.privateTutorPayoutRate ?? 0
      );
      const fallbackFixedRate = Number.isFinite(rawRate) && rawRate > 0 ? roundTwo(rawRate) : 0;
      const payoutRate =
        payoutPercentage !== null && programmeAgreedFee && programmeAgreedFee > 0
          ? resolveEffectiveTutorPayoutRate(
              { payoutBasis: basis, payoutPercentage, payoutRate: fallbackFixedRate },
              programmeAgreedFee
            )
          : fallbackFixedRate;
      const roleLabel = asString(rec.roleLabel || rec.role || rec.focus) || null;

      normalized.push({
        tutorId,
        tutorName: asString(rec.tutorName || rec.assignedTutorName || rec.name),
        tutorEmail: asString(rec.tutorEmail || rec.email),
        payoutRate,
        payoutBasis: basis,
        ...(payoutPercentage !== null ? { payoutPercentage } : {}),
        ...(roleLabel ? { roleLabel } : {}),
      });
    }
  }

  if (normalized.length === 0 && legacyFallback) {
    const legacyId = asString(legacyFallback.tutorId);
    if (!isPlaceholderTutorId(legacyId)) {
      const basis = normalizeTutorPayoutBasis(legacyFallback.payoutBasis);
      const rawPct = Number(legacyFallback.payoutPercentage ?? 0);
      const payoutPercentage =
        basis === "PERCENTAGE_OF_PROGRAMME_FEE" && Number.isFinite(rawPct) && rawPct > 0
          ? roundTwo(Math.min(100, Math.max(0, rawPct)))
          : null;
      const rawRate = Number(legacyFallback.payoutRate ?? 0);
      const fallbackFixedRate = Number.isFinite(rawRate) && rawRate > 0 ? roundTwo(rawRate) : 0;
      const payoutRate =
        payoutPercentage !== null && programmeAgreedFee && programmeAgreedFee > 0
          ? resolveEffectiveTutorPayoutRate(
              { payoutBasis: basis, payoutPercentage, payoutRate: fallbackFixedRate },
              programmeAgreedFee
            )
          : fallbackFixedRate;
      const roleLabel = asString(legacyFallback.roleLabel) || null;
      normalized.push({
        tutorId: legacyId,
        tutorName: asString(legacyFallback.tutorName),
        tutorEmail: asString(legacyFallback.tutorEmail),
        payoutRate,
        payoutBasis: basis,
        ...(payoutPercentage !== null ? { payoutPercentage } : {}),
        ...(roleLabel ? { roleLabel } : {}),
      });
    }
  }

  return normalized;
}

/**
 * Produces a concise, readable display string for one or multiple assigned tutors
 * (e.g. "CM John, Jane Doe").
 */
export function formatAssignedTutorsDisplay(
  entries: Array<{ tutorName?: string | null; tutorId?: string | null }>,
  fallbackName?: string | null
): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const entry of entries || []) {
    const name = asString(entry?.tutorName);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  if (names.length > 0) return names.join(", ");
  return asString(fallbackName);
}

/**
 * Resolves ALL valid private mentorship tutor assignments for THIS SPECIFIC programme enrolment
 * (supporting 1 or more co-tutors taking the same child on the same programme).
 * Strictly enforces multi-programme isolation: a student's tutor on Programme A NEVER
 * automatically receives payments for Programme B.
 */
export function resolvePrivateEnrolmentTutorAssignments(params: {
  programmeEnrollment?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  programId?: string | null;
  programTitle?: string | null;
  knownEnrolmentCount?: number;
}): PrivateEnrolmentTutorAssignment[] {
  const enr = params.programmeEnrollment || null;
  const student = params.studentDoc || null;
  const matchedEntry = findMatchingStructuredEnrolledProgram({
    studentDoc: student,
    programId: params.programId || enr?.programId,
    programTitle: params.programTitle || enr?.programTitle || enr?.programName,
    programmeEnrollmentId: enr?.id,
  });

  const isLegacyUnambiguous = doesLegacyStudentMatchPaidProgramme({
    studentDoc: student,
    programId: params.programId || enr?.programId,
    programTitle: params.programTitle || enr?.programTitle || enr?.programName,
    knownEnrolmentCount: params.knownEnrolmentCount,
  });

  // 1. Authoritative programme_enrollments record
  if (enr) {
    const statusUpper = asString(enr.tutorAssignmentStatus || enr.assignmentStatus || "ACTIVE").toUpperCase();
    const isInactive =
      statusUpper === "INACTIVE" || statusUpper === "REMOVED" || statusUpper === "UNASSIGNED";

    const multiEntries = normalizeEnrolmentTutorEntries(
      Array.isArray(enr.privateTutorAssignments) && enr.privateTutorAssignments.length > 0
        ? enr.privateTutorAssignments
        : Array.isArray(enr.tutorAssignments) && enr.tutorAssignments.length > 0
        ? enr.tutorAssignments
        : null
    );

    if (multiEntries.length > 0) {
      if (isInactive) return [];
      const cycle = extractBillingCycle(enr, matchedEntry, isLegacyUnambiguous ? student : null);
      const assignedAt = asString(enr.tutorAssignedAt || enr.assignedAt) || null;
      const assignedBy = asString(enr.tutorAssignedBy || enr.assignedBy) || null;
      const notes = asString(enr.tutorAssignmentNotes || enr.notes) || null;

      return multiEntries.map((entry, idx) => {
        const fallbackRate =
          multiEntries.length === 1
            ? extractPayoutRate(enr) ||
              extractPayoutRate(matchedEntry) ||
              (isLegacyUnambiguous ? extractPayoutRate(student) : 0)
            : 0;
        const payoutRate = entry.payoutRate > 0 ? entry.payoutRate : idx === 0 ? fallbackRate : 0;
        return {
          tutorId: entry.tutorId,
          tutorName: entry.tutorName || "Assigned Private Tutor",
          tutorEmail: entry.tutorEmail || "",
          payoutRate,
          payoutBasis: entry.payoutBasis || "FIXED_AMOUNT",
          payoutPercentage: entry.payoutPercentage ?? null,
          roleLabel: entry.roleLabel || null,
          billingCycle: cycle,
          assignmentStatus: "ACTIVE",
          source: "PROGRAMME_ENROLLMENT",
          assignedAt,
          assignedBy,
          notes,
        };
      });
    }

    const rawTutorId = asString(
      enr.tutorId || enr.assignedTutorId || enr.staffId || enr.instructorId
    );
    if (!isPlaceholderTutorId(rawTutorId)) {
      if (isInactive) {
        return [];
      }
      const payoutRate =
        extractPayoutRate(enr) ||
        extractPayoutRate(matchedEntry) ||
        (isLegacyUnambiguous ? extractPayoutRate(student) : 0);

      return [
        {
          tutorId: rawTutorId,
          tutorName:
            asString(enr.tutorName || enr.assignedTutorName || matchedEntry?.tutorName) ||
            "Assigned Private Tutor",
          tutorEmail: asString(enr.tutorEmail || matchedEntry?.tutorEmail),
          payoutRate,
          roleLabel: null,
          billingCycle: extractBillingCycle(enr, matchedEntry, isLegacyUnambiguous ? student : null),
          assignmentStatus: "ACTIVE",
          source: "PROGRAMME_ENROLLMENT",
          assignedAt: asString(enr.tutorAssignedAt || enr.assignedAt) || null,
          assignedBy: asString(enr.tutorAssignedBy || enr.assignedBy) || null,
          notes: asString(enr.tutorAssignmentNotes || enr.notes) || null,
        },
      ];
    }

    // If an authoritative programme_enrollments doc exists and explicitly marks tutor as unassigned/cleared,
    // do NOT leak a top-level tutorId from the student doc unless structured entry matches this exact programme.
    if (enr.tutorExplicitlyUnassigned === true) {
      return [];
    }
  }

  // 2. Structured enrolledPrograms entry matching THIS exact programme
  if (matchedEntry) {
    const statusUpper = asString(
      matchedEntry.tutorAssignmentStatus || matchedEntry.assignmentStatus || "ACTIVE"
    ).toUpperCase();
    const isInactive =
      statusUpper === "INACTIVE" || statusUpper === "REMOVED" || statusUpper === "UNASSIGNED";

    const multiEntries = normalizeEnrolmentTutorEntries(
      Array.isArray(matchedEntry.privateTutorAssignments) && matchedEntry.privateTutorAssignments.length > 0
        ? matchedEntry.privateTutorAssignments
        : Array.isArray(matchedEntry.tutorAssignments) && matchedEntry.tutorAssignments.length > 0
        ? matchedEntry.tutorAssignments
        : null
    );

    if (multiEntries.length > 0) {
      if (isInactive) return [];
      const cycle = extractBillingCycle(matchedEntry, enr, isLegacyUnambiguous ? student : null);
      const assignedAt = asString(matchedEntry.tutorAssignedAt || matchedEntry.assignedAt) || null;
      const assignedBy = asString(matchedEntry.tutorAssignedBy || matchedEntry.assignedBy) || null;
      const notes = asString(matchedEntry.tutorAssignmentNotes || matchedEntry.notes) || null;

      return multiEntries.map((entry, idx) => {
        const fallbackRate =
          multiEntries.length === 1
            ? extractPayoutRate(matchedEntry) ||
              extractPayoutRate(enr) ||
              (isLegacyUnambiguous ? extractPayoutRate(student) : 0)
            : 0;
        const payoutRate = entry.payoutRate > 0 ? entry.payoutRate : idx === 0 ? fallbackRate : 0;
        return {
          tutorId: entry.tutorId,
          tutorName: entry.tutorName || "Assigned Private Tutor",
          tutorEmail: entry.tutorEmail || "",
          payoutRate,
          payoutBasis: entry.payoutBasis || "FIXED_AMOUNT",
          payoutPercentage: entry.payoutPercentage ?? null,
          roleLabel: entry.roleLabel || null,
          billingCycle: cycle,
          assignmentStatus: "ACTIVE",
          source: "STRUCTURED_ENROLLED_PROGRAM",
          assignedAt,
          assignedBy,
          notes,
        };
      });
    }

    const rawTutorId = asString(
      matchedEntry.tutorId ||
        matchedEntry.assignedTutorId ||
        matchedEntry.staffId ||
        matchedEntry.instructorId
    );
    if (!isPlaceholderTutorId(rawTutorId)) {
      if (isInactive) {
        return [];
      }
      const payoutRate =
        extractPayoutRate(matchedEntry) ||
        extractPayoutRate(enr) ||
        (isLegacyUnambiguous ? extractPayoutRate(student) : 0);

      return [
        {
          tutorId: rawTutorId,
          tutorName:
            asString(matchedEntry.tutorName || matchedEntry.assignedTutorName) ||
            "Assigned Private Tutor",
          tutorEmail: asString(matchedEntry.tutorEmail),
          payoutRate,
          roleLabel: null,
          billingCycle: extractBillingCycle(matchedEntry, enr, isLegacyUnambiguous ? student : null),
          assignmentStatus: "ACTIVE",
          source: "STRUCTURED_ENROLLED_PROGRAM",
          assignedAt: asString(matchedEntry.tutorAssignedAt || matchedEntry.assignedAt) || null,
          assignedBy: asString(matchedEntry.tutorAssignedBy || matchedEntry.assignedBy) || null,
          notes: asString(matchedEntry.tutorAssignmentNotes || matchedEntry.notes) || null,
        },
      ];
    }

    if (matchedEntry.tutorExplicitlyUnassigned === true) {
      return [];
    }
  }

  // 3. Controlled legacy fallback: ONLY when the student has ONE unambiguous matching programme
  if (student && isLegacyUnambiguous) {
    const multiEntries = normalizeEnrolmentTutorEntries(
      Array.isArray(student.privateTutorAssignments) && student.privateTutorAssignments.length > 0
        ? student.privateTutorAssignments
        : null
    );
    if (multiEntries.length > 0) {
      const cycle = extractBillingCycle(enr, student);
      const assignedAt = asString(student.tutorAssignedAt || student.assignedAt) || null;
      const assignedBy = asString(student.tutorAssignedBy || student.assignedBy) || null;
      const notes = asString(student.tutorAssignmentNotes) || null;

      return multiEntries.map((entry, idx) => {
        const fallbackRate =
          multiEntries.length === 1 ? extractPayoutRate(enr) || extractPayoutRate(student) : 0;
        const payoutRate = entry.payoutRate > 0 ? entry.payoutRate : idx === 0 ? fallbackRate : 0;
        return {
          tutorId: entry.tutorId,
          tutorName: entry.tutorName || "Assigned Private Tutor",
          tutorEmail: entry.tutorEmail || "",
          payoutRate,
          payoutBasis: entry.payoutBasis || "FIXED_AMOUNT",
          payoutPercentage: entry.payoutPercentage ?? null,
          roleLabel: entry.roleLabel || null,
          billingCycle: cycle,
          assignmentStatus: "ACTIVE",
          source: "LEGACY_SINGLE_PROGRAMME_STUDENT",
          assignedAt,
          assignedBy,
          notes,
        };
      });
    }

    const rawTutorId = asString(
      student.tutorId ||
        student.assignedTutorId ||
        student.staffId ||
        student.assignedStaffId ||
        student.instructorId
    );
    if (!isPlaceholderTutorId(rawTutorId)) {
      const payoutRate = extractPayoutRate(enr) || extractPayoutRate(student);
      return [
        {
          tutorId: rawTutorId,
          tutorName:
            asString(student.tutorName || student.assignedTutorName || student.mentorName) ||
            "Assigned Private Tutor",
          tutorEmail: asString(student.tutorEmail),
          payoutRate,
          roleLabel: null,
          billingCycle: extractBillingCycle(enr, student),
          assignmentStatus: "ACTIVE",
          source: "LEGACY_SINGLE_PROGRAMME_STUDENT",
          assignedAt: asString(student.tutorAssignedAt || student.assignedAt) || null,
          assignedBy: asString(student.tutorAssignedBy || student.assignedBy) || null,
          notes: asString(student.tutorAssignmentNotes) || null,
        },
      ];
    }
  }

  return [];
}

/**
 * Backward-compatible single-assignment helper returning the primary private mentorship tutor.
 */
export function resolvePrivateEnrolmentTutorAssignment(params: {
  programmeEnrollment?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  programId?: string | null;
  programTitle?: string | null;
  knownEnrolmentCount?: number;
}): PrivateEnrolmentTutorAssignment | null {
  return resolvePrivateEnrolmentTutorAssignments(params)[0] ?? null;
}

/**
 * Computes kobo-safe fixed-cycle tutor payout for a PRIVATE_MENTORSHIP payment,
 * supporting both full-cycle payments and partial/instalment payments with a strict
 * cumulative cap equal to `configuredPayoutRate` per billing cycle.
 */
export function calculatePrivateMentorshipTutorPayout(params: {
  paidAmount: number;
  configuredPayoutRate: number;
  contractAmount?: number | null;
  priorCycleCreditedAmount?: number;
  priorCyclePaidAmount?: number;
}): PrivateMentorshipPayoutCalculation {
  const paid = Math.max(0, Number(params.paidAmount) || 0);
  const configuredRate = Math.max(0, Number(params.configuredPayoutRate) || 0);
  const contractRaw = Number(params.contractAmount);
  const contractAmount =
    Number.isFinite(contractRaw) && contractRaw > 0 ? roundTwo(contractRaw) : null;
  const priorCredited = Math.max(0, Number(params.priorCycleCreditedAmount) || 0);
  const priorPaid = Math.max(0, Number(params.priorCyclePaidAmount) || 0);

  const paidMinorUnits = Math.round(paid * 100);
  const configuredPayoutMinorUnits = Math.round(configuredRate * 100);
  const priorCreditedMinor = Math.round(priorCredited * 100);
  const priorPaidMinor = Math.round(priorPaid * 100);
  const contractMinor = contractAmount ? Math.round(contractAmount * 100) : 0;

  const remainingCapBeforeMinor = Math.max(0, configuredPayoutMinorUnits - priorCreditedMinor);

  if (paidMinorUnits <= 0 || configuredPayoutMinorUnits <= 0 || remainingCapBeforeMinor <= 0) {
    return {
      paidAmount: roundTwo(paidMinorUnits / 100),
      paidMinorUnits,
      configuredPayoutRate: roundTwo(configuredPayoutMinorUnits / 100),
      configuredPayoutMinorUnits,
      contractAmount,
      priorCycleCreditedAmount: roundTwo(priorCreditedMinor / 100),
      priorCyclePaidAmount: roundTwo(priorPaidMinor / 100),
      remainingCycleCapBefore: roundTwo(remainingCapBeforeMinor / 100),
      remainingCycleCapAfter: roundTwo(remainingCapBeforeMinor / 100),
      earningAmount: 0,
      earningMinorUnits: 0,
      platformRetainedAmount: roundTwo(paidMinorUnits / 100),
      platformRetainedMinorUnits: paidMinorUnits,
      isPartialPayment: contractMinor > 0 && paidMinorUnits < contractMinor,
      isCappedByCycleLimit: remainingCapBeforeMinor <= 0 && paidMinorUnits > 0,
    };
  }

  const isPartialPayment = contractMinor > 0 && paidMinorUnits < contractMinor;
  let desiredMinor: number;

  if (isPartialPayment) {
    // Cumulative proportional allocation prevents rounding drift across instalments
    // and guarantees 2+ instalments summing to 100% equal configuredPayoutRate exactly.
    const cumulativePaidMinor = Math.min(contractMinor, priorPaidMinor + paidMinorUnits);
    const targetCumulativeMinor = Math.min(
      configuredPayoutMinorUnits,
      Math.round((cumulativePaidMinor * configuredPayoutMinorUnits) / contractMinor)
    );
    desiredMinor = Math.max(0, targetCumulativeMinor - priorCreditedMinor);
  } else {
    desiredMinor = remainingCapBeforeMinor;
  }

  // Never exceed remaining cycle cap and never pay out more than the cash received in this payment
  const earningMinorUnits = Math.max(
    0,
    Math.min(remainingCapBeforeMinor, paidMinorUnits, desiredMinor)
  );
  const remainingCapAfterMinor = Math.max(0, remainingCapBeforeMinor - earningMinorUnits);
  const platformRetainedMinorUnits = Math.max(0, paidMinorUnits - earningMinorUnits);

  return {
    paidAmount: roundTwo(paidMinorUnits / 100),
    paidMinorUnits,
    configuredPayoutRate: roundTwo(configuredPayoutMinorUnits / 100),
    configuredPayoutMinorUnits,
    contractAmount,
    priorCycleCreditedAmount: roundTwo(priorCreditedMinor / 100),
    priorCyclePaidAmount: roundTwo(priorPaidMinor / 100),
    remainingCycleCapBefore: roundTwo(remainingCapBeforeMinor / 100),
    remainingCycleCapAfter: roundTwo(remainingCapAfterMinor / 100),
    earningAmount: roundTwo(earningMinorUnits / 100),
    earningMinorUnits,
    platformRetainedAmount: roundTwo(platformRetainedMinorUnits / 100),
    platformRetainedMinorUnits,
    isPartialPayment,
    isCappedByCycleLimit: earningMinorUnits >= remainingCapBeforeMinor && desiredMinor >= remainingCapBeforeMinor,
  };
}

/**
 * Generates a deterministic billing cycle key so partial payments within the same cycle
 * share a single payout cap, while renewals / subsequent billing cycles earn anew.
 */
export function buildBillingCycleKey(params: {
  explicitBillingCycleKey?: string | null;
  billingCycle?: string | null;
  paidAt?: string | null;
  periodStartAt?: string | null;
  paidThrough?: string | null;
  invoiceId?: string | null;
  isRenewal?: boolean;
}): string {
  const explicit = asString(params.explicitBillingCycleKey);
  if (explicit) return explicit;

  const cycle = (asString(params.billingCycle) || "monthly").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const invoiceId = asString(params.invoiceId);
  if (invoiceId && !params.isRenewal) {
    return `${cycle}_inv_${invoiceId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60)}`;
  }

  const anchorRaw = params.isRenewal
    ? asString(params.paidThrough || params.periodStartAt || params.paidAt)
    : asString(params.periodStartAt || params.paidThrough || params.paidAt);

  if (anchorRaw) {
    const parsed = new Date(anchorRaw);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getUTCFullYear();
      const m = String(parsed.getUTCMonth() + 1).padStart(2, "0");
      if (cycle === "termly" || cycle === "quarterly") {
        const q = Math.floor(parsed.getUTCMonth() / 3) + 1;
        return `${cycle}_${y}_Q${q}`;
      }
      if (cycle === "annual" || cycle === "annually" || cycle === "yearly") {
        return `${cycle}_${y}`;
      }
      if (cycle === "one_time" || cycle === "onetime") {
        return `one_time_${y}-${m}`;
      }
      return `${cycle}_${y}-${m}`;
    }
  }

  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${cycle}_${y}-${m}`;
}

/**
 * Single authoritative server-side decision resolver for every payment item.
 * Enforces strict separation between:
 *  - School-funded payments (excluded)
 *  - Public Group enrolments (programme-level percentage splits)
 *  - Private Mentorship enrolments (programme-specific assigned tutor fixed-cycle payout)
 *  - Missing/invalid private tutor or ambiguous delivery mode (zero payout, flagged for admin review)
 */
export function resolveAuthoritativeTutorAllocation(params: {
  isSchoolPayment?: boolean;
  billingSource?: string | null;
  programId?: string | null;
  programTitle?: string | null;
  paidAmount: number;
  contractAmount?: number | null;
  programmeEnrollment?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  programDoc?: Record<string, any> | null;
  publicGroupTutorAssignments?: ProgrammeTutorAssignment[] | null;
  explicitDeliveryMode?: string | null;
  priorCycleCreditedAmount?: number;
  priorCycleCreditedByTutor?: Record<string, number>;
  priorCyclePaidAmount?: number;
  billingCycleKey?: string | null;
  paidAt?: string | null;
  isRenewal?: boolean;
  knownEnrolmentCount?: number;
}): AuthoritativeTutorAllocationDecision {
  const paidAmount = roundTwo(Math.max(0, Number(params.paidAmount) || 0));
  const billingSourceUpper = asString(
    params.billingSource ||
      params.programmeEnrollment?.billingSource ||
      params.programmeEnrollment?.billingResponsibility
  ).toUpperCase();

  if (
    params.isSchoolPayment ||
    billingSourceUpper === "SCHOOL_FUNDED" ||
    billingSourceUpper === "SCHOOL"
  ) {
    return {
      decision: "SCHOOL_EXCLUDED",
      deliveryMode: "AMBIGUOUS",
      allocationModel: null,
      payoutMethod: null,
      paidAmount,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      allocations: [],
      requiresAdminReview: false,
      flagEnrollmentRequiresTutorAssignment: false,
      reviewReason: null,
      privateAssignment: null,
      privateAssignments: [],
      privatePayoutDetails: null,
      publicSplitDetails: null,
    };
  }

  const deliveryMode = resolveAuthoritativeDeliveryMode({
    programmeEnrollment: params.programmeEnrollment,
    studentDoc: params.studentDoc,
    programDoc: params.programDoc,
    programId: params.programId,
    programTitle: params.programTitle,
    explicitDeliveryMode: params.explicitDeliveryMode,
    knownEnrolmentCount: params.knownEnrolmentCount,
  });

  if (deliveryMode === "AMBIGUOUS") {
    return {
      decision: "AMBIGUOUS_DELIVERY_MODE",
      deliveryMode: "AMBIGUOUS",
      allocationModel: null,
      payoutMethod: null,
      paidAmount,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      allocations: [],
      requiresAdminReview: true,
      flagEnrollmentRequiresTutorAssignment: true,
      reviewReason:
        "Delivery mode is ambiguous (could not authoritatively distinguish Public Group vs Private Mentorship). Unallocated funds retained in platform balance pending administrator review.",
      privateAssignment: null,
      privateAssignments: [],
      privatePayoutDetails: null,
      publicSplitDetails: null,
    };
  }

  if (deliveryMode === "PRIVATE_MENTORSHIP") {
    // Private mentorship NEVER uses programme-level public group tutor splits.
    const privateAssignments = resolvePrivateEnrolmentTutorAssignments({
      programmeEnrollment: params.programmeEnrollment,
      studentDoc: params.studentDoc,
      programId: params.programId,
      programTitle: params.programTitle,
      knownEnrolmentCount: params.knownEnrolmentCount,
    }).filter((a) => !isPlaceholderTutorId(a.tutorId));

    const primaryAssignment = privateAssignments[0] || null;

    if (!primaryAssignment) {
      return {
        decision: "NO_VALID_PRIVATE_TUTOR",
        deliveryMode: "PRIVATE_MENTORSHIP",
        allocationModel: null,
        payoutMethod: null,
        paidAmount,
        totalAllocatedAmount: 0,
        platformRetainedAmount: paidAmount,
        allocations: [],
        requiresAdminReview: true,
        flagEnrollmentRequiresTutorAssignment: true,
        reviewReason:
          "No valid programme-specific tutor is assigned for this private mentorship enrolment. Unallocated funds retained in platform balance pending administrator assignment.",
        privateAssignment: null,
        privateAssignments: [],
        privatePayoutDetails: null,
        publicSplitDetails: null,
      };
    }

    const contractRaw =
      params.contractAmount ??
      params.programmeEnrollment?.agreedFee ??
      params.programmeEnrollment?.parentAgreedFee ??
      params.programmeEnrollment?.approvedFee ??
      params.programmeEnrollment?.tuitionFee ??
      params.programmeEnrollment?.feeAmount ??
      null;
    const contractNum = contractRaw != null && Number.isFinite(Number(contractRaw)) ? Number(contractRaw) : null;
    const effectiveFeeForPercentage =
      contractNum !== null && contractNum > 0 ? contractNum : paidAmount;

    const resolvedAssignmentsWithRates = privateAssignments.map((assignment) => {
      const effectivePayoutRate = resolveEffectiveTutorPayoutRate(
        assignment,
        effectiveFeeForPercentage
      );
      return {
        ...assignment,
        payoutRate: effectivePayoutRate,
      };
    });

    const configuredAssignments = resolvedAssignmentsWithRates.filter((a) => a.payoutRate > 0);
    if (configuredAssignments.length === 0) {
      return {
        decision: "UNCONFIGURED_PRIVATE_PAYOUT",
        deliveryMode: "PRIVATE_MENTORSHIP",
        allocationModel: null,
        payoutMethod: null,
        paidAmount,
        totalAllocatedAmount: 0,
        platformRetainedAmount: paidAmount,
        allocations: [],
        requiresAdminReview: true,
        flagEnrollmentRequiresTutorAssignment: true,
        reviewReason: `Private tutor (${formatAssignedTutorsDisplay(privateAssignments, primaryAssignment.tutorName)}) is assigned for this programme, but no positive payout rate (₦/cycle or % of programme fee) is configured. Unallocated funds retained pending administrator configuration.`,
        privateAssignment: primaryAssignment,
        privateAssignments: resolvedAssignmentsWithRates,
        privatePayoutDetails: null,
        publicSplitDetails: null,
      };
    }

    const cycleKey = buildBillingCycleKey({
      explicitBillingCycleKey: params.billingCycleKey,
      billingCycle: configuredAssignments[0].billingCycle,
      paidAt: params.paidAt,
      periodStartAt: asString(params.programmeEnrollment?.currentPeriodStartAt) || null,
      paidThrough: asString(params.programmeEnrollment?.paidThrough || params.programmeEnrollment?.nextDueDate) || null,
      invoiceId: asString(params.programmeEnrollment?.invoiceId) || null,
      isRenewal: params.isRenewal,
    });

    const paidMinorUnits = Math.round(paidAmount * 100);

    // Compute per-tutor cycle-capped payout (supports fixed Naira OR % of parent's agreed fee for THIS programme)
    const perTutorCalcs = configuredAssignments.map((assignment) => {
      const priorForTutor =
        params.priorCycleCreditedByTutor &&
        Object.prototype.hasOwnProperty.call(params.priorCycleCreditedByTutor, assignment.tutorId)
          ? Math.max(0, Number(params.priorCycleCreditedByTutor[assignment.tutorId]) || 0)
          : configuredAssignments.length === 1
          ? Math.max(0, Number(params.priorCycleCreditedAmount) || 0)
          : 0;

      const calc = calculatePrivateMentorshipTutorPayout({
        paidAmount,
        configuredPayoutRate: assignment.payoutRate,
        contractAmount: contractNum,
        priorCycleCreditedAmount: priorForTutor,
        priorCyclePaidAmount: params.priorCyclePaidAmount ?? 0,
      });

      return { assignment, calc };
    });

    // Guarantee combined payouts across all assigned co-tutors NEVER exceed cash received in this payment
    const rawTotalMinor = perTutorCalcs.reduce((sum, item) => sum + item.calc.earningMinorUnits, 0);
    let finalMinors = perTutorCalcs.map((item) => item.calc.earningMinorUnits);

    if (rawTotalMinor > paidMinorUnits && rawTotalMinor > 0) {
      const weights = perTutorCalcs.map((item) => {
        if (item.calc.earningMinorUnits <= 0) return 0;
        const capMinor = Math.round(item.calc.remainingCycleCapBefore * 100);
        return item.calc.isPartialPayment
          ? Math.max(item.calc.earningMinorUnits, Math.min(capMinor, item.calc.configuredPayoutMinorUnits))
          : Math.max(item.calc.earningMinorUnits, capMinor);
      });
      const totalWeight = weights.reduce((sum, w) => sum + w, 0) || rawTotalMinor;
      const scaled = weights.map((weight, idx) => {
        const exact = (weight * paidMinorUnits) / totalWeight;
        const floored = Math.floor(exact);
        return { idx, floored, remainder: exact - floored };
      });
      let remaining = paidMinorUnits - scaled.reduce((s, r) => s + r.floored, 0);
      scaled.sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);
      for (const row of scaled) {
        if (remaining <= 0) break;
        row.floored += 1;
        remaining -= 1;
      }
      scaled.sort((a, b) => a.idx - b.idx);
      finalMinors = scaled.map((r) => r.floored);
    }

    const totalAllocatedMinor = finalMinors.reduce((sum, m) => sum + m, 0);
    const platformRetainedMinor = Math.max(0, paidMinorUnits - totalAllocatedMinor);

    const allocations: ResolvedTutorAllocationItem[] = [];
    for (let i = 0; i < perTutorCalcs.length; i += 1) {
      const { assignment, calc } = perTutorCalcs[i];
      const earningMinorUnits = finalMinors[i];
      if (earningMinorUnits <= 0) continue;
      const earningAmount = roundTwo(earningMinorUnits / 100);
      const remainingCapAfter = roundTwo(
        Math.max(0, calc.remainingCycleCapBefore - earningAmount)
      );
      const isPercentageBasis =
        assignment.payoutBasis === "PERCENTAGE_OF_PROGRAMME_FEE" &&
        typeof assignment.payoutPercentage === "number" &&
        assignment.payoutPercentage > 0;

      allocations.push({
        tutorId: assignment.tutorId,
        tutorName: assignment.tutorName,
        tutorEmail: assignment.tutorEmail,
        allocationModel: "PRIVATE_FIXED_CYCLE",
        payoutMethod: isPercentageBasis ? "PERCENTAGE" : "FIXED_PER_CYCLE",
        deliveryMode: "PRIVATE_MENTORSHIP",
        percentage: isPercentageBasis ? assignment.payoutPercentage ?? null : null,
        configuredPayoutRate: calc.configuredPayoutRate,
        earningAmount,
        earningMinorUnits,
        billingCycle: assignment.billingCycle,
        billingCycleKey: cycleKey,
        assignmentSnapshot: {
          mode: "PRIVATE_FIXED_CYCLE",
          deliveryMode: "PRIVATE_MENTORSHIP",
          tutorId: assignment.tutorId,
          tutorName: assignment.tutorName,
          payoutRate: calc.configuredPayoutRate,
          percentage: isPercentageBasis ? assignment.payoutPercentage ?? null : null,
          billingCycle: assignment.billingCycle,
          billingCycleKey: cycleKey,
          assignedAt: assignment.assignedAt,
          assignedBy: assignment.assignedBy,
          assignmentSource: assignment.source,
          priorCycleCredited: calc.priorCycleCreditedAmount,
          remainingCycleCapAfter: remainingCapAfter,
          contractAmount: calc.contractAmount,
        },
      });
    }

    const aggregatePayoutDetails: PrivateMentorshipPayoutCalculation =
      perTutorCalcs.length === 1
        ? perTutorCalcs[0].calc
        : {
            paidAmount,
            paidMinorUnits,
            configuredPayoutRate: roundTwo(
              perTutorCalcs.reduce((sum, item) => sum + item.calc.configuredPayoutRate, 0)
            ),
            configuredPayoutMinorUnits: perTutorCalcs.reduce(
              (sum, item) => sum + item.calc.configuredPayoutMinorUnits,
              0
            ),
            contractAmount: perTutorCalcs[0].calc.contractAmount,
            priorCycleCreditedAmount: roundTwo(
              perTutorCalcs.reduce((sum, item) => sum + item.calc.priorCycleCreditedAmount, 0)
            ),
            priorCyclePaidAmount: perTutorCalcs[0].calc.priorCyclePaidAmount,
            remainingCycleCapBefore: roundTwo(
              perTutorCalcs.reduce((sum, item) => sum + item.calc.remainingCycleCapBefore, 0)
            ),
            remainingCycleCapAfter: roundTwo(
              Math.max(
                0,
                perTutorCalcs.reduce((sum, item) => sum + item.calc.remainingCycleCapBefore, 0) -
                  totalAllocatedMinor / 100
              )
            ),
            earningAmount: roundTwo(totalAllocatedMinor / 100),
            earningMinorUnits: totalAllocatedMinor,
            platformRetainedAmount: roundTwo(platformRetainedMinor / 100),
            platformRetainedMinorUnits: platformRetainedMinor,
            isPartialPayment: perTutorCalcs[0].calc.isPartialPayment,
            isCappedByCycleLimit: perTutorCalcs.every((item) => item.calc.isCappedByCycleLimit),
          };

    return {
      decision: "PRIVATE_MENTORSHIP",
      deliveryMode: "PRIVATE_MENTORSHIP",
      allocationModel: "PRIVATE_FIXED_CYCLE",
      payoutMethod: "FIXED_PER_CYCLE",
      paidAmount,
      totalAllocatedAmount: roundTwo(totalAllocatedMinor / 100),
      platformRetainedAmount: roundTwo(platformRetainedMinor / 100),
      allocations,
      requiresAdminReview: false,
      flagEnrollmentRequiresTutorAssignment: false,
      reviewReason: null,
      privateAssignment: configuredAssignments[0],
      privateAssignments: configuredAssignments,
      privatePayoutDetails: aggregatePayoutDetails,
      publicSplitDetails: null,
    };
  }

  // PUBLIC_GROUP branch: apply programme-level tutor percentage allocations
  const rawPublicAssignments = params.publicGroupTutorAssignments || [];
  const validation = validateProgrammeTutorAssignments(rawPublicAssignments);
  if (!validation.valid || validation.normalized.length === 0) {
    return {
      decision: "NO_PUBLIC_GROUP_SPLITS",
      deliveryMode: "PUBLIC_GROUP",
      allocationModel: "PUBLIC_GROUP_PERCENTAGE",
      payoutMethod: "PERCENTAGE",
      paidAmount,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      allocations: [],
      requiresAdminReview: false,
      flagEnrollmentRequiresTutorAssignment: false,
      reviewReason: null,
      privateAssignment: null,
      privatePayoutDetails: null,
      publicSplitDetails: null,
    };
  }

  const split = calculateProgrammeTutorEarningsSplit(paidAmount, validation.normalized);
  const allocations: ResolvedTutorAllocationItem[] = split.allocations
    .filter((a) => a.earningAmount > 0)
    .map((a) => ({
      tutorId: a.tutorId,
      tutorName: a.tutorName,
      tutorEmail: a.tutorEmail || "",
      allocationModel: "PUBLIC_GROUP_PERCENTAGE",
      payoutMethod: "PERCENTAGE",
      deliveryMode: "PUBLIC_GROUP",
      percentage: a.percentage,
      configuredPayoutRate: null,
      earningAmount: a.earningAmount,
      earningMinorUnits: a.earningMinorUnits,
      billingCycle: null,
      billingCycleKey: null,
      assignmentSnapshot: {
        mode: "PUBLIC_GROUP_PERCENTAGE",
        deliveryMode: "PUBLIC_GROUP",
        tutorId: a.tutorId,
        tutorName: a.tutorName,
        payoutRate: null,
        percentage: a.percentage,
        billingCycle: null,
        billingCycleKey: null,
        assignmentSource: "PROGRAM_INTERNAL_STAFF",
      },
    }));

  return {
    decision: "PUBLIC_GROUP",
    deliveryMode: "PUBLIC_GROUP",
    allocationModel: "PUBLIC_GROUP_PERCENTAGE",
    payoutMethod: "PERCENTAGE",
    paidAmount,
    totalAllocatedAmount: split.totalTutorAmount,
    platformRetainedAmount: split.platformRetainedAmount,
    allocations,
    requiresAdminReview: false,
    flagEnrollmentRequiresTutorAssignment: false,
    reviewReason: null,
    privateAssignment: null,
    privatePayoutDetails: null,
    publicSplitDetails: split,
  };
}

/**
 * Deterministic Firestore document ID for a single tutor's programme earning record.
 * Guarantees idempotency across retries, duplicate webhook deliveries, and concurrent verify calls.
 */
export function buildProgrammeTutorEarningDocId(params: {
  paymentReference: string;
  tutorId: string;
  itemKey?: string | null;
  reallocationTag?: string | null;
}): string {
  const safeRef = asString(params.paymentReference)
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 75);
  const safeTutor = asString(params.tutorId)
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 40);
  const safeItem = asString(params.itemKey)
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 36);
  const safeRealloc = asString(params.reallocationTag)
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 24);

  const parts = ["prog_earn", safeRef];
  if (safeItem) parts.push(safeItem);
  parts.push(safeTutor);
  if (safeRealloc) parts.push(safeRealloc);
  return parts.join("_");
}

/**
 * Builds immutable `programmeTutorEarnings` ledger records for a confirmed PUBLIC_GROUP payment.
 * Preserved for backward compatibility with existing callers & unit tests.
 */
export function buildProgrammeTutorEarningRecords(params: {
  paymentReference: string;
  itemKey?: string | null;
  programmeEnrollmentId?: string | null;
  programId: string;
  programTitle: string;
  studentId?: string | null;
  studentName: string;
  payerId?: string | null;
  payerRole: string;
  grossPaymentAmount: number;
  currency?: string;
  paymentSource: string;
  paidAt?: string;
  nowIso?: string;
  assignments: ProgrammeTutorAssignment[];
}): {
  split: ProgrammeTutorSplitCalculation;
  records: ProgrammeTutorEarningRecord[];
} {
  const split = calculateProgrammeTutorEarningsSplit(
    params.grossPaymentAmount,
    params.assignments
  );
  const nowIso = params.nowIso || new Date().toISOString();
  const paidAt = params.paidAt || nowIso;
  const currency = asString(params.currency || "NGN").toUpperCase() || "NGN";

  const snapshotAssignments = split.allocations.map((a) => ({
    tutorId: a.tutorId,
    tutorName: a.tutorName,
    percentage: a.percentage,
  }));

  const records: ProgrammeTutorEarningRecord[] = split.allocations
    .filter((a) => a.earningAmount > 0)
    .map((a) => ({
      id: buildProgrammeTutorEarningDocId({
        paymentReference: params.paymentReference,
        tutorId: a.tutorId,
        itemKey: params.itemKey,
      }),
      paymentReference: asString(params.paymentReference),
      itemKey: asString(params.itemKey) || null,
      programmeEnrollmentId: asString(params.programmeEnrollmentId) || null,
      programId: asString(params.programId),
      programTitle: asString(params.programTitle) || "Programme",
      studentId: asString(params.studentId) || null,
      studentName: asString(params.studentName) || "Student",
      payerId: asString(params.payerId) || null,
      payerRole: asString(params.payerRole) || "student",
      tutorId: a.tutorId,
      tutorName: a.tutorName,
      tutorEmail: a.tutorEmail || "",
      grossPaymentAmount: split.grossPaymentAmount,
      percentage: a.percentage,
      earningAmount: a.earningAmount,
      currency,
      earningSource: "PROGRAMME_ENROLMENT",
      allocationModel: "PUBLIC_GROUP_PERCENTAGE",
      payoutMethod: "PERCENTAGE",
      deliveryMode: "PUBLIC_GROUP",
      configuredPayoutRate: null,
      billingCycle: null,
      billingCycleKey: null,
      contractAmount: split.grossPaymentAmount,
      paymentSource: asString(params.paymentSource) || "PAYSTACK",
      status: "APPROVED",
      paidAt,
      createdAt: nowIso,
      updatedAt: nowIso,
      reversedAt: null,
      reversedBy: null,
      reversalReason: null,
      clawbackDeficit: 0,
      requiresFinancialReview: false,
      reallocationGroupId: null,
      assignmentSnapshot: {
        mode: "PUBLIC_GROUP_PERCENTAGE",
        deliveryMode: "PUBLIC_GROUP",
        tutorId: a.tutorId,
        tutorName: a.tutorName,
        payoutRate: null,
        percentage: a.percentage,
        billingCycle: null,
        billingCycleKey: null,
        assignmentSource: "PROGRAM_INTERNAL_STAFF",
      },
      allocationSnapshot: {
        totalTutorPercentage: split.totalTutorPercentage,
        platformRetainedPercentage: split.platformRetainedPercentage,
        assignments: snapshotAssignments,
      },
    }));

  return { split, records };
}

/**
 * Builds immutable `programmeTutorEarnings` ledger records directly from an
 * `AuthoritativeTutorAllocationDecision` (supports both PUBLIC_GROUP_PERCENTAGE
 * and PRIVATE_FIXED_CYCLE models cleanly).
 */
export function buildLedgerRecordsFromAllocationDecision(params: {
  decision: AuthoritativeTutorAllocationDecision;
  paymentReference: string;
  itemKey?: string | null;
  programmeEnrollmentId?: string | null;
  programId: string;
  programTitle: string;
  studentId?: string | null;
  studentName: string;
  payerId?: string | null;
  payerRole: string;
  currency?: string;
  paymentSource: string;
  paidAt?: string;
  nowIso?: string;
  reallocationGroupId?: string | null;
  reallocationTag?: string | null;
}): ProgrammeTutorEarningRecord[] {
  const { decision } = params;
  if (!decision.allocations || decision.allocations.length === 0) {
    return [];
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const paidAt = params.paidAt || nowIso;
  const currency = asString(params.currency || "NGN").toUpperCase() || "NGN";

  const snapshotAssignments =
    decision.publicSplitDetails?.allocations.map((a) => ({
      tutorId: a.tutorId,
      tutorName: a.tutorName,
      percentage: a.percentage,
    })) ||
    decision.allocations.map((a) => ({
      tutorId: a.tutorId,
      tutorName: a.tutorName,
      percentage: a.percentage ?? 0,
    }));

  const totalTutorPct = decision.publicSplitDetails?.totalTutorPercentage ?? 0;
  const platformPct = decision.publicSplitDetails?.platformRetainedPercentage ?? 0;

  return decision.allocations
    .filter((item) => item.earningAmount > 0)
    .map((item) => ({
      id: buildProgrammeTutorEarningDocId({
        paymentReference: params.paymentReference,
        tutorId: item.tutorId,
        itemKey: params.itemKey,
        reallocationTag: params.reallocationTag,
      }),
      paymentReference: asString(params.paymentReference),
      itemKey: asString(params.itemKey) || null,
      programmeEnrollmentId: asString(params.programmeEnrollmentId) || null,
      programId: asString(params.programId),
      programTitle: asString(params.programTitle) || "Programme",
      studentId: asString(params.studentId) || null,
      studentName: asString(params.studentName) || "Student",
      payerId: asString(params.payerId) || null,
      payerRole: asString(params.payerRole) || "student",
      tutorId: item.tutorId,
      tutorName: item.tutorName,
      tutorEmail: item.tutorEmail || "",
      grossPaymentAmount: decision.paidAmount,
      percentage: item.percentage ?? 0,
      earningAmount: item.earningAmount,
      currency,
      earningSource: "PROGRAMME_ENROLMENT",
      allocationModel: item.allocationModel,
      payoutMethod: item.payoutMethod,
      deliveryMode: item.deliveryMode,
      configuredPayoutRate: item.configuredPayoutRate,
      billingCycle: item.billingCycle,
      billingCycleKey: item.billingCycleKey,
      contractAmount: decision.privatePayoutDetails?.contractAmount ?? decision.paidAmount,
      paymentSource: asString(params.paymentSource) || "PAYSTACK",
      status: "APPROVED",
      paidAt,
      createdAt: nowIso,
      updatedAt: nowIso,
      reversedAt: null,
      reversedBy: null,
      reversalReason: null,
      clawbackDeficit: 0,
      requiresFinancialReview: false,
      reallocationGroupId: asString(params.reallocationGroupId) || null,
      assignmentSnapshot: item.assignmentSnapshot,
      allocationSnapshot: {
        totalTutorPercentage: totalTutorPct,
        platformRetainedPercentage: platformPct,
        assignments: snapshotAssignments,
      },
    }));
}

/**
 * Computes safe wallet balance deduction when reversing a tutor earning.
 * Never drives `availableBalance` negative; records any shortfall as `clawbackDeficit`
 * so finance admins can reconcile withdrawn funds cleanly.
 */
export function computeWalletReversalAdjustment(params: {
  currentAvailableBalance: number;
  currentLifetimeEarned: number;
  currentProgrammeEarnedTotal?: number;
  currentPublicGroupEarnedTotal?: number;
  currentPrivateMentorshipEarnedTotal?: number;
  allocationModel?: TutorAllocationModel | null;
  reversalAmount: number;
}): {
  nextAvailableBalance: number;
  nextLifetimeEarned: number;
  nextProgrammeEarnedTotal: number;
  nextPublicGroupEarnedTotal: number;
  nextPrivateMentorshipEarnedTotal: number;
  deductedFromAvailable: number;
  clawbackDeficit: number;
  requiresFinancialReview: boolean;
} {
  const avail = Math.max(0, Number(params.currentAvailableBalance) || 0);
  const lifetime = Math.max(0, Number(params.currentLifetimeEarned) || 0);
  const progTotal = Math.max(0, Number(params.currentProgrammeEarnedTotal) || 0);
  const pubTotal = Math.max(0, Number(params.currentPublicGroupEarnedTotal) || 0);
  const privTotal = Math.max(0, Number(params.currentPrivateMentorshipEarnedTotal) || 0);
  const rev = Math.max(0, Number(params.reversalAmount) || 0);

  const availMinor = Math.round(avail * 100);
  const lifetimeMinor = Math.round(lifetime * 100);
  const progMinor = Math.round(progTotal * 100);
  const pubMinor = Math.round(pubTotal * 100);
  const privMinor = Math.round(privTotal * 100);
  const revMinor = Math.round(rev * 100);

  const deductedMinor = Math.min(availMinor, revMinor);
  const deficitMinor = Math.max(0, revMinor - deductedMinor);
  const nextAvailMinor = Math.max(0, availMinor - deductedMinor);
  const nextLifetimeMinor = Math.max(0, lifetimeMinor - revMinor);
  const nextProgMinor = Math.max(0, progMinor - revMinor);

  const isPrivate = params.allocationModel === "PRIVATE_FIXED_CYCLE";
  const nextPubMinor = isPrivate ? pubMinor : Math.max(0, pubMinor - revMinor);
  const nextPrivMinor = isPrivate ? Math.max(0, privMinor - revMinor) : privMinor;

  return {
    nextAvailableBalance: roundTwo(nextAvailMinor / 100),
    nextLifetimeEarned: roundTwo(nextLifetimeMinor / 100),
    nextProgrammeEarnedTotal: roundTwo(nextProgMinor / 100),
    nextPublicGroupEarnedTotal: roundTwo(nextPubMinor / 100),
    nextPrivateMentorshipEarnedTotal: roundTwo(nextPrivMinor / 100),
    deductedFromAvailable: roundTwo(deductedMinor / 100),
    clawbackDeficit: roundTwo(deficitMinor / 100),
    requiresFinancialReview: deficitMinor > 0,
  };
}

/**
 * Helper to identify whether a ledger record is a Private Mentorship fixed-cycle earning.
 */
export function isPrivateMentorshipEarningRecord(rec: Record<string, any>): boolean {
  const model = asString(rec?.allocationModel).toUpperCase();
  const method = asString(rec?.payoutMethod).toUpperCase();
  const mode = asString(rec?.deliveryMode).toUpperCase();
  return (
    model === "PRIVATE_FIXED_CYCLE" ||
    method === "FIXED_PER_CYCLE" ||
    mode === "PRIVATE_MENTORSHIP"
  );
}

/**
 * Aggregates programme-based earnings (split clearly into Public Group % and
 * Private Mentorship fixed-cycle), assigned programmes, and school-based/direct
 * compensation for admin & tutor dashboards.
 */
export function summarizeProgrammeTutorEarnings(params: {
  earnings: Array<Record<string, any>>;
  programs: Array<Record<string, any>>;
  staff?: Array<Record<string, any>>;
  wallets?: Array<Record<string, any>>;
  legacyPayments?: Array<Record<string, any>>;
  filterTutorId?: string | null;
}): ProgrammeTutorEarningsSummaryReport {
  const filterTutorId = asString(params.filterTutorId) || null;
  const staffMap = new Map<string, { name: string; email: string }>();
  for (const s of params.staff || []) {
    const id = asString(s.id ?? s.uid);
    if (!id) continue;
    staffMap.set(id, {
      name: asString(s.name ?? s.displayName ?? s.fullName ?? s.email) || "Faculty Tutor",
      email: asString(s.email),
    });
  }

  const walletMap = new Map<string, { availableBalance: number; lifetimeEarned: number }>();
  for (const w of params.wallets || []) {
    const id = asString(w.staffId ?? w.id);
    if (!id) continue;
    walletMap.set(id, {
      availableBalance: roundTwo(Number(w.availableBalance || 0)),
      lifetimeEarned: roundTwo(Number(w.lifetimeEarned || 0)),
    });
  }

  const tutorSummaries = new Map<string, PerTutorProgrammeEarningsSummary>();
  const ensureTutor = (tutorId: string, fallbackName?: string, fallbackEmail?: string) => {
    let entry = tutorSummaries.get(tutorId);
    if (!entry) {
      const st = staffMap.get(tutorId);
      const w = walletMap.get(tutorId);
      entry = {
        tutorId,
        tutorName: st?.name || asString(fallbackName) || "Faculty Tutor",
        tutorEmail: st?.email || asString(fallbackEmail),
        assignedProgrammes: [],
        privateMentorshipAssignments: [],
        totalEnrolmentCount: 0,
        publicGroupEnrolmentCount: 0,
        privateMentorshipPaymentCount: 0,
        programmeApprovedTotal: 0,
        programmePaidTotal: 0,
        programmeReversedTotal: 0,
        programmeBasedTotal: 0,
        publicGroupProgrammeTotal: 0,
        privateMentorshipTotal: 0,
        schoolBasedAndDirectTotal: 0,
        walletAvailableBalance: w?.availableBalance ?? 0,
        walletLifetimeEarned: w?.lifetimeEarned ?? 0,
      };
      tutorSummaries.set(tutorId, entry);
    }
    return entry;
  };

  let configuredProgrammesCount = 0;

  for (const prog of params.programs || []) {
    const programId = asString(prog.id);
    const programTitle = asString(prog.title ?? prog.name ?? "Programme");
    const programmeFee =
      Number(
        prog.publicGroupPricing?.amount ??
          prog.pricingConfig?.amount ??
          prog.price ??
          prog.tuitionFee ??
          0
      ) || 0;
    const assignments = normalizeProgrammeTutorAssignments(prog.tutorAssignments);
    if (assignments.length > 0) {
      configuredProgrammesCount += 1;
    }

    for (const assignment of assignments) {
      if (filterTutorId && assignment.tutorId !== filterTutorId) continue;
      const summary = ensureTutor(
        assignment.tutorId,
        assignment.tutorName,
        assignment.tutorEmail
      );
      if (!summary.assignedProgrammes.some((p) => p.programId === programId)) {
        summary.assignedProgrammes.push({
          programId,
          programTitle,
          programmeFee: roundTwo(programmeFee),
          percentage: assignment.percentage,
          estimatedPerEnrolment: roundTwo((programmeFee * assignment.percentage) / 100),
          enrolmentCount: 0,
          totalGenerated: 0,
          approvedAmount: 0,
          paidAmount: 0,
          reversedAmount: 0,
        });
      }
    }
  }

  let programmeBasedTotal = 0;
  let publicGroupProgrammeTotal = 0;
  let privateMentorshipTotal = 0;
  let programmeApprovedTotal = 0;
  let programmePaidTotal = 0;
  let programmeReversedTotal = 0;
  let flaggedClawbackCount = 0;
  const activePaymentRefs = new Set<string>();
  const publicGroupRefs = new Set<string>();
  const privateMentorshipRefs = new Set<string>();
  const programmePaymentRefs = new Set<string>();

  for (const rec of params.earnings || []) {
    const tutorId = asString(rec.tutorId);
    if (!tutorId) continue;
    const ref = asString(rec.paymentReference);
    if (ref) programmePaymentRefs.add(ref);
    if (filterTutorId && tutorId !== filterTutorId) continue;

    const status = asString(rec.status || "APPROVED").toUpperCase();
    const amount = roundTwo(Math.max(0, Number(rec.earningAmount || 0)));
    const isPrivate = isPrivateMentorshipEarningRecord(rec);
    const summary = ensureTutor(tutorId, rec.tutorName, rec.tutorEmail);
    const programId = asString(rec.programId);
    const programTitle = asString(rec.programTitle || "Programme");
    const percentage = Number(rec.percentage || 0);

    if (rec.requiresFinancialReview && Number(rec.clawbackDeficit || 0) > 0) {
      flaggedClawbackCount += 1;
    }

    if (isPrivate) {
      const enrKey =
        asString(rec.programmeEnrollmentId) ||
        `${asString(rec.studentId || rec.studentName)}::${programId || programTitle}`;
      let privRow = summary.privateMentorshipAssignments.find(
        (p) =>
          (p.programmeEnrollmentId && p.programmeEnrollmentId === asString(rec.programmeEnrollmentId)) ||
          `${p.studentId || p.studentName}::${p.programId || p.programTitle}` === enrKey
      );
      if (!privRow) {
        privRow = {
          programmeEnrollmentId: asString(rec.programmeEnrollmentId) || null,
          programId,
          programTitle,
          studentId: asString(rec.studentId) || null,
          studentName: asString(rec.studentName || "Student"),
          configuredPayoutRate: roundTwo(
            Number(rec.configuredPayoutRate ?? rec.assignmentSnapshot?.payoutRate ?? amount)
          ),
          billingCycle: asString(rec.billingCycle || rec.assignmentSnapshot?.billingCycle || "monthly"),
          paymentCount: 0,
          totalGenerated: 0,
          reversedAmount: 0,
        };
        summary.privateMentorshipAssignments.push(privRow);
      }

      if (status === "REVERSED") {
        programmeReversedTotal = roundTwo(programmeReversedTotal + amount);
        summary.programmeReversedTotal = roundTwo(summary.programmeReversedTotal + amount);
        privRow.reversedAmount = roundTwo(privRow.reversedAmount + amount);
      } else {
        if (ref) {
          activePaymentRefs.add(ref);
          privateMentorshipRefs.add(ref);
        }
        programmeBasedTotal = roundTwo(programmeBasedTotal + amount);
        privateMentorshipTotal = roundTwo(privateMentorshipTotal + amount);
        summary.programmeBasedTotal = roundTwo(summary.programmeBasedTotal + amount);
        summary.privateMentorshipTotal = roundTwo(summary.privateMentorshipTotal + amount);
        summary.totalEnrolmentCount += 1;
        summary.privateMentorshipPaymentCount += 1;
        privRow.paymentCount += 1;
        privRow.totalGenerated = roundTwo(privRow.totalGenerated + amount);

        if (status === "PAID") {
          programmePaidTotal = roundTwo(programmePaidTotal + amount);
          summary.programmePaidTotal = roundTwo(summary.programmePaidTotal + amount);
        } else {
          programmeApprovedTotal = roundTwo(programmeApprovedTotal + amount);
          summary.programmeApprovedTotal = roundTwo(summary.programmeApprovedTotal + amount);
        }
      }
      continue;
    }

    // Public Group Percentage Record
    let progSummary = summary.assignedProgrammes.find((p) => p.programId === programId);
    if (!progSummary && programId) {
      progSummary = {
        programId,
        programTitle,
        programmeFee: roundTwo(Number(rec.grossPaymentAmount || 0)),
        percentage,
        estimatedPerEnrolment: roundTwo(
          (Number(rec.grossPaymentAmount || 0) * percentage) / 100
        ),
        enrolmentCount: 0,
        totalGenerated: 0,
        approvedAmount: 0,
        paidAmount: 0,
        reversedAmount: 0,
      };
      summary.assignedProgrammes.push(progSummary);
    }

    if (status === "REVERSED") {
      programmeReversedTotal = roundTwo(programmeReversedTotal + amount);
      summary.programmeReversedTotal = roundTwo(summary.programmeReversedTotal + amount);
      if (progSummary) {
        progSummary.reversedAmount = roundTwo(progSummary.reversedAmount + amount);
      }
    } else {
      if (ref) {
        activePaymentRefs.add(ref);
        publicGroupRefs.add(ref);
      }
      programmeBasedTotal = roundTwo(programmeBasedTotal + amount);
      publicGroupProgrammeTotal = roundTwo(publicGroupProgrammeTotal + amount);
      summary.programmeBasedTotal = roundTwo(summary.programmeBasedTotal + amount);
      summary.publicGroupProgrammeTotal = roundTwo(summary.publicGroupProgrammeTotal + amount);
      summary.totalEnrolmentCount += 1;
      summary.publicGroupEnrolmentCount += 1;

      if (status === "PAID") {
        programmePaidTotal = roundTwo(programmePaidTotal + amount);
        summary.programmePaidTotal = roundTwo(summary.programmePaidTotal + amount);
        if (progSummary) {
          progSummary.paidAmount = roundTwo(progSummary.paidAmount + amount);
        }
      } else {
        programmeApprovedTotal = roundTwo(programmeApprovedTotal + amount);
        summary.programmeApprovedTotal = roundTwo(summary.programmeApprovedTotal + amount);
        if (progSummary) {
          progSummary.approvedAmount = roundTwo(progSummary.approvedAmount + amount);
        }
      }

      if (progSummary) {
        progSummary.enrolmentCount += 1;
        progSummary.totalGenerated = roundTwo(progSummary.totalGenerated + amount);
      }
    }
  }

  // School-based & direct compensation (strictly excluding payments already allocated through programmeTutorEarnings
  // AND excluding unallocated payments held for admin review)
  let schoolBasedAndDirectTotal = 0;
  let pendingReviewPaymentsCount = 0;
  const paidStatuses = new Set(["PAID", "COMPLETED", "SUCCESS", "SUCCESSFUL", "APPROVED", "CONFIRMED", "VERIFIED"]);

  for (const payment of params.legacyPayments || []) {
    if (
      asString(payment.tutorAllocationStatus).toUpperCase() === "REQUIRES_ADMIN_REVIEW" ||
      payment.unallocatedTutorFundsHeld === true
    ) {
      pendingReviewPaymentsCount += 1;
      continue;
    }

    const status = asString(payment.status ?? payment.paymentStatus).toUpperCase();
    if (!paidStatuses.has(status)) continue;

    const ref = asString(payment.reference ?? payment.id);
    if (payment.programmeTutorEarningsAllocated || (ref && programmePaymentRefs.has(ref))) {
      continue;
    }

    const tid = asString(payment.tutorId ?? payment.staffId ?? payment.assignedTutorId);
    if (!tid || isPlaceholderTutorId(tid)) continue;
    if (filterTutorId && tid !== filterTutorId) continue;

    const amt = roundTwo(
      Math.max(
        0,
        Number(
          payment.walletCreditedAmount ??
            payment.tutorPayoutRate ??
            payment.baseAmount ??
            payment.amount ??
            0
        )
      )
    );
    if (amt <= 0) continue;

    schoolBasedAndDirectTotal = roundTwo(schoolBasedAndDirectTotal + amt);
    const summary = ensureTutor(tid, payment.tutorName ?? payment.staffName);
    summary.schoolBasedAndDirectTotal = roundTwo(summary.schoolBasedAndDirectTotal + amt);
  }

  const perTutor = Array.from(tutorSummaries.values()).sort(
    (a, b) => b.programmeBasedTotal - a.programmeBasedTotal
  );

  return {
    programmeBasedTotal,
    publicGroupProgrammeTotal,
    privateMentorshipTotal,
    programmeApprovedTotal,
    programmePaidTotal,
    programmeReversedTotal,
    schoolBasedAndDirectTotal,
    configuredProgrammesCount,
    activeProgrammeEnrolmentCount: activePaymentRefs.size,
    publicGroupPaymentCount: publicGroupRefs.size,
    privateMentorshipPaymentCount: privateMentorshipRefs.size,
    flaggedClawbackCount,
    pendingReviewPaymentsCount,
    perTutor,
  };
}
