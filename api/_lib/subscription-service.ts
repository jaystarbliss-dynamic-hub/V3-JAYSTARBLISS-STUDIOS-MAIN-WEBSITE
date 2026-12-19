/**
 * Authoritative Server-Side Subscription & Entitlement Resolver
 *
 * Reads trusted Firestore records via Firebase Admin SDK (`billingSubscriptions`,
 * `schools`, `users`, `individualStudents`, `students`, `programme_enrollments`, `parents`)
 * and enforces portal lockdown with HTTP 423 Locked (`PORTAL_LOCKED`).
 */

import { adminAuth, adminDb } from "./firebase-admin";
import { normaliseRole } from "./billing";
import {
  classifyProgrammeBillingSource,
  doesChildSubCoverProgramme,
  isSubscriptionRecordCurrentlyCovered,
  selectPreferredStudentSubscription,
} from "./billing-responsibility";
import {
  type BillingResponsibility,
  type BillingSubscriptionRecord,
  type ChildEntitlementSummary,
  type EffectivePortalCapabilities,
  type EntitlementDiagnostics,
  type LearnerProgrammeCapabilitySource,
  type PortalEntitlementResult,
  type PortalRoleKey,
  type SelfFundedProgrammeEntitlement,
  type StudentFundingCategory,
  GRACE_PERIOD_DAYS,
  buildRoleLockdownCopy,
  computeLockdownAt,
  evaluateSubscriptionState,
  extractStudentAssignedProgramRefs,
  formatLagosDate,
  parseDateSafe,
  resolveLearnerCapabilityUnion,
  resolveLearnerProgrammeCapabilityEntry,
  resolvePlanDurationWeeks,
  resolveProgrammeCapabilityFlags,
} from "./subscription-core";
import {
  doesProgrammeCoverClass,
  evaluateSchoolCodingLabOverrideStatus,
  isSchoolProgrammeActiveForTerm,
  isSpecificSchoolProgrammeEntitled,
  loadSchoolRosterCountAndProgrammeSubs,
  normalizeSchoolProgrammeRecord,
  pickLatestStudentCodingLabOverride,
  resolveEffectiveCodingLabAccess,
  type NormalizedSchoolProgramme,
} from "./school-programme-entitlement";
import {
  type AccountRestrictionRecord,
  isPaymentRestrictionRecord,
  isRestrictionActiveAt,
  isRestrictionExpiredAt,
  sanitizeRestrictionForUser,
} from "./restriction-core";

const asString = (v: unknown) => String(v ?? "").trim();
const asLower = (v: unknown) => asString(v).toLowerCase();
const asUpper = (v: unknown) => asString(v).toUpperCase();

const ADMIN_ROLES = new Set([
  "admin",
  "super_admin",
  "superadmin",
  "finance_admin",
  "education_admin",
  "content_admin",
  "cms_admin",
  "services_admin",
  "marketing_admin",
  "support_admin",
  "director",
]);

const STAFF_ROLES = new Set(["staff", "tutor", "instructor", "faculty", "teacher"]);

export function extractBearerToken(event: any): string {
  const header = event?.headers?.authorization || event?.headers?.Authorization || "";
  return typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/**
 * Loads all active `accountRestrictions` documents matching any of the supplied target IDs
 * or cascading parent/school scopes. Automatically ignores lifted, future-scheduled, or expired restrictions.
 */
export async function loadActiveRestrictionsForScope(params: {
  targetAccountIds?: string[];
  subscriptionIds?: string[];
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  programmeEnrollmentId?: string | null;
  includeCascadingFromSchool?: boolean;
  includeCascadingFromParent?: boolean;
  now?: Date;
}): Promise<AccountRestrictionRecord[]> {
  const now = params.now || new Date();
  const matched = new Map<string, AccountRestrictionRecord>();

  const queries: Promise<any>[] = [];

  const uniqueTargetIds = Array.from(new Set((params.targetAccountIds || []).map(asString).filter(Boolean))).slice(0, 10);
  if (uniqueTargetIds.length > 0) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("targetAccountId", "in", uniqueTargetIds)
        .limit(50)
        .get()
        .catch(() => null)
    );
  }

  const uniqueSubIds = Array.from(new Set((params.subscriptionIds || []).map(asString).filter(Boolean))).slice(0, 10);
  if (uniqueSubIds.length > 0) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("relatedSubscriptionId", "in", uniqueSubIds)
        .limit(50)
        .get()
        .catch(() => null)
    );
  }

  if (params.schoolId && params.includeCascadingFromSchool) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("schoolId", "==", asString(params.schoolId))
        .limit(50)
        .get()
        .catch(() => null)
    );
  }

  if (params.parentId && params.includeCascadingFromParent) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("parentId", "==", asString(params.parentId))
        .limit(50)
        .get()
        .catch(() => null)
    );
  }

  if (params.studentId) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("affectedStudentIds", "array-contains", asString(params.studentId))
        .limit(30)
        .get()
        .catch(() => null)
    );
  }

  if (params.programmeEnrollmentId) {
    queries.push(
      adminDb
        .collection("accountRestrictions")
        .where("programmeEnrollmentId", "==", asString(params.programmeEnrollmentId))
        .limit(30)
        .get()
        .catch(() => null)
    );
  }

  if (queries.length === 0) return [];

  const snapshots = await Promise.all(queries);
  const expiredDocIds: string[] = [];

  for (const snap of snapshots) {
    if (!snap?.docs) continue;
    for (const docSnap of snap.docs) {
      const data = {
        restrictionId: docSnap.id,
        ...(docSnap.data() || {}),
      } as AccountRestrictionRecord;

      // For dependent student inheritance queries, skip school/parent records explicitly marked non-cascading
      if (
        params.includeCascadingFromSchool &&
        params.studentId &&
        data.targetAccountType === "SCHOOL" &&
        data.cascadesToLinkedLearners === false &&
        !(Array.isArray(data.affectedStudentIds) && data.affectedStudentIds.includes(params.studentId))
      ) {
        continue;
      }
      if (
        params.includeCascadingFromParent &&
        params.studentId &&
        data.targetAccountType === "PARENT" &&
        data.cascadesToLinkedLearners === false &&
        !(Array.isArray(data.affectedStudentIds) && data.affectedStudentIds.includes(params.studentId))
      ) {
        continue;
      }

      // Skip programme-specific restrictions when checking account-wide access unless programmeEnrollmentId matches
      if (
        data.restrictedScope === "PROGRAMME" &&
        data.programmeEnrollmentId &&
        params.programmeEnrollmentId !== data.programmeEnrollmentId &&
        !uniqueSubIds.includes(String(data.relatedSubscriptionId || ""))
      ) {
        continue;
      }

      if (isRestrictionExpiredAt(data, now)) {
        expiredDocIds.push(docSnap.id);
        continue;
      }

      if (isRestrictionActiveAt(data, now)) {
        matched.set(docSnap.id, data);
      }
    }
  }

  // Lazily mark expired temporary restrictions as EXPIRED in Firestore (fire-and-forget safe cleanup)
  if (expiredDocIds.length > 0) {
    const expiredIso = now.toISOString();
    await Promise.all(
      Array.from(new Set(expiredDocIds)).map((id) =>
        adminDb
          .collection("accountRestrictions")
          .doc(id)
          .set({ status: "EXPIRED", updatedAt: expiredIso }, { merge: true })
          .catch(() => undefined)
      )
    );
  }

  return Array.from(matched.values()).sort((a, b) =>
    String(b.appliedAt || "").localeCompare(String(a.appliedAt || ""))
  );
}

/**
 * Resolves ONLY payment-related active `accountRestrictions` when a verified payment settles.
 * Independent non-payment manual administrative restrictions remain strictly ACTIVE.
 */
export async function resolvePaymentRestrictionsOnPaymentSuccess(params: {
  targetAccountIds?: string[];
  subscriptionIds?: string[];
  programmeEnrollmentId?: string | null;
  paymentReference: string;
  resolvedByUid?: string;
}): Promise<{ resolvedCount: number; remainingNonPaymentCount: number }> {
  const activeRecords = await loadActiveRestrictionsForScope({
    targetAccountIds: params.targetAccountIds,
    subscriptionIds: params.subscriptionIds,
    programmeEnrollmentId: params.programmeEnrollmentId,
  });

  let resolvedCount = 0;
  let remainingNonPaymentCount = 0;
  const nowIso = new Date().toISOString();

  for (const record of activeRecords) {
    if (!isPaymentRestrictionRecord(record)) {
      remainingNonPaymentCount += 1;
      continue;
    }

    await adminDb
      .collection("accountRestrictions")
      .doc(record.restrictionId)
      .set(
        {
          status: "RESOLVED_BY_PAYMENT",
          liftedAt: nowIso,
          liftedByUid: params.resolvedByUid || "system_payment_reconciliation",
          liftedByName: "Verified Payment Settlement",
          unlockReason: `Payment restriction resolved automatically by verified payment (${params.paymentReference})`,
          relatedPaymentReference: params.paymentReference,
          updatedAt: nowIso,
        },
        { merge: true }
      )
      .catch(() => undefined);

    await adminDb
      .collection("restrictionAuditLogs")
      .add({
        action: "PAYMENT_RESTRICTION_RESOLVED_BY_PAYMENT",
        restrictionId: record.restrictionId,
        targetAccountId: record.targetAccountId,
        targetAccountType: record.targetAccountType,
        relatedSubscriptionId: record.relatedSubscriptionId || null,
        relatedPaymentReference: params.paymentReference,
        actorUid: params.resolvedByUid || "system_payment_reconciliation",
        actorName: "Verified Payment Settlement",
        reasonCode: record.reasonCode,
        unlockReason: `Settled by verified payment ${params.paymentReference}`,
        createdAt: nowIso,
      })
      .catch(() => undefined);

    resolvedCount += 1;
  }

  return { resolvedCount, remainingNonPaymentCount };
}

function mapLegacyStatus(rawStatus: unknown, isExemptFlag?: boolean): BillingSubscriptionRecord["status"] {
  if (isExemptFlag) return "EXEMPT";
  const norm = asString(rawStatus).toUpperCase();
  if (norm === "EXEMPT" || norm === "FREE" || norm === "COMPLIMENTARY" || norm === "WAIVED") return "EXEMPT";
  if (norm === "CANCELLED" || norm === "DISABLED" || norm === "INACTIVE") return "CANCELLED";
  if (norm === "SUSPENDED") return "SUSPENDED";
  if (norm === "LOCKED" || norm === "OVERDUE") return "LOCKED";
  if (norm === "PARTIALLY_PAID" || norm === "PARTIAL" || norm === "DEPOSIT_PAID") return "PARTIALLY_PAID";
  if (norm === "GRACE_PERIOD") return "GRACE_PERIOD";
  if (norm === "DUE_SOON") return "DUE_SOON";
  return "ACTIVE";
}

/**
 * Builds a canonical BillingSubscriptionRecord from a `billingSubscriptions` doc OR legacy billing fields.
 */
export function normalizeSubscriptionFromSource(params: {
  id: string;
  accountType: BillingSubscriptionRecord["accountType"];
  accountId: string;
  accountName?: string;
  recipientEmail?: string;
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  programmeEnrollmentId?: string | null;
  billingResponsibility: BillingResponsibility;
  canonicalDoc?: Record<string, any> | null;
  legacyBilling?: Record<string, any> | null;
  fallbackPlanName?: string;
  fallbackAmount?: number;
}): BillingSubscriptionRecord {
  const canonical = params.canonicalDoc || null;
  const legacy = params.legacyBilling || {};

  const isExempt = Boolean(
    canonical?.exemption?.exempt ||
      canonical?.isComplimentary ||
      legacy?.exempt ||
      legacy?.isExempt ||
      legacy?.isComplimentary ||
      asString(canonical?.status || legacy?.status).toUpperCase() === "EXEMPT"
  );

  const amount = Number(
    canonical?.amount ??
      legacy?.baseAmount ??
      legacy?.approvedFee ??
      legacy?.tuitionFee ??
      legacy?.fee ??
      legacy?.amount ??
      params.fallbackAmount ??
      0
  );

  const amountPaid = Number(canonical?.amountPaid ?? legacy?.amountPaid ?? 0);
  const hasExplicitRemaining =
    canonical?.remainingBalance !== undefined && canonical?.remainingBalance !== null
      ? true
      : legacy?.remainingBalance !== undefined && legacy?.remainingBalance !== null;
  const remainingBalance = hasExplicitRemaining
    ? Math.max(0, Number(canonical?.remainingBalance ?? legacy?.remainingBalance ?? 0))
    : Math.max(0, amount - amountPaid);

  const nextDue = parseDateSafe(
    canonical?.nextDueAt ||
      canonical?.currentPeriodEndAt ||
      legacy?.nextDueDate ||
      legacy?.paidThrough ||
      legacy?.dueDate
  );

  const currentPeriodStart = parseDateSafe(
    canonical?.currentPeriodStartAt || legacy?.currentPeriodStartAt || legacy?.lastPaidAt
  );
  const currentPeriodEnd = parseDateSafe(
    canonical?.currentPeriodEndAt || legacy?.paidThrough || legacy?.nextDueDate
  );

  const gracePeriodDays =
    Number.isFinite(Number(canonical?.gracePeriodDays ?? legacy?.gracePeriodDays))
      ? Math.max(0, Math.floor(Number(canonical?.gracePeriodDays ?? legacy?.gracePeriodDays)))
      : GRACE_PERIOD_DAYS;

  const graceEnds =
    parseDateSafe(canonical?.graceEndsAt || legacy?.graceEndsAt) ||
    (nextDue ? computeLockdownAt(nextDue, gracePeriodDays) : null);

  const durationWeeks = resolvePlanDurationWeeks({
    durationWeeks: canonical?.durationWeeks ?? legacy?.durationWeeks,
    cycle: canonical?.billingCycle ?? legacy?.cycle ?? legacy?.billingCycle,
    fallbackWeeks: params.accountType === "SCHOOL" ? 12 : 4,
  });

  const status = mapLegacyStatus(canonical?.status || legacy?.status || legacy?.paymentStatus, isExempt);

  return {
    id: canonical?.id || params.id,
    accountType: params.accountType,
    accountId: params.accountId,
    schoolId: params.schoolId ?? canonical?.schoolId ?? null,
    parentId: params.parentId ?? canonical?.parentId ?? null,
    studentId: params.studentId ?? canonical?.studentId ?? null,
    studentName: params.studentName ?? canonical?.studentName ?? null,
    programmeEnrollmentId: params.programmeEnrollmentId ?? canonical?.programmeEnrollmentId ?? null,
    accountName: asString(canonical?.accountName || params.accountName) || null,
    recipientEmail: asString(canonical?.recipientEmail || params.recipientEmail) || null,
    billingResponsibility: isExempt ? "EXEMPT" : (canonical?.billingResponsibility || params.billingResponsibility),
    status,
    planId: asString(canonical?.planId || legacy?.planId) || null,
    planName: asString(canonical?.planName || legacy?.planName || params.fallbackPlanName) || null,
    programmeId: asString(canonical?.programmeId || legacy?.programId || legacy?.programmeId) || null,
    programmeName: asString(canonical?.programmeName || legacy?.programTitle || legacy?.programName) || null,
    amount: Number.isFinite(amount) ? Math.max(0, amount) : 0,
    amountPaid: Number.isFinite(amountPaid) ? Math.max(0, amountPaid) : 0,
    remainingBalance: Number.isFinite(remainingBalance) ? Math.max(0, remainingBalance) : 0,
    allowDepositAccess: Boolean(canonical?.allowDepositAccess ?? legacy?.allowDepositAccess),
    depositAmount: Number(canonical?.depositAmount ?? legacy?.depositAmount ?? 0),
    currency: asString(canonical?.currency || legacy?.currency || "NGN") || "NGN",
    billingCycle: asString(canonical?.billingCycle || legacy?.cycle || legacy?.billingCycle || (durationWeeks >= 12 ? "termly" : "monthly")),
    durationWeeks,
    currentPeriodStartAt: currentPeriodStart ? currentPeriodStart.toISOString() : null,
    currentPeriodEndAt: currentPeriodEnd ? currentPeriodEnd.toISOString() : null,
    nextDueAt: nextDue ? nextDue.toISOString() : null,
    gracePeriodDays,
    graceEndsAt: graceEnds ? graceEnds.toISOString() : null,
    lastSuccessfulPaymentAt: parseDateSafe(canonical?.lastSuccessfulPaymentAt || legacy?.lastPaidAt)?.toISOString() || null,
    lastPaymentReference: asString(canonical?.lastPaymentReference || legacy?.lastPaymentReference) || null,
    lastReminderSentAt: parseDateSafe(canonical?.lastReminderSentAt || legacy?.lastReminderSentAt)?.toISOString() || null,
    lockdownActivatedAt: parseDateSafe(canonical?.lockdownActivatedAt)?.toISOString() || null,
    override: canonical?.override || legacy?.override || null,
    exemption: canonical?.exemption || (isExempt ? { exempt: true, reason: asString(legacy?.exemptReason || "Approved Exemption"), grantedByUid: "system", grantedAt: new Date().toISOString() } : null),
    manuallyLocked: Boolean(canonical?.manuallyLocked ?? legacy?.manuallyLocked),
    manualLockReason: asString(canonical?.manualLockReason || legacy?.manualLockReason) || null,
    manualLockedAt: parseDateSafe(canonical?.manualLockedAt || legacy?.manualLockedAt)?.toISOString() || null,
    manualLockedByUid: asString(canonical?.manualLockedByUid || legacy?.manualLockedByUid) || null,
    manualLockedByName: asString(canonical?.manualLockedByName || legacy?.manualLockedByName) || null,
    manuallyUnlocked: Boolean(canonical?.manuallyUnlocked ?? legacy?.manuallyUnlocked),
    manualUnlockReason: asString(canonical?.manualUnlockReason || legacy?.manualUnlockReason) || null,
    manualUnlockedAt: parseDateSafe(canonical?.manualUnlockedAt || legacy?.manualUnlockedAt)?.toISOString() || null,
    manualUnlockedByUid: asString(canonical?.manualUnlockedByUid || legacy?.manualUnlockedByUid) || null,
    manualUnlockedByName: asString(canonical?.manualUnlockedByName || legacy?.manualUnlockedByName) || null,
    isComplimentary: Boolean(canonical?.isComplimentary || legacy?.isComplimentary),
    billingConfigIncomplete: amount > 0 && !nextDue && !isExempt,
    createdAt: parseDateSafe(canonical?.createdAt)?.toISOString() || null,
    updatedAt: parseDateSafe(canonical?.updatedAt || legacy?.updatedAt)?.toISOString() || null,
  };
}

async function resolveSchoolRecord(uid: string, userRecord: Record<string, any>, email: string): Promise<Record<string, any> | null> {
  const directSchoolId = asString(userRecord.schoolId || userRecord.schoolDocId || userRecord.school_id);
  if (directSchoolId) {
    const snap = await adminDb.collection("schools").doc(directSchoolId).get().catch(() => null);
    if (snap?.exists) return { id: snap.id, ...(snap.data() || {}) };
  }
  const byUid = await adminDb.collection("schools").doc(uid).get().catch(() => null);
  if (byUid?.exists) return { id: byUid.id, ...(byUid.data() || {}) };

  const emailLower = asLower(email || userRecord.email);
  if (emailLower) {
    for (const field of ["contactEmail", "email"]) {
      const snap = await adminDb.collection("schools").where(field, "==", emailLower).limit(1).get().catch(() => null);
      if (snap && !snap.empty) {
        return { id: snap.docs[0].id, ...(snap.docs[0].data() || {}) };
      }
    }
  }
  return null;
}

async function loadSchoolSubscription(schoolId: string, schoolDoc: Record<string, any> | null, userRecord?: Record<string, any>): Promise<BillingSubscriptionRecord> {
  const canonicalId = `school_${schoolId}`;
  const canonicalSnap = await adminDb.collection("billingSubscriptions").doc(canonicalId).get().catch(() => null);
  const canonicalDoc = canonicalSnap?.exists ? { id: canonicalSnap.id, ...(canonicalSnap.data() || {}) } : null;

  const schoolName = asString(schoolDoc?.name || schoolDoc?.schoolName || schoolDoc?.institutionName || userRecord?.schoolName || "Partner School");
  const recipientEmail = asString(schoolDoc?.contactEmail || schoolDoc?.email || userRecord?.email);

  return normalizeSubscriptionFromSource({
    id: canonicalId,
    accountType: "SCHOOL",
    accountId: schoolId,
    accountName: schoolName,
    recipientEmail,
    schoolId,
    billingResponsibility: "SCHOOL",
    canonicalDoc,
    legacyBilling: (schoolDoc?.billing as Record<string, any>) || (userRecord?.billing as Record<string, any>) || null,
    fallbackPlanName: asString(schoolDoc?.plan || "School Institutional Subscription"),
  });
}

function indexCatalogProgramDoc(
  map: Map<string, Record<string, any>>,
  docId: string,
  data: Record<string, any>
) {
  const entry = { id: docId, ...data };
  if (!map.has(docId)) map.set(docId, entry);
  const idLower = docId.toLowerCase();
  if (!map.has(idLower)) map.set(idLower, entry);
  const innerId = asString(data.id);
  if (innerId && !map.has(innerId)) map.set(innerId, entry);
  const slugKey = asString(data.slug);
  if (slugKey) {
    if (!map.has(slugKey)) map.set(slugKey, entry);
    const slugLower = slugKey.toLowerCase();
    if (!map.has(slugLower)) map.set(slugLower, entry);
  }
  const titleKey = asLower(data.title);
  if (titleKey && !map.has(titleKey)) map.set(titleKey, entry);
  const nameKey = asLower(data.name);
  if (nameKey && !map.has(nameKey)) map.set(nameKey, entry);
}

async function loadProgramsCatalogMapAdmin(): Promise<Map<string, Record<string, any>>> {
  const map = new Map<string, Record<string, any>>();
  const snap = await adminDb.collection("programs").limit(250).get().catch(() => null);
  if (!snap?.docs) return map;
  for (const d of snap.docs) {
    indexCatalogProgramDoc(map, d.id, d.data() || {});
  }
  return map;
}

async function ensureCatalogProgramsPresentAdmin(
  programsMap: Map<string, Record<string, any>>,
  candidateIds: Array<unknown>
): Promise<void> {
  const missingIds = Array.from(
    new Set(
      candidateIds
        .map((id) => asString(id))
        .filter((id) => id && !programsMap.has(id) && !programsMap.has(id.toLowerCase()))
    )
  ).slice(0, 30);
  if (missingIds.length === 0) return;

  const snaps = await Promise.all(
    missingIds.map((id) => adminDb.collection("programs").doc(id).get().catch(() => null))
  );
  for (const snap of snaps) {
    if (snap?.exists) {
      indexCatalogProgramDoc(programsMap, snap.id, snap.data() || {});
    }
  }
}

function findProgramDocInMap(
  programsMap: Map<string, Record<string, any>>,
  programmeId?: unknown,
  programmeName?: unknown
): Record<string, any> | null {
  const pid = asString(programmeId);
  if (pid) {
    const byExactId = programsMap.get(pid);
    if (byExactId) return byExactId;
    const byLowerId = programsMap.get(pid.toLowerCase());
    if (byLowerId) return byLowerId;
  }
  const pname = asLower(programmeName);
  if (pname && programsMap.has(pname)) return programsMap.get(pname) || null;
  return null;
}

function enrichRawSchoolProgrammeFromCatalog(
  rawProg: Record<string, any>,
  programsMap: Map<string, Record<string, any>>
): Record<string, any> {
  if (!rawProg || typeof rawProg !== "object") return rawProg;
  const catalogProg = findProgramDocInMap(
    programsMap,
    rawProg.catalogProgramId || rawProg.programId || rawProg.id,
    rawProg.name || rawProg.title
  );
  if (!catalogProg) return rawProg;

  const inheritFlag = (
    flagKey: "hasCodingLab" | "hasEdclub" | "hasResources" | "hasAssessments" | "hasLiveClasses"
  ): boolean | undefined => {
    const rawVal =
      flagKey === "hasEdclub"
        ? typeof rawProg.hasEdclub === "boolean"
          ? rawProg.hasEdclub
          : typeof rawProg.hasEdClub === "boolean"
          ? rawProg.hasEdClub
          : undefined
        : rawProg[flagKey];
    const catVal =
      flagKey === "hasEdclub"
        ? typeof catalogProg.hasEdclub === "boolean"
          ? catalogProg.hasEdclub
          : typeof catalogProg.hasEdClub === "boolean"
          ? catalogProg.hasEdClub
          : undefined
        : catalogProg[flagKey];
    if (flagKey === "hasCodingLab") {
      if (rawVal === true) return true;
      if (rawProg.hasCodingLabCustomized === true) return Boolean(rawVal === true);
      if (typeof catVal === "boolean") return catVal;
      return typeof rawVal === "boolean" ? rawVal : undefined;
    }
    if (flagKey === "hasEdclub") {
      if (rawVal === true) return true;
      if (rawProg.hasEdclubCustomized === true || rawProg.hasEdClubCustomized === true) {
        return Boolean(rawVal === true);
      }
      if (typeof catVal === "boolean") return catVal;
      return typeof rawVal === "boolean" ? rawVal : undefined;
    }
    if (typeof rawVal === "boolean") return rawVal;
    return typeof catVal === "boolean" ? catVal : undefined;
  };

  return {
    ...rawProg,
    catalogProgramId: asString(rawProg.catalogProgramId || catalogProg.id),
    hasCodingLab: inheritFlag("hasCodingLab"),
    hasEdclub: inheritFlag("hasEdclub"),
    hasResources: inheritFlag("hasResources"),
    hasAssessments: inheritFlag("hasAssessments"),
    hasLiveClasses: inheritFlag("hasLiveClasses"),
  };
}

function resolveAssignedCatalogCapabilities(params: {
  studentDoc: Record<string, any>;
  userRecord?: Record<string, any> | null;
  programsMap: Map<string, Record<string, any>>;
  subscription?: Partial<BillingSubscriptionRecord> | null;
  evaluated?: Parameters<typeof resolveLearnerProgrammeCapabilityEntry>[0]["evaluated"];
  skipProgramIds?: Set<string>;
  extraEnrollments?: Array<{ programmeId?: string; programmeName?: string; enrollmentDoc?: Record<string, any> }>;
  fallbackId: string;
  fallbackName: string;
  includeFallbackWhenEmpty?: boolean;
  now: Date;
}): LearnerProgrammeCapabilitySource[] {
  const refs = extractStudentAssignedProgramRefs(params.studentDoc, params.userRecord);
  const subProgId = asString(params.subscription?.programmeId);
  const subProgName = asString(params.subscription?.programmeName || params.subscription?.planName);
  const idList = Array.from(new Set([...refs.programIds, ...(subProgId ? [subProgId] : [])].filter(Boolean)));
  const titleList = Array.from(new Set([...refs.programTitles, ...(subProgName ? [subProgName] : [])].filter(Boolean)));

  const entries: LearnerProgrammeCapabilitySource[] = [];
  const entryIndexByCanonicalId = new Map<string, number>();

  const mergeIntoEntry = (idx: number, nextEntry: LearnerProgrammeCapabilitySource) => {
    const prev = entries[idx];
    if (!prev) return;
    if (nextEntry.isActive && !prev.isActive) {
      entries[idx] = {
        ...nextEntry,
        hasResources: Boolean(prev.hasResources || nextEntry.hasResources),
        hasAssessments: Boolean(prev.hasAssessments || nextEntry.hasAssessments),
        hasLiveClasses: Boolean(prev.hasLiveClasses || nextEntry.hasLiveClasses),
        hasCodingLab: Boolean(prev.hasCodingLab || nextEntry.hasCodingLab),
        hasEdclub: Boolean(prev.hasEdclub || nextEntry.hasEdclub),
      };
    } else if (nextEntry.isActive && prev.isActive) {
      entries[idx] = {
        ...prev,
        hasResources: Boolean(prev.hasResources || nextEntry.hasResources),
        hasAssessments: Boolean(prev.hasAssessments || nextEntry.hasAssessments),
        hasLiveClasses: Boolean(prev.hasLiveClasses || nextEntry.hasLiveClasses),
        hasCodingLab: Boolean(prev.hasCodingLab || nextEntry.hasCodingLab),
        hasEdclub: Boolean(prev.hasEdclub || nextEntry.hasEdclub),
      };
    }
  };

  const pushMatchedDoc = (progDoc: Record<string, any>, enrollmentDoc?: Record<string, any>) => {
    const canonicalId = asString(progDoc.id);
    if (!canonicalId || params.skipProgramIds?.has(canonicalId)) {
      return;
    }
    const candidate = resolveLearnerProgrammeCapabilityEntry({
      programmeId: canonicalId,
      programmeName: asString(progDoc.title || progDoc.name || params.fallbackName),
      programDoc: progDoc,
      enrollmentDoc: enrollmentDoc || params.studentDoc,
      subscription: params.subscription,
      evaluated: params.evaluated,
      now: params.now,
    });
    const existingIdx = entryIndexByCanonicalId.get(canonicalId);
    if (existingIdx !== undefined) {
      mergeIntoEntry(existingIdx, candidate);
      return;
    }
    entryIndexByCanonicalId.set(canonicalId, entries.length);
    entries.push(candidate);
  };

  for (const extra of params.extraEnrollments || []) {
    const matched = findProgramDocInMap(params.programsMap, extra.programmeId, extra.programmeName);
    if (matched) {
      pushMatchedDoc(matched, extra.enrollmentDoc);
    } else if (extra.programmeId && !params.skipProgramIds?.has(extra.programmeId)) {
      const candidate = resolveLearnerProgrammeCapabilityEntry({
        programmeId: extra.programmeId,
        programmeName: extra.programmeName || params.fallbackName,
        programDoc: null,
        enrollmentDoc: extra.enrollmentDoc || params.studentDoc,
        subscription: params.subscription,
        evaluated: params.evaluated,
        now: params.now,
      });
      const existingIdx = entryIndexByCanonicalId.get(extra.programmeId);
      if (existingIdx !== undefined) {
        mergeIntoEntry(existingIdx, candidate);
      } else {
        entryIndexByCanonicalId.set(extra.programmeId, entries.length);
        entries.push(candidate);
      }
    }
  }

  for (const pid of idList) {
    const matched = findProgramDocInMap(params.programsMap, pid, undefined);
    if (matched) pushMatchedDoc(matched);
  }
  for (const title of titleList) {
    const matched = findProgramDocInMap(params.programsMap, undefined, title);
    if (matched) pushMatchedDoc(matched);
  }

  if (entries.length === 0 && params.includeFallbackWhenEmpty) {
    const primaryProgId = asString(
      params.studentDoc.programId ||
        params.studentDoc.assignedProgramId ||
        params.studentDoc.approvedProgramId ||
        params.userRecord?.programId ||
        params.subscription?.programmeId ||
        params.fallbackId
    );
    const primaryProgName = asString(
      params.studentDoc.programTitle ||
        params.studentDoc.programName ||
        params.studentDoc.approvedProgramTitle ||
        params.studentDoc.plan ||
        params.userRecord?.plan ||
        params.subscription?.programmeName ||
        params.subscription?.planName ||
        params.fallbackName
    );
    if (!params.skipProgramIds?.has(primaryProgId)) {
      const matched = findProgramDocInMap(params.programsMap, primaryProgId, primaryProgName);
      entries.push(
        resolveLearnerProgrammeCapabilityEntry({
          programmeId: primaryProgId || params.fallbackId,
          programmeName: primaryProgName || params.fallbackName,
          programDoc: matched,
          enrollmentDoc: params.studentDoc,
          subscription: params.subscription,
          evaluated: params.evaluated,
          now: params.now,
        })
      );
    }
  }

  return entries;
}

async function resolveLinkedChildrenForParent(parentUid: string, parentEmail: string, userRecord: Record<string, any>) {
  const childrenMap = new Map<string, Record<string, any>>();
  const emailLower = asLower(parentEmail || userRecord.email);

  const queries: Promise<any>[] = [
    adminDb.collection("individualStudents").where("parentId", "==", parentUid).limit(50).get().catch(() => null),
    adminDb.collection("students").where("parentId", "==", parentUid).limit(50).get().catch(() => null),
    adminDb.collection("parents").doc(parentUid).get().catch(() => null),
    adminDb.collection("individualStudents").where("parentUid", "==", parentUid).limit(50).get().catch(() => null),
    adminDb.collection("students").where("parentUid", "==", parentUid).limit(50).get().catch(() => null),
  ];
  if (emailLower) {
    queries.push(
      adminDb.collection("individualStudents").where("parentEmail", "==", emailLower).limit(50).get().catch(() => null),
      adminDb.collection("students").where("parentEmail", "==", emailLower).limit(50).get().catch(() => null)
    );
  }

  const results = await Promise.all(queries);
  const absorb = (docSnap: any) => {
    if (!docSnap?.exists) return;
    const data = docSnap.data() || {};
    const statusLow = asLower(data.status || data.accountStatus);
    if (
      data.deleted === true ||
      data.isDeleted === true ||
      data.archived === true ||
      data.unlinkedFromParent === true ||
      data.deletedAt ||
      ["deleted", "archived", "unlinked", "removed"].includes(statusLow)
    ) {
      return;
    }
    const existing = childrenMap.get(docSnap.id) || {};
    const mergedOverride = pickLatestStudentCodingLabOverride(
      existing.codingLabAccessOverride,
      data.codingLabAccessOverride
    );
    childrenMap.set(docSnap.id, {
      ...existing,
      ...data,
      id: docSnap.id,
      ...(mergedOverride ? { codingLabAccessOverride: mergedOverride } : {}),
    });
  };

  for (const res of results) {
    if (!res) continue;
    if (Array.isArray(res.docs)) {
      res.docs.forEach((d: any) => absorb(d));
    }
  }

  // Also check explicit children arrays on users/{parentUid} and parents/{parentUid}
  const parentDocSnap = results[2];
  const explicitIds = new Set<string>();
  const addIds = (arr: any) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      const id = asString(typeof item === "object" && item ? item.id || item.studentId : item);
      if (id) explicitIds.add(id);
    }
  };
  addIds(userRecord.children);
  addIds(userRecord.linkedStudentIds);
  if (parentDocSnap?.exists) {
    addIds(parentDocSnap.data()?.children);
    addIds(parentDocSnap.data()?.linkedStudentIds);
  }

  for (const cid of explicitIds) {
    if (childrenMap.has(cid)) continue;
    const [indSnap, stdSnap] = await Promise.all([
      adminDb.collection("individualStudents").doc(cid).get().catch(() => null),
      adminDb.collection("students").doc(cid).get().catch(() => null),
    ]);
    if (indSnap?.exists) absorb(indSnap);
    else if (stdSnap?.exists) absorb(stdSnap);
  }

  return Array.from(childrenMap.values());
}

function mergeArrayField(existing: unknown, incoming: unknown): any[] | undefined {
  const listA = Array.isArray(existing) ? existing : [];
  const listB = Array.isArray(incoming) ? incoming : [];
  if (listA.length === 0 && listB.length === 0) return undefined;
  const seen = new Set<string>();
  const out: any[] = [];
  for (const item of [...listA, ...listB]) {
    const key = typeof item === "string" ? item.trim() : JSON.stringify(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function resolveStudentDocuments(uid: string, userRecord: Record<string, any>, email: string) {
  const directId = asString(userRecord.studentDocId || userRecord.individualStudentId || userRecord.studentRecordId);
  let merged: Record<string, any> = {};
  let resolvedDocId = directId;
  const seenDocKeys = new Set<string>();
  const matchedStudentDocs: Array<{ collection: "students" | "individualStudents"; id: string }> = [];

  const absorb = (col: "students" | "individualStudents", id: string, data: Record<string, any>) => {
    const docKey = `${col}:${id}`;
    if (seenDocKeys.has(docKey)) return;
    seenDocKeys.add(docKey);
    matchedStudentDocs.push({ collection: col, id });
    if (!resolvedDocId) resolvedDocId = id;

    const mergedOverride = pickLatestStudentCodingLabOverride(
      merged.codingLabAccessOverride,
      data.codingLabAccessOverride,
      userRecord.codingLabAccessOverride
    );

    const next: Record<string, any> = {
      ...merged,
      ...data,
      id: resolvedDocId,
      schoolId: asString(data.schoolId || merged.schoolId),
      parentId: asString(data.parentId || data.parentUid || merged.parentId),
      parentEmail: asString(data.parentEmail || data.guardianEmail || merged.parentEmail),
      programId: asString(data.programId || merged.programId),
      assignedProgramId: asString(data.assignedProgramId || merged.assignedProgramId),
      approvedProgramId: asString(data.approvedProgramId || merged.approvedProgramId),
      programTitle: asString(data.programTitle || merged.programTitle),
      programName: asString(data.programName || merged.programName),
      track: asString(data.track || merged.track),
      plan: asString(data.plan || merged.plan),
      class: asString(data.class || data.grade || data.classLevel || merged.class),
      featureAccess: {
        ...(typeof userRecord.featureAccess === "object" && userRecord.featureAccess ? userRecord.featureAccess : {}),
        ...(typeof merged.featureAccess === "object" && merged.featureAccess ? merged.featureAccess : {}),
        ...(typeof data.featureAccess === "object" && data.featureAccess ? data.featureAccess : {}),
      },
      edClubEnabled:
        data.edClubEnabled ?? merged.edClubEnabled ?? userRecord.edClubEnabled,
    };

    for (const arrField of [
      "programIds",
      "selectedProgramIds",
      "assignedProgramIds",
      "assignedTrackIds",
      "enrolledProgramIds",
      "enrolledRootProgramIds",
      "enrolledPrograms",
      "enrolledProgramsMetadata",
      "programs",
      "plans",
    ]) {
      const unionArr = mergeArrayField(merged[arrField], data[arrField]);
      if (unionArr) next[arrField] = unionArr;
    }

    if (mergedOverride) {
      next.codingLabAccessOverride = mergedOverride;
    }
    merged = next;
  };

  const idLookups: Promise<any>[] = [];
  if (directId) {
    idLookups.push(
      adminDb.collection("individualStudents").doc(directId).get().catch(() => null),
      adminDb.collection("students").doc(directId).get().catch(() => null)
    );
  } else {
    idLookups.push(Promise.resolve(null), Promise.resolve(null));
  }

  if (uid && uid !== directId) {
    idLookups.push(
      adminDb.collection("individualStudents").doc(uid).get().catch(() => null),
      adminDb.collection("students").doc(uid).get().catch(() => null)
    );
  } else {
    idLookups.push(Promise.resolve(null), Promise.resolve(null));
  }

  idLookups.push(
    adminDb.collection("individualStudents").where("firebaseUid", "==", uid).limit(5).get().catch(() => null),
    adminDb.collection("students").where("firebaseUid", "==", uid).limit(5).get().catch(() => null),
    adminDb.collection("individualStudents").where("userId", "==", uid).limit(5).get().catch(() => null),
    adminDb.collection("students").where("userId", "==", uid).limit(5).get().catch(() => null)
  );

  const [
    directInd,
    directStd,
    uidInd,
    uidStd,
    byFbUidInd,
    byFbUidStd,
    byUserIdInd,
    byUserIdStd,
  ] = await Promise.all(idLookups);

  if (directInd?.exists) absorb("individualStudents", directInd.id, directInd.data() || {});
  if (directStd?.exists) absorb("students", directStd.id, directStd.data() || {});
  if (uidInd?.exists) absorb("individualStudents", uidInd.id, uidInd.data() || {});
  if (uidStd?.exists) absorb("students", uidStd.id, uidStd.data() || {});
  byFbUidInd?.docs?.forEach((d: any) => absorb("individualStudents", d.id, d.data() || {}));
  byFbUidStd?.docs?.forEach((d: any) => absorb("students", d.id, d.data() || {}));
  byUserIdInd?.docs?.forEach((d: any) => absorb("individualStudents", d.id, d.data() || {}));
  byUserIdStd?.docs?.forEach((d: any) => absorb("students", d.id, d.data() || {}));

  const emailLower = asLower(email || userRecord.email);
  if (matchedStudentDocs.length === 0 && emailLower) {
    const [byEmailInd, byEmailStd] = await Promise.all([
      adminDb.collection("individualStudents").where("email", "==", emailLower).limit(5).get().catch(() => null),
      adminDb.collection("students").where("email", "==", emailLower).limit(5).get().catch(() => null),
    ]);
    byEmailInd?.docs.forEach((d) => absorb("individualStudents", d.id, d.data() || {}));
    byEmailStd?.docs.forEach((d) => absorb("students", d.id, d.data() || {}));
  }

  const finalOverride = pickLatestStudentCodingLabOverride(
    merged.codingLabAccessOverride,
    userRecord.codingLabAccessOverride
  );
  if (finalOverride) {
    merged.codingLabAccessOverride = finalOverride;
  }

  return { studentDocId: resolvedDocId || uid, studentDoc: merged, matchedStudentDocs };
}

/**
 * Authoritative central entitlement resolver for any authenticated user.
 */
export async function resolveEntitlementForUser(params: {
  uid: string;
  email?: string;
  now?: Date;
}): Promise<PortalEntitlementResult> {
  const now = params.now || new Date();
  const userSnap = await adminDb.collection("users").doc(params.uid).get().catch(() => null);
  const userRecord = userSnap?.exists ? (userSnap.data() || {}) : {};
  const email = asString(params.email || userRecord.email);
  const rawRoleLower = asLower(userRecord.role);
  const normalized = normaliseRole(userRecord.role);
  const displayName = asString(userRecord.fullName || userRecord.name || userRecord.displayName || email || "Portal User");

  // 1. Platform Admins & Staff/Tutors are never locked by customer subscription lockdown
  if (ADMIN_ROLES.has(rawRoleLower) || normalized === "admin") {
    return {
      role: "admin",
      accountType: "ADMIN",
      accountId: params.uid,
      accountName: displayName,
      billingResponsibility: "EXEMPT",
      status: "EXEMPT",
      isLocked: false,
      inGracePeriod: false,
      isDueSoon: false,
      isExempt: true,
      hasActiveOverride: false,
      overrideExpiresAt: null,
      billingConfigIncomplete: false,
      canPay: false,
      payNowPath: null,
      amountDue: 0,
      currency: "NGN",
      dueDateIso: null,
      dueDateFormatted: null,
      graceEndsAtIso: null,
      graceEndsAtFormatted: null,
      daysUntilDue: null,
      graceDaysRemaining: 0,
      subscriptionId: null,
      schoolId: null,
      schoolName: null,
      headline: "",
      bannerText: "",
      message: "",
      restrictedClickMessage: "",
      affectedChildren: [],
      allChildrenLocked: false,
      lockedChildIds: [],
      selfFundedProgrammes: [],
      evaluatedAtIso: now.toISOString(),
    };
  }

  if (STAFF_ROLES.has(rawRoleLower) || normalized === "staff") {
    return {
      role: "staff",
      accountType: "STAFF",
      accountId: params.uid,
      accountName: displayName,
      billingResponsibility: "EXEMPT",
      status: "EXEMPT",
      isLocked: false,
      inGracePeriod: false,
      isDueSoon: false,
      isExempt: true,
      hasActiveOverride: false,
      overrideExpiresAt: null,
      billingConfigIncomplete: false,
      canPay: false,
      payNowPath: null,
      amountDue: 0,
      currency: "NGN",
      dueDateIso: null,
      dueDateFormatted: null,
      graceEndsAtIso: null,
      graceEndsAtFormatted: null,
      daysUntilDue: null,
      graceDaysRemaining: 0,
      subscriptionId: null,
      schoolId: null,
      schoolName: null,
      headline: "",
      bannerText: "",
      message: "",
      restrictedClickMessage: "",
      affectedChildren: [],
      allChildrenLocked: false,
      lockedChildIds: [],
      selfFundedProgrammes: [],
      evaluatedAtIso: now.toISOString(),
    };
  }

  // 2. SCHOOL ADMINISTRATOR
  if (normalized === "school") {
    const schoolDoc = await resolveSchoolRecord(params.uid, userRecord, email);
    const schoolId = asString(schoolDoc?.id || userRecord.schoolId || params.uid);
    const rawLifecycle = asUpper(
      schoolDoc?.onboardingStatus ||
        schoolDoc?.partnershipStatus ||
        userRecord.onboardingStatus ||
        userRecord.applicationStatus ||
        ""
    );

    if (!schoolDoc && (rawLifecycle === "PENDING_APPROVAL" || rawLifecycle === "REJECTED")) {
      const isRejected = rawLifecycle === "REJECTED";
      const schoolTitle = asString(userRecord.schoolName || displayName || "Partner School");
      const headline = isRejected
        ? "School Partnership Application Not Approved"
        : "School Partnership Application Pending Approval";
      const msg = isRejected
        ? asString(
            userRecord.rejectionReason ||
              "Your school partnership application was not approved for the current term. Please contact our Partnerships Directorate for assistance."
          )
        : `Thank you for registering ${schoolTitle}. Your school partnership application is currently under review by our Academic & Partnerships Directorate. Operational dashboard features will unlock once your programmes are approved and initial programme payment is completed.`;

      return {
        role: "school",
        accountType: "SCHOOL",
        accountId: schoolId,
        accountName: schoolTitle,
        billingResponsibility: "SCHOOL",
        status: "LOCKED",
        isLocked: true,
        isManuallyLocked: true,
        manualLockReason: headline,
        isManuallyUnlocked: false,
        restrictionType: "MANUAL_ADMINISTRATIVE_RESTRICTION",
        lockReasonCode: "ADMINISTRATIVE_RESTRICTION",
        lockReasonLabel: headline,
        effectiveAtIso: now.toISOString(),
        effectiveAtFormatted: null,
        expiresAtIso: null,
        expiresAtFormatted: null,
        activeRestrictions: [],
        hasPaymentRestriction: false,
        hasNonPaymentRestriction: true,
        nextActionType: "CONTACT_SUPPORT",
        inGracePeriod: false,
        isDueSoon: false,
        isExempt: false,
        hasActiveOverride: false,
        overrideExpiresAt: null,
        billingConfigIncomplete: false,
        canPay: false,
        payNowPath: null,
        amountDue: 0,
        currency: "NGN",
        dueDateIso: null,
        dueDateFormatted: null,
        graceEndsAtIso: null,
        graceEndsAtFormatted: null,
        daysUntilDue: null,
        graceDaysRemaining: 0,
        subscriptionId: `school_${schoolId}`,
        schoolId,
        schoolName: schoolTitle,
        headline,
        bannerText: msg,
        message: msg,
        restrictedClickMessage: msg,
        affectedChildren: [],
        allChildrenLocked: false,
        lockedChildIds: [],
        selfFundedProgrammes: [],
        evaluatedAtIso: now.toISOString(),
      };
    }

    const [subscription, rosterAndSubs] = await Promise.all([
      loadSchoolSubscription(schoolId, schoolDoc, userRecord),
      loadSchoolRosterCountAndProgrammeSubs(adminDb, schoolId),
    ]);

    const rawSchoolPrograms = Array.isArray(schoolDoc?.programs) ? schoolDoc.programs : [];
    const normalizedSchoolPairs: Array<{ raw: any; norm: NormalizedSchoolProgramme }> = rawSchoolPrograms
      .filter((rp: any) => rp && typeof rp === "object")
      .map((rawProg: any, idx: number) => {
        const pid = asString(rawProg?.id || rawProg?.programId || `prog-${idx + 1}`);
        const subDoc =
          (pid ? rosterAndSubs.subscriptionDocsByProgramId.get(pid) : undefined) ||
          rosterAndSubs.subscriptionDocsByProgramId.get(`school_${schoolId}_programme_${pid}`) ||
          null;
        return {
          raw: rawProg,
          norm: normalizeSchoolProgrammeRecord(rawProg, idx, {
            schoolId,
            billableStudentCount: rosterAndSubs.rosterStudentCount,
            canonicalSubDoc: subDoc,
            now,
          }),
        };
      });

    const normalizedSchoolProgrammes = normalizedSchoolPairs.map((pair) => pair.norm);
    const hasConfiguredSchoolProgrammes = normalizedSchoolProgrammes.length > 0;
    const entitledSchoolProgrammes = normalizedSchoolPairs
      .filter(({ raw, norm }) =>
        isSpecificSchoolProgrammeEntitled({
          programme: norm,
          schoolDoc,
          subscriptionDoc: subscription,
          rawProgramme: raw,
          now,
        })
      )
      .map(({ norm }) => norm);
    const entitledIdSet = new Set(entitledSchoolProgrammes.map((p) => p.id));
    const hasAnyEntitledSchoolProgramme = entitledSchoolProgrammes.length > 0;
    const totalOutstandingProgrammeBalance = Number(
      normalizedSchoolProgrammes.reduce((sum, p) => sum + Number(p.remainingBalance || 0), 0).toFixed(2)
    );

    const schoolCodingLabOverride = evaluateSchoolCodingLabOverrideStatus(schoolDoc, now);
    const schoolEffectiveCapabilities: EffectivePortalCapabilities | undefined = hasConfiguredSchoolProgrammes || schoolCodingLabOverride.isOpen
      ? {
          hasResources: entitledSchoolProgrammes.some((p) => p.hasResources),
          hasAssessments: entitledSchoolProgrammes.some((p) => p.hasAssessments),
          hasLiveClasses: entitledSchoolProgrammes.some((p) => p.hasLiveClasses),
          hasCodingLab: entitledSchoolProgrammes.some((p) => p.hasCodingLab) || schoolCodingLabOverride.isOpen,
          hasEdclub: entitledSchoolProgrammes.some((p) => p.hasEdclub),
          activeProgrammeIds: entitledSchoolProgrammes.map((p) => p.id).filter(Boolean),
          expiredProgrammeIds: normalizedSchoolProgrammes
            .filter((p) => !entitledIdSet.has(p.id))
            .map((p) => p.id)
            .filter(Boolean),
          hasActiveProgrammes: hasAnyEntitledSchoolProgramme,
          hasOnlyExpiredProgrammes: !hasAnyEntitledSchoolProgramme && hasConfiguredSchoolProgrammes,
          basicHistoricalOnlyMode:
            !hasAnyEntitledSchoolProgramme &&
            hasConfiguredSchoolProgrammes &&
            totalOutstandingProgrammeBalance <= 0,
        }
      : undefined;

    const activeRestrictions = await loadActiveRestrictionsForScope({
      targetAccountIds: [schoolId, params.uid],
      subscriptionIds: [subscription.id, `school_admin_${params.uid}`],
      schoolId,
      includeCascadingFromSchool: true,
      now,
    });

    const isAwaitingInitialPayment =
      (!hasConfiguredSchoolProgrammes || !hasAnyEntitledSchoolProgramme) &&
      (rawLifecycle === "APPROVED_AWAITING_PAYMENT" ||
        Boolean(schoolDoc?.billing?.initialPaymentRequired)) &&
      Number(subscription.amountPaid || 0) <= 0 &&
      asUpper(schoolDoc?.billing?.status) !== "PAID";

    if (
      isAwaitingInitialPayment &&
      !activeRestrictions.some((r) => r.restrictionType === "AUTOMATED_PAYMENT_LOCKDOWN")
    ) {
      activeRestrictions.push({
        restrictionId: `initial_payment_school_${schoolId}`,
        targetAccountId: schoolId,
        targetAccountType: "SCHOOL",
        accountName: subscription.accountName || displayName,
        schoolId,
        relatedSubscriptionId: subscription.id,
        affectedStudentIds: [],
        affectedProgrammeIds: [],
        restrictedScope: "INSTITUTION",
        restrictionType: "AUTOMATED_PAYMENT_LOCKDOWN",
        status: "ACTIVE",
        reasonCode: "SCHOOL_SUBSCRIPTION_OVERDUE",
        userFacingMessage: `Your school partnership for ${
          subscription.accountName || displayName
        } has been approved and your programmes are configured. Please complete your initial programme payment in the Billing Center to unlock learner onboarding, resources, assessments, and Coding Lab.`,
        effectiveAt: now.toISOString(),
        expiresAt: null,
        cascadesToLinkedLearners: true,
        appliedByUid: "system",
        appliedByName: "System",
        appliedAt: now.toISOString(),
      });
    }

    const evaluated = evaluateSubscriptionState({ subscription, activeRestrictions, now });
    // Selective School Billing Guardrail: if the school has at least one active entitled programme (paid, free, or complimentary)
    // and NO non-payment administrative/manual lock, keep the portal unlocked and restrict only unpaid programme capabilities.
    const effectiveSchoolLocked =
      evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction
        ? evaluated.isLocked
        : hasConfiguredSchoolProgrammes && hasAnyEntitledSchoolProgramme
        ? false
        : evaluated.isLocked;
    const effectiveSchoolAmountDue =
      hasConfiguredSchoolProgrammes && totalOutstandingProgrammeBalance > 0
        ? totalOutstandingProgrammeBalance
        : evaluated.amountDue;

    const publicRestrictions = evaluated.activeRestrictionRecords.map((r) =>
      sanitizeRestrictionForUser(r, "school")
    );
    const copy = buildRoleLockdownCopy({
      role: "school",
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: evaluated.manualLockReason,
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: evaluated.lockReasonLabel,
      userFacingMessage: evaluated.userFacingMessage,
      hasPaymentRestriction: evaluated.hasPaymentRestriction,
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
    });

    return {
      role: "school",
      accountType: "SCHOOL",
      accountId: schoolId,
      accountName: subscription.accountName || displayName,
      billingResponsibility: subscription.billingResponsibility,
      status: effectiveSchoolLocked ? evaluated.status : hasAnyEntitledSchoolProgramme ? "ACTIVE" : evaluated.status,
      isLocked: effectiveSchoolLocked,
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: evaluated.manualLockReason,
      isManuallyUnlocked: evaluated.isManuallyUnlocked,
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: evaluated.lockReasonLabel,
      effectiveAtIso: evaluated.effectiveAtIso,
      effectiveAtFormatted: evaluated.effectiveAtFormatted,
      expiresAtIso: evaluated.expiresAtIso,
      expiresAtFormatted: evaluated.expiresAtFormatted,
      activeRestrictions: publicRestrictions,
      hasPaymentRestriction: evaluated.hasPaymentRestriction,
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
      nextActionType: copy.nextActionType,
      inGracePeriod: evaluated.inGracePeriod,
      isDueSoon: evaluated.isDueSoon,
      isExempt: evaluated.isExempt,
      hasActiveOverride: evaluated.hasActiveOverride,
      overrideExpiresAt: evaluated.overrideExpiresAt,
      billingConfigIncomplete: evaluated.billingConfigIncomplete && !hasConfiguredSchoolProgrammes,
      canPay: copy.canPay,
      payNowPath: copy.payNowPath,
      amountDue: effectiveSchoolAmountDue,
      currency: subscription.currency || "NGN",
      dueDateIso: evaluated.dueDateIso,
      dueDateFormatted: evaluated.dueDateFormatted,
      graceEndsAtIso: evaluated.graceEndsAtIso,
      graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
      daysUntilDue: evaluated.daysUntilDue,
      graceDaysRemaining: evaluated.graceDaysRemaining,
      subscriptionId: subscription.id,
      schoolId,
      schoolName: subscription.accountName || displayName,
      headline: copy.headline,
      bannerText: copy.bannerText,
      message: copy.message,
      restrictedClickMessage: copy.restrictedClickMessage,
      affectedChildren: [],
      allChildrenLocked: false,
      lockedChildIds: [],
      selfFundedProgrammes: [],
      basicHistoricalOnlyMode: schoolEffectiveCapabilities?.basicHistoricalOnlyMode ?? false,
      hasActiveProgrammes: schoolEffectiveCapabilities?.hasActiveProgrammes,
      hasOnlyExpiredProgrammes: schoolEffectiveCapabilities?.hasOnlyExpiredProgrammes,
      effectiveCapabilities: schoolEffectiveCapabilities,
      evaluatedAtIso: now.toISOString(),
    };
  }

  // 3. PARENT (Per-child scoping + capability union + account-level contract fallback + independent restrictions)
  if (normalized === "parent") {
    const [children, programsMap] = await Promise.all([
      resolveLinkedChildrenForParent(params.uid, email, userRecord),
      loadProgramsCatalogMapAdmin(),
    ]);
    const childDocIds = children.map((c) => asString(c.id)).filter(Boolean);
    const childFirebaseUids = children.map((c) => asString(c.firebaseUid || c.userId)).filter(Boolean);
    const parentEnrQueries: Promise<any>[] = [
      adminDb.collection("billingSubscriptions").doc(`parent_${params.uid}`).get().catch(() => null),
      adminDb.collection("billingSubscriptions").where("parentId", "==", params.uid).limit(100).get().catch(() => null),
      adminDb.collection("programme_enrollments").where("parentId", "==", params.uid).limit(100).get().catch(() => null),
    ];
    for (let i = 0; i < childDocIds.length; i += 10) {
      const chunk = childDocIds.slice(i, i + 10);
      parentEnrQueries.push(
        adminDb.collection("programme_enrollments").where("studentDocId", "in", chunk).limit(100).get().catch(() => null),
        adminDb.collection("programme_enrollments").where("studentId", "in", chunk).limit(100).get().catch(() => null),
        adminDb.collection("programme_enrollments").where("childId", "in", chunk).limit(100).get().catch(() => null)
      );
    }
    for (let i = 0; i < childFirebaseUids.length; i += 10) {
      const chunk = childFirebaseUids.slice(i, i + 10);
      parentEnrQueries.push(
        adminDb.collection("programme_enrollments").where("studentUid", "in", chunk).limit(100).get().catch(() => null)
      );
    }
    const [parentSubSnap, parentBillingSubsSnap, ...parentEnrSnaps] = await Promise.all(parentEnrQueries);
    const parentCanonical = parentSubSnap?.exists ? { id: parentSubSnap.id, ...(parentSubSnap.data() || {}) } : null;
    const parentBillingSubsMap = new Map<string, Record<string, any>>();
    for (const d of parentBillingSubsSnap?.docs || []) {
      if (!parentBillingSubsMap.has(d.id)) {
        parentBillingSubsMap.set(d.id, { id: d.id, ...(d.data() || {}) });
      }
    }

    const IGNORED_PARENT_ENROLLMENT_STATUSES = new Set([
      "REJECTED",
      "CANCELLED",
      "CANCELED",
      "COMPLETED",
      "CONCLUDED",
      "HISTORICAL",
      "REASSIGNED",
      "ARCHIVED",
      "INACTIVE",
      "SUPERSEDED",
    ]);
    const allParentEnrollmentsMap = new Map<string, Record<string, any>>();
    for (const snap of parentEnrSnaps) {
      for (const d of snap?.docs || []) {
        if (allParentEnrollmentsMap.has(d.id)) continue;
        const data = d.data() || {};
        const st = asUpper(data.enrollmentStatus || data.status);
        const isArchived =
          IGNORED_PARENT_ENROLLMENT_STATUSES.has(st) ||
          data.completed === true ||
          data.archived === true ||
          data.reassigned === true ||
          data.isHistorical === true ||
          data.isDeleted === true ||
          data.accountDeleted === true ||
          Boolean(data.completedAt) ||
          Boolean(data.concludedAt);
        if (!isArchived) {
          allParentEnrollmentsMap.set(d.id, { id: d.id, ...data });
        }
      }
    }
    const allParentEnrollments = Array.from(allParentEnrollmentsMap.values());

    // Preload linked child user docs so program refs & Coding Lab overrides on users/{childFbUid} are resolved accurately
    const childUserDocsMap = new Map<string, Record<string, any>>();
    const uniqueChildUids = Array.from(new Set(childFirebaseUids));
    if (uniqueChildUids.length > 0) {
      const childUserSnaps = await Promise.all(
        uniqueChildUids.map((cuid) => adminDb.collection("users").doc(cuid).get().catch(() => null))
      );
      for (const snap of childUserSnaps) {
        if (snap?.exists) {
          childUserDocsMap.set(snap.id, { id: snap.id, ...(snap.data() || {}) });
        }
      }
    }

    // Preload catalog programme docs referenced by children, child user docs, subscriptions, or enrollments
    const parentCatalogCandidateIds: string[] = [];
    for (const c of children) {
      const cuid = asString(c.firebaseUid || c.userId);
      const cUser = cuid ? childUserDocsMap.get(cuid) || null : null;
      parentCatalogCandidateIds.push(...extractStudentAssignedProgramRefs(c, cUser).programIds);
    }
    for (const subDoc of parentBillingSubsMap.values()) {
      if (asString(subDoc.programmeId || subDoc.programId)) {
        parentCatalogCandidateIds.push(asString(subDoc.programmeId || subDoc.programId));
      }
    }
    for (const enr of allParentEnrollments) {
      if (asString(enr.programId)) parentCatalogCandidateIds.push(asString(enr.programId));
    }
    if (parentCatalogCandidateIds.length > 0) {
      await ensureCatalogProgramsPresentAdmin(programsMap, parentCatalogCandidateIds);
    }

    const parentAccountRestrictions = await loadActiveRestrictionsForScope({
      targetAccountIds: [params.uid],
      subscriptionIds: [`parent_${params.uid}`],
      parentId: params.uid,
      now,
    });

    const childSummaries: ChildEntitlementSummary[] = [];
    const childActiveRestrictions: AccountRestrictionRecord[] = [];
    const activeParentCapabilitySources: LearnerProgrammeCapabilitySource[] = [];

    const mergeChildCapEntry = (
      targetList: LearnerProgrammeCapabilitySource[],
      incoming: LearnerProgrammeCapabilitySource
    ) => {
      if (!incoming.isActive) return;
      const existingIdx = targetList.findIndex((e) => e.programmeId === incoming.programmeId && e.isActive);
      if (existingIdx >= 0) {
        const prev = targetList[existingIdx];
        targetList[existingIdx] = {
          ...prev,
          hasResources: Boolean(prev.hasResources || incoming.hasResources),
          hasAssessments: Boolean(prev.hasAssessments || incoming.hasAssessments),
          hasLiveClasses: Boolean(prev.hasLiveClasses || incoming.hasLiveClasses),
          hasCodingLab: Boolean(prev.hasCodingLab || incoming.hasCodingLab),
          hasEdclub: Boolean(prev.hasEdclub || incoming.hasEdclub),
        };
      } else {
        targetList.push(incoming);
      }
    };

    for (const child of children) {
      const childSchoolId = asString(child.schoolId);
      const childBillingSource = classifyProgrammeBillingSource(null, child);
      const isSchoolFundedChild = Boolean(childSchoolId) && childBillingSource === "SCHOOL_FUNDED";
      const childName = asString(child.fullName || child.studentName || child.name || "Enrolled Child");
      const programmeId = asString(child.programId || child.assignedProgramId) || null;
      const programmeName = asString(child.programTitle || child.programName || child.plan || child.track || "Learning Programme");
      const childFbUid = asString(child.firebaseUid || child.userId);
      const childUserRecord = childFbUid ? childUserDocsMap.get(childFbUid) || null : null;
      const childIdAliases = new Set(
        [child.id, child.linkedStudentId, child.studentDocId, childFbUid].map(asString).filter(Boolean)
      );
      const childEnrollments = allParentEnrollments.filter((enr) => {
        const enrRefs = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
          .map(asString)
          .filter(Boolean);
        return enrRefs.some((ref) => childIdAliases.has(ref));
      });
      const childExtraEnrollments = childEnrollments.map((enr) => ({
        programmeId: asString(enr.programId),
        programmeName: asString(enr.programTitle || enr.programName),
        enrollmentDoc: enr,
      }));

      // School-funded child (while also honoring any separate parent-paid additional/manual programmes)
      if (isSchoolFundedChild) {
        const [schoolSnap, rosterAndSubs] = await Promise.all([
          adminDb.collection("schools").doc(childSchoolId).get().catch(() => null),
          loadSchoolRosterCountAndProgrammeSubs(adminDb, childSchoolId),
        ]);
        const schoolDocData: Record<string, any> | null = schoolSnap?.exists
          ? { id: schoolSnap.id, ...(schoolSnap.data() || {}) }
          : null;
        const schoolSub = await loadSchoolSubscription(childSchoolId, schoolDocData);
        const schoolRestrictions = await loadActiveRestrictionsForScope({
          targetAccountIds: [childSchoolId],
          subscriptionIds: [schoolSub.id],
          schoolId: childSchoolId,
          includeCascadingFromSchool: true,
          now,
        });
        const schoolEval = evaluateSubscriptionState({ subscription: schoolSub, activeRestrictions: schoolRestrictions, now });

        const rawSchoolProgs = Array.isArray(schoolDocData?.programs) ? schoolDocData.programs : [];
        const childClass = asString(child.class || child.grade || child.classLevel);
        const childRefs = extractStudentAssignedProgramRefs(child, childUserRecord);
        const childSelectedIds = new Set(childRefs.programIds);
        const childSelectedTitlesLower = new Set(childRefs.programTitles.map((t) => t.toLowerCase()));
        const normalizedSchoolProgs: Array<{ raw: any; studentIds: string[]; norm: NormalizedSchoolProgramme }> = rawSchoolProgs
          .filter((rp: any) => rp && typeof rp === "object")
          .map((rp: any, idx: number) => {
            const enrichedRp = enrichRawSchoolProgrammeFromCatalog(rp, programsMap);
            const pid = asString(enrichedRp?.id || enrichedRp?.programId || `prog-${idx + 1}`);
            const subDoc =
              (pid ? rosterAndSubs.subscriptionDocsByProgramId.get(pid) : undefined) ||
              rosterAndSubs.subscriptionDocsByProgramId.get(`school_${childSchoolId}_programme_${pid}`) ||
              null;
            return {
              raw: enrichedRp,
              studentIds: Array.isArray(enrichedRp?.studentIds) ? enrichedRp.studentIds.map(asString) : [],
              norm: normalizeSchoolProgrammeRecord(enrichedRp, idx, {
                schoolId: childSchoolId,
                billableStudentCount: rosterAndSubs.rosterStudentCount,
                canonicalSubDoc: subDoc,
                now,
              }),
            };
          });
        const explicitSchoolProgs = normalizedSchoolProgs.filter(({ raw, norm, studentIds }) => {
          const idMatch =
            childSelectedIds.has(norm.id) ||
            (raw?.catalogProgramId && childSelectedIds.has(asString(raw.catalogProgramId)));
          const titleMatch = childSelectedTitlesLower.has(norm.name.toLowerCase());
          const explicitMatch = studentIds.includes(child.id);
          return idMatch || titleMatch || explicitMatch;
        });
        const classSchoolProgs = normalizedSchoolProgs.filter(({ norm }) => doesProgrammeCoverClass(norm, childClass));
        const scSourceProgs =
          explicitSchoolProgs.length > 0
            ? explicitSchoolProgs
            : classSchoolProgs.length > 0
            ? classSchoolProgs
            : normalizedSchoolProgs;
        const childCapEntries: LearnerProgrammeCapabilitySource[] = scSourceProgs.map(({ raw, norm }) => {
          const entitled = isSpecificSchoolProgrammeEntitled({
            programme: norm,
            schoolDoc: schoolDocData,
            subscriptionDoc: schoolSub,
            rawProgramme: raw,
            now,
          });
          return {
            programmeId: norm.id,
            programmeName: norm.name,
            isActive: !schoolEval.isManuallyLocked && !schoolEval.hasNonPaymentRestriction && entitled && isSchoolProgrammeActiveForTerm(norm, now),
            isExpired: !entitled || !isSchoolProgrammeActiveForTerm(norm, now),
            isExpiredOneOff: norm.lifecyclePolicy === "ONE_OFF" && norm.accessStatus === "COMPLETED",
            lifecyclePolicy: norm.lifecyclePolicy,
            hasResources: norm.hasResources,
            hasAssessments: norm.hasAssessments,
            hasLiveClasses: norm.hasLiveClasses,
            hasCodingLab: norm.hasCodingLab,
            hasEdclub: norm.hasEdclub,
          };
        });
        // Also merge assigned catalog programmes not duplicated in schoolDoc.programs when school is not manually locked
        if (!schoolEval.isManuallyLocked && !schoolEval.hasNonPaymentRestriction && !schoolEval.isLocked) {
          const matchedSchoolProgKeys = new Set<string>();
          for (const { raw, norm } of normalizedSchoolProgs) {
            if (norm.id) matchedSchoolProgKeys.add(norm.id);
            if (raw?.catalogProgramId) matchedSchoolProgKeys.add(asString(raw.catalogProgramId));
            if (norm.name) matchedSchoolProgKeys.add(norm.name.toLowerCase());
          }
          const extraCatalogEntries = resolveAssignedCatalogCapabilities({
            studentDoc: child,
            userRecord: childUserRecord,
            programsMap,
            subscription: schoolSub,
            evaluated: schoolEval,
            skipProgramIds: matchedSchoolProgKeys,
            fallbackId: child.id,
            fallbackName: programmeName,
            includeFallbackWhenEmpty: false,
            now,
          }).filter(
            (entry) =>
              !matchedSchoolProgKeys.has(entry.programmeId) &&
              !matchedSchoolProgKeys.has(String(entry.programmeName || "").toLowerCase())
          );
          childCapEntries.push(...extraCatalogEntries);
        }

        // Honor parent-funded add-on enrollments or paid parent_child subscriptions on a school-linked child
        const parentPaidAddons = childEnrollments.filter(
          (enr) => classifyProgrammeBillingSource(enr, child) === "PARENT_FUNDED"
        );
        const childSubId = `parent_${params.uid}_child_${child.id}`;
        const schoolStuSubId = `student_${child.id}`;
        const schoolAltStuSubId = childFbUid && childFbUid !== child.id ? `student_${childFbUid}` : "";
        const schoolMissingIds = [childSubId, schoolStuSubId, schoolAltStuSubId].filter(
          (sid) => Boolean(sid) && !parentBillingSubsMap.has(sid)
        );
        if (schoolMissingIds.length > 0) {
          const snaps = await Promise.all(
            schoolMissingIds.map((sid) => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))
          );
          for (const s of snaps) {
            if (s?.exists) parentBillingSubsMap.set(s.id, { id: s.id, ...(s.data() || {}) });
          }
        }
        const childSubCanonical = selectPreferredStudentSubscription(
          [
            parentBillingSubsMap.get(childSubId),
            parentBillingSubsMap.get(schoolStuSubId),
            schoolAltStuSubId ? parentBillingSubsMap.get(schoolAltStuSubId) : null,
          ],
          now
        );
        if (parentPaidAddons.length > 0 || childSubCanonical) {
          const addonRestrictions = await loadActiveRestrictionsForScope({
            targetAccountIds: [child.id, ...(childFbUid ? [childFbUid] : [])],
            subscriptionIds: [childSubId, schoolStuSubId, ...(schoolAltStuSubId ? [schoolAltStuSubId] : [])],
            studentId: child.id,
            now,
          });
          const combinedAddonRestrictions = [...parentAccountRestrictions, ...addonRestrictions];
          if (childSubCanonical) {
            const addonSub = normalizeSubscriptionFromSource({
              id: childSubCanonical.id || childSubId,
              accountType: "PARENT_CHILD",
              accountId: child.id,
              accountName: childName,
              recipientEmail: email,
              parentId: params.uid,
              studentId: child.id,
              studentName: childName,
              billingResponsibility: "PARENT",
              canonicalDoc: childSubCanonical,
              fallbackPlanName: programmeName,
            });
            const addonEval = evaluateSubscriptionState({
              subscription: addonSub,
              activeRestrictions: combinedAddonRestrictions,
              now,
            });
            if (!addonEval.isLocked && !addonEval.isManuallyLocked && !addonEval.hasNonPaymentRestriction) {
              const addonCaps = resolveAssignedCatalogCapabilities({
                studentDoc: child,
                userRecord: childUserRecord,
                programsMap,
                subscription: addonSub,
                evaluated: addonEval,
                extraEnrollments: parentPaidAddons.map((enr) => ({
                  programmeId: asString(enr.programId),
                  programmeName: asString(enr.programTitle || enr.programName),
                  enrollmentDoc: enr,
                })),
                fallbackId: asString(addonSub.programmeId || programmeId || child.id),
                fallbackName: asString(addonSub.programmeName || addonSub.planName || programmeName),
                includeFallbackWhenEmpty: true,
                now,
              });
              for (const entry of addonCaps) {
                mergeChildCapEntry(childCapEntries, entry);
              }
            }
          }
          for (const enr of parentPaidAddons) {
            const progSubId = `prog_enr_${enr.id}`;
            const progSubSnap = parentBillingSubsMap.has(progSubId)
              ? null
              : await adminDb.collection("billingSubscriptions").doc(progSubId).get().catch(() => null);
            const progCanonical =
              parentBillingSubsMap.get(progSubId) ||
              (progSubSnap?.exists ? { id: progSubSnap.id, ...(progSubSnap.data() || {}) } : null);
            const enrSub = normalizeSubscriptionFromSource({
              id: progSubId,
              accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
              accountId: child.id,
              accountName: childName,
              recipientEmail: email,
              parentId: params.uid,
              studentId: child.id,
              studentName: childName,
              programmeEnrollmentId: enr.id,
              billingResponsibility: "PARENT",
              canonicalDoc: progCanonical,
              legacyBilling: {
                baseAmount: Number(enr.approvedFee ?? enr.agreedFee ?? enr.tuitionFee ?? 0),
                amountPaid: Number(enr.amountPaid ?? 0),
                remainingBalance: Number(enr.remainingBalance ?? 0),
                status: enr.paymentStatus || enr.enrollmentStatus,
                nextDueDate: enr.nextDueDate || enr.paidThrough,
                paidThrough: enr.paidThrough,
                durationWeeks: Number(enr.durationWeeks || 4),
                programId: enr.programId,
                programTitle: enr.programTitle,
              },
            });
            const enrEval = evaluateSubscriptionState({
              subscription: enrSub,
              activeRestrictions: combinedAddonRestrictions,
              now,
            });
            const enrSettledActive =
              !enrEval.isLocked &&
              !enrEval.isManuallyLocked &&
              !enrEval.hasNonPaymentRestriction &&
              (enrEval.status === "ACTIVE" || enrEval.status === "EXEMPT") &&
              Number(enrEval.amountDue || 0) <= 0;
            const effectiveEnrDoc = enrSettledActive
              ? {
                  ...enr,
                  enrollmentStatus: "ACTIVE",
                  paymentStatus: "PAID",
                  remainingBalance: 0,
                }
              : enr;
            const matchedProgDoc = findProgramDocInMap(programsMap, enr.programId, enr.programTitle);
            const capEntry = resolveLearnerProgrammeCapabilityEntry({
              programmeId: asString(matchedProgDoc?.id || enr.programId || enr.id),
              programmeName: asString(matchedProgDoc?.title || matchedProgDoc?.name || enr.programTitle || "Programme"),
              programDoc: matchedProgDoc,
              enrollmentDoc: effectiveEnrDoc,
              subscription: enrSub,
              evaluated: enrEval,
              now,
            });
            mergeChildCapEntry(childCapEntries, capEntry);
          }
        }

        const childCaps = resolveLearnerCapabilityUnion(childCapEntries);
        const childCodingLabDecision = resolveEffectiveCodingLabAccess({
          studentDoc: child,
          userDoc: childUserRecord,
          schoolDoc: schoolDocData,
          schoolId: childSchoolId,
          programmeHasCodingLab: childCaps.hasCodingLab,
          hasNonPaymentAccountLock: schoolEval.isManuallyLocked || schoolEval.hasNonPaymentRestriction,
          now,
        });
        childCaps.hasCodingLab = childCodingLabDecision.allowed;
        childCaps.codingLabAccess = childCodingLabDecision;
        const childLocked =
          schoolEval.isManuallyLocked || schoolEval.hasNonPaymentRestriction
            ? schoolEval.isLocked
            : childCaps.hasActiveProgrammes || childCaps.basicHistoricalOnlyMode
            ? false
            : scSourceProgs.length > 0
            ? true
            : schoolEval.isLocked;
        if (!childLocked) {
          activeParentCapabilitySources.push(...childCapEntries.filter((e) => e.isActive));
        }

        childSummaries.push({
          childId: child.id,
          childName,
          programmeId,
          programmeName,
          subscriptionId: schoolSub.id,
          billingResponsibility: "SCHOOL",
          status: !childLocked && childCaps.hasActiveProgrammes ? "ACTIVE" : schoolEval.status,
          isLocked: childLocked,
          inGracePeriod: schoolEval.inGracePeriod,
          amountDue: 0, // Parent does not owe school tuition
          dueDateIso: schoolEval.dueDateIso,
          dueDateFormatted: schoolEval.dueDateFormatted,
          graceEndsAtIso: schoolEval.graceEndsAtIso,
          graceDaysRemaining: schoolEval.graceDaysRemaining,
          daysUntilDue: schoolEval.daysUntilDue,
          feeItemId: null,
          lifecyclePolicy: childCapEntries[0]?.lifecyclePolicy || "RENEWABLE",
          basicHistoricalOnlyMode: childCaps.basicHistoricalOnlyMode,
          effectiveCapabilities: childCaps,
        });
        continue;
      }

      const childSubId = `parent_${params.uid}_child_${child.id}`;
      const altChildSubId = childFbUid && childFbUid !== child.id ? `parent_${params.uid}_child_${childFbUid}` : "";
      const stuSubId = `student_${child.id}`;
      const altStuSubId = childFbUid && childFbUid !== child.id ? `student_${childFbUid}` : "";
      const enrSubIds = childEnrollments.map((e) => `prog_enr_${e.id}`);

      const candidateSubIds = [childSubId, altChildSubId, altStuSubId, stuSubId, ...enrSubIds].filter(Boolean);
      const missingSubSnaps = await Promise.all(
        candidateSubIds
          .filter((sid) => !parentBillingSubsMap.has(sid))
          .map((sid) => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))
      );
      for (const snap of missingSubSnaps) {
        if (snap?.exists) {
          parentBillingSubsMap.set(snap.id, { id: snap.id, ...(snap.data() || {}) });
        }
      }

      // Also check any parentBillingSubsMap doc pointing to this child via studentId / accountId
      const matchingChildSubs = Array.from(parentBillingSubsMap.values()).filter((s) => {
        if (candidateSubIds.includes(s.id)) return true;
        return (
          childIdAliases.has(asString(s.studentId)) ||
          childIdAliases.has(asString(s.accountId))
        );
      });

      const childCanonical =
        selectPreferredStudentSubscription(
          [
            parentBillingSubsMap.get(childSubId),
            altChildSubId ? parentBillingSubsMap.get(altChildSubId) : null,
            altStuSubId ? parentBillingSubsMap.get(altStuSubId) : null,
            parentBillingSubsMap.get(stuSubId),
            ...matchingChildSubs,
          ],
          now
        );

      const childUserBilling =
        childUserRecord?.billing && typeof childUserRecord.billing === "object"
          ? childUserRecord.billing
          : null;
      const hasChildUserCovered = isSubscriptionRecordCurrentlyCovered(childUserBilling, now);
      const hasChildSpecificBilling = Boolean(
        childCanonical ||
          hasChildUserCovered ||
          Number(
            child.tuitionFee ||
              child.fee ||
              child.remainingBalance ||
              childUserBilling?.baseAmount ||
              childUserBilling?.amountPaid ||
              0
          ) > 0 ||
          child.nextDueDate ||
          child.paidThrough ||
          childUserBilling?.nextDueDate ||
          childUserBilling?.paidThrough ||
          childUserBilling?.currentPeriodEndAt ||
          child.isComplimentary === true ||
          childBillingSource === "COMPLIMENTARY"
      );

      const childSub = normalizeSubscriptionFromSource({
        id: childCanonical ? childCanonical.id : parentCanonical ? `parent_${params.uid}` : childSubId,
        accountType: "PARENT_CHILD",
        accountId: child.id,
        accountName: childName,
        recipientEmail: email,
        parentId: params.uid,
        studentId: child.id,
        studentName: childName,
        billingResponsibility: "PARENT",
        canonicalDoc: childCanonical || (!hasChildSpecificBilling ? parentCanonical : null),
        legacyBilling: hasChildSpecificBilling
          ? {
              baseAmount: Number(
                child.agreedFee ??
                  child.tuitionFee ??
                  child.fee ??
                  child.amount ??
                  childUserBilling?.baseAmount ??
                  childUserBilling?.amount ??
                  0
              ),
              amountPaid: Number(child.amountPaid ?? childUserBilling?.amountPaid ?? 0),
              remainingBalance:
                child.remainingBalance !== undefined
                  ? Number(child.remainingBalance)
                  : hasChildUserCovered || asString(child.paymentStatus).toUpperCase() === "PAID"
                  ? 0
                  : childUserBilling?.remainingBalance !== undefined
                  ? Number(childUserBilling.remainingBalance)
                  : Number(child.agreedFee ?? child.tuitionFee ?? child.fee ?? childUserBilling?.baseAmount ?? 0),
              status:
                child.paymentStatus ||
                child.billingStatus ||
                child.status ||
                childUserBilling?.status,
              nextDueDate:
                child.nextDueDate ||
                child.paidThrough ||
                childUserBilling?.nextDueDate ||
                childUserBilling?.paidThrough ||
                childUserBilling?.currentPeriodEndAt ||
                userRecord.billing?.nextDueDate ||
                userRecord.billing?.paidThrough,
              paidThrough:
                child.paidThrough ||
                childUserBilling?.paidThrough ||
                childUserBilling?.currentPeriodEndAt ||
                userRecord.billing?.paidThrough,
              durationWeeks:
                child.durationWeeks ||
                childUserBilling?.durationWeeks ||
                userRecord.billing?.durationWeeks ||
                4,
              planName: programmeName,
              exempt:
                child.exempt ||
                child.isExempt ||
                child.isComplimentary ||
                childBillingSource === "COMPLIMENTARY" ||
                childUserBilling?.exempt ||
                userRecord.billing?.exempt,
            }
          : (userRecord.billing || null),
        fallbackPlanName: programmeName,
      });

      const specificChildRestrictions = await loadActiveRestrictionsForScope({
        targetAccountIds: [child.id, ...(childFbUid ? [childFbUid] : [])],
        subscriptionIds: candidateSubIds,
        studentId: child.id,
        now,
      });
      const combinedChildRestrictions = [...parentAccountRestrictions, ...specificChildRestrictions];
      const childEval = evaluateSubscriptionState({
        subscription: childSub,
        activeRestrictions: combinedChildRestrictions,
        now,
      });

      const childIsSettledAndActive =
        !childEval.isLocked &&
        !childEval.isManuallyLocked &&
        !childEval.hasNonPaymentRestriction &&
        (childEval.status === "ACTIVE" || childEval.status === "EXEMPT" || asUpper(child.paymentStatus) === "PAID") &&
        Number(childEval.amountDue || 0) <= 0;

      const childCapEntries = resolveAssignedCatalogCapabilities({
        studentDoc: child,
        userRecord: childUserRecord,
        programsMap,
        subscription: childSub,
        evaluated: childEval,
        extraEnrollments: childExtraEnrollments.map((ex) => {
          const enr = ex.enrollmentDoc;
          const enrSubCanonical = parentBillingSubsMap.get(`prog_enr_${enr.id}`) || null;
          const childCoversThisEnr =
            !enrSubCanonical &&
            childIsSettledAndActive &&
            (childCanonical
              ? doesChildSubCoverProgramme(childCanonical, enr, now)
              : !childSub.programmeId || !enr.programId || childSub.programmeId === enr.programId);
          return {
            ...ex,
            enrollmentDoc: childCoversThisEnr
              ? {
                  ...enr,
                  enrollmentStatus: "ACTIVE",
                  paymentStatus: "PAID",
                  remainingBalance: 0,
                  paidThrough: childSub.currentPeriodEndAt || enr.paidThrough,
                  nextDueDate: childSub.nextDueAt || enr.nextDueDate,
                }
              : enr,
          };
        }),
        fallbackId: programmeId || childSub.programmeId || child.id,
        fallbackName: programmeName,
        includeFallbackWhenEmpty: true,
        now,
      });

      // Evaluate any per-enrollment canonical subscriptions (prog_enr_*) independently so manually confirmed
      // programme enrollments unlock even if sibling child-level subscriptions are separate or unsettled.
      for (const enr of childEnrollments) {
        const progSubId = `prog_enr_${enr.id}`;
        const progCanonical = parentBillingSubsMap.get(progSubId) || null;
        if (!progCanonical) continue;
        const enrSub = normalizeSubscriptionFromSource({
          id: progSubId,
          accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
          accountId: child.id,
          accountName: childName,
          recipientEmail: email,
          parentId: params.uid,
          studentId: child.id,
          studentName: childName,
          programmeEnrollmentId: enr.id,
          billingResponsibility: "PARENT",
          canonicalDoc: progCanonical,
          legacyBilling: {
            baseAmount: Number(enr.approvedFee ?? enr.agreedFee ?? enr.tuitionFee ?? 0),
            amountPaid: Number(enr.amountPaid ?? 0),
            remainingBalance: Number(enr.remainingBalance ?? 0),
            status: enr.paymentStatus || enr.enrollmentStatus,
            nextDueDate: enr.nextDueDate || enr.paidThrough,
            paidThrough: enr.paidThrough,
            durationWeeks: Number(enr.durationWeeks || 4),
            programId: enr.programId,
            programTitle: enr.programTitle,
          },
        });
        const enrEval = evaluateSubscriptionState({
          subscription: enrSub,
          activeRestrictions: combinedChildRestrictions,
          now,
        });
        const enrSettledActive =
          !enrEval.isLocked &&
          !enrEval.isManuallyLocked &&
          !enrEval.hasNonPaymentRestriction &&
          (enrEval.status === "ACTIVE" || enrEval.status === "EXEMPT") &&
          Number(enrEval.amountDue || 0) <= 0;
        const effectiveEnrDoc = enrSettledActive
          ? {
              ...enr,
              enrollmentStatus: "ACTIVE",
              paymentStatus: "PAID",
              remainingBalance: 0,
            }
          : enr;
        const matchedProgDoc = findProgramDocInMap(programsMap, enr.programId, enr.programTitle);
        const enrCapEntry = resolveLearnerProgrammeCapabilityEntry({
          programmeId: asString(matchedProgDoc?.id || enr.programId || enr.id),
          programmeName: asString(matchedProgDoc?.title || matchedProgDoc?.name || enr.programTitle || "Programme"),
          programDoc: matchedProgDoc,
          enrollmentDoc: effectiveEnrDoc,
          subscription: enrSub,
          evaluated: enrEval,
          now,
        });
        mergeChildCapEntry(childCapEntries, enrCapEntry);
      }

      const childCapEntry = childCapEntries[0];
      const childCaps = resolveLearnerCapabilityUnion(childCapEntries);
      const childCodingLabDecision = resolveEffectiveCodingLabAccess({
        studentDoc: child,
        userDoc: childUserRecord,
        schoolDoc: null,
        schoolId: childSchoolId || null,
        programmeHasCodingLab: childCaps.hasCodingLab,
        hasNonPaymentAccountLock: childEval.isManuallyLocked || childEval.hasNonPaymentRestriction,
        now,
      });
      childCaps.hasCodingLab = childCodingLabDecision.allowed;
      childCaps.codingLabAccess = childCodingLabDecision;
      const allExpiredOneOff = childCapEntries.length > 0 && childCapEntries.every((e) => e.isExpiredOneOff);
      const hasAnyActiveCapEntry = childCapEntries.some((e) => e.isActive);
      const childLocked =
        childEval.isManuallyLocked || childEval.hasNonPaymentRestriction
          ? true
          : hasAnyActiveCapEntry && childCapEntries.some((e) => e.isActive && e.programmeId !== childSub.id)
          ? false
          : allExpiredOneOff && !childEval.hasPaymentRestriction
          ? false
          : childEval.isLocked;
      if (childLocked) {
        childActiveRestrictions.push(...childEval.activeRestrictionRecords);
      } else {
        activeParentCapabilitySources.push(...childCapEntries.filter((e) => e.isActive));
      }

      childSummaries.push({
        childId: child.id,
        childName,
        programmeId,
        programmeName,
        subscriptionId: childSub.id,
        billingResponsibility: childSub.billingResponsibility,
        status: !childLocked && hasAnyActiveCapEntry ? "ACTIVE" : childEval.status,
        isLocked: childLocked,
        inGracePeriod: childEval.inGracePeriod,
        amountDue: childCapEntry.isExpiredOneOff ? 0 : childEval.amountDue,
        dueDateIso: childEval.dueDateIso,
        dueDateFormatted: childEval.dueDateFormatted,
        graceEndsAtIso: childEval.graceEndsAtIso,
        graceDaysRemaining: childEval.graceDaysRemaining,
        daysUntilDue: childEval.daysUntilDue,
        feeItemId: `${child.id}_${asString(child.programId || "tuition")}`,
        lifecyclePolicy: childCapEntry.lifecyclePolicy,
        basicHistoricalOnlyMode: childCaps.basicHistoricalOnlyMode,
        effectiveCapabilities: childCaps,
      });
    }

    // Account-level parent subscription fallback when no children exist yet or contract is account-level
    const parentAccountSub = normalizeSubscriptionFromSource({
      id: `parent_${params.uid}`,
      accountType: "PARENT",
      accountId: params.uid,
      accountName: displayName,
      recipientEmail: email,
      parentId: params.uid,
      billingResponsibility: "PARENT",
      canonicalDoc: parentCanonical,
      legacyBilling: (userRecord.billing as Record<string, any>) || null,
      fallbackPlanName: "Family Tuition Plan",
    });
    const parentAccountEval = evaluateSubscriptionState({
      subscription: parentAccountSub,
      activeRestrictions: parentAccountRestrictions,
      now,
    });

    const parentFundedChildren = childSummaries.filter((c) => c.billingResponsibility === "PARENT");
    const lockedChildren = parentFundedChildren.filter((c) => c.isLocked);
    const graceChildren = parentFundedChildren.filter((c) => c.inGracePeriod);
    const dueSoonChildren = parentFundedChildren.filter((c) => c.status === "DUE_SOON");

    const hasLockedChild = lockedChildren.length > 0;
    const allChildrenLocked =
      parentFundedChildren.length > 0
        ? lockedChildren.length === parentFundedChildren.length
        : parentAccountEval.isLocked;
    // Parent per-child isolation: if any child remains active, do not lock entire parent portal for another child's overdue balance
    const isLocked =
      parentAccountEval.isManuallyLocked ||
      parentAccountEval.hasNonPaymentRestriction ||
      (parentFundedChildren.length > 0 ? allChildrenLocked : parentAccountEval.isLocked);
    const inGracePeriod = !isLocked && (graceChildren.length > 0 || (parentFundedChildren.length === 0 && parentAccountEval.inGracePeriod));
    const isDueSoon = !isLocked && !inGracePeriod && (dueSoonChildren.length > 0 || parentAccountEval.isDueSoon);

    const parentCapabilityUnion = resolveLearnerCapabilityUnion(activeParentCapabilitySources);

    // Combine and deduplicate all active restrictions affecting this parent
    const mergedParentRestrictionMap = new Map<string, AccountRestrictionRecord>();
    for (const r of [...parentAccountEval.activeRestrictionRecords, ...childActiveRestrictions]) {
      mergedParentRestrictionMap.set(r.restrictionId, r);
    }
    const mergedParentRestrictions = Array.from(mergedParentRestrictionMap.values());
    const publicParentRestrictions = mergedParentRestrictions.map((r) =>
      sanitizeRestrictionForUser(r, "parent")
    );
    const hasPaymentRestriction = publicParentRestrictions.some((r) => r.isPaymentRelated) ||
      (!parentAccountEval.hasNonPaymentRestriction && hasLockedChild);
    const hasNonPaymentRestriction = publicParentRestrictions.some((r) => !r.isPaymentRelated);
    const primaryPublic = publicParentRestrictions[0] || null;

    // Populate Coding Lab decision on parentCapabilityUnion from active children
    const activeCodingLabChild = childSummaries.find(
      (c) => !c.isLocked && !c.basicHistoricalOnlyMode && Boolean(c.effectiveCapabilities?.hasCodingLab)
    );
    const grantOverrideChild = childSummaries.find(
      (c) => !c.isLocked && c.effectiveCapabilities?.codingLabAccess?.source === "STUDENT_GRANT_OVERRIDE"
    );
    const schoolOpenOverrideChild = childSummaries.find(
      (c) => !c.isLocked && c.effectiveCapabilities?.codingLabAccess?.source === "SCHOOL_OPEN_OVERRIDE"
    );
    const selectedChildDecision =
      grantOverrideChild?.effectiveCapabilities?.codingLabAccess ||
      schoolOpenOverrideChild?.effectiveCapabilities?.codingLabAccess ||
      activeCodingLabChild?.effectiveCapabilities?.codingLabAccess;

    if (isLocked || parentAccountEval.isManuallyLocked || parentAccountEval.hasNonPaymentRestriction || hasNonPaymentRestriction) {
      parentCapabilityUnion.hasCodingLab = false;
      parentCapabilityUnion.codingLabAccess = {
        allowed: false,
        source: "ACCOUNT_BLOCKED",
        reason: primaryPublic?.userFacingMessage || "Coding Lab is locked while the account is restricted.",
        isInheritedFromSchool: false,
        isExplicitStudentGrant: false,
        isExplicitStudentRevoke: false,
        isExpiredOverride: false,
        schoolOverrideActive: false,
        studentOverrideMode: "DEFAULT",
        activeOverrideExpiresAt: null,
        activeOverrideGrantedByName: null,
        activeOverrideGrantedAt: null,
        activeOverrideReason: null,
      };
    } else if (parentCapabilityUnion.hasCodingLab || Boolean(activeCodingLabChild)) {
      parentCapabilityUnion.hasCodingLab = true;
      parentCapabilityUnion.codingLabAccess = selectedChildDecision
        ? {
            ...selectedChildDecision,
            allowed: true,
          }
        : {
            allowed: true,
            source: "PROGRAMME_ENTITLEMENT",
            reason: "Coding Lab access enabled via active enrolled programme.",
            isInheritedFromSchool: false,
            isExplicitStudentGrant: false,
            isExplicitStudentRevoke: false,
            isExpiredOverride: false,
            schoolOverrideActive: false,
            studentOverrideMode: "DEFAULT",
            activeOverrideExpiresAt: null,
            activeOverrideGrantedByName: null,
            activeOverrideGrantedAt: null,
            activeOverrideReason: null,
          };
    } else {
      parentCapabilityUnion.codingLabAccess = {
        allowed: false,
        source: "NO_ENTITLEMENT",
        reason: "No active child programme currently includes Coding Lab.",
        isInheritedFromSchool: false,
        isExplicitStudentGrant: false,
        isExplicitStudentRevoke: false,
        isExpiredOverride: false,
        schoolOverrideActive: false,
        studentOverrideMode: "DEFAULT",
        activeOverrideExpiresAt: null,
        activeOverrideGrantedByName: null,
        activeOverrideGrantedAt: null,
        activeOverrideReason: null,
      };
    }

    const totalAmountDue = parentFundedChildren.length > 0
      ? Number(
          parentFundedChildren
            .filter((c) => c.isLocked || c.inGracePeriod || c.status === "DUE_SOON" || c.status === "PARTIALLY_PAID")
            .reduce((sum, c) => sum + c.amountDue, 0)
            .toFixed(2)
        )
      : parentAccountEval.amountDue;

    const primaryUrgentChild = lockedChildren[0] || graceChildren[0] || dueSoonChildren[0] || null;
    const copy = buildRoleLockdownCopy({
      role: "parent",
      isManuallyLocked: parentAccountEval.isManuallyLocked || hasNonPaymentRestriction,
      manualLockReason: primaryPublic?.userFacingMessage || parentAccountEval.manualLockReason,
      restrictionType: primaryPublic?.restrictionType || parentAccountEval.restrictionType,
      lockReasonCode: primaryPublic?.reasonCode || parentAccountEval.lockReasonCode,
      lockReasonLabel: primaryPublic?.reasonLabel || parentAccountEval.lockReasonLabel,
      userFacingMessage: primaryPublic?.userFacingMessage || parentAccountEval.userFacingMessage,
      hasPaymentRestriction,
      hasNonPaymentRestriction,
    });

    return {
      role: "parent",
      accountType: "PARENT",
      accountId: params.uid,
      accountName: displayName,
      billingResponsibility: "PARENT",
      status: isLocked
        ? parentAccountEval.status === "SUSPENDED"
          ? "SUSPENDED"
          : "LOCKED"
        : inGracePeriod
        ? "GRACE_PERIOD"
        : isDueSoon
        ? "DUE_SOON"
        : parentAccountEval.status,
      isLocked,
      isManuallyLocked: parentAccountEval.isManuallyLocked || hasNonPaymentRestriction,
      manualLockReason: primaryPublic?.userFacingMessage || parentAccountEval.manualLockReason,
      isManuallyUnlocked: parentAccountEval.isManuallyUnlocked,
      restrictionType: primaryPublic?.restrictionType || parentAccountEval.restrictionType,
      lockReasonCode: primaryPublic?.reasonCode || parentAccountEval.lockReasonCode,
      lockReasonLabel: primaryPublic?.reasonLabel || parentAccountEval.lockReasonLabel,
      effectiveAtIso: primaryPublic?.effectiveAtIso || parentAccountEval.effectiveAtIso,
      effectiveAtFormatted: primaryPublic?.effectiveAtFormatted || parentAccountEval.effectiveAtFormatted,
      expiresAtIso: primaryPublic?.expiresAtIso || parentAccountEval.expiresAtIso,
      expiresAtFormatted: primaryPublic?.expiresAtFormatted || parentAccountEval.expiresAtFormatted,
      activeRestrictions: publicParentRestrictions,
      hasPaymentRestriction,
      hasNonPaymentRestriction,
      nextActionType: copy.nextActionType,
      inGracePeriod,
      isDueSoon,
      isExempt: parentAccountEval.isExempt && !isLocked,
      hasActiveOverride: parentAccountEval.hasActiveOverride,
      overrideExpiresAt: parentAccountEval.overrideExpiresAt,
      billingConfigIncomplete: parentAccountEval.billingConfigIncomplete && parentFundedChildren.length === 0,
      canPay: copy.canPay,
      payNowPath:
        copy.canPay && primaryUrgentChild?.feeItemId
          ? `/portal/parent/payments?childId=${encodeURIComponent(primaryUrgentChild.childId)}`
          : copy.payNowPath,
      amountDue: totalAmountDue,
      currency: "NGN",
      dueDateIso: primaryUrgentChild?.dueDateIso || parentAccountEval.dueDateIso,
      dueDateFormatted: primaryUrgentChild?.dueDateFormatted || parentAccountEval.dueDateFormatted,
      graceEndsAtIso: primaryUrgentChild?.graceEndsAtIso || parentAccountEval.graceEndsAtIso,
      graceEndsAtFormatted: formatLagosDate(primaryUrgentChild?.graceEndsAtIso || parentAccountEval.graceEndsAtIso),
      daysUntilDue: primaryUrgentChild?.daysUntilDue ?? parentAccountEval.daysUntilDue,
      graceDaysRemaining: primaryUrgentChild?.graceDaysRemaining ?? parentAccountEval.graceDaysRemaining,
      subscriptionId: primaryUrgentChild?.subscriptionId || parentAccountSub.id,
      schoolId: null,
      schoolName: null,
      headline: copy.headline,
      bannerText: copy.bannerText,
      message: copy.message,
      restrictedClickMessage: copy.restrictedClickMessage,
      affectedChildren: childSummaries,
      allChildrenLocked,
      lockedChildIds: lockedChildren.map((c) => c.childId),
      selfFundedProgrammes: [],
      basicHistoricalOnlyMode: parentCapabilityUnion.basicHistoricalOnlyMode,
      hasActiveProgrammes: parentCapabilityUnion.hasActiveProgrammes,
      hasOnlyExpiredProgrammes: parentCapabilityUnion.hasOnlyExpiredProgrammes,
      effectiveCapabilities: parentCapabilityUnion,
      evaluatedAtIso: now.toISOString(),
    };
  }

  // 4. STUDENT (School-Funded vs Parent-Funded vs Individually Enrolled + Self-Funded Additional Programmes)
  const [{ studentDocId, studentDoc, matchedStudentDocs }, selfFundedSnap, programsMap] = await Promise.all([
    resolveStudentDocuments(params.uid, userRecord, email),
    adminDb.collection("programme_enrollments").where("studentUid", "==", params.uid).limit(30).get().catch(() => null),
    loadProgramsCatalogMapAdmin(),
  ]);
  const extraEnrollmentSnaps =
    studentDocId && studentDocId !== params.uid
      ? await Promise.all([
          adminDb.collection("programme_enrollments").where("studentDocId", "==", studentDocId).limit(30).get().catch(() => null),
          adminDb.collection("programme_enrollments").where("studentId", "==", studentDocId).limit(30).get().catch(() => null),
        ])
      : [];
  const mergedEnrollmentDocsMap = new Map<string, any>();
  for (const snap of [selfFundedSnap, ...extraEnrollmentSnaps]) {
    for (const d of snap?.docs || []) {
      if (!mergedEnrollmentDocsMap.has(d.id)) {
        mergedEnrollmentDocsMap.set(d.id, d);
      }
    }
  }
  const mergedEnrollmentDocs = Array.from(mergedEnrollmentDocsMap.values());

  const studentDocFound = matchedStudentDocs.length > 0;
  const directRefsForLookup = extractStudentAssignedProgramRefs(studentDoc, userRecord);
  const enrollmentProgramIds = mergedEnrollmentDocs.map((d) => asString(d.data()?.programId)).filter(Boolean);
  await ensureCatalogProgramsPresentAdmin(programsMap, [...directRefsForLookup.programIds, ...enrollmentProgramIds]);

  const explicitStudentEdClubGrant = Boolean(
    studentDoc.featureAccess?.edClub === true ||
      studentDoc.featureAccess?.edclub === true ||
      studentDoc.edClubEnabled === true ||
      studentDoc.edclubEnabled === true ||
      userRecord.featureAccess?.edClub === true ||
      userRecord.featureAccess?.edclub === true ||
      userRecord.edClubEnabled === true ||
      userRecord.edclubEnabled === true
  );
  const schoolId = asString(studentDoc.schoolId || userRecord.schoolId);
  const parentId = asString(studentDoc.parentId || studentDoc.parentUid || userRecord.parentId || userRecord.parentUid);
  const regSource = asLower(studentDoc.registrationSource || userRecord.registrationSource);
  const regType = asLower(userRecord.studentRegistrationType || studentDoc.registrationType);
  const classifiedStudentSource = classifyProgrammeBillingSource(null, studentDoc);

  let fundingCategory: StudentFundingCategory = "INDIVIDUAL_SELF_FUNDED";
  if (
    classifiedStudentSource === "SCHOOL_FUNDED" &&
    schoolId &&
    regType !== "individual" &&
    regType !== "parent" &&
    regSource !== "parent-enrollment-approved"
  ) {
    fundingCategory = "SCHOOL_FUNDED";
  } else if (
    classifiedStudentSource === "PARENT_FUNDED" ||
    parentId ||
    regType === "parent" ||
    regSource === "parent-enrollment-approved" ||
    (classifiedStudentSource === "COMPLIMENTARY" && Boolean(parentId))
  ) {
    fundingCategory = "PARENT_FUNDED";
  } else if (schoolId && regType !== "individual" && regType !== "parent" && regSource !== "parent-enrollment-approved") {
    fundingCategory = "SCHOOL_FUNDED";
  }

  const selfFundedProgrammes: SelfFundedProgrammeEntitlement[] = [];
  const selfFundedCapabilityEntries: LearnerProgrammeCapabilitySource[] = [];
  const selfFundedProgramIds = new Set<string>();
  const nonSelfFundedEnrollmentEntries: Array<{
    id?: string;
    programmeId?: string;
    programmeName?: string;
    enrollmentDoc?: Record<string, any>;
  }> = [];
  if (mergedEnrollmentDocs.length > 0) {
    const IGNORED_HISTORICAL_ENROLLMENT_STATUSES = new Set([
      "REJECTED",
      "CANCELLED",
      "CANCELED",
      "COMPLETED",
      "CONCLUDED",
      "HISTORICAL",
      "REASSIGNED",
      "ARCHIVED",
      "INACTIVE",
      "SUPERSEDED",
    ]);
    for (const docSnap of mergedEnrollmentDocs) {
      const d = docSnap.data() || {};
      const st = asUpper(d.enrollmentStatus || d.status);
      const isArchivedOrCompleted =
        IGNORED_HISTORICAL_ENROLLMENT_STATUSES.has(st) ||
        d.completed === true ||
        d.archived === true ||
        d.reassigned === true ||
        d.isHistorical === true ||
        d.isDeleted === true ||
        d.accountDeleted === true ||
        Boolean(d.completedAt) ||
        Boolean(d.concludedAt);
      if (asString(d.billingResponsibility) !== "STUDENT_SELF_FUNDED") {
        if (!isArchivedOrCompleted) {
          nonSelfFundedEnrollmentEntries.push({
            id: docSnap.id,
            programmeId: asString(d.programId),
            programmeName: asString(d.programTitle),
            enrollmentDoc: d,
          });
        }
        continue;
      }
      if (isArchivedOrCompleted) {
        continue;
      }
      if (asString(d.programId)) selfFundedProgramIds.add(asString(d.programId));
      const progSubId = `prog_enr_${docSnap.id}`;
      const [progSubSnap, progRestrictions] = await Promise.all([
        adminDb.collection("billingSubscriptions").doc(progSubId).get().catch(() => null),
        loadActiveRestrictionsForScope({
          targetAccountIds: [docSnap.id],
          subscriptionIds: [progSubId],
          programmeEnrollmentId: docSnap.id,
          now,
        }),
      ]);
      const progCanonical = progSubSnap?.exists ? { id: progSubSnap.id, ...(progSubSnap.data() || {}) } : null;
      const sub = normalizeSubscriptionFromSource({
        id: progSubId,
        accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
        accountId: params.uid,
        accountName: displayName,
        recipientEmail: email,
        studentId: studentDocId,
        studentName: displayName,
        programmeEnrollmentId: docSnap.id,
        billingResponsibility: "STUDENT_SELF_FUNDED",
        canonicalDoc: progCanonical,
        legacyBilling: {
          baseAmount: Number(d.approvedFee || 0),
          amountPaid: Number(d.amountPaid || 0),
          remainingBalance: Number(d.remainingBalance ?? Math.max(0, Number(d.approvedFee || 0) - Number(d.amountPaid || 0))),
          allowDepositAccess: Boolean(d.allowDepositAccess),
          depositAmount: Number(d.depositAmount || 0),
          status: d.enrollmentStatus === "EXEMPT" ? "EXEMPT" : d.paymentStatus,
          nextDueDate: d.nextDueDate || d.paidThrough,
          paidThrough: d.paidThrough,
          durationWeeks: Number(d.durationWeeks || 8),
          programId: d.programId,
          programTitle: d.programTitle,
          manuallyLocked: Boolean(d.manuallyLocked),
          manualLockReason: d.manualLockReason || null,
          manuallyUnlocked: Boolean(d.manuallyUnlocked),
        },
      });
      const ev = evaluateSubscriptionState({ subscription: sub, activeRestrictions: progRestrictions, now });
      const matchedProgDoc = findProgramDocInMap(programsMap, d.programId, d.programTitle);
      const capEntry = resolveLearnerProgrammeCapabilityEntry({
        programmeId: asString(d.programId || docSnap.id),
        programmeName: asString(d.programTitle || "Additional Programme"),
        programDoc: matchedProgDoc,
        enrollmentDoc: d,
        subscription: sub,
        evaluated: ev,
        now,
      });
      selfFundedCapabilityEntries.push(capEntry);
      selfFundedProgrammes.push({
        programmeEnrollmentId: docSnap.id,
        programmeId: asString(d.programId),
        programmeName: asString(d.programTitle || "Additional Programme"),
        status: ev.status,
        isLocked: capEntry.isExpiredOneOff ? false : ev.isLocked,
        amountDue: capEntry.isExpiredOneOff ? 0 : ev.amountDue,
        dueDateIso: ev.dueDateIso,
        restrictionType: ev.restrictionType,
        lockReasonCode: ev.lockReasonCode,
        lockReasonLabel: ev.lockReasonLabel,
        userFacingMessage: ev.userFacingMessage,
        canPay: ev.hasPaymentRestriction,
        lifecyclePolicy: capEntry.lifecyclePolicy,
        isExpiredOneOff: Boolean(capEntry.isExpiredOneOff),
        capabilities: {
          hasResources: capEntry.hasResources,
          hasAssessments: capEntry.hasAssessments,
          hasLiveClasses: capEntry.hasLiveClasses,
          hasCodingLab: capEntry.hasCodingLab,
          hasEdclub: capEntry.hasEdclub,
        },
      });
    }
  }

  // 4A. School-funded student inherits institutional school programme entitlements + cascading school restrictions
  if (fundingCategory === "SCHOOL_FUNDED" && schoolId) {
    const [schoolSnap, rosterAndSubs] = await Promise.all([
      adminDb.collection("schools").doc(schoolId).get().catch(() => null),
      loadSchoolRosterCountAndProgrammeSubs(adminDb, schoolId),
    ]);
    const schoolDoc: Record<string, any> | null = schoolSnap?.exists
      ? { id: schoolSnap.id, ...(schoolSnap.data() || {}) }
      : null;
    const schoolSub = await loadSchoolSubscription(schoolId, schoolDoc);
    const activeRestrictions = await loadActiveRestrictionsForScope({
      targetAccountIds: [schoolId, params.uid, studentDocId],
      subscriptionIds: [schoolSub.id, `student_${params.uid}`],
      schoolId,
      studentId: studentDocId,
      includeCascadingFromSchool: true,
      now,
    });
    const evaluated = evaluateSubscriptionState({ subscription: schoolSub, activeRestrictions, now });

    const rawSchoolProgs = Array.isArray(schoolDoc?.programs) ? schoolDoc.programs : [];
    const schoolCatIds = rawSchoolProgs
      .filter((rp: any) => rp && typeof rp === "object")
      .map((rp: any) => asString(rp.catalogProgramId || rp.programId || rp.id))
      .filter(Boolean);
    if (schoolCatIds.length > 0) {
      await ensureCatalogProgramsPresentAdmin(programsMap, schoolCatIds);
    }
    const studentClass = asString(studentDoc.class || studentDoc.grade || studentDoc.classLevel || userRecord.educationLevel);
    const studentRefs = extractStudentAssignedProgramRefs(studentDoc, userRecord);
    const studentSelectedIds = new Set(studentRefs.programIds);
    const studentSelectedTitlesLower = new Set(studentRefs.programTitles.map((t) => t.toLowerCase()));
    const normalizedSchoolProgs: Array<{ raw: any; studentIds: string[]; norm: NormalizedSchoolProgramme }> = rawSchoolProgs
      .filter((rp: any) => rp && typeof rp === "object")
      .map((rp: any, idx: number) => {
        const enrichedRp = enrichRawSchoolProgrammeFromCatalog(rp, programsMap);
        const pid = asString(enrichedRp?.id || enrichedRp?.programId || `prog-${idx + 1}`);
        const subDoc =
          (pid ? rosterAndSubs.subscriptionDocsByProgramId.get(pid) : undefined) ||
          rosterAndSubs.subscriptionDocsByProgramId.get(`school_${schoolId}_programme_${pid}`) ||
          null;
        return {
          raw: enrichedRp,
          studentIds: Array.isArray(enrichedRp?.studentIds) ? enrichedRp.studentIds.map(asString) : [],
          norm: normalizeSchoolProgrammeRecord(enrichedRp, idx, {
            schoolId,
            billableStudentCount: rosterAndSubs.rosterStudentCount,
            canonicalSubDoc: subDoc,
            now,
          }),
        };
      });
    const explicitSchoolProgs = normalizedSchoolProgs.filter(({ raw, norm, studentIds }) => {
      const idMatch =
        studentSelectedIds.has(norm.id) ||
        (raw?.catalogProgramId && studentSelectedIds.has(asString(raw.catalogProgramId)));
      const titleMatch = studentSelectedTitlesLower.has(norm.name.toLowerCase());
      const explicitStudentMatch = studentIds.includes(studentDocId) || studentIds.includes(params.uid);
      return idMatch || titleMatch || explicitStudentMatch;
    });
    const classSchoolProgs = normalizedSchoolProgs.filter(({ norm }) => doesProgrammeCoverClass(norm, studentClass));
    const studentSchoolSources =
      explicitSchoolProgs.length > 0
        ? explicitSchoolProgs
        : classSchoolProgs.length > 0
        ? classSchoolProgs
        : normalizedSchoolProgs;
    const schoolCapEntries: LearnerProgrammeCapabilitySource[] = studentSchoolSources.map(({ raw, norm }) => {
      const entitled = isSpecificSchoolProgrammeEntitled({
        programme: norm,
        schoolDoc,
        subscriptionDoc: schoolSub,
        rawProgramme: raw,
        now,
      });
      return {
        programmeId: norm.id,
        programmeName: norm.name,
        isActive:
          !evaluated.isManuallyLocked &&
          !evaluated.hasNonPaymentRestriction &&
          entitled &&
          isSchoolProgrammeActiveForTerm(norm, now),
        isExpired: !entitled || !isSchoolProgrammeActiveForTerm(norm, now),
        isExpiredOneOff: norm.lifecyclePolicy === "ONE_OFF" && norm.accessStatus === "COMPLETED",
        lifecyclePolicy: norm.lifecyclePolicy,
        hasResources: norm.hasResources,
        hasAssessments: norm.hasAssessments,
        hasLiveClasses: norm.hasLiveClasses,
        hasCodingLab: norm.hasCodingLab,
        hasEdclub: norm.hasEdclub,
      };
    });
    // Also honor catalog programmes explicitly assigned on the student record or enrollments when the school is entitled
    if (!evaluated.isManuallyLocked && !evaluated.hasNonPaymentRestriction && (!evaluated.isLocked || schoolCapEntries.some((e) => e.isActive))) {
      const matchedSchoolProgKeys = new Set<string>();
      for (const { raw, norm } of normalizedSchoolProgs) {
        if (norm.id) matchedSchoolProgKeys.add(norm.id);
        if (raw?.catalogProgramId) matchedSchoolProgKeys.add(asString(raw.catalogProgramId));
        if (norm.name) matchedSchoolProgKeys.add(norm.name.toLowerCase());
      }
      const assignedCatalogEntries = resolveAssignedCatalogCapabilities({
        studentDoc,
        userRecord,
        programsMap,
        subscription: schoolSub,
        evaluated: { ...evaluated, isLocked: false },
        skipProgramIds: new Set([...selfFundedProgramIds, ...Array.from(matchedSchoolProgKeys)]),
        extraEnrollments: nonSelfFundedEnrollmentEntries,
        fallbackId: studentDocId,
        fallbackName: "Learning Programme",
        includeFallbackWhenEmpty: false,
        now,
      }).filter(
        (entry) =>
          !matchedSchoolProgKeys.has(entry.programmeId) &&
          !matchedSchoolProgKeys.has(String(entry.programmeName || "").toLowerCase())
      );
      schoolCapEntries.push(...assignedCatalogEntries);
    }

    // Also include parent-funded add-on programmes or manual payments recorded under this student's parent
    if (parentId) {
      const childSubId = `parent_${parentId}_child_${studentDocId}`;
      const [childSubSnap, parentRestr] = await Promise.all([
        adminDb.collection("billingSubscriptions").doc(childSubId).get().catch(() => null),
        loadActiveRestrictionsForScope({
          targetAccountIds: [parentId, studentDocId, params.uid].filter(Boolean),
          subscriptionIds: [childSubId, `parent_${parentId}`],
          parentId,
          studentId: studentDocId,
          includeCascadingFromParent: true,
          now,
        }),
      ]);
      const childSubCanonical = childSubSnap?.exists ? { id: childSubSnap.id, ...(childSubSnap.data() || {}) } : null;
      const parentAddonEnrollments = nonSelfFundedEnrollmentEntries.filter(
        (e) => e.enrollmentDoc && classifyProgrammeBillingSource(e.enrollmentDoc, studentDoc) === "PARENT_FUNDED"
      );
      if (childSubCanonical) {
        const addonSub = normalizeSubscriptionFromSource({
          id: childSubId,
          accountType: "PARENT_CHILD",
          accountId: studentDocId,
          accountName: asString(studentDoc.fullName || studentDoc.name || displayName),
          recipientEmail: email,
          parentId,
          studentId: studentDocId,
          studentName: asString(studentDoc.fullName || studentDoc.name || displayName),
          billingResponsibility: "PARENT",
          canonicalDoc: childSubCanonical,
        });
        const addonEval = evaluateSubscriptionState({
          subscription: addonSub,
          activeRestrictions: parentRestr,
          now,
        });
        if (!addonEval.isLocked && !addonEval.isManuallyLocked && !addonEval.hasNonPaymentRestriction) {
          const addonEntries = resolveAssignedCatalogCapabilities({
            studentDoc,
            userRecord,
            programsMap,
            subscription: addonSub,
            evaluated: addonEval,
            skipProgramIds: selfFundedProgramIds,
            extraEnrollments: parentAddonEnrollments,
            fallbackId: asString(addonSub.programmeId || studentDoc.programId || studentDocId),
            fallbackName: asString(addonSub.programmeName || addonSub.planName || studentDoc.programTitle || "Programme"),
            includeFallbackWhenEmpty: true,
            now,
          });
          for (const entry of addonEntries) {
            if (entry.isActive && !schoolCapEntries.some((existing) => existing.programmeId === entry.programmeId && existing.isActive)) {
              schoolCapEntries.push(entry);
            }
          }
        }
      }
      for (const extra of parentAddonEnrollments) {
        const enr = extra.enrollmentDoc || {};
        if (asUpper(enr.paymentStatus) !== "PAID" && asUpper(enr.enrollmentStatus) !== "EXEMPT") continue;
        const matchedProgDoc = findProgramDocInMap(programsMap, enr.programId, enr.programTitle);
        const capEntry = resolveLearnerProgrammeCapabilityEntry({
          programmeId: asString(enr.programId || extra.id || studentDocId),
          programmeName: asString(enr.programTitle || "Programme"),
          programDoc: matchedProgDoc,
          enrollmentDoc: enr,
          subscription: { status: "ACTIVE", remainingBalance: 0, billingResponsibility: "PARENT" },
          evaluated: { isLocked: false, inGracePeriod: false, hasActiveOverride: false, isExempt: asUpper(enr.enrollmentStatus) === "EXEMPT", status: "ACTIVE" },
          now,
        });
        if (capEntry.isActive && !schoolCapEntries.some((existing) => existing.programmeId === capEntry.programmeId && existing.isActive)) {
          schoolCapEntries.push(capEntry);
        }
      }
    }

    const effectiveCapabilities = resolveLearnerCapabilityUnion([
      ...schoolCapEntries,
      ...selfFundedCapabilityEntries,
    ]);
    if (
      explicitStudentEdClubGrant &&
      effectiveCapabilities.hasActiveProgrammes &&
      !effectiveCapabilities.basicHistoricalOnlyMode &&
      !evaluated.isManuallyLocked &&
      !evaluated.hasNonPaymentRestriction
    ) {
      effectiveCapabilities.hasEdclub = true;
    }
    const codingLabDecision = resolveEffectiveCodingLabAccess({
      studentDoc,
      userDoc: userRecord,
      schoolDoc,
      schoolId,
      programmeHasCodingLab: effectiveCapabilities.hasCodingLab,
      hasNonPaymentAccountLock: evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction,
      now,
    });
    effectiveCapabilities.hasCodingLab = codingLabDecision.allowed;
    effectiveCapabilities.codingLabAccess = codingLabDecision;

    const effectiveLocked =
      evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction
        ? evaluated.isLocked
        : effectiveCapabilities.hasActiveProgrammes || effectiveCapabilities.basicHistoricalOnlyMode
        ? false
        : studentSchoolSources.length > 0
        ? true
        : evaluated.isLocked;

    const publicRestrictions = evaluated.activeRestrictionRecords.map((r) =>
      sanitizeRestrictionForUser(r, "student", "SCHOOL_FUNDED")
    );
    const copy = buildRoleLockdownCopy({
      role: "student",
      studentFundingCategory: "SCHOOL_FUNDED",
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: evaluated.manualLockReason,
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: evaluated.lockReasonLabel,
      hasPaymentRestriction: evaluated.hasPaymentRestriction,
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
    });

    return {
      role: "student",
      accountType: "SCHOOL",
      accountId: studentDocId,
      accountName: asString(studentDoc.fullName || studentDoc.name || displayName),
      billingResponsibility: "SCHOOL",
      studentFundingCategory: "SCHOOL_FUNDED",
      status: effectiveLocked ? evaluated.status : effectiveCapabilities.hasActiveProgrammes ? "ACTIVE" : evaluated.status,
      isLocked: effectiveLocked,
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: null, // Never leak raw school/admin note to school student
      isManuallyUnlocked: evaluated.isManuallyUnlocked,
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: publicRestrictions[0]?.reasonLabel || "School Portal Access Restricted",
      effectiveAtIso: evaluated.effectiveAtIso,
      effectiveAtFormatted: evaluated.effectiveAtFormatted,
      expiresAtIso: evaluated.expiresAtIso,
      expiresAtFormatted: evaluated.expiresAtFormatted,
      activeRestrictions: publicRestrictions,
      hasPaymentRestriction: false, // School student is never responsible for school payment
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
      nextActionType: copy.nextActionType,
      inGracePeriod: evaluated.inGracePeriod,
      isDueSoon: evaluated.isDueSoon,
      isExempt: evaluated.isExempt,
      hasActiveOverride: evaluated.hasActiveOverride,
      overrideExpiresAt: evaluated.overrideExpiresAt,
      billingConfigIncomplete: evaluated.billingConfigIncomplete,
      canPay: false, // School students NEVER pay school institutional fees
      payNowPath: null,
      amountDue: 0, // Do not bill school student for school's fee
      currency: schoolSub.currency || "NGN",
      dueDateIso: evaluated.dueDateIso,
      dueDateFormatted: evaluated.dueDateFormatted,
      graceEndsAtIso: evaluated.graceEndsAtIso,
      graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
      daysUntilDue: evaluated.daysUntilDue,
      graceDaysRemaining: evaluated.graceDaysRemaining,
      subscriptionId: schoolSub.id,
      schoolId,
      schoolName: schoolSub.accountName || asString(studentDoc.schoolName || "Your School"),
      headline: copy.headline,
      bannerText: copy.bannerText,
      message: copy.message,
      restrictedClickMessage: copy.restrictedClickMessage,
      affectedChildren: [],
      allChildrenLocked: false,
      lockedChildIds: [],
      selfFundedProgrammes,
      basicHistoricalOnlyMode: effectiveCapabilities.basicHistoricalOnlyMode,
      hasActiveProgrammes: effectiveCapabilities.hasActiveProgrammes,
      hasOnlyExpiredProgrammes: effectiveCapabilities.hasOnlyExpiredProgrammes,
      effectiveCapabilities,
      diagnostics: {
        resolutionSource: "server",
        studentDocFound,
        matchedProgrammeIds: effectiveCapabilities.activeProgrammeIds,
        reasonCodes: Array.from(
          new Set(
            [
              codingLabDecision.source,
              effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
              evaluated.lockReasonCode,
            ].filter(Boolean) as string[]
          )
        ),
        codingLabReasonCode: codingLabDecision.source,
        edClubReasonCode: effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
      },
      evaluatedAtIso: now.toISOString(),
    };
  }

  // 4B. Parent-funded student inherits parent's child/account fee obligation + cascading parent restrictions
  if (fundingCategory === "PARENT_FUNDED") {
    const resolvedParentId = parentId || asString(studentDoc.parentUid);
    const childSubId = resolvedParentId ? `parent_${resolvedParentId}_child_${studentDocId}` : `student_${studentDocId}`;
    const altChildSubId =
      resolvedParentId && params.uid !== studentDocId ? `parent_${resolvedParentId}_child_${params.uid}` : "";
    const [childSubSnap, altChildSubSnap, parentSubSnap, parentUserSnap, activeRestrictions] = await Promise.all([
      adminDb.collection("billingSubscriptions").doc(childSubId).get().catch(() => null),
      altChildSubId
        ? adminDb.collection("billingSubscriptions").doc(altChildSubId).get().catch(() => null)
        : Promise.resolve(null),
      resolvedParentId ? adminDb.collection("billingSubscriptions").doc(`parent_${resolvedParentId}`).get().catch(() => null) : Promise.resolve(null),
      resolvedParentId ? adminDb.collection("users").doc(resolvedParentId).get().catch(() => null) : Promise.resolve(null),
      loadActiveRestrictionsForScope({
        targetAccountIds: [resolvedParentId, studentDocId, params.uid].filter(Boolean),
        subscriptionIds: [childSubId, altChildSubId, resolvedParentId ? `parent_${resolvedParentId}` : "", `student_${params.uid}`].filter(Boolean),
        parentId: resolvedParentId || null,
        studentId: studentDocId,
        includeCascadingFromParent: true,
        now,
      }),
    ]);

    const childCanonical = childSubSnap?.exists
      ? { id: childSubSnap.id, ...(childSubSnap.data() || {}) }
      : altChildSubSnap?.exists
      ? { id: altChildSubSnap.id, ...(altChildSubSnap.data() || {}) }
      : null;
    const parentCanonical = parentSubSnap?.exists ? { id: parentSubSnap.id, ...(parentSubSnap.data() || {}) } : null;
    const parentUser = parentUserSnap?.exists ? (parentUserSnap.data() || {}) : {};

    const sub = normalizeSubscriptionFromSource({
      id: childCanonical ? childCanonical.id : parentCanonical ? `parent_${resolvedParentId}` : childSubId,
      accountType: "PARENT_CHILD",
      accountId: studentDocId,
      accountName: asString(studentDoc.fullName || studentDoc.name || displayName),
      recipientEmail: asString(parentUser.email || studentDoc.parentEmail),
      parentId: resolvedParentId || null,
      studentId: studentDocId,
      studentName: asString(studentDoc.fullName || studentDoc.name || displayName),
      billingResponsibility: "PARENT",
      canonicalDoc: childCanonical || parentCanonical,
      legacyBilling: {
        baseAmount: Number(studentDoc.agreedFee ?? studentDoc.tuitionFee ?? studentDoc.fee ?? parentUser.billing?.baseAmount ?? 0),
        amountPaid: Number(studentDoc.amountPaid ?? parentUser.billing?.amountPaid ?? 0),
        remainingBalance:
          studentDoc.remainingBalance !== undefined
            ? Number(studentDoc.remainingBalance)
            : asString(studentDoc.paymentStatus).toUpperCase() === "PAID"
            ? 0
            : Number(studentDoc.agreedFee ?? studentDoc.tuitionFee ?? studentDoc.fee ?? parentUser.billing?.remainingBalance ?? 0),
        status: studentDoc.paymentStatus || parentUser.billing?.status || studentDoc.status,
        nextDueDate: studentDoc.nextDueDate || studentDoc.paidThrough || parentUser.billing?.nextDueDate || parentUser.billing?.paidThrough,
        paidThrough: studentDoc.paidThrough || parentUser.billing?.paidThrough,
        durationWeeks: studentDoc.durationWeeks || parentUser.billing?.durationWeeks || 4,
        exempt:
          studentDoc.exempt ||
          studentDoc.isExempt ||
          studentDoc.isComplimentary ||
          classifiedStudentSource === "COMPLIMENTARY" ||
          parentUser.billing?.exempt,
      },
    });

    const evaluated = evaluateSubscriptionState({ subscription: sub, activeRestrictions, now });
    const primaryCapEntries = resolveAssignedCatalogCapabilities({
      studentDoc,
      userRecord,
      programsMap,
      subscription: sub,
      evaluated,
      skipProgramIds: selfFundedProgramIds,
      extraEnrollments: nonSelfFundedEnrollmentEntries,
      fallbackId: asString(studentDoc.programId || studentDoc.assignedProgramId || sub.programmeId || "primary"),
      fallbackName: asString(studentDoc.programTitle || studentDoc.programName || studentDoc.plan || sub.programmeName || "Learning Programme"),
      includeFallbackWhenEmpty: true,
      now,
    });
    const effectiveCapabilities = resolveLearnerCapabilityUnion([
      ...primaryCapEntries,
      ...selfFundedCapabilityEntries,
    ]);
    if (
      explicitStudentEdClubGrant &&
      effectiveCapabilities.hasActiveProgrammes &&
      !effectiveCapabilities.basicHistoricalOnlyMode &&
      !evaluated.isManuallyLocked &&
      !evaluated.hasNonPaymentRestriction
    ) {
      effectiveCapabilities.hasEdclub = true;
    }
    const codingLabDecision = resolveEffectiveCodingLabAccess({
      studentDoc,
      userDoc: userRecord,
      schoolDoc: null,
      schoolId: null,
      programmeHasCodingLab: effectiveCapabilities.hasCodingLab,
      hasNonPaymentAccountLock: evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction,
      now,
    });
    effectiveCapabilities.hasCodingLab = codingLabDecision.allowed;
    effectiveCapabilities.codingLabAccess = codingLabDecision;
    const effectiveLocked =
      evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction
        ? evaluated.isLocked
        : effectiveCapabilities.hasActiveProgrammes || effectiveCapabilities.basicHistoricalOnlyMode
        ? false
        : evaluated.isLocked;

    const publicRestrictions = evaluated.activeRestrictionRecords.map((r) =>
      sanitizeRestrictionForUser(r, "student", "PARENT_FUNDED")
    );
    const copy = buildRoleLockdownCopy({
      role: "student",
      studentFundingCategory: "PARENT_FUNDED",
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: null, // Never expose private parental billing/admin details
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: evaluated.lockReasonLabel,
      hasPaymentRestriction: evaluated.hasPaymentRestriction,
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
    });

    return {
      role: "student",
      accountType: "PARENT_CHILD",
      accountId: studentDocId,
      accountName: sub.accountName || displayName,
      billingResponsibility: "PARENT",
      studentFundingCategory: "PARENT_FUNDED",
      status: effectiveLocked ? evaluated.status : effectiveCapabilities.hasActiveProgrammes ? "ACTIVE" : evaluated.status,
      isLocked: effectiveLocked,
      isManuallyLocked: evaluated.isManuallyLocked,
      manualLockReason: null,
      isManuallyUnlocked: evaluated.isManuallyUnlocked,
      restrictionType: evaluated.restrictionType,
      lockReasonCode: evaluated.lockReasonCode,
      lockReasonLabel: publicRestrictions[0]?.reasonLabel || "Programme Access Restricted",
      effectiveAtIso: evaluated.effectiveAtIso,
      effectiveAtFormatted: evaluated.effectiveAtFormatted,
      expiresAtIso: evaluated.expiresAtIso,
      expiresAtFormatted: evaluated.expiresAtFormatted,
      activeRestrictions: publicRestrictions,
      hasPaymentRestriction: false,
      hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
      nextActionType: copy.nextActionType,
      inGracePeriod: evaluated.inGracePeriod,
      isDueSoon: evaluated.isDueSoon,
      isExempt: evaluated.isExempt,
      hasActiveOverride: evaluated.hasActiveOverride,
      overrideExpiresAt: evaluated.overrideExpiresAt,
      billingConfigIncomplete: evaluated.billingConfigIncomplete,
      canPay: false, // Parent is the payer; never show Pay Now on child account
      payNowPath: null,
      amountDue: 0,
      currency: sub.currency || "NGN",
      dueDateIso: evaluated.dueDateIso,
      dueDateFormatted: evaluated.dueDateFormatted,
      graceEndsAtIso: evaluated.graceEndsAtIso,
      graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
      daysUntilDue: evaluated.daysUntilDue,
      graceDaysRemaining: evaluated.graceDaysRemaining,
      subscriptionId: sub.id,
      schoolId: null,
      schoolName: null,
      headline: copy.headline,
      bannerText: copy.bannerText,
      message: copy.message,
      restrictedClickMessage: copy.restrictedClickMessage,
      affectedChildren: [],
      allChildrenLocked: false,
      lockedChildIds: [],
      selfFundedProgrammes,
      basicHistoricalOnlyMode: effectiveCapabilities.basicHistoricalOnlyMode,
      hasActiveProgrammes: effectiveCapabilities.hasActiveProgrammes,
      hasOnlyExpiredProgrammes: effectiveCapabilities.hasOnlyExpiredProgrammes,
      effectiveCapabilities,
      diagnostics: {
        resolutionSource: "server",
        studentDocFound,
        matchedProgrammeIds: effectiveCapabilities.activeProgrammeIds,
        reasonCodes: Array.from(
          new Set(
            [
              codingLabDecision.source,
              effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
              evaluated.lockReasonCode,
            ].filter(Boolean) as string[]
          )
        ),
        codingLabReasonCode: codingLabDecision.source,
        edClubReasonCode: effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
      },
      evaluatedAtIso: now.toISOString(),
    };
  }

  // 4C. Individually enrolled student
  const indSubId = `student_${params.uid}`;
  const altIndSubId = studentDocId && studentDocId !== params.uid ? `student_${studentDocId}` : "";
  const [indSubSnap, altIndSubSnap, activeRestrictions] = await Promise.all([
    adminDb.collection("billingSubscriptions").doc(indSubId).get().catch(() => null),
    altIndSubId
      ? adminDb.collection("billingSubscriptions").doc(altIndSubId).get().catch(() => null)
      : Promise.resolve(null),
    loadActiveRestrictionsForScope({
      targetAccountIds: [params.uid, studentDocId].filter(Boolean),
      subscriptionIds: [indSubId, altIndSubId].filter(Boolean),
      studentId: studentDocId,
      now,
    }),
  ]);
  const indCanonical = indSubSnap?.exists
    ? { id: indSubSnap.id, ...(indSubSnap.data() || {}) }
    : altIndSubSnap?.exists
    ? { id: altIndSubSnap.id, ...(altIndSubSnap.data() || {}) }
    : null;

  const indSub = normalizeSubscriptionFromSource({
    id: indCanonical ? indCanonical.id : indSubId,
    accountType: "INDIVIDUAL_STUDENT",
    accountId: params.uid,
    accountName: asString(studentDoc.fullName || studentDoc.name || displayName),
    recipientEmail: email,
    studentId: studentDocId,
    studentName: asString(studentDoc.fullName || studentDoc.name || displayName),
    billingResponsibility: "STUDENT",
    canonicalDoc: indCanonical,
    legacyBilling: {
      ...(userRecord.billing || {}),
      baseAmount: Number(userRecord.billing?.baseAmount ?? studentDoc.tuitionFee ?? studentDoc.fee ?? 0),
      amountPaid: Number(userRecord.billing?.amountPaid ?? studentDoc.amountPaid ?? 0),
      remainingBalance:
        userRecord.billing?.remainingBalance !== undefined
          ? Number(userRecord.billing.remainingBalance)
          : studentDoc.remainingBalance !== undefined
          ? Number(studentDoc.remainingBalance)
          : asString(studentDoc.paymentStatus || userRecord.billing?.status).toUpperCase() === "PAID"
          ? 0
          : Number(userRecord.billing?.baseAmount ?? studentDoc.tuitionFee ?? studentDoc.fee ?? 0),
      status: userRecord.billing?.status || studentDoc.paymentStatus || studentDoc.status,
      nextDueDate: userRecord.billing?.nextDueDate || studentDoc.nextDueDate || userRecord.billing?.paidThrough || studentDoc.paidThrough,
      paidThrough: userRecord.billing?.paidThrough || studentDoc.paidThrough,
      durationWeeks: userRecord.billing?.durationWeeks || studentDoc.durationWeeks || 4,
      exempt: userRecord.billing?.exempt || studentDoc.exempt || studentDoc.isExempt,
    },
    fallbackPlanName: asString(studentDoc.programName || studentDoc.plan || "Individual Learning Programme"),
  });

  const evaluated = evaluateSubscriptionState({ subscription: indSub, activeRestrictions, now });
  const primaryCapEntries = resolveAssignedCatalogCapabilities({
    studentDoc,
    userRecord,
    programsMap,
    subscription: indSub,
    evaluated,
    skipProgramIds: selfFundedProgramIds,
    extraEnrollments: nonSelfFundedEnrollmentEntries,
    fallbackId: asString(studentDoc.programId || studentDoc.assignedProgramId || userRecord.programId || indSub.programmeId || indSubId),
    fallbackName: asString(studentDoc.programTitle || studentDoc.programName || studentDoc.plan || userRecord.plan || indSub.programmeName || indSub.planName || "Individual Learning Programme"),
    includeFallbackWhenEmpty: selfFundedCapabilityEntries.length === 0,
    now,
  });
  const effectiveCapabilities = resolveLearnerCapabilityUnion([
    ...primaryCapEntries,
    ...selfFundedCapabilityEntries,
  ]);
  if (
    explicitStudentEdClubGrant &&
    effectiveCapabilities.hasActiveProgrammes &&
    !effectiveCapabilities.basicHistoricalOnlyMode &&
    !evaluated.isManuallyLocked &&
    !evaluated.hasNonPaymentRestriction
  ) {
    effectiveCapabilities.hasEdclub = true;
  }
  const codingLabDecision = resolveEffectiveCodingLabAccess({
    studentDoc,
    userDoc: userRecord,
    schoolDoc: null,
    schoolId: null,
    programmeHasCodingLab: effectiveCapabilities.hasCodingLab,
    hasNonPaymentAccountLock: evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction,
    now,
  });
  effectiveCapabilities.hasCodingLab = codingLabDecision.allowed;
  effectiveCapabilities.codingLabAccess = codingLabDecision;

  const effectiveLocked =
    evaluated.isManuallyLocked || evaluated.hasNonPaymentRestriction
      ? evaluated.isLocked
      : effectiveCapabilities.hasActiveProgrammes || effectiveCapabilities.basicHistoricalOnlyMode
      ? false
      : evaluated.isLocked;
  const effectiveAmountDue =
    effectiveCapabilities.basicHistoricalOnlyMode && !evaluated.hasPaymentRestriction
      ? 0
      : evaluated.amountDue;

  const publicRestrictions = evaluated.activeRestrictionRecords.map((r) =>
    sanitizeRestrictionForUser(r, "student", "INDIVIDUAL_SELF_FUNDED")
  );
  const copy = buildRoleLockdownCopy({
    role: "student",
    studentFundingCategory: "INDIVIDUAL_SELF_FUNDED",
    isManuallyLocked: evaluated.isManuallyLocked,
    manualLockReason: evaluated.manualLockReason,
    restrictionType: evaluated.restrictionType,
    lockReasonCode: evaluated.lockReasonCode,
    lockReasonLabel: evaluated.lockReasonLabel,
    userFacingMessage: evaluated.userFacingMessage,
    hasPaymentRestriction: evaluated.hasPaymentRestriction,
    hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
  });

  return {
    role: "student",
    accountType: "INDIVIDUAL_STUDENT",
    accountId: params.uid,
    accountName: indSub.accountName || displayName,
    billingResponsibility: indSub.billingResponsibility,
    studentFundingCategory: "INDIVIDUAL_SELF_FUNDED",
    status: effectiveLocked ? evaluated.status : effectiveCapabilities.hasActiveProgrammes ? "ACTIVE" : evaluated.status,
    isLocked: effectiveLocked,
    isManuallyLocked: evaluated.isManuallyLocked,
    manualLockReason: evaluated.manualLockReason,
    isManuallyUnlocked: evaluated.isManuallyUnlocked,
    restrictionType: evaluated.restrictionType,
    lockReasonCode: evaluated.lockReasonCode,
    lockReasonLabel: evaluated.lockReasonLabel,
    effectiveAtIso: evaluated.effectiveAtIso,
    effectiveAtFormatted: evaluated.effectiveAtFormatted,
    expiresAtIso: evaluated.expiresAtIso,
    expiresAtFormatted: evaluated.expiresAtFormatted,
    activeRestrictions: publicRestrictions,
    hasPaymentRestriction: evaluated.hasPaymentRestriction,
    hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
    nextActionType: copy.nextActionType,
    inGracePeriod: evaluated.inGracePeriod,
    isDueSoon: evaluated.isDueSoon,
    isExempt: evaluated.isExempt,
    hasActiveOverride: evaluated.hasActiveOverride,
    overrideExpiresAt: evaluated.overrideExpiresAt,
    billingConfigIncomplete: evaluated.billingConfigIncomplete,
    canPay: copy.canPay,
    payNowPath: copy.payNowPath,
    amountDue: effectiveAmountDue,
    currency: indSub.currency || "NGN",
    dueDateIso: evaluated.dueDateIso,
    dueDateFormatted: evaluated.dueDateFormatted,
    graceEndsAtIso: evaluated.graceEndsAtIso,
    graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
    daysUntilDue: evaluated.daysUntilDue,
    graceDaysRemaining: evaluated.graceDaysRemaining,
    subscriptionId: indSub.id,
    schoolId: null,
    schoolName: null,
    headline: copy.headline,
    bannerText: copy.bannerText,
    message: copy.message,
    restrictedClickMessage: copy.restrictedClickMessage,
    affectedChildren: [],
    allChildrenLocked: false,
    lockedChildIds: [],
    selfFundedProgrammes,
    basicHistoricalOnlyMode: effectiveCapabilities.basicHistoricalOnlyMode,
    hasActiveProgrammes: effectiveCapabilities.hasActiveProgrammes,
    hasOnlyExpiredProgrammes: effectiveCapabilities.hasOnlyExpiredProgrammes,
    effectiveCapabilities,
    diagnostics: {
      resolutionSource: "server",
      studentDocFound,
      matchedProgrammeIds: effectiveCapabilities.activeProgrammeIds,
      reasonCodes: Array.from(
        new Set(
          [
            codingLabDecision.source,
            effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
            evaluated.lockReasonCode,
          ].filter(Boolean) as string[]
        )
      ),
      codingLabReasonCode: codingLabDecision.source,
      edClubReasonCode: effectiveCapabilities.hasEdclub ? "EDCLUB_ENTITLED" : "EDCLUB_NOT_ENTITLED",
    },
    evaluatedAtIso: now.toISOString(),
  };
}

/**
 * Reusable server-side guard for protected Netlify Functions.
 * Verifies Firebase ID token, resolves entitlement, and returns HTTP 423 Locked
 * with structured `{ code: "PORTAL_LOCKED", entitlement }` whenever access is locked.
 *
 * For parents with multiple children, pass `targetChildId` so only a locked child's
 * data is blocked while another fully paid child remains accessible.
 */
export async function enforceEntitlementOrLock(
  event: any,
  options?: {
    targetChildId?: string | null;
    allowBillingOnly?: boolean;
  }
): Promise<
  | {
      ok: true;
      uid: string;
      email: string;
      decoded: any;
      entitlement: PortalEntitlementResult;
    }
  | {
      ok: false;
      response: { statusCode: number; headers: Record<string, string>; body: string };
    }
> {
  const token = extractBearerToken(event);
  if (!token) {
    return {
      ok: false,
      response: {
        statusCode: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "Authentication required." }),
      },
    };
  }

  let decoded: any;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch {
    return {
      ok: false,
      response: {
        statusCode: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({ code: "AUTH_INVALID", error: "Session expired. Please sign in again." }),
      },
    };
  }

  const entitlement = await resolveEntitlementForUser({
    uid: decoded.uid,
    email: decoded.email,
  });

  if (options?.allowBillingOnly) {
    return { ok: true, uid: decoded.uid, email: asString(decoded.email), decoded, entitlement };
  }

  // Parents: per-child isolation when a specific child is targeted
  if (entitlement.role === "parent" && options?.targetChildId) {
    const childLocked = entitlement.lockedChildIds.includes(options.targetChildId);
    if (!childLocked) {
      return { ok: true, uid: decoded.uid, email: asString(decoded.email), decoded, entitlement };
    }
  } else if (!entitlement.isLocked) {
    return { ok: true, uid: decoded.uid, email: asString(decoded.email), decoded, entitlement };
  }

  // For parents where only SOME children are locked and no targetChildId was specified,
  // allow the endpoint to continue and filter out `entitlement.lockedChildIds` unless ALL children are locked.
  if (entitlement.role === "parent" && !options?.targetChildId && !entitlement.allChildrenLocked) {
    return { ok: true, uid: decoded.uid, email: asString(decoded.email), decoded, entitlement };
  }

  return {
    ok: false,
    response: {
      statusCode: 423,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({
        code: "PORTAL_LOCKED",
        error: entitlement.message || "Portal access is currently locked due to an overdue subscription.",
        headline: entitlement.headline,
        entitlement,
      }),
    },
  };
}

/**
 * Writes/merges a canonical `billingSubscriptions` record inside or outside a Firestore transaction.
 */
export function buildCanonicalSubscriptionWritePayload(input: {
  id: string;
  accountType: BillingSubscriptionRecord["accountType"];
  accountId: string;
  accountName?: string | null;
  recipientEmail?: string | null;
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  programmeEnrollmentId?: string | null;
  billingResponsibility: BillingResponsibility;
  status: BillingSubscriptionRecord["status"];
  planId?: string | null;
  planName?: string | null;
  programmeId?: string | null;
  programmeName?: string | null;
  amount: number;
  amountPaid?: number;
  remainingBalance?: number;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  currency?: string;
  billingCycle?: string;
  durationWeeks: number;
  currentPeriodStartAt?: Date | string | null;
  currentPeriodEndAt?: Date | string | null;
  nextDueAt?: Date | string | null;
  gracePeriodDays?: number;
  graceEndsAt?: Date | string | null;
  lastSuccessfulPaymentAt?: Date | string | null;
  lastPaymentReference?: string | null;
}): Record<string, any> {
  const now = new Date();
  const nextDue = parseDateSafe(input.nextDueAt || input.currentPeriodEndAt);
  const graceDays =
    Number.isFinite(Number(input.gracePeriodDays)) && Number(input.gracePeriodDays) >= 0
      ? Math.floor(Number(input.gracePeriodDays))
      : GRACE_PERIOD_DAYS;
  const graceEnds = parseDateSafe(input.graceEndsAt) || (nextDue ? computeLockdownAt(nextDue, graceDays) : null);

  return {
    id: input.id,
    accountType: input.accountType,
    accountId: input.accountId,
    accountName: input.accountName ?? null,
    recipientEmail: input.recipientEmail ?? null,
    schoolId: input.schoolId ?? null,
    parentId: input.parentId ?? null,
    studentId: input.studentId ?? null,
    studentName: input.studentName ?? null,
    programmeEnrollmentId: input.programmeEnrollmentId ?? null,
    billingResponsibility: input.billingResponsibility,
    status: input.status,
    planId: input.planId ?? null,
    planName: input.planName ?? null,
    programmeId: input.programmeId ?? null,
    programmeName: input.programmeName ?? null,
    amount: Number(Number(input.amount || 0).toFixed(2)),
    amountPaid: Number(Number(input.amountPaid || 0).toFixed(2)),
    remainingBalance: Number(Math.max(0, Number(input.remainingBalance ?? 0)).toFixed(2)),
    allowDepositAccess: Boolean(input.allowDepositAccess),
    depositAmount: Number(Number(input.depositAmount || 0).toFixed(2)),
    currency: input.currency || "NGN",
    billingCycle: input.billingCycle || (input.durationWeeks >= 12 ? "termly" : "monthly"),
    durationWeeks: Math.max(1, Math.round(Number(input.durationWeeks || 4))),
    currentPeriodStartAt: parseDateSafe(input.currentPeriodStartAt)?.toISOString() || null,
    currentPeriodEndAt: parseDateSafe(input.currentPeriodEndAt)?.toISOString() || null,
    nextDueAt: nextDue ? nextDue.toISOString() : null,
    gracePeriodDays: graceDays,
    graceEndsAt: graceEnds ? graceEnds.toISOString() : null,
    lastSuccessfulPaymentAt: parseDateSafe(input.lastSuccessfulPaymentAt)?.toISOString() || null,
    lastPaymentReference: input.lastPaymentReference ?? null,
    updatedAt: now.toISOString(),
  };
}
