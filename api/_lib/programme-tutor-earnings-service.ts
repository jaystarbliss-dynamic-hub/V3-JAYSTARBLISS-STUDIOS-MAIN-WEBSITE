import { FieldValue } from "firebase-admin/firestore";
import {
  buildBillingCycleKey,
  buildLedgerRecordsFromAllocationDecision,
  computeWalletReversalAdjustment,
  formatAssignedTutorsDisplay,
  isPrivateMentorshipEarningRecord,
  normalizeEnrolmentTutorEntries,
  normalizeProgrammeTutorAssignments,
  normalizeTutorPayoutBasis,
  resolveAuthoritativeDeliveryMode,
  resolveAuthoritativeTutorAllocation,
  resolveEffectiveTutorPayoutRate,
  validateProgrammeTutorAssignments,
  type AuthoritativeTutorAllocationDecision,
  type EnrolmentTutorEntry,
  type ProgrammeTutorAssignment,
  type ProgrammeTutorEarningRecord,
  type TutorPayoutBasis,
} from "./programme-tutor-earnings-core.ts";

/**
 * Authoritative Firestore service for Programme-Specific Tutor Assignment & Revenue Allocation:
 *  - Resolves every non-school payment through the single authoritative resolver:
 *      • PUBLIC_GROUP → programme-level percentage splits from private `programInternalStaff/{programId}`
 *      • PRIVATE_MENTORSHIP → programme-specific assigned tutor fixed-cycle payout (`tutorPayoutRate`)
 *        with proportional partial-payment capping per billing cycle
 *      • Missing/invalid private tutor or ambiguous delivery mode → zero tutor payout, funds held in
 *        platform balance, payment + enrolment flagged for admin review
 *      • School-funded payments → excluded (preserves institutional school billing isolation)
 *  - Idempotent deterministic `programmeTutorEarnings` ledger writes + atomic `staffWallets` updates
 *  - Clean reversals for both public group and private mentorship earnings (with clawback deficit safety)
 *  - Controlled audited reassignment (reverses old rows + creates new immutable rows; never overwrites history)
 *  - Programme-isolated student tutor assignment updates (never overwrites other enrolled programmes)
 */

function asString(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : value == null
    ? ""
    : String(value).trim();
}

function roundTwo(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeTitle(value: unknown): string {
  return asString(value).toLowerCase().replace(/\s+/g, " ").trim();
}

export interface ResolvedProgrammeSplitConfig {
  programId: string;
  programTitle: string;
  programDoc: Record<string, any> | null;
  tutorAssignments: ProgrammeTutorAssignment[];
}

export interface AllocateProgrammeTutorEarningsInput {
  paymentReference: string;
  itemKey?: string | null;
  programId?: string | null;
  programTitle?: string | null;
  programmeEnrollmentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  payerId?: string | null;
  payerRole?: string | null;
  paidAmount: number;
  contractAmount?: number | null;
  currency?: string;
  paymentSource: string;
  paidAt?: string | null;
  explicitDeliveryMode?: string | null;
  billingSource?: string | null;
  isSchoolPayment?: boolean;
  isRenewal?: boolean;
  billingCycleKey?: string | null;
  /** Optional pre-loaded docs to save Firestore reads when caller already fetched them */
  preResolvedConfig?: ResolvedProgrammeSplitConfig | null;
  preloadedEnrollment?: Record<string, any> | null;
  preloadedStudentDoc?: Record<string, any> | null;
  /** Internal tags used during controlled audited reallocation */
  reallocationGroupId?: string | null;
  reallocationTag?: string | null;
  /** Non-cash complimentary make-up / same-week recovery guard */
  isComplimentaryMakeUp?: boolean;
  sessionBillingKind?: 'STANDARD' | 'SAME_WEEK_MAKEUP' | 'COMPLIMENTARY_MAKEUP' | string | null;
}

export interface AllocateProgrammeTutorEarningsResult {
  allocated: boolean;
  alreadyAllocated: boolean;
  decision: AuthoritativeTutorAllocationDecision["decision"];
  deliveryMode: AuthoritativeTutorAllocationDecision["deliveryMode"];
  allocationModel: AuthoritativeTutorAllocationDecision["allocationModel"];
  payoutMethod: AuthoritativeTutorAllocationDecision["payoutMethod"];
  requiresAdminReview: boolean;
  reviewReason: string | null;
  programId: string | null;
  programTitle: string | null;
  createdCount: number;
  totalAllocatedAmount: number;
  platformRetainedAmount: number;
  records: ProgrammeTutorEarningRecord[];
}

export interface ReverseProgrammeTutorEarningsInput {
  paymentReference: string;
  itemKey?: string | null;
  reason: string;
  actorUid: string;
  actorName?: string;
  source?: string;
}

export interface ReverseProgrammeTutorEarningsResult {
  reversedCount: number;
  alreadyReversedCount: number;
  totalReversedAmount: number;
  totalClawbackDeficit: number;
  flaggedTutors: Array<{
    tutorId: string;
    tutorName: string;
    clawbackDeficit: number;
  }>;
}

/**
 * Loads the Firestore `programs` document and its private `programInternalStaff`
 * public-group percentage split configuration.
 */
export async function resolveProgrammeSplitConfig(
  db: FirebaseFirestore.Firestore,
  params: {
    programId?: string | null;
    programTitle?: string | null;
    programmeEnrollmentId?: string | null;
  }
): Promise<ResolvedProgrammeSplitConfig | null> {
  let targetProgramId = asString(params.programId);
  let targetProgramTitle = asString(params.programTitle);

  if (!targetProgramId && params.programmeEnrollmentId) {
    const enrSnap = await db
      .collection("programme_enrollments")
      .doc(asString(params.programmeEnrollmentId))
      .get()
      .catch(() => null);
    if (enrSnap?.exists) {
      const enr = enrSnap.data() || {};
      targetProgramId = asString(enr.programId || enr.programmeId);
      targetProgramTitle =
        targetProgramTitle || asString(enr.programTitle || enr.programName);
    }
  }

  let matchedDoc: { id: string; data: Record<string, any> } | null = null;

  if (
    targetProgramId &&
    targetProgramId !== "assigned_student_plan" &&
    targetProgramId !== "custom_billing" &&
    targetProgramId !== "parent_multi_tuition" &&
    targetProgramId !== "core_program"
  ) {
    const directSnap = await db
      .collection("programs")
      .doc(targetProgramId)
      .get()
      .catch(() => null);
    if (directSnap?.exists) {
      matchedDoc = { id: directSnap.id, data: directSnap.data() || {} };
    }
  }

  if (!matchedDoc && targetProgramTitle) {
    const normalizedTarget = normalizeTitle(targetProgramTitle);
    const progsSnap = await db
      .collection("programs")
      .limit(250)
      .get()
      .catch(() => null);
    if (progsSnap) {
      for (const docSnap of progsSnap.docs) {
        const d = docSnap.data() || {};
        const t = normalizeTitle(d.title || d.name);
        if (t && t === normalizedTarget) {
          matchedDoc = { id: docSnap.id, data: d };
          break;
        }
      }
    }
  }

  if (!matchedDoc) return null;

  // Private storage first: programInternalStaff/{programId} (never exposed publicly)
  const privateStaffSnap = await db
    .collection("programInternalStaff")
    .doc(matchedDoc.id)
    .get()
    .catch(() => null);
  const privateStaffData = privateStaffSnap?.exists
    ? privateStaffSnap.data() || {}
    : null;

  const rawAssignments =
    privateStaffData?.tutorAssignments ?? matchedDoc.data.tutorAssignments;
  const normalized = normalizeProgrammeTutorAssignments(rawAssignments);
  if (normalized.length === 0) {
    return {
      programId: matchedDoc.id,
      programTitle:
        asString(matchedDoc.data.title || matchedDoc.data.name) ||
        targetProgramTitle ||
        "Programme",
      programDoc: matchedDoc.data,
      tutorAssignments: [],
    };
  }

  const validation = validateProgrammeTutorAssignments(normalized);
  if (!validation.valid) {
    console.warn(
      `[programme-tutor-earnings] Ignoring invalid public-group tutorAssignments on program ${matchedDoc.id}:`,
      validation.errors
    );
    return {
      programId: matchedDoc.id,
      programTitle:
        asString(matchedDoc.data.title || matchedDoc.data.name) ||
        targetProgramTitle ||
        "Programme",
      programDoc: matchedDoc.data,
      tutorAssignments: [],
    };
  }

  return {
    programId: matchedDoc.id,
    programTitle:
      asString(matchedDoc.data.title || matchedDoc.data.name) ||
      targetProgramTitle ||
      "Programme",
    programDoc: matchedDoc.data,
    tutorAssignments: validation.normalized,
  };
}

/**
 * Legacy helper retained for backward compatibility with callers checking public-group splits.
 */
export async function programHasConfiguredTutorAssignments(
  db: FirebaseFirestore.Firestore,
  params: {
    programId?: string | null;
    programTitle?: string | null;
    programmeEnrollmentId?: string | null;
  }
): Promise<ResolvedProgrammeSplitConfig | null> {
  const cfg = await resolveProgrammeSplitConfig(db, params);
  if (!cfg || cfg.tutorAssignments.length === 0) return null;
  return cfg;
}

async function loadAuthoritativeEnrollmentAndStudent(
  db: FirebaseFirestore.Firestore,
  params: {
    programmeEnrollmentId?: string | null;
    studentId?: string | null;
    programId?: string | null;
    programTitle?: string | null;
    preloadedEnrollment?: Record<string, any> | null;
    preloadedStudentDoc?: Record<string, any> | null;
  }
): Promise<{
  enrollmentDoc: Record<string, any> | null;
  enrollmentId: string | null;
  studentDoc: Record<string, any> | null;
  knownEnrolmentCount: number;
}> {
  const studentId = asString(params.studentId);
  const targetPid = asString(params.programId);
  const targetTitle = normalizeTitle(params.programTitle);
  let enrollmentId = asString(params.programmeEnrollmentId) || null;
  let enrollmentDoc: Record<string, any> | null = params.preloadedEnrollment || null;
  let studentDoc: Record<string, any> | null = params.preloadedStudentDoc || null;

  const fetches: Promise<void>[] = [];

  if (!enrollmentDoc && enrollmentId) {
    fetches.push(
      db
        .collection("programme_enrollments")
        .doc(enrollmentId)
        .get()
        .then((snap) => {
          if (snap.exists) {
            enrollmentDoc = { id: snap.id, ...(snap.data() || {}) };
          }
        })
        .catch(() => undefined)
    );
  }

  if (!studentDoc && studentId) {
    fetches.push(
      Promise.all([
        db.collection("individualStudents").doc(studentId).get().catch(() => null),
        db.collection("students").doc(studentId).get().catch(() => null),
      ]).then(([indSnap, stdSnap]) => {
        if (indSnap?.exists) {
          studentDoc = { id: indSnap.id, ...(indSnap.data() || {}) };
        } else if (stdSnap?.exists) {
          studentDoc = { id: stdSnap.id, ...(stdSnap.data() || {}) };
        }
      })
    );
  }

  await Promise.all(fetches);

  // Query student's programme_enrollments to both find matching enrolment (if ID not provided)
  // AND accurately know whether the student has multiple programmes (for strict legacy fallback isolation).
  let knownEnrolmentCount = 0;
  const studentQueryIds = Array.from(
    new Set(
      [
        studentId,
        asString(studentDoc?.id),
        asString(studentDoc?.firebaseUid),
        asString(enrollmentDoc?.studentUid),
        asString(enrollmentDoc?.studentDocId),
      ].filter(Boolean)
    )
  );

  if (studentQueryIds.length > 0) {
    const querySnaps = await Promise.all([
      db
        .collection("programme_enrollments")
        .where("studentDocId", "in", studentQueryIds.slice(0, 10))
        .limit(40)
        .get()
        .catch(() => ({ docs: [] as FirebaseFirestore.QueryDocumentSnapshot[] })),
      db
        .collection("programme_enrollments")
        .where("studentUid", "in", studentQueryIds.slice(0, 10))
        .limit(40)
        .get()
        .catch(() => ({ docs: [] as FirebaseFirestore.QueryDocumentSnapshot[] })),
      db
        .collection("programme_enrollments")
        .where("studentId", "in", studentQueryIds.slice(0, 10))
        .limit(40)
        .get()
        .catch(() => ({ docs: [] as FirebaseFirestore.QueryDocumentSnapshot[] })),
    ]);

    const seenEnr = new Map<string, Record<string, any>>();
    for (const snap of querySnaps) {
      for (const d of snap.docs || []) {
        if (!seenEnr.has(d.id)) {
          seenEnr.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
      }
    }
    if (enrollmentId && enrollmentDoc && !seenEnr.has(enrollmentId)) {
      seenEnr.set(enrollmentId, { id: enrollmentId, ...enrollmentDoc });
    }

    const activeEnrolments = Array.from(seenEnr.values()).filter((e) => {
      const st = asString(e.enrollmentStatus || e.status).toUpperCase();
      return st !== "CANCELLED" && st !== "REJECTED" && st !== "ARCHIVED" && st !== "COMPLETED";
    });
    knownEnrolmentCount = activeEnrolments.length;

    if (!enrollmentDoc && activeEnrolments.length > 0) {
      const matched = activeEnrolments.find((e) => {
        const ePid = asString(e.programId || e.programmeId);
        const eTitle = normalizeTitle(e.programTitle || e.programName);
        if (targetPid && ePid && ePid === targetPid) return true;
        if (!targetPid && targetTitle && eTitle && eTitle === targetTitle) return true;
        return false;
      });
      if (matched) {
        enrollmentDoc = matched;
        enrollmentId = asString(matched.id) || null;
      }
    }
  }

  return {
    enrollmentDoc,
    enrollmentId,
    studentDoc,
    knownEnrolmentCount,
  };
}

/**
 * Computes prior active (non-reversed) private tutor earnings credited for the SAME
 * enrolment/programme + billing cycle so multiple partial payments strictly obey the cycle cap.
 */
async function loadPriorCyclePrivateEarnings(
  db: FirebaseFirestore.Firestore,
  params: {
    programmeEnrollmentId?: string | null;
    studentId?: string | null;
    programId?: string | null;
    billingCycleKey: string;
    excludePaymentReference?: string | null;
  }
): Promise<{
  priorCycleCreditedAmount: number;
  priorCycleCreditedByTutor: Record<string, number>;
  priorCyclePaidAmount: number;
}> {
  const cycleKey = asString(params.billingCycleKey);
  if (!cycleKey) {
    return {
      priorCycleCreditedAmount: 0,
      priorCycleCreditedByTutor: {},
      priorCyclePaidAmount: 0,
    };
  }

  let snap: FirebaseFirestore.QuerySnapshot | null = null;
  if (params.programmeEnrollmentId) {
    snap = await db
      .collection("programmeTutorEarnings")
      .where("programmeEnrollmentId", "==", asString(params.programmeEnrollmentId))
      .limit(100)
      .get()
      .catch(() => null);
  } else if (params.studentId) {
    snap = await db
      .collection("programmeTutorEarnings")
      .where("studentId", "==", asString(params.studentId))
      .limit(100)
      .get()
      .catch(() => null);
  }

  if (!snap || snap.empty) {
    return {
      priorCycleCreditedAmount: 0,
      priorCycleCreditedByTutor: {},
      priorCyclePaidAmount: 0,
    };
  }

  const targetPid = asString(params.programId);
  const excludeRef = asString(params.excludePaymentReference);
  let priorCreditedMinor = 0;
  let priorPaidMinor = 0;
  const creditedMinorByTutor: Record<string, number> = {};
  const seenPaymentRefs = new Set<string>();

  for (const docSnap of snap.docs) {
    const d = docSnap.data() || {};
    if (asString(d.status || "APPROVED").toUpperCase() === "REVERSED") continue;
    if (!isPrivateMentorshipEarningRecord(d)) continue;
    if (asString(d.billingCycleKey) !== cycleKey) continue;
    if (targetPid && asString(d.programId) && asString(d.programId) !== targetPid) continue;
    if (excludeRef && asString(d.paymentReference) === excludeRef) continue;

    const earnMinor = Math.round(Math.max(0, Number(d.earningAmount || 0)) * 100);
    priorCreditedMinor += earnMinor;
    const tid = asString(d.tutorId);
    if (tid) {
      creditedMinorByTutor[tid] = (creditedMinorByTutor[tid] || 0) + earnMinor;
    }

    const refKey = `${asString(d.paymentReference)}::${asString(d.itemKey)}`;
    if (!seenPaymentRefs.has(refKey)) {
      seenPaymentRefs.add(refKey);
      priorPaidMinor += Math.round(Math.max(0, Number(d.grossPaymentAmount || 0)) * 100);
    }
  }

  const priorCycleCreditedByTutor: Record<string, number> = {};
  for (const [tid, minor] of Object.entries(creditedMinorByTutor)) {
    priorCycleCreditedByTutor[tid] = roundTwo(minor / 100);
  }

  return {
    priorCycleCreditedAmount: roundTwo(priorCreditedMinor / 100),
    priorCycleCreditedByTutor,
    priorCyclePaidAmount: roundTwo(priorPaidMinor / 100),
  };
}

/**
 * Authoritatively allocates tutor earnings for a confirmed payment item using the single
 * unified allocation decision resolver:
 *  - PUBLIC_GROUP → programme-level percentage splits (`programInternalStaff`)
 *  - PRIVATE_MENTORSHIP → programme-specific assigned tutor fixed-cycle payout (`tutorPayoutRate`)
 *  - Missing private tutor / unconfigured rate / ambiguous mode → zero wallet credit + admin review flag
 *  - School-funded → excluded
 */
export async function allocateProgrammeTutorEarningsForPayment(
  db: FirebaseFirestore.Firestore,
  input: AllocateProgrammeTutorEarningsInput
): Promise<AllocateProgrammeTutorEarningsResult> {
  const paymentReference = asString(input.paymentReference);
  const paidAmount = roundTwo(Math.max(0, Number(input.paidAmount || 0)));
  const sessionBillingKind = asString(input.sessionBillingKind).toUpperCase();
  const paymentSourceUpper = asString(input.paymentSource).toUpperCase();

  if (
    input.isComplimentaryMakeUp === true ||
    sessionBillingKind === "COMPLIMENTARY_MAKEUP" ||
    sessionBillingKind === "SAME_WEEK_MAKEUP" ||
    paymentSourceUpper === "COMPLIMENTARY_MAKEUP_MONTH" ||
    !paymentReference ||
    paidAmount <= 0
  ) {
    return {
      allocated: false,
      alreadyAllocated: false,
      decision: "NO_PUBLIC_GROUP_SPLITS",
      deliveryMode: "AMBIGUOUS",
      allocationModel: null,
      payoutMethod: null,
      requiresAdminReview: false,
      reviewReason: null,
      programId: asString(input.programId) || null,
      programTitle: asString(input.programTitle) || null,
      createdCount: 0,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      records: [],
    };
  }

  // 1. Load authoritative enrolment + student docs + programme split config
  const { enrollmentDoc, enrollmentId, studentDoc, knownEnrolmentCount } =
    await loadAuthoritativeEnrollmentAndStudent(db, {
      programmeEnrollmentId: input.programmeEnrollmentId,
      studentId: input.studentId,
      programId: input.programId,
      programTitle: input.programTitle,
      preloadedEnrollment: input.preloadedEnrollment,
      preloadedStudentDoc: input.preloadedStudentDoc,
    });

  const resolvedProgramId =
    asString(input.programId) ||
    asString(enrollmentDoc?.programId || enrollmentDoc?.programmeId) ||
    asString(input.preResolvedConfig?.programId) ||
    "";
  const resolvedProgramTitle =
    asString(input.programTitle) ||
    asString(enrollmentDoc?.programTitle || enrollmentDoc?.programName) ||
    asString(input.preResolvedConfig?.programTitle) ||
    "Programme";

  const splitConfig =
    input.preResolvedConfig ??
    (await resolveProgrammeSplitConfig(db, {
      programId: resolvedProgramId || null,
      programTitle: resolvedProgramTitle || null,
      programmeEnrollmentId: enrollmentId,
    }));

  const finalProgramId = splitConfig?.programId || resolvedProgramId || "programme_unmapped";
  const finalProgramTitle = splitConfig?.programTitle || resolvedProgramTitle || "Programme";

  // 2. Peek at delivery mode so if PRIVATE_MENTORSHIP, we load prior cycle payouts for cycle-cap enforcement
  const previewDeliveryMode = resolveAuthoritativeDeliveryMode({
    programmeEnrollment: enrollmentDoc,
    studentDoc,
    programDoc: splitConfig?.programDoc || null,
    programId: finalProgramId,
    programTitle: finalProgramTitle,
    explicitDeliveryMode: input.explicitDeliveryMode,
    knownEnrolmentCount,
  });

  let priorCycleCreditedAmount = 0;
  let priorCycleCreditedByTutor: Record<string, number> = {};
  let priorCyclePaidAmount = 0;
  let computedCycleKey: string | null = input.billingCycleKey || null;

  if (previewDeliveryMode === "PRIVATE_MENTORSHIP") {
    const cycleLabel = asString(
      enrollmentDoc?.billingCycle ||
        enrollmentDoc?.cycle ||
        studentDoc?.billingCycle ||
        studentDoc?.cycle ||
        "monthly"
    );
    computedCycleKey = buildBillingCycleKey({
      explicitBillingCycleKey: input.billingCycleKey,
      billingCycle: cycleLabel,
      paidAt: input.paidAt,
      periodStartAt: asString(enrollmentDoc?.currentPeriodStartAt) || null,
      paidThrough: asString(enrollmentDoc?.paidThrough || enrollmentDoc?.nextDueDate) || null,
      invoiceId: asString(enrollmentDoc?.invoiceId) || null,
      isRenewal: input.isRenewal,
    });

    const prior = await loadPriorCyclePrivateEarnings(db, {
      programmeEnrollmentId: enrollmentId,
      studentId: input.studentId || asString(studentDoc?.id),
      programId: finalProgramId,
      billingCycleKey: computedCycleKey,
      excludePaymentReference: paymentReference,
    });
    priorCycleCreditedAmount = prior.priorCycleCreditedAmount;
    priorCycleCreditedByTutor = prior.priorCycleCreditedByTutor;
    priorCyclePaidAmount = prior.priorCyclePaidAmount;
  }

  // 3. Run the single authoritative pure decision resolver
  const decision = resolveAuthoritativeTutorAllocation({
    isSchoolPayment: input.isSchoolPayment || asString(input.payerRole).toLowerCase() === "school",
    billingSource: input.billingSource || asString(enrollmentDoc?.billingSource || enrollmentDoc?.billingResponsibility),
    programId: finalProgramId,
    programTitle: finalProgramTitle,
    paidAmount,
    contractAmount: input.contractAmount,
    programmeEnrollment: enrollmentDoc,
    studentDoc,
    programDoc: splitConfig?.programDoc || null,
    publicGroupTutorAssignments: splitConfig?.tutorAssignments || [],
    explicitDeliveryMode: input.explicitDeliveryMode,
    priorCycleCreditedAmount,
    priorCycleCreditedByTutor,
    priorCyclePaidAmount,
    billingCycleKey: computedCycleKey,
    paidAt: input.paidAt,
    isRenewal: input.isRenewal,
    knownEnrolmentCount,
  });

  const nowIso = new Date().toISOString();
  const paymentRef = db.collection("payments").doc(paymentReference);

  // 4A. Unallocated / Requires Admin Review path (NO tutor wallet credits!)
  if (decision.requiresAdminReview) {
    await db.runTransaction(async (tx) => {
      const paySnap = await tx.get(paymentRef);
      if (paySnap.exists) {
        tx.set(
          paymentRef,
          {
            tutorAllocationStatus: "REQUIRES_ADMIN_REVIEW",
            tutorAllocationDecision: decision.decision,
            tutorAllocationDeliveryMode: decision.deliveryMode,
            tutorAllocationReviewReason: decision.reviewReason,
            unallocatedTutorFundsHeld: true,
            platformHeldUnallocatedAmount: paidAmount,
            requiresFinancialReview: true,
            walletCredited: false,
            walletCreditedAmount: 0,
            tutorAllocationUpdatedAt: nowIso,
          },
          { merge: true }
        );
      }

      if (decision.flagEnrollmentRequiresTutorAssignment && enrollmentId) {
        const enrRef = db.collection("programme_enrollments").doc(enrollmentId);
        const enrSnap = await tx.get(enrRef);
        if (enrSnap.exists) {
          tx.set(
            enrRef,
            {
              requiresTutorAssignment: true,
              tutorAssignmentStatus: "NEEDS_ADMIN_ASSIGNMENT",
              tutorAssignmentFlagReason: decision.reviewReason,
              tutorAssignmentFlaggedAt: nowIso,
              tutorAssignmentFlaggedPaymentRef: paymentReference,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }
    });

    await db
      .collection("treasuryLogs")
      .add({
        type: "TUTOR_ALLOCATION_ADMIN_REVIEW_REQUIRED",
        paymentReference,
        itemKey: asString(input.itemKey) || null,
        programmeEnrollmentId: enrollmentId,
        programId: finalProgramId,
        programTitle: finalProgramTitle,
        studentId: asString(input.studentId) || null,
        studentName: asString(input.studentName) || "Student",
        decision: decision.decision,
        deliveryMode: decision.deliveryMode,
        unallocatedAmountHeld: paidAmount,
        reason: decision.reviewReason,
        requiresFinancialReview: true,
        createdAt: new Date(),
      })
      .catch(() => undefined);

    return {
      allocated: false,
      alreadyAllocated: false,
      decision: decision.decision,
      deliveryMode: decision.deliveryMode,
      allocationModel: null,
      payoutMethod: null,
      requiresAdminReview: true,
      reviewReason: decision.reviewReason,
      programId: finalProgramId,
      programTitle: finalProgramTitle,
      createdCount: 0,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      records: [],
    };
  }

  // 4B. No allocations needed (school-excluded, public group with no splits, or private cycle already capped)
  const records = buildLedgerRecordsFromAllocationDecision({
    decision,
    paymentReference,
    itemKey: input.itemKey || null,
    programmeEnrollmentId: enrollmentId,
    programId: finalProgramId,
    programTitle: finalProgramTitle,
    studentId: input.studentId || asString(studentDoc?.id) || null,
    studentName: asString(input.studentName) || asString(studentDoc?.fullName || studentDoc?.name) || "Student",
    payerId: input.payerId || null,
    payerRole: asString(input.payerRole) || "student",
    currency: input.currency || "NGN",
    paymentSource: input.paymentSource,
    paidAt: input.paidAt || nowIso,
    nowIso,
    reallocationGroupId: input.reallocationGroupId || null,
    reallocationTag: input.reallocationTag || null,
  });

  if (records.length === 0) {
    const paySnap = await paymentRef.get().catch(() => null);
    if (paySnap?.exists) {
      await paymentRef
        .set(
          {
            tutorAllocationStatus:
              decision.decision === "PRIVATE_MENTORSHIP" &&
              decision.privatePayoutDetails?.isCappedByCycleLimit
                ? "CYCLE_CAP_REACHED"
                : decision.decision,
            tutorAllocationDecision: decision.decision,
            tutorAllocationDeliveryMode: decision.deliveryMode,
            tutorAllocationModel: decision.allocationModel,
            unallocatedTutorFundsHeld: false,
            tutorAllocationUpdatedAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    }

    return {
      allocated: false,
      alreadyAllocated: false,
      decision: decision.decision,
      deliveryMode: decision.deliveryMode,
      allocationModel: decision.allocationModel,
      payoutMethod: decision.payoutMethod,
      requiresAdminReview: false,
      reviewReason: null,
      programId: finalProgramId,
      programTitle: finalProgramTitle,
      createdCount: 0,
      totalAllocatedAmount: 0,
      platformRetainedAmount: paidAmount,
      records: [],
    };
  }

  // 4C. Atomic Firestore transaction: idempotent ledger writes + wallet credits + payment audit metadata
  let createdCount = 0;
  let totalAllocatedMinor = 0;
  const createdRecords: ProgrammeTutorEarningRecord[] = [];

  await db.runTransaction(async (transaction) => {
    const earningRefs = records.map((rec) =>
      db.collection("programmeTutorEarnings").doc(rec.id)
    );
    const walletRefs = records.map((rec) =>
      db.collection("staffWallets").doc(rec.tutorId)
    );

    const [earningSnaps, walletSnaps, paymentSnap, enrSnap] = await Promise.all([
      Promise.all(earningRefs.map((r) => transaction.get(r))),
      Promise.all(walletRefs.map((r) => transaction.get(r))),
      transaction.get(paymentRef),
      enrollmentId
        ? transaction.get(db.collection("programme_enrollments").doc(enrollmentId))
        : Promise.resolve(null),
    ]);

    const walletUpdates = new Map<
      string,
      {
        ref: FirebaseFirestore.DocumentReference;
        tutorName: string;
        tutorEmail: string;
        amountMinor: number;
        publicMinor: number;
        privateMinor: number;
      }
    >();

    for (let i = 0; i < records.length; i++) {
      if (earningSnaps[i].exists) {
        continue; // Idempotent: never double-credit on duplicate verify/webhook
      }
      const rec = records[i];
      transaction.create(earningRefs[i], rec);
      createdCount += 1;
      createdRecords.push(rec);

      const minor = Math.round(rec.earningAmount * 100);
      totalAllocatedMinor += minor;
      const isPrivate = rec.allocationModel === "PRIVATE_FIXED_CYCLE";

      const prev = walletUpdates.get(rec.tutorId);
      if (prev) {
        prev.amountMinor += minor;
        if (isPrivate) prev.privateMinor += minor;
        else prev.publicMinor += minor;
      } else {
        walletUpdates.set(rec.tutorId, {
          ref: walletRefs[i],
          tutorName: rec.tutorName,
          tutorEmail: rec.tutorEmail,
          amountMinor: minor,
          publicMinor: isPrivate ? 0 : minor,
          privateMinor: isPrivate ? minor : 0,
        });
      }
    }

    if (createdCount === 0) {
      return;
    }

    for (const [tutorId, update] of walletUpdates.entries()) {
      const creditNaira = roundTwo(update.amountMinor / 100);
      const publicNaira = roundTwo(update.publicMinor / 100);
      const privateNaira = roundTwo(update.privateMinor / 100);
      if (creditNaira <= 0) continue;

      const idx = records.findIndex((r) => r.tutorId === tutorId);
      const existingWallet = idx >= 0 && walletSnaps[idx]?.exists ? walletSnaps[idx].data() || {} : {};
      const nextAvailable = roundTwo(Number(existingWallet.availableBalance || 0) + creditNaira);
      const nextLifetime = roundTwo(Number(existingWallet.lifetimeEarned || 0) + creditNaira);
      const nextProgrammeTotal = roundTwo(Number(existingWallet.programmeEarnedTotal || 0) + creditNaira);
      const nextPublicTotal = roundTwo(Number(existingWallet.publicGroupEarnedTotal || 0) + publicNaira);
      const nextPrivateTotal = roundTwo(Number(existingWallet.privateMentorshipEarnedTotal || 0) + privateNaira);

      transaction.set(
        update.ref,
        {
          staffId: tutorId,
          staffName: existingWallet.staffName || update.tutorName,
          ...(update.tutorEmail ? { staffEmail: existingWallet.staffEmail || update.tutorEmail } : {}),
          availableBalance: nextAvailable,
          lifetimeEarned: nextLifetime,
          programmeEarnedTotal: nextProgrammeTotal,
          publicGroupEarnedTotal: nextPublicTotal,
          privateMentorshipEarnedTotal: nextPrivateTotal,
          updatedAt: new Date(),
        },
        { merge: true }
      );
    }

    const allocatedNowNaira = roundTwo(totalAllocatedMinor / 100);

    if (paymentSnap.exists) {
      const existingPay = paymentSnap.data() || {};
      const existingAllocTotal = Number(existingPay.programmeTutorAllocatedTotal || 0);
      const nextAllocTotal = roundTwo(existingAllocTotal + allocatedNowNaira);
      const existingSummaries = Array.isArray(existingPay.tutorAllocationSummary)
        ? existingPay.tutorAllocationSummary
        : [];

      const nextSummaries = [
        ...existingSummaries,
        ...createdRecords.map((r) => ({
          earningId: r.id,
          itemKey: r.itemKey,
          programId: r.programId,
          programTitle: r.programTitle,
          tutorId: r.tutorId,
          tutorName: r.tutorName,
          allocationModel: r.allocationModel,
          payoutMethod: r.payoutMethod,
          deliveryMode: r.deliveryMode,
          percentage: r.allocationModel === "PUBLIC_GROUP_PERCENTAGE" ? r.percentage : null,
          configuredPayoutRate: r.configuredPayoutRate ?? null,
          earningAmount: r.earningAmount,
          billingCycle: r.billingCycle ?? null,
          billingCycleKey: r.billingCycleKey ?? null,
        })),
      ];

      transaction.set(
        paymentRef,
        {
          programmeTutorEarningsAllocated: true,
          programmeTutorEarningsAllocatedAt: nowIso,
          programmeTutorAllocatedTotal: nextAllocTotal,
          platformRetainedAmount: roundTwo(Math.max(0, Number(existingPay.baseAmount ?? existingPay.amount ?? paidAmount) - nextAllocTotal)),
          tutorAllocationStatus: "ALLOCATED",
          tutorAllocationDecision: decision.decision,
          tutorAllocationModel: decision.allocationModel,
          tutorAllocationDeliveryMode: decision.deliveryMode,
          tutorAllocationReviewReason: null,
          unallocatedTutorFundsHeld: false,
          walletCredited: true,
          walletCreditedAmount: nextAllocTotal,
          tutorAllocationSummary: nextSummaries,
          ...(decision.allocationModel === "PRIVATE_FIXED_CYCLE" && createdRecords.length === 1
            ? {
                tutorId: createdRecords[0].tutorId,
                tutorName: createdRecords[0].tutorName,
                tutorPayoutRate: createdRecords[0].configuredPayoutRate ?? createdRecords[0].earningAmount,
              }
            : {}),
          updatedAt: new Date(),
        },
        { merge: true }
      );
    }

    // Clear any stale "requires tutor assignment" flag on enrolment now that allocation succeeded
    if (enrSnap?.exists && enrSnap.data()?.requiresTutorAssignment) {
      transaction.set(
        enrSnap.ref,
        {
          requiresTutorAssignment: false,
          tutorAssignmentStatus: "ACTIVE",
          tutorAssignmentFlagReason: null,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }
  });

  const totalAllocatedAmount = roundTwo(totalAllocatedMinor / 100);
  const alreadyAllocated = createdCount === 0;

  if (createdCount > 0) {
    await db
      .collection("treasuryLogs")
      .add({
        type:
          decision.allocationModel === "PRIVATE_FIXED_CYCLE"
            ? "PRIVATE_TUTOR_EARNINGS_ALLOCATED"
            : "PROGRAMME_TUTOR_EARNINGS_ALLOCATED",
        paymentReference,
        itemKey: asString(input.itemKey) || null,
        programmeEnrollmentId: enrollmentId,
        programId: finalProgramId,
        programTitle: finalProgramTitle,
        studentId: asString(input.studentId) || null,
        studentName: asString(input.studentName) || "Student",
        allocationModel: decision.allocationModel,
        payoutMethod: decision.payoutMethod,
        deliveryMode: decision.deliveryMode,
        grossPaymentAmount: paidAmount,
        totalTutorAllocated: totalAllocatedAmount,
        platformRetainedAmount: decision.platformRetainedAmount,
        tutorBreakdown: createdRecords.map((r) => ({
          tutorId: r.tutorId,
          tutorName: r.tutorName,
          percentage: r.allocationModel === "PUBLIC_GROUP_PERCENTAGE" ? r.percentage : null,
          configuredPayoutRate: r.configuredPayoutRate ?? null,
          earningAmount: r.earningAmount,
          billingCycle: r.billingCycle ?? null,
          billingCycleKey: r.billingCycleKey ?? null,
        })),
        paymentSource: input.paymentSource,
        reallocationGroupId: input.reallocationGroupId || null,
        createdAt: new Date(),
      })
      .catch(() => undefined);
  }

  return {
    allocated: createdCount > 0,
    alreadyAllocated,
    decision: decision.decision,
    deliveryMode: decision.deliveryMode,
    allocationModel: decision.allocationModel,
    payoutMethod: decision.payoutMethod,
    requiresAdminReview: false,
    reviewReason: null,
    programId: finalProgramId,
    programTitle: finalProgramTitle,
    createdCount,
    totalAllocatedAmount: alreadyAllocated
      ? decision.totalAllocatedAmount
      : totalAllocatedAmount,
    platformRetainedAmount: decision.platformRetainedAmount,
    records: createdRecords,
  };
}

/**
 * Reverses all active `programmeTutorEarnings` linked to a payment reference (or a specific itemKey)
 * across BOTH PUBLIC_GROUP_PERCENTAGE and PRIVATE_FIXED_CYCLE records.
 * Atomically deducts from `staffWallets/{tutorId}`, tracks any `clawbackDeficit`,
 * and logs an immutable `treasuryLogs` audit entry.
 */
export async function reverseProgrammeTutorEarningsForPayment(
  db: FirebaseFirestore.Firestore,
  input: ReverseProgrammeTutorEarningsInput
): Promise<ReverseProgrammeTutorEarningsResult> {
  const paymentReference = asString(input.paymentReference);
  const itemKeyFilter = asString(input.itemKey) || null;
  if (!paymentReference) {
    return {
      reversedCount: 0,
      alreadyReversedCount: 0,
      totalReversedAmount: 0,
      totalClawbackDeficit: 0,
      flaggedTutors: [],
    };
  }

  const earningsSnap = await db
    .collection("programmeTutorEarnings")
    .where("paymentReference", "==", paymentReference)
    .limit(100)
    .get()
    .catch(() => null);

  if (!earningsSnap || earningsSnap.empty) {
    return {
      reversedCount: 0,
      alreadyReversedCount: 0,
      totalReversedAmount: 0,
      totalClawbackDeficit: 0,
      flaggedTutors: [],
    };
  }

  const docIds = earningsSnap.docs
    .filter((d) => {
      if (!itemKeyFilter) return true;
      return asString(d.data()?.itemKey) === itemKeyFilter;
    })
    .map((d) => d.id);

  if (docIds.length === 0) {
    return {
      reversedCount: 0,
      alreadyReversedCount: 0,
      totalReversedAmount: 0,
      totalClawbackDeficit: 0,
      flaggedTutors: [],
    };
  }

  const nowIso = new Date().toISOString();
  const reason = asString(input.reason) || "Payment reversed or refunded";
  const actorUid = asString(input.actorUid) || "system";

  let reversedCount = 0;
  let alreadyReversedCount = 0;
  let totalReversedMinor = 0;
  let totalDeficitMinor = 0;
  const flaggedTutors: Array<{
    tutorId: string;
    tutorName: string;
    clawbackDeficit: number;
  }> = [];

  await db.runTransaction(async (transaction) => {
    const earningRefs = docIds.map((id) =>
      db.collection("programmeTutorEarnings").doc(id)
    );
    const earningSnaps = await Promise.all(
      earningRefs.map((r) => transaction.get(r))
    );

    const activeItems: Array<{
      ref: FirebaseFirestore.DocumentReference;
      data: Record<string, any>;
    }> = [];
    const tutorIds = new Set<string>();

    for (let i = 0; i < earningSnaps.length; i++) {
      const snap = earningSnaps[i];
      if (!snap.exists) continue;
      const data = snap.data() || {};
      const status = asString(data.status || "APPROVED").toUpperCase();
      if (status === "REVERSED") {
        alreadyReversedCount += 1;
        continue;
      }
      const tid = asString(data.tutorId);
      if (!tid) continue;
      activeItems.push({ ref: earningRefs[i], data });
      tutorIds.add(tid);
    }

    if (activeItems.length === 0) return;

    const tutorIdList = Array.from(tutorIds);
    const walletRefs = tutorIdList.map((tid) =>
      db.collection("staffWallets").doc(tid)
    );
    const paymentRef = db.collection("payments").doc(paymentReference);

    const [walletSnaps, paymentSnap] = await Promise.all([
      Promise.all(walletRefs.map((r) => transaction.get(r))),
      transaction.get(paymentRef),
    ]);

    const walletStateByTutor = new Map<
      string,
      {
        ref: FirebaseFirestore.DocumentReference;
        availableBalance: number;
        lifetimeEarned: number;
        programmeEarnedTotal: number;
        publicGroupEarnedTotal: number;
        privateMentorshipEarnedTotal: number;
        clawbackDeficit: number;
        requiresFinancialReview: boolean;
        touched: boolean;
      }
    >();

    tutorIdList.forEach((tid, idx) => {
      const wData = walletSnaps[idx]?.exists ? walletSnaps[idx].data() || {} : {};
      walletStateByTutor.set(tid, {
        ref: walletRefs[idx],
        availableBalance: Number(wData.availableBalance || 0),
        lifetimeEarned: Number(wData.lifetimeEarned || 0),
        programmeEarnedTotal: Number(wData.programmeEarnedTotal || 0),
        publicGroupEarnedTotal: Number(wData.publicGroupEarnedTotal || 0),
        privateMentorshipEarnedTotal: Number(wData.privateMentorshipEarnedTotal || 0),
        clawbackDeficit: Number(wData.clawbackDeficit || 0),
        requiresFinancialReview: Boolean(wData.requiresFinancialReview),
        touched: false,
      });
    });

    for (const item of activeItems) {
      const tid = asString(item.data.tutorId);
      const tName = asString(item.data.tutorName || "Tutor");
      const amount = roundTwo(Math.max(0, Number(item.data.earningAmount || 0)));
      const wState = walletStateByTutor.get(tid);
      if (!wState) continue;

      const isPrivate = isPrivateMentorshipEarningRecord(item.data);
      const adj = computeWalletReversalAdjustment({
        currentAvailableBalance: wState.availableBalance,
        currentLifetimeEarned: wState.lifetimeEarned,
        currentProgrammeEarnedTotal: wState.programmeEarnedTotal,
        currentPublicGroupEarnedTotal: wState.publicGroupEarnedTotal,
        currentPrivateMentorshipEarnedTotal: wState.privateMentorshipEarnedTotal,
        allocationModel: isPrivate ? "PRIVATE_FIXED_CYCLE" : "PUBLIC_GROUP_PERCENTAGE",
        reversalAmount: amount,
      });

      wState.availableBalance = adj.nextAvailableBalance;
      wState.lifetimeEarned = adj.nextLifetimeEarned;
      wState.programmeEarnedTotal = adj.nextProgrammeEarnedTotal;
      wState.publicGroupEarnedTotal = adj.nextPublicGroupEarnedTotal;
      wState.privateMentorshipEarnedTotal = adj.nextPrivateMentorshipEarnedTotal;
      wState.clawbackDeficit = roundTwo(wState.clawbackDeficit + adj.clawbackDeficit);
      if (adj.requiresFinancialReview) {
        wState.requiresFinancialReview = true;
      }
      wState.touched = true;

      transaction.set(
        item.ref,
        {
          status: "REVERSED",
          reversedAt: nowIso,
          reversedBy: actorUid,
          reversalReason: reason,
          clawbackDeficit: adj.clawbackDeficit,
          requiresFinancialReview: adj.requiresFinancialReview,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      reversedCount += 1;
      totalReversedMinor += Math.round(amount * 100);
      totalDeficitMinor += Math.round(adj.clawbackDeficit * 100);

      if (adj.clawbackDeficit > 0) {
        flaggedTutors.push({
          tutorId: tid,
          tutorName: tName,
          clawbackDeficit: adj.clawbackDeficit,
        });
      }
    }

    for (const [tid, wState] of walletStateByTutor.entries()) {
      if (!wState.touched) continue;
      transaction.set(
        wState.ref,
        {
          staffId: tid,
          availableBalance: wState.availableBalance,
          lifetimeEarned: wState.lifetimeEarned,
          programmeEarnedTotal: wState.programmeEarnedTotal,
          publicGroupEarnedTotal: wState.publicGroupEarnedTotal,
          privateMentorshipEarnedTotal: wState.privateMentorshipEarnedTotal,
          clawbackDeficit: wState.clawbackDeficit,
          requiresFinancialReview: wState.requiresFinancialReview,
          lastReversalAt: nowIso,
          lastReversalReference: paymentReference,
          updatedAt: new Date(),
        },
        { merge: true }
      );
    }

    if (paymentSnap.exists && !itemKeyFilter) {
      transaction.set(
        paymentRef,
        {
          programmeTutorEarningsReversed: true,
          programmeTutorEarningsReversedAt: nowIso,
          programmeTutorReversedTotal: roundTwo(totalReversedMinor / 100),
          programmeTutorClawbackDeficit: roundTwo(totalDeficitMinor / 100),
          tutorAllocationStatus: "REVERSED",
          updatedAt: new Date(),
        },
        { merge: true }
      );
    }
  });

  const totalReversedAmount = roundTwo(totalReversedMinor / 100);
  const totalClawbackDeficit = roundTwo(totalDeficitMinor / 100);

  if (reversedCount > 0) {
    await db
      .collection("treasuryLogs")
      .add({
        type: "PROGRAMME_TUTOR_EARNINGS_REVERSED",
        paymentReference,
        itemKey: itemKeyFilter,
        reversedCount,
        totalReversedAmount,
        totalClawbackDeficit,
        flaggedTutors,
        reason,
        actorUid,
        actorName: asString(input.actorName) || actorUid,
        source: asString(input.source) || "REVERSAL",
        requiresFinancialReview: totalClawbackDeficit > 0,
        createdAt: new Date(),
      })
      .catch(() => undefined);
  }

  return {
    reversedCount,
    alreadyReversedCount,
    totalReversedAmount,
    totalClawbackDeficit,
    flaggedTutors,
  };
}

/**
 * Controlled audited reallocation of an already-recorded payment:
 * Reverses existing active ledger rows (leaving them immutable as REVERSED) and
 * allocates fresh immutable rows based on the current authoritative enrolment/programme rules.
 */
export async function reallocatePaymentTutorEarnings(
  db: FirebaseFirestore.Firestore,
  params: {
    paymentReference: string;
    itemKey?: string | null;
    programmeEnrollmentId?: string | null;
    programId?: string | null;
    programTitle?: string | null;
    studentId?: string | null;
    studentName?: string | null;
    paidAmount?: number;
    explicitDeliveryMode?: string | null;
    reason: string;
    actorUid: string;
    actorName?: string;
  }
): Promise<{
  reallocationGroupId: string;
  reversal: ReverseProgrammeTutorEarningsResult;
  allocation: AllocateProgrammeTutorEarningsResult;
}> {
  const paymentReference = asString(params.paymentReference);
  const paySnap = await db.collection("payments").doc(paymentReference).get();
  if (!paySnap.exists) {
    throw new Error("PAYMENT_NOT_FOUND");
  }
  const payData = paySnap.data() || {};
  const reallocationGroupId = `realloc_${Date.now()}`;
  const reallocationTag = `r${Date.now().toString(36)}`;

  const reversal = await reverseProgrammeTutorEarningsForPayment(db, {
    paymentReference,
    itemKey: params.itemKey || null,
    reason: `Audited reallocation (${reallocationGroupId}): ${params.reason}`,
    actorUid: params.actorUid,
    actorName: params.actorName,
    source: "ADMIN_REALLOCATION",
  });

  const paidAmount = roundTwo(
    Number(params.paidAmount ?? payData.baseAmount ?? payData.amount ?? 0)
  );

  const allocation = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference,
    itemKey: params.itemKey || null,
    programmeEnrollmentId:
      asString(params.programmeEnrollmentId || payData.programmeEnrollmentId) || null,
    programId: asString(params.programId || payData.programId) || null,
    programTitle: asString(params.programTitle || payData.programTitle || payData.plan) || null,
    studentId: asString(params.studentId || payData.studentId) || null,
    studentName: asString(params.studentName || payData.studentName) || "Student",
    payerId: asString(payData.userId || payData.parentId) || null,
    payerRole: asString(payData.role || "parent"),
    paidAmount,
    contractAmount: Number(payData.fullContractAmount || payData.baseAmount || paidAmount),
    currency: asString(payData.currency || "NGN"),
    paymentSource: asString(payData.paymentSource || "ADMIN_REALLOCATION"),
    paidAt:
      payData.paidAt instanceof Date
        ? payData.paidAt.toISOString()
        : asString(payData.paidAt) || new Date().toISOString(),
    explicitDeliveryMode:
      asString(params.explicitDeliveryMode || payData.deliveryType || payData.teachingMode) || null,
    reallocationGroupId,
    reallocationTag,
  });

  await db
    .collection("adminAuditLogs")
    .add({
      action: "REALLOCATE_PAYMENT_TUTOR_EARNINGS",
      reallocationGroupId,
      paymentReference,
      itemKey: params.itemKey || null,
      reason: params.reason,
      actorUid: params.actorUid,
      actorName: params.actorName || params.actorUid,
      reversedCount: reversal.reversedCount,
      totalReversedAmount: reversal.totalReversedAmount,
      totalClawbackDeficit: reversal.totalClawbackDeficit,
      newDecision: allocation.decision,
      newAllocatedTotal: allocation.totalAllocatedAmount,
      newRecordIds: allocation.records.map((r) => r.id),
      createdAt: new Date().toISOString(),
    })
    .catch(() => undefined);

  return { reallocationGroupId, reversal, allocation };
}

/**
 * Programme-isolated student tutor assignment updater:
 * Updates ONLY the target programme enrolment (`programme_enrollments` doc + matching entry in
 * `studentDoc.enrolledPrograms`) without overwriting the student's tutor for any other programme.
 */
export async function updateProgrammeEnrollmentTutorAssignment(
  db: FirebaseFirestore.Firestore,
  params: {
    studentId?: string | null;
    programmeEnrollmentId?: string | null;
    programId?: string | null;
    programTitle?: string | null;
    deliveryType?: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP" | null;
    tutorId: string | null;
    tutorName?: string | null;
    tutorEmail?: string | null;
    tutorPayoutRate?: number | null;
    programmeAgreedFee?: number | null;
    tutorAssignments?: Array<{
      tutorId: string;
      tutorName?: string | null;
      tutorEmail?: string | null;
      payoutRate?: number | null;
      payoutBasis?: TutorPayoutBasis | string | null;
      payoutPercentage?: number | null;
      roleLabel?: string | null;
    }> | null;
    billingCycle?: string | null;
    assignmentStatus?: "ACTIVE" | "INACTIVE" | "UNASSIGNED";
    notes?: string | null;
    reason?: string | null;
    actorUid: string;
    actorName?: string | null;
    actorEmail?: string | null;
  }
): Promise<{
  updated: boolean;
  programmeEnrollmentId: string;
  programId: string;
  tutorId: string | null;
  tutorName: string | null;
  tutorPayoutRate: number;
  privateTutorAssignments: EnrolmentTutorEntry[];
  assignedTutorIds: string[];
  deliveryType: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP";
  otherProgrammesPreserved: boolean;
}> {
  let enrId = asString(params.programmeEnrollmentId);
  let existingEnrData: Record<string, any> | null = null;

  if (enrId) {
    const snap = await db.collection("programme_enrollments").doc(enrId).get().catch(() => null);
    if (snap?.exists) existingEnrData = snap.data() || {};
  }

  const studentId = asString(
    params.studentId || existingEnrData?.studentDocId || existingEnrData?.studentId
  );
  const programId = asString(
    params.programId || existingEnrData?.programId || existingEnrData?.programmeId
  );
  if (!studentId || !programId) {
    throw new Error("STUDENT_AND_PROGRAMME_REQUIRED");
  }

  if (!existingEnrData) {
    const qSnap = await db
      .collection("programme_enrollments")
      .where("studentDocId", "==", studentId)
      .limit(30)
      .get()
      .catch(() => ({ docs: [] as FirebaseFirestore.QueryDocumentSnapshot[] }));
    const found = (qSnap.docs || []).find((d) => {
      const data = d.data() || {};
      return asString(data.programId || data.programmeId) === programId;
    });
    if (found) {
      enrId = found.id;
      existingEnrData = found.data() || {};
    }
  }

  const effectiveProgrammeFee = Number(
    params.programmeAgreedFee ??
      existingEnrData?.agreedFee ??
      existingEnrData?.parentAgreedFee ??
      existingEnrData?.approvedFee ??
      existingEnrData?.tuitionFee ??
      existingEnrData?.fee ??
      0
  );

  const nowIso = new Date().toISOString();
  const effectiveNotes = asString(params.notes || params.reason) || null;

  // Build normalized list of assigned tutors (1 or more co-tutors for this child & programme)
  const hasExplicitMultiList = Array.isArray(params.tutorAssignments);
  const rawEntries: EnrolmentTutorEntry[] = hasExplicitMultiList
    ? normalizeEnrolmentTutorEntries(params.tutorAssignments, null, effectiveProgrammeFee)
    : normalizeEnrolmentTutorEntries(
        null,
        {
          tutorId: params.tutorId,
          tutorName: params.tutorName,
          tutorEmail: params.tutorEmail,
          payoutRate:
            params.tutorPayoutRate !== undefined && params.tutorPayoutRate !== null
              ? params.tutorPayoutRate
              : existingEnrData?.tutorPayoutRate || 0,
        },
        effectiveProgrammeFee
      );

  // Resolve missing tutor names/emails from `users/{id}` in parallel
  const resolvedEntries: EnrolmentTutorEntry[] = await Promise.all(
    rawEntries.map(async (entry) => {
      let name = asString(entry.tutorName);
      let email = asString(entry.tutorEmail);
      if (!name || !email) {
        const tutorSnap = await db.collection("users").doc(entry.tutorId).get().catch(() => null);
        if (tutorSnap?.exists) {
          const td = tutorSnap.data() || {};
          name = name || asString(td.name || td.fullName || td.displayName || td.email) || entry.tutorId;
          email = email || asString(td.email);
        }
      }
      const basis = normalizeTutorPayoutBasis(entry.payoutBasis);
      const payoutPercentage =
        basis === "PERCENTAGE_OF_PROGRAMME_FEE" &&
        typeof entry.payoutPercentage === "number" &&
        entry.payoutPercentage > 0
          ? roundTwo(Math.min(100, Math.max(0, entry.payoutPercentage)))
          : null;
      const computedRate = resolveEffectiveTutorPayoutRate(
        { payoutBasis: basis, payoutPercentage, payoutRate: entry.payoutRate },
        effectiveProgrammeFee
      );
      return {
        tutorId: entry.tutorId,
        tutorName: name || entry.tutorId,
        tutorEmail: email,
        payoutRate: computedRate,
        payoutBasis: basis,
        ...(payoutPercentage !== null ? { payoutPercentage } : {}),
        ...(entry.roleLabel ? { roleLabel: entry.roleLabel } : {}),
      };
    })
  );

  const primaryTutor = resolvedEntries[0] || null;
  const cleanTutorId = primaryTutor?.tutorId || null;
  const resolvedTutorName =
    resolvedEntries.length > 0
      ? formatAssignedTutorsDisplay(resolvedEntries, primaryTutor?.tutorName || cleanTutorId)
      : null;
  const resolvedTutorEmail = primaryTutor?.tutorEmail || "";
  const assignedTutorIdsForEnrolment = resolvedEntries.map((e) => e.tutorId);
  const assignedTutorNamesForEnrolment = resolvedEntries.map((e) => e.tutorName).filter(Boolean);

  const payoutRate = cleanTutorId
    ? roundTwo(resolvedEntries.reduce((sum, entry) => sum + (Number(entry.payoutRate) || 0), 0))
    : 0;
  const billingCycle = (
    asString(params.billingCycle || existingEnrData?.billingCycle || existingEnrData?.cycle) || "monthly"
  ).toLowerCase();
  const assignmentStatus = cleanTutorId
    ? params.assignmentStatus === "INACTIVE"
      ? "INACTIVE"
      : "ACTIVE"
    : "UNASSIGNED";

  if (!enrId) {
    const safeSid = studentId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);
    const safePid = programId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);
    enrId = `enr_${safeSid}_${safePid}`;
  }

  const [indSnap, stdSnap, progSnap] = await Promise.all([
    db.collection("individualStudents").doc(studentId).get().catch(() => null),
    db.collection("students").doc(studentId).get().catch(() => null),
    db.collection("programs").doc(programId).get().catch(() => null),
  ]);

  const studentDoc = indSnap?.exists
    ? indSnap.data() || {}
    : stdSnap?.exists
    ? stdSnap.data() || {}
    : {};
  const progData = progSnap?.exists ? progSnap.data() || {} : {};
  const resolvedProgramTitle =
    asString(params.programTitle) ||
    asString(existingEnrData?.programTitle || existingEnrData?.programName) ||
    asString(progData.title || progData.name) ||
    programId;

  const resolvedDelivery: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP" =
    params.deliveryType === "PRIVATE_MENTORSHIP"
      ? "PRIVATE_MENTORSHIP"
      : params.deliveryType === "PUBLIC_GROUP"
      ? "PUBLIC_GROUP"
      : resolveAuthoritativeDeliveryMode({
          programmeEnrollment: existingEnrData,
          studentDoc,
          programDoc: progData,
          programId,
          programTitle: resolvedProgramTitle,
        }) === "PRIVATE_MENTORSHIP"
      ? "PRIVATE_MENTORSHIP"
      : "PUBLIC_GROUP";

  const auditEntry = {
    action: cleanTutorId ? "TUTOR_ASSIGNED" : "TUTOR_UNASSIGNED",
    previousTutorId: asString(existingEnrData?.tutorId) || null,
    previousTutorName: asString(existingEnrData?.tutorName) || null,
    previousPayoutRate: Number(existingEnrData?.tutorPayoutRate || 0),
    previousTutorCount: Array.isArray(existingEnrData?.privateTutorAssignments)
      ? existingEnrData.privateTutorAssignments.length
      : existingEnrData?.tutorId
      ? 1
      : 0,
    newTutorId: cleanTutorId,
    newTutorName: resolvedTutorName,
    newPayoutRate: payoutRate,
    newTutorAssignments: resolvedEntries,
    billingCycle,
    deliveryType: resolvedDelivery,
    assignmentStatus,
    notes: effectiveNotes,
    actorUid: params.actorUid,
    actorName: asString(params.actorName) || params.actorUid,
    changedAt: nowIso,
  };

  const hasAnyPositiveRate = resolvedEntries.some((entry) => entry.payoutRate > 0);

  const enrRef = db.collection("programme_enrollments").doc(enrId);
  const enrPayload: Record<string, any> = {
    studentDocId: studentId,
    studentId,
    ...(studentDoc.firebaseUid ? { studentUid: String(studentDoc.firebaseUid) } : {}),
    studentName: asString(existingEnrData?.studentName || studentDoc.fullName || studentDoc.name) || "Student",
    ...(studentDoc.parentId || studentDoc.parentUid
      ? { parentId: String(studentDoc.parentId || studentDoc.parentUid) }
      : {}),
    programId,
    programTitle: resolvedProgramTitle,
    programName: resolvedProgramTitle,
    deliveryType: resolvedDelivery,
    deliveryOption: resolvedDelivery,
    tutorId: cleanTutorId,
    assignedTutorId: cleanTutorId,
    tutorName: resolvedTutorName,
    assignedTutorName: resolvedTutorName,
    tutorEmail: cleanTutorId ? resolvedTutorEmail : null,
    privateTutorAssignments: resolvedEntries,
    assignedTutorIds: assignedTutorIdsForEnrolment,
    assignedTutorNames: assignedTutorNamesForEnrolment,
    tutorPayoutRate: payoutRate,
    privateTutorPayoutRate: payoutRate,
    billingCycle,
    cycle: billingCycle,
    tutorAssignmentStatus: assignmentStatus,
    tutorExplicitlyUnassigned: !cleanTutorId,
    requiresTutorAssignment:
      resolvedDelivery === "PRIVATE_MENTORSHIP" && (!cleanTutorId || !hasAnyPositiveRate),
    tutorAssignmentFlagReason:
      resolvedDelivery === "PRIVATE_MENTORSHIP" && (!cleanTutorId || !hasAnyPositiveRate)
        ? !cleanTutorId
          ? "No private tutor assigned for this programme."
          : "At least one private tutor payout rate (₦/cycle) must be greater than 0."
        : null,
    tutorAssignedAt: cleanTutorId ? nowIso : null,
    tutorAssignedBy: params.actorUid,
    tutorAssignmentNotes: effectiveNotes,
    tutorAssignmentHistory: FieldValue.arrayUnion(auditEntry),
    updatedAt: nowIso,
    ...(!existingEnrData
      ? (() => {
          const stuPayStatus = asString(studentDoc.paymentStatus).toUpperCase();
          const stuPaidThrough = asString(studentDoc.paidThrough || studentDoc.nextDueDate || studentDoc.currentPeriodEndAt);
          const stuPaidThroughMs = stuPaidThrough ? Date.parse(stuPaidThrough) : NaN;
          const inheritPaidCycle =
            (stuPayStatus === "PAID" || stuPayStatus === "COMPLETED") &&
            (!Number.isFinite(stuPaidThroughMs) || stuPaidThroughMs > Date.now());
          return {
            createdAt: nowIso,
            status: "ACTIVE",
            enrollmentStatus: "ACTIVE",
            billingSource: studentDoc.schoolId ? "SCHOOL_FUNDED" : "PARENT_FUNDED",
            ...(effectiveProgrammeFee > 0
              ? {
                  agreedFee: effectiveProgrammeFee,
                  tuitionFee: effectiveProgrammeFee,
                  fee: effectiveProgrammeFee,
                  remainingBalance: inheritPaidCycle ? 0 : effectiveProgrammeFee,
                }
              : {}),
            ...(inheritPaidCycle
              ? {
                  paymentStatus: "PAID",
                  remainingBalance: 0,
                  ...(stuPaidThrough ? { paidThrough: stuPaidThrough, nextDueDate: stuPaidThrough } : {}),
                }
              : stuPaidThrough
              ? { nextDueDate: stuPaidThrough }
              : {}),
          };
        })()
      : {}),
  };

  // Update matching entry inside studentDoc.enrolledPrograms WITHOUT altering other programmes
  const updateStudentDoc = (rawStudent: Record<string, any>) => {
    const existingList = Array.isArray(rawStudent.enrolledPrograms)
      ? rawStudent.enrolledPrograms
      : [];

    const buildEntryFields = () => ({
      programId,
      programTitle: resolvedProgramTitle,
      programName: resolvedProgramTitle,
      programmeEnrollmentId: enrId,
      deliveryType: resolvedDelivery,
      tutorId: cleanTutorId,
      assignedTutorId: cleanTutorId,
      tutorName: resolvedTutorName,
      assignedTutorName: resolvedTutorName,
      tutorEmail: cleanTutorId ? resolvedTutorEmail : null,
      privateTutorAssignments: resolvedEntries,
      assignedTutorIds: assignedTutorIdsForEnrolment,
      assignedTutorNames: assignedTutorNamesForEnrolment,
      tutorPayoutRate: payoutRate,
      billingCycle,
      tutorAssignmentStatus: assignmentStatus,
      tutorExplicitlyUnassigned: !cleanTutorId,
      tutorAssignedAt: cleanTutorId ? nowIso : null,
      tutorAssignedBy: params.actorUid,
      updatedAt: nowIso,
    });

    let matchedIdx = -1;
    const structuredList = existingList.map((entry: any, idx: number) => {
      if (typeof entry === "string") {
        if (entry === programId || normalizeTitle(entry) === normalizeTitle(resolvedProgramTitle)) {
          matchedIdx = idx;
          return {
            id: programId,
            ...buildEntryFields(),
          };
        }
        return entry;
      }
      if (entry && typeof entry === "object") {
        const ePid = asString(entry.programId || entry.id);
        const eEnrId = asString(entry.programmeEnrollmentId);
        const eTitle = normalizeTitle(entry.programTitle || entry.programName || entry.title || entry.name);
        if (
          (eEnrId && eEnrId === enrId) ||
          (ePid && ePid === programId) ||
          (!ePid && eTitle && eTitle === normalizeTitle(resolvedProgramTitle))
        ) {
          matchedIdx = idx;
          return {
            ...entry,
            ...buildEntryFields(),
          };
        }
      }
      return entry;
    });

    if (matchedIdx < 0) {
      structuredList.push({
        id: programId,
        ...buildEntryFields(),
      });
    }

    // Build union of ALL assignedTutorIds across EVERY programme & co-tutor (for Firestore rules & tutor roster access)
    const idSet = new Set<string>();
    for (const e of structuredList) {
      if (!e || typeof e !== "object") continue;
      const singleId = asString(e.tutorId || e.assignedTutorId);
      if (singleId) idSet.add(singleId);
      if (Array.isArray(e.assignedTutorIds)) {
        for (const id of e.assignedTutorIds) {
          const clean = asString(id);
          if (clean) idSet.add(clean);
        }
      }
      if (Array.isArray(e.privateTutorAssignments)) {
        for (const item of e.privateTutorAssignments) {
          const clean = asString(item?.tutorId || item?.assignedTutorId);
          if (clean) idSet.add(clean);
        }
      }
    }
    const allAssignedTutorIds = Array.from(idSet);

    const hasMultipleProgrammes = structuredList.length > 1;
    const isPrimaryOrSingle =
      !hasMultipleProgrammes ||
      asString(rawStudent.currentBillableProgramId || rawStudent.programId) === programId;

    const patch: Record<string, any> = {
      enrolledPrograms: structuredList,
      assignedTutorIds: allAssignedTutorIds,
      updatedAt: nowIso,
    };

    // Only mirror top-level student tutor fields when this is the student's single/current primary programme
    // so multi-programme assignments NEVER overwrite another programme's tutor.
    if (isPrimaryOrSingle) {
      patch.tutorId = cleanTutorId || "";
      patch.assignedTutorId = cleanTutorId || "";
      patch.tutorName = resolvedTutorName || "";
      patch.assignedTutorName = resolvedTutorName || "";
      patch.privateTutorAssignments = resolvedEntries;
      patch.tutorPayoutRate = payoutRate;
    }

    return patch;
  };

  const writes: Promise<any>[] = [enrRef.set(enrPayload, { merge: true })];
  if (indSnap?.exists) {
    writes.push(
      db
        .collection("individualStudents")
        .doc(studentId)
        .set(updateStudentDoc(indSnap.data() || {}), { merge: true })
    );
  }
  if (stdSnap?.exists) {
    writes.push(
      db
        .collection("students")
        .doc(studentId)
        .set(updateStudentDoc(stdSnap.data() || {}), { merge: true })
    );
  }

  await Promise.all(writes);

  await db
    .collection("adminAuditLogs")
    .add({
      ...auditEntry,
      changeType: auditEntry.action,
      action: "UPDATE_PROGRAMME_TUTOR_ASSIGNMENT",
      studentId,
      programmeEnrollmentId: enrId,
      programId,
      programTitle: resolvedProgramTitle,
      actorEmail: asString(params.actorEmail) || null,
      createdAt: nowIso,
    })
    .catch(() => undefined);

  return {
    updated: true,
    programmeEnrollmentId: enrId,
    programId,
    tutorId: cleanTutorId,
    tutorName: resolvedTutorName,
    tutorPayoutRate: payoutRate,
    privateTutorAssignments: resolvedEntries,
    assignedTutorIds: assignedTutorIdsForEnrolment,
    deliveryType: resolvedDelivery,
    otherProgrammesPreserved: true,
  };
}
