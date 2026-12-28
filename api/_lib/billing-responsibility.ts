/**
 * Shared pure helpers for distinguishing School-Sponsored vs Parent-Funded vs
 * Student Self-Funded vs Complimentary billing responsibility.
 *
 * Core invariant:
 *   Payment responsibility is determined by the actual enrolment and billing
 *   source of each programme — NEVER merely by whether a student is linked to
 *   a parent account.
 *
 * This module has zero Firebase / browser / Node-only imports so it can be
 * imported cleanly by Netlify functions, the React client, and unit tests.
 */

export type ProgrammeBillingSource =
  | "SCHOOL_FUNDED"
  | "PARENT_FUNDED"
  | "STUDENT_SELF_FUNDED"
  | "COMPLIMENTARY";

const PLACEHOLDER_SCHOOL_IDS = new Set([
  "",
  "personal",
  "individual",
  "independent",
  "private",
  "none",
  "null",
  "undefined",
  "n/a",
  "na",
  "self",
  "parent",
  "jaystarbliss",
  "jaystarbliss-studios",
  "default",
  "direct",
  "unaffiliated",
]);

const PLACEHOLDER_SCHOOL_NAMES = new Set([
  "",
  "personal",
  "individual",
  "independent",
  "private",
  "none",
  "null",
  "undefined",
  "n/a",
  "na",
  "self",
  "parent",
  "jaystarbliss studios",
  "independent / direct",
  "independent / private",
  "personal student",
  "individual learner",
  "private learner",
  "unaffiliated",
  "not affiliated",
]);

export function isRealPartnerSchoolId(value: unknown): boolean {
  const normalized = String(value ?? "").trim().toLowerCase();
  return Boolean(normalized) && !PLACEHOLDER_SCHOOL_IDS.has(normalized);
}

export function isRealPartnerSchoolName(value: unknown): boolean {
  const normalized = String(value ?? "").trim().toLowerCase();
  return Boolean(normalized) && !PLACEHOLDER_SCHOOL_NAMES.has(normalized);
}

/**
 * Returns true if the student record belongs to a partner school (even when
 * the student has later been linked to a parent account for monitoring).
 */
export function isSchoolStudentRecord(
  student: Record<string, any> | null | undefined
): boolean {
  if (!student || typeof student !== "object") return false;
  const studentType = String(student.studentType ?? "").trim().toLowerCase();
  const registrationType = String(student.registrationType ?? "").trim().toLowerCase();
  const category = String(student.category ?? "").trim().toLowerCase();

  if (
    studentType === "school" ||
    studentType === "partner_school" ||
    studentType === "institutional"
  ) {
    return true;
  }
  if (
    registrationType === "school" ||
    registrationType === "school_enrolled" ||
    registrationType === "partner_school"
  ) {
    return true;
  }
  if (category === "school" || category === "school_student") {
    return true;
  }
  if (isRealPartnerSchoolId(student.schoolId)) {
    return true;
  }
  if (isRealPartnerSchoolName(student.schoolName)) {
    return true;
  }
  if (student.isSchoolStudent === true) {
    return true;
  }
  return false;
}

export function normalizeBillingSourceToken(raw: unknown): ProgrammeBillingSource | null {
  const token = String(raw ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!token) return null;

  if (
    token === "SCHOOL_FUNDED" ||
    token === "SCHOOL" ||
    token === "SCHOOL_SPONSORED" ||
    token === "SCHOOL_BILLED" ||
    token === "INSTITUTION" ||
    token === "INSTITUTIONAL" ||
    token === "PARTNER_SCHOOL"
  ) {
    return "SCHOOL_FUNDED";
  }

  if (
    token === "PARENT_FUNDED" ||
    token === "PARENT" ||
    token === "PARENT_BILLED" ||
    token === "GUARDIAN" ||
    token === "GUARDIAN_FUNDED" ||
    token === "FAMILY" ||
    token === "FAMILY_FUNDED"
  ) {
    return "PARENT_FUNDED";
  }

  if (
    token === "STUDENT_SELF_FUNDED" ||
    token === "SELF_FUNDED" ||
    token === "SELF" ||
    token === "INDIVIDUAL" ||
    token === "STUDENT"
  ) {
    return "STUDENT_SELF_FUNDED";
  }

  if (
    token === "COMPLIMENTARY" ||
    token === "FREE" ||
    token === "SCHOLARSHIP" ||
    token === "WAIVED" ||
    token === "SPONSORED_FREE"
  ) {
    return "COMPLIMENTARY";
  }

  return null;
}

/**
 * Classifies who is responsible for paying for a specific programme or
 * `programme_enrollments` record belonging to a student.
 *
 * Precedence:
 *   1. Explicit billing responsibility / source on the programme record.
 *   2. Explicit complimentary/free flags on the programme record.
 *   3. Explicit parent-initiated enrollment flags on the programme record.
 *   4. Programme-level real partner schoolId / schoolName -> SCHOOL_FUNDED.
 *   5. Student is a school learner (even if linked to a parent) -> SCHOOL_FUNDED.
 *   6. Non-school private learner linked to parent -> PARENT_FUNDED.
 *   7. Fallback -> STUDENT_SELF_FUNDED.
 */
export function classifyProgrammeBillingSource(
  programme: Record<string, any> | null | undefined,
  student: Record<string, any> | null | undefined
): ProgrammeBillingSource {
  const prog = programme && typeof programme === "object" ? programme : {};
  const stu = student && typeof student === "object" ? student : {};

  // 1. Explicit programme-level responsibility ALWAYS wins
  for (const field of [
    prog.billingResponsibility,
    prog.fundingResponsibility,
    prog.billingSource,
    prog.paymentResponsibility,
    prog.sponsorshipType,
  ]) {
    const normalized = normalizeBillingSourceToken(field);
    if (normalized) return normalized;
  }

  // 2. Explicit complimentary / free markers
  const feeType = String(prog.feeType ?? prog.pricingType ?? "").trim().toUpperCase();
  if (
    prog.isComplimentary === true ||
    prog.isFree === true ||
    prog.complimentary === true ||
    feeType === "FREE" ||
    feeType === "COMPLIMENTARY" ||
    feeType === "WAIVED"
  ) {
    return "COMPLIMENTARY";
  }

  // 3. Explicit parent-selected enrollment markers on the programme itself
  const progSource = String(prog.source ?? prog.registrationSource ?? prog.enrollmentSource ?? "")
    .trim()
    .toLowerCase();
  const initiatedByRole = String(prog.initiatedByRole ?? "").trim().toUpperCase();
  if (
    prog.parentSelected === true ||
    prog.enrolledByParent === true ||
    prog.requestedByParent === true ||
    prog.addedByParent === true ||
    progSource === "parent_enrollment" ||
    progSource === "parent-enrollment" ||
    progSource === "parent_portal" ||
    initiatedByRole === "PARENT"
  ) {
    return "PARENT_FUNDED";
  }

  // 4. Programme-level real school association
  if (
    isRealPartnerSchoolId(prog.schoolId) ||
    isRealPartnerSchoolName(prog.schoolName) ||
    prog.isSchoolSponsored === true ||
    prog.schoolSponsored === true
  ) {
    return "SCHOOL_FUNDED";
  }

  // 5. Explicit admin/student-level payer override or complimentary/parent-funded flag
  //    MUST take precedence over default school-student classification so that
  //    switching a school-linked child's core track to Parent-Paid or Complimentary persists.
  const studentExplicit =
    normalizeBillingSourceToken(stu.billingResponsibility) ||
    normalizeBillingSourceToken(stu.fundingResponsibility) ||
    normalizeBillingSourceToken(stu.billingSource) ||
    normalizeBillingSourceToken(stu.paymentResponsibility);
  const hasAdminStudentOverride =
    stu.billingSourceSetByAdmin === true ||
    stu.parentFunded === true ||
    stu.isComplimentary === true;

  if (
    studentExplicit &&
    (hasAdminStudentOverride ||
      studentExplicit === "PARENT_FUNDED" ||
      studentExplicit === "COMPLIMENTARY")
  ) {
    return studentExplicit;
  }
  if (stu.isComplimentary === true || stu.complimentary === true) {
    return "COMPLIMENTARY";
  }
  if (
    stu.parentFunded === true ||
    (stu.billingSourceSetByAdmin === true && stu.parentSelected === true)
  ) {
    return "PARENT_FUNDED";
  }

  // 6. School student's un-switched core/untagged programmes ALWAYS stay school-funded,
  //    even after the student is linked to a parent account!
  if (isSchoolStudentRecord(stu)) {
    return "SCHOOL_FUNDED";
  }

  if (studentExplicit) {
    return studentExplicit;
  }

  // 7. Non-school private learner under a parent account
  const hasParentLink = Boolean(
    String(stu.parentId ?? stu.parentUid ?? "").trim()
  );
  const regType = String(stu.registrationType ?? "").trim().toLowerCase();
  if (hasParentLink || regType === "parent") {
    return "PARENT_FUNDED";
  }

  return "STUDENT_SELF_FUNDED";
}

export function isParentPayableBillingSource(source: ProgrammeBillingSource): boolean {
  return source === "PARENT_FUNDED";
}

export function getBillingSourceLabel(source: ProgrammeBillingSource): string {
  switch (source) {
    case "SCHOOL_FUNDED":
      return "School-Sponsored";
    case "PARENT_FUNDED":
      return "Parent-Funded";
    case "COMPLIMENTARY":
      return "Complimentary";
    case "STUDENT_SELF_FUNDED":
    default:
      return "Student Self-Funded";
  }
}

/**
 * Returns true if a payment document represents a school-billed payment
 * (which MUST NOT appear in a parent's payment history or receipts).
 */
export function isSchoolBilledPayment(
  payment: Record<string, any> | null | undefined
): boolean {
  if (!payment || typeof payment !== "object") return false;

  const targetType = String(payment.targetType ?? "").trim().toUpperCase();
  if (targetType === "SCHOOL") return true;

  const payerRole = String(payment.role ?? payment.payerRole ?? payment.ownerRole ?? "")
    .trim()
    .toLowerCase();
  if (
    payerRole === "school" ||
    payerRole === "school_admin" ||
    payerRole === "partner_school" ||
    payerRole === "institution"
  ) {
    return true;
  }

  for (const field of [
    payment.billingResponsibility,
    payment.fundingResponsibility,
    payment.billingSource,
    payment.paymentResponsibility,
  ]) {
    const normalized = normalizeBillingSourceToken(field);
    if (normalized === "SCHOOL_FUNDED") return true;
    if (normalized === "PARENT_FUNDED") return false;
  }

  // If payment carries a real schoolId and has NO explicit parentId/parentUid
  // owner, treat it as school-billed.
  const hasRealSchool = isRealPartnerSchoolId(payment.schoolId);
  const hasParentOwner = Boolean(
    String(payment.parentId ?? payment.parentUid ?? "").trim()
  );
  if (hasRealSchool && !hasParentOwner) {
    return true;
  }

  return false;
}

/**
 * Returns true if a payment document belongs in a parent's billing history.
 * Strictly excludes school-billed payments even if the payment mentions a
 * studentId that is now linked to the parent.
 */
export function isPaymentVisibleInParentHistory(
  payment: Record<string, any> | null | undefined,
  options?: { parentUid?: string; childIds?: Set<string> }
): boolean {
  if (!payment || typeof payment !== "object") return false;
  if (isSchoolBilledPayment(payment)) return false;

  const targetType = String(payment.targetType ?? "").trim().toUpperCase();
  if (targetType === "SCHOOL") return false;

  const parentUid = String(options?.parentUid ?? "").trim();
  const childIds = options?.childIds;

  // Explicit billing responsibility check: if explicitly SELF_FUNDED and not
  // linked to this parentUid, exclude from parent history.
  const explicitSource =
    normalizeBillingSourceToken(payment.billingResponsibility) ||
    normalizeBillingSourceToken(payment.billingSource) ||
    normalizeBillingSourceToken(payment.fundingResponsibility);

  if (parentUid) {
    const paymentParentUid = String(payment.parentId ?? payment.parentUid ?? "").trim();
    const paymentUserId = String(payment.userId ?? payment.payerUid ?? "").trim();
    if (paymentParentUid) {
      return paymentParentUid === parentUid;
    }
    if (paymentUserId === parentUid) {
      return true;
    }
    if (explicitSource === "STUDENT_SELF_FUNDED") {
      return false;
    }
    // Check legacy payments linked only via studentId / studentIds / selectedItems
    if (childIds && childIds.size > 0) {
      const pStudentId = String(payment.studentId ?? payment.childId ?? "").trim();
      if (pStudentId && childIds.has(pStudentId)) return true;
      if (Array.isArray(payment.studentIds)) {
        if (payment.studentIds.some((id: unknown) => childIds.has(String(id ?? "").trim()))) {
          return true;
        }
      }
      if (Array.isArray(payment.selectedItems)) {
        if (
          payment.selectedItems.some((item: any) =>
            childIds.has(String(item?.studentId ?? item?.childId ?? "").trim())
          )
        ) {
          return true;
        }
      }
    }
    return false;
  }

  return true;
}

/**
 * Returns true if a payment document belongs in a school's billing history.
 * Strictly excludes parent-funded payments.
 */
export function isPaymentVisibleInSchoolHistory(
  payment: Record<string, any> | null | undefined,
  schoolId?: string
): boolean {
  if (!payment || typeof payment !== "object") return false;
  const targetType = String(payment.targetType ?? "").trim().toUpperCase();
  if (targetType === "PARENT" || targetType === "INDIVIDUAL_STUDENT") return false;

  const explicitSource =
    normalizeBillingSourceToken(payment.billingResponsibility) ||
    normalizeBillingSourceToken(payment.billingSource) ||
    normalizeBillingSourceToken(payment.fundingResponsibility);
  if (explicitSource === "PARENT_FUNDED" || explicitSource === "STUDENT_SELF_FUNDED") {
    return false;
  }

  if (schoolId) {
    const cleanSchoolId = String(schoolId).trim();
    const pSchoolId = String(payment.schoolId ?? "").trim();
    return Boolean(pSchoolId) && pSchoolId === cleanSchoolId;
  }

  return isSchoolBilledPayment(payment);
}

/**
 * Strict student-document ownership check for backend handlers.
 * Ensures a student record actually belongs to `parentUid` and never matches
 * stale array entries or another parent's child.
 */
export function doesStudentDocBelongToParentStrict(
  student: Record<string, any> | null | undefined,
  parentUid: string
): boolean {
  if (!student || typeof student !== "object") return false;
  const cleanParentUid = String(parentUid ?? "").trim();
  if (!cleanParentUid) return false;

  const status = String(student.status ?? student.accountStatus ?? "").trim().toUpperCase();
  if (status === "DELETED" || status === "ARCHIVED" || status === "REMOVED") {
    return false;
  }

  const docParentId = String(student.parentId ?? "").trim();
  const docParentUid = String(student.parentUid ?? "").trim();
  const docLinkedParentUid = String(student.linkedParentUid ?? "").trim();

  // Conflict guard: if ANY explicit parent field points to a different UID, reject
  if (docParentId && docParentId !== cleanParentUid) return false;
  if (docParentUid && docParentUid !== cleanParentUid) return false;
  if (docLinkedParentUid && docLinkedParentUid !== cleanParentUid) return false;

  return (
    docParentId === cleanParentUid ||
    docParentUid === cleanParentUid ||
    docLinkedParentUid === cleanParentUid
  );
}

export interface ParentChildProgrammeSummaryInput {
  id?: string;
  billingSource: ProgrammeBillingSource;
  feeAmount?: number;
  amountPaid?: number;
  remainingBalance?: number;
  isPaid?: boolean;
}

export interface ParentChildBillingSummaryInput {
  childId: string;
  programmes: ParentChildProgrammeSummaryInput[];
}

export interface ParentPayableSummaryResult {
  totalParentPayable: number;
  selectedTotalPayable: number;
  schoolSponsoredCount: number;
  parentFundedCount: number;
  eligibleChildIds: string[];
  perChild: Record<
    string,
    {
      childId: string;
      parentPayable: number;
      schoolSponsoredCount: number;
      parentFundedCount: number;
      hasEligibleBalance: boolean;
    }
  >;
}

/**
 * Computes combined parent-payable obligations across a parent's children,
 * strictly excluding SCHOOL_FUNDED, STUDENT_SELF_FUNDED, and COMPLIMENTARY
 * programmes from the payable total.
 */
export function computeParentPayableSummary(
  children: ParentChildBillingSummaryInput[],
  selectedChildIds?: string[]
): ParentPayableSummaryResult {
  const selectedSet = Array.isArray(selectedChildIds)
    ? new Set(selectedChildIds.map((id) => String(id).trim()).filter(Boolean))
    : null;

  let totalParentPayable = 0;
  let selectedTotalPayable = 0;
  let schoolSponsoredCount = 0;
  let parentFundedCount = 0;
  const eligibleChildIds: string[] = [];
  const perChild: ParentPayableSummaryResult["perChild"] = {};

  for (const child of children || []) {
    const childId = String(child?.childId ?? "").trim();
    if (!childId) continue;

    let childPayable = 0;
    let childSchoolCount = 0;
    let childParentCount = 0;

    for (const prog of child.programmes || []) {
      if (prog.billingSource === "SCHOOL_FUNDED") {
        childSchoolCount += 1;
        schoolSponsoredCount += 1;
        continue;
      }
      if (!isParentPayableBillingSource(prog.billingSource)) {
        continue;
      }
      childParentCount += 1;
      parentFundedCount += 1;

      if (prog.isPaid) continue;
      const rawRem =
        prog.remainingBalance !== undefined
          ? Number(prog.remainingBalance)
          : Math.max(0, Number(prog.feeAmount ?? 0) - Number(prog.amountPaid ?? 0));
      const balance = Number.isFinite(rawRem) && rawRem > 0 ? Number(rawRem.toFixed(2)) : 0;
      childPayable += balance;
    }

    childPayable = Number(childPayable.toFixed(2));
    const hasEligibleBalance = childPayable > 0;
    if (hasEligibleBalance) {
      eligibleChildIds.push(childId);
    }

    totalParentPayable += childPayable;
    if (selectedSet && selectedSet.has(childId)) {
      selectedTotalPayable += childPayable;
    }

    perChild[childId] = {
      childId,
      parentPayable: childPayable,
      schoolSponsoredCount: childSchoolCount,
      parentFundedCount: childParentCount,
      hasEligibleBalance,
    };
  }

  return {
    totalParentPayable: Number(totalParentPayable.toFixed(2)),
    selectedTotalPayable: Number(selectedTotalPayable.toFixed(2)),
    schoolSponsoredCount,
    parentFundedCount,
    eligibleChildIds,
    perChild,
  };
}

/**
 * Validates optional user-provided proof URLs so only http/https URLs are stored.
 */
export function isValidHttpUrl(raw: unknown): boolean {
  const str = String(raw ?? "").trim();
  if (!str) return true;
  try {
    const parsed = new URL(str);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Parses a numeric currency value safely (accepts numbers or formatted strings like "₦35,000").
 */
export function parseMoneyValue(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw === "string") {
    const cleaned = raw.replace(/[^0-9.-]/g, "");
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Returns the first strictly positive finite money value across candidate fields.
 */
export function resolvePositiveAmount(...candidates: unknown[]): number {
  for (const raw of candidates) {
    const n = parseMoneyValue(raw);
    if (n > 0) return Number(n.toFixed(2));
  }
  return 0;
}

/**
 * Extracts the true contract/registered fee from a programme enrollment,
 * embedded enrolledPrograms item, student record, or subscription doc.
 * Checks all historical & current field aliases and never lets a stray 0
 * mask a positive value stored in another alias field.
 */
export function resolveProgrammeContractFee(
  record: Record<string, any> | null | undefined,
  fallbackRecord?: Record<string, any> | null | undefined
): number {
  const r = record && typeof record === "object" ? record : {};
  const fb = fallbackRecord && typeof fallbackRecord === "object" ? fallbackRecord : {};
  return resolvePositiveAmount(
    r.parentAgreedFee,
    r.agreedFee,
    r.approvedFee,
    r.tuitionFee,
    r.totalFee,
    r.contractAmount,
    r.baseAmount,
    r.originalFee,
    r.standardFee,
    r.tuitionAmount,
    r.feeAmount,
    r.fee,
    r.amount,
    r.price,
    r.billing?.baseAmount,
    r.billing?.amount,
    fb.parentAgreedFee,
    fb.agreedFee,
    fb.approvedFee,
    fb.tuitionFee,
    fb.totalFee,
    fb.contractAmount,
    fb.baseAmount,
    fb.feeAmount,
    fb.fee,
    fb.amount,
    fb.price,
    fb.billing?.baseAmount,
    fb.billing?.amount
  );
}

/**
 * Safely computes remaining balance without letting a stale `remainingBalance: 0`
 * hide an unpaid fee. A zero remaining balance is only trusted when the record
 * is actually paid, covered by amountPaid >= contractFee, complimentary, or school-billed.
 */
export function resolveProgrammeRemainingBalance(input: {
  contractFee: number;
  amountPaid?: number;
  rawRemainingBalance?: unknown;
  isPaid?: boolean;
  billingSource?: ProgrammeBillingSource;
}): number {
  const contractFee = Math.max(0, Number(input.contractFee || 0));
  const amountPaid = Math.max(0, Number(input.amountPaid || 0));

  if (input.billingSource === "SCHOOL_FUNDED" || input.billingSource === "COMPLIMENTARY") {
    return 0;
  }
  if (input.isPaid) {
    return 0;
  }

  const computed = Math.max(0, Number((contractFee - amountPaid).toFixed(2)));
  const hasRaw =
    input.rawRemainingBalance !== undefined &&
    input.rawRemainingBalance !== null &&
    String(input.rawRemainingBalance).trim() !== "";
  if (hasRaw) {
    const rawNum = Math.max(0, parseMoneyValue(input.rawRemainingBalance));
    if (rawNum > 0) {
      return Number(rawNum.toFixed(2));
    }
    // Only honor explicit 0 if payment actually covers the contract fee (or there is no fee)
    if (contractFee <= 0 || amountPaid >= contractFee) {
      return 0;
    }
  }

  return computed;
}

/**
 * Extracts the published catalog fee from a `programs` collection document.
 * Respects explicit FREE/complimentary pricing flags.
 */
export function resolveCatalogProgramFee(
  program: Record<string, any> | null | undefined,
  preferredMode?: string
): number {
  if (!program || typeof program !== "object") return 0;
  const req = String(program.pricingConfig?.paymentRequirement ?? "").trim().toUpperCase();
  if (program.pricingConfig?.paymentRequired === false || req === "FREE") {
    return 0;
  }
  const pricingLabel = String(program.pricing ?? "").trim().toLowerCase();
  if (pricingLabel === "free" || pricingLabel === "₦0" || pricingLabel === "0") {
    return 0;
  }
  const modeLower = String(preferredMode ?? "").toLowerCase();
  const prefersPrivate =
    modeLower.includes("1-on-1") ||
    modeLower.includes("one-on-one") ||
    modeLower.includes("private") ||
    modeLower.includes("mentorship") ||
    modeLower.includes("individual");

  if (prefersPrivate) {
    return resolvePositiveAmount(
      program.privateMentorshipPricing?.amount,
      program.publicGroupPricing?.amount,
      program.pricingConfig?.amount,
      program.price,
      program.tuitionFee,
      program.fee,
      program.baseAmount,
      program.amount,
      program.pricing
    );
  }
  return resolvePositiveAmount(
    program.publicGroupPricing?.amount,
    program.pricingConfig?.amount,
    program.privateMentorshipPricing?.amount,
    program.price,
    program.tuitionFee,
    program.fee,
    program.baseAmount,
    program.amount,
    program.pricing
  );
}

function parseTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.getTime();
  }
  if (typeof (raw as any)?.toDate === "function") {
    try {
      const d = (raw as any).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
    } catch {
      return null;
    }
  }
  if (typeof (raw as any)?.seconds === "number") {
    const ms = Number((raw as any).seconds) * 1000;
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const ms = Date.parse(`${trimmed}T23:59:59+01:00`);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

const DISQUALIFYING_COVERAGE_STATUSES = new Set([
  "REVERSED",
  "PARTIALLY_PAID",
  "PARTIAL",
  "UNPAID",
  "OVERDUE",
  "LOCKED",
  "CANCELLED",
  "CANCELED",
  "FAILED",
  "REJECTED",
  "INACTIVE",
  "DISABLED",
  "EXPIRED",
  "PENDING",
  "PENDING_PAYMENT",
  "APPROVED_AWAITING_PAYMENT",
  "APPROVED_PENDING_PAYMENT",
  "PENDING_ADMIN_REVIEW",
  "RENEWAL_DUE",
  "DUE",
  "SUSPENDED",
]);

const EXPLICIT_SETTLED_STATUSES = new Set([
  "PAID",
  "COMPLETED",
  "SUCCESS",
  "SUCCESSFUL",
  "SETTLED",
  "CONFIRMED",
  "VERIFIED",
  "EXEMPT",
  "COMPLIMENTARY",
]);

/**
 * Determines whether a student record, user.billing object, programme_enrollment,
 * or billingSubscriptions doc currently represents an active paid/covered subscription.
 * Prevents duplicate billing when an individually registered student already has an
 * active subscription or paid period upon linking to a parent.
 */
export function isSubscriptionRecordCurrentlyCovered(
  record: Record<string, any> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!record || typeof record !== "object") return false;
  if (record.reversed === true) return false;

  const statuses = [
    record.paymentStatus,
    record.billingStatus,
    record.status,
    record.enrollmentStatus,
  ]
    .map((s) => String(s ?? "").trim().toUpperCase())
    .filter(Boolean);

  if (statuses.some((s) => DISQUALIFYING_COVERAGE_STATUSES.has(s))) {
    return false;
  }

  const isExempt = Boolean(
    record.isComplimentary === true ||
      record.exemption?.exempt === true ||
      statuses.includes("EXEMPT") ||
      statuses.includes("COMPLIMENTARY")
  );
  if (isExempt) return true;

  const hasRemainingField =
    record.remainingBalance !== undefined &&
    record.remainingBalance !== null &&
    String(record.remainingBalance).trim() !== "";
  const remainingBalance = hasRemainingField ? parseMoneyValue(record.remainingBalance) : 0;
  if (hasRemainingField && remainingBalance > 0.001) {
    return false;
  }

  const hasExplicitPaidStatus = statuses.some((s) => EXPLICIT_SETTLED_STATUSES.has(s));
  const hasActiveStatus = statuses.includes("ACTIVE") || statuses.includes("DUE_SOON");
  const amountPaid = Math.max(0, parseMoneyValue(record.amountPaid ?? record.lastPaymentAmount ?? 0));
  const configuredAmount = resolvePositiveAmount(
    record.amount,
    record.agreedFee,
    record.approvedFee,
    record.tuitionFee,
    record.baseAmount,
    record.fee,
    record.price
  );
  const hasPaymentEvidence = Boolean(
    amountPaid > 0 ||
      record.lastSuccessfulPaymentAt ||
      record.lastPaymentReference ||
      record.lastPaidAt ||
      record.lastPaymentDate ||
      (hasRemainingField && remainingBalance === 0 && (hasExplicitPaidStatus || hasActiveStatus))
  );

  // If only status === "ACTIVE" is present on an unconfigured/unpaid skeleton with >0 balance owed
  if (!hasExplicitPaidStatus && configuredAmount > 0 && amountPaid <= 0 && !hasPaymentEvidence) {
    return false;
  }
  if (!hasExplicitPaidStatus && !hasActiveStatus && !hasPaymentEvidence) {
    return false;
  }

  const validUntilMs =
    parseTimestampMs(record.currentPeriodEndAt) ??
    parseTimestampMs(record.paidThrough) ??
    parseTimestampMs(record.nextDueAt) ??
    parseTimestampMs(record.nextDueDate) ??
    parseTimestampMs(record.billing?.currentPeriodEndAt) ??
    parseTimestampMs(record.billing?.paidThrough) ??
    parseTimestampMs(record.billing?.nextDueAt) ??
    parseTimestampMs(record.billing?.nextDueDate);

  if (validUntilMs !== null) {
    return validUntilMs > now.getTime();
  }

  // No period end timestamp on record: trust ONLY if explicitly PAID/settled or ONE_TIME settlement
  const isOneTime =
    String(record.billingCycle || record.billingType || record.cycle || "").toUpperCase() === "ONE_TIME";
  return hasExplicitPaidStatus || (isOneTime && hasPaymentEvidence);
}

/**
 * Resolves the best validity ISO date string from a billing/subscription record.
 */
export function extractRecordPeriodEndIso(record: Record<string, any> | null | undefined): string | null {
  if (!record || typeof record !== "object") return null;
  for (const candidate of [
    record.currentPeriodEndAt,
    record.paidThrough,
    record.nextDueAt,
    record.nextDueDate,
    record.billing?.currentPeriodEndAt,
    record.billing?.paidThrough,
    record.billing?.nextDueAt,
    record.billing?.nextDueDate,
  ]) {
    const ms = parseTimestampMs(candidate);
    if (ms !== null) return new Date(ms).toISOString();
  }
  return null;
}

/**
 * Selects the strongest subscription doc among candidate child subscriptions
 * (e.g., `parent_{p}_child_{c}`, `student_{c}`, `student_{firebaseUid}`).
 * Guarantees an unpaid/default `parent_*_child_*` skeleton NEVER masks an active
 * paid `student_*` subscription carried over from individual registration.
 */
export function selectPreferredStudentSubscription(
  candidates: Array<Record<string, any> | null | undefined>,
  now: Date = new Date()
): Record<string, any> | null {
  const valid = candidates.filter((c): c is Record<string, any> => Boolean(c && typeof c === "object"));
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];

  const scoreCandidate = (sub: Record<string, any>): number => {
    const covered = isSubscriptionRecordCurrentlyCovered(sub, now);
    const amountPaid = Math.max(0, parseMoneyValue(sub.amountPaid ?? 0));
    const hasPaymentEvidence = Boolean(
      amountPaid > 0 || sub.lastSuccessfulPaymentAt || sub.lastPaymentReference || sub.carriedOverFromSubscriptionId
    );
    const endMs = parseTimestampMs(sub.currentPeriodEndAt || sub.paidThrough || sub.nextDueAt || sub.nextDueDate) || 0;
    const isParentScoped = String(sub.id || "").startsWith("parent_") ? 1 : 0;

    if (covered) {
      return 1_000_000_000_000 + endMs + (isParentScoped ? 10 : 0);
    }
    if (hasPaymentEvidence) {
      return 500_000_000_000 + endMs + Math.min(amountPaid, 10_000_000) + (isParentScoped ? 10 : 0);
    }
    return isParentScoped ? 100 : 10;
  };

  return [...valid].sort((a, b) => scoreCandidate(b) - scoreCandidate(a))[0] || null;
}

/**
 * Checks whether a child-level active subscription (`childSub`) legitimately covers
 * a specific `programme_enrollments` or `enrolledPrograms` item.
 * Prevents billing twice for the student's existing active programme, while NOT
 * accidentally waiving a brand-new unpaid add-on programme requested later by a parent.
 */
export function doesChildSubCoverProgramme(
  childSub: Record<string, any> | null | undefined,
  programme: Record<string, any> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!isSubscriptionRecordCurrentlyCovered(childSub, now)) return false;
  if (!programme || typeof programme !== "object") return true;

  const subProgId = String(childSub?.programmeId || childSub?.programId || "").trim();
  const progId = String(programme.programId || programme.id || "").trim();
  if (subProgId && progId && subProgId !== progId) {
    return false;
  }

  const payStatus = String(programme.paymentStatus || "").trim().toUpperCase();
  const isUnpaidExplicitParentAddon =
    payStatus !== "PAID" &&
    payStatus !== "COMPLETED" &&
    (programme.parentSelected === true ||
      programme.enrolledByParent === true ||
      String(programme.source || "").toLowerCase() === "parent_enrollment" ||
      String(programme.initiatedByRole || "").toUpperCase() === "PARENT");

  if (isUnpaidExplicitParentAddon) {
    const subPaidMs =
      parseTimestampMs(childSub?.lastSuccessfulPaymentAt) ??
      parseTimestampMs(childSub?.currentPeriodStartAt) ??
      parseTimestampMs(childSub?.updatedAt);
    const progCreatedMs = parseTimestampMs(programme.createdAt);
    // If parent requested/enrolled this new programme AFTER the student's prior payment, do not mark it paid
    if (subPaidMs !== null && progCreatedMs !== null && progCreatedMs > subPaidMs + 60_000) {
      return false;
    }
  }

  return true;
}

export interface CarryoverBuildResult {
  hasCarryover: boolean;
  isCurrentlyCovered: boolean;
  amount: number;
  amountPaid: number;
  remainingBalance: number;
  paidThroughIso: string | null;
  nextDueDateIso: string | null;
  cycle: string;
  durationWeeks: number;
  lastPaymentReference: string | null;
  lastSuccessfulPaymentAtIso: string | null;
  programId: string | null;
  programName: string | null;
  sourceSubscriptionId: string | null;
  studentBillingPatch: Record<string, any> | null;
  parentChildSubscriptionPatch: Record<string, any> | null;
}

/**
 * Inspects an individual learner's existing documents, `users/{uid}.billing`,
 * `billingSubscriptions` (`student_*`, `prog_enr_*`), and paid `programme_enrollments`
 * to construct deterministic billing carryover patches when linking the learner to a parent.
 */
export function buildCarryoverSubscriptionAndBillingPatch(params: {
  childId: string;
  childFirebaseUid?: string;
  childName: string;
  parentUid: string;
  parentName: string;
  parentEmail: string;
  studentDocs: Array<Record<string, any>>;
  userBilling?: Record<string, any> | null;
  existingSubs: Array<Record<string, any>>;
  paidEnrollments?: Array<Record<string, any>>;
  now?: Date;
}): CarryoverBuildResult {
  const now = params.now || new Date();
  const nowIso = now.toISOString();

  const candidateRecords: Array<Record<string, any>> = [
    ...params.existingSubs,
    ...(params.paidEnrollments || []),
    ...params.studentDocs,
    ...(params.userBilling && typeof params.userBilling === "object" ? [params.userBilling] : []),
  ];

  const preferredSub = selectPreferredStudentSubscription(params.existingSubs, now);
  const coveredRecord =
    candidateRecords.find((r) => isSubscriptionRecordCurrentlyCovered(r, now)) ||
    (preferredSub && Number(parseMoneyValue(preferredSub.amountPaid)) > 0 ? preferredSub : null) ||
    candidateRecords.find(
      (r) =>
        isSubscriptionRecordCurrentlyCovered(r, now) ||
        String(r.paymentStatus || r.status || "").toUpperCase() === "PARTIALLY_PAID"
    ) ||
    null;

  if (!coveredRecord) {
    return {
      hasCarryover: false,
      isCurrentlyCovered: false,
      amount: 0,
      amountPaid: 0,
      remainingBalance: 0,
      paidThroughIso: null,
      nextDueDateIso: null,
      cycle: "monthly",
      durationWeeks: 4,
      lastPaymentReference: null,
      lastSuccessfulPaymentAtIso: null,
      programId: null,
      programName: null,
      sourceSubscriptionId: null,
      studentBillingPatch: null,
      parentChildSubscriptionPatch: null,
    };
  }

  const isCovered = candidateRecords.some((r) => isSubscriptionRecordCurrentlyCovered(r, now));
  const bestSubOrRecord = preferredSub && isSubscriptionRecordCurrentlyCovered(preferredSub, now) ? preferredSub : coveredRecord;

  const amount = resolveProgrammeContractFee(bestSubOrRecord, params.studentDocs[0] || params.userBilling);
  const rawPaid = Math.max(
    0,
    ...candidateRecords.map((r) => parseMoneyValue(r.amountPaid ?? r.lastPaymentAmount ?? 0))
  );
  const amountPaid = rawPaid > 0 ? rawPaid : isCovered ? amount : 0;
  const remainingBalance = isCovered
    ? 0
    : Math.max(0, Number((amount - amountPaid).toFixed(2)));

  let paidThroughIso: string | null = null;
  let maxEndMs = 0;
  for (const r of candidateRecords) {
    const iso = extractRecordPeriodEndIso(r);
    if (iso) {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > maxEndMs) {
        maxEndMs = ms;
        paidThroughIso = iso;
      }
    }
  }

  const cycle = String(
    bestSubOrRecord.billingCycle ||
      bestSubOrRecord.cycle ||
      params.studentDocs[0]?.cycle ||
      params.userBilling?.cycle ||
      "monthly"
  );
  const durationWeeks = Math.max(
    1,
    Number(
      bestSubOrRecord.durationWeeks ||
        params.studentDocs[0]?.durationWeeks ||
        params.userBilling?.durationWeeks ||
        (cycle.toLowerCase().includes("term") ? 12 : 4)
    )
  );
  const lastPaymentReference =
    String(
      bestSubOrRecord.lastPaymentReference ||
        params.studentDocs[0]?.lastPaymentReference ||
        params.userBilling?.lastPaymentReference ||
        ""
    ).trim() || null;
  const lastPaidMs =
    parseTimestampMs(bestSubOrRecord.lastSuccessfulPaymentAt) ??
    parseTimestampMs(bestSubOrRecord.lastPaidAt) ??
    parseTimestampMs(bestSubOrRecord.lastPaymentDate) ??
    parseTimestampMs(params.userBilling?.lastPaidAt);
  const lastSuccessfulPaymentAtIso = lastPaidMs !== null ? new Date(lastPaidMs).toISOString() : null;

  const programId =
    String(
      bestSubOrRecord.programmeId ||
        bestSubOrRecord.programId ||
        params.studentDocs[0]?.programId ||
        params.studentDocs[0]?.currentProgramId ||
        ""
    ).trim() || null;
  const programName =
    String(
      bestSubOrRecord.programmeName ||
        bestSubOrRecord.planName ||
        bestSubOrRecord.programTitle ||
        params.studentDocs[0]?.programTitle ||
        params.studentDocs[0]?.programName ||
        params.studentDocs[0]?.plan ||
        "Academy Track"
    ).trim() || null;

  const statusToken = isCovered ? "PAID" : remainingBalance > 0 ? "PARTIALLY_PAID" : "PAID";
  const subStatusToken = isCovered ? "ACTIVE" : "PARTIALLY_PAID";

  const studentBillingPatch: Record<string, any> = {
    status: "ACTIVE",
    accountStatus: "ACTIVE",
    portalAccessStatus: "active",
    paymentStatus: statusToken,
    billingStatus: statusToken,
    amountPaid,
    remainingBalance,
    ...(amount > 0 ? { tuitionFee: amount, agreedFee: amount, amount } : {}),
    ...(paidThroughIso ? { paidThrough: paidThroughIso, nextDueDate: paidThroughIso, currentPeriodEndAt: paidThroughIso } : {}),
    cycle,
    durationWeeks,
    ...(lastPaymentReference ? { lastPaymentReference } : {}),
    ...(lastSuccessfulPaymentAtIso ? { lastPaidAt: lastSuccessfulPaymentAtIso, lastPaymentDate: lastSuccessfulPaymentAtIso } : {}),
    carriedOverBillingFromStudent: true,
    carriedOverAt: nowIso,
  };

  const parentChildSubscriptionId = `parent_${params.parentUid}_child_${params.childId}`;
  const startIso =
    extractRecordPeriodEndIso({ currentPeriodEndAt: bestSubOrRecord.currentPeriodStartAt }) ||
    lastSuccessfulPaymentAtIso ||
    nowIso;
  const graceEndsIso = paidThroughIso
    ? new Date(Date.parse(paidThroughIso) + 7 * 24 * 60 * 60 * 1000).toISOString()
    : null;

  const parentChildSubscriptionPatch: Record<string, any> = {
    id: parentChildSubscriptionId,
    accountType: "PARENT_CHILD",
    accountId: params.childId,
    accountName: params.childName,
    parentId: params.parentUid,
    parentUid: params.parentUid,
    parentName: params.parentName,
    parentEmail: params.parentEmail,
    studentId: params.childId,
    ...(params.childFirebaseUid ? { studentUid: params.childFirebaseUid } : {}),
    studentName: params.childName,
    recipientEmail: params.parentEmail,
    billingResponsibility: "PARENT",
    status: subStatusToken,
    planId: bestSubOrRecord.planId || programId || "parent_tuition",
    planName: programName || "Academy Track",
    ...(programId ? { programmeId: programId } : {}),
    ...(programName ? { programmeName: programName } : {}),
    amount,
    amountPaid,
    remainingBalance,
    currency: "NGN",
    billingCycle: cycle,
    durationWeeks,
    currentPeriodStartAt: startIso,
    currentPeriodEndAt: paidThroughIso,
    nextDueAt: paidThroughIso,
    gracePeriodDays: 7,
    graceEndsAt: graceEndsIso,
    lastSuccessfulPaymentAt: lastSuccessfulPaymentAtIso,
    lastPaymentReference,
    carriedOverFromSubscriptionId: bestSubOrRecord.id || null,
    carriedOverAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    hasCarryover: true,
    isCurrentlyCovered: isCovered,
    amount,
    amountPaid,
    remainingBalance,
    paidThroughIso,
    nextDueDateIso: paidThroughIso,
    cycle,
    durationWeeks,
    lastPaymentReference,
    lastSuccessfulPaymentAtIso,
    programId,
    programName,
    sourceSubscriptionId: bestSubOrRecord.id ? String(bestSubOrRecord.id) : null,
    studentBillingPatch,
    parentChildSubscriptionPatch,
  };
}


