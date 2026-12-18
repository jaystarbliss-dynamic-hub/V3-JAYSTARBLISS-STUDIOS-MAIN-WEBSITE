/**
 * Programme-Based Tutor Assignment & Earnings Distribution — Pure Core Engine
 *
 * Pure, dependency-free business logic for:
 *  - Normalizing & validating programme-specific tutor assignments and earning percentages
 *  - Deterministic kobo-safe split calculations (guaranteed never to exceed paid fee)
 *  - Immutable snapshot record generation with idempotent document IDs
 *  - Safe reversal / clawback delta calculations for refunded or reversed payments
 *  - Clean aggregation separating Programme-Based Earnings from School-Based / Direct Earnings
 */

export type ProgrammeTutorEarningStatus = "PENDING" | "APPROVED" | "PAID" | "REVERSED";

export type ProgrammeTutorEarningSource = "PROGRAMME_ENROLMENT";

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

export interface ProgrammeTutorSplitItem {
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  percentage: number;
  earningAmount: number;
  earningAmountMinorUnits: number;
}

export interface ProgrammeTutorSplitCalculation {
  paidAmount: number;
  paidAmountMinorUnits: number;
  totalAllocatedPercentage: number;
  remainingPlatformPercentage: number;
  totalTutorPayout: number;
  totalTutorPayoutMinorUnits: number;
  platformRetainedAmount: number;
  platformRetainedMinorUnits: number;
  items: ProgrammeTutorSplitItem[];
}

export interface ProgrammeTutorEarningRecord {
  id: string;
  earningSource: ProgrammeTutorEarningSource;
  paymentReference: string;
  itemKey: string | null;
  programmeEnrollmentId: string | null;
  programId: string;
  programTitle: string;
  studentId: string | null;
  studentName: string;
  payerId: string | null;
  payerRole: string;
  grossPaymentAmount: number;
  currency: string;
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  percentage: number;
  earningAmount: number;
  status: ProgrammeTutorEarningStatus;
  walletCredited: boolean;
  walletCreditedAt: string | null;
  paymentSource: string;
  snapshotAssignedTutorsCount: number;
  snapshotTotalAllocatedPercentage: number;
  paidAt: string;
  reversedAt: string | null;
  reversalReason: string | null;
  reversedByUid: string | null;
  clawbackDeficit: number;
  requiresFinancialReview: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProgrammeTutorReversalDelta {
  newAvailableBalance: number;
  newLifetimeEarned: number;
  newProgrammeEarnedTotal: number;
  deductedFromWallet: number;
  clawbackDeficit: number;
  requiresFinancialReview: boolean;
}

export interface TutorProgrammeRateSummary {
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

export interface TutorProgrammeEarningsOverview {
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  assignedProgrammes: TutorProgrammeRateSummary[];
  programmeEnrolmentCount: number;
  programmeTotalGenerated: number;
  programmeApprovedAmount: number;
  programmePaidAmount: number;
  programmePendingAmount: number;
  programmeReversedAmount: number;
  schoolAndDirectTotal: number;
  walletAvailableBalance: number;
  walletLifetimeEarned: number;
}

export interface ProgrammeEarningsSummaryTotals {
  programmeBasedTotal: number;
  programmeApprovedTotal: number;
  programmePaidTotal: number;
  programmePendingTotal: number;
  programmeReversedTotal: number;
  schoolBasedAndDirectTotal: number;
  activeProgrammeEnrolmentCount: number;
  configuredProgrammesCount: number;
  flaggedClawbackCount: number;
  perTutor: TutorProgrammeEarningsOverview[];
}

function roundToTwoDecimals(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function toBasisPoints(percentage: number): number {
  return Math.round(Number(percentage || 0) * 100);
}

/**
 * Normalizes arbitrary Firestore / form input into clean ProgrammeTutorAssignment entries.
 */
export function normalizeProgrammeTutorAssignments(
  raw: unknown
): ProgrammeTutorAssignment[] {
  if (!Array.isArray(raw)) return [];
  const results: ProgrammeTutorAssignment[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const tutorId = String(obj.tutorId ?? obj.staffId ?? obj.uid ?? "").trim();
    const tutorName = String(obj.tutorName ?? obj.staffName ?? obj.name ?? "").trim();
    const tutorEmail = String(obj.tutorEmail ?? obj.email ?? "").trim();
    const rawPct = Number(obj.percentage ?? obj.sharePercentage ?? obj.earningPercentage ?? NaN);

    if (!tutorId) continue;

    results.push({
      tutorId,
      tutorName: tutorName || "Assigned Tutor",
      ...(tutorEmail ? { tutorEmail } : {}),
      percentage: Number.isFinite(rawPct) ? roundToTwoDecimals(rawPct) : 0,
      ...(obj.assignedAt ? { assignedAt: String(obj.assignedAt) } : {}),
      ...(obj.assignedBy ? { assignedBy: String(obj.assignedBy) } : {}),
    });
  }

  return results;
}

/**
 * Validates programme-level tutor assignments:
 *  - Every tutorId must be non-empty and unique
 *  - Every percentage must be strictly > 0 and <= 100
 *  - Combined allocation must be <= 100% (verified in integer basis points)
 */
export function validateProgrammeTutorAssignments(
  rawAssignments: unknown
): ProgrammeTutorAssignmentValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(rawAssignments) || rawAssignments.length === 0) {
    return {
      valid: true,
      errors: [],
      totalPercentage: 0,
      remainingPlatformPercentage: 100,
      normalized: [],
    };
  }

  const seenTutorIds = new Set<string>();
  const normalized: ProgrammeTutorAssignment[] = [];
  let totalBps = 0;

  rawAssignments.forEach((rawItem, idx) => {
    const label = `Tutor row ${idx + 1}`;
    if (!rawItem || typeof rawItem !== "object") {
      errors.push(`${label} is invalid.`);
      return;
    }

    const item = rawItem as Record<string, unknown>;
    const tutorId = String(item.tutorId ?? item.staffId ?? item.uid ?? "").trim();
    const tutorName = String(item.tutorName ?? item.staffName ?? item.name ?? "").trim();
    const tutorEmail = String(item.tutorEmail ?? item.email ?? "").trim();
    const rawPct = Number(item.percentage ?? item.sharePercentage ?? item.earningPercentage);

    if (!tutorId) {
      errors.push(`${label} must select a tutor.`);
      return;
    }

    if (seenTutorIds.has(tutorId)) {
      errors.push(
        `Duplicate tutor assignment detected for ${tutorName || tutorId}. Each tutor can only be assigned once per programme.`
      );
      return;
    }
    seenTutorIds.add(tutorId);

    if (!Number.isFinite(rawPct) || rawPct <= 0) {
      errors.push(
        `Earning percentage for ${tutorName || tutorId} must be greater than 0%.`
      );
      return;
    }

    if (rawPct > 100) {
      errors.push(
        `Earning percentage for ${tutorName || tutorId} cannot exceed 100%.`
      );
      return;
    }

    const cleanPct = roundToTwoDecimals(rawPct);
    const bps = toBasisPoints(cleanPct);
    totalBps += bps;

    normalized.push({
      tutorId,
      tutorName: tutorName || "Assigned Tutor",
      ...(tutorEmail ? { tutorEmail } : {}),
      percentage: cleanPct,
      ...(item.assignedAt ? { assignedAt: String(item.assignedAt) } : {}),
      ...(item.assignedBy ? { assignedBy: String(item.assignedBy) } : {}),
    });
  });

  const totalPercentage = roundToTwoDecimals(totalBps / 100);
  if (totalBps > 10_000) {
    errors.push(
      `Total tutor earning allocation is ${totalPercentage}%, which exceeds the 100% programme fee limit.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    totalPercentage,
    remainingPlatformPercentage: Math.max(0, roundToTwoDecimals((10_000 - totalBps) / 100)),
    normalized,
  };
}

/**
 * Calculates exact kobo-safe per-tutor earnings for a confirmed payment amount.
 * Guarantees sum(items.earningAmount) <= paidAmount even under repeating decimal splits.
 */
export function calculateProgrammeTutorEarningsSplit(params: {
  paidAmount: number;
  assignments: ProgrammeTutorAssignment[];
}): ProgrammeTutorSplitCalculation {
  const paidAmount = Math.max(0, roundToTwoDecimals(Number(params.paidAmount || 0)));
  const paidAmountMinorUnits = Math.round(paidAmount * 100);

  const validation = validateProgrammeTutorAssignments(params.assignments);
  if (!validation.valid) {
    throw new Error(validation.errors.join(" "));
  }

  if (paidAmountMinorUnits <= 0 || validation.normalized.length === 0) {
    return {
      paidAmount,
      paidAmountMinorUnits,
      totalAllocatedPercentage: validation.totalPercentage,
      remainingPlatformPercentage: validation.remainingPlatformPercentage,
      totalTutorPayout: 0,
      totalTutorPayoutMinorUnits: 0,
      platformRetainedAmount: paidAmount,
      platformRetainedMinorUnits: paidAmountMinorUnits,
      items: [],
    };
  }

  // Exact integer kobo computation using basis points (100% = 10,000 bps).
  // We floor each share first and then verify the total never exceeds paidAmountMinorUnits.
  // If totalAllocatedPercentage is exact (e.g. 50%, 30%, 20% on 10,000), floor === exact.
  let remainingCapMinorUnits = paidAmountMinorUnits;
  const items: ProgrammeTutorSplitItem[] = [];
  let totalTutorPayoutMinorUnits = 0;

  for (const assignment of validation.normalized) {
    const bps = toBasisPoints(assignment.percentage);
    // Use Math.round on exact product, then clamp against remainingCapMinorUnits
    const rawShareMinorUnits = Math.round((paidAmountMinorUnits * bps) / 10_000);
    const clampedMinorUnits = Math.max(0, Math.min(rawShareMinorUnits, remainingCapMinorUnits));

    remainingCapMinorUnits -= clampedMinorUnits;
    totalTutorPayoutMinorUnits += clampedMinorUnits;

    items.push({
      tutorId: assignment.tutorId,
      tutorName: assignment.tutorName,
      tutorEmail: assignment.tutorEmail || "",
      percentage: assignment.percentage,
      earningAmount: roundToTwoDecimals(clampedMinorUnits / 100),
      earningAmountMinorUnits: clampedMinorUnits,
    });
  }

  const platformRetainedMinorUnits = Math.max(
    0,
    paidAmountMinorUnits - totalTutorPayoutMinorUnits
  );

  return {
    paidAmount,
    paidAmountMinorUnits,
    totalAllocatedPercentage: validation.totalPercentage,
    remainingPlatformPercentage: validation.remainingPlatformPercentage,
    totalTutorPayout: roundToTwoDecimals(totalTutorPayoutMinorUnits / 100),
    totalTutorPayoutMinorUnits,
    platformRetainedAmount: roundToTwoDecimals(platformRetainedMinorUnits / 100),
    platformRetainedMinorUnits,
    items,
  };
}

function sanitizeIdSegment(segment: string): string {
  return String(segment || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
}

/**
 * Deterministic Firestore document ID preventing duplicate tutor earning records
 * across Paystack webhook retries, portal verification retries, or repeated manual actions.
 */
export function buildProgrammeTutorEarningId(
  paymentReference: string,
  tutorId: string,
  itemKey?: string | null
): string {
  const safeRef = sanitizeIdSegment(paymentReference) || "ref";
  const safeTutor = sanitizeIdSegment(tutorId) || "tutor";
  const safeItem = itemKey ? sanitizeIdSegment(itemKey) : "";
  return safeItem
    ? `prog_earn_${safeRef}_${safeItem}_${safeTutor}`
    : `prog_earn_${safeRef}_${safeTutor}`;
}

/**
 * Builds immutable snapshot earning records at payment confirmation time.
 * Editing a programme's tutor assignments later never alters these persisted records.
 */
export function buildProgrammeTutorEarningRecords(params: {
  paymentReference: string;
  itemKey?: string | null;
  programmeEnrollmentId?: string | null;
  programId: string;
  programTitle: string;
  studentId?: string | null;
  studentName?: string;
  payerId?: string | null;
  payerRole?: string;
  paidAmount: number;
  currency?: string;
  paymentSource: string;
  assignments: ProgrammeTutorAssignment[];
  paidAt?: string;
  nowIso?: string;
  initialStatus?: ProgrammeTutorEarningStatus;
}): {
  split: ProgrammeTutorSplitCalculation;
  records: ProgrammeTutorEarningRecord[];
} {
  const nowIso = params.nowIso || new Date().toISOString();
  const paidAt = params.paidAt || nowIso;
  const currency = String(params.currency || "NGN").trim().toUpperCase() || "NGN";
  const status: ProgrammeTutorEarningStatus = params.initialStatus || "APPROVED";
  const split = calculateProgrammeTutorEarningsSplit({
    paidAmount: params.paidAmount,
    assignments: params.assignments,
  });

  const records: ProgrammeTutorEarningRecord[] = split.items
    .filter((item) => item.earningAmount > 0)
    .map((item) => ({
      id: buildProgrammeTutorEarningId(
        params.paymentReference,
        item.tutorId,
        params.itemKey || null
      ),
      earningSource: "PROGRAMME_ENROLMENT",
      paymentReference: String(params.paymentReference || "").trim(),
      itemKey: params.itemKey ? String(params.itemKey).trim() : null,
      programmeEnrollmentId: params.programmeEnrollmentId
        ? String(params.programmeEnrollmentId).trim()
        : null,
      programId: String(params.programId || "").trim(),
      programTitle: String(params.programTitle || "Programme").trim(),
      studentId: params.studentId ? String(params.studentId).trim() : null,
      studentName: String(params.studentName || "Student").trim(),
      payerId: params.payerId ? String(params.payerId).trim() : null,
      payerRole: String(params.payerRole || "student").trim().toLowerCase(),
      grossPaymentAmount: split.paidAmount,
      currency,
      tutorId: item.tutorId,
      tutorName: item.tutorName,
      tutorEmail: item.tutorEmail,
      percentage: item.percentage,
      earningAmount: item.earningAmount,
      status,
      walletCredited: status === "APPROVED" || status === "PAID",
      walletCreditedAt: status === "APPROVED" || status === "PAID" ? nowIso : null,
      paymentSource: String(params.paymentSource || "PAYSTACK_ONLINE").trim(),
      snapshotAssignedTutorsCount: split.items.length,
      snapshotTotalAllocatedPercentage: split.totalAllocatedPercentage,
      paidAt,
      reversedAt: null,
      reversalReason: null,
      reversedByUid: null,
      clawbackDeficit: 0,
      requiresFinancialReview: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

  return { split, records };
}

/**
 * Safely computes wallet adjustment when a confirmed payment is refunded or reversed.
 * If the tutor already withdrew part or all of the funds, availableBalance clamps at 0
 * and the shortfall is flagged as `clawbackDeficit` + `requiresFinancialReview: true`.
 */
export function computeProgrammeTutorReversalDelta(params: {
  earningAmount: number;
  currentAvailableBalance: number;
  currentLifetimeEarned: number;
  currentProgrammeEarnedTotal?: number;
}): ProgrammeTutorReversalDelta {
  const earningAmount = Math.max(0, roundToTwoDecimals(params.earningAmount));
  const currentAvailable = Math.max(
    0,
    roundToTwoDecimals(params.currentAvailableBalance)
  );
  const currentLifetime = Math.max(
    0,
    roundToTwoDecimals(params.currentLifetimeEarned)
  );
  const currentProgTotal = Math.max(
    0,
    roundToTwoDecimals(params.currentProgrammeEarnedTotal ?? currentLifetime)
  );

  const deductedFromWallet = roundToTwoDecimals(
    Math.min(currentAvailable, earningAmount)
  );
  const clawbackDeficit = roundToTwoDecimals(
    Math.max(0, earningAmount - deductedFromWallet)
  );

  return {
    newAvailableBalance: roundToTwoDecimals(
      Math.max(0, currentAvailable - deductedFromWallet)
    ),
    newLifetimeEarned: roundToTwoDecimals(Math.max(0, currentLifetime - earningAmount)),
    newProgrammeEarnedTotal: roundToTwoDecimals(
      Math.max(0, currentProgTotal - earningAmount)
    ),
    deductedFromWallet,
    clawbackDeficit,
    requiresFinancialReview: clawbackDeficit > 0,
  };
}

/**
 * Aggregates programme-based tutor earnings and cleanly separates them from
 * school-based / direct tutor earnings for both Admin Billing and Tutor Portals.
 */
export function summarizeProgrammeTutorEarnings(params: {
  earnings: Array<Partial<ProgrammeTutorEarningRecord> & Record<string, any>>;
  programs: Array<Record<string, any>>;
  staff?: Array<Record<string, any>>;
  wallets?: Array<Record<string, any>>;
  legacyPayments?: Array<Record<string, any>>;
  filterTutorId?: string;
}): ProgrammeEarningsSummaryTotals {
  const filterTutorId = params.filterTutorId ? String(params.filterTutorId).trim() : null;

  const walletByTutor = new Map<string, { availableBalance: number; lifetimeEarned: number }>();
  for (const w of params.wallets || []) {
    const id = String(w.staffId || w.tutorId || w.id || "").trim();
    if (!id) continue;
    walletByTutor.set(id, {
      availableBalance: Number(w.availableBalance || 0),
      lifetimeEarned: Number(w.lifetimeEarned || 0),
    });
  }

  const tutorMap = new Map<string, TutorProgrammeEarningsOverview>();

  const ensureTutor = (
    tutorId: string,
    tutorName?: string,
    tutorEmail?: string
  ): TutorProgrammeEarningsOverview => {
    let existing = tutorMap.get(tutorId);
    if (!existing) {
      const wallet = walletByTutor.get(tutorId);
      existing = {
        tutorId,
        tutorName: tutorName || "Faculty Tutor",
        tutorEmail: tutorEmail || "",
        assignedProgrammes: [],
        programmeEnrolmentCount: 0,
        programmeTotalGenerated: 0,
        programmeApprovedAmount: 0,
        programmePaidAmount: 0,
        programmePendingAmount: 0,
        programmeReversedAmount: 0,
        schoolAndDirectTotal: 0,
        walletAvailableBalance: wallet?.availableBalance || 0,
        walletLifetimeEarned: wallet?.lifetimeEarned || 0,
      };
      tutorMap.set(tutorId, existing);
    } else {
      if (tutorName && existing.tutorName === "Faculty Tutor") {
        existing.tutorName = tutorName;
      }
      if (tutorEmail && !existing.tutorEmail) {
        existing.tutorEmail = tutorEmail;
      }
    }
    return existing;
  };

  // Seed from staff roster
  for (const s of params.staff || []) {
    const id = String(s.id || s.uid || "").trim();
    if (!id) continue;
    if (filterTutorId && id !== filterTutorId) continue;
    ensureTutor(id, String(s.name || s.displayName || "Faculty Tutor"), String(s.email || ""));
  }

  // Track configured programmes and attach assigned programmes to tutors
  let configuredProgrammesCount = 0;
  const programmeFeeMap = new Map<string, number>();

  for (const prog of params.programs || []) {
    const programId = String(prog.id || "").trim();
    if (!programId) continue;
    const programTitle = String(prog.title || prog.name || "Programme").trim();
    const fee = Math.max(
      0,
      Number(
        prog.publicGroupPricing?.amount ??
          prog.pricingConfig?.amount ??
          prog.price ??
          0
      ) || 0
    );
    programmeFeeMap.set(programId, fee);

    const assignments = normalizeProgrammeTutorAssignments(prog.tutorAssignments);
    if (assignments.length > 0) {
      configuredProgrammesCount += 1;
    }

    for (const a of assignments) {
      if (filterTutorId && a.tutorId !== filterTutorId) continue;
      const tutor = ensureTutor(a.tutorId, a.tutorName, a.tutorEmail);
      if (!tutor.assignedProgrammes.some((p) => p.programId === programId)) {
        tutor.assignedProgrammes.push({
          programId,
          programTitle,
          programmeFee: fee,
          percentage: a.percentage,
          estimatedPerEnrolment: roundToTwoDecimals((fee * a.percentage) / 100),
          enrolmentCount: 0,
          totalGenerated: 0,
          approvedAmount: 0,
          paidAmount: 0,
          reversedAmount: 0,
        });
      }
    }
  }

  // Aggregate programme earning records
  let programmeBasedTotal = 0;
  let programmeApprovedTotal = 0;
  let programmePaidTotal = 0;
  let programmePendingTotal = 0;
  let programmeReversedTotal = 0;
  let flaggedClawbackCount = 0;
  const activeEnrolmentKeys = new Set<string>();
  const tutorEnrolmentKeys = new Map<string, Set<string>>();

  for (const rec of params.earnings || []) {
    const tutorId = String(rec.tutorId || "").trim();
    if (!tutorId) continue;
    if (filterTutorId && tutorId !== filterTutorId) continue;

    const status = String(rec.status || "APPROVED").toUpperCase() as ProgrammeTutorEarningStatus;
    const amount = Math.max(0, roundToTwoDecimals(Number(rec.earningAmount || 0)));
    const programId = String(rec.programId || "").trim();
    const programTitle = String(rec.programTitle || "Programme").trim();
    const percentage = Number(rec.percentage || 0);
    const refKey = `${rec.paymentReference || rec.id}:${rec.itemKey || programId}`;

    const tutor = ensureTutor(
      tutorId,
      String(rec.tutorName || "Faculty Tutor"),
      String(rec.tutorEmail || "")
    );

    let progEntry = tutor.assignedProgrammes.find((p) => p.programId === programId);
    if (!progEntry && programId) {
      const fee = programmeFeeMap.get(programId) || Number(rec.grossPaymentAmount || 0);
      progEntry = {
        programId,
        programTitle,
        programmeFee: fee,
        percentage,
        estimatedPerEnrolment: roundToTwoDecimals((fee * percentage) / 100),
        enrolmentCount: 0,
        totalGenerated: 0,
        approvedAmount: 0,
        paidAmount: 0,
        reversedAmount: 0,
      };
      tutor.assignedProgrammes.push(progEntry);
    }

    if (rec.requiresFinancialReview && Number(rec.clawbackDeficit || 0) > 0) {
      flaggedClawbackCount += 1;
    }

    if (status === "REVERSED") {
      programmeReversedTotal = roundToTwoDecimals(programmeReversedTotal + amount);
      tutor.programmeReversedAmount = roundToTwoDecimals(
        tutor.programmeReversedAmount + amount
      );
      if (progEntry) {
        progEntry.reversedAmount = roundToTwoDecimals(progEntry.reversedAmount + amount);
      }
      continue;
    }

    programmeBasedTotal = roundToTwoDecimals(programmeBasedTotal + amount);
    tutor.programmeTotalGenerated = roundToTwoDecimals(
      tutor.programmeTotalGenerated + amount
    );
    activeEnrolmentKeys.add(refKey);

    if (!tutorEnrolmentKeys.has(tutorId)) {
      tutorEnrolmentKeys.set(tutorId, new Set());
    }
    tutorEnrolmentKeys.get(tutorId)!.add(refKey);

    if (progEntry) {
      progEntry.enrolmentCount += 1;
      progEntry.totalGenerated = roundToTwoDecimals(progEntry.totalGenerated + amount);
    }

    if (status === "PAID") {
      programmePaidTotal = roundToTwoDecimals(programmePaidTotal + amount);
      tutor.programmePaidAmount = roundToTwoDecimals(tutor.programmePaidAmount + amount);
      if (progEntry) {
        progEntry.paidAmount = roundToTwoDecimals(progEntry.paidAmount + amount);
      }
    } else if (status === "PENDING") {
      programmePendingTotal = roundToTwoDecimals(programmePendingTotal + amount);
      tutor.programmePendingAmount = roundToTwoDecimals(
        tutor.programmePendingAmount + amount
      );
    } else {
      programmeApprovedTotal = roundToTwoDecimals(programmeApprovedTotal + amount);
      tutor.programmeApprovedAmount = roundToTwoDecimals(
        tutor.programmeApprovedAmount + amount
      );
      if (progEntry) {
        progEntry.approvedAmount = roundToTwoDecimals(progEntry.approvedAmount + amount);
      }
    }
  }

  for (const [tutorId, keys] of tutorEnrolmentKeys.entries()) {
    const tutor = tutorMap.get(tutorId);
    if (tutor) {
      tutor.programmeEnrolmentCount = keys.size;
    }
  }

  // Compute School-Based / Direct Legacy Earnings cleanly without double-counting
  // payments that already generated programme-based split earnings.
  const programmePaymentRefs = new Set(
    (params.earnings || [])
      .filter((e) => String(e.status || "").toUpperCase() !== "REVERSED")
      .map((e) => String(e.paymentReference || "").trim())
      .filter(Boolean)
  );

  let schoolBasedAndDirectTotal = 0;
  for (const payment of params.legacyPayments || []) {
    const status = String(payment.status || "").toUpperCase();
    if (!["PAID", "COMPLETED", "SUCCESS"].includes(status)) continue;
    const ref = String(payment.reference || payment.id || "").trim();
    if (payment.programmeTutorEarningsAllocated || (ref && programmePaymentRefs.has(ref))) {
      continue;
    }

    const tutorId = String(payment.tutorId || payment.staffId || "").trim();
    if (!tutorId) continue;
    if (filterTutorId && tutorId !== filterTutorId) continue;

    const amount = Math.max(
      0,
      roundToTwoDecimals(Number(payment.baseAmount ?? payment.amount ?? 0))
    );
    if (amount <= 0) continue;

    schoolBasedAndDirectTotal = roundToTwoDecimals(schoolBasedAndDirectTotal + amount);
    const tutor = ensureTutor(
      tutorId,
      String(payment.tutorName || payment.staffName || "Faculty Tutor")
    );
    tutor.schoolAndDirectTotal = roundToTwoDecimals(tutor.schoolAndDirectTotal + amount);
  }

  const perTutor = Array.from(tutorMap.values()).sort(
    (a, b) =>
      b.programmeTotalGenerated +
      b.schoolAndDirectTotal -
      (a.programmeTotalGenerated + a.schoolAndDirectTotal)
  );

  return {
    programmeBasedTotal,
    programmeApprovedTotal,
    programmePaidTotal,
    programmePendingTotal,
    programmeReversedTotal,
    schoolBasedAndDirectTotal,
    activeProgrammeEnrolmentCount: activeEnrolmentKeys.size,
    configuredProgrammesCount,
    flaggedClawbackCount,
    perTutor,
  };
}
