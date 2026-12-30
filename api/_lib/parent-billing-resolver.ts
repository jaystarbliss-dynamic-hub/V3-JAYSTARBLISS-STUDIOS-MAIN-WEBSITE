/**
 * Canonical parent-billing & programme fee-agreement resolution engine.
 *
 * Shared by:
 *   - netlify/functions/billing-data.ts (Parent Billing Center & Dashboard)
 *   - netlify/functions/billing-admin.ts (Admin Parent Account Workspace)
 *   - unit & regression tests
 *
 * Guarantees that Admin Billing and Parent Billing Center always agree on:
 *   - Current billable programme(s)
 *   - Contractual / parent-specific agreed fee
 *   - Amount paid & remaining balance
 *   - Payment status & next payment due date
 *   - Billing responsibility (PARENT_FUNDED / SCHOOL_FUNDED / COMPLIMENTARY)
 *   - Strict exclusion of historical, completed, upcoming/locked, and duplicate entries
 *   - Strict stripping of admin-only pricing metadata from parent-facing API responses
 */

import {
  classifyProgrammeBillingSource,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
  type ProgrammeBillingSource,
} from "./billing-responsibility";

const isPartiallyPaidStatus = (raw: unknown): boolean =>
  ["PARTIALLY_PAID", "PARTIAL"].includes(String(raw || "").trim().toUpperCase());

export type FeeAgreementScope = "CURRENT_PERIOD" | "NEXT_PERIOD";

export type FeeSourceType =
  | "ADMIN_CUSTOM"
  | "ENROLMENT_CONTRACT"
  | "CATALOG_DEFAULT"
  | "LEGACY_FALLBACK"
  | "COMPLIMENTARY"
  | "SCHOOL_FUNDED";

export interface ResolvedFeeAgreement {
  agreedFee: number;
  standardCatalogFee: number;
  feeSource: FeeSourceType;
  isCustomAgreement: boolean;
  isExplicitZero: boolean;
  effectiveScope: FeeAgreementScope;
  nextPeriodAgreedFee: number | null;
}

export type ParentDisplayPaymentStatus =
  | "PAID"
  | "PARTIALLY_PAID"
  | "OVERDUE"
  | "DUE_NOW"
  | "UPCOMING"
  | "SCHOOL_BILLED"
  | "COMPLIMENTARY";

const NON_BILLABLE_LIFECYCLE_STATUSES = new Set([
  "COMPLETED",
  "CONCLUDED",
  "HISTORICAL",
  "EXPIRED",
  "CANCELLED",
  "CANCELED",
  "REJECTED",
  "REASSIGNED",
  "INACTIVE",
  "ARCHIVED",
  "DELETED",
  "SUPERSEDED",
  "UPCOMING",
  "LOCKED",
  "PREREQUISITE_LOCKED",
  "UNACTIVATED",
  "NOT_STARTED_UNBILLED",
]);

/**
 * Admin-only pricing metadata keys that MUST NEVER be exposed in parent-facing API payloads.
 */
export const ADMIN_ONLY_PRICING_FIELDS = [
  "catalogFee",
  "standardFee",
  "standardCatalogFee",
  "referenceFee",
  "publishedPrice",
  "publishedFee",
  "originalFee",
  "originalPrice",
  "discountPercent",
  "discountAmount",
  "surchargePercent",
  "surchargeAmount",
  "feeSource",
  "feeAgreementSource",
  "isCustomAgreement",
  "negotiatedNotes",
  "adminNotes",
  "internalNotes",
  "feeOverrideHistory",
  "feeAgreementHistory",
  "agreedFeeHistory",
  "feeConfiguredBy",
  "feeConfiguredByName",
  "agreedFeeUpdatedBy",
  "agreedFeeUpdatedByName",
  "agreedFeeUpdatedAt",
  "agreedFeeConfigured",
  "agreedFeeSetByAdmin",
  "agreedFeeEffectiveScope",
  "effectiveScope",
  "nextPeriodAgreedFee",
  "priceDelta",
  "priceDeltaPercent",
] as const;

function parseNumeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(n)) return null;
  return n;
}

function toIsoDateOrNull(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value === "object" && value !== null) {
    const anyVal = value as Record<string, any>;
    if (typeof anyVal.toDate === "function") {
      const d = anyVal.toDate();
      return d instanceof Date && Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    if (typeof anyVal.seconds === "number") {
      return new Date(anyVal.seconds * 1000).toISOString();
    }
    if (typeof anyVal._seconds === "number") {
      return new Date(anyVal._seconds * 1000).toISOString();
    }
  }
  return null;
}

/**
 * Resolves the contractual agreed fee using the strict documented precedence:
 *   1. Complimentary / School-funded isolation.
 *   2. Explicit parent-specific agreed fee (can be LOWER, HIGHER, or explicit 0 when marked).
 *   3. Approved programme-enrolment contract fee.
 *   4. Published programme catalogue fee for the selected delivery mode.
 *   5. Valid legacy fallback amount where applicable.
 *
 * Never lets a future catalogue price change silently overwrite an explicit parent agreement.
 * Never lets an explicit agreed zero silently fall back to the catalogue price.
 */
export function resolveCanonicalProgrammeFee(params: {
  record?: Record<string, any> | null;
  subscription?: Record<string, any> | null;
  legacyFallbackRecord?: Record<string, any> | null;
  catalogFee: number;
  billingSource: ProgrammeBillingSource;
}): ResolvedFeeAgreement {
  const { record, subscription, legacyFallbackRecord, catalogFee, billingSource } = params;
  const cleanCatalog = Math.max(0, Number(catalogFee || 0));
  const rec = record && typeof record === "object" ? record : {};
  const sub = subscription && typeof subscription === "object" ? subscription : {};

  const rawNextPeriod =
    parseNumeric(rec.nextPeriodAgreedFee) ?? parseNumeric(sub.nextPeriodAgreedFee);
  const nextPeriodAgreedFee =
    rawNextPeriod !== null && rawNextPeriod >= 0 ? Math.round(rawNextPeriod) : null;
  const effectiveScope: FeeAgreementScope =
    String(rec.agreedFeeEffectiveScope || sub.agreedFeeEffectiveScope || "").toUpperCase() ===
    "NEXT_PERIOD"
      ? "NEXT_PERIOD"
      : "CURRENT_PERIOD";

  if (billingSource === "COMPLIMENTARY") {
    return {
      agreedFee: 0,
      standardCatalogFee: cleanCatalog,
      feeSource: "COMPLIMENTARY",
      isCustomAgreement: false,
      isExplicitZero: true,
      effectiveScope,
      nextPeriodAgreedFee: null,
    };
  }

  if (billingSource === "SCHOOL_FUNDED") {
    return {
      agreedFee: 0,
      standardCatalogFee: cleanCatalog,
      feeSource: "SCHOOL_FUNDED",
      isCustomAgreement: false,
      isExplicitZero: true,
      effectiveScope,
      nextPeriodAgreedFee: null,
    };
  }

  // 1. Explicit parent-specific agreed fee (lower, higher, or explicitly approved zero)
  const explicitParentFee =
    parseNumeric(rec.parentAgreedFee) ?? parseNumeric(sub.parentAgreedFee);
  const recAgreedFee = parseNumeric(rec.agreedFee) ?? parseNumeric(sub.agreedFee);
  const isExplicitAdminFlag =
    rec.agreedFeeSetByAdmin === true ||
    rec.agreedFeeConfigured === true ||
    String(rec.feeAgreementSource || rec.feeSource || "").toUpperCase() === "ADMIN_CUSTOM" ||
    sub.agreedFeeSetByAdmin === true ||
    sub.agreedFeeConfigured === true ||
    String(sub.feeAgreementSource || sub.feeSource || "").toUpperCase() === "ADMIN_CUSTOM";
  const isExplicitZeroApproved =
    rec.agreedFeeZeroApproved === true ||
    sub.agreedFeeZeroApproved === true ||
    (explicitParentFee !== null && explicitParentFee === 0) ||
    (isExplicitAdminFlag && recAgreedFee !== null && recAgreedFee === 0);

  if (isExplicitZeroApproved) {
    return {
      agreedFee: 0,
      standardCatalogFee: cleanCatalog,
      feeSource: "ADMIN_CUSTOM",
      isCustomAgreement: true,
      isExplicitZero: true,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  if (explicitParentFee !== null && explicitParentFee > 0) {
    return {
      agreedFee: Math.round(explicitParentFee),
      standardCatalogFee: cleanCatalog,
      feeSource: "ADMIN_CUSTOM",
      isCustomAgreement: true,
      isExplicitZero: false,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  if (isExplicitAdminFlag && recAgreedFee !== null && recAgreedFee > 0) {
    return {
      agreedFee: Math.round(recAgreedFee),
      standardCatalogFee: cleanCatalog,
      feeSource: "ADMIN_CUSTOM",
      isCustomAgreement: true,
      isExplicitZero: false,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  // 1b. Explicitly configured to use the original / standard published catalogue fee
  const explicitCatalogDefault =
    String(rec.feeAgreementSource || rec.feeSource || "").toUpperCase() === "CATALOG_DEFAULT" &&
    explicitParentFee === null &&
    !isExplicitAdminFlag;
  if (explicitCatalogDefault && (cleanCatalog > 0 || (recAgreedFee !== null && recAgreedFee > 0))) {
    const resolvedOriginalFee = cleanCatalog > 0 ? Math.round(cleanCatalog) : Math.round(recAgreedFee || 0);
    return {
      agreedFee: resolvedOriginalFee,
      standardCatalogFee: cleanCatalog > 0 ? cleanCatalog : resolvedOriginalFee,
      feeSource: "CATALOG_DEFAULT",
      isCustomAgreement: false,
      isExplicitZero: false,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  // 2. Existing approved programme-enrolment contract fee
  const contractFee = resolveProgrammeContractFee(rec, sub);
  if (contractFee > 0) {
    const differsFromCatalog = cleanCatalog > 0 && Math.round(contractFee) !== Math.round(cleanCatalog);
    return {
      agreedFee: Math.round(contractFee),
      standardCatalogFee: cleanCatalog,
      feeSource: differsFromCatalog ? "ENROLMENT_CONTRACT" : "ENROLMENT_CONTRACT",
      isCustomAgreement: differsFromCatalog,
      isExplicitZero: false,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  // 3. Applicable published programme catalogue fee for selected delivery mode
  if (cleanCatalog > 0) {
    return {
      agreedFee: Math.round(cleanCatalog),
      standardCatalogFee: cleanCatalog,
      feeSource: "CATALOG_DEFAULT",
      isCustomAgreement: false,
      isExplicitZero: false,
      effectiveScope,
      nextPeriodAgreedFee,
    };
  }

  // 4. Valid existing legacy fallback contract amount
  if (legacyFallbackRecord) {
    const legacyFee = resolveProgrammeContractFee(legacyFallbackRecord);
    if (legacyFee > 0) {
      return {
        agreedFee: Math.round(legacyFee),
        standardCatalogFee: cleanCatalog,
        feeSource: "LEGACY_FALLBACK",
        isCustomAgreement: false,
        isExplicitZero: false,
        effectiveScope,
        nextPeriodAgreedFee,
      };
    }
  }

  return {
    agreedFee: 0,
    standardCatalogFee: cleanCatalog,
    feeSource: "CATALOG_DEFAULT",
    isCustomAgreement: false,
    isExplicitZero: false,
    effectiveScope,
    nextPeriodAgreedFee,
  };
}

/**
 * Determines whether a programme enrolment or embedded `enrolledPrograms` entry is
 * historical, completed, archived, superseded, reassigned, upcoming/locked, or otherwise
 * NOT eligible to generate a current payable fee.
 *
 * CRITICAL RULE:
 *   Never uses academic pathway arrays (`selectedProgramIds`, `assignedProgramIds`,
 *   `assignedTrackIds`, `enrolledRootProgramIds`, `enrolledSeriesIds`, `currentFocusProgramIds`)
 *   to keep an old or completed programme alive as a billable fee!
 */
export function isNonBillableOrHistoricalProgramme(
  entry: Record<string, any> | null | undefined,
  child?: Record<string, any> | null,
  now: Date = new Date()
): boolean {
  if (!entry || typeof entry !== "object") return true;

  // Explicit completion / archival / historical / supersession / non-current flags always win
  if (
    entry.completed === true ||
    entry.isCompleted === true ||
    entry.manuallyCompleted === true ||
    entry.archived === true ||
    entry.isArchived === true ||
    entry.isHistorical === true ||
    entry.historical === true ||
    entry.reassigned === true ||
    entry.superseded === true ||
    entry.isSuperseded === true ||
    entry.isCurrent === false ||
    entry.isActive === false ||
    entry.isUpcoming === true ||
    entry.locked === true ||
    entry.prerequisiteLocked === true ||
    entry.billingActivated === false ||
    Boolean(entry.completedAt) ||
    Boolean(entry.concludedAt) ||
    Boolean(entry.archivedAt) ||
    Boolean(entry.supersededAt) ||
    Boolean(entry.reassignedAt)
  ) {
    return true;
  }

  // Explicit lifecycle/enrolment statuses
  const statusCandidates = [
    entry.status,
    entry.enrollmentStatus,
    entry.programmeStatus,
    entry.lifecycleStatus,
    entry.academicStatus,
    entry.progressionStatus,
  ]
    .map((s) => String(s ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_"))
    .filter(Boolean);

  if (statusCandidates.some((s) => NON_BILLABLE_LIFECYCLE_STATUSES.has(s))) {
    return true;
  }

  // Check if child explicitly lists this programme ID in completedProgramIds / historicalProgramIds
  const isChildSelfCheck = Boolean(child && entry === child);
  const entryProgramId = String(
    isChildSelfCheck
      ? entry.currentBillableProgramId || entry.currentProgramId || entry.programId || ""
      : entry.programId || entry.id || ""
  ).trim();
  if (child && entryProgramId) {
    const completedSet = new Set<string>([
      ...(Array.isArray(child.completedProgramIds) ? child.completedProgramIds : []),
      ...(Array.isArray(child.historicalProgramIds) ? child.historicalProgramIds : []),
      ...(Array.isArray(child.archivedProgramIds) ? child.archivedProgramIds : []),
    ].map((v) => String(v || "").trim()).filter(Boolean));
    if (completedSet.has(entryProgramId) && entry.isCurrent !== true) {
      if (isChildSelfCheck) {
        // Do NOT mark the whole student profile historical if they still have another
        // uncompleted configured programme in selectedProgramIds or currentBillableProgramId.
        const selectedIds = Array.isArray(child.selectedProgramIds)
          ? child.selectedProgramIds.map((v: any) => String(v || "").trim()).filter(Boolean)
          : [];
        const hasOtherUncompletedStage = selectedIds.some((sid: string) => !completedSet.has(sid));
        if (!hasOtherUncompletedStage) {
          return true;
        }
      } else {
        return true;
      }
    }
  }

  // Session/term end date in the past when not renewed or explicitly marked current
  const endIso = toIsoDateOrNull(entry.sessionEndAt || entry.endDate || entry.expiredAt);
  if (endIso) {
    const endMs = Date.parse(endIso);
    const renewedIso = toIsoDateOrNull(
      entry.renewedUntil ||
        entry.paidThrough ||
        entry.currentPeriodEndAt ||
        entry.nextDueDate ||
        entry.validUntil ||
        entry.paidUntil
    );
    const renewedMs = renewedIso ? Date.parse(renewedIso) : NaN;
    const hasActiveRenewal = Number.isFinite(renewedMs) && renewedMs > now.getTime();
    if (Number.isFinite(endMs) && endMs < now.getTime() && !hasActiveRenewal && entry.isCurrent !== true) {
      return true;
    }
  }

  return false;
}

/**
 * Deterministic canonical deduplication key so an enrolment present in BOTH
 * `programme_enrollments` and embedded `child.enrolledPrograms` never produces two fees.
 */
export function buildProgrammeDedupKeys(entry: Record<string, any>): string[] {
  const keys: string[] = [];
  const enrId = String(entry.programmeEnrollmentId || entry.enrollmentId || "").trim();
  const progId = String(entry.programId || entry.id || "").trim();
  const title = String(entry.programTitle || entry.programName || entry.title || entry.name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (enrId) keys.push(`enr:${enrId}`);
  if (progId && !progId.startsWith("prog_") && progId !== "core_program") {
    keys.push(`pid:${progId}`);
  }
  if (title) keys.push(`title:${title}`);
  if (keys.length === 0) keys.push(`fallback:${progId || "unknown"}`);
  return keys;
}

/**
 * Resolves the authoritative next payment due date from canonical billing records.
 * NEVER invents a due date if none is configured; returns `null` so the UI displays
 * "Schedule not configured".
 */
export function mergeNonEmptyStudentDocs(
  existing: Record<string, any> | null | undefined,
  incoming: Record<string, any> | null | undefined
): Record<string, any> {
  const merged: Record<string, any> = existing && typeof existing === "object" ? { ...existing } : {};
  if (!incoming || typeof incoming !== "object") return merged;

  for (const [key, val] of Object.entries(incoming)) {
    if (val === undefined || val === null) continue;
    if (typeof val === "string") {
      const trimmed = val.trim();
      const prev = merged[key];
      if (!trimmed && prev !== undefined && prev !== null && String(prev).trim() !== "") {
        continue;
      }
      if (
        (key === "tutorName" || key === "assignedTutorName") &&
        trimmed.toLowerCase() === "unassigned" &&
        prev &&
        String(prev).trim() !== "" &&
        String(prev).trim().toLowerCase() !== "unassigned"
      ) {
        continue;
      }
    }
    if (Array.isArray(val)) {
      const prevArr = merged[key];
      if (val.length === 0 && Array.isArray(prevArr) && prevArr.length > 0) {
        continue;
      }
      if (
        key === "enrolledPrograms" &&
        Array.isArray(prevArr) &&
        prevArr.some((item) => item && typeof item === "object") &&
        !val.some((item) => item && typeof item === "object")
      ) {
        if (!merged.enrolledProgramTitles && val.length > 0) {
          merged.enrolledProgramTitles = val;
        }
        continue;
      }
    }
    if (
      (key === "agreedFee" || key === "tuitionFee" || key === "fee" || key === "amount") &&
      Number(val) === 0 &&
      Number(merged[key] || 0) > 0 &&
      incoming.agreedFeeZeroApproved !== true &&
      incoming.feeAgreementSource !== "ADMIN_CUSTOM"
    ) {
      continue;
    }
    merged[key] = val;
  }

  return merged;
}

export function resolveAuthoritativeNextDueDate(params: {
  record?: Record<string, any> | null;
  subscription?: Record<string, any> | null;
  childFallback?: Record<string, any> | null;
}): string | null {
  const { record, subscription, childFallback } = params;
  const candidates = [
    record?.nextDueDate,
    record?.invoiceDueDate,
    record?.dueDate,
    record?.paidThrough,
    record?.currentPeriodEndAt,
    subscription?.nextDueDate,
    subscription?.currentPeriodEndAt,
    subscription?.paidThrough,
    childFallback?.nextDueDate,
    childFallback?.paidThrough,
    childFallback?.currentPeriodEndAt,
  ];
  for (const c of candidates) {
    const iso = toIsoDateOrNull(c);
    if (iso) return iso;
  }
  return null;
}

/**
 * Computes the clear parent-facing payment status distinguishing:
 *   PAID, PARTIALLY_PAID, OVERDUE, DUE_NOW, UPCOMING, SCHOOL_BILLED, COMPLIMENTARY
 */
export function resolveParentDisplayPaymentStatus(params: {
  billingSource: ProgrammeBillingSource;
  isPaid: boolean;
  amountPaid: number;
  remainingBalance: number;
  rawStatus?: string | null;
  nextDueDate?: string | null;
  now?: Date;
}): ParentDisplayPaymentStatus {
  const { billingSource, isPaid, amountPaid, remainingBalance, rawStatus, nextDueDate, now = new Date() } =
    params;

  if (billingSource === "SCHOOL_FUNDED") return "SCHOOL_BILLED";
  if (billingSource === "COMPLIMENTARY") return "COMPLIMENTARY";
  if (isPaid || remainingBalance <= 0) return "PAID";
  if (amountPaid > 0 || isPartiallyPaidStatus(rawStatus)) return "PARTIALLY_PAID";

  if (nextDueDate) {
    const dueMs = Date.parse(nextDueDate);
    if (Number.isFinite(dueMs)) {
      const nowMs = now.getTime();
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      if (dueMs < nowMs) return "OVERDUE";
      if (dueMs - nowMs <= sevenDaysMs) return "DUE_NOW";
      return "UPCOMING";
    }
  }

  return "DUE_NOW";
}

/**
 * Returns the earliest upcoming/overdue payable due date across active parent-payable items.
 * Returns `null` when no active payable item has a configured schedule.
 */
export function resolveEarliestPayableDueDate(
  feeItems: Array<{
    billingSource?: string;
    nextDueDate?: string | null;
    status?: string;
    amount?: number;
  }>
): string | null {
  if (!Array.isArray(feeItems) || feeItems.length === 0) return null;

  const parentItems = feeItems.filter(
    (item) =>
      item &&
      item.billingSource !== "SCHOOL_FUNDED" &&
      item.billingSource !== "COMPLIMENTARY" &&
      Boolean(item.nextDueDate)
  );

  if (parentItems.length === 0) return null;

  // Prefer unpaid/partially paid items first; if all paid, pick earliest upcoming renewal date
  const unpaidWithDates = parentItems.filter(
    (item) => String(item.status || "").toUpperCase() !== "PAID" && Number(item.amount || 0) > 0
  );
  const pool = unpaidWithDates.length > 0 ? unpaidWithDates : parentItems;

  let earliestIso: string | null = null;
  let earliestMs = Infinity;
  for (const item of pool) {
    const iso = toIsoDateOrNull(item.nextDueDate);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms < earliestMs) {
      earliestMs = ms;
      earliestIso = iso;
    }
  }
  return earliestIso;
}

/**
 * Strips ALL administrator-only pricing metadata from a parent-facing fee item object.
 * Guarantees parents only see their final agreed tuition amount, amount paid,
 * outstanding balance, due date, and payment status — NEVER catalogue reference prices,
 * discounts, surcharges, admin notes, or override history.
 */
export function sanitizeFeeItemForParent<T extends Record<string, any>>(item: T): Record<string, any> {
  if (!item || typeof item !== "object") return {};
  const sanitized: Record<string, any> = { ...item };
  for (const key of ADMIN_ONLY_PRICING_FIELDS) {
    delete sanitized[key];
  }
  return sanitized;
}

/**
 * Pure financial preview & mutation calculation for changing a parent-specific agreed fee.
 * Never mutates historical payment totals; recalculates remaining balance safely.
 */
export function computeFeeAgreementChange(params: {
  existingAgreedFee: number;
  newAgreedFee: number;
  amountPaid: number;
  effectiveScope: FeeAgreementScope;
  standardCatalogFee: number;
}): {
  existingAgreedFee: number;
  newAgreedFee: number;
  amountPaid: number;
  currentPeriodAgreedFee: number;
  nextPeriodAgreedFee: number | null;
  newRemainingBalance: number;
  newPaymentStatus: "PAID" | "PARTIALLY_PAID" | "UNPAID";
  overpaidCredit: number;
  effectiveScope: FeeAgreementScope;
  isCustomAgreement: boolean;
  isExplicitZero: boolean;
} {
  const existingAgreedFee = Math.max(0, Math.round(Number(params.existingAgreedFee || 0)));
  const newAgreedFee = Math.max(0, Math.round(Number(params.newAgreedFee || 0)));
  const amountPaid = Math.max(0, Math.round(Number(params.amountPaid || 0)));
  const standardCatalogFee = Math.max(0, Math.round(Number(params.standardCatalogFee || 0)));
  const effectiveScope: FeeAgreementScope =
    params.effectiveScope === "NEXT_PERIOD" ? "NEXT_PERIOD" : "CURRENT_PERIOD";

  const currentPeriodAgreedFee =
    effectiveScope === "CURRENT_PERIOD" ? newAgreedFee : existingAgreedFee;
  const nextPeriodAgreedFee = effectiveScope === "NEXT_PERIOD" ? newAgreedFee : null;

  const rawRemaining = currentPeriodAgreedFee - amountPaid;
  const newRemainingBalance = Math.max(0, rawRemaining);
  const overpaidCredit = rawRemaining < 0 ? Math.abs(rawRemaining) : 0;

  let newPaymentStatus: "PAID" | "PARTIALLY_PAID" | "UNPAID" = "UNPAID";
  if (newRemainingBalance === 0 && (currentPeriodAgreedFee === 0 || amountPaid >= currentPeriodAgreedFee)) {
    newPaymentStatus = "PAID";
  } else if (amountPaid > 0 && newRemainingBalance > 0) {
    newPaymentStatus = "PARTIALLY_PAID";
  }

  return {
    existingAgreedFee,
    newAgreedFee,
    amountPaid,
    currentPeriodAgreedFee,
    nextPeriodAgreedFee,
    newRemainingBalance,
    newPaymentStatus,
    overpaidCredit,
    effectiveScope,
    isCustomAgreement: newAgreedFee !== standardCatalogFee || newAgreedFee === 0,
    isExplicitZero: newAgreedFee === 0,
  };
}

/**
 * Convenience helper to resolve a student's current billable parent/school programme items
 * from canonical sources (`programme_enrollments`, embedded `enrolledPrograms`, and legacy core fallback)
 * with consistent deduplication, historical filtering, agreed-fee precedence, and optional
 * parent-safe sanitization.
 */
export function resolveStudentCanonicalBillingItems(params: {
  child: Record<string, any>;
  programmeEnrollments: Array<Record<string, any>>;
  catalogLookup: (programId?: string, programName?: string, teachingMode?: string) => number;
  subscriptionByEnrollmentId?: Map<string, Record<string, any>>;
  childSubscription?: Record<string, any> | null;
  forParentResponse?: boolean;
  now?: Date;
}): {
  parentPayableItems: Array<Record<string, any>>;
  schoolSponsoredItems: Array<Record<string, any>>;
  complimentaryItems: Array<Record<string, any>>;
  excludedHistoricalCount: number;
} {
  const {
    child,
    programmeEnrollments,
    catalogLookup,
    subscriptionByEnrollmentId = new Map(),
    childSubscription = null,
    forParentResponse = false,
    now = new Date(),
  } = params;

  const seenDedupKeys = new Set<string>();
  const parentPayableItems: Array<Record<string, any>> = [];
  const schoolSponsoredItems: Array<Record<string, any>> = [];
  const complimentaryItems: Array<Record<string, any>> = [];
  let excludedHistoricalCount = 0;

  const childId = String(child.id || child.studentId || "");
  const childName = String(child.fullName || child.studentName || child.name || "Student");
  const childPlan = String(
    child.programTitle || child.programName || child.approvedProgramTitle || child.plan || child.track || "Academy Track"
  );
  const childTutorId = String(
    child.tutorId || child.staffId || child.assignedTutorId || child.assignedStaffId || ""
  ).trim();
  const childTutorName = String(
    child.tutorName || child.assignedTutorName || child.mentorName || ""
  ).trim();

  const registerIfUnique = (entry: Record<string, any>): boolean => {
    const keys = buildProgrammeDedupKeys(entry);
    if (keys.some((k) => seenDedupKeys.has(k))) return false;
    keys.forEach((k) => seenDedupKeys.add(k));
    return true;
  };

  const pushResolved = (
    raw: Record<string, any>,
    sourceKind: "ENROLMENT" | "EMBEDDED" | "CORE_FALLBACK",
    enrSub: Record<string, any> | null
  ) => {
    const progId = String(raw.programId || raw.id || "core_program").trim();
    const progName = String(raw.programTitle || raw.programName || raw.title || raw.name || childPlan).trim();
    const billingSource = classifyProgrammeBillingSource(
      sourceKind === "CORE_FALLBACK" ? null : raw,
      child
    );
    const catalogFee = catalogLookup(progId, progName, raw.teachingMode || child.teachingMode);
    const feeResolved = resolveCanonicalProgrammeFee({
      record: raw,
      subscription: enrSub,
      legacyFallbackRecord: sourceKind === "CORE_FALLBACK" ? child : null,
      catalogFee,
      billingSource,
    });
    const amountPaid = Math.max(
      0,
      Number(raw.amountPaid ?? enrSub?.amountPaid ?? (sourceKind === "CORE_FALLBACK" ? child.amountPaid : 0) ?? 0)
    );
    const payStatusNorm = String(
      raw.paymentStatus || (sourceKind === "CORE_FALLBACK" ? child.paymentStatus : "") || ""
    ).toUpperCase();
    const nextDueDate = resolveAuthoritativeNextDueDate({
      record: raw,
      subscription: enrSub || childSubscription,
      childFallback: child,
    });
    const dueMs = nextDueDate ? Date.parse(nextDueDate) : NaN;
    const isPayableByParentOrStudent =
      billingSource !== "SCHOOL_FUNDED" && billingSource !== "COMPLIMENTARY";
    const isPaid =
      billingSource === "COMPLIMENTARY" ||
      (isPayableByParentOrStudent &&
        ((feeResolved.isExplicitZero && feeResolved.agreedFee === 0) ||
          (payStatusNorm === "PAID" && (!Number.isFinite(dueMs) || dueMs > now.getTime())) ||
          (feeResolved.agreedFee > 0 && amountPaid >= feeResolved.agreedFee && (!Number.isFinite(dueMs) || dueMs > now.getTime()))));

    const remainingBalance = resolveProgrammeRemainingBalance({
      contractFee: feeResolved.agreedFee,
      amountPaid,
      rawRemainingBalance:
        feeResolved.isCustomAgreement
          ? Math.max(0, feeResolved.agreedFee - amountPaid)
          : (raw.remainingBalance ?? enrSub?.remainingBalance),
      isPaid,
      billingSource,
    });

    const displayStatus = resolveParentDisplayPaymentStatus({
      billingSource,
      isPaid,
      amountPaid,
      remainingBalance,
      rawStatus: payStatusNorm,
      nextDueDate,
      now,
    });

    const tutorId = String(raw.tutorId || raw.assignedTutorId || childTutorId);
    const tutorName = String(raw.tutorName || raw.assignedTutorName || childTutorName);

    const baseRecord: Record<string, any> = {
      id: `${childId}::${tutorId || "unassigned"}::${progId}`,
      programmeEnrollmentId: sourceKind === "ENROLMENT" ? String(raw.id || "") : raw.programmeEnrollmentId || null,
      childId,
      childName,
      programId: progId,
      programName: progName,
      billingSource,
      billedTo:
        billingSource === "SCHOOL_FUNDED"
          ? "SCHOOL"
          : billingSource === "COMPLIMENTARY"
            ? "COMPLIMENTARY"
            : "PARENT",
      amount: isPayableByParentOrStudent ? remainingBalance : 0,
      contractAmount: feeResolved.agreedFee,
      agreedFee: feeResolved.agreedFee,
      amountPaid,
      remainingBalance: isPayableByParentOrStudent ? remainingBalance : 0,
      status:
        displayStatus === "PAID"
          ? "PAID"
          : displayStatus === "PARTIALLY_PAID"
            ? "PARTIALLY_PAID"
            : displayStatus === "SCHOOL_BILLED"
              ? "SCHOOL_BILLED"
              : displayStatus === "COMPLIMENTARY"
                ? "COMPLIMENTARY"
                : "DUE",
      displayStatus,
      cycle: String(raw.cycle || raw.billingCycle || enrSub?.billingCycle || child.cycle || "monthly"),
      paidThrough: nextDueDate,
      nextDueDate,
      tutorId,
      tutorName,
      // Admin-only fields (stripped automatically when forParentResponse === true)
      catalogFee: feeResolved.standardCatalogFee,
      standardCatalogFee: feeResolved.standardCatalogFee,
      feeSource: feeResolved.feeSource,
      isCustomAgreement: feeResolved.isCustomAgreement,
      effectiveScope: feeResolved.effectiveScope,
      nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
      agreedFeeHistory: Array.isArray(raw.agreedFeeHistory) ? raw.agreedFeeHistory : [],
      negotiatedNotes: raw.negotiatedNotes || raw.feeAgreementNotes || null,
    };

    const output = forParentResponse ? sanitizeFeeItemForParent(baseRecord) : baseRecord;
    if (billingSource === "SCHOOL_FUNDED") {
      schoolSponsoredItems.push(output);
    } else if (billingSource === "COMPLIMENTARY") {
      complimentaryItems.push(output);
    } else {
      parentPayableItems.push(output);
    }
  };

  // 1. Canonical programme_enrollments first
  let hadAnyExplicitEnrolment = false;
  for (const enr of programmeEnrollments) {
    if (!enr || typeof enr !== "object") continue;
    hadAnyExplicitEnrolment = true;
    if (isNonBillableOrHistoricalProgramme(enr, child, now)) {
      excludedHistoricalCount += 1;
      // Still claim its dedup keys so a stale embedded enrolledPrograms copy doesn't resurrect it!
      buildProgrammeDedupKeys(enr).forEach((k) => seenDedupKeys.add(k));
      continue;
    }
    if (!registerIfUnique(enr)) continue;
    const enrSub = subscriptionByEnrollmentId.get(String(enr.id || "")) || null;
    pushResolved(enr, "ENROLMENT", enrSub);
  }

  // 2. Embedded enrolledPrograms (only structured active & non-duplicate objects)
  const embeddedList = Array.isArray(child.enrolledPrograms)
    ? child.enrolledPrograms.filter((ep: any) => ep && typeof ep === "object")
    : [];
  for (const ep of embeddedList) {
    hadAnyExplicitEnrolment = true;
    if (isNonBillableOrHistoricalProgramme(ep, child, now)) {
      excludedHistoricalCount += 1;
      buildProgrammeDedupKeys(ep).forEach((k) => seenDedupKeys.add(k));
      continue;
    }
    if (!registerIfUnique(ep)) continue;
    pushResolved(ep, "EMBEDDED", childSubscription);
  }

  // 3. Core fallback when no active items were produced above AND either:
  //    - no structured explicit enrolment records existed, OR
  //    - the student now has a newer active uncompleted programme configured on their profile
  //    (still never resurrects a completed/historical programme!)
  const totalResolvedCount =
    parentPayableItems.length + schoolSponsoredItems.length + complimentaryItems.length;
  const completedIds = new Set<string>(
    [
      ...(Array.isArray(child.completedProgramIds) ? child.completedProgramIds : []),
      ...(Array.isArray(child.completedStageIds) ? child.completedStageIds : []),
      ...(Array.isArray(child.priorRecognisedProgramIds) ? child.priorRecognisedProgramIds : []),
    ]
      .map((v: any) => String(v || "").trim())
      .filter(Boolean)
  );
  const childHistorical = isNonBillableOrHistoricalProgramme(child, child, now);
  const canSynthesizeCore =
    totalResolvedCount === 0 &&
    !childHistorical &&
    (!hadAnyExplicitEnrolment ||
      (() => {
        const candidateId = String(
          child.currentBillableProgramId ||
            child.currentProgramId ||
            child.programId ||
            (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : "") ||
            ""
        ).trim();
        const candidateTitle = String(
          child.currentBillableProgramName ||
            child.programTitle ||
            child.programName ||
            ""
        ).trim();
        if (!candidateId && !candidateTitle) return false;
        if (
          candidateId &&
          (completedIds.has(candidateId) ||
            seenDedupKeys.has(`pid:${candidateId}`) ||
            seenDedupKeys.has(`pid:${candidateId.toLowerCase()}`) ||
            seenDedupKeys.has(`id:${candidateId}`) ||
            seenDedupKeys.has(`id:${candidateId.toLowerCase()}`))
        ) {
          return false;
        }
        if (
          candidateTitle &&
          (completedIds.has(candidateTitle) || seenDedupKeys.has(`title:${candidateTitle.toLowerCase()}`))
        ) {
          return false;
        }
        return true;
      })());

  if (canSynthesizeCore) {
    const activeCoreId = String(
      child.currentBillableProgramId ||
        child.currentProgramId ||
        child.programId ||
        (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : "") ||
        "core_program"
    );
    const activeCoreTitle = String(
      child.currentBillableProgramName ||
        child.programTitle ||
        child.programName ||
        childPlan ||
        "Core Program"
    );
    const coreEntry = {
      ...child,
      id: activeCoreId,
      programId: activeCoreId,
      programTitle: activeCoreTitle,
    };
    pushResolved(coreEntry, "CORE_FALLBACK", childSubscription);
  }

  return {
    parentPayableItems,
    schoolSponsoredItems,
    complimentaryItems,
    excludedHistoricalCount,
  };
}

/**
 * Canonical parent-billing summary totals computed strictly from active parent-payable
 * programme fee items — NEVER substituting cumulative historical Paystack gateway-inclusive
 * `payments` totals (`customerTotal`) as Total Programme Fee or Amount Paid!
 *
 * Guarantees the accounting identity:
 *   totalAgreedFees = totalAmountPaid + totalOutstandingBalance (when not overpaid)
 */
export interface ParentBillingTotalsSummary {
  totalAgreedFees: number;
  totalAmountPaid: number;
  totalOutstandingBalance: number;
  progressPercent: number;
}

export function computeParentBillingTotals(
  feeItems: Array<Record<string, any>> | null | undefined
): ParentBillingTotalsSummary {
  if (!Array.isArray(feeItems) || feeItems.length === 0) {
    return {
      totalAgreedFees: 0,
      totalAmountPaid: 0,
      totalOutstandingBalance: 0,
      progressPercent: 0,
    };
  }

  let totalAgreedFees = 0;
  let totalAmountPaid = 0;
  let totalOutstandingBalance = 0;

  for (const item of feeItems) {
    if (!item || typeof item !== "object") continue;
    const source = String(item.billingSource || "").trim().toUpperCase();
    const billedTo = String(item.billedTo || "").trim().toUpperCase();
    if (source === "SCHOOL_FUNDED" || billedTo === "SCHOOL") continue;

    const agreedRaw =
      item.contractAmount !== undefined && item.contractAmount !== null
        ? Number(item.contractAmount)
        : item.agreedFee !== undefined && item.agreedFee !== null
          ? Number(item.agreedFee)
          : item.feeAmount !== undefined && item.feeAmount !== null
            ? Number(item.feeAmount)
            : Number(item.amount || 0);
    const agreed = Number.isFinite(agreedRaw) && agreedRaw > 0 ? agreedRaw : 0;

    const statusUpper = String(item.status || "").trim().toUpperCase();
    const isPaid = statusUpper === "PAID" || statusUpper === "EXEMPT" || statusUpper === "COMPLIMENTARY" || item.isPaid === true;

    const rawRemaining =
      item.remainingBalance !== undefined && item.remainingBalance !== null
        ? Number(item.remainingBalance)
        : Number(item.amount || 0);
    const remaining = isPaid
      ? 0
      : Number.isFinite(rawRemaining) && rawRemaining >= 0
        ? rawRemaining
        : agreed;

    const rawExplicitPaid = Number(item.amountPaid || 0);
    const explicitPaid = Number.isFinite(rawExplicitPaid) && rawExplicitPaid > 0 ? rawExplicitPaid : 0;
    const paidForItem = isPaid
      ? agreed > 0
        ? agreed
        : explicitPaid
      : explicitPaid > 0
        ? Math.min(agreed > 0 ? agreed : explicitPaid, explicitPaid)
        : agreed > 0
          ? Math.max(0, agreed - remaining)
          : 0;

    totalAgreedFees += agreed;
    totalAmountPaid += paidForItem;
    totalOutstandingBalance += remaining;
  }

  totalAgreedFees = Number(totalAgreedFees.toFixed(2));
  totalAmountPaid = Number(totalAmountPaid.toFixed(2));
  totalOutstandingBalance = Number(totalOutstandingBalance.toFixed(2));
  const progressPercent =
    totalAgreedFees > 0
      ? Math.min(100, Math.max(0, Math.round((totalAmountPaid / totalAgreedFees) * 100)))
      : totalOutstandingBalance === 0 && feeItems.length > 0
        ? 100
        : 0;

  return {
    totalAgreedFees,
    totalAmountPaid,
    totalOutstandingBalance,
    progressPercent,
  };
}

const RESOLVED_OR_INACTIVE_ENROLLMENT_REQUEST_STATUSES = new Set([
  "APPROVED",
  "ACTIVE",
  "ENROLLED",
  "ACCEPTED",
  "CONFIRMED",
  "CONVERTED",
  "COMPLETED",
  "PAID",
  "FULFILLED",
  "REJECTED",
  "DECLINED",
  "CANCELLED",
  "CANCELED",
  "WITHDRAWN",
  "ARCHIVED",
  "DELETED",
  "REMOVED",
  "DISAPPROVED",
]);

const GENERIC_ENROLLMENT_PLAN_TITLES = new Set([
  "",
  "pending programme confirmation",
  "pending program confirmation",
  "academy track",
  "learning track",
  "general",
  "standard track",
  "tbd",
]);

function normalizeMatchName(val: unknown): string {
  return String(val || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Filters raw `enrollment_requests` documents so parents ONLY see genuinely pending,
 * unfulfilled enrollment requests.
 *
 * Strictly excludes:
 *  - Any request already approved, active, enrolled, completed, rejected, cancelled, or deleted.
 *  - Any request linked via `enrollmentRequestId` / `studentId` to an already-enrolled child.
 *  - Any stale `pending` onboarding request for a child who is already linked & actively
 *    enrolled under the same parent (unless it is explicitly an additional-programme request
 *    for a different programme that the child is not yet enrolled in).
 */
export function filterGenuinePendingParentEnrollmentRequests<T extends Record<string, any>>(params: {
  requests: T[] | null | undefined;
  linkedChildren: Array<Record<string, any>> | null | undefined;
  programmeEnrollments?: Array<Record<string, any>> | null | undefined;
}): T[] {
  const requests = Array.isArray(params.requests) ? params.requests : [];
  if (requests.length === 0) return [];

  const children = Array.isArray(params.linkedChildren) ? params.linkedChildren : [];
  const progEnrs = Array.isArray(params.programmeEnrollments) ? params.programmeEnrollments : [];

  const linkedRequestIds = new Set<string>();
  const childById = new Map<string, Record<string, any>>();
  const childByNormName = new Map<string, Record<string, any>>();
  const childProgramIds = new Map<string, Set<string>>();
  const childProgramTitles = new Map<string, Set<string>>();

  const registerChildProgram = (cid: string, progId?: unknown, progTitle?: unknown) => {
    const pid = String(progId || "").trim().toLowerCase();
    const ptitle = normalizeMatchName(progTitle);
    if (pid && pid !== "core_program" && pid !== "school_core") {
      if (!childProgramIds.has(cid)) childProgramIds.set(cid, new Set());
      childProgramIds.get(cid)!.add(pid);
    }
    if (ptitle && !GENERIC_ENROLLMENT_PLAN_TITLES.has(ptitle)) {
      if (!childProgramTitles.has(cid)) childProgramTitles.set(cid, new Set());
      childProgramTitles.get(cid)!.add(ptitle);
    }
  };

  for (const child of children) {
    if (!child || typeof child !== "object") continue;
    const cid = String(child.id || child.studentDocId || child.studentId || "").trim();
    if (!cid) continue;

    if (child.enrollmentRequestId) {
      linkedRequestIds.add(String(child.enrollmentRequestId).trim());
    }
    [child.id, child.studentDocId, child.linkedStudentId, child.studentId, child.firebaseUid]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .forEach((alias) => childById.set(alias, child));

    const normName = normalizeMatchName(child.fullName || child.studentName || child.name);
    if (normName) childByNormName.set(normName, child);

    [child.currentBillableProgramId, child.currentProgramId, child.programId, child.approvedProgramId].forEach((pid) =>
      registerChildProgram(cid, pid, undefined)
    );
    if (Array.isArray(child.selectedProgramIds)) {
      child.selectedProgramIds.forEach((pid: any) => registerChildProgram(cid, pid, undefined));
    }
    [
      child.currentBillableProgramTitle,
      child.currentBillableStageTitle,
      child.programTitle,
      child.programName,
      child.approvedProgramTitle,
      child.plan,
      child.track,
    ].forEach((t) => registerChildProgram(cid, undefined, t));

    if (Array.isArray(child.enrolledPrograms)) {
      child.enrolledPrograms.forEach((ep: any) => {
        if (typeof ep === "string") {
          registerChildProgram(cid, undefined, ep);
        } else if (ep && typeof ep === "object") {
          if (ep.enrollmentRequestId) linkedRequestIds.add(String(ep.enrollmentRequestId).trim());
          registerChildProgram(cid, ep.programId || ep.id, ep.programTitle || ep.programName || ep.title || ep.name);
        }
      });
    }
  }

  for (const enr of progEnrs) {
    if (!enr || typeof enr !== "object") continue;
    if (enr.enrollmentRequestId) linkedRequestIds.add(String(enr.enrollmentRequestId).trim());
    const enrChildIds = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
      .map((v) => String(v || "").trim())
      .filter(Boolean);
    for (const ecid of enrChildIds) {
      const matched = childById.get(ecid);
      const canonicalId = String(matched?.id || ecid);
      registerChildProgram(canonicalId, enr.programId, enr.programTitle || enr.programName || enr.title);
    }
  }

  return requests.filter((req) => {
    if (!req || typeof req !== "object") return false;
    if (
      req.deleted === true ||
      req.isDeleted === true ||
      req.archived === true ||
      req.isArchived === true ||
      Boolean(req.deletedAt) ||
      Boolean(req.archivedAt) ||
      Boolean(req.approvedAt) ||
      Boolean(req.convertedAt)
    ) {
      return false;
    }

    const reqStatus = String(req.status || req.approvalStatus || req.applicationStatus || "PENDING")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");
    if (RESOLVED_OR_INACTIVE_ENROLLMENT_REQUEST_STATUSES.has(reqStatus)) {
      return false;
    }

    const reqId = String(req.id || "").trim();
    if (reqId && linkedRequestIds.has(reqId)) {
      return false;
    }

    const reqStudentIds = [req.studentId, req.studentDocId, req.childId, req.linkedStudentId]
      .map((v) => String(v || "").trim())
      .filter(Boolean);
    let matchedChild: Record<string, any> | undefined;
    for (const sid of reqStudentIds) {
      if (childById.has(sid)) {
        matchedChild = childById.get(sid);
        break;
      }
    }
    if (!matchedChild) {
      const reqName = normalizeMatchName(req.studentName || req.childName || req.fullName);
      if (reqName) matchedChild = childByNormName.get(reqName);
    }

    if (!matchedChild) {
      // Genuine pending request for a child not yet linked/enrolled under this parent
      return true;
    }

    const cid = String(matchedChild.id || "").trim();
    const existingProgIds = childProgramIds.get(cid) || new Set<string>();
    const existingProgTitles = childProgramTitles.get(cid) || new Set<string>();
    const childHasActiveProgram = existingProgIds.size > 0 || existingProgTitles.size > 0;

    const reqProgIds = [
      req.programId,
      ...(Array.isArray(req.selectedProgramIds) ? req.selectedProgramIds : []),
    ]
      .map((v) => String(v || "").trim().toLowerCase())
      .filter((v) => v && v !== "core_program");
    const reqProgTitle = normalizeMatchName(req.programTitle || req.programName || req.plan || req.track);

    const matchesExistingProgId = reqProgIds.some((pid) => existingProgIds.has(pid));
    const matchesExistingProgTitle =
      Boolean(reqProgTitle) &&
      !GENERIC_ENROLLMENT_PLAN_TITLES.has(reqProgTitle) &&
      Array.from(existingProgTitles).some(
        (existing) => existing === reqProgTitle || existing.includes(reqProgTitle) || reqProgTitle.includes(existing)
      );

    if (matchesExistingProgId || matchesExistingProgTitle) {
      return false;
    }

    if (GENERIC_ENROLLMENT_PLAN_TITLES.has(reqProgTitle) && reqProgIds.length === 0 && childHasActiveProgram) {
      return false;
    }

    // If this was an initial child enrollment request (not explicitly flagged as an additional programme
    // for an existing student) and the child already has an active enrolled programme, the request has
    // already been fulfilled (e.g. linked/configured via Admin Billing without updating the legacy request doc).
    const isExplicitAdditionalRequest =
      req.isAdditionalProgramme === true ||
      req.isAdditionalProgram === true ||
      String(req.requestType || "").trim().toLowerCase().includes("additional");

    if (!isExplicitAdditionalRequest && childHasActiveProgram) {
      return false;
    }

    return true;
  });
}

export { resolveCatalogProgramFee };
