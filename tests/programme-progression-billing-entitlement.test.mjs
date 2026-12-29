import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";

// Resolve extensionless TS imports & stub Firebase browser/admin init for deterministic Node tests
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./firebase" || specifier.endsWith("/lib/firebase")) {
      return {
        url: "data:text/javascript,export const db = {}; export const auth = {}; export const getAllClientDatabases = () => []; export const getStandbyFirestore = () => ({}); export const getDatabaseHeaders = () => ({}); export const withDatabaseHeaders = (h = {}) => h;",
        shortCircuit: true,
      };
    }
    if (specifier === "./firebase-admin" || specifier.endsWith("/_lib/firebase-admin")) {
      return {
        url: "data:text/javascript,export const adminDb = null; export const adminAuth = null; export default {};",
        shortCircuit: true,
      };
    }
    if (specifier.startsWith(".") && !path.extname(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    if (specifier.startsWith(".") && specifier.endsWith(".js")) {
      const tsCandidate = specifier.slice(0, -3) + ".ts";
      try {
        return nextResolve(tsCandidate, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  normalizeProgramRecord,
  getLagosCalendarDateKey,
  computeComplimentaryOfferEndDate,
  evaluateComplimentaryOfferStatus,
} = await import(new URL("../src/lib/programHierarchy.ts", import.meta.url).href);

const {
  assertZeroFinancialMutation,
  sanitizeTutorStudentUpdate,
  verifyTutorAssignedToStudent,
  evaluateStudentStageProgression,
  validateTutorStageTransition,
  FORBIDDEN_TUTOR_FINANCIAL_FIELDS,
} = await import(new URL("../api/_lib/tutor-progression-core.ts", import.meta.url).href);

const {
  buildSchoolProgrammeSubscriptionId,
  normalizeSchoolProgrammeRecord,
  computeSchoolProgrammeCheckoutSelection,
  isSpecificSchoolProgrammeEntitled,
  resolveSchoolProgrammeCapabilities,
  resolveSchoolCodingLabEligibility,
} = await import(new URL("../src/lib/schoolProgrammeEntitlement.ts", import.meta.url).href);

const {
  evaluateSubscriptionState,
  resolveLearnerProgrammeCapabilityEntry,
  resolveLearnerCapabilityUnion,
  isPortalRouteAllowedByCapabilities,
  isPortalRouteAllowedDuringLockdown,
  calculateRenewedPeriod,
} = await import(new URL("../api/_lib/subscription-core.ts", import.meta.url).href);

const {
  resolveStudentPortalEligibility,
  shouldUnlockStudentBillingTab,
  normalizeProgrammeEnrollmentDoc,
} = await import(new URL("../src/lib/programmeEnrollments.ts", import.meta.url).href);

const ROOT_DIR = process.cwd();

function buildSampleHierarchy() {
  const rootTech = normalizeProgramRecord("root-technology-programme", {
    title: "Technology Programme",
    slug: "technology-programme",
    status: "PUBLISHED",
    nodeType: "CONTAINER",
    isPrimaryRoot: true,
    primaryRootKey: "technology",
    progressionRule: "sequential",
    hasCodingLab: true,
    hasResources: true,
    hasAssessments: true,
    hasLiveClasses: true,
  });

  const stage1 = normalizeProgramRecord("tech-stage-1", {
    title: "Stage 1: Block Coding Foundations",
    slug: "stage-1-block-coding",
    status: "PUBLISHED",
    nodeType: "ENROLLABLE",
    parentProgramId: "root-technology-programme",
    rootProgramId: "root-technology-programme",
    stageNumber: 1,
    sortOrder: 1,
    hasCodingLab: true,
  });

  const stage2 = normalizeProgramRecord("tech-stage-2", {
    title: "Stage 2: Python Core",
    slug: "stage-2-python-core",
    status: "PUBLISHED",
    nodeType: "ENROLLABLE",
    parentProgramId: "root-technology-programme",
    rootProgramId: "root-technology-programme",
    stageNumber: 2,
    sortOrder: 2,
    prerequisiteProgramIds: ["tech-stage-1"],
    hasCodingLab: true,
  });

  const stage3 = normalizeProgramRecord("tech-stage-3", {
    title: "Stage 3: Applied AI Systems",
    slug: "stage-3-applied-ai",
    status: "PUBLISHED",
    nodeType: "ENROLLABLE",
    parentProgramId: "root-technology-programme",
    rootProgramId: "root-technology-programme",
    stageNumber: 3,
    sortOrder: 3,
    prerequisiteProgramIds: ["tech-stage-2"],
    hasCodingLab: true,
  });

  const rootMusic = normalizeProgramRecord("root-music-programme", {
    title: "Music Programme",
    slug: "music-programme",
    status: "PUBLISHED",
    nodeType: "CONTAINER",
    isPrimaryRoot: true,
    primaryRootKey: "music",
    progressionRule: "flexible",
    hasCodingLab: false,
    hasEdclub: false,
    hasResources: true,
    hasAssessments: true,
    hasLiveClasses: true,
  });

  const musicPiano1 = normalizeProgramRecord("music-piano-1", {
    title: "Piano Foundation Grade 1",
    slug: "piano-grade-1",
    status: "PUBLISHED",
    nodeType: "ENROLLABLE",
    parentProgramId: "root-music-programme",
    rootProgramId: "root-music-programme",
    stageNumber: 1,
    sortOrder: 1,
    hasCodingLab: false,
  });

  const musicTheory2 = normalizeProgramRecord("music-theory-2", {
    title: "Sight Reading & Theory",
    slug: "music-theory-2",
    status: "PUBLISHED",
    nodeType: "ENROLLABLE",
    parentProgramId: "root-music-programme",
    rootProgramId: "root-music-programme",
    stageNumber: 2,
    sortOrder: 2,
    hasCodingLab: false,
  });

  return [rootTech, stage1, stage2, stage3, rootMusic, musicPiano1, musicTheory2];
}

// ============================================================================
// SUITE A — TUTOR PROGRESSION, PREREQUISITES, ENROLMENT BOUNDARY & ZERO FINANCIAL MUTATION
// ============================================================================
test("Suite A: Tutor progression authorization, sequential vs flexible rules, enrolment scope boundary, and zero financial mutation", () => {
  const allPrograms = buildSampleHierarchy();

  // A1 & A2: Assigned vs unrelated tutor authorization (direct, multi-tutor, school, unassigned)
  const studentDoc = {
    fullName: "Adaobi Learner",
    tutorId: "tutor_assigned_1",
    assignedTutorIds: ["tutor_co_2"],
    schoolId: "school_partner_alpha",
    approvedFee: 180000,
    amountPaid: 180000,
  };

  assert.equal(
    verifyTutorAssignedToStudent({
      tutorUid: "tutor_assigned_1",
      tutorDocIds: ["tutor_assigned_1"],
      tutorAssignedSchoolIds: [],
      tutorAssignedStudentIds: [],
      tutorAssignedProgramIds: [],
      studentId: "stu_1",
      studentDoc,
    }).authorized,
    true
  );

  assert.equal(
    verifyTutorAssignedToStudent({
      tutorUid: "tutor_school_partner",
      tutorDocIds: ["tutor_school_partner"],
      tutorAssignedSchoolIds: ["school_partner_alpha"],
      tutorAssignedStudentIds: [],
      tutorAssignedProgramIds: [],
      studentId: "stu_1",
      studentDoc,
    }).authorized,
    true
  );

  const unrelatedCheck = verifyTutorAssignedToStudent({
    tutorUid: "tutor_outsider_99",
    tutorDocIds: ["tutor_outsider_99"],
    tutorAssignedSchoolIds: ["school_other_beta"],
    tutorAssignedStudentIds: ["stu_other"],
    tutorAssignedProgramIds: [],
    studentId: "stu_1",
    studentDoc,
  });
  assert.equal(unrelatedCheck.authorized, false);

  // A3 & A4: Sequential pathway prevents skipping prerequisite tech-stage-1 to jump to tech-stage-2 or tech-stage-3
  const skipStage3 = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1", "tech-stage-2", "tech-stage-3"],
    completedStageIds: [],
    currentStageId: "tech-stage-1",
    targetStageId: "tech-stage-3",
    actionType: "UNLOCK_STAGE",
    actorRole: "tutor",
  });
  assert.equal(skipStage3.allowed, false);
  assert.ok(
    skipStage3.code === "PREREQUISITE_NOT_MET" || skipStage3.code === "SEQUENTIAL_ORDER_VIOLATION"
  );

  // Completing Stage 1 and advancing to Stage 2 succeeds cleanly
  const completeStage1 = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1", "tech-stage-2", "tech-stage-3"],
    completedStageIds: [],
    currentStageId: "tech-stage-1",
    targetStageId: "tech-stage-1",
    actionType: "MARK_STAGE_COMPLETED",
    actorRole: "tutor",
  });
  assert.equal(completeStage1.allowed, true);

  const advanceToStage2 = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1", "tech-stage-2", "tech-stage-3"],
    completedStageIds: ["tech-stage-1"],
    currentStageId: "tech-stage-1",
    targetStageId: "tech-stage-2",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(advanceToStage2.allowed, true);

  // A5: Flexible pathway (Music) permits eligible progression even to Stage 2 directly
  const flexMusicStage2 = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-music-programme"],
    assignedStageIds: ["music-piano-1", "music-theory-2"],
    completedStageIds: [],
    currentStageId: "music-piano-1",
    targetStageId: "music-theory-2",
    actionType: "UNLOCK_STAGE",
    actorRole: "tutor",
  });
  assert.equal(flexMusicStage2.allowed, true);

  // Enrolment boundary: tutor cannot jump student enrolled only in Technology into Music programme
  const crossRootBoundary = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1"],
    completedStageIds: ["tech-stage-1"],
    currentStageId: "tech-stage-1",
    targetStageId: "music-piano-1",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(crossRootBoundary.allowed, false);
  assert.equal(crossRootBoundary.code, "REQUIRES_ADMIN_ENROLLMENT");

  // A6: Completed stages stay preserved in evaluated stage progression
  const evalState = evaluateStudentStageProgression({
    allPrograms,
    enrolledProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1", "tech-stage-2", "tech-stage-3"],
    completedStageIds: ["tech-stage-1"],
    currentStageId: "tech-stage-2",
  });
  assert.deepEqual(evalState.completedStageIds, ["tech-stage-1"]);
  assert.equal(evalState.currentStage?.id, "tech-stage-2");
  assert.equal(evalState.nextEligibleStage?.id, "tech-stage-3");

  // A7, A8, A9: Tutor actions strictly reject and strip financial mutations
  for (const forbiddenField of FORBIDDEN_TUTOR_FINANCIAL_FIELDS) {
    assert.throws(
      () => assertZeroFinancialMutation({ [forbiddenField]: 0 }, "tutor"),
      /SECURITY_VIOLATION/
    );
  }
  const sanitized = sanitizeTutorStudentUpdate(
    {
      currentStageProgramId: "tech-stage-2",
      approvedFee: 0,
      agreedFee: 1,
      amountPaid: 999999,
      invoiceId: "forged_inv",
      paystackSubscriptionCode: "forged_sub",
    },
    "tutor"
  );
  assert.equal(sanitized.currentStageProgramId, "tech-stage-2");
  assert.equal("approvedFee" in sanitized, false);
  assert.equal("amountPaid" in sanitized, false);
  assert.equal("invoiceId" in sanitized, false);

  // A10: Admin override correction bypasses sequential lock & commercial scope restrictions
  const adminOverride = validateTutorStageTransition({
    allPrograms,
    enrolledRootProgramIds: ["root-technology-programme"],
    assignedStageIds: ["tech-stage-1"],
    completedStageIds: [],
    currentStageId: "tech-stage-1",
    targetStageId: "tech-stage-3",
    actionType: "ADMIN_CORRECTION",
    actorRole: "admin",
  });
  assert.equal(adminOverride.allowed, true);
  assert.equal(adminOverride.code, "OK");
});

// ============================================================================
// SUITE B — PROGRAMME LIFECYCLE POLICIES (ONE_OFF vs RENEWABLE, MANUAL vs AUTOMATIC)
// ============================================================================
test("Suite B: Lifecycle policies separate ONE_OFF vs RENEWABLE and MANUAL vs AUTOMATIC renewal, preserving historical progress", () => {
  // B1: ONE_OFF programme forces renewalMethod = MANUAL and never auto-renews even if raw doc hints AUTOMATIC
  const oneOffBootcamp = normalizeProgramRecord("prog-summer-bootcamp", {
    title: "Summer Robotics One-Off Camp",
    status: "PUBLISHED",
    pricingConfig: {
      paymentRequirement: "PAID",
      billingType: "ONE_TIME",
      amount: 65000,
    },
    lifecyclePolicy: "ONE_OFF",
    renewalMethod: "AUTOMATIC",
    hasCodingLab: true,
  });
  assert.equal(oneOffBootcamp.lifecyclePolicy, "ONE_OFF");
  assert.equal(oneOffBootcamp.renewalMethod, "MANUAL");

  // B2: RENEWABLE with ONE_TIME payment type uses MANUAL renewal (student can renew manually when due)
  const renewableManual = normalizeProgramRecord("prog-termly-coding", {
    title: "Termly Coding Track",
    status: "PUBLISHED",
    pricingConfig: {
      paymentRequirement: "PAID",
      billingType: "ONE_TIME",
      amount: 55000,
    },
    lifecyclePolicy: "RENEWABLE",
    renewalMethod: "MANUAL",
  });
  assert.equal(renewableManual.lifecyclePolicy, "RENEWABLE");
  assert.equal(renewableManual.renewalMethod, "MANUAL");
  assert.equal(renewableManual.pricingConfig.billingType, "ONE_TIME");

  // B3: RECURRING programme respects Paystack recurring interval & AUTOMATIC renewal
  const recurringProg = normalizeProgramRecord("prog-monthly-mentorship", {
    title: "Monthly Private Coding Mentorship",
    status: "PUBLISHED",
    pricingConfig: {
      paymentRequirement: "PAID",
      billingType: "RECURRING",
      billingInterval: "monthly",
      amount: 35000,
    },
    lifecyclePolicy: "RENEWABLE",
    renewalMethod: "AUTOMATIC",
  });
  assert.equal(recurringProg.lifecyclePolicy, "RENEWABLE");
  assert.equal(recurringProg.renewalMethod, "AUTOMATIC");
  assert.equal(recurringProg.pricingConfig.billingType, "RECURRING");
  assert.equal(recurringProg.pricingConfig.billingInterval, "monthly");

  // B4: Cancelling recurring renewal (`NON_RENEWING` / `cancelAtPeriodEnd`) keeps current paid period active until expiry
  const midPeriodSub = {
    id: "prog_enr_rec_1",
    accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
    accountId: "stu_1",
    billingResponsibility: "STUDENT_SELF_FUNDED",
    status: "ACTIVE",
    amount: 35000,
    remainingBalance: 0,
    currency: "NGN",
    billingCycle: "Monthly",
    durationWeeks: 4,
    currentPeriodEndAt: "2026-08-30T12:00:00+01:00",
    nextDueAt: "2026-08-30T12:00:00+01:00",
    gracePeriodDays: 7,
  };
  const evalBeforeEnd = evaluateSubscriptionState({
    subscription: midPeriodSub,
    now: new Date("2026-08-10T10:00:00+01:00"),
  });
  assert.equal(evalBeforeEnd.isLocked, false);
  assert.equal(evalBeforeEnd.status, "ACTIVE");

  // B5: Manual/grace renewal extends accurately from currentPeriodEndAt
  const renewed = calculateRenewedPeriod({
    currentPeriodEndAt: "2026-08-30T12:00:00+01:00",
    paidAt: "2026-08-29T15:00:00+01:00",
    durationWeeks: 12,
  });
  assert.equal(renewed.renewalMode, "EARLY_EXTENSION");
  assert.equal(
    Math.round((renewed.periodEndAt.getTime() - renewed.periodStartAt.getTime()) / (7 * 24 * 60 * 60 * 1000)),
    12
  );

  // B6 & B7: Expired ONE_OFF programme enters expired historical mode without payment lock and preserves dashboard/history routes
  const expiredOneOffEntry = resolveLearnerProgrammeCapabilityEntry({
    programmeId: oneOffBootcamp.id,
    programmeName: oneOffBootcamp.title,
    programDoc: oneOffBootcamp,
    enrollmentDoc: {
      lifecyclePolicy: "ONE_OFF",
      enrollmentStatus: "COMPLETED",
      remainingBalance: 0,
      paidThrough: "2026-05-31",
    },
    now: new Date("2026-06-15T12:00:00+01:00"),
  });
  assert.equal(expiredOneOffEntry.isExpiredOneOff, true);
  assert.equal(expiredOneOffEntry.isExpired, true);
  assert.equal(expiredOneOffEntry.isActive, false);

  const unionCaps = resolveLearnerCapabilityUnion([expiredOneOffEntry]);
  assert.equal(unionCaps.basicHistoricalOnlyMode, true);
  assert.equal(unionCaps.hasCodingLab, false);
  assert.equal(unionCaps.hasAssessments, false);

  const historicalEntitlement = {
    role: "student",
    isLocked: false,
    basicHistoricalOnlyMode: true,
    effectiveCapabilities: unionCaps,
  };
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student", historicalEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/courses", historicalEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/achievements", historicalEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/payments", historicalEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/settings", historicalEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/coding-lab", historicalEntitlement), false);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/exams", historicalEntitlement), false);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/edge-club", historicalEntitlement), false);
});

// ============================================================================
// SUITE C — PERMANENT FREE vs TIME-LIMITED COMPLIMENTARY OFFERS (Africa/Lagos)
// ============================================================================
test("Suite C: Permanently free programmes & time-limited complimentary offers in Africa/Lagos timezone", () => {
  // C1: Permanently free programme never generates payable invoice or checkout amount
  const permFreeSchoolProg = normalizeSchoolProgrammeRecord(
    {
      id: "prog-free-club",
      name: "Community Safety Club",
      paymentRequirement: "FREE",
      baseFee: 120000,
      status: "ACTIVE",
      durationMode: "admin_controlled",
    },
    0,
    { schoolId: "sch_1" }
  );
  assert.equal(permFreeSchoolProg.paymentRequirement, "FREE");
  assert.equal(permFreeSchoolProg.computedFee, 0);
  assert.equal(permFreeSchoolProg.remainingBalance, 0);
  assert.equal(permFreeSchoolProg.isPayableNow, false);
  assert.equal(permFreeSchoolProg.isAccessEntitled, true);
  assert.equal(permFreeSchoolProg.paymentStatus, "FREE");

  // C2, C3, C5, C6, C9: 3-month complimentary offer preserves standardFee (₦180,000), uses Africa/Lagos boundaries, and expires automatically
  const endDate = computeComplimentaryOfferEndDate("2026-01-01", 3, "MONTHS");
  assert.equal(endDate, "2026-04-01");

  const compOffer = {
    enabled: true,
    offerType: "TEMPORARY_COMPLIMENTARY",
    startDate: "2026-01-01",
    endDate: "2026-03-31",
    durationMonths: 3,
    durationUnit: "MONTHS",
    standardFee: 180000,
    complimentaryFee: 0,
    reason: "Q1 Pilot Grant",
    schoolId: "sch_alpha",
    programId: "prog-tech",
  };

  // Africa/Lagos boundary test: 2025-12-31T22:30:00Z is 2025-12-31 23:30 WAT (UPCOMING),
  // whereas 2025-12-31T23:30:00Z is 2026-01-01 00:30 WAT (ACTIVE!)
  assert.equal(getLagosCalendarDateKey("2025-12-31T23:30:00Z"), "2026-01-01");
  const beforeStartEval = evaluateComplimentaryOfferStatus(
    compOffer,
    180000,
    "2025-12-31T22:30:00Z"
  );
  assert.equal(beforeStartEval.status, "UPCOMING");
  assert.equal(beforeStartEval.isActiveComplimentary, false);
  assert.equal(beforeStartEval.effectivePayableFee, 180000);

  const activeStartEval = evaluateComplimentaryOfferStatus(
    compOffer,
    180000,
    "2025-12-31T23:30:00Z"
  );
  assert.equal(activeStartEval.status, "ACTIVE");
  assert.equal(activeStartEval.isActiveComplimentary, true);
  assert.equal(activeStartEval.effectivePayableFee, 0);
  assert.equal(activeStartEval.standardFee, 180000);

  // On March 31 22:50 UTC (23:50 WAT), still ACTIVE; at March 31 23:30 UTC (April 1 00:30 WAT), EXPIRED -> standardFee ₦180,000 restored!
  assert.equal(
    evaluateComplimentaryOfferStatus(compOffer, 180000, "2026-03-31T22:50:00Z").status,
    "ACTIVE"
  );
  const expiredOfferEval = evaluateComplimentaryOfferStatus(
    compOffer,
    180000,
    "2026-03-31T23:30:00Z"
  );
  assert.equal(expiredOfferEval.status, "EXPIRED");
  assert.equal(expiredOfferEval.isActiveComplimentary, false);
  assert.equal(expiredOfferEval.effectivePayableFee, 180000);
  assert.equal(expiredOfferEval.standardFee, 180000);

  // C4: School-specific offer does NOT grant complimentary access to another school
  const schoolAlphaTech = normalizeSchoolProgrammeRecord(
    {
      id: "prog-tech",
      name: "Technology Programme",
      baseFee: 180000,
      status: "ACTIVE",
      durationMode: "admin_controlled",
      complimentaryOffer: compOffer,
    },
    0,
    { schoolId: "sch_alpha", now: new Date("2026-02-15T12:00:00+01:00") }
  );
  const schoolBetaTech = normalizeSchoolProgrammeRecord(
    {
      id: "prog-tech",
      name: "Technology Programme",
      baseFee: 180000,
      status: "ACTIVE",
      durationMode: "admin_controlled",
    },
    0,
    { schoolId: "sch_beta", now: new Date("2026-02-15T12:00:00+01:00") }
  );
  assert.equal(schoolAlphaTech.paymentStatus, "COMPLIMENTARY");
  assert.equal(schoolAlphaTech.computedFee, 0);
  assert.equal(schoolBetaTech.paymentStatus, "PAYMENT_DUE");
  assert.equal(schoolBetaTech.computedFee, 180000);

  // C8: Revoking an offer preserves standardFee and audit metadata and transitions status to REVOKED
  const revokedEval = evaluateComplimentaryOfferStatus(
    {
      ...compOffer,
      revokedAt: "2026-02-20T10:00:00+01:00",
      revokedByUid: "admin_1",
      revokeReason: "Converted to standard term billing",
    },
    180000,
    "2026-02-21T10:00:00+01:00"
  );
  assert.equal(revokedEval.status, "REVOKED");
  assert.equal(revokedEval.isActiveComplimentary, false);
  assert.equal(revokedEval.effectivePayableFee, 180000);
});

// ============================================================================
// SUITE D — SELECTIVE SCHOOL PROGRAMME BILLING & INDEPENDENT ALLOCATIONS
// ============================================================================
test("Suite D: School selective programme billing, per-head roster calculation, partial payment, complimentary exclusion & expiry", () => {
  const activeNow = new Date("2026-02-15T12:00:00+01:00");
  const rawSchoolPrograms = [
    {
      id: "prog-tech",
      name: "Technology Programme",
      billingModel: "package",
      baseFee: 180000,
      billingFrequency: "termly",
      status: "ACTIVE",
      durationMode: "admin_controlled",
      hasCodingLab: true,
    },
    {
      id: "prog-music",
      name: "Music Programme",
      billingModel: "package",
      baseFee: 90000,
      billingFrequency: "termly",
      status: "ACTIVE",
      durationMode: "admin_controlled",
      complimentaryOffer: {
        enabled: true,
        offerType: "TEMPORARY_COMPLIMENTARY",
        startDate: "2026-01-01",
        endDate: "2026-03-31",
        standardFee: 90000,
      },
    },
    {
      id: "prog-lit",
      name: "Digital Literacy",
      billingModel: "per_head",
      amountPerHead: 5000,
      billingFrequency: "termly",
      status: "ACTIVE",
      durationMode: "admin_controlled",
      hasEdclub: true,
    },
    {
      id: "prog-design",
      name: "Creative Design",
      billingModel: "package",
      baseFee: 120000,
      amountPaid: 60000,
      remainingBalance: 60000,
      paymentStatus: "PARTIALLY_PAID",
      billingFrequency: "termly",
      status: "ACTIVE",
      durationMode: "admin_controlled",
    },
  ];

  // D1+: Empty selection must NEVER default to paying everything
  const emptyCheckout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20, // Digital Literacy = 20 * 5000 = 100,000
    selectedProgramIds: [],
    requireExplicitSelection: true,
    now: activeNow,
  });
  assert.equal(emptyCheckout.valid, false);
  assert.equal(emptyCheckout.error?.code, "SCHOOL_PROGRAMME_SELECTION_REQUIRED");

  // D1, D4, D8, D9: Selecting Technology + Digital Literacy computes exact ₦180,000 + ₦100,000 = ₦280,000, leaving Creative Design unpaid
  const subsetCheckout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20,
    selectedProgramIds: ["prog-tech", "prog-lit"],
    now: activeNow,
  });
  assert.equal(subsetCheckout.valid, true);
  assert.equal(subsetCheckout.totalPayableNow, 280000);
  assert.equal(subsetCheckout.allocations.length, 2);
  assert.equal(
    subsetCheckout.allocations.find((a) => a.programId === "prog-lit")?.amountAllocated,
    100000
  );
  assert.equal(
    subsetCheckout.allocations.find((a) => a.programId === "prog-tech")?.subscriptionId,
    buildSchoolProgrammeSubscriptionId("sch_multi_1", "prog-tech")
  );
  // Total outstanding includes Tech (180k) + Lit (100k) + Design balance (60k) = 340k (Music 0k excluded)
  assert.equal(subsetCheckout.totalOutstandingAllProgrammes, 340000);

  // D6: Selecting an unknown or foreign school programme ID is strictly rejected
  const foreignProgCheckout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20,
    selectedProgramIds: ["prog-foreign-school-secret"],
    now: activeNow,
  });
  assert.equal(foreignProgCheckout.valid, false);
  assert.equal(foreignProgCheckout.error?.code, "INVALID_SCHOOL_PROGRAMME_SELECTION");

  // D9: Selecting a complimentary programme fails closed
  const compCheckout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20,
    selectedProgramIds: ["prog-music"],
    now: activeNow,
  });
  assert.equal(compCheckout.valid, false);
  assert.equal(compCheckout.error?.code, "SCHOOL_PROGRAMME_FREE_OR_COMPLIMENTARY");

  // D10: Once complimentary offer expires (April 2), Music becomes selectable and payable at ₦90,000
  const postOfferCheckout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20,
    selectedProgramIds: ["prog-music"],
    now: new Date("2026-04-02T10:00:00+01:00"),
  });
  assert.equal(postOfferCheckout.valid, true);
  assert.equal(postOfferCheckout.totalPayableNow, 90000);

  // D13: Partial 50% upfront payment updates only selected programme's remaining balance independently
  const partial50Checkout = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: rawSchoolPrograms,
    schoolId: "sch_multi_1",
    rosterStudentCount: 20,
    selectedProgramIds: ["prog-tech"],
    requestedPercentage: 50,
    now: activeNow,
  });
  assert.equal(partial50Checkout.valid, true);
  assert.equal(partial50Checkout.totalPayableNow, 90000);
  assert.equal(partial50Checkout.allocations[0].remainingBalanceAfterPayment, 90000);
  assert.equal(partial50Checkout.allocations[0].paymentStatusAfterPayment, "PARTIALLY_PAID");

  // D16: Legacy single-contract school without per-programme amounts triggers legacy fallback entitlement
  const legacySchool = {
    id: "sch_legacy",
    billing: { baseAmount: 250000, status: "ACTIVE" },
    programs: [
      {
        id: "legacy-coding",
        name: "Robotics Club",
        hasCodingLab: true,
        status: "ACTIVE",
        durationMode: "admin_controlled",
      },
    ],
  };
  const legacySummary = computeSchoolProgrammeCheckoutSelection({
    rawPrograms: legacySchool.programs,
    schoolId: "sch_legacy",
    rosterStudentCount: 15,
    selectedProgramIds: ["legacy-coding"],
    requireExplicitSelection: false,
    now: activeNow,
  });
  assert.equal(legacySummary.isLegacyGlobalMode, true);
  const legacyNormalized = legacySummary.allNormalizedProgrammes[0];
  assert.equal(
    isSpecificSchoolProgrammeEntitled({
      programme: legacyNormalized,
      schoolDoc: legacySchool,
      rawProgramme: legacySchool.programs[0],
      now: activeNow,
    }),
    true
  );
});

// ============================================================================
// SUITE E — PARENT & INDIVIDUAL STUDENT REGRESSION + MULTI-CHILD ISOLATION
// ============================================================================
test("Suite E: Parent multi-child isolation and individual self-funded programme isolation remain intact", () => {
  const now = new Date("2026-07-20T12:00:00+01:00");

  // Child A expired & locked; Child B active & paid -> Parent keeps access to active child B and parent billing
  const childASub = evaluateSubscriptionState({
    subscription: {
      id: "parent_p1_child_a",
      accountType: "PARENT_CHILD",
      accountId: "p1",
      parentId: "p1",
      studentId: "child_a",
      billingResponsibility: "PARENT",
      status: "ACTIVE",
      amount: 50000,
      remainingBalance: 50000,
      currency: "NGN",
      billingCycle: "Monthly",
      durationWeeks: 4,
      nextDueAt: "2026-07-01T12:00:00+01:00",
      gracePeriodDays: 7,
    },
    now,
  });
  const childBSub = evaluateSubscriptionState({
    subscription: {
      id: "parent_p1_child_b",
      accountType: "PARENT_CHILD",
      accountId: "p1",
      parentId: "p1",
      studentId: "child_b",
      billingResponsibility: "PARENT",
      status: "ACTIVE",
      amount: 50000,
      remainingBalance: 0,
      currency: "NGN",
      billingCycle: "Monthly",
      durationWeeks: 4,
      nextDueAt: "2026-08-20T12:00:00+01:00",
      gracePeriodDays: 7,
    },
    now,
  });

  assert.equal(childASub.isLocked, true);
  assert.equal(childBSub.isLocked, false);

  // Union across Child A (expired) + Child B (active Music) keeps Parent unlocked & Music capabilities enabled
  const unionParentCaps = resolveLearnerCapabilityUnion([
    {
      programmeId: "root-technology-programme",
      programmeName: "Technology",
      isActive: false,
      isExpired: true,
      hasCodingLab: true,
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasEdclub: false,
    },
    {
      programmeId: "root-music-programme",
      programmeName: "Music",
      isActive: true,
      isExpired: false,
      hasCodingLab: false,
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasEdclub: false,
    },
  ]);
  assert.equal(unionParentCaps.hasActiveProgrammes, true);
  assert.equal(unionParentCaps.basicHistoricalOnlyMode, false);
  assert.equal(unionParentCaps.hasCodingLab, false);
  assert.equal(unionParentCaps.hasResources, true);
  assert.equal(unionParentCaps.hasAssessments, true);

  // Parent-managed child still cannot self-unlock student billing
  const childElig = resolveStudentPortalEligibility({ registrationType: "parent", parentId: "p1" });
  assert.equal(childElig.canSelfDiscoverAndEnroll, false);
  assert.equal(shouldUnlockStudentBillingTab({ eligibility: childElig, selfFundedEnrollments: [] }), false);

  // Individual self-funded enrolments maintain separate billing & cycle states
  const enr1 = normalizeProgrammeEnrollmentDoc("enr_ind_1", {
    studentUid: "stu_ind_1",
    programId: "prog-tech",
    programTitle: "Technology",
    billingResponsibility: "STUDENT_SELF_FUNDED",
    enrollmentStatus: "ACTIVE",
    paymentStatus: "PAID",
    approvedFee: 60000,
    amountPaid: 60000,
    remainingBalance: 0,
  });
  const enr2 = normalizeProgrammeEnrollmentDoc("enr_ind_2", {
    studentUid: "stu_ind_1",
    programId: "prog-music",
    programTitle: "Music",
    billingResponsibility: "STUDENT_SELF_FUNDED",
    enrollmentStatus: "RENEWAL_DUE",
    paymentStatus: "UNPAID",
    approvedFee: 40000,
    amountPaid: 0,
    remainingBalance: 40000,
  });
  assert.equal(enr1.enrollmentStatus, "ACTIVE");
  assert.equal(enr2.enrollmentStatus, "RENEWAL_DUE");
  assert.equal(enr2.remainingBalance, 40000);
});

// ============================================================================
// SUITE F — CAPABILITY UNION ACCESS CONTROL, SCHOOL ISOLATION, ADMIN LOCKS & BACKEND AUTHZ
// ============================================================================
test("Suite F: Programme capability union, school programme isolation, manual admin restriction preservation & security invariants", () => {
  const now = new Date("2026-02-15T12:00:00+01:00");

  // F1 & F2: Multi-programme student where Technology expired but Music remains active
  const techExpired = resolveLearnerProgrammeCapabilityEntry({
    programmeId: "root-technology-programme",
    programmeName: "Technology Programme",
    programDoc: { id: "root-technology-programme", hasCodingLab: true, hasResources: true, hasAssessments: true, hasLiveClasses: true },
    enrollmentDoc: { lifecyclePolicy: "RENEWABLE", remainingBalance: 80000, paidThrough: "2026-01-31" },
    evaluated: { isLocked: true, status: "LOCKED" },
    now,
  });
  const musicActive = resolveLearnerProgrammeCapabilityEntry({
    programmeId: "root-music-programme",
    programmeName: "Music Programme",
    programDoc: { id: "root-music-programme", hasCodingLab: false, hasResources: true, hasAssessments: true, hasLiveClasses: true },
    enrollmentDoc: { lifecyclePolicy: "RENEWABLE", remainingBalance: 0, paidThrough: "2026-03-31", enrollmentStatus: "ACTIVE" },
    evaluated: { isLocked: false, status: "ACTIVE" },
    now,
  });

  const combined = resolveLearnerCapabilityUnion([techExpired, musicActive]);
  assert.equal(combined.hasCodingLab, false, "Expired Technology revokes Coding Lab");
  assert.equal(combined.hasResources, true, "Active Music preserves Resources");
  assert.equal(combined.hasAssessments, true, "Active Music preserves Assessments");
  assert.equal(combined.hasLiveClasses, true, "Active Music preserves Live Classes");
  assert.equal(combined.basicHistoricalOnlyMode, false);

  const partialEntitlement = {
    role: "student",
    isLocked: false,
    basicHistoricalOnlyMode: false,
    effectiveCapabilities: combined,
  };
  assert.equal(isPortalRouteAllowedByCapabilities("/coding-lab", partialEntitlement), false);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/coding-lab", partialEntitlement), false);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/resources", partialEntitlement), true);
  assert.equal(isPortalRouteAllowedByCapabilities("/portal/student/exams", partialEntitlement), true);

  // F7: Manual admin lock on a single expired programme is NEVER masked by basicHistoricalOnlyMode
  const manuallyLockedExpired = {
    role: "student",
    studentFundingCategory: "INDIVIDUAL_SELF_FUNDED",
    isLocked: true,
    hasNonPaymentRestriction: true,
    hasPaymentRestriction: false,
    basicHistoricalOnlyMode: true,
    effectiveCapabilities: resolveLearnerCapabilityUnion([techExpired]),
  };
  assert.equal(
    isPortalRouteAllowedDuringLockdown("/portal/student/courses", manuallyLockedExpired),
    false,
    "Manual administrative restriction overrides historical-only relaxation"
  );

  // F9: School programme capability resolution handles mixed PAID, COMPLIMENTARY, PAYMENT_DUE, EXPIRED independently
  const mixedSchoolDoc = {
    id: "sch_mixed",
    onboardingStatus: "ACTIVE",
    billing: { perProgrammeBillingActive: true, status: "ACTIVE" },
    programs: [
      {
        id: "prog-tech-expired",
        name: "Coding Academy",
        baseFee: 180000,
        amountPaid: 0,
        remainingBalance: 180000,
        paymentStatus: "PAYMENT_DUE",
        status: "ACTIVE",
        durationMode: "admin_controlled",
        hasCodingLab: true,
        hasResources: true,
        hasAssessments: true,
        hasLiveClasses: true,
      },
      {
        id: "prog-music-free",
        name: "Music Appreciation",
        baseFee: 90000,
        status: "ACTIVE",
        durationMode: "admin_controlled",
        hasCodingLab: false,
        hasResources: true,
        hasAssessments: false,
        hasLiveClasses: true,
        complimentaryOffer: {
          enabled: true,
          offerType: "TEMPORARY_COMPLIMENTARY",
          startDate: "2026-01-01",
          endDate: "2026-03-31",
          standardFee: 90000,
        },
      },
    ],
  };

  const schoolCapEval = resolveSchoolProgrammeCapabilities({
    schoolDoc: mixedSchoolDoc,
    now,
  });
  assert.equal(schoolCapEval.capabilities.hasCodingLab, false);
  assert.equal(schoolCapEval.capabilities.hasResources, true);
  assert.equal(schoolCapEval.capabilities.hasLiveClasses, true);
  assert.equal(schoolCapEval.capabilities.hasAssessments, false);
  assert.equal(
    resolveSchoolCodingLabEligibility({ schoolDoc: mixedSchoolDoc, now }).eligible,
    false
  );

  // Security & Firestore Rules static verification for Part 9 & Part 12
  const rulesText = fs.readFileSync(path.join(ROOT_DIR, "firestore.rules"), "utf8");
  assert.ok(rulesText.includes("match /studentProgressionHistory/{historyId}"));
  assert.ok(rulesText.includes("allow update, delete: if false;"));
  assert.ok(rulesText.includes("'pricingArrangement', 'agreedFee', 'billingModel'") || rulesText.includes("'pricingArrangement','agreedFee','billingModel'"));
  assert.ok(rulesText.includes("'complimentaryOffer', 'onboardingStatus', 'partnershipStatus'"));

  const indexesJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "firestore.indexes.json"), "utf8"));
  const indexGroups = new Set(indexesJson.indexes.map((i) => i.collectionGroup));
  assert.ok(indexGroups.has("studentProgressionHistory"));
  assert.ok(indexGroups.has("billingSubscriptions"));

  // Backend coding lab capability check & reconciliation idempotency markers exist
  const gameFn = fs.readFileSync(path.join(ROOT_DIR, "netlify/functions/coding-lab-game.ts"), "utf8");
  const reconFn = fs.readFileSync(path.join(ROOT_DIR, "api/_lib/payment-reconciliation.ts"), "utf8");
  assert.ok(gameFn.includes("basicHistoricalOnlyMode"));
  assert.ok(gameFn.includes("hasCodingLab"));
  assert.ok(reconFn.includes("selectedSchoolProgramIds") || reconFn.includes("schoolProgrammeAllocations"));
});
